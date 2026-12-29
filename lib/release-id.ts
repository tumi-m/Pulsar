import type { Release } from "./types";

/**
 * An id for a record that hasn't got one: the same for the same artist and
 * title wherever it was found (the feed, a search, somebody's discography), so
 * a heart given it in one place is there in the others.
 */
export function stableId(artist: string, title: string): string {
  // Two independent hashes (different multipliers/seeds) plus the input length.
  // A single 32-bit hash collides at a realistic rate once the catalogue runs to
  // tens of thousands of releases, and a collision means two different albums
  // share a React key — one tile silently disappears.
  const s = `${artist}::${title}`.toLowerCase();
  let h1 = 0;
  let h2 = 0x9e3779b9 | 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = (Math.imul(31, h1) + c) | 0;
    h2 = (Math.imul(0x85ebca6b, h2 ^ c) + 1) | 0;
  }
  return `feed-${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}${s.length.toString(36)}`;
}

/** Where a record was found, as something that can be asked for again: "deezer-302127", "apple-1440857781". */
export type Found = `${"apple" | "deezer"}-${number}`;

export function foundAt(id: string): { by: "apple" | "deezer"; id: string } | null {
  const m = /^(apple|deezer)-(\d{1,15})$/.exec(id);
  return m ? { by: m[1] as "apple" | "deezer", id: m[2] } : null;
}

/**
 * A record's own page. An id made up here says nothing to anybody once the
 * record has left the feed, so its link was dead within the month: the page
 * goes by where it was found instead, which is there for good.
 */
export const releaseHref = (r: Pick<Release, "id" | "found">): string =>
  `/release/${encodeURIComponent(r.found && /^(feed|discog)-/.test(r.id) ? r.found : r.id)}`;
