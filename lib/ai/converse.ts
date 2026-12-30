/**
 * Pulsar — a conversation with the model, as it happens.
 *
 * What runToolLoop is to the quest master this is to the Selector: the model
 * looks things up in parallel, does things, and answers, and the listener sees
 * each of those as it happens instead of waiting for the end. It uses what
 * DeepSeek-V4.1-Flash-1214 has that a JSON call never touched: tools called
 * several at a time, pictures, thinking, and an answer streamed as it is
 * written.
 *
 * Ollama streams one JSON object a line: `message.content` and
 * `message.thinking` a few letters at a time, a tool call whole, `done` at the
 * end. Nothing here throws for anything the network or the model does.
 *
 * Server-only, like ./ollama.
 */

import { aiConfig, aiConfigured, modelName, type AiConfig } from "./config";
import { CROWDED, visitor } from "../turns";
import { answered, refusal, refusedBy, spent, turn as myTurn, unanswered } from "./meter";
import {
  RETRYABLE,
  RETRY_DELAY_CAP_MS,
  RETRY_DELAY_MS,
  abortable,
  errorText,
  isRecord,
  post,
  readArgs,
  readCalls,
  redact,
  retryAfterMs,
  sleep,
  timerMs,
  toContent,
  type Call,
  type Naming,
  type ToolSpec,
  type WireToolCall,
} from "./ollama";

export interface Said {
  role: "system" | "user" | "assistant";
  content: string;
  /** Base64, with no `data:` in front. */
  images?: string[];
}

export interface TalkTool<T = unknown> extends Omit<ToolSpec<T>, "terminal"> {
  /** What it is doing, said to the listener. Nothing is shown without it. */
  doing?: (value: T) => string;
  /** Whether what came back was anything: a look-up that found nothing says so. */
  found?: (result: unknown) => boolean;
  /**
   * It gives something to the listener rather than to the model. A turn of
   * nothing but these, with something said, is the end of the answer.
   */
  closing?: boolean;
}

export type TalkEvent =
  | { type: "thinking" }
  | { type: "text"; text: string }
  /** The text so far was said on the way to a look-up, and isn't the answer. */
  | { type: "aside" }
  | { type: "step"; id: string; text: string; state: "on" | "done" | "none" };

export interface ConverseOptions {
  /** Sent in this order. What never changes goes first: the host keeps it warm. */
  messages: Said[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tools: TalkTool<any>[];
  onEvent: (e: TalkEvent) => void;
  /** Default 6. */
  maxRounds?: number;
  /** Look-ups in the whole answer. Default 24. */
  maxLookups?: number;
  /** When to stop looking things up and answer. Default: when the rounds run out. */
  lookForMs?: number;
  /** The whole answer. Default 50s. */
  deadlineMs?: number;
  /** Longest silence from the model. Default 25s. */
  silenceMs?: number;
  maxToolResultChars?: number;
  think?: boolean;
  temperature?: number;
  signal?: AbortSignal;
  config?: AiConfig;
}

export interface ConverseResult {
  /** cut: it had begun to answer. failed: it hadn't. crowded: everybody is asking at once, and there was no turn. */
  status: "answered" | "cut" | "failed" | "crowded" | "unconfigured";
  text: string;
  rounds: number;
  lookups: number;
  /** For the log. Never carries the key. */
  error?: string;
}

interface Turn {
  text: string;
  thinking: string;
  calls: Call[];
}
type Heard = { ok: true; turn: Turn } | { ok: false; status?: number; retryMs?: number; error: string; turn: Turn };

/** Lines of a body, whole, as they arrive. */
async function* linesOf(body: ReadableStream<Uint8Array>, signal: AbortSignal, heard: () => void): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  try {
    for (;;) {
      const { value, done } = await abortable(reader.read(), signal);
      if (done) break;
      heard();
      const parts = (rest + decoder.decode(value, { stream: true })).split("\n");
      rest = parts.pop()!;
      yield* parts;
    }
    yield rest + decoder.decode();
  } finally {
    // Whoever stopped listening stops the model writing.
    reader.cancel().catch(() => {});
  }
}

