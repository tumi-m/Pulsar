import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { DEFAULT_MODEL } from "@/lib/ai/config";
import type { Release } from "@/lib/types";

/**
 * The three pre-quest AI callers — the Selector (/api/ask), the reranker and
 * the ingest curator — now read their model from lib/ai/config.ts and talk
 * through chatJSON. Their response shapes and fallbacks must not have moved;
 * these drive the real handlers against a mocked /api/chat.
 */

const CLOUD = "https://ollama.example";
const KEY = "sk-route-test-key";

beforeEach(() => {
  vi.resetModules(); // fresh rate-limit buckets per test
  vi.stubEnv("OLLAMA_BASE_URL", CLOUD);
  vi.stubEnv("OLLAMA_API_KEY", KEY);
  vi.stubEnv("OLLAMA_MODEL", "");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function post(url: string, body: unknown, raw = JSON.stringify(body)) {
  return new NextRequest(url, {
    method: "POST",
    body: raw,
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
  });
}

const reply = (content: string, status = 200) =>
  new Response(JSON.stringify(status === 200 ? { message: { role: "assistant", content } } : { error: content }), {
    status,
  });

/** A request body as sent: read loosely, since each test checks its own corner. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sent = any;

function modelSays(...replies: Response[]) {
  const sent: { url: string; headers: Record<string, string>; body: Sent }[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    sent.push({
      url: String(url),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body)),
    });
    const next = replies.shift();
    if (!next) throw new TypeError("fetch failed");
    return next;
  });
  return { spy, sent };
}

describe("/api/ask", () => {
  const ask = async (prompt: string) => {
    const { POST } = await import("@/app/api/ask/route");
    const res = await POST(post("https://pulsar.example/api/ask", { prompt }));
    return { status: res.status, body: await res.json() };
  };

  it("extracts signals with the default model, clamped to what the app knows", async () => {
    const { sent } = modelSays(
      reply('```json\n{"moods":["tender","sleepy"],"genres":["ambient"],"decades":["1990","90s"],"freeText":"rain"}\n```')
    );
    const { status, body } = await ask("tender 90s ambient for rain");
    expect(status).toBe(200);
    expect(body).toEqual({
      moods: ["tender"],
      genres: ["ambient"],
      decades: ["1990"],
      freeText: "rain",
      source: "llm",
      model: DEFAULT_MODEL,
    });
    expect(sent[0].url).toBe(`${CLOUD}/api/chat`);
    expect(sent[0].headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(sent[0].body).toMatchObject({
      model: "deepseek-v4.1-flash:1214-cloud",
      stream: false,
      format: "json",
      options: { temperature: 0.4 },
    });
    expect(sent[0].body.messages[1]).toEqual({ role: "user", content: "tender 90s ambient for rain" });
  });

  it("falls back to the keyword parse with no model, without calling one", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "");
    const spy = vi.spyOn(globalThis, "fetch");
    const { body } = await ask("dreamy");
    expect(body).toEqual({ moods: [], genres: [], decades: [], freeText: "dreamy", source: "fallback" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("falls back on a model error, garbage, or an unreachable model", async () => {
    modelSays(reply("overloaded", 500), reply("no json at all"), reply("[1,2]"));
    for (let i = 0; i < 4; i++) {
      const { status, body } = await ask("dreamy");
      expect(status).toBe(200);
      expect(body).toEqual({ moods: [], genres: [], decades: [], freeText: "dreamy", source: "fallback" });
    }
  });

  it("answers an empty prompt without calling the model", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const { body } = await ask("   ");
    expect(body).toEqual({ moods: [], genres: [], decades: [], freeText: "", source: "fallback" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("keeps its per-IP ceiling", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "");
    const { POST } = await import("@/app/api/ask/route");
    let last: Response | null = null;
    for (let i = 0; i < 11; i++) last = await POST(post("https://pulsar.example/api/ask", { prompt: "x" }));
    expect(last!.status).toBe(429);
  });

  it("works with a local Ollama, which needs no key", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "http://localhost:11434");
    vi.stubEnv("OLLAMA_API_KEY", "");
    const { sent } = modelSays(reply('{"moods":["raw"],"genres":[],"decades":[],"freeText":""}'));
    const { body } = await ask("raw");
    expect(body.source).toBe("llm");
    expect(sent[0].headers.Authorization).toBeUndefined();
  });

  it("still accepts the one object wrapped in an array, as the old extraction did", async () => {
    modelSays(reply('[{"moods":["raw"],"genres":["rock"],"decades":[],"freeText":"x"}]'), reply('[{"moods":[]},{"moods":[]}]'));
    expect((await ask("raw rock")).body).toMatchObject({ moods: ["raw"], genres: ["rock"], source: "llm" });
    expect((await ask("raw rock")).body.source).toBe("fallback"); // two objects: as before, not an answer
  });

  it("answers a malformed body like an empty prompt, not with a 500", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const { POST } = await import("@/app/api/ask/route");
    for (const raw of ["null", '{"prompt":5}', '{"prompt":["a"]}', "[]", '"text"', "not json"]) {
      const res = await POST(post("https://pulsar.example/api/ask", undefined, raw));
      expect(res.status, raw).toBe(200);
      expect(await res.json(), raw).toEqual({ moods: [], genres: [], decades: [], freeText: "", source: "fallback" });
    }
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("/api/rerank", () => {
  const rerank = async (prompt = "late night", n = 3) => {
    const { POST } = await import("@/app/api/rerank/route");
    const candidates = Array.from({ length: n }, (_, i) => ({ artist: `A${i}`, title: `T${i}` }));
    const res = await POST(post("https://pulsar.example/api/rerank", { prompt, candidates }));
    return res.json();
  };

  it("reorders with the default model and validates the indexes", async () => {
    const { sent } = modelSays(reply('Here: {"order":[2,9,0,2],"drop":[1]}'));
    expect(await rerank()).toEqual({ order: [2, 0], drop: [1], model: DEFAULT_MODEL, reason: "ok" });
    expect(sent[0].body).toMatchObject({ model: DEFAULT_MODEL, format: "json", options: { temperature: 0.2 } });
    expect(sent[0].body.messages[1].content).toMatch(/^Request: late night\n\nCandidates:\n0\. A0 — T0/);
  });

  it("passes through with the same reasons as before", async () => {
    modelSays(reply("busy", 503), reply("no idea"), reply('{"order":[],"drop":[]}'));
    expect(await rerank()).toEqual({ order: null, drop: [], reason: "model-503" });
    expect(await rerank()).toEqual({ order: null, drop: [], reason: "unparseable" });
    expect(await rerank()).toEqual({ order: null, drop: [], reason: "empty-order" });
    expect(await rerank()).toEqual({ order: null, drop: [], reason: "unreachable" }); // fetch throws
  });

  it("is 'no-model' without a model, and 'empty' without candidates", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    expect(await rerank("p", 0)).toMatchObject({ order: null, reason: "empty" });
    vi.stubEnv("OLLAMA_API_KEY", "");
    expect(await rerank()).toMatchObject({ order: null, reason: "no-model" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("still accepts the one object wrapped in an array, as the old extraction did", async () => {
    modelSays(reply('[{"order":[2,0],"drop":[]}]'));
    expect(await rerank()).toEqual({ order: [2, 0], drop: [], model: DEFAULT_MODEL, reason: "ok" });
  });

  it("passes a malformed body through as 'empty', not a 500", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const { POST } = await import("@/app/api/rerank/route");
    const cands = '[{"artist":"A","title":"T"}]';
    for (const raw of ["null", "not json", `{"prompt":5,"candidates":${cands}}`, '{"prompt":"p","candidates":"x"}']) {
      const res = await POST(post("https://pulsar.example/api/rerank", undefined, raw));
      expect(res.status, raw).toBe(200);
      expect(await res.json(), raw).toEqual({ order: null, drop: [], reason: "empty" });
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it("keeps indexes stable when a candidate is not an object", async () => {
    const { sent } = modelSays(reply('{"order":[1,0],"drop":[]}'));
    const { POST } = await import("@/app/api/rerank/route");
    const res = await POST(
      post("https://pulsar.example/api/rerank", { prompt: "p", candidates: [null, { artist: "A1", title: "T1" }, 5] })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ order: [1, 0], drop: [], model: DEFAULT_MODEL, reason: "ok" });
    // Index 1 is still A1: a dropped null would have shifted it to 0.
    expect(sent[0].body.messages[1].content).toMatch(/\n1\. A1 — T1\n/);
  });
});

describe("agent/llm enrichment", () => {
  const release = (i: number): Release =>
    ({ id: `r${i}`, artist: `Artist ${i}`, title: `Title ${i}`, type: "album", genre: "ambient", tags: ["ambient"] }) as Release;

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  it("defaults to a local Ollama and the 1214 model when nothing is set", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "");
    vi.stubEnv("OLLAMA_API_KEY", "");
    const note = '{"curator_note":"Fog over a harbour.","mood":"ambient","sonics":["Slow","late night","x"]}';
    const { sent } = modelSays(reply(note), reply(note));
    const { enrichReleases } = await import("@/agent/llm");
    const out = await enrichReleases([release(1), release(2)]);

    expect(out.reachable).toBe(true);
    expect(out.enriched).toBe(2);
    expect(out.releases[0]).toMatchObject({
      curator_note: "Fog over a harbour.",
      mood: "ambient",
      tags: ["ambient", "slow", "late night"],
    });
    expect(sent[0].url).toBe("http://localhost:11434/api/chat");
    expect(sent[0].headers.Authorization).toBeUndefined();
    expect(sent[0].body).toMatchObject({ model: DEFAULT_MODEL, format: "json", options: { temperature: 0.85 } });
  });

  it("uses the cloud with its key when configured", async () => {
    const { sent } = modelSays(reply('{"curator_note":"n","mood":"raw","sonics":[]}'));
    const { enrichReleases } = await import("@/agent/llm");
    await enrichReleases([release(1)]);
    expect(sent[0].url).toBe(`${CLOUD}/api/chat`);
    expect(sent[0].headers.Authorization).toBe(`Bearer ${KEY}`);
  });

  it("saves releases untouched when the model is unreachable or unusable", async () => {
    modelSays(reply('{"mood":"raw"}')); // no note → not an enrichment
    const { enrichReleases } = await import("@/agent/llm");
    const input = [release(1), release(2)];
    const out = await enrichReleases(input);
    expect(out).toEqual({ releases: input, enriched: 0, reachable: false });
  });

  it("drops a mood it doesn't know rather than guessing one", async () => {
    modelSays(reply('{"curator_note":"n","mood":"spooky","sonics":[]}'));
    const { enrichReleases } = await import("@/agent/llm");
    const r = { ...release(1), mood: "tender" } as Release;
    const out = await enrichReleases([r]);
    expect(out.releases[0].mood).toBe("tender");
  });

  it("calls a keyless self-hosted Ollama on any host, as it always did", async () => {
    vi.stubEnv("OLLAMA_API_KEY", "");
    const note = '{"curator_note":"n","mood":"raw","sonics":[]}';
    for (const url of ["http://192.168.1.50:11434", "http://ollama:11434", "http://host.docker.internal:11434"]) {
      vi.stubEnv("OLLAMA_BASE_URL", url);
      const { sent } = modelSays(reply(note));
      const { enrichReleases, isLLMConfigured } = await import("@/agent/llm");
      expect(isLLMConfigured()).toBe(true);
      const out = await enrichReleases([release(1)]);
      expect(out.reachable, url).toBe(true);
      expect(sent[0].url).toBe(`${url}/api/chat`);
      expect(sent[0].headers.Authorization).toBeUndefined();
    }
  });

  it("still accepts the one object wrapped in an array, as the old extraction did", async () => {
    modelSays(reply('[{"curator_note":"Fog.","mood":"ambient","sonics":[]}]'));
    const { enrichReleases } = await import("@/agent/llm");
    expect((await enrichReleases([release(1)])).releases[0].curator_note).toBe("Fog.");
  });

  it("logs why the probe failed: unreachable, an HTTP status, or no usable note", async () => {
    const log = vi.mocked(console.log);
    const { enrichReleases } = await import("@/agent/llm");
    const said = async (...replies: Response[]) => {
      log.mockClear();
      modelSays(...replies);
      await enrichReleases([release(1)]);
      return String(log.mock.calls[0]?.[0]);
    };
    expect(await said()).toBe(
      `ℹ️  Ollama not reachable at ${CLOUD} (model: ${DEFAULT_MODEL}) — saving without curator notes.`
    );
    expect(await said(reply("unauthorized", 401))).toBe(
      `ℹ️  Ollama at ${CLOUD} answered HTTP 401 (model: ${DEFAULT_MODEL}) — saving without curator notes.`
    );
    expect(await said(reply('{"mood":"raw"}'))).toMatch(/^ℹ️ {2}Ollama at \S+ gave no usable note \(model: /);
  });
});
