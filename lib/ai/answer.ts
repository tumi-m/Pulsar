/**
 * One answer in a fixed shape, judged before it is taken.
 *
 * The model answers by calling a tool, which DeepSeek-V4.1-Flash-1214 does more
 * faithfully than writing JSON, and `read` says what is wrong with an answer in
 * words it can act on. It can look things up first, and look at pictures. A
 * model that only writes text is read as JSON.
 */
import type { AiConfig } from "./config";
import { parseLooseJSON, runToolLoop, type ChatMessage, type JSONSchema, type ToolSpec } from "./ollama";

export type Read<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export interface AnswerOptions<T> {
  system: string;
  user: string;
  /** Base64, with no `data:` in front. */
  images?: string[];
  answer: { name: string; description: string; parameters: JSONSchema };
  read: (args: unknown) => Read<T>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  lookups?: ToolSpec<any>[];
  think?: boolean;
  temperature?: number;
  /** Turns, corrections included. Default 3. */
  maxRounds?: number;
  requestTimeoutMs?: number;
  deadlineMs?: number;
  signal?: AbortSignal;
  config?: AiConfig;
  requireKey?: boolean;
}

export type Answered<T> = { ok: true; value: T } | { ok: false; why: string };

export async function answerWith<T>(o: AnswerOptions<T>): Promise<Answered<T>> {
  const message: ChatMessage = { role: "user", content: o.user, ...(o.images?.length ? { images: o.images } : {}) };
  let wrong: string[] = [];
  const out = await runToolLoop({
    system: o.system,
    messages: [message],
    tools: [
      ...(o.lookups ?? []),
      {
        ...o.answer,
        terminal: true,
        parse: (args: unknown) => ({ ok: true as const, value: args }),
        run: (args: unknown) => {
          const got = o.read(args);
          if (got.ok) return { accepted: true, result: got.value };
          wrong = got.errors;
          return { accepted: false, errors: got.errors };
        },
      },
    ],
    maxRounds: o.maxRounds ?? 3,
    requestTimeoutMs: o.requestTimeoutMs ?? 45_000,
    deadlineMs: o.deadlineMs ?? 120_000,
    think: o.think,
    temperature: o.temperature,
    signal: o.signal,
    config: o.config,
    requireKey: o.requireKey,
  });
  if (out.status === "submitted") return { ok: true, value: out.result as T };
  if (out.finalText) {
    const got = o.read(parseLooseJSON(out.finalText));
    if (got.ok) return got;
    wrong = got.errors;
  }
  return { ok: false, why: [out.error ?? out.status, ...wrong].join("; ") };
}
