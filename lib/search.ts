import { fold } from "./match";
import type { Release } from "./types";

/**
 * Finding records by typing. Every word has to be somewhere in the record's
 * artist, title, genre or label, in any order: "burial untrue" is how people
 * ask for a record, and matched nothing while the whole line had to be in one
 * field. Accents, case and apostrophes don't count (an iPhone types ’).
 */

/** Letters and digits only, as words. */
const plain = (s: string): string =>
  fold(s)
    .replace(/['’‘`.]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

interface Hay {
  artist: string;
  title: string;
  all: string;
}
// A record's words are worked out once, not on every key pressed.
const hays = new WeakMap<Release, Hay>();
function hayOf(r: Release): Hay {
  let hay = hays.get(r);
  if (!hay) {
    const artist = plain(r.artist);
    const title = plain(r.title);
    hay = { artist, title, all: ` ${artist} ${title} ${plain(r.genre ?? "")} ${plain(r.label ?? "")} ` };
    hays.set(r, hay);
  }
  return hay;
}

/** How well a record answers: 0 is best, null is not at all. */
function rank(hay: Hay, q: string, words: string[]): number | null {
  if (!words.every((w) => hay.all.includes(w))) return null;
  if (hay.artist === q || hay.title === q || `${hay.artist} ${hay.title}` === q || `${hay.title} ${hay.artist}` === q) return 0;
  if (hay.artist.startsWith(`${q} `) || hay.title.startsWith(`${q} `)) return 1;
  // A word begun, before letters in the middle of one: "air" is Air and Airbag, then Blair.
  return words.every((w) => hay.all.includes(` ${w}`)) ? 2 : 3;
}

/** The records that match, best first, in the order they came in between equals. */
export function searchLocal(releases: readonly Release[], query: string): Release[] {
  const q = plain(query);
  if (!q) {
    // Signs only ("÷", "( )"): look for them as they are.
    const raw = query.trim().toLowerCase();
    return raw ? releases.filter((r) => `${r.artist} ${r.title}`.toLowerCase().includes(raw)) : [...releases];
  }
  const words = q.split(" ");
  const tiers: Release[][] = [[], [], [], []];
  for (const r of releases) {
    const tier = rank(hayOf(r), q, words);
    if (tier !== null) tiers[tier].push(r);
  }
  return tiers.flat();
}

/**
 * The same question for the archive: one pattern a word, all of which must be
 * found. Everything its filter grammar gives a meaning to is taken out (a
 * bracket or comma would add clauses), and an apostrophe matches any one
 * character, so ’ finds '.
 */
export function searchTerms(query: string): string[] {
  return query
    .slice(0, 120)
    .replace(/[%_\\,()":*]/g, " ")
    .replace(/['’‘`]/g, "_")
    .split(/\s+/)
    .map((w) => w.replace(/^_+|_+$/g, ""))
    .filter(Boolean)
    .slice(0, 6);
}