/** One turn of the model's, handed over as it comes. */
async function listen(cfg: AiConfig, payload: Naming, silenceMs: number, signal: AbortSignal, onEvent: (e: TalkEvent) => void, queued: (ms: number) => void): Promise<Heard> {
  const turn: Turn = { text: "", thinking: "", calls: [] };
  const who = visitor();
  const came = Date.now();
  let over: () => void;
  try {
    // Not counted as the model's silence: it hasn't been asked yet.
    over = await myTurn(signal);
    queued(Date.now() - came);
  } catch (err) {
    return { ok: false, error: errorText(err), turn };
  }
  const no = refusal();
  if (no) return over(), { ok: false, status: 402, error: no, turn };
  const ctl = new AbortController();
  const stop = () => ctl.abort(signal.reason);
  if (signal.aborted) stop();
  else signal.addEventListener("abort", stop, { once: true });
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let silent = true;
  const wait = () => {
    clearTimeout(quiet);
    quiet = setTimeout(() => {
      if (silent) unanswered(who);
      ctl.abort(new Error(`nothing for ${silenceMs}ms`));
    }, silenceMs);
  };
  const heard = () => {
    if (silent) answered();
    silent = false;
    wait();
  };
  wait();
  try {
    const res = await abortable(
      post(cfg, "/api/chat", payload, ctl.signal),
      ctl.signal
    );
    if (!res.ok || !res.body) {
      heard();
      const detail = await abortable(res.text(), ctl.signal).catch(() => "");
      refusedBy(res.status, detail);
      return { ok: false, status: res.status, retryMs: retryAfterMs(res.headers.get("retry-after")), error: `HTTP ${res.status}: ${redact(detail, cfg).replace(/\s+/g, " ").slice(0, 200)}`, turn };
    }
    let finished = false;
    for await (const line of linesOf(res.body, ctl.signal, heard)) {
      if (!line.trim()) continue;
      let part: unknown;
      try {
        part = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isRecord(part)) continue;
      if (typeof part.error === "string") return { ok: false, error: redact(part.error, cfg).slice(0, 200), turn };
      const m = isRecord(part.message) ? part.message : {};
      if (typeof m.thinking === "string" && m.thinking) {
        if (!turn.thinking) onEvent({ type: "thinking" });
        turn.thinking += m.thinking;
      }
      if (typeof m.content === "string" && m.content) {
        turn.text += m.content;
        onEvent({ type: "text", text: m.content });
      }
      turn.calls.push(...readCalls(m));
      if (part.done === true) {
        spent(part);
        finished = true;
        break;
      }
    }
    return finished ? { ok: true, turn } : { ok: false, error: "the answer stopped before its end", turn };
  } catch (err) {
    const why: unknown = ctl.signal.aborted ? ctl.signal.reason : err;
    return { ok: false, error: redact(errorText(why), cfg).slice(0, 200), turn };
  } finally {
    over();
    clearTimeout(quiet);
    signal.removeEventListener("abort", stop);
  }
}

type Wire = Said | { role: "assistant"; content: string; thinking?: string; tool_calls: WireToolCall[] } | { role: "tool"; tool_name: string; tool_call_id?: string; content: string };

