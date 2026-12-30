import { GATHERED } from "../covers";
import { artistFit, CLOSE, EDITION, fit, isOther, titleFit } from "../identity";
import { creditName, musicbrainz, quoted, Unanswered } from "../musicbrainz";
import { answerOf } from "./either";

/**
 * The album a song was made for.
 *
 * Apple has a famous song on a dozen records, and nothing in its answer says
 * which of them are gatherings: by the first one it gave, "Money" was from
 * Echoes and "Crazy" from Big Ones. MusicBrainz says what kind each record is
 * and when it came out, so the first proper album with the song on it is its
 * home. Apple is the second to be asked, and then a record that may be a
 * gathering is no answer.
 */

/** The record, or "itself" when it has the song's own name: Pulsar has them on one page. */
export type Home = { title: string; artist: string; artwork: string | null } | "itself" | null;

const PATIENCE_MS = 4_000;

/** Kinds of record a song ends up on, and isn't made for. */
const AFTERWARDS = /compilation|live|remix|dj-mix|demo|interview|spokenword|audio|field/i;

interface OnApple {
  artistName?: string;
  trackName?: string;
  collectionName?: string;
  trackCount?: number;
  artworkUrl100?: string;
  /** Only there when the album is somebody else's: a compilation, a soundtrack. */
  collectionArtistName?: string;
}
interface Recording {
  title?: string;
  "artist-credit"?: unknown;
  video?: boolean | null;
  releases?: { title?: string; date?: string; status?: string; "artist-credit"?: unknown; "release-group"?: { id?: string; title?: string; "primary-type"?: string; "secondary-types"?: string[] } }[];
}
interface Group {
  title: string;
  /** The artist's own record, and not a film's. */
  own: boolean;
  artist: string;
  kinds: string;
  first: string;
  releases: number;
}

/**
 * What to ask it. Only for official albums: there are a hundred concerts on
 * bootleg of anything famous, and the song itself doesn't come up behind them.
 */
export const albumsWith = (artist: string, title: string): string => `artist:${quoted(artist)} AND recording:${quoted(title)} AND status:official AND primarytype:(album OR ep)`;

export function firstAlbum(recordings: readonly Recording[], artist: string, title: string): { title: string; artist: string } | null {
  const groups = new Map<string, Group>();
  /** When it was first heard at all, on a single or anywhere. */
  let heard = "9999";
  const theirs = recordings.filter((r) => !r.video && artistFit(artist, creditName(r["artist-credit"]) ?? "") >= 2);
  const called = (least: number) => theirs.filter((r) => titleFit(title, r.title ?? "") >= least);
  // "Malamente (Cap.1: Augurio)", when there is no plain "Malamente".
  const song = called(EDITION).length ? called(EDITION) : called(CLOSE);
  for (const r of song) {
    for (const x of r.releases ?? []) {
      const g = x["release-group"];
      const type = g?.["primary-type"];
      if (!x.date || (x.status && x.status !== "Official")) continue;
      if (x.date < heard) heard = x.date;
      if (!g?.id || (type !== "Album" && type !== "EP")) continue;
      const kinds = (g["secondary-types"] ?? []).join();
      const by = creditName(x["artist-credit"]) ?? artist;
      // A film's record is by everybody on it, and may be where the song is from.
      if (artistFit(artist, by) === 0 && kinds !== "Soundtrack") continue;
      const at = groups.get(g.id) ?? { title: (g.title ?? x.title ?? "").replace(/^\[(.+)\]$/, "$1"), own: artistFit(artist, by) > 0, artist: artistFit(artist, by) ? by : artist, kinds, first: x.date, releases: 0 };
      at.releases++;
      if (x.date < at.first) at.first = x.date;
      groups.set(g.id, at);
    }
  }
  const all = [...groups.values()].filter((g) => g.title).sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0));
  // The first that was properly pressed. A sampler for the radio came out before
  // the album did, and a later album's big box has the song on it too.
  const proper = all.filter((g) => !AFTERWARDS.test(g.kinds));
  const most = Math.max(...proper.map((x) => x.releases));
  const first = (own: boolean) => proper.find((g) => g.own === own && g.releases * 5 >= most);
  const year = (d: string) => Number(d.slice(0, 4));
  // Of a year often nothing but the year is known, and in one year their own record comes before a film's.
  const [mine, film] = [first(true), first(false)];
  const home = mine && film ? (year(mine.first) <= year(film.first) ? mine : film) : (mine ?? film);
  if (home && year(home.first) <= year(heard) + 3) return home;
  // "Changes" was first heard on a Greatest Hits.
  return all.find((g) => g.kinds === "Compilation" && year(g.first) <= year(heard) + 1) ?? home ?? null;
}

function onApple(rows: readonly OnApple[], artist: string, title: string): { title: string; artist: string } | null {
  let best: { title: string; artist: string } | null = null;
  let top = 0;
  for (const r of rows) {
    const album = r.collectionName?.trim() ?? "";
    // Only a project if there is more on it, and it isn't the single itself.
    if ((r.trackCount ?? 0) <= 1 || !album || / - single$/i.test(album) || (/ - ep$/i.test(album) && titleFit(title, album))) continue;
    if (GATHERED.test(album) || isOther(album) || (r.collectionArtistName && !artistFit(artist, r.collectionArtistName))) continue;
    if (titleFit(title, r.trackName ?? "") < EDITION) continue;
    const f = fit({ artist, title }, { artist: r.artistName ?? "", title: r.trackName ?? "" });
    if (f > top) [best, top] = [{ title: album, artist: r.artistName ?? artist }, f];
  }
  return best;
}

/** Throws when nobody could be asked. `sure` when the one who knows was. */
export async function homeOf(artist: string, title: string): Promise<{ home: Home; sure: boolean }> {
  const [book, shop] = await Promise.allSettled([
    musicbrainz<{ recordings?: Recording[] }>(`recording/?query=${encodeURIComponent(albumsWith(artist, title))}&fmt=json&limit=100`, Date.now() + PATIENCE_MS),
    fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(`${artist} ${title}`)}&entity=song&limit=25`, { signal: AbortSignal.timeout(PATIENCE_MS), next: { revalidate: 86_400 } }).then(answerOf<{ results?: OnApple[] }>),
  ]);
  const sold = shop.status === "fulfilled" ? (shop.value.results ?? []) : [];
  const sure = book.status === "fulfilled";
  if (!sure && shop.status === "rejected") throw new Unanswered("nobody answered");
  const found = (sure && firstAlbum(book.value.recordings ?? [], artist, title)) || onApple(sold, artist, title);
  if (!found) return { home: null, sure };
  if (titleFit(title, found.title) >= CLOSE) return { home: "itself", sure };
  const sleeve = sold.find((r) => r.artworkUrl100 && titleFit(found.title, r.collectionName ?? "") >= EDITION && (!r.collectionArtistName || artistFit(artist, r.collectionArtistName)));
  return { home: { title: found.title, artist: found.artist, artwork: sleeve?.artworkUrl100?.replace("100x100bb", "600x600bb") ?? null }, sure };
}
