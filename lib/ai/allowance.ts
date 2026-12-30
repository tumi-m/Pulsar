import { aiConfig, type AiConfig } from "./config";

/**
 * How much of the plan is left, from the host that counts it. Server-only.
 *
 * Ollama Cloud's older plans have a window of a few hours and one of a week,
 * and an account can be set to buy more by itself when either runs out. It is
 * somebody's account, and the jobs' logs are public: nothing here is printed.
 */

export interface Left {
  /** Per cent, 0 to 100. */
  session: number;
  weekly: number;
  /** When whichever is shorter comes back. */
  back: number;
}

/** Null when it isn't a plan with windows, or doesn't look like one. */
export function leftIn(body: unknown): Left | null {
  const inside = (x: unknown, key: string): Record<string, unknown> => ((x as Record<string, unknown> | null)?.[key] ?? {}) as Record<string, unknown>;
  const [session, weekly] = ["session", "weekly"].map((w) => inside(inside(body, "included"), w));
  const [s, w] = [session.remaining_percent, weekly.remaining_percent];
  if (typeof s !== "number" || typeof w !== "number") return null;
  const back = Date.parse(String((s <= w ? session : weekly).resets_at));
  return { session: s, weekly: w, back: Number.isFinite(back) ? back : 0 };
}

let last: { at: number; asked: Promise<Left | null> } | null = null;
/** What it said when it last said anything. */
let told: { at: number; left: Left } | null = null;
/** It didn't answer: not worth believing for as long as an answer is. */
const AGAIN_MS = 30_000;
/** How long the one before stands in for an answer that didn't come. */
const STANDS_MS = 1_800_000;

/** What is left, asked again once the last answer is `age` old. Null when nobody says: another host, another kind of plan, no answer for a long while. */
export function planLeft(age = 120_000, cfg: AiConfig = aiConfig()): Promise<Left | null> {
  if (!cfg.apiKey || !/^https:\/\/(?:[\w-]+\.)*ollama\.com(?:[:/]|$)/i.test(cfg.baseUrl)) return Promise.resolve(null);
  if (last && Date.now() - last.at < age) return last.asked;
  const asked = fetch(`${cfg.baseUrl}/api/balance`, { headers: { Authorization: `Bearer ${cfg.apiKey}`, Accept: "application/json" }, signal: AbortSignal.timeout(10_000), cache: "no-store" })
    .then(async (res) => {
      if (!res.ok) throw new Error(`answered ${res.status}`);
      const left = leftIn(await res.json());
      told = left && { at: Date.now(), left };
      return left;
    })
    .catch(() => {
      if (last?.asked === asked) last.at = Date.now() - Math.max(0, age - AGAIN_MS);
      return told && Date.now() - told.at < STANDS_MS ? told.left : null;
    });
  last = { at: Date.now(), asked };
  return asked;
}

/** For work that can wait: whether there is more than this much of both windows. Yes when nobody can say. */
export async function plentyLeft(session: number, weekly: number): Promise<boolean> {
  const left = await planLeft();
  return !left || (left.session > session && left.weekly > weekly);
}

/**
 * For a job with hours to spend: 0 to go on, or how long to wait for the session
 * to come back. Null to stop: the week is used up as far as it may be, or the
 * session won't be back before `until`.
 */
export function untilPlenty(left: Left | null, session: number, weekly: number, until: number, now = Date.now()): number | null {
  if (!left || (left.session > session && left.weekly > weekly)) return 0;
  const wait = left.back - now + 60_000;
  return left.weekly > weekly && left.back > now && now + wait < until ? wait : null;
}

/** Tests only. */
export const _forgetPlan = (): void => void (last = told = null);
