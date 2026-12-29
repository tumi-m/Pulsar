/**
 * Pulsar — Live Music Feed
 *
 * Pulls current + genuinely new releases from FREE, keyless APIs so the
 * site self-updates daily with real artwork and platform links:
 *
 *   • Deezer editorial new releases  — this week's actual album drops
 *     https://api.deezer.com/editorial/0/releases   (no auth)
 *   • Apple Marketing Tools RSS      — most-played albums + songs now
 *     https://rss.applemarketingtools.com/api/v2/...  (no auth)
 *
 * Every source is best-effort: a dead endpoint yields fewer results,
 * never an error. Results are merged, de-duplicated, newest first.
 *
 * Deezer takes eight questions a second (./deezer), so there are two of these.
 * A page has seconds: this week's records, the charts, and as much of the
 * African and gospel lists as fits. The nightly job has minutes, and asks after
 * every artist on the long lists for anything new.
 */

import type { Release, ReleaseType, MoodTag } from "./types";
import { deezer, deezerCount } from "./deezer";
import { nameKey } from "./match";
import { boomplaySearchUrl } from "./utils";
import { GRAMMY_ARTISTS_UNIQUE } from "./grammy-artists";
import { WORLD_ARTISTS_FLAT } from "./world-artists";
import { CATALOG } from "./catalog";
import {
  registerAtomicArtists,
  parseCredits,
} from "./credits";

// Seed the atomic-name index once per server boot with every artist name the
// app already knows. Only separator-containing names ("Earth, Wind & Fire",
// "Mellow & Sleazy") are retained — they are the only ones that could ever be
// mis-split, so indexing the rest would just waste memory.
registerAtomicArtists([
  ...GRAMMY_ARTISTS_UNIQUE,
  ...WORLD_ARTISTS_FLAT,
  ...CATALOG.map((r) => r.artist),
]);

// ── platform deep links ──────────────────────
const sp = (q: string) => `https://open.spotify.com/search/${encodeURIComponent(q)}`;
const am = (q: string) => `https://music.apple.com/search?term=${encodeURIComponent(q)}`;
const td = (q: string) => `https://tidal.com/search?q=${encodeURIComponent(q)}`;
const sc = (q: string) => `https://soundcloud.com/search?q=${encodeURIComponent(q)}`;
const yt = (q: string) => `https://music.youtube.com/search?q=${encodeURIComponent(q)}`;
const bp = (q: string) => boomplaySearchUrl(q);

// Map a genre string onto one of our mood accent colors.
const GENRE_MOOD: Record<string, MoodTag> = {
  "hip-hop/rap": "energetic",
  "hip hop/rap": "energetic",
  rap: "energetic",
  electronic: "hypnotic",
  dance: "euphoric",
  pop: "euphoric",
  "r&b/soul": "melancholic",
  "r&b": "melancholic",
  soul: "melancholic",
  alternative: "raw",
  rock: "raw",
  metal: "raw",
  indie: "cinematic",
  jazz: "ambient",
  classical: "ambient",
  ambient: "ambient",
  country: "tender",
  folk: "tender",
  singer: "tender",
  gospel: "euphoric",
  worship: "tender",
  praise: "euphoric",
  amapiano: "hypnotic",
  afrobeat: "euphoric",
  reggae: "euphoric",
  latin: "euphoric",
};

function moodFor(genre: string): MoodTag {
  const g = genre.toLowerCase();
  for (const key of Object.keys(GENRE_MOOD)) {
    if (g.includes(key)) return GENRE_MOOD[key];
  }
  return "cinematic";
}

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

function baseRelease(
  artist: string,
  title: string,
  type: ReleaseType,
  artworkUrl: string,
  releaseDate: string,
  genre: string | null,
  appleUrl: string | null
): Release {
  const q = `${artist} ${title}`;
  const { credits, cleanTitle } = parseCredits(artist, title);
  return {
    id: stableId(artist, title),
    artist,
    title,
    type,
    artwork_url: artworkUrl,
    release_date: releaseDate,
    genre,
    tags: genre ? [genre.toLowerCase()] : [],
    mood: genre ? moodFor(genre) : "cinematic",
    spotify: sp(q),
    apple_music: appleUrl ?? am(q),
    tidal: td(q),
    soundcloud: sc(q),
    youtube_music: yt(q),
    boomplay: bp(q),
    created_at: releaseDate + "T00:00:00Z",
    curator_note: null,
    credits,
    clean_title: cleanTitle,
  };
}

