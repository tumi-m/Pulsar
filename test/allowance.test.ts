import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _forgetPlan, leftIn, planLeft, plentyLeft, untilPlenty } from "@/lib/ai/allowance";
import { _resetMeter, planSays, refusal } from "@/lib/ai/meter";

const says = (session: number, weekly: number, resets = "2026-12-23T12:00:00Z") => ({ included: { session: { remaining_percent: session, resets_at: resets }, weekly: { remaining_percent: weekly, resets_at: "2026-12-28T00:00:00Z" } }, purchased: { balance_usd: 0 } });
const host = (body: unknown, status = 200) => {
  const asked = vi.fn(async (_url: string, _init: RequestInit) => Response.json(body, { status }));
  vi.stubGlobal("fetch", asked);
  return asked;
};

beforeEach(() => {
  _forgetPlan();
  _resetMeter();
  vi.stubEnv("OLLAMA_API_KEY", "sk-test");
  vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.com");
});
afterEach(() => (vi.unstubAllEnvs(), vi.unstubAllGlobals()));

describe("what is left of the plan", () => {
  it("is read from whichever window is shorter, and from nothing else", () => {
    expect(leftIn(says(31, 80))).toEqual({ session: 31, weekly: 80, back: Date.parse("2026-12-23T12:00:00Z") });
    expect(leftIn(says(90, 4))?.back).toBe(Date.parse("2026-12-28T00:00:00Z"));
    for (const other of [null, {}, { included: { balance_usd: 3 } }, { error: "no" }, "?"]) expect(leftIn(other)).toBeNull();
  });

  it("is only asked of the host whose plan it is, with the key, and not every time", async () => {
    const asked = host(says(60, 60));
    vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.com.example");
    expect(await planLeft()).toBeNull();
    expect(asked).not.toHaveBeenCalled();
    vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.com");
    await planLeft();
    expect(await plentyLeft(40, 50)).toBe(true);
    expect(await plentyLeft(60, 50)).toBe(false);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked.mock.calls[0][0]).toBe("https://ollama.com/api/balance");
  });

  it("goes by the last answer for a while when the host doesn't give one, and asks again before long", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-23T09:00:00Z") });
    try {
      host(says(2, 60));
      expect((await planLeft(300_000))?.session).toBe(2);
      vi.advanceTimersByTime(300_001);
      const down = host({ error: "busy" }, 503);
      // Two per cent left is still two per cent: silence is not leave to spend it.
      expect((await planLeft(300_000))?.session).toBe(2);
      await planLeft(300_000);
      expect(down).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(30_001);
      await planLeft(300_000);
      expect(down).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(1_800_000);
      expect(await planLeft(300_000)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops nothing when nobody can say", async () => {
    host({ error: "not found" }, 404);
    expect(await plentyLeft(99, 99)).toBe(true);
  });
});

describe("a job with hours to spend", () => {
  const now = Date.parse("2026-12-23T11:40:00Z");
  const hours = (n: number) => now + n * 3_600_000;
  it("goes on, waits for the session, or stops", () => {
    expect(untilPlenty(null, 40, 50, hours(5), now)).toBe(0);
    expect(untilPlenty(leftIn(says(41, 51)), 40, 50, hours(5), now)).toBe(0);
    // Twenty minutes, and one to be sure.
    expect(untilPlenty(leftIn(says(40, 80)), 40, 50, hours(5), now)).toBe(21 * 60_000);
    expect(untilPlenty(leftIn(says(40, 80)), 40, 50, now + 60_000, now)).toBeNull();
    expect(untilPlenty(leftIn(says(90, 50)), 40, 50, hours(400), now)).toBeNull();
    expect(untilPlenty(leftIn(says(40, 80, "")), 40, 50, hours(5), now)).toBeNull();
  });
});

describe("the last of the plan", () => {
  const now = Date.parse("2026-12-23T11:40:00Z");
  it("is never used, so that nothing is bought", () => {
    planSays(leftIn(says(4, 60)), now);
    expect(refusal(now)).toBeNull();
    planSays(leftIn(says(3, 60)), now);
    expect(refusal(now + 1_000)).toMatch(/run out/);
    // Until the window comes back, twenty minutes on.
    expect(refusal(now + 19 * 60_000)).toMatch(/run out/);
    expect(refusal(now + 21 * 60_000)).toBeNull();
  });

  it("is used when somebody has said to go on", () => {
    vi.stubEnv("AI_SPEND_CREDITS", "1");
    planSays(leftIn(says(0, 0)), now);
    expect(refusal(now)).toBeNull();
  });

  it("is noticed while the site is being used, without anybody waiting", async () => {
    host(says(1, 50, new Date(Date.now() + 3_600_000).toISOString()));
    expect(refusal()).toBeNull();
    await vi.waitFor(() => expect(refusal()).toMatch(/run out/));
  });
});
