import { searchLinks } from "./links";
import type { PlatformLinks, Release } from "./types";

/**
 * Records on their way to the browser. The wall is 700 of them, and more than
 * half of what each one weighed could be worked out from the rest: six
 * searches for its own name, a cover asked for by that name, a row of nulls.
 * Only what can't be is sent, and `unpack` puts back exactly what was left out.
 */
export type Packed = Pick<Release, "id" | "artist" | "title" | "type" | "release_date"> &
  Partial<Omit<Release, "id" | "artist" | "title" | "type" | "release_date">> & {
    /** The six links, in order: s for the search, 0 for none, x for one of its own (which is sent). Left out when all six are searches. */
    l?: string;
  };

const SERVICES = ["spotify", "apple_music", "tidal", "soundcloud", "youtube_music", "boomplay"] as const satisfies readonly (keyof PlatformLinks)[];
const ALL = "s".repeat(SERVICES.length);

const cover = (r: Pick<Release, "artist" | "title">) => `/api/artwork?artist=${encodeURIComponent(r.artist)}&title=${encodeURIComponent(r.title)}`;
const midnight = (r: Pick<Release, "release_date">) => `${r.release_date}T00:00:00Z`;

export function pack(r: Release): Packed {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) if (v != null) out[k] = v;
  const search = searchLinks(r.artist, r.title);
  const l = SERVICES.map((s) => (r[s] === search[s] ? "s" : r[s] ? "x" : "0")).join("");
  SERVICES.forEach((s, i) => l[i] !== "x" && delete out[s]);
  if (l !== ALL) out.l = l;
  if (r.artwork_url === cover(r)) delete out.artwork_url;
  if (r.created_at === midnight(r)) delete out.created_at;
  if (!r.tags?.length) delete out.tags;
  return out as Packed;
}

export function unpack(p: Packed): Release {
  const { l = ALL, ...rest } = p;
  const search = searchLinks(p.artist, p.title);
  const links = Object.fromEntries(SERVICES.map((s, i) => [s, l[i] === "s" ? search[s] : l[i] === "x" ? p[s] : null])) as unknown as PlatformLinks;
  return { artwork_url: cover(p), created_at: midnight(p), genre: null, mood: null, curator_note: null, ...rest, tags: p.tags ?? [], ...links };
}
