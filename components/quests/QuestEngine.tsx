"use client";

/**
 * QuestEngine — invisible: it turns what the listener does into quest
 * progress (lib/quests/store), and picks up each day's daily quest.
 *
 * Mounted once in the root layout, so a listen on the home page and a sample
 * breakdown on /samples both count. It is in every page's first load, which
 * is why it renders nothing and pulls in only the small store — the quest
 * panel and badges load on their own, when opened.
 */

import { useEffect } from "react";
import { ensureDailyQuest, startQuestTracking } from "@/lib/quests/store";

/** Safari has no requestIdleCallback; this long after load the page is settled. */
const FALLBACK_DELAY_MS = 3_000;
/**
 * How often an open tab checks for a new day's daily. The layout never
 * remounts under client-side navigation, so a player left open past UTC
 * midnight would otherwise keep yesterday's (expired) quest until a reload.
 * A check costs nothing until the day turns or a failed ask is due a retry.
 */
const DAILY_CHECK_MS = 300_000;

export function QuestEngine() {
  useEffect(() => {
    const stop = startQuestTracking();
    // The daily quest is a fetch nobody is waiting for: let the page finish
    // its own work (hydration, the grid, the first preview) before asking.
    const run = () => void ensureDailyQuest();
    let idle: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(run, { timeout: 10_000 });
    else timer = setTimeout(run, FALLBACK_DELAY_MS);
    const every = setInterval(run, DAILY_CHECK_MS);
    // A hidden tab's timers are throttled, and a sleeping laptop's stop:
    // coming back into view is when a new day is most likely to be noticed.
    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop();
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
      if (timer !== undefined) clearTimeout(timer);
      clearInterval(every);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return null;
}
