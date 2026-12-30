"use client";

/**
 * SyncBridge — invisible client component that keeps a signed-in listener's
 * collection the same on every device.
 *
 *   • On sign-in, and on coming back → pull, merge, send (lib/sync)
 *   • On collection change           → send what changed (debounced)
 *
 * Quest progress (lib/quests/sync) rides along the same way.
 *
 * Renders nothing; mounted once in the root layout. Entirely inert when
 * Supabase isn't configured or the listener is signed out.
 */

import { useEffect } from "react";
import { onAuthChange, pushCollection, syncCollection, syncConfigured } from "@/lib/sync";
import { ELSEWHERE } from "@/lib/collection";
import { subscribeQuests } from "@/lib/quests/store";

// Quest sync is only ever needed by a signed-in listener, so it's fetched on
// sign-in instead of riding in every visitor's first load.
const questSync = () => import("@/lib/quests/sync");

const DEBOUNCE_MS = 1200;
/** Coming back to the tab asks the server again, but not on every glance away. */
const STALE_MS = 120_000;
/** Something didn't get through: another try, without waiting for them to do something. */
const AGAIN_MS = 60_000;

export function SyncBridge() {
  useEffect(() => {
    if (!syncConfigured()) return;
    let userId: string | null = null;
    let syncedAt = 0;
    let pushTimer: ReturnType<typeof setTimeout> | undefined;
    let questTimer: ReturnType<typeof setTimeout> | undefined;
    let againTimer: ReturnType<typeof setTimeout> | undefined;
    const settle = (ok: boolean) => {
      clearTimeout(againTimer);
      if (ok) return;
      syncedAt = 0; // coming back tries at once
      againTimer = setTimeout(onReturn, AGAIN_MS);
    };

    const onChange = (e: Event) => {
      const uid = userId;
      // Signed out there is nothing to push, and what another tab changed it pushes itself.
      if (!uid || (e as CustomEvent).detail === ELSEWHERE) return;
      clearTimeout(pushTimer);
      pushTimer = setTimeout(() => void pushCollection(uid).then(settle), DEBOUNCE_MS);
    };

    const onQuestChange = () => {
      const uid = userId;
      if (!uid) return;
      clearTimeout(questTimer);
      questTimer = setTimeout(() => {
        void questSync()
          .then((q) => q.pushQuests(uid))
          .catch(() => {});
      }, DEBOUNCE_MS);
    };

    const sync = async () => {
      const uid = userId;
      if (!uid) return;
      syncedAt = Date.now();
      settle(await syncCollection(uid));
      await questSync()
        .then((q) => q.syncQuestsOnSignIn(uid))
        .catch(() => {});
    };

    const onReturn = () => {
      if (document.visibilityState === "visible" && Date.now() - syncedAt > STALE_MS) void sync();
    };

    window.addEventListener("pulsar-collection-change", onChange);
    window.addEventListener("online", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    const offQuests = subscribeQuests(onQuestChange);

    // Says who is signed in at once, then on every change, and again on each
    // refocus and token refresh: only a different listener is news.
    const unsub = onAuthChange((uid) => {
      if (uid === userId) return;
      userId = uid;
      clearTimeout(pushTimer);
      clearTimeout(questTimer);
      clearTimeout(againTimer);
      // The auth client holds its lock while it tells us; ask it for nothing until it's done.
      if (uid) setTimeout(() => void sync(), 0);
    });

    return () => {
      window.removeEventListener("pulsar-collection-change", onChange);
      window.removeEventListener("online", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
      offQuests();
      unsub();
      clearTimeout(pushTimer);
      clearTimeout(questTimer);
      clearTimeout(againTimer);
    };
  }, []);

  return null;
}
