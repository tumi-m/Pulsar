"use client";

/**
 * SyncBridge — invisible client component that keeps a signed-in user's
 * collection mirrored to Supabase.
 *
 *   • On sign-in        → merge the remote collection with the local one
 *   • On collection change → push the local copy up (debounced)
 *
 * Quest progress (lib/quests/sync) rides along the same way: merged on
 * sign-in, pushed on change.
 *
 * Renders nothing; mounted once in the root layout. Entirely inert when
 * Supabase isn't configured or the user is signed out.
 */

import { useEffect } from "react";
import {
  currentUserId,
  onAuthChange,
  pullCollection,
  pushCollection,
  syncConfigured,
} from "@/lib/sync";
import { getCrates, getFavorites, mergeCollections } from "@/lib/collection";
import { subscribeQuests } from "@/lib/quests/store";

// Quest sync is only ever needed by a signed-in listener, so it's fetched on
// sign-in instead of riding in every visitor's first load.
const questSync = () => import("@/lib/quests/sync");

// Persist a pulled-down collection back into the same localStorage the UI
// already reads, then broadcast so every surface refreshes.
function writeLocal(favorites: unknown[], crates: unknown[]) {
  try {
    localStorage.setItem("pulsar_favorites_v1", JSON.stringify(favorites));
    localStorage.setItem("pulsar_crates_v2", JSON.stringify(crates));
    window.dispatchEvent(new CustomEvent("pulsar-collection-change"));
  } catch {
    /* storage full / unavailable */
  }
}

export function SyncBridge() {
  useEffect(() => {
    if (!syncConfigured()) return;
    let userId: string | null = null;
    let pushTimer: ReturnType<typeof setTimeout> | null = null;
    let questTimer: ReturnType<typeof setTimeout> | null = null;

    const onChange = () => {
      if (!userId) return; // signed out — nothing to push
      if (pushTimer) clearTimeout(pushTimer);
      pushTimer = setTimeout(() => pushCollection(userId!), 1200); // debounce bursts
    };

    const onQuestChange = () => {
      if (!userId) return;
      if (questTimer) clearTimeout(questTimer);
      const uid = userId;
      questTimer = setTimeout(() => {
        void questSync()
          .then((q) => q.pushQuests(uid))
          .catch(() => {});
      }, 1200);
    };

    const syncOnSignIn = async (uid: string | null) => {
      userId = uid;
      if (!uid) return;
      // Merge, never overwrite: the remote copy is combined with what's on
      // this device and the union is pushed back up. Overwriting used to wipe
      // every local crate on sign-in (see mergeCollections).
      const remote = await pullCollection(uid);
      if (remote) {
        const merged = mergeCollections(
          { favorites: getFavorites(), crates: getCrates() },
          remote
        );
        writeLocal(merged.favorites, merged.crates);
      }
      await pushCollection(uid);
      // Quests merge the same way: never overwrite, union, push it back.
      await questSync()
        .then((q) => q.syncQuestsOnSignIn(uid))
        .catch(() => {});
    };

    // Subscribe to local collection writes (same event the UI dispatches).
    window.addEventListener("pulsar-collection-change", onChange);
    const offQuests = subscribeQuests(onQuestChange);

    // React to sign-in / sign-out.
    const unsub = onAuthChange((uid) => void syncOnSignIn(uid));

    // Already signed in on a returning session?
    void currentUserId().then((uid) => void syncOnSignIn(uid));

    return () => {
      window.removeEventListener("pulsar-collection-change", onChange);
      offQuests();
      unsub();
      if (pushTimer) clearTimeout(pushTimer);
      if (questTimer) clearTimeout(questTimer);
    };
     
  }, []);

  return null;
}

// Re-exported so the auth UI (Sidebar) can read the current collection shape
// when showing a signed-in state without importing collection.ts twice.
export { getCrates, getFavorites };
