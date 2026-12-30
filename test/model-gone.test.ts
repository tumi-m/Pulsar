import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AiConfig } from "@/lib/ai/config";
import { converse } from "@/lib/ai/converse";
import { _resetMeter } from "@/lib/ai/meter";
import { chatJSON } from "@/lib/ai/ollama";

const config = { baseUrl: "http://localhost:11434", model: "a-model" } as AiConfig;
/** A host that takes the question and never says a word. */
const never = (_u: unknown, init?: RequestInit) => new Promise<Response>((_, no) => init?.signal?.addEventListener("abort", () => no(init.signal!.reason), { once: true }));
let host = vi.fn(never);

const talk = async () => {
  const from = Date.now();
  const going = converse({ config, tools: [], messages: [{ role: "user", content: "hello" }], onEvent: () => {}, silenceMs: 25_000 });
  await vi.advanceTimersByTimeAsync(25_000);
  const got = await going;
  return { status: got.status, error: got.error, asked: host.mock.calls.length, from };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.spyOn(console, "error").mockImplementation(() => {});
  _resetMeter();
  host = vi.fn(never);
  vi.stubGlobal("fetch", (...a: Parameters<typeof never>) => host(...a));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  _resetMeter();
});

it("three silences in a row, and nobody waits for the fourth", async () => {
  for (let i = 1; i <= 3; i++) expect((await talk()).asked).toBe(i);
  const now = Date.now();
  const got = await converse({ config, tools: [], messages: [{ role: "user", content: "hello" }], onEvent: () => {} });
  expect(got.error).toMatch(/isn't answering/);
  expect(await chatJSON({ config, system: "s", messages: [{ role: "user", content: "{}" }] })).toMatchObject({ ok: false });
  expect(Date.now()).toBe(now);
  expect(host).toHaveBeenCalledTimes(3);

  // A minute on one goes to see, by itself, and what it hears is good for all.
  await vi.advanceTimersByTimeAsync(60_000);
  host = vi.fn(async () => new Response('{"message":{"content":"hello"}}\n{"done":true}\n'));
  for (let i = 0; i < 3; i++) expect((await talk()).status).toBe("answered");
  expect(host).toHaveBeenCalledTimes(3);
});

it("a refusal is an answer, and a job at night goes on trying", async () => {
  for (let i = 0; i < 2; i++) await talk();
  host = vi.fn(async () => new Response("busy", { status: 500 }));
  await talk();
  host = vi.fn(never);
  for (let i = 1; i <= 2; i++) expect((await talk()).asked).toBe(i);

  _resetMeter();
  vi.stubEnv("NEXT_RUNTIME", "");
  host = vi.fn(never);
  for (let i = 1; i <= 5; i++) expect((await talk()).asked).toBe(i);
});
