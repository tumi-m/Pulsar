import { CATALOG } from "./catalog";
import { sameArtist } from "./samples-match";
import type { Release } from "./types";
import { genreBucket } from "./utils";

const YEAR = (d: string) => Number(d.slice(0, 4)) || 0;
/** The words a record is filed by: its genres, and its tags that aren't a decade or a prize. */
const wordsOf = (r: { genre: string | null; tags?: string[] }) => [...new Set([...(r.genre ?? "").toLowerCase().split(/\s*\/\s*/), ...(r.tags ?? []).filter((t) => !/\d|grammy|classic/.test(t))])].map((w) => w.replace(/[\s-]+/g, "")).filter(Boolean);
/** What kind each record is, worked out once: it takes a page of rules to say. */
let kinds: Map<Release, ReturnType<typeof genreBucket>> | null = null;

/** What stands next to a record: the artist's own first, then the same kind of music, nearest in time. Never the record itself. */
export function shelfFor(r: Pick<Release, "artist" | "title" | "genre" | "release_date"> & { id?: string; tags?: string[] }, limit = 6): Release[] {
  kinds ??= new Map(CATALOG.map((c) => [c, genreBucket(c.genre)]));
  const kind = genreBucket(r.genre);
  const own: Release[] = [];
  const near: Release[] = [];
  for (const c of CATALOG) {
    if (c.id === r.id) continue;
    if (sameArtist(c.artist, r.artist)) {
      if (c.title !== r.title) own.push(c);
    } else if (kind && kinds.get(c) === kind) near.push(c);
  }
  const from = YEAR(r.release_date);
  near.sort((x, y) => Math.abs(YEAR(x.release_date) - from) - Math.abs(YEAR(y.release_date) - from));
  // One each: a shelf by one artist is what "own" was for.
  const seen = new Set<string>();
  const rest = near.filter((c) => !seen.has(c.artist) && seen.add(c.artist));
  const shelf = [...own.slice(0, 3), ...rest];
  if (shelf.length >= limit) return shelf.slice(0, limit);
  // A short shelf: whoever has the most words in common, wherever they are filed, and then whoever was about.
  const words = new Set(wordsOf(r));
  const cousins = CATALOG.map((c) => ({ c, n: wordsOf(c).filter((w) => words.has(w)).length, far: Math.abs(YEAR(c.release_date) - from) }))
    .filter(({ c }) => c.id !== r.id && !sameArtist(c.artist, r.artist) && !seen.has(c.artist))
    .sort((x, y) => y.n - x.n || x.far - y.far);
  return [...shelf, ...cousins.filter(({ c }) => !seen.has(c.artist) && seen.add(c.artist)).map(({ c }) => c)].slice(0, limit);
}
