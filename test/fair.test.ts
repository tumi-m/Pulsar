import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * What one visitor can do to the others. Each of these was done to the first
 * draft by its reviewer, and worked.
 */

const json = (b: unknown, status = 200) => Response.json(b, { status });
const NEVER = (_u: unknown, init?: RequestInit) => new Promise<Response>((_, no) => init?.signal?.addEventListener("abort", () => no(init.signal!.reason), { once: true }));

beforeEach(() => {
  vi.resetModules();
  for (const name of ["desk", "asking", "shops", "musicbrainz"]) delete (globalThis as { [k: symbol]: unknown })[Symbol.for(`pulsar.${name}`)];
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the model", () => {
  /** The host as it is: three at a time, and a refusal for the fourth. */
  const host = (ms: number, answer = true) => {
    const seen = { now: 0, most: 0, refused: 0, asked: 0 };
    vi.stubEnv("OLLAMA_BASE_URL", "https://model.example");
    vi.stubEnv("OLLAMA_API_KEY", "k");
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (!String(url).endsWith("/api/chat")) return json({}, 404);
      seen.asked++;
      if (!answer) return NEVER(url, init);
      if (seen.now >= 3) return seen.refused++, json({ error: "too many concurrent requests, upgrade for more" }, 429);
      seen.most = Math.max(seen.most, ++seen.now);
      await new Promise((r) => setTimeout(r, ms));
      seen.now--;
      return new Response('{"message":{"content":"Here you are."}}\n{"done":true}\n');
    });
    return seen;
  };
  const dig = async (ip: string, text = "something for the rain") => {
    const { POST } = await import("@/app/api/dig/route");
    const res = await POST(new NextRequest("https://x.example/api/dig", { method: "POST", headers: { "x-forwarded-for": ip, "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: text }] }) }));
    const events = (await res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l) as { t: string; how?: string });
    return events.at(-1)?.how;
  };

  it("one visitor's twenty questions leave everybody else theirs", async () => {
    const seen = host(120);
    const flood = Array.from({ length: 20 }, () => dig("9.9.9.9"));
    await new Promise((r) => setTimeout(r, 30));
    const others = await Promise.all(["1.1.1.1", "2.2.2.2", "3.3.3.3", "4.4.4.4"].map((ip) => dig(ip)));
    expect(others).toEqual(["answered", "answered", "answered", "answered"]);
    const theirs = await Promise.all(flood);
    // As many as one person has any use for, and the rest told so at once.
    expect(theirs.filter((x) => x === "answered")).toHaveLength(6);
    expect(theirs.filter((x) => x === "crowded")).toHaveLength(14);
    // It never saw a fourth, so it never refused one.
    expect(seen).toMatchObject({ most: 3, refused: 0, asked: 10 });
  });

  it("three silences of one visitor's are that visitor's, and a fourth from somebody else is the model's", async () => {
    vi.useFakeTimers();
    host(0, false);
    const { converse } = await import("@/lib/ai/converse");
    const { nowServing } = await import("@/lib/turns");
    const ask = async (who: string) => {
      const from = Date.now();
      const going = Promise.resolve().then(() => (nowServing(who), converse({ tools: [], messages: [{ role: "user", content: "?" }], onEvent: () => {}, silenceMs: 25_000 })));
      for (let i = 0; i < 26; i++) await vi.advanceTimersByTimeAsync(1_000);
      return (await going, (await going).error!.includes("isn't answering") ? 0 : Date.now() - from);
    };
    for (let i = 0; i < 3; i++) expect(await ask("odd")).toBeGreaterThan(0);
    expect(await ask("odd")).toBe(0);
    // Somebody else still gets to ask, and it is quiet for them as well.
    expect(await ask("next")).toBeGreaterThan(0);
    expect(await ask("another")).toBe(0);
  });

  it("isn't rested for ten minutes because it was asked too much at once", async () => {
    const { refusal, refusedBy, _resetMeter } = await import("@/lib/ai/meter");
    refusedBy(429, "too many concurrent requests, please upgrade your plan");
    expect(refusal()).toBeNull();
    refusedBy(429, "you have reached your weekly usage limit, upgrade for more");
    expect(refusal()).toMatch(/allowance/);
    _resetMeter();
  });
});

describe("the catalogues", () => {
  /** With the pacing underneath, as the server has it (instrumentation.ts). */
  const under = async (answer: (url: string) => Response | Promise<Response>) => {
    const { paceUnderCache } = await import("@/lib/musicbrainz");
    const asked: { at: number; url: string }[] = [];
    vi.stubGlobal("fetch", paceUnderCache((async (url: string) => (asked.push({ at: Date.now(), url: String(url) }), answer(String(url)))) as typeof fetch));
    return asked;
  };

  it("a visitor with one song is answered while another asks about sixty", async () => {
    const asked = await under((u) => json(u.includes("musicbrainz") ? { recordings: [] } : { results: [], data: [] }));
    const { GET } = await import("@/app/api/samples/route");
    const ask = async (ip: string, t: string) => ((await (await GET(new NextRequest(`https://x.example/api/samples?artist=Unheard&title=${t}`, { headers: { "x-forwarded-for": ip } }))).json()) as { whole: boolean }).whole;
    const flood = Array.from({ length: 60 }, (_, i) => ask("9.9.9.9", `Flood${i}`));
    await new Promise((r) => setTimeout(r, 1_000));
    expect(await ask("8.8.8.8", "Second")).toBe(true);
    // It was the whole line that was theirs, before: some of theirs are still refused.
    expect((await Promise.all(flood)).filter((x) => !x).length).toBeGreaterThan(20);
    const mb = asked.filter((x) => x.url.includes("musicbrainz")).map((x) => x.at);
    expect(Math.max(...mb.map((t) => mb.filter((u) => u >= t && u < t + 1_000).length))).toBeLessThanOrEqual(5);
  }, 20_000);

  it("Deezer isn't sent more than its fifty in five seconds, whatever is asked", async () => {
    vi.useFakeTimers();
    const asked = await under(() => json({ data: [] }));
    const { nowServing } = await import("@/lib/turns");
    const all = Array.from({ length: 200 }, (_, i) => Promise.resolve().then(() => (nowServing(`v${i % 7}`), fetch(`https://api.deezer.com/search?q=${i}`))).then((r) => r.status));
    await vi.advanceTimersByTimeAsync(10_000);
    const said = await Promise.all(all);
    expect(asked.length).toBeLessThanOrEqual(50);
    expect(said.filter((s) => s === 200)).toHaveLength(asked.length);
    expect(said.filter((s) => s === 503)).toHaveLength(200 - asked.length);
  });

  it("when Apple has had enough of us it is left alone, and then asked again", async () => {
    vi.useFakeTimers();
    let status = 403;
    const asked = await under(() => json({ results: [] }, status));
    const ask = async () => (await fetch("https://itunes.apple.com/search?term=x")).status;
    expect(await ask()).toBe(403);
    for (let i = 0; i < 20; i++) expect(await ask()).toBe(503);
    expect(asked).toHaveLength(1);
    status = 200;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await ask()).toBe(200);
  });

  it("the feed, which is nobody's, waits for its sixty and doesn't come out thin", async () => {
    vi.useFakeTimers();
    await under(() => json({ data: [] }));
    const { nowServing } = await import("@/lib/turns");
    const all = Promise.all(Array.from({ length: 60 }, (_, i) => fetch(`https://api.deezer.com/chart/${i}`).then((r) => r.status)));
    await vi.advanceTimersByTimeAsync(500);
    // And whoever presses play in the middle of it isn't behind it.
    const from = Date.now();
    const song = Promise.resolve().then(() => (nowServing("somebody"), fetch("https://api.deezer.com/search?q=x"))).then((r) => [r.status, Date.now() - from]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await all).toEqual(Array(60).fill(200));
    const [status, waited] = await song;
    expect(status).toBe(200);
    expect(waited).toBeLessThan(500);
  });

  // Next keeps any 200, and Deezer says no with one.
  it("a refusal of Deezer's is never what is kept about an artist", async () => {
    vi.useFakeTimers();
    let says: unknown = { error: { type: "Exception", message: "Quota limit exceeded", code: 4 } };
    const asked = await under(() => json(says));
    const ask = async () => (await fetch("https://api.deezer.com/search/artist?q=x")).status;
    expect(await ask()).toBe(429);
    expect(await ask()).toBe(503);
    expect(asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5_000);
    says = { error: { type: "DataException", message: "no data", code: 800 } };
    expect(await ask()).toBe(200);
    says = { data: [{ title: "Error", error: "not one of these" }] };
    const res = await fetch("https://api.deezer.com/search/artist?q=y");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(says);
  });

  it("a wall of covers doesn't keep its own visitor from hearing a song", async () => {
    await under(() => json({ results: [], data: [], "release-groups": [] }));
    const artwork = (await import("@/app/api/artwork/route")).GET;
    const preview = (await import("@/app/api/preview/route")).GET;
    const req = (path: string) => new NextRequest(`https://x.example${path}`, { headers: { "x-forwarded-for": "7.7.7.7" } });
    const wall = Array.from({ length: 80 }, (_, i) => artwork(req(`/api/artwork?artist=Nobody${i}&title=Nothing${i}`)));
    await new Promise((r) => setTimeout(r, 300));
    const from = Date.now();
    const res = await preview(req("/api/preview?artist=Somebody&title=A%20Song"));
    // Everybody was asked and had nothing: an answer, and not "couldn't look".
    expect(res.status).toBe(404);
    expect(Date.now() - from).toBeLessThan(3_000);
    await Promise.all(wall);
  }, 20_000);
});

