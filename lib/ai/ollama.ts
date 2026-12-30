/**
 * Pulsar — talking to the model.
 *
 * Every AI feature reaches DeepSeek through Ollama's POST /api/chat, configured
 * in lib/ai/config.ts. There are three shapes of conversation, two of them here:
 *
 *  • chatJSON — one request, one JSON answer. The quests' second try.
 *  • runToolLoop — the agent loop the quest master runs. The model calls
 *    read-only tools, reads their results, and finishes by calling a terminal
 *    tool (submit_quest) whose answer the SERVER judges. DeepSeek-V4.1-Flash-
 *    1214 can ask for several tools in one turn; those run concurrently, so
 *    five catalogue lookups cost one model round trip, not five.
 *  • converse (./converse) — the Selector's: tools and pictures, and the
 *    answer handed over word by word as it is written.
 *
 * None of them throws for anything the network or the model does. Every failure
 * comes back as a value the caller falls back on, because a quest or a
 * Selector answer must never depend on the model being up.
 *
 * Server-only: requests carry the API key. Client components must not import
 * this module, and nothing here logs or returns the key.
 */

import { aiConfig, aiConfigured, insteadOf, modelName, retire, type AiConfig } from "./config";
import { answered, refusal, refusedBy, spent, turn, unanswered } from "./meter";
import { visitor } from "../turns";

/** A JSON Schema object, passed to the model untouched. */
export type JSONSchema = Record<string, unknown>;

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
  /** Base64, with no `data:` in front. For a model that can see. */
  images?: string[];
}

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/* ── transport ──────────────────────────────────────────────────── */

/**
 * config.ts's own definition of "local": configured without a key. Asked
 * this way rather than with a copy of its regex so the two can't drift.
 */
const isLocal = (cfg: AiConfig) => aiConfigured({ ...cfg, apiKey: undefined });

export function requestHeaders(cfg: AiConfig): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  // A local Ollama needs no key, and the cloud key has no business on a
  // plain-http localhost port: it goes only to the host it was issued for.
  if (cfg.apiKey && !isLocal(cfg)) headers.Authorization = `Bearer ${cfg.apiKey}`;
  return headers;
}

const NO_SUCH_MODEL = new Set([404, 410]);
/** What is sent: a model by name, and whatever else. */
export type Naming = { model: string } & Record<string, unknown>;

/**
 * One request that names a model. When the host has retired that one, the same
 * request goes to the current one, and so does everything after it. If none of
 * them is there the fault is somewhere else, and the first refusal is the answer.
 */
export async function post(cfg: AiConfig, path: "/api/chat" | "/api/show", payload: Naming, signal: AbortSignal): Promise<Response> {
  const send = (body: Naming) => fetch(`${cfg.baseUrl}${path}`, { method: "POST", headers: requestHeaders(cfg), body: JSON.stringify(body), signal });
  const first = await send(payload);
  if (!NO_SUCH_MODEL.has(first.status)) return first;
  const missing = [payload.model];
  for (const model of insteadOf(payload.model, cfg)) {
    const res = await send({ ...payload, model });
    if (!NO_SUCH_MODEL.has(res.status)) {
      missing.forEach(retire);
      return res;
    }
    missing.push(model);
  }
  return first;
}

/**
 * Belt and braces: no error string leaves this module carrying the key.
 * Redact BEFORE any cut: a key straddling the cut loses its tail, no longer
 * matches, and its first characters would go out with the message.
 */
export function redact(text: string, cfg: AiConfig): string {
  return cfg.apiKey ? text.split(cfg.apiKey).join("[redacted]") : text;
}

/** setTimeout's ceiling. Past it (Infinity included) Node fires after 1 ms. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * A delay setTimeout will honour. Clamped, so a caller meaning "no real
 * limit" with Infinity gets ~24 days, not an instant timeout; NaN is no
 * limit at all, so the default stands.
 */
export function timerMs(ms: number | undefined, fallback: number): number {
  if (ms === undefined || Number.isNaN(ms)) return fallback;
  return Math.min(Math.max(0, ms), MAX_TIMER_MS);
}

/** Reject as soon as `signal` aborts, even if `p` never settles. */
export function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error("aborted"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error("aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      }
    );
  });
}

