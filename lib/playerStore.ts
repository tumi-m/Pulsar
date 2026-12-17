/**
 * The per-id player store (docs/redesign.md §4.3, §5.1).
 *
 * Tiles, track rows and cassettes only need to know one thing: is THIS record
 * the one playing, paused or loading? Reading that from the player context
 * re-rendered every tile on every play, pause and skip — 60 to 300 renders for
 * one press. Here the provider publishes the committed `{id, playing, loading}`
 * (in a layout effect, so tiles change in the same frame as the bar) and each
 * consumer subscribes under its own key through `useSyncExternalStore` with a
 * primitive snapshot: a skip notifies only the old and the new record's keys,
 * and re-renders exactly those two.
 */

import { useCallback, useSyncExternalStore } from "react";
import { baseId } from "./queue";

/**
 * What the tile shows. The provider publishes the press, not the plumbing: a
 * record a press just started is "playing" from that frame (before the element
 * says so), and "loading" only once its preview lookup has taken longer than
 * ~150 ms — so a skip re-renders the old tile and the new one, once each.
 */
export type TrackState = "playing" | "paused" | "loading" | null;

export interface TrackSnapshot {
  id: string | null;
  playing: boolean;
  loading: boolean;
}

let snap: TrackSnapshot & { baseId: string | null } = { id: null, baseId: null, playing: false, loading: false };

/** Listeners per key: an exact id ("a#3") or a base id ("a"). */
const listeners = new Map<string, Set<() => void>>();

function notify(key: string | null) {
  if (!key) return;
  listeners.get(key)?.forEach((fn) => fn());
}

/** Publish the committed player state. Notifies only the keys of the old and the new record. */
export function publishTrack(next: TrackSnapshot): void {
  if (next.id === snap.id && next.playing === snap.playing && next.loading === snap.loading) return;
  const prev = snap;
  snap = { ...next, baseId: next.id === null ? null : baseId(next.id) };
  const keys = new Set([prev.id, prev.baseId, snap.id, snap.baseId]);
  keys.forEach((k) => notify(k));
}

/** The state of `id`: base-id matching by default (an album tile lights while its track plays). */
export function getTrackState(id: string, exact = false): TrackState {
  if (!snap.id) return null;
  const hit = exact ? snap.id === id : snap.baseId === baseId(id);
  if (!hit) return null;
  if (snap.loading) return "loading";
  return snap.playing ? "playing" : "paused";
}

/** Subscribe under one key. Returns the unsubscribe. */
export function subscribeTrack(key: string, fn: () => void): () => void {
  let set = listeners.get(key);
  if (!set) listeners.set(key, (set = new Set()));
  set.add(fn);
  return () => {
    set!.delete(fn);
    if (!set!.size) listeners.delete(key);
  };
}

const serverSnapshot = (): TrackState => null;

/**
 * Whether `id` is playing, paused or loading — or null when it isn't current.
 * Default: base-id match (the id before '#'); `{exact: true}` for track rows.
 */
export function useTrackState(id: string, o?: { exact?: boolean }): TrackState {
  const exact = Boolean(o?.exact);
  const key = exact ? id : baseId(id);
  const subscribe = useCallback((fn: () => void) => subscribeTrack(key, fn), [key]);
  const get = useCallback(() => getTrackState(id, exact), [id, exact]);
  return useSyncExternalStore(subscribe, get, serverSnapshot);
}

/** Tests only: back to nothing playing, no listeners. */
export function _resetPlayerStore(): void {
  snap = { id: null, baseId: null, playing: false, loading: false };
  listeners.clear();
}
