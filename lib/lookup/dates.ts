import { artistFit, EDITION, fit, type Named, songTitle, titleFit } from "../identity";
import { creditName, madeBy, musicbrainz, properName, quoted } from "../musicbrainz";
import { answerOf } from "./either";
import { orLater } from "./later";

/**
 * When a record first came out.
 *
 * Deezer gives the day of the edition it has: Abbey Road in 2015, Kind of Blue
 * in 2021. Of 98 albums everybody knows it had 35 in the wrong year. Apple keeps
 * the record's own day, and had none wrong and 21 missing; MusicBrainz had 2
 * wrong and 11 missing (test/known). So Apple is asked, then MusicBrainz, and
 * Deezer's own day is only for a record that neither of them has.
 *
 * That holds for the albums everybody knows. Of an EP, or anything on a small
 * label, Apple may have the day it was put up again: three of Burial's from
 * 2012 and 2013 came out on 1 July 2014. So its day is doubted, but only when it
 * can be that: from when there was a shop to put anything in.
 */

/** As long as a page may wait for a year, whoever is asked. */
const PATIENCE_MS = 2_500;
/** And for a second opinion, when there is a year already. */
const SECOND_MS = 1_200;
/** As long as MusicBrainz may take over it, when nobody is waiting any more. */
const HEARD_MS = 15_000;
/** The day Apple's shop opened. */
const OPENED = "2003-04-28";

const isDay = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) && d > "1901";

interface Dated extends Named {
  date: string;
  /** The more of it, the likelier it is the one that is meant. */
  weight: number;
  /** What MusicBrainz says it is: "Album", "EP", "Single". */
  kind?: string;
  /** Whose it is by their own name, when the sleeve has another. */
  by?: string;
  /** It knows the day, and not only the month or the year. */
  exact?: boolean;
}

