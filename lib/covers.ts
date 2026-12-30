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
import { artistFit, CLOSE, COMPANY, EDITION, SAME, titleFit, titleRank } from "./identity";
import { creditName, madeBy, musicbrainz, properName, quoted } from "./musicbrainz";
import { isCompilation } from "./preview-match";

export interface CoverHit {
  artist: string;
  /** Any of the names it might be asked for by: the album's, the song's. */
  names: string[];
  url: string;
}

/** Records that are other records' songs. A song's own is preferred to these. */
export const GATHERED = /\b(greatest|best of|very best|hits|essentials?|collection|anthology|gold|singles|millennium|masters|definitive|ultimate|playlist|box set|soundtrack|motion picture|remixes|live|now that'?s)\b/i;

export function bestCover(hits: readonly CoverHit[], artist: string, title: string): string | null {
  const anyone = isCompilation(artist);
  let best: string | null = null;
  let top = 0;
  for (const h of hits) {
    const who = anyone ? 3 : artistFit(artist, h.artist);
    if (!h.url || !who) continue;
    // The album's own name first: a song's hit may be a compilation's cover.
    const [i, fits] = h.names.map((n) => titleFit(title, n)).reduce<[number, number]>((a, f, j) => (f > a[1] ? [j, f] : a), [0, 0]);
    // A live album's cover isn't the record's, and neither is a remix's.
    if (fits < (anyone || who === 1 ? EDITION : CLOSE)) continue;
    // A record called that, in any edition, and then one with a song called that on it.
    const score = titleRank(title, h.names[i]) - COMPANY[who] + (!i && fits >= EDITION ? 1 : 0) - (i ? 0.25 : 0) - (i && GATHERED.test(h.names[0]) ? 0.3 : 0);
    if (score > top) [best, top] = [h.url, score];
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
  const data = await json(`https://itunes.apple.com/search?term=${term}&media=music&entity=${entity}&limit=25`, 6000);
  return rows(data.results).map((r) => ({
    artist: str(r.artistName),
    names: [str(r.collectionName), str(r.trackName)].filter(Boolean),
    url: str(r.artworkUrl100).replace(/\/\d+x\d+bb\./, "/1200x1200bb."),
  }));
}

async function deezer(artist: string, title: string, kind: "album" | "track"): Promise<CoverHit[]> {
  const data = await json(`https://api.deezer.com/search/${kind}?q=${encodeURIComponent(isCompilation(artist) ? title : `${artist} ${title}`)}&limit=25`, 6000);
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

/** The name on the sleeve, or their own when that is the one that was asked for. */
const whose = (credit: unknown, artist: string): string => {
  const [sleeve, own] = [creditName(credit) ?? "", properName(credit) ?? ""];
  return artistFit(artist, own) > artistFit(artist, sleeve) ? own : sleeve;
};

async function releaseGroups(artist: string, title: string): Promise<CoverHit[]> {
  const query = isCompilation(artist) ? `releasegroup:${quoted(title)}` : `releasegroup:${quoted(title)} AND ${madeBy(artist)}`;
  const data = await musicbrainz<Row>(`release-group?query=${encodeURIComponent(query)}&fmt=json&limit=5`, Date.now() + LAST_RESORT_MS);
  return rows(data["release-groups"]).map((r) => ({
    artist: whose(r["artist-credit"], artist),
    names: [str(r.title)],
    url: `https://coverartarchive.org/release-group/${str(r.id)}/front-1200`,
  }));
}

/**
 * Its albums, and then its songs, unless one of the albums is theirs and has the
 * very name: no song's cover is preferred to that. It is half the questions.
 */
const albumsThenSongs =
  <K extends string>(ask: (artist: string, title: string, kind: K) => Promise<CoverHit[]>, album: K, song: K) =>
  async (artist: string, title: string): Promise<CoverHit[]> => {
    const albums = await ask(artist, title, album);
    const it = albums.some((h) => h.url && (isCompilation(artist) || artistFit(artist, h.artist) === 3) && titleRank(title, h.names[0] ?? "") === SAME);
    if (it) return albums;
    return ask(artist, title, song).then(
      (songs) => [...albums, ...songs],
      // It had enough of us half way. What there is may do.
      (why) => (bestCover(albums, artist, title) ? albums : Promise.reject(why))
    );
  };

/** Where to ask, one after the other: a later one is only asked if the earlier found nothing. */
const ROUNDS: ((artist: string, title: string) => Promise<CoverHit[]>)[] = [albumsThenSongs(itunes, "album", "song"), albumsThenSongs(deezer, "album", "track"), releaseGroups];

/** How long a round has to itself. After that the next one is asked as well. */
const PATIENCE_MS = 2_500;

/**
 * Covers worth trying, one catalogue at a time, so one that won't load falls to
 * the next, and one that doesn't answer doesn't hold up the next. Ends with
 * whether every catalogue answered: if not, "none" only means "ask again soon".
 */
export async function* coversFor(artist: string, title: string): AsyncGenerator<string, { sure: boolean }> {
  type Found = { round: number; url: string | null; sure: boolean };
  const going = new Map<number, Promise<Found>>();
  let next = 0;
  const start = () => {
    const round = next++;
    going.set(
      round,
      ROUNDS[round](artist, title).then(
        (hits) => ({ round, url: bestCover(hits, artist, title), sure: true }),
        () => ({ round, url: null, sure: false })
      )
    );
  };

  let sure = true;
  start();
  while (going.size) {
    let late: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<null>((r) => next < ROUNDS.length && (late = setTimeout(() => r(null), PATIENCE_MS)));
    const found = await Promise.race([...going.values(), slow]);
    clearTimeout(late);
    if (!found) {
      start();
      continue;
    }
    going.delete(found.round);
    if (!found.sure) sure = false;
    if (found.url) yield found.url;
    if (!going.size && next < ROUNDS.length) start();
  }
  return { sure };
}
