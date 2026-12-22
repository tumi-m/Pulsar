/**
 * Cover sources this page has already decoded (docs/redesign.md §1, §4.3).
 *
 * An <Artwork> whose source decoded once — on a tile, in the bar, in the
 * album sheet — is in the browser's image cache. Mounting it again (the
 * grid re-filtering, the bar showing the record you just tapped, the album
 * sheet opening) used to start from the placeholder and fade up over half a
 * second anyway: a flash of grey for an image that was already there. Artwork
 * records every source it decodes here and, when it mounts on one it has
 * seen, draws it straight away with no placeholder and no fade.
 *
 * Keys are the logical source (the `src` Artwork was given, or its iTunes
 * proxy URL), not next/image's optimised URL, so every size of one cover
 * shares an entry. Module state: it lasts for the visit and is never sent
 * anywhere. Capped, oldest first, so a long session can't grow it forever.
 */

const MAX = 2000;

const decoded = new Set<string>();

/** The decoded sources themselves, read-only. Write through `add`. */
export const decodedSrcs: ReadonlySet<string> = decoded;

/** Record `src` as decoded. */
export function add(src: string): void {
  if (!src) return;
  missed.delete(src);
  // Re-inserting moves it to the end, so the cap drops the least recent.
  decoded.delete(src);
  decoded.add(src);
  if (decoded.size > MAX) {
    const oldest = decoded.values().next().value;
    if (oldest !== undefined) decoded.delete(oldest);
  }
}

/** Whether `src` has decoded in this visit. */
export function has(src: string): boolean {
  return decoded.has(src);
}

/**
 * Sources that gave no cover, and when. A record with none is on the wall, in
 * the bar, in the crate and in its sheet, and each of those asked three
 * catalogues for it all over again. For a minute they take the first answer;
 * after that the cover may have turned up, or the connection come back.
 */
const missed = new Map<string, number>();
const MISS_MS = 60_000;

/** Record that `src` gave no picture. */
export function miss(src: string): void {
  if (missed.size >= MAX) missed.clear();
  if (src) missed.set(src, Date.now());
}

/** Whether `src` gave no picture within the last minute. */
export function wasMissed(src: string): boolean {
  const at = missed.get(src);
  return at !== undefined && Date.now() - at < MISS_MS;
}

/** The cache as one object: `artCache.add(src)` / `artCache.has(src)`. */
export const artCache = { add, has, miss, wasMissed } as const;

/** Tests only: forget everything. */
export function _resetArtCache(): void {
  decoded.clear();
  missed.clear();
}
