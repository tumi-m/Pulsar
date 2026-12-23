import { afterEach, expect, it, vi } from "vitest";
import { balance, shape } from "@/lib/ai/allowance";

afterEach(() => (vi.unstubAllEnvs(), vi.unstubAllGlobals()));

it("shows what an answer looks like and nothing that is in it", () => {
  const said = JSON.stringify(shape({ plan: "pro", session: { used: 0.31, resets_at: "2026-12-23T10:00:00Z" }, credits: [{ cents: 512 }], note: null }));
  expect(said).toBe('{"plan":"string","session":{"used":"number, 0 to 1","resets_at":"date"},"credits":[{"cents":"number"}],"note":"null"}');
});

it("only asks the host whose plan it is", async () => {
  const asked = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ok: 1 }));
  vi.stubGlobal("fetch", asked);
  vi.stubEnv("OLLAMA_API_KEY", "sk-test");
  vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.com.example");
  expect(await balance()).toBeNull();
  expect(asked).not.toHaveBeenCalled();
  vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.com");
  expect(await balance()).toEqual({ ok: 1 });
});
