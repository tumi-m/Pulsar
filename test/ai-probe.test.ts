import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { probe, PROBE_TOOLS } from "@/scripts/ai/probe-tools";

/**
 * `npm run ai:probe` against a scripted model. What matters: it reports tool
 * calls and parallelism truthfully, exits with the right code, and never
 * prints the key.
 */

const KEY = "sk-probe-test-key";

beforeEach(() => {
  vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.example");
  vi.stubEnv("OLLAMA_API_KEY", KEY);
  vi.stubEnv("OLLAMA_MODEL", "");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const turn = (message: Record<string, unknown>) =>
  new Response(JSON.stringify({ message: { role: "assistant", content: "", ...message }, done: true }));
const calls = (...c: [string, Record<string, unknown>][]) =>
  turn({ tool_calls: c.map(([name, args], i) => ({ id: `c${i}`, function: { index: i, name, arguments: args } })) });

function modelSays(...replies: Response[]) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    const next = replies.shift();
    if (!next) throw new TypeError("fetch failed");
    return next;
  });
}

const ORIGIN: [string, Record<string, unknown>] = ["lookup_artist_origin", { artist: "Velvet Static" }];
const YEAR: [string, Record<string, unknown>] = ["lookup_album_year", { artist: "The Lantern Choir", album: "Salt Hymns" }];
const ANSWER: [string, Record<string, unknown>] = ["answer", { text: "Tromsø; 2011." }];

describe("ai:probe", () => {
  it("passes, and says so, when the model calls both lookups in one turn", async () => {
    modelSays(calls(ORIGIN, YEAR), calls(ANSWER));
    const { code, lines } = await probe();
    const out = lines.join("\n");
    expect(code).toBe(0);
    expect(out).toMatch(/model {6}deepseek-v4\.1-flash:1214-cloud @ ollama\.example/);
    expect(out).toMatch(/status {5}submitted/);
    expect(out).toMatch(/tool calls 3 \(lookup_artist_origin, lookup_album_year, answer\)/);
    expect(out).toMatch(/PASS — tool calls returned; parallel: yes, 2 calls in one turn\./);
    expect(out).not.toContain(KEY);
  });

  it("passes but reports no parallelism for one call per turn", async () => {
    modelSays(calls(ORIGIN), calls(YEAR), calls(ANSWER));
    const { code, lines } = await probe();
    expect(code).toBe(0);
    expect(lines.at(-1)).toBe("PASS — tool calls returned; parallel: no, one call per turn.");
  });

  it("still says parallel when one of the turn's calls had a bad argument and never ran", async () => {
    // Both lookups in one turn, the album one with `title` for `album`; it is
    // fixed next turn. The model DID call tools in parallel.
    const badYear: [string, Record<string, unknown>] = ["lookup_album_year", { artist: "The Lantern Choir", title: "Salt Hymns" }];
    modelSays(calls(ORIGIN, badYear), calls(YEAR), calls(ANSWER));
    const { code, lines } = await probe();
    expect(code).toBe(0);
    expect(lines[1]).toMatch(/^ {2}round 1: 2 tool call\(s\), \d+ms$/);
    expect(lines).toContain("parallel   2 asked in one turn at most, 1 ran together");
    expect(lines.at(-1)).toBe("PASS — tool calls returned; parallel: yes, 2 calls in one turn.");
  });

  it("fails when the model answers in text", async () => {
    modelSays(turn({ content: "Velvet Static are from Oslo." }));
    const { code, lines } = await probe();
    expect(code).toBe(1);
    expect(lines.at(-1)).toMatch(/^FAIL — the model answered in text without calling a tool/);
  });

  it("fails on a model error, without leaking the key", async () => {
    modelSays(new Response(JSON.stringify({ error: `unauthorized: ${KEY}` }), { status: 401 }));
    const { code, lines } = await probe();
    expect(code).toBe(1);
    expect(lines.join("\n")).not.toContain(KEY);
  });

  it("exits 2 with setup instructions when nothing is configured", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "");
    const spy = vi.spyOn(globalThis, "fetch");
    const { code, lines } = await probe();
    expect(code).toBe(2);
    expect(spy).not.toHaveBeenCalled();
    const out = lines.join("\n");
    expect(out).toMatch(/OLLAMA_BASE_URL=/);
    expect(out).toMatch(/OLLAMA_API_KEY=/);
    expect(out).toMatch(/OLLAMA_MODEL=deepseek-v4\.1-flash:1214-cloud/);
  });

  it("names the missing key when only the URL is set", async () => {
    vi.stubEnv("OLLAMA_API_KEY", "");
    const { code, lines } = await probe();
    expect(code).toBe(2);
    expect(lines[0]).toMatch(/ollama\.example but OLLAMA_API_KEY is not set/);
  });

  it("its fake tools look up their fake data", async () => {
    const [origin, year] = PROBE_TOOLS;
    const signal = new AbortController().signal;
    const o = origin.parse({ artist: "velvet static" });
    expect(o.ok && (await origin.run(o.value as never, { signal }))).toEqual({
      artist: "velvet static",
      origin: "Tromsø, Norway",
    });
    expect(year.parse({ artist: "x" })).toEqual({ ok: false, error: "artist and album are required" });
  });
});
