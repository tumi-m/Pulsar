/**
 * Finding a record's cover. Server only: it asks several catalogues.
 *
 * The app used to ask one (albums on iTunes, US store) and give up, so every
 * single, every song on the sample pages and anything the US store doesn't
 * carry came back empty, and so did everything else on the page once iTunes
 * had had enough of us (about twenty searches a minute). Now songs are looked
 * up as songs, and Deezer and MusicBrainz are asked when iTunes has nothing or
 * won't say.
 *
 * The rule the previews follow holds here too: no cover beats the wrong one.
 */
import { fold } from "./match";
import { musicbrainz, quoted } from "./musicbrainz";
import { isCompilation } from "./preview-match";
import { sameArtist, sameSong } from "./samples-match";

export interface CoverHit {
  artist: string;
  /** Any of the names it might be asked for by: the album's, the song's. */
  names: string[];
  url: string;
}

/** "(Deluxe)", "- EP": what a store adds to a title that the record isn't called. */
const plainTitle = (s: string) =>
  fold(s)
    .replace(/\s*[([][^)\]]*[)\]]/g, " ")
    .replace(/\s[-–—]\s*(ep|single|album|deluxe|remaster(ed)?|\d{4}).*$/i, " ")
    .replace(/&/g, " and ")
    .replace(/['’.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** 3 the same title, 2 the same but for an edition, 1 one begins with the other, 0 a different record. */
export function titleScore(found: string, wanted: string): number {
  if (sameSong(found, wanted)) return 3;
  const a = plainTitle(found) || fold(found).trim();
  const b = plainTitle(wanted) || fold(wanted).trim();
  if (!a || !b) return 0;
  if (a === b) return 2;
  // "Dangerously in Love" for "Dangerously in Love Live"? No: only a long
  // title may be cut short, never "Power" for "Power Trip".
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.split(" ").length >= 3 && long.startsWith(`${short} `) ? 1 : 0;
}

export function bestCover(hits: readonly CoverHit[], artist: string, title: string): string | null {
  const anyone = isCompilation(artist);
  let best: string | null = null;
  let top = 0;
  for (const h of hits) {
    if (!h.url) continue;
    if (!anyone && !sameArtist(h.artist, artist)) continue;
    const exact = fold(h.artist).trim() === fold(artist).trim() ? 0.5 : 0;
    // The album's own name first: a song's hit may be a compilation's cover.
    const score = Math.max(...h.names.map((n, i) => titleScore(n, title) - i * 0.25));
    if (score >= (anyone ? 2 : 1) && score + exact > top) {
      top = score + exact;
      best = h.url;
    }
  }
  return best;
}

const json = async (url: string, ms: number): Promise<Record<string, unknown>> => {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(ms),
    headers: { Accept: "application/json", "User-Agent": "pulsar-covers/1.0" },
    next: { revalidate: 86400 },
  });
  if (!res.ok) throw new Error(`${new URL(url).hostname} said ${res.status}`);
  return res.json();
};
const str = (x: unknown) => (typeof x === "string" ? x : "");
type Row = Record<string, unknown>;
const rows = (x: unknown): Row[] => (Array.isArray(x) ? (x as Row[]) : []);

async function itunes(artist: string, title: string, entity: "album" | "song"): Promise<CoverHit[]> {
  const term = encodeURIComponent(isCompilation(artist) ? title : `${artist} ${title}`);
  const data = await json(`https://itunes.apple.com/search?term=${term}&media=music&entity=${entity}&limit=15`, 6000);
  return rows(data.results).map((r) => ({
    artist: str(r.artistName),
    names: [str(r.collectionName), str(r.trackName)].filter(Boolean),
    url: str(r.artworkUrl100).replace(/\/\d+x\d+bb\./, "/1200x1200bb."),
  }));
}

async function deezer(artist: string, title: string, kind: "album" | "track"): Promise<CoverHit[]> {
  const data = await json(`https://api.deezer.com/search/${kind}?q=${encodeURIComponent(isCompilation(artist) ? title : `${artist} ${title}`)}&limit=15`, 6000);
  // Over its limit, Deezer answers 200 with an error in the body.
  if (data.error) throw new Error("api.deezer.com is over its limit");
  return rows(data.data).map((r) => {
    const album = (kind === "album" ? r : r.album) as Row | undefined;
    return {
      artist: str((r.artist as Row | undefined)?.name),
      names: [str(album?.title), kind === "track" ? str(r.title) : ""].filter(Boolean),
      url: str(album?.cover_xl) || str(album?.cover_big),
    };
  });
}

/**
 * How long a cover may wait on MusicBrainz, its turn included. That takes one
 * question a second from the whole of Pulsar, so a wall of covers nobody else
 * had made a queue: each held one of the browser's few connections for up to
 * six seconds, with the sound and the panels' code waiting behind them, and the
 * samples, which only MusicBrainz knows, waited at the end of it. Past this the
 * record gets its printed sleeve, and the cover is looked for again another time.
 */
const LAST_RESORT_MS = 2_500;

async function releaseGroups(artist: string, title: string): Promise<CoverHit[]> {
  const query = isCompilation(artist) ? `releasegroup:${quoted(title)}` : `releasegroup:${quoted(title)} AND artist:${quoted(artist)}`;
  const data = await musicbrainz<Row>(`release-group?query=${encodeURIComponent(query)}&fmt=json&limit=5`, Date.now() + LAST_RESORT_MS);
  return rows(data["release-groups"]).map((r) => ({
    artist: rows(r["artist-credit"]).map((c) => str(c.name)).join(" "),
    names: [str(r.title)],
    url: `https://coverartarchive.org/release-group/${str(r.id)}/front-1200`,
  }));
}

/** Where to ask, a round at a time: a later round only runs if the earlier found nothing. */
const ROUNDS: ((artist: string, title: string) => Promise<CoverHit[]>)[][] = [
  [(a, t) => itunes(a, t, "album"), (a, t) => itunes(a, t, "song")],
  [(a, t) => deezer(a, t, "album"), (a, t) => deezer(a, t, "track")],
  [releaseGroups],
];

/**
 * Covers worth trying, one catalogue at a time, so one that won't load falls to
 * the next. Ends with whether every catalogue answered: if not, "none" only
 * means "ask again soon".
 */
export async function* coversFor(artist: string, title: string): AsyncGenerator<string, { sure: boolean }> {
  let sure = true;
  for (const round of ROUNDS) {
    const answers = await Promise.allSettled(round.map((ask) => ask(artist, title)));
    if (answers.some((a) => a.status === "rejected")) sure = false;
    const url = bestCover(answers.flatMap((a) => (a.status === "fulfilled" ? a.value : [])), artist, title);
    if (url) yield url;
  }
  return { sure };
}
