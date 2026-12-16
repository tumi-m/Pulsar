import { NextResponse } from "next/server";
import { fallbackQuest, generateQuest, type QuestPath } from "@/lib/quests/agent";
import { readDailyQuest, writeDailyQuest } from "@/lib/quests/daily-store";
import type { DailyQuestResponse, Quest } from "@/lib/quests/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A cold day with no stored quest generates one on the request path.
export const maxDuration = 60;

/**
 * GET /api/quests/daily
 *
 * Today's quest (UTC day) — the same one for everyone. In order:
 *
 *  1. this instance's copy, if it already has one for today;
 *  2. the stored one (Supabase daily_quests, written ahead by the daily job);
 *  3. a fresh one from the quest master, stored so every other instance
 *     serves it too — or, with no model, the deterministic template, which
 *     every instance builds identically and so needs no storing.
 *
 * Concurrent requests on a cold instance share one generation: the promise
 * is cached, not the result. The CDN holds the answer for ten minutes, so
 * this runs rarely. Never 500: the worst case is the template.
 *
 * Only a stored quest is final. Anything else — the template, or a quest
 * this instance wrote but couldn't store or read back — means another
 * instance (or the daily job) may since have stored the day's real quest.
 * So an unstored answer asks the store again every ten minutes, in the
 * background, and gives way to a stored quest as soon as there is one:
 * every instance converges on it. Until then the two can't be confused —
 * a daily's id is its content's (dailyQuestId), so progress made on one
 * never lands on the other.
 */

/**
 * What a cold request may spend of maxDuration, the whole of it: the first
 * store read, generation, the write and the read-back. A few seconds stay
 * back for answering, so a slow database and a slow model together still
 * finish before the host cuts the request off.
 */
const REQUEST_MS = 55_000;

/** Generation's ceiling; the request's clock usually leaves it a little less. */
const BUDGET_MS = 50_000;

/** Kept back from generation for storing the quest (the store's write limit). */
const STORE_RESERVE_MS = 8_000;

/** Below this a store call isn't started: it couldn't answer in time. */
const STORE_MIN_MS = 500;

/** How long an unstored answer stands before the store is asked again: the CDN's s-maxage. */
const RECHECK_MS = 600_000;

/** The CDN's hold on an answer, at most: fresh for ten minutes, then served stale for an hour while it refreshes. */
const CDN_FRESH_S = 600;
const CDN_STALE_S = 3_600;

type Served = { quest: Quest; path: QuestPath | "store" };

interface Entry {
  served: Promise<Served>;
  /** When an unstored answer next asks the store. Infinity: never, or a check is running. */
  recheckAt: number;
}

/** Today's answer, in flight or done. Other days are dropped when the day turns. */
const cache = new Map<string, Entry>();

/**
 * Dailies are stamped at the start of their day rather than when an
 * instance happened to build one, so two template dailies built anywhere,
 * at any hour, are identical down to the byte — id included.
 */
const dayStart = (day: string) => new Date(`${day}T00:00:00.000Z`);

async function produce(day: string): Promise<Served> {
  // maxDuration covers the whole request, not just the model: measure from here.
  const deadline = Date.now() + REQUEST_MS;
  const left = () => deadline - Date.now();
  try {
    const stored = await readDailyQuest(day);
    if (stored) return { quest: stored, path: "store" };

    const budgetMs = Math.max(1_000, Math.min(BUDGET_MS, left() - STORE_RESERVE_MS));
    const { quest, path, diagnostics } = await generateQuest({ kind: "daily", day, now: dayStart(day), budgetMs });
    // Templates aren't stored: every instance builds the same one, and a
    // stored template would stop the daily job writing a real quest later.
    if (path === "template") return { quest, path };

    console.info(`[quests] daily ${day} written by ${path}`, diagnostics);
    if (left() >= STORE_MIN_MS && (await writeDailyQuest(quest, { timeoutMs: left() }))) {
      // Another instance may have stored its quest first; serve that one,
      // so every instance agrees. Short of time, serve our own for now —
      // its id is its own, and the re-check swaps in the winner later.
      const winner = left() >= STORE_MIN_MS ? await readDailyQuest(day, { timeoutMs: left() }) : null;
      if (winner) return { quest: winner, path: "store" };
    }
    return { quest, path };
  } catch (err) {
    console.error("[quests] daily generation failed:", err instanceof Error ? err.message : err);
    return { quest: fallbackQuest({ kind: "daily", day, now: dayStart(day) }), path: "template" };
  }
}

/**
 * Swap an unstored answer for the stored quest, once there is one. Never
 * generates: this instance already has a quest to serve, and a stored one
 * is cheaper to find than a new one is to write.
 */
async function recheck(day: string, entry: Entry): Promise<void> {
  let stored: Quest | null = null;
  try {
    stored = await readDailyQuest(day);
  } catch {
    /* readDailyQuest doesn't throw; if it ever does, nothing is stored yet */
  }
  if (stored) entry.served = Promise.resolve({ quest: stored, path: "store" });
  else entry.recheckAt = Date.now() + RECHECK_MS;
}

function today(day: string): Promise<Served> {
  const hit = cache.get(day);
  if (hit) {
    if (Date.now() >= hit.recheckAt) {
      hit.recheckAt = Infinity; // one check at a time
      // The request that notices serves what it has; the next one gets the swap.
      void recheck(day, hit);
    }
    return hit.served;
  }
  const entry: Entry = { served: produce(day), recheckAt: Infinity };
  void entry.served.then((s) => {
    if (s.path !== "store") entry.recheckAt = Date.now() + RECHECK_MS;
  });
  cache.set(day, entry);
  for (const key of cache.keys()) if (key !== day) cache.delete(key);
  return entry.served;
}

/**
 * The CDN may keep an answer no longer than its quest's day lasts. A quest
 * is retired at the end of its UTC day (expiresAt), and the client won't
 * take an expired one — nor ask again that day — so yesterday's daily
 * served from the edge just after midnight would leave a listener with no
 * daily at all. Fresh and stale windows together end with the day.
 */
function dailyCacheControl(day: string, now: number = Date.now()): string {
  const left = Math.max(0, Math.floor((Date.parse(`${day}T23:59:59.999Z`) - now) / 1000));
  const fresh = Math.min(CDN_FRESH_S, left);
  const stale = Math.min(CDN_STALE_S, left - fresh);
  return `public, s-maxage=${fresh}, stale-while-revalidate=${stale}`;
}

export async function GET() {
  const day = new Date().toISOString().slice(0, 10);
  const { quest, path } = await today(day);
  const body: DailyQuestResponse = { quest };
  return NextResponse.json(body, {
    headers: {
      // Measured when answering: a cold generation can take most of a minute.
      "Cache-Control": dailyCacheControl(day),
      "X-Quest-Path": path,
    },
  });
}