describe("YouTube", () => {
  const ask = async (ip: string, n: number) => {
    const { GET } = await import("@/app/api/ytvideo/route");
    return (await (await GET(new NextRequest(`https://x.example/api/ytvideo?artist=Unheard&title=Song${n}`, { headers: { "x-forwarded-for": ip } }))).json()) as { reason: string };
  };
  it("has a day's searches for more than one person, and isn't asked when they are gone", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "k");
    let asked = 0;
    let left = true;
    vi.stubGlobal("fetch", async () => (asked++, left ? json({ items: [] }) : json({ error: { errors: [{ reason: "quotaExceeded" }] } }, 403)));
    for (let i = 0; i < 100; i++) await ask("9.9.9.9", i);
    expect(asked).toBe(40);
    expect((await ask("8.8.8.8", 1)).reason).toBe("not-found");
    left = false;
    for (let i = 0; i < 5; i++) expect((await ask("8.8.8.8", i)).reason).toBe("api-error");
    expect(asked).toBe(42);
  });
});

describe("the home page", () => {
  it("stays as it is when the archive can't be read, and is still built without one", async () => {
    vi.doMock("@/lib/supabase", () => ({ getReleases: () => Promise.reject(new Error("no database")) }));
    vi.doMock("@/lib/feed-kept", () => ({ keptFeed: async () => [] }));
    const page = (await import("@/app/page")).default;
    await expect(page()).rejects.toThrow("no database");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    await expect(page()).resolves.toBeTruthy();
    vi.doUnmock("@/lib/supabase");
    vi.doUnmock("@/lib/feed-kept");
  });
});
