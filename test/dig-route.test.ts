import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "@/lib/catalog";
import type { DigEvent } from "@/lib/dig/types";

/** /api/dig from end to end, with a scripted model behind it. */

const KEY = "sk-dig-route-key";
const lines = (...parts: object[]) => new Response(parts.map((p) => JSON.stringify(p)).join("\n"));
const turn = (content: string, calls: [string, unknown][] = []) =>
  lines({ message: { content } }, ...(calls.length ? [{ message: { content: "", tool_calls: calls.map(([name, args]) => ({ function: { name, arguments: args } })) } }] : []), { done: true });
const model = (...turns: Response[]) => vi.spyOn(globalThis, "fetch").mockImplementation(async () => turns.shift() ?? Promise.reject(new TypeError("fetch failed")));

const post = async (body: unknown, ip = "203.0.113.90") => {
  const { POST } = await import("@/app/api/dig/route");
  const res = await POST(new NextRequest("https://pulsar.example/api/dig", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  const text = await res.text();
  return { res, text, events: text.trim().split("\n").map((l) => JSON.parse(l) as DigEvent) };
};
const q = (content: string) => ({ messages: [{ role: "user", content }] });

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.example");
  vi.stubEnv("OLLAMA_API_KEY", KEY);
  vi.stubEnv("OLLAMA_MODEL", "");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("/api/dig", () => {
  it("answers in lines: the words, the records in full, and how it went", async () => {
    model(turn("Start here.", [["show_records", { title: "First", records: [{ number: 2, why: "It hums" }] }]]));
    const { res, events } = await post(q("one record"));
    expect(res.headers.get("content-type")).toContain("x-ndjson");
    expect(res.headers.get("cache-control")).toContain("no-store");
    // The last word of an answer waits until it can't become an address, so the words come in more than one piece.
    const [records, end] = events.slice(-2);
    const words = events.slice(0, -2);
    expect(words.every((e) => e.t === "text")).toBe(true);
    expect(words.map((e) => (e.t === "text" ? e.d : "")).join("")).toBe("Start here.");
    expect(records).toMatchObject({ t: "records", records: [{ release: { id: CATALOG[1].id }, why: "It hums" }] });
    expect(end).toMatchObject({ t: "end", how: "answered", model: expect.stringContaining("deepseek-v4.1-flash"), lookups: 0 });
  });
  it("sends the model the whole shop first and the question last", async () => {
    const spy = model(turn("Hello."));
    await post(q("hi there"));
    const sent = JSON.parse(String(spy.mock.calls[0][1]?.body));
    expect(sent.messages[0].content).toContain("THE SAMPLE BOOK");
    expect(sent.messages.at(-1)).toEqual({ role: "user", content: "hi there" });
    expect(sent.tools.map((t: { function: { name: string } }) => t.function.name)).toContain("make_crate");
  });
  it("shows the records an answer only named", async () => {
    const r = CATALOG[1];
    model(turn(`Put on ${r.title} by ${r.artist}.`));
    const { events } = await post(q("x"));
    expect(events.find((e) => e.t === "records")).toMatchObject({ records: [{ release: { id: r.id } }] });
  });
  it("ends with a reason, not an error, when there is nobody to ask", async () => {
    vi.stubEnv("OLLAMA_API_KEY", "");
    vi.stubEnv("OLLAMA_BASE_URL", "");
    const { res, events } = await post(q("x"));
    expect(res.status).toBe(200);
    expect(events).toEqual([{ t: "end", how: "off" }]);
  });
  it("doesn't let the key out when the host quotes it", async () => {
    model(new Response(`invalid key ${KEY}`, { status: 401 }));
    const { text, events } = await post(q("x"));
    expect(events.at(-1)).toMatchObject({ t: "end", how: "failed" });
    expect(text).not.toContain(KEY);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(KEY);
  });
  it("turns away what isn't a question, and more than it can carry", async () => {
    const spy = model();
    expect((await post("not json")).res.status).toBe(400);
    expect((await post({})).res.status).toBe(400);
    expect((await post("x".repeat(2_500_000))).res.status).toBe(413);
    expect(spy).not.toHaveBeenCalled();
  });
  it("answers sixty questions an hour from one place, and then says it is busy", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => turn("Yes."));
    let last;
    for (let i = 0; i < 61; i++) last = await post(q("x"), "203.0.113.91");
    expect(last!.events).toEqual([{ t: "end", how: "busy" }]);
    expect((await post(q("x"), "203.0.113.92")).events.at(-1)).toMatchObject({ how: "answered" });
  });
  it("says what the model here can do, and nothing about where it is", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ capabilities: ["completion", "tools", "vision", "thinking"] }));
    const { GET } = await import("@/app/api/dig/route");
    expect(await (await GET()).json()).toEqual({ on: true, name: "DeepSeek V4.1 Flash", picture: true, deep: true });
    vi.stubEnv("OLLAMA_API_KEY", "");
    vi.stubEnv("OLLAMA_BASE_URL", "");
    expect(await (await GET()).json()).toEqual({ on: false });
  });
});