const todayISO = () => new Date().toISOString().split("T")[0];

async function fetchJSON(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      next: { revalidate: 300 }, // match the page ISR window — one truth for freshness
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

// A working release that remembers its Deezer album id (so we can look up the
// real release date later) and whether it still needs a real date.
type FeedRelease = Release & { _dz?: number; _noDate?: boolean };

// ── Source 1: Deezer editorial new releases (genuinely new) ──────────
interface DeezerAlbum {
  id?: number;
  title?: string;
  cover_xl?: string;
  cover_big?: string;
  release_date?: string;
  record_type?: string;
  artist?: { name?: string };
  /** Present on list endpoints; resolved to a name via the /genre list. */
  genre_id?: number;
}

/**
 * `genre` is the genre name when the caller knows it — the page it came from,
 * or the album's genre_id resolved against Deezer's /genre list. Every Deezer
 * release used to be mapped with genre null, so only the few undated chart
 * albums that later got a detail fetch ever had one: the rest of the Deezer
 * catalogue carried no genre, no tags, and mood "cinematic" by default, which
 * starved genre filtering and the Selector's genre scoring.
 */
export function mapDeezer(
  a: DeezerAlbum,
  popularity: number | null,
  genre: string | null = null
): FeedRelease | null {
  const artist = a.artist?.name?.trim();
  const title = a.title?.trim();
  const art = a.cover_xl ?? a.cover_big;
  if (!artist || !title || !art) return null;
  const type: ReleaseType =
    a.record_type === "single" ? "single" : a.record_type === "ep" ? "ep" : "album";
  // Deezer's /chart endpoints DON'T include release_date — only /editorial and
  // /album/{id} do. Mark those so we can back-fill the REAL date afterwards
  // instead of pretending everything dropped today.
  const hasRealDate = Boolean(a.release_date && /^\d{4}-\d{2}-\d{2}$/.test(a.release_date));
  const date = hasRealDate ? a.release_date! : todayISO();
  const r = baseRelease(artist, title, type, art, date, genre, null) as FeedRelease;
  if (popularity != null) r.popularity = popularity;
  if (a.id) r._dz = a.id;
  if (!hasRealDate) r._noDate = true;
  return r;
}

// ── Back-fill true release dates from the Deezer album detail endpoint ──
interface DeezerAlbumDetail {
  release_date?: string;
  genres?: { data?: { name?: string }[] };
}

/**
 * For albums whose date we couldn't read from the list endpoint, fetch the
 * album detail (which carries the REAL release_date) and patch it in. Bounded
 * by concurrency + a cap; the highest-charting albums are enriched first so
 * the visible catalogue gets true dates. Anything left undated is flagged so
 * it never masquerades as a brand-new "latest" drop.
 */
async function enrichRealDates(list: FeedRelease[], until: number): Promise<void> {
  const need = list
    .filter((r) => r._noDate && r._dz)
    .sort((a, b) => (b.popularity ?? -1) - (a.popularity ?? -1));
  // As many as there is time for. The rest stay undated, below the dated ones.
  const targets = need;
  const CONC = 16;
  let idx = 0;
  let filled = 0;

  const worker = async () => {
    while (idx < targets.length) {
      if (Date.now() > until) return;
      const r = targets[idx++];
      const detail = await deezer<DeezerAlbumDetail>(`album/${r._dz}`, until);
      const d = detail?.release_date;
      if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
        r.release_date = d;
        r.created_at = d + "T00:00:00Z";
        r._noDate = false;
        filled++;
        const g = detail?.genres?.data?.[0]?.name;
        if (g && !r.genre) {
          r.genre = g;
          r.tags = [g.toLowerCase()];
          r.mood = moodFor(g);
        }
      }
    }
  };

  await Promise.all(Array.from({ length: CONC }, worker));
  console.log(`[feed] real dates back-filled: ${filled}/${targets.length} `);
}

interface Albums {
  data?: DeezerAlbum[];
}

/** The same list, starting somewhere else each day: what there is no time for tonight goes first another night. */
function fromToday<T>(list: readonly T[]): T[] {
  const at = list.length ? (Math.floor(Date.now() / 86_400_000) * 97) % list.length : 0;
  return [...list.slice(at), ...list.slice(0, at)];
}

