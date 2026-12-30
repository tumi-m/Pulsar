import { namedRecord } from "../clips/feed";
import { artistFit, EDITION, pick, SAME, titleFit, VERSION } from "../identity";
import { nameKey } from "../match";
import { Unanswered } from "../musicbrainz";
import type { Release, ReleaseType } from "../types";
import { asRelease, deezer } from "./artist";
import { daysFor, firstOut } from "./dates";
import { songTitle } from "./songs";

/**
 * Records that aren't in the shop, found by name or by a few words, from
 * Deezer's keyless API.
 */

interface Album {
  id?: number;
  title?: string;
  cover_xl?: string;
  cover_big?: string;
  record_type?: string;
  artist?: { name?: string };
}
interface Track {
  title?: string;
  artist?: { name?: string };
  album?: { cover_xl?: string; cover_big?: string };
}
interface Detail {
  release_date?: string;
  label?: string;
  genres?: { data?: { name?: string }[] };
}

const albumName = (a: Album) => ({ artist: a.artist?.name ?? "", title: a.title ?? "" });
const trackName = (t: Track) => ({ artist: t.artist?.name ?? "", title: t.title ?? "" });
const kind = (t: string | undefined): ReleaseType => (t === "single" ? "single" : t === "ep" ? "ep" : "album");

/** A search doesn't say when a record came out. Asking about the record does, for the edition Deezer has: `day` knows the first. */
async function whole(a: Album, detail: boolean, day?: (r: { artist: string; title: string }) => Promise<string | null | undefined>): Promise<Release | null> {
  const cover = a.cover_xl ?? a.cover_big;
  if (!a.title || !a.artist?.name || !cover) return null;
  const [more, first] = await Promise.all([
    detail && a.id ? (deezer(`https://api.deezer.com/album/${a.id}`) as Promise<Detail | null>) : null,
    detail ? day?.({ artist: a.artist.name, title: a.title }) : null,
  ]);
  return asRelease({ artist: a.artist.name, title: a.title, type: kind(a.record_type), cover, date: first === null ? null : (first ?? more?.release_date), genre: more?.genres?.data?.[0]?.name, label: more?.label, ...(a.id ? { found: `deezer-${a.id}` } : {}) });
}

/** The first day; undefined to take Deezer's word for it, when nobody else has the record; null when nobody could be asked. */
const sureDay = async (r: { artist: string; title: string }) => {
  const { date, sure } = await firstOut(r);
  return date ?? (sure ? undefined : null);
};

/** One record or song by its name, or null when Deezer hasn't got it. Throws when it wouldn't say. */
export async function namedOutside(artist: string, title: string, detail: boolean): Promise<Release | null> {
  const q = encodeURIComponent(`${artist} ${title}`);
  const byAlbum = (await deezer(`https://api.deezer.com/search/album?q=${q}&limit=25`)) as { data?: Album[] } | null;
  const albums = byAlbum?.data ?? [];
  const album = pick(albums, { artist, title }, albumName);
  // The day is looked for by the names it was asked for by.
  const asked = () => sureDay({ artist, title });
  // "Bohemian Rhapsody" is a song, and only somewhat the name of a soundtrack.
  const surely = album && titleFit(title, album.title!) >= EDITION ? await whole(album, detail, asked) : null;
  if (surely) return surely;
  const bySong = (await deezer(`https://api.deezer.com/search/track?q=${q}&limit=25`)) as { data?: Track[] } | null;
  const tracks = bySong?.data ?? [];
  const song = pick(tracks, { artist, title }, trackName);
  if (!song?.title || !song.artist?.name) {
    if (!album && (!byAlbum || !bySong)) throw new Unanswered("Deezer didn't answer");
    return album && whole(album, detail, asked);
  }
  const cover = song.album?.cover_xl ?? song.album?.cover_big;
  const named = namedRecord(song.artist.name, songTitle(song.title));
  return cover ? { ...named, artwork_url: cover } : named;
}

/**
 * One song, by the names somebody gave it. Null when Deezer hasn't got it.
 * Filed under its own title, so it has the same id wherever it turns up.
 */
export async function songOutside(artist: string, title: string): Promise<Release | null> {
  const heard: Track[] = [];
  const find = async (q: string, least?: number) => {
    heard.push(...(((await deezer(`https://api.deezer.com/search/track?q=${encodeURIComponent(q)}&limit=25`)) as { data?: Track[] } | null)?.data ?? []));
    return pick(heard, { artist, title }, trackName, least);
  };
  // By field first: for a short title the words alone bring back everybody else's.
  const plain = (s: string) => s.replace(/"/g, " ");
  const first = await find(`artist:"${plain(artist)}" track:"${plain(title)}"`);
  // Unless that is it and nothing else will be, the words may have a better one: "All I Need (feat. Beth Hirsch)" has another title to Deezer.
  const song = first && artistFit(artist, first.artist!.name!) > 1 && titleFit(title, first.title!) === SAME ? first : await find(`${artist} ${title}`, VERSION);
  if (!song?.artist?.name) return null;
  const cover = song.album?.cover_xl ?? song.album?.cover_big;
  const named = namedRecord(song.artist.name, title);
  return cover ? { ...named, artwork_url: cover } : named;
}

/**
 * The song an album is known by: its title track, or the one Deezer's listeners
 * play most. Null when nobody could be asked.
 */
export async function songOn(r: Pick<Release, "artist" | "title">): Promise<string | null> {
  const found = ((await deezer(`https://api.deezer.com/search/album?q=${encodeURIComponent(`${r.artist} ${r.title}`)}&limit=25`)) as { data?: Album[] } | null)?.data ?? [];
  const album = pick(found, r, albumName);
  if (!album?.id) return null;
  const songs = ((await deezer(`https://api.deezer.com/album/${album.id}`)) as { tracks?: { data?: { title?: string; rank?: number }[] } } | null)?.tracks?.data?.filter((t) => t.title) ?? [];
  const same = songs.find((t) => nameKey(t.title!) === nameKey(r.title));
  return (same ?? songs.sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0))[0])?.title ?? null;
}

/** Records for a few words. Null when Deezer wouldn't answer. */
export async function wordsOutside(words: string, limit = 10): Promise<Release[] | null> {
  const [found, first] = await Promise.all([deezer(`https://api.deezer.com/search/album?q=${encodeURIComponent(words)}&limit=${limit}`) as Promise<{ data?: Album[] } | null>, daysFor(words)]);
  if (!found?.data) return null;
  const records = await Promise.all(found.data.slice(0, limit).map((a, i) => whole(a, i < 6, async (r) => first(r) ?? undefined)));
  return records.filter((r): r is Release => r !== null);
}