/** All it has said is that it is about to look. "Let's see what's in there." and a card is no answer. */
const ONLY_STARTING =
  /^(?:(?:ok(?:ay)?|right|sure|alright|well|hm+)[,.!]?\s+)?(?:let(?:[’']s| us| me)\s+(?:just\s+)?(?:see|look|check|have a (?:look|dig)|take a look|find|dig|pull)|give me a (?:second|moment|minute)|one (?:moment|second)|(?:hang|hold) on)\b[^.!?…]*[.!?…:]*$/i;

export async function converse(opts: ConverseOptions): Promise<ConverseResult> {
  const cfg = opts.config ?? aiConfig();
  const maxRounds = opts.maxRounds ?? 6;
  const maxChars = opts.maxToolResultChars ?? 6_000;
  const silenceMs = timerMs(opts.silenceMs, 25_000);
  const byName = new Map(opts.tools.map((t) => [t.name, t]));
  const onEvent = (e: TalkEvent) => {
    try {
      opts.onEvent(e);
    } catch {
      /* whoever was listening has gone */
    }
  };

  let rounds = 0;
  let lookups = 0;
  let text = "";
  /** Something was put in front of them: enough of an answer, if the rest is lost. */
  let given = false;
  /** A beginning that was taken back: better than nothing, should nothing follow it. */
  let begun = "";
  const orBegun = () => {
    if (text.trim() || !begun) return;
    onEvent({ type: "text", text: begun });
    text = begun;
  };
  const end = (status: ConverseResult["status"], error?: string): ConverseResult => ({ status, text: text.trim(), rounds, lookups, ...(error ? { error } : {}) });
  if (!aiConfigured(cfg)) return end("unconfigured");

  const run = new AbortController();
  const deadline = setTimeout(() => run.abort(new Error("deadline")), timerMs(opts.deadlineMs, 50_000));
  const stop = () => run.abort(opts.signal?.reason);
  if (opts.signal?.aborted) stop();
  else opts.signal?.addEventListener("abort", stop, { once: true });

  const wire: Wire[] = [...opts.messages];
  const tools = opts.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  let think = opts.think ?? false;
  /** When it began, and later by as long as it stood in the queue: that isn't looking. */
  let from = Date.now();
  const queued = (ms: number) => void (from += ms);
  /** It has been told to answer with what it has. */
  let enough = false;
  /** Look-ups already made, by what was asked. */
  const made = new Set<string>();

  const ask = async (): Promise<Heard> => {
    const payload = () => ({ model: modelName(cfg), messages: wire, tools, stream: true, think, options: { temperature: opts.temperature } });
    const first = await listen(cfg, payload(), silenceMs, run.signal, onEvent, queued);
    if (first.ok || run.signal.aborted) return first;
    // A model that can't think says so, and can still answer.
    if (think && first.status === 400 && /think/i.test(first.error)) {
      think = false;
      return listen(cfg, payload(), silenceMs, run.signal, onEvent, queued);
    }
    if (first.status === undefined || !RETRYABLE.has(first.status)) return first;
    await sleep(Math.min(RETRY_DELAY_CAP_MS, first.retryMs ?? RETRY_DELAY_MS), run.signal);
    return listen(cfg, payload(), silenceMs, run.signal, onEvent, queued);
  };

  /** One call, start to finish. Never rejects. */
  const execute = async (call: Call, id: string): Promise<string> => {
    const tool = byName.get(call.name);
    if (!tool) return toContent({ error: `There is no tool called "${call.name}". There are: ${[...byName.keys()].join(", ")}.` }, maxChars);
    let step = "";
    let key = "";
    try {
      const args = readArgs(call.rawArgs);
      const parsed = args.ok ? tool.parse(args.value) : args;
      if (!parsed.ok) return toContent({ error: parsed.error }, maxChars);
      if (!tool.closing) {
        const same = `${tool.name} ${JSON.stringify(parsed.value)}`.toLowerCase();
        if (made.has(same)) return toContent({ error: "You have asked that already, and the answer is the same. Go by it." }, maxChars);
        made.add((key = same));
      }
      if (!tool.closing && (enough || ++lookups > (opts.maxLookups ?? 24))) return toContent({ error: "No more look-ups. Answer with what you have." }, maxChars);
      step = tool.doing?.(parsed.value) ?? "";
      if (step) onEvent({ type: "step", id, text: step, state: "on" });
      const result = await tool.run(parsed.value, { signal: run.signal });
      if (step) onEvent({ type: "step", id, text: step, state: tool.found?.(result) === false ? "none" : "done" });
      if (tool.closing && tool.found?.(result) !== false) given = true;
      return toContent(result, maxChars);
    } catch (err) {
      if (step) onEvent({ type: "step", id, text: step, state: "none" });
      // It fell over, which is no answer: this may be asked again.
      made.delete(key);
      return toContent({ error: errorText(err) }, maxChars);
    }
  };

  try {
    for (let round = 1; round <= maxRounds; round++) {
      const got = await ask();
      rounds = round;
      const { turn } = got;
      if (!got.ok) {
        text = turn.text || text;
        orBegun();
        return end(text.trim() || given ? "cut" : got.error === CROWDED ? "crowded" : "failed", got.error);
      }
      if (!turn.calls.length) {
        text = turn.text || text;
        orBegun();
        return end(text.trim() || given ? "answered" : "failed", text.trim() || given ? undefined : "it said nothing");
      }

      const closing = turn.calls.every((c) => byName.get(c.name)?.closing);
      if (closing) text = turn.text || text;
      else if (turn.text.trim()) onEvent({ type: "aside" });
      wire.push({
        role: "assistant",
        content: turn.text,
        ...(think && turn.thinking ? { thinking: turn.thinking } : {}),
        tool_calls: turn.calls.map((c) => {
          const args = readArgs(c.rawArgs);
          return { ...(c.id ? { id: c.id } : {}), function: { ...(c.index !== undefined ? { index: c.index } : {}), name: c.name, arguments: args.ok && isRecord(args.value) ? args.value : {} } };
        }),
      });
      // Every call of the turn starts before any of them is waited for.
      const results = await abortable(Promise.all(turn.calls.map((c, i) => execute(c, `${round}.${i}`))), run.signal).catch(() => null);
      if (!results) return end(text.trim() || given ? "cut" : "failed", errorText(run.signal.reason));
      const starting = !begun && round < maxRounds && ONLY_STARTING.test(text.trim());
      if (closing && given && text.trim() && !starting) return end("answered");
      turn.calls.forEach((c, i) => wire.push({ role: "tool", tool_name: c.name, ...(c.id ? { tool_call_id: c.id } : {}), content: results[i] }));
      if (closing && given && starting) {
        begun = text;
        text = "";
        onEvent({ type: "aside" });
        wire.push({ role: "system", content: "That was only a beginning, and they have the records in front of them. Now the answer itself, in words. Show nothing more." });
      }
      if (!enough && (round >= maxRounds - 1 || Date.now() - from > (opts.lookForMs ?? Infinity))) {
        enough = true;
        wire.push({ role: "system", content: "That was the last look-up. Answer now with what you have." });
      }
    }
    orBegun();
    return end(text.trim() || given ? "answered" : "failed", "it never got to an answer");
  } finally {
    clearTimeout(deadline);
    opts.signal?.removeEventListener("abort", stop);
  }
}