/** `work` on each of `list`, a few at a time, until they are done or the time is. */
async function each<T>(list: readonly T[], atOnce: number, until: number, work: (x: T) => Promise<void>): Promise<void> {
  let idx = 0;
  const worker = async () => {
    while (idx < list.length && Date.now() < until) await work(list[idx++]);
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, list.length) }, worker));
}

async function fromDeezer(until: number): Promise<Release[]> {
  const [releases, chart, genres] = await Promise.all([deezer<Albums>("editorial/0/releases?limit=100", until), deezer<Albums>("chart/0/albums?limit=100", until), deezerGenres(until)]);
  const nameOf = new Map(genres.map((g) => [g.id, g.name]));
  const genreOf = (a: DeezerAlbum) => (a.genre_id ? nameOf.get(a.genre_id) ?? null : null);
  const out: Release[] = [];
  for (const a of releases?.data ?? []) {
    const r = mapDeezer(a, null, genreOf(a));
    if (r) out.push(r);
  }
  // Chart entries carry a popularity rank: position 1 => 200, 2 => 199...
  (chart?.data ?? []).forEach((a, i) => {
    const r = mapDeezer(a, 200 - i, genreOf(a));
    if (r) out.push(r);
  });
  return out;
}

// ── Source 1b: every genre's chart + editorial ──
async function fromDeezerGenres(until: number, deep: boolean): Promise<Release[]> {
  const genres = fromToday(await deezerGenres(until));
  const out: Release[] = [];
  // Deezer caps a page at 100. The first of each is this week's.
  const pages = ["editorial/ID/releases?limit=100", "chart/ID/albums?limit=100", ...(deep ? [100, 200, 300].map((i) => `editorial/ID/releases?limit=100&index=${i}`) : [])];
  await each(
    pages.flatMap((page) => genres.map((g) => ({ page, g }))),
    4,
    until,
    async ({ page, g }) => {
      for (const a of (await deezer<Albums>(page.replace("ID", String(g.id)), until))?.data ?? []) {
        // The page's own genre is the one we asked for.
        const r = mapDeezer(a, null, g.name);
        if (r) out.push(r);
      }
    }
  );
  return out;
}

/** Deezer's genre list, minus id 0 ("All"). */
let genreList: { id: number; name: string }[] = [];
async function deezerGenres(until: number): Promise<{ id: number; name: string }[]> {
  if (!genreList.length) {
    const got = await deezer<{ data?: { id: number; name: string }[] }>("genre", until);
    genreList = (got?.data ?? []).filter((g) => g.id > 0 && typeof g.name === "string").slice(0, 29);
  }
  return genreList;
}

// ── Source 1e: the long lists, asked for anything new ──────────────
/** Days. The nightly look at an artist is for what they have just put out: their whole catalogue is a look-up away (lib/lookup/artist). */
const NEW_FOR = 90;
/** Nobody puts out this many in that time. Beethoven has it done for them. */
const MILL = 15;

/**
 * What an artist has put out: lately, or `ever`. Deezer's list of somebody's records doesn't
 * say whose they are, you having asked: without `by` every one of them was
 * thrown away for having no artist.
 */
async function recordsBy(artistId: number, by: string, until: number, ever = false): Promise<FeedRelease[]> {
  const since = new Date(Date.now() - NEW_FOR * 86_400_000).toISOString().slice(0, 10);
  const out: FeedRelease[] = [];
  for (let page = 0; page < 3; page++) {
    const rows = (await deezer<Albums>(`artist/${artistId}/albums?limit=100&index=${page * 100}`, until))?.data ?? [];
    for (const a of rows) {
      const r = mapDeezer({ ...a, artist: { name: by } }, null);
      if (r && !r._noDate) out.push(r);
    }
    if (rows.length < 100) break;
  }
  const lately = out.filter((r) => r.release_date >= since);
  const before = ever ? out.filter((r) => r.release_date < since) : [];
  return lately.length > MILL ? before : [...lately, ...before];
}

/** The leading artists in every genre. */
async function fromGenreArtists(until: number): Promise<Release[]> {
  const artists = new Map<number, string>();
  await each(await deezerGenres(until), 6, until, async (g) => {
    for (const a of (await deezer<{ data?: { id?: number; name?: string }[] }>(`chart/${g.id}/artists?limit=50`, until))?.data ?? []) if (a.id && a.name) artists.set(a.id, a.name);
  });
  const out: Release[] = [];
  await each(fromToday([...artists]), 6, until, async ([id, name]) => void out.push(...(await recordsBy(id, name, until))));
  return out;
}