async function apple(words: string, more: string, until = Date.now() + PATIENCE_MS): Promise<Dated[]> {
  const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(words)}&entity=album${more}`, { signal: AbortSignal.timeout(Math.max(1, until - Date.now())), next: { revalidate: 86_400 } });
  const found = await answerOf<{ results?: { artistName?: string; collectionName?: string; releaseDate?: string }[] }>(res);
  return (found.results ?? []).flatMap((a) => (a.artistName && a.collectionName && isDay(a.releaseDate) ? { artist: a.artistName, title: a.collectionName, date: a.releaseDate.slice(0, 10), weight: 0 } : []));
}

interface Group {
  title?: string;
  "first-release-date"?: string;
  "primary-type"?: string;
  "secondary-types"?: string[];
  "artist-credit"?: unknown;
  count?: number;
}
async function groups(query: string, limit: number, until = Date.now() + PATIENCE_MS): Promise<{ list: Dated[]; whole: boolean }> {
  const found = await orLater(musicbrainz<{ count?: number; "release-groups"?: Group[] }>(`release-group?query=${encodeURIComponent(query)}&fmt=json&limit=${limit}`, until, undefined, Date.now() + HEARD_MS), until);
  const all = found["release-groups"] ?? [];
  const list = all.flatMap((g) => {
    const first = g["first-release-date"] ?? "";
    // It may know the year and not the day.
    const date = /^\d{4}$/.test(first) ? `${first}-01-01` : /^\d{4}-\d{2}$/.test(first) ? `${first}-01` : first;
    if (!g.title || !isDay(date)) return [];
    // An album before a single, a demo or a live one of the same name.
    const plain = g["primary-type"] === "Album" && !g["secondary-types"]?.length;
    const artist = creditName(g["artist-credit"]) ?? "";
    const by = properName(g["artist-credit"]) ?? artist;
    return { artist, title: g.title, date, weight: (plain ? 1000 : 0) + (g.count ?? 0), kind: g["primary-type"], exact: first === date && !date.endsWith("-01-01"), ...(by === artist ? {} : { by }) };
  });
  return { list, whole: (found.count ?? 0) <= all.length };
}

/**
 * "Legend – The Best Of Bob Marley & The Wailers" is Legend: what follows says
 * what is on it, and whose it is, and names no other record. Somebody else's
 * name after it does.
 */
const SAYS_WHAT = /\s*(?:[-–—:]\s+|\()(?:the\s+)?(?:very\s+)?(?:best|greatest\s+hits)\s+of\s+(.+?)\)?\s*$/i;
export const properTitle = ({ artist, title }: Named): string => {
  const m = SAYS_WHAT.exec(title);
  return m?.index && artistFit(artist, m[1]) >= 2 ? title.slice(0, m.index) : title;
};

/**
 * "Kindred EP" and "Cheetah - EP", without the letters; null when it isn't
 * called one, or is called nothing else. Only here: a record's page goes by its
 * name, and the Slowdive EP is not Slowdive.
 */
export function withoutEp(title: string): string | null {
  const bare = title.trim().replace(/(?:\s+[-–—])?\s+e\.?p\.?$/i, "");
  return bare === title.trim() || /^(?:the|an?|my|our|your|this|first|debut|live|demo|remix(?:es)?)$/i.test(bare) ? null : bare;
}

/**
 * "Nina Simone at Town Hall" and "Nina at the Village Gate", without her: there
 * is no other town hall she made a record at. All of a title that is only a name.
 */
function withoutThem({ artist, title }: Named): string {
  const rest = (name: string) => (name && title.toLowerCase().startsWith(`${name.toLowerCase()} `) ? title.slice(name.length).trim() : null);
  const first = /^(\S{3,})\s/.exec(artist)?.[1] ?? "";
  const after = rest(first);
  return rest(artist) ?? (after && /^(?:at|with|in|sings|plays|live)\b/i.test(after) ? after : title);
}

/** It says itself that it is an edition, so the day it was put on sale is not the record's. */
export const isEdition = (title: string): boolean => /[([\-–—][^([\-–—]*\b(?:edition|expanded|deluxe|re-?master(?:ed)?|reissued?|anniversary)\b/i.test(title);

function find(asked: Named, among: readonly Dated[]): Dated | null {
  const whole = properTitle(asked);
  const bare = withoutEp(whole);
  const r = { artist: asked.artist, title: bare ?? whole };
  let best: Dated | null = null;
  let top = 0;
  for (const d of among) {
    const proper = properTitle(d);
    const its = bare && withoutEp(proper);
    // An album of the same name is another record.
    if (bare && !its && d.kind !== "EP" && d.kind !== "Single") continue;
    // Either side of a single is known by itself: "Truant / Rough Sleeper". Two albums on one CD aren't.
    const side = d.exact && (d.kind === "Single" || d.kind === "EP") ? proper.split(/\s+\/\s+/).find((s, _, all) => all.length > 1 && titleFit(r.title, s) >= EDITION) : undefined;
    let title = side ?? (its || proper);
    let want = r;
    // A live album has a day of its own.
    if (titleFit(want.title, title) < EDITION) {
      [want, title] = [{ artist: r.artist, title: withoutThem(r) }, withoutThem({ artist: r.artist, title })];
      if (titleFit(want.title, title) < EDITION) continue;
    }
    const theirs = Math.max(fit(want, { artist: d.artist, title }), d.by ? fit(want, { artist: d.by, title }) : 0);
    // However big an album it is, it isn't theirs.
    if (!theirs) continue;
    // One that is called just that comes first, and one with more to it after.
    const f = theirs - (proper === d.title && !side && want === r ? 0 : 0.02) + d.weight / 1e6;
    if (f > top) [best, top] = [d, f];
  }
  return best;
}

/**
 * The shop's day, unless the book has one in an earlier year. A month or a year
 * in the book isn't a day, and is as often when a record was announced; in the
 * same year it is as often the single's, or the pre-order's (Kid A in August).
 */
function settle(shop: Dated | null, book: Dated | null): string | null {
  if (!shop || !book) return (shop ?? book)?.date ?? null;
  return shop.date >= OPENED && book.exact && book.date.slice(0, 4) < shop.date.slice(0, 4) ? book.date : shop.date;
}
export const dayOf = (asked: Named, shop: readonly Dated[], book: readonly Dated[]): string | null => settle(find(asked, shop), find(asked, book));

/** The day `r` first came out, or null. `sure` when everybody who might know was heard, and the edition's own day may do instead. */
export async function firstOut(r: Named): Promise<{ date: string | null; sure: boolean }> {
  const until = Date.now() + PATIENCE_MS;
  // Looked for without "(2012 Remaster)", which the first one didn't have.
  const title = songTitle(r.title);
  const sold = await apple(`${r.artist} ${title}`, "&limit=25", until).catch(() => null);
  const shop = sold && find(r, sold);
  if (shop && shop.date < OPENED) return { date: shop.date, sure: true };
  const written = await groups(`releasegroup:${quoted(withoutEp(title) ?? title)} AND ${madeBy(r.artist)}`, 15, shop ? Math.min(until, Date.now() + SECOND_MS) : until).catch(() => null);
  return { date: settle(shop, written && find(r, written.list)), sure: Boolean(shop || (sold && written && !isEdition(r.title))) };
}

export interface Days {
  day: (r: Named) => string | null;
  /** When false, no day means that nobody could be asked, and the edition's own isn't to be believed. */
  sure: boolean;
  /** When false, there is more by them than either would list, and no day only means that it isn't among those. */
  whole: boolean;
}

/** What Apple and MusicBrainz each have by somebody; null from whoever didn't answer. */
export const bothBy = (artist: string, until = Date.now() + PATIENCE_MS) =>
  Promise.all([
    apple(artist, "&attribute=artistTerm&limit=200", until).catch(() => null),
    // Radiohead have 592 there, bootlegs and all, and a hundred is the most it says at once.
    groups(`${madeBy(artist)} AND status:official AND NOT secondarytype:compilation`, 100, until).catch(() => null),
  ]);

/** The same for everything an artist has made, in two questions. */
export async function daysBy(artist: string): Promise<Days> {
  const [shop, book] = await bothBy(artist);
  return { day: (r) => dayOf(r, shop ?? [], book?.list ?? []), sure: Boolean(shop && book), whole: book?.whole ?? false };
}

/** The same for whatever a few words find, in one. */
export async function daysFor(words: string): Promise<Days> {
  const shop = await apple(words, "&limit=50").catch(() => null);
  return { day: (r) => dayOf(r, shop ?? [], []), sure: Boolean(shop), whole: true };
}
