import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DEFAULT_MODEL } from "@/lib/ai/config";
import type { Release } from "@/lib/types";

/**
 * The ingest curator reads its model from lib/ai/config.ts and talks through
 * chatJSON. This drives the real thing against a mocked /api/chat.
 */

const CLOUD = "https://ollama.example";
const KEY = "sk-route-test-key";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("OLLAMA_BASE_URL", CLOUD);
  vi.stubEnv("OLLAMA_API_KEY", KEY);
  vi.stubEnv("OLLAMA_MODEL", "");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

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