/**
 * Artists by name: resolved to Deezer's own artist first, so that what comes
 * back is theirs and not whatever has a title like it.
 */
async function fromNames(names: readonly string[], until: number, ever = false): Promise<FeedRelease[]> {
  const out: FeedRelease[] = [];
  await each(fromToday(names), 6, until, async (name) => {
    const hit = (await deezer<{ data?: { id?: number; name?: string }[] }>(`search/artist?q=${encodeURIComponent(name)}&limit=1`, until))?.data?.[0];
    // Guard against a loose match ("Queen" → "Queen Naija").
    if (hit?.id && hit.name && nameKey(hit.name) === nameKey(name)) out.push(...(await recordsBy(hit.id, hit.name, until, ever)));
  });
  return out;
}

// ── Source 1c: African & South African music (Deezer artist search) ──
// A broad, keyless sweep of prominent African/SA artists so the catalogue
// carries hundreds of Afrobeats / Amapiano / SA-house / kwaito releases.
const AFRICA_ARTISTS = [
  // Afrobeats / Nigeria & West Africa
  "Burna Boy", "Wizkid", "Davido", "Tems", "Rema", "Asake", "Ayra Starr",
  "Fireboy DML", "Omah Lay", "Tiwa Savage", "Yemi Alade",
  "Wande Coal", "Olamide", "Adekunle Gold", "Simi", "CKay", "Joeboy",
  "Ruger", "Kizz Daniel", "Patoranking", "Flavour", "Mr Eazi",
  // Amapiano / South Africa
  "Kabza De Small", "DJ Maphorisa", "Focalistic", "Uncle Waffles",
  "Musa Keys", "Tyler ICU", "Daliwonga", "Young Stunna", "Kelvin Momo",
  "Mellow & Sleazy", "Nkosazana Daughter", "Sha Sha", "Zakes Bantwini",
  "Master KG", "Nomcebo Zikode", "Makhadzi", "DBN Gogo",
  // SA house / hip-hop / soul
  "Black Coffee", "Sun-El Musician", "Nasty C", "Cassper Nyovest", "AKA",
  "Emtee", "Kwesta", "Sjava", "Zonke", "Msaki", "Amanda Black", "Zahara",
  "Mafikizolo", "Sho Madjozi", "Tyla", "Elaine", "Lloyiso",
  // Legends & pan-African
  "Fela Kuti", "Miriam Makeba", "Hugh Masekela", "Brenda Fassie",
  "Lucky Dube", "Ladysmith Black Mambazo", "Angelique Kidjo",
  "Youssou N'Dour", "Salif Keita", "Diamond Platnumz", "Sauti Sol",
];

/**
 * A fixed list of artists: everything of theirs, dates and all, when there are
 * minutes for it, and otherwise their best known records. Those by name alone, and only what is by them: Deezer's album search
 * doesn't know `artist:"…"`, and takes it for a word. Asked that way it brought
 * back Con Artist, Chadd The Artist and Artist Number 5, night after night.
 */
async function searchArtistList(names: string[], until: number, deep: boolean): Promise<FeedRelease[]> {
  if (deep) return fromNames(names, until, true);
  const out: FeedRelease[] = [];
  await each(fromToday(names), 4, until, async (name) => {
    for (const a of (await deezer<Albums>(`search/album?q=${encodeURIComponent(name)}&limit=40&order=RANKING`, until))?.data ?? []) {
      const r = nameKey(a.artist?.name ?? "") === nameKey(name) && mapDeezer(a, null);
      if (r) out.push(r);
    }
  });
  return out;
}

async function fromAfrica(until: number, deep: boolean): Promise<Release[]> {
  return searchArtistList(AFRICA_ARTISTS, until, deep);
}

