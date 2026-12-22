"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { getFavorites, getPlaylist } from "./collection";

/**
 * Favourite / crate membership for one release, read per id.
 *
 * Every ReleaseCard used to register its own `pulsar-collection-change`
 * listener; the first fix shared one listener but still woke every subscriber
 * on any change, so one heart tap re-rendered all 111 tiles on screen
 * (docs/redesign.md §1, §3: "≤ 2 card renders per favourite").
 *
 * Now it is an external store keyed by id:
 *
 *   - ONE window listener for the whole app, installed the first time the
 *     store is read and kept: it also invalidates the parse cache below, so a
 *     write is seen even when no tile happens to be subscribed at that moment.
 *   - On a change it re-reads only the ids that are subscribed (the mounted
 *     tiles), diffs each against its previous snapshot, and calls only the
 *     listeners of ids whose `fav` or `inList` actually changed.
 *   - The snapshot per id is a primitive (a 2-bit number), so
 *     `useSyncExternalStore` compares it with `Object.is` and a tile whose
 *     membership didn't change never renders.
 *   - Reading is two JSON parses per change — the favourites list and the
 *     crates — not two per tile.
 *
 * The server snapshot is "neither": the server has no localStorage, so the
 * first client render after hydration agrees with the HTML, then corrects.
 */

const FAV = 1;
const LIST = 2;

type Membership = { favs: Set<string>; crated: Set<string> };

/**
 * The parsed collection, cached for the current task only. A grid mounting 60
 * tiles reads storage once instead of 120 times, and anything that wrote
 * storage without the change event is still seen by the next task's reads.
 */
let parsed: Membership | null = null;

function membership(): Membership {
  if (!parsed) {
    ensureListening();
    const favs = new Set<string>();
    const crated = new Set<string>();
    try {
      for (const r of getFavorites()) favs.add(r.id);
      for (const r of getPlaylist()) crated.add(r.id);
    } catch {
      /* storage blocked — nothing is a member */
    }
    parsed = { favs, crated };
    const drop = () => {
      parsed = null;
    };
    if (typeof queueMicrotask === "function") queueMicrotask(drop);
    else Promise.resolve().then(drop);
  }
  return parsed;
}

function bitsFor(m: Membership, id: string): number {
  return (m.favs.has(id) ? FAV : 0) | (m.crated.has(id) ? LIST : 0);
}

/** Subscribed ids → their listeners. Only these are re-read on a change. */
const listeners = new Map<string, Set<() => void>>();
/** Subscribed ids → the snapshot their listeners last saw. */
const known = new Map<string, number>();

let listening = false;

function ensureListening() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("pulsar-collection-change", onCollectionChange);
}

function onCollectionChange() {
  parsed = null; // the write that fired this changed storage
  if (listeners.size === 0) return; // nothing to diff; the next read re-parses
  const m = membership();
  const notify: (() => void)[] = [];
  for (const [id, subs] of listeners) {
    const next = bitsFor(m, id);
    if (known.get(id) === next) continue;
    known.set(id, next);
    subs.forEach((fn) => notify.push(fn));
  }
  // Every snapshot is updated before anyone is told, so a listener that
  // renders synchronously reads a consistent store.
  for (const fn of notify) fn();
}

function subscribe(id: string, onChange: () => void): () => void {
  let subs = listeners.get(id);
  if (!subs) {
    subs = new Set();
    listeners.set(id, subs);
    known.set(id, bitsFor(membership(), id));
  }
  subs.add(onChange);
  ensureListening();

  const own = subs;
  return () => {
    own.delete(onChange);
    if (own.size === 0 && listeners.get(id) === own) {
      listeners.delete(id);
      known.delete(id);
    }
  };
}

function snapshot(id: string): number {
  const k = known.get(id);
  // An id nobody has subscribed to yet (a tile rendering for the first time)
  // reads storage — through the per-task cache, so a whole grid costs one
  // parse.
  return k !== undefined ? k : bitsFor(membership(), id);
}

const serverSnapshot = () => 0;

export function useCollectionState(id: string): { fav: boolean; inList: boolean } {
  const sub = useCallback((onChange: () => void) => subscribe(id, onChange), [id]);
  const get = useCallback(() => snapshot(id), [id]);
  const bits = useSyncExternalStore(sub, get, serverSnapshot);
  return useMemo(() => ({ fav: (bits & FAV) !== 0, inList: (bits & LIST) !== 0 }), [bits]);
}

/** The name the redesigned tiles use (docs/redesign.md §4.3). Same hook. */
export const useCollectionMember = useCollectionState;
