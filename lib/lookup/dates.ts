import { artistFit, EDITION, fit, type Named, songTitle, titleFit } from "../identity";
import { creditName, musicbrainz, quoted } from "../musicbrainz";
import { answerOf } from "./either";

/**
 * When a record first came out.
 *
 * Deezer gives the day of the edition it has: Abbey Road in 2015, Kind of Blue
 * in 2021. Of 98 albums everybody knows it had 35 in the wrong year. Apple keeps
 * the record's own day, and had none wrong and 21 missing; MusicBrainz had 2
 * wrong and 11 missing (test/known). So Apple is asked, then MusicBrainz, and
 * Deezer's own day is only for a record that neither of them has.
 */

/** As long as a page may wait for a year, whoever is asked. */
const PATIENCE_MS = 2_500;

const isDay = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) && d > "1901";

interface Dated extends Named {
  date: string;
  /** The more of it, the likelier it is the one that is meant. */
  weight: number;
  /** What MusicBrainz says it is: "Album", "EP", "Single". */
  kind?: string;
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
async function groups(query: string, limit: number, until = Date.now() + PATIENCE_MS): Promise<Dated[]> {
  const found = await musicbrainz<{ "release-groups"?: Group[] }>(`release-group?query=${encodeURIComponent(query)}&fmt=json&limit=${limit}`, until);
  return (found["release-groups"] ?? []).flatMap((g) => {
    const first = g["first-release-date"] ?? "";
    // It may know the year and not the day.
    const date = /^\d{4}$/.test(first) ? `${first}-01-01` : /^\d{4}-\d{2}$/.test(first) ? `${first}-01` : first;
    if (!g.title || !isDay(date)) return [];
    // An album before a single, a demo or a live one of the same name.
    const plain = g["primary-type"] === "Album" && !g["secondary-types"]?.length;
    return { artist: creditName(g["artist-credit"]) ?? "", title: g.title, date, weight: (plain ? 1000 : 0) + (g.count ?? 0), kind: g["primary-type"] };
  });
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

export function dayOf(asked: Named, among: readonly Dated[]): string | null {
  const r = { artist: asked.artist, title: properTitle(asked) };
  let best: Dated | null = null;
  let top = 0;
  for (const d of among) {
    // A live album has a day of its own.
    const title = properTitle(d);
    if (titleFit(r.title, title) < EDITION) continue;
    // One that is called just that comes first, and one with more to it after.
    const f = fit(r, { artist: d.artist, title }) - (title === d.title ? 0 : 0.02) + d.weight / 1e6;
    if (f > top) [best, top] = [d, f];
  }
  return best?.date ?? null;
}

/** The day `r` first came out, or null. `sure` when everybody who might know was heard. */
export async function firstOut(r: Named): Promise<{ date: string | null; sure: boolean }> {
  let sure = true;
  const until = Date.now() + PATIENCE_MS;
  const missed = () => ((sure = false), [] as Dated[]);
  // Looked for without "(2012 Remaster)", which the first one didn't have.
  const title = songTitle(r.title);
  const date =
    dayOf(r, await apple(`${r.artist} ${title}`, "&limit=25", until).catch(missed)) ?? dayOf(r, await groups(`releasegroup:${quoted(title)} AND artist:${quoted(r.artist)}`, 15, until).catch(missed));
  return { date, sure };
}

export interface Days {
  day: (r: Named) => string | null;
  /** When false, no day means that nobody could be asked, and the edition's own isn't to be believed. */
  sure: boolean;
}

/** What Apple and MusicBrainz each have by somebody; null from whoever didn't answer. */
export const bothBy = (artist: string, until = Date.now() + PATIENCE_MS) =>
  Promise.all([apple(artist, "&attribute=artistTerm&limit=200", until).catch(() => null), groups(`artist:${quoted(artist)}`, 100, until).catch(() => null)]);

/** The same for everything an artist has made, in two questions. */
export async function daysBy(artist: string): Promise<Days> {
  const [shop, book] = await bothBy(artist);
  return { day: (r) => dayOf(r, shop ?? []) ?? dayOf(r, book ?? []), sure: Boolean(shop && book) };
}

/** The same for whatever a few words find, in one. */
export async function daysFor(words: string): Promise<Days> {
  const shop = await apple(words, "&limit=50").catch(() => null);
  return { day: (r) => dayOf(r, shop ?? []), sure: Boolean(shop) };
}