// ── Source 1d: Gospel & worship (global + South African) ─────────────
// A curated, keyless sweep so the catalogue always carries gospel — from
// contemporary worship to SA gospel legends. Releases are tagged "Gospel" so
// they filter cleanly under the Gospel bucket.
const GOSPEL_ARTISTS = [
  // Global gospel / worship / CCM
  "Kirk Franklin", "Tasha Cobbs Leonard", "CeCe Winans", "Marvin Sapp",
  "Fred Hammond", "Donnie McClurkin", "Yolanda Adams", "Travis Greene",
  "Tamela Mann", "William McDowell", "Jonathan McReynolds", "Maverick City Music",
  "Elevation Worship", "Hillsong Worship", "Bethel Music", "Sinach",
  "Nathaniel Bassey", "Mercy Chinwo", "Victoria Orenze", "Dunsin Oyekan",
  "Tim Godfrey", "Ada Ehi", "Frank Edwards",
  // South African gospel
  "Joyous Celebration", "Spirit Of Praise", "Rebecca Malope", "Benjamin Dube",
  "Dr Tumi", "Ntokozo Mbambo", "Hlengiwe Mhlaba", "Solly Mahlangu",
  "Sipho Makhabane", "Winnie Mashaba", "Takie Ndou", "Bongo Maffin",
  "Zaza", "Lebo Sekgobela", "Women In Praise", "Ncandweni Christ Ambassadors",
];

async function fromGospel(until: number, deep: boolean): Promise<Release[]> {
  // The mood is deliberately NOT forced. Tagging the whole list "euphoric" had
  // a search for euphoric house to dance to come back full of gospel, and
  // gospel is quiet worship as often as it is jubilant praise.
  return (await searchArtistList(GOSPEL_ARTISTS, until, deep)).map((r) => ({ ...r, genre: "Gospel", tags: ["gospel"] }));
}

// ── Source 2: Apple most-played albums + songs (current, popular) ────
interface AppleFeedResult {
  artistName?: string;
  name?: string;
  releaseDate?: string;
  kind?: string;
  artworkUrl100?: string;
  genres?: { name: string }[];
  url?: string;
}

const APPLE_FEEDS = [
  "https://rss.applemarketingtools.com/api/v2/us/music/most-played/100/albums.json",
  "https://rss.applemarketingtools.com/api/v2/us/music/most-played/100/songs.json",
];

function appleHiRes(url: string): string {
  return url.replace(/\/\d+x\d+bb\.(jpg|png)/, "/1500x1500bb.$1");
}

async function fromApple(): Promise<Release[]> {
  // Each feed is ranked independently. Deriving popularity from a shared array's
  // length made the rank depend on which request happened to resolve first, so
  // the albums and songs charts interleaved nondeterministically and "Most
  // Streamed" ordering changed between builds. Rank within the feed instead.
  const perFeed = await Promise.all(
    APPLE_FEEDS.map(async (url) => {
      const data = (await fetchJSON(url)) as { feed?: { results?: AppleFeedResult[] } } | null;
      const rows: Release[] = [];
      (data?.feed?.results ?? []).forEach((r, i) => {
        const artist = r.artistName?.trim();
        const title = r.name?.trim();
        if (!artist || !title || !r.artworkUrl100) return;
        const type: ReleaseType = r.kind?.includes("song") ? "single" : "album";
        const genre =
          r.genres?.map((g) => g.name).find((n) => n && n !== "Music") ?? null;
        const date =
          r.releaseDate && /^\d{4}-\d{2}-\d{2}$/.test(r.releaseDate)
            ? r.releaseDate
            : todayISO();
        const rel = baseRelease(
          artist, title, type, appleHiRes(r.artworkUrl100), date, genre, r.url ?? null
        );
        (rel as FeedRelease)._noDate = !r.releaseDate || date !== r.releaseDate;
        // Feed order IS the chart: position 1 => 200, 2 => 199, …
        rel.popularity = 200 - i;
        rows.push(rel);
      });
      return rows;
    })
  );
  return perFeed.flat();
}

/** What a page can wait for Deezer. It is asked once in five minutes (./feed-kept). */
const PAGE_MS = 7_000;

/**
 * Fetch the live feed. Returns a de-duplicated, newest-first Release[].
 * Never throws — on total failure it returns an empty array.
 *
 * `minutes`: how long it may take over the long lists. Left out, they aren't
 * asked about at all, and it is over in seconds.
 * `dated`: only what has a date. The others carry today's, and go last in the
 * list for it; an archive would believe it, and have them as this morning's.
 */