export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || ms <= 0) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

/** Retry-After as milliseconds: delta-seconds or an HTTP date. */
export function retryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const secs = Number(header);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

type Posted =
  | { ok: true; body: unknown }
  | { ok: false; kind: "http"; status: number; detail: string; retryAfterMs?: number }
  | { ok: false; kind: "timeout" | "aborted" | "network" | "parse"; detail: string };

/**
 * One POST to /api/chat. Its own timeout, plus the caller's signal (the
 * loop's deadline, or a route's). The fetch is also raced against the abort
 * so a transport that ignores its signal still can't outlive the deadline.
 */
async function postChat(
  cfg: AiConfig,
  payload: Naming,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<Posted> {
  const who = visitor();
  let over: () => void;
  try {
    over = await turn(signal);
  } catch (err) {
    return signal?.aborted ? { ok: false, kind: "aborted", detail: "aborted" } : { ok: false, kind: "http", status: 429, detail: errorText(err) };
  }
  const no = refusal();
  if (no) return over(), { ok: false, kind: "http", status: 402, detail: no };
  const ctl = new AbortController();
  let timedOut = false;
  let silent = true;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort(new Error("request timeout"));
  }, timeoutMs);
  const onAbort = () => ctl.abort(signal?.reason);
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const res = await abortable(
      post(cfg, "/api/chat", payload, ctl.signal),
      ctl.signal
    );
    silent = false;
    answered();
    const text = await abortable(res.text(), ctl.signal);
    if (!res.ok) {
      // Ollama explains itself as {"error": "..."}; keep it short for logs.
      let detail = text;
      try {
        const parsed: unknown = JSON.parse(text);
        if (isRecord(parsed) && typeof parsed.error === "string") detail = parsed.error;
      } catch {
        /* not JSON — keep the text */
      }
      refusedBy(res.status, detail);
      return {
        ok: false,
        kind: "http",
        status: res.status,
        detail: redact(detail, cfg).replace(/\s+/g, " ").trim().slice(0, 200),
        retryAfterMs: retryAfterMs(res.headers.get("retry-after")),
      };
    }
    try {
      const body: unknown = JSON.parse(text);
      spent(body);
      return { ok: true, body };
    } catch {
      return { ok: false, kind: "parse", detail: "response body was not JSON" };
    }
  } catch (err) {
    if (timedOut) {
      if (silent) unanswered(who);
      return { ok: false, kind: "timeout", detail: `timed out after ${timeoutMs}ms` };
    }
    if (signal?.aborted) return { ok: false, kind: "aborted", detail: "aborted" };
    // Node's fetch says only "fetch failed"; the reason (ECONNREFUSED,
    // ENOTFOUND, a TLS error) is on its cause, and is what a person needs.
    const c = err instanceof Error && isRecord(err.cause) ? err.cause : undefined;
    const cause = typeof c?.code === "string" ? c.code : typeof c?.message === "string" ? c.message : "";
    const detail = `${errorText(err)}${cause ? ` (${redact(cause, cfg).slice(0, 120)})` : ""}`;
    return { ok: false, kind: "network", detail: redact(detail, cfg) };
  } finally {
    over();
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/** The assistant message of a /api/chat response, or null if it has none. */
export function messageOf(body: unknown): Record<string, unknown> | null {
  return isRecord(body) && isRecord(body.message) ? body.message : null;
}

/* ── chatJSON ───────────────────────────────────────────────────── */

/**
 * Parse a model's JSON answer the forgiving way: strip a ``` fence, take the
 * text as JSON if it is an object or array, otherwise the outermost {…} in
 * it. Models wrap JSON in prose or fences even when told not to, and format
 * mode isn't honoured by every model. Returns undefined when nothing parses.
 */
export function parseLooseJSON(raw: string): unknown {
  let text = raw.trim();
  const fenced = text.match(/^```[\w-]*\s*([\s\S]*?)\s*```$/);
  if (fenced) text = fenced[1];
  try {
    const whole: unknown = JSON.parse(text);
    if (typeof whole === "object" && whole !== null) return whole;
  } catch {
    /* not bare JSON — look for an object inside it */
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

/**
 * The one JSON object a caller asked for, or null. Models sometimes wrap it
 * in an array — `[{…}]` — and the callers' old `/\{[\s\S]*\}/` extraction
 * took the object out of that, so this does too. Only a single object: the
 * old extraction failed to parse two or more, and so does this.
 */
export function jsonObject(data: unknown): Record<string, unknown> | null {
  const one = Array.isArray(data) && data.length === 1 ? data[0] : data;
  return isRecord(one) ? one : null;
}

export interface ChatJSONOptions {
  system: string;
  /** Prior turns, sent after the system prompt. */
  messages?: ChatMessage[];
  /** A user turn, sent after `messages`. */
  user?: string;
  /** Ollama structured output: "json", or a JSON Schema. Default "json". */
  format?: "json" | JSONSchema;
  temperature?: number;
  /** Default 20s. */
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Default: the configured model. */
  model?: string;
  /** Sent only when set: thinking costs latency a JSON extraction rarely needs. */
  think?: boolean;
  /** Default aiConfig(). For callers with their own fallback, e.g. the ingest job's local Ollama. */
  config?: AiConfig;
  /**
   * Default true: a non-local base URL without a key is "unconfigured", and
   * nothing is sent. False makes a base URL enough — for the ingest job,
   * which has always called whatever OLLAMA_BASE_URL names, keyless
   * self-hosted Ollamas on a LAN box or a docker-compose service included.
   * The key, when there is one, still goes only where requestHeaders says.
   */
  requireKey?: boolean;
}

export type ChatJSONResult =
  | { ok: true; data: unknown; raw: string }
  | { ok: false; reason: "unconfigured" | "http" | "timeout" | "parse" | "network"; status?: number };

/**
 * One JSON-only completion. Never throws. A caller's abort reads as
 * "timeout": the caller ran out of patience, which is what it handles.
 */
export async function chatJSON(opts: ChatJSONOptions): Promise<ChatJSONResult> {
  const cfg = opts.config ?? aiConfig();
  const usable = opts.requireKey === false ? Boolean(cfg.baseUrl) : aiConfigured(cfg);
  if (!usable) return { ok: false, reason: "unconfigured" };

  const messages: ChatMessage[] = [
    { role: "system", content: opts.system },
    ...(opts.messages ?? []),
    ...(opts.user !== undefined ? [{ role: "user" as const, content: opts.user }] : []),
  ];
  const posted = await postChat(
    cfg,
    {
      model: opts.model ?? modelName(cfg),
      stream: false,
      format: opts.format ?? "json",
      ...(opts.think !== undefined ? { think: opts.think } : {}),
      options: { temperature: opts.temperature },
      messages,
    },
    timerMs(opts.timeoutMs, 20_000),
    opts.signal
  );

  if (!posted.ok) {
    if (posted.kind === "http") return { ok: false, reason: "http", status: posted.status };
    if (posted.kind === "timeout" || posted.kind === "aborted") return { ok: false, reason: "timeout" };
    return { ok: false, reason: posted.kind };
  }
  const raw = messageOf(posted.body)?.content;
  if (typeof raw !== "string") return { ok: false, reason: "parse" };
  const data = parseLooseJSON(raw);
  if (data === undefined) return { ok: false, reason: "parse" };
  return { ok: true, data, raw };
}

/* ── runToolLoop ────────────────────────────────────────────────── */

export interface ToolContext {
  /** Aborts at the loop's deadline or the caller's abort. */
  signal: AbortSignal;
}

export type ToolParse<T> = { ok: true; value: T } | { ok: false; error: string };

export interface ToolSpec<T = unknown> {
  name: string;
  description: string;
  /** JSON Schema (type "object") the model sees. */
  parameters: JSONSchema;
  /**
   * Validates the model's arguments before `run` (zod, typically). The model
   * writes these, so they are untrusted; the error goes back to the model.
   */
  parse: (args: unknown) => ToolParse<T>;
  /** A throw is caught and returned to the model as {error}. */
  run: (value: T, ctx: ToolContext) => Promise<unknown> | unknown;
  /**
   * The tool that ends the run. Its `run` returns a TerminalOutcome: accepted
   * stops the loop with `result`; rejected sends `errors` back to the model.
   */
  terminal?: boolean;
}

export interface TerminalOutcome {
  accepted: boolean;
  errors?: string[];
  result?: unknown;
}

export type LoopEvent =
  | { type: "round"; round: number; ms: number; toolCalls: number }
  | { type: "tool"; round: number; name: string; ok: boolean; ms: number; error?: string }
  | { type: "submit"; round: number; name: string; accepted: boolean; errors?: string[] }
  | { type: "retry"; round: number; status: number; delayMs: number };

export interface ToolLoopOptions {
  system: string;
  messages: ChatMessage[];
  // Each tool has its own argument type; the loop only passes parse's output to run.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tools: ToolSpec<any>[];
  /** Model requests, rejected submissions included. Default 5. */
  maxRounds?: number;
  /** Non-terminal calls across the run. Default 24. */
  maxToolCalls?: number;
  /** Per model request. Default 25s. */
  requestTimeoutMs?: number;
  /** The whole run. Default 60s. */
  deadlineMs?: number;
  /** Each tool result, as sent back to the model. Default 6000. */
  maxToolResultChars?: number;
  /** Default false. */
  think?: boolean;
  temperature?: number;
  signal?: AbortSignal;
  /** Default: the configured model. */
  model?: string;
  /** Default aiConfig(). */
  config?: AiConfig;
  /** As chatJSON's: false makes a base URL enough. */
  requireKey?: boolean;
  /** Diagnostics. A throwing handler is ignored. */
  onEvent?: (e: LoopEvent) => void;
}

/**
 *  - submitted: the terminal tool accepted an answer; it is in `result`.
 *  - no_tool_calls: the model answered in text without calling a tool —
 *    tools unsupported or ignored; callers fall back. (In a loop with no
 *    terminal tool, a text answer after tool use ends the run this way too,
 *    with the answer in `finalText`.)
 *  - exhausted: rounds ran out, or the model stopped calling tools after a
 *    nudge, without an accepted submission.
 *  - timeout: the deadline, a request timeout, or a caller's timeout signal.
 *  - unconfigured: no model configured; nothing was sent.
 *  - error: HTTP / network / malformed response, or a caller's abort.
 */
export type LoopStatus = "submitted" | "no_tool_calls" | "exhausted" | "timeout" | "unconfigured" | "error";

export interface ToolCallRecord {
  name: string;
  ok: boolean;
  ms: number;
  round: number;
}

export interface ToolLoopResult {
  status: LoopStatus;
  result?: unknown;
  finalText?: string;
  /** Model requests answered. */
  rounds: number;
  /** Every call that was handled (budget refusals are not). */
  toolCalls: ToolCallRecord[];
  /**
   * Most non-terminal `run`s started together in one turn: what the loop
   * did. A call with bad arguments, an unknown name or no budget left never
   * starts, so this can be lower than what the model asked for.
   */
  maxParallel: number;
  /**
   * Most non-terminal calls the model asked for in one turn, run or not:
   * what the model did. > 1 means it called tools in parallel — the 1214
   * capability ai:probe checks, which one bad argument must not hide.
   */
  maxCallsPerTurn: number;
  error?: string;
}

/** Statuses worth one retry: rate limit and gateway trouble pass quickly. */
export const RETRYABLE = new Set([429, 502, 503, 504]);
export const RETRY_DELAY_MS = 500;
export const RETRY_DELAY_CAP_MS = 2_000;
/** Don't retry into a deadline that leaves the retry no time to answer. */
const RETRY_MIN_REMAINING_MS = 1_000;

export interface WireToolCall {
  id?: string;
  function: { index?: number; name: string; arguments: Record<string, unknown> };
}

type WireMessage =
  | { role: "system" | "user"; content: string; images?: string[] }
  | { role: "assistant"; content: string; thinking?: string; tool_calls?: WireToolCall[] }
  | { role: "tool"; tool_name: string; tool_call_id?: string; content: string };

export interface Call {
  id?: string;
  index?: number;
  name: string;
  /** As the model sent it: usually an object, sometimes a JSON string. */
  rawArgs: unknown;
}

/** Tool calls the response actually names; anything malformed is skipped. */
export function readCalls(message: Record<string, unknown>): Call[] {
  if (!Array.isArray(message.tool_calls)) return [];
  const calls: Call[] = [];
  for (const tc of message.tool_calls) {
    if (!isRecord(tc) || !isRecord(tc.function)) continue;
    const name = tc.function.name;
    if (typeof name !== "string" || !name) continue;
    calls.push({
      id: typeof tc.id === "string" && tc.id ? tc.id : undefined,
      index: typeof tc.function.index === "number" ? tc.function.index : undefined,
      name,
      rawArgs: tc.function.arguments,
    });
  }
  return calls;
}

/** Arguments as an object or a JSON string — some models double-encode. */
export function readArgs(raw: unknown): ToolParse<unknown> {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: {} };
  if (typeof raw !== "string") return { ok: true, value: raw };
  try {
    let value: unknown = JSON.parse(raw);
    if (typeof value === "string") value = JSON.parse(value);
    return { ok: true, value };
  } catch {
    return { ok: false, error: "Tool arguments were not valid JSON. Send them as a JSON object." };
  }
}

/** A tool result as the model reads it: JSON, capped, the cut marked. */
export function toContent(result: unknown, max: number): string {
  let text: string;
  try {
    text = JSON.stringify(result) ?? "null";
  } catch {
    text = JSON.stringify({ error: "The tool's result could not be serialised." });
  }
  if (text.length <= max) return text;
  const marker = ` …[truncated: ${text.length} chars total]`;
  // The cap is the contract, marker included: a caller sizing the model's
  // context on it must not get more, even when the cap is below the marker.
  return (text.slice(0, Math.max(0, max - marker.length)) + marker).slice(0, Math.max(0, max));
}

/**
 * The agent loop. Each round sends the transcript; the tool calls of a turn
 * run concurrently and their results go back in the model's call order; a
 * terminal call is judged last, after the lookups of the same turn have
 * returned, so its validator sees their evidence. Never throws, except for
 * programmer errors (duplicate tool names).
 */
export async function runToolLoop(opts: ToolLoopOptions): Promise<ToolLoopResult> {
  const cfg = opts.config ?? aiConfig();
  const maxRounds = opts.maxRounds ?? 5;
  const maxToolCalls = opts.maxToolCalls ?? 24;
  const requestTimeoutMs = timerMs(opts.requestTimeoutMs, 25_000);
  const deadlineMs = timerMs(opts.deadlineMs, 60_000);
  const maxChars = opts.maxToolResultChars ?? 6_000;

  const byName = new Map<string, ToolSpec<unknown>>();
  for (const tool of opts.tools) {
    if (byName.has(tool.name)) throw new Error(`runToolLoop: duplicate tool "${tool.name}"`);
    byName.set(tool.name, tool);
  }
  const terminalNames = opts.tools.filter((t) => t.terminal).map((t) => t.name);

  const records: ToolCallRecord[] = [];
  let rounds = 0;
  let maxParallel = 0;
  let maxCallsPerTurn = 0;
  const done = (status: LoopStatus, extra: Partial<ToolLoopResult> = {}): ToolLoopResult => ({
    status,
    rounds,
    // A copy: a tool still running past a timeout must not edit the result.
    toolCalls: [...records],
    maxParallel,
    maxCallsPerTurn,
    ...extra,
    ...(extra.error ? { error: redact(extra.error, cfg) } : {}),
  });
  const emit = (e: LoopEvent) => {
    try {
      opts.onEvent?.(e);
    } catch {
      /* diagnostics must never break the run */
    }
  };

  if (opts.requireKey === false ? !cfg.baseUrl : !aiConfigured(cfg)) return done("unconfigured");

  // One controller for the run: the deadline and the caller's signal both
  // abort it, and every request and every tool sees it.
  const run = new AbortController();
  const deadlineAt = Date.now() + deadlineMs;
  let deadlineHit = false;
  const deadline = setTimeout(() => {
    deadlineHit = true;
    run.abort(new Error("deadline"));
  }, deadlineMs);
  const onExternal = () => run.abort(opts.signal?.reason);
  if (opts.signal?.aborted) run.abort(opts.signal.reason);
  else opts.signal?.addEventListener("abort", onExternal, { once: true });

  const stopped = (): ToolLoopResult => {
    if (deadlineHit) return done("timeout", { error: `deadline of ${deadlineMs}ms reached` });
    const reason: unknown = opts.signal?.reason;
    // A caller passing AbortSignal.timeout() meant a deadline too. Duck-typed:
    // that reason is a DOMException, which isn't an Error in every runtime.
    if (isRecord(reason) && reason.name === "TimeoutError") {
      return done("timeout", { error: "the caller's timeout fired" });
    }
    return done("error", { error: "aborted" });
  };

  const wireTools = opts.tools.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
  const transcript: WireMessage[] = [{ role: "system", content: opts.system }, ...opts.messages];

  const ask = async (round: number): Promise<Posted> => {
    const payload = {
      model: opts.model ?? modelName(cfg),
      messages: transcript,
      tools: wireTools,
      stream: false,
      think: opts.think ?? false,
      options: { temperature: opts.temperature },
    };
    const first = await postChat(cfg, payload, requestTimeoutMs, run.signal);
    if (first.ok || first.kind !== "http" || !RETRYABLE.has(first.status)) return first;
    const delayMs = Math.min(RETRY_DELAY_CAP_MS, first.retryAfterMs ?? RETRY_DELAY_MS);
    if (deadlineAt - Date.now() < delayMs + RETRY_MIN_REMAINING_MS) return first;
    emit({ type: "retry", round, status: first.status, delayMs });
    await sleep(delayMs, run.signal);
    return postChat(cfg, payload, requestTimeoutMs, run.signal);
  };

  /** One non-terminal call, start to result. Never rejects. */
  const execute = async (call: Call, round: number, started: () => void): Promise<string> => {
    const t0 = Date.now();
    const finish = (result: unknown, ok: boolean, error?: string) => {
      const ms = Date.now() - t0;
      records.push({ name: call.name, ok, ms, round });
      emit({ type: "tool", round, name: call.name, ok, ms, ...(error ? { error } : {}) });
      return toContent(result, maxChars);
    };
    const tool = byName.get(call.name);
    if (!tool) {
      const error = `Unknown tool "${call.name}". Available tools: ${[...byName.keys()].join(", ")}.`;
      return finish({ error }, false, error);
    }
    try {
      const args = readArgs(call.rawArgs);
      if (!args.ok) return finish({ error: args.error }, false, args.error);
      const parsed = tool.parse(args.value);
      if (!parsed.ok) return finish({ error: parsed.error }, false, parsed.error);
      started();
      return finish(await tool.run(parsed.value, { signal: run.signal }), true);
    } catch (err) {
      const error = errorText(err);
      return finish({ error }, false, error);
    }
  };

  /** The terminal call: the tool judges the submission. Never rejects. */
  const submit = async (call: Call, tool: ToolSpec<unknown>, round: number) => {
    const t0 = Date.now();
    let outcome: TerminalOutcome;
    try {
      const args = readArgs(call.rawArgs);
      const parsed = args.ok ? tool.parse(args.value) : args;
      if (!parsed.ok) outcome = { accepted: false, errors: [parsed.error] };
      else {
        const out: unknown = await tool.run(parsed.value, { signal: run.signal });
        outcome = isRecord(out)
          ? {
              accepted: out.accepted === true,
              errors: Array.isArray(out.errors) ? out.errors.map(String) : undefined,
              result: out.result,
            }
          : { accepted: false, errors: ["The submission could not be checked."] };
      }
    } catch (err) {
      outcome = { accepted: false, errors: [errorText(err)] };
    }
    records.push({ name: call.name, ok: outcome.accepted, ms: Date.now() - t0, round });
    emit({ type: "submit", round, name: call.name, accepted: outcome.accepted, errors: outcome.errors });
    return outcome;
  };

  try {
    let budget = maxToolCalls;
    let usedTools = false;
    let nudged = false;

    for (let round = 1; round <= maxRounds; round++) {
      if (run.signal.aborted) return stopped();
      const t0 = Date.now();
      const reply = await ask(round);
      if (run.signal.aborted) return stopped();
      if (!reply.ok) {
        if (reply.kind === "timeout") return done("timeout", { error: `request ${reply.detail}` });
        if (reply.kind === "http") return done("error", { error: `HTTP ${reply.status}: ${reply.detail}` });
        return done("error", { error: `${reply.kind}: ${reply.detail}` });
      }
      const message = messageOf(reply.body);
      if (!message) return done("error", { error: "parse: the response had no message" });
      rounds = round;

      const text = typeof message.content === "string" ? message.content : "";
      const calls = readCalls(message);
      emit({ type: "round", round, ms: Date.now() - t0, toolCalls: calls.length });

      if (calls.length === 0) {
        if (!usedTools || terminalNames.length === 0) return done("no_tool_calls", { finalText: text });
        // It researched, then answered in prose. One reminder usually gets
        // the submission; prose itself is never read as the answer.
        if (!nudged && round < maxRounds) {
          nudged = true;
          transcript.push({ role: "assistant", content: text });
          transcript.push({
            role: "user",
            content: `Submit your answer by calling ${terminalNames.join(" or ")}. A plain-text reply is not read.`,
          });
          continue;
        }
        return done("exhausted", { finalText: text, error: "the model stopped calling tools without submitting" });
      }
      usedTools = true;

      // The assistant turn goes back with its calls, arguments as objects:
      // Ollama reads them as a map and rejects a string there.
      transcript.push({
        role: "assistant",
        content: text,
        ...(opts.think && typeof message.thinking === "string" ? { thinking: message.thinking } : {}),
        tool_calls: calls.map((c) => {
          const args = readArgs(c.rawArgs);
          return {
            ...(c.id ? { id: c.id } : {}),
            function: {
              ...(c.index !== undefined ? { index: c.index } : {}),
              name: c.name,
              arguments: args.ok && isRecord(args.value) ? args.value : {},
            },
          };
        }),
      });

      const contents: string[] = new Array(calls.length);
      const terminalAt: number[] = [];
      const batch: number[] = [];
      calls.forEach((call, i) => {
        if (byName.get(call.name)?.terminal) terminalAt.push(i);
        // Submissions don't spend the budget: refusing one would only burn
        // a round on a model that is trying to finish.
        else if (budget > 0) {
          budget--;
          batch.push(i);
        } else {
          const error = `Tool budget exhausted (${maxToolCalls} calls). Use what you have${
            terminalNames.length ? ` and call ${terminalNames.join(" or ")}` : ""
          }.`;
          contents[i] = toContent({ error }, maxChars);
          emit({ type: "tool", round, name: call.name, ok: false, ms: 0, error });
        }
      });
      maxCallsPerTurn = Math.max(maxCallsPerTurn, calls.length - terminalAt.length);

      // The point of 1214's parallel tool calling: every lookup of the turn
      // starts before any of them is awaited.
      let started = 0;
      const ran = await abortable(
        Promise.all(batch.map((i) => execute(calls[i], round, () => started++))),
        run.signal
      ).catch(() => null);
      if (!ran) return stopped();
      batch.forEach((i, k) => (contents[i] = ran[k]));
      maxParallel = Math.max(maxParallel, started);

      for (const [k, i] of terminalAt.entries()) {
        if (k > 0) {
          contents[i] = toContent({ error: "Only one submission per turn is read; this one was ignored." }, maxChars);
          continue;
        }
        const tool = byName.get(calls[i].name)!;
        const outcome = await abortable(submit(calls[i], tool, round), run.signal).catch(() => null);
        if (!outcome) return stopped();
        if (outcome.accepted) return done("submitted", { result: outcome.result });
        contents[i] = toContent({ accepted: false, errors: outcome.errors ?? [] }, maxChars);
      }

      calls.forEach((call, i) =>
        transcript.push({
          role: "tool",
          tool_name: call.name,
          ...(call.id ? { tool_call_id: call.id } : {}),
          content: contents[i],
        })
      );
    }
    return done("exhausted", { error: `no accepted submission after ${maxRounds} rounds` });
  } finally {
    clearTimeout(deadline);
    opts.signal?.removeEventListener("abort", onExternal);
  }
}
