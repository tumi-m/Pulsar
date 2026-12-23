/**
 * Resolved preview URLs, by release id (docs/redesign.md §5.8).
 *
 * An LRU of 30, filled by every lookup that resolves to a URL. Its point is the
 * lock screen and the ⏭ key on iOS: with the URL already known, `next()` can
 * assign `src` and call `audio.play()` synchronously inside the gesture (or the
 * Media Session handler) instead of after a network round-trip that spends the
 * activation. While a real track plays, the provider prefetches the lookup for
 * `upNext` — unless the listener asked to save data.
 *
 * Only hits are cached: a miss may be a transient upstream failure, and a
 * cached miss would make ⏭ skip a record that has a preview. A prefetch still
 * in flight is shared (`pendingPreview`), so a press never asks twice.
 */

import { heard } from "./heard";
import { WAIT, within } from "./net";
import type { Release } from "./types";

export const PREVIEW_CACHE_MAX = 30;

const cache = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();

/** The lookup endpoint for a release, exactly as play() has always called it. */
export function previewLookupUrl(r: Pick<Release, "artist" | "title">): string {
  return `/api/preview?artist=${encodeURIComponent(r.artist)}&title=${encodeURIComponent(r.title)}`;
}

/** A cached URL (and mark it recently used), or undefined. */
export function getCachedPreview(id: string): string | undefined {
  const url = cache.get(id);
  if (url === undefined) return undefined;
  cache.delete(id);
  cache.set(id, url);
  return url;
}

/**
 * The prefetch for `id` still in flight, if any: a ⏭ pressed before it landed
 * joins it rather than asking /api/preview a second time (§5.9: one fetch
 * survives). Resolves to the URL, or null for no preview or a failed lookup.
 */
export function pendingPreview(id: string): Promise<string | null> | undefined {
  return inflight.get(id);
}

/** Remember a resolved URL, evicting the least recently used past the cap. */
export function cachePreview(id: string, url: string): void {
  if (!url) return;
  cache.delete(id);
  cache.set(id, url);
  while (cache.size > PREVIEW_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** The address stopped working (a signed one runs out): the next press asks for a new one. */
export function forgetPreview(id: string): void {
  cache.delete(id);
}

/** The listener's Save-Data preference (Chromium's Network Information API). */
export function saveDataOn(): boolean {
  if (typeof navigator === "undefined") return false;
  const c = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return Boolean(c?.saveData);
}

/**
 * Look up `r`'s preview ahead of time and cache it. Returns null when nothing
 * was started: Save-Data is on, it is already cached, or a lookup for it is
 * already in flight (that one's promise is returned instead).
 */
export function prefetchPreview(
  r: Pick<Release, "id" | "artist" | "title">,
  fetcher: typeof fetch = (...a) => fetch(...a)
): Promise<string | null> | null {
  if (saveDataOn()) return null;
  if (cache.has(r.id)) return null;
  const pending = inflight.get(r.id);
  if (pending) return pending;
  const p = fetcher(previewLookupUrl(r), { signal: within(WAIT.lookup) })
    .then((res) => (res.ok ? res.json() : null))
    .then((data: { previewUrl?: string | null } | null) => {
      const url = data?.previewUrl ?? null;
      if (url) cachePreview(r.id, url);
      heard(r.id, data);
      return url;
    })
    .catch(() => null)
    .finally(() => inflight.delete(r.id));
  inflight.set(r.id, p);
  return p;
}

/** Tests only. */
export function _resetPreviewCache(): void {
  cache.clear();
  inflight.clear();
}

/** Tests only: the cached ids, least recently used first. */
export function _cachedIds(): string[] {
  return [...cache.keys()];
}