export async function getLiveFeed({ minutes = 0, dated = false }: { minutes?: number; dated?: boolean } = {}): Promise<Release[]> {
  const deep = minutes > 0;
  const from = Date.now();
  const until = from + (deep ? minutes * 60_000 : PAGE_MS);
  deezerCount();
  // First in the list, first in Deezer's queue.
  const names = ["deezer", "apple", "genres", "gospel", "africa", "genreArtists", "grammy", "world"] as const;
  const got = await Promise.all([
    fromDeezer(until),
    fromApple(),
    fromDeezerGenres(until, deep),
    fromGospel(until, deep),
    fromAfrica(until, deep),
    deep ? fromGenreArtists(until) : [],
    deep ? fromNames(GRAMMY_ARTISTS_UNIQUE, until) : [],
    deep ? fromNames(WORLD_ARTISTS_FLAT, until) : [],
  ]);
  const [charts, apple, genres, gospel, africa, genreArtists, grammy, world] = got;
  const { asked, refused, late, lost } = deezerCount();
  console.log(
    `[feed] ${names.map((n, i) => `${n}: ${got[i].length}`).join(" · ")}. ` +
      `Deezer was asked ${asked} times in ${Math.round((Date.now() - from) / 1000)}s, was too busy for ${refused}${late ? `, and time ran out on ${late}` : ""}${lost ? `. ${lost} got no answer at all` : ""}.`
  );

  // Whose record it is, where Deezer says so itself. The lists of one artist's
  // records only say who was asked about, and a compilation is on the list of
  // everybody on it: Winter Adagios came back by Beethoven, by Bach and by Mozart.
  const lists = [gospel, africa, genreArtists, grammy, world] as FeedRelease[][];
  const said = new Map<number, string>();
  for (const r of [...charts, ...genres] as FeedRelease[]) if (r._dz) said.set(r._dz, r.artist);
  const claims = new Map<number, Set<string>>();
  for (const r of lists.flat()) if (r._dz) claims.set(r._dz, (claims.get(r._dz) ?? new Set()).add(r.artist));
  const theirs = (r: FeedRelease) => {
    if (!r._dz) return true;
    const by = claims.get(r._dz)!;
    // Two people can make a record together. It is filed under the first.
    return said.has(r._dz) ? said.get(r._dz) === r.artist : by.size < 3 && [...by][0] === r.artist;
  };

  const all: FeedRelease[] = [];
  const byKey = new Map<string, FeedRelease>();
  // Apple + deezer chart first (best popularity signal). Gospel comes before the
  // genre / African sweeps so its explicit "Gospel" tag wins the dedup for any
  // album that also appears in those broader sweeps.
  for (const r of [
    ...apple,
    ...charts,
    ...lists[0].filter(theirs),
    ...genres,
    ...lists.slice(1).flat().filter(theirs),
  ] as FeedRelease[]) {
    const key = `${r.artist.toLowerCase()}::${r.title.toLowerCase()}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, r);
      all.push(r);
    } else {
      if ((r.popularity ?? -1) > (existing.popularity ?? -1)) {
        existing.popularity = r.popularity; // keep strongest chart signal
      }
      // Prefer a copy that actually knows its real (or lookup-able) date.
      if (existing._noDate && !r._noDate) {
        existing.release_date = r.release_date;
        existing.created_at = r.created_at;
        existing._noDate = false;
      } else if (existing._noDate && r._dz && !existing._dz) {
        existing._dz = r._dz; // remember an id we can look the date up with
      }
    }
  }

  // Back-fill true release dates for the charted albums that arrived undated.
  await enrichRealDates(all, Date.now() + (deep ? 240_000 : 3_000));

  // Sort newest-first by REAL date; albums we still couldn't date are pushed
  // below the dated ones so they never sit at the top of "Latest".
  // Return 0 on a tie. This returned -1 for equal dates, which makes the
  // comparator inconsistent (compare(a,b) and compare(b,a) both said "first"),
  // so same-day releases came out in an arbitrary order instead of the source
  // priority they were assembled in. Array.prototype.sort is stable, so a real
  // tie now preserves that order.
  all.sort((a, b) => {
    if (Boolean(a._noDate) !== Boolean(b._noDate)) return a._noDate ? 1 : -1;
    if (a.release_date === b.release_date) return 0;
    return a.release_date < b.release_date ? 1 : -1;
  });

  // Drop the internal bookkeeping fields before handing back clean Releases.
  return all.filter((r) => !dated || !r._noDate).map(({ _dz, _noDate, ...r }) => {
    void _dz;
    void _noDate;
    return r;
  });
}
