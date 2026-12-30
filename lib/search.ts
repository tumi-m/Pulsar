import { recordKey } from "./identity";
import { fold } from "./match";
import type { Release } from "./types";

/**
 * Finding records by typing. Every word has to be somewhere in the record's
 * artist, title, genre, label or year, in any order: "burial untrue" is how
 * people ask for a record, and matched nothing while the whole line had to be
 * in one field. Accents, case and apostrophes don't count (an iPhone types ’).
 */

/** Anything with a name that can be looked for. */
export type Named = Pick<Release, "artist" | "title"> & Partial<Pick<Release, "genre" | "label" | "release_date">>;

/** Letters and digits only, as words. A$AP is asap and P!nk is pink: people type what they hear. */
const plain = (s: string): string =>
  fold(s)
    .replace(/['’‘`.]/g, "")
    .replace(/\$(?=\p{L})/gu, "s")
    .replace(/(?<=\p{L})!(?=\p{L})/gu, "i")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

interface Hay {
  artist: string;
  title: string;
  all: string;
  /** Names run together: "wutang" is Wu-Tang, "jayz" is Jay-Z. */
  joined: string[];
  /** The year and what people call it: 1994, 1990s, 90s. */
  when: string[];
}

function whenOf(date: string | null | undefined): string[] {
  const year = /^\d{4}/.exec(date ?? "")?.[0];
  if (!year || year === "1900") return [];
  const decade = `${year.slice(0, 3)}0s`;
  return [year, decade, decade.slice(2)];
}

// A record's words are worked out once, not on every key pressed.
const hays = new WeakMap<Named, Hay>();
function hayOf(r: Named): Hay {
  let hay = hays.get(r);
  if (!hay) {
    const artist = plain(r.artist);
    const title = plain(r.title);
    hay = {
      artist,
      title,
      all: ` ${artist} ${title} ${plain(r.genre ?? "")} ${plain(r.label ?? "")} `,
      joined: [artist, title].filter((s) => s.includes(" ")).map((s) => s.replaceAll(" ", "")),
      when: whenOf(r.release_date),
    };
    hays.set(r, hay);
  }
  return hay;
}

const has = (hay: Hay, w: string) => hay.all.includes(w) || hay.when.includes(w) || (w.length > 3 && hay.joined.some((j) => j.startsWith(w)));

/** How well a record answers: 0 is best, null is not at all. */
function rank(hay: Hay, q: string, words: string[]): number | null {
  if (!words.every((w) => has(hay, w))) return null;
  if (hay.artist === q || hay.title === q || `${hay.artist} ${hay.title}` === q || `${hay.title} ${hay.artist}` === q) return 0;
  if (hay.artist.startsWith(`${q} `) || hay.title.startsWith(`${q} `)) return 1;
  // A word begun, before letters in the middle of one: "air" is Air and Airbag, then Blair.
  return words.every((w) => hay.all.includes(` ${w}`)) ? 2 : 3;
}

/** The records that match, best first, in the order they came in between equals. */
export function searchLocal<T extends Named>(releases: readonly T[], query: string): T[] {
  const q = plain(query);
  if (!q) {
    // Signs only ("÷", "( )"): look for them as they are.
    const raw = query.trim().toLowerCase();
    return raw ? releases.filter((r) => `${r.artist} ${r.title}`.toLowerCase().includes(raw)) : [...releases];
  }
  const words = q.split(" ");
  const tiers: T[][] = [[], [], [], []];
  for (const r of releases) {
    const tier = rank(hayOf(r), q, words);
    if (tier !== null) tiers[tier].push(r);
  }
  return tiers.flat();
}

/** Slips a word is forgiven: none in a short one, where one letter makes another name (Sade, Jade). */
const slack = (w: string) => (w.length < 5 ? 0 : w.length < 8 ? 1 : 2);

/** Whether `a` becomes `b` in `most` slips: a letter wrong, missing, extra, or two the wrong way round. */
function near(a: string, b: string, most: number): boolean {
  if (Math.abs(a.length - b.length) > most) return false;
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let cost = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2] + 1);
      next.push(cost);
    }
    if (Math.min(...next) > most) return false;
    before = row;
    row = next;
  }
  return row[b.length] <= most;
}

/**
 * For when nothing matches as it was typed: the same, forgiving a slip or two
 * in the longer words. "kendrik lamar", "pink floid", "rumors". Only the names
 * are looked at, since a genre a letter away is a different question.
 */
export function searchNear<T extends Named>(releases: readonly T[], query: string): T[] {
  const words = plain(query).split(" ").filter(Boolean);
  if (!words.some(slack)) return [];
  return releases.filter((r) => {
    const hay = hayOf(r);
    const names = `${hay.artist} ${hay.title}`.split(" ").concat(hay.joined);
    // With one good word to go by, a short one may be a slip too: "kanye wst".
    const sure = words.some((w) => w.length > 3 && names.includes(w));
    const most = (w: string) => slack(w) || (sure && w.length > 2 ? 1 : 0);
    return words.every((w) => has(hay, w) || (most(w) > 0 && names.some((n) => near(w, n, most(w)))));
  });
}

/**
 * What the wall shows for a search: its own records first, then what others had
 * (the archive, the catalogues). One of each, by name and not by id: two places
 * can hold one record under two. `close` when none is quite what was typed.
 */
export function findRecords(shelf: readonly Release[], others: readonly Release[], query: string): { found: Release[]; close: boolean } {
  const once = (list: Release[]) => {
    const seen = new Set<string>();
    return list.filter((r) => {
      const key = recordKey(r.artist, r.title);
      return !seen.has(key) && seen.add(key);
    });
  };
  const own = searchLocal(shelf, query);
  // The archive's matches are its own affair: it may know a word we don't.
  if (own.length || searchLocal(others, query).length) return { found: once([...own, ...others]), close: false };
  const found = once([...searchNear(shelf, query), ...others]);
  return { found, close: found.length > 0 };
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
