import { namedRecord } from "../clips/feed";
import { nameKey, pickBestMatch } from "../match";
import type { Release, ReleaseType } from "../types";
import { asRelease, deezer } from "./artist";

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

const kind = (t: string | undefined): ReleaseType => (t === "single" ? "single" : t === "ep" ? "ep" : "album");

/** A search doesn't say when a record came out; asking about the record does. */
async function whole(a: Album, detail: boolean): Promise<Release | null> {
  const cover = a.cover_xl ?? a.cover_big;
  if (!a.title || !a.artist?.name || !cover) return null;
  const more = detail && a.id ? ((await deezer(`https://api.deezer.com/album/${a.id}`)) as Detail | null) : null;
  return asRelease({ artist: a.artist.name, title: a.title, type: kind(a.record_type), cover, date: more?.release_date, genre: more?.genres?.data?.[0]?.name, label: more?.label, ...(a.id ? { found: `deezer-${a.id}` } : {}) });
}

/** One record or song by its name, or null when Deezer hasn't got it. */
export async function namedOutside(artist: string, title: string, detail: boolean): Promise<Release | null> {
  const q = encodeURIComponent(`${artist} ${title}`);
  const albums = ((await deezer(`https://api.deezer.com/search/album?q=${q}&limit=10`)) as { data?: Album[] } | null)?.data ?? [];
  const album = pickBestMatch(albums, { artist, title }, (a) => ({ artist: a.artist?.name ?? "", title: a.title ?? "" }));
  const got = album && (await whole(album, detail));
  if (got) return got;
  const tracks = ((await deezer(`https://api.deezer.com/search/track?q=${q}&limit=10`)) as { data?: Track[] } | null)?.data ?? [];
  const song = pickBestMatch(tracks, { artist, title }, (t) => ({ artist: t.artist?.name ?? "", title: t.title ?? "" }));
  if (!song?.title || !song.artist?.name) return null;
  const cover = song.album?.cover_xl ?? song.album?.cover_big;
  const named = namedRecord(song.artist.name, song.title);
  return cover ? { ...named, artwork_url: cover } : named;
}

/**
 * One song, by the names somebody gave it. Null when Deezer hasn't got it.
 * Filed under its own title, so it has the same id wherever it turns up.
 */
export async function songOutside(artist: string, title: string): Promise<Release | null> {
  const find = async (q: string) => {
    const got = ((await deezer(`https://api.deezer.com/search/track?q=${encodeURIComponent(q)}&limit=15`)) as { data?: Track[] } | null)?.data ?? [];
    return pickBestMatch(got, { artist, title }, (t) => ({ artist: t.artist?.name ?? "", title: t.title ?? "" }));
  };
  // By field first: for a short title the words alone bring back everybody else's.
  const plain = (s: string) => s.replace(/"/g, " ");
  const song = (await find(`artist:"${plain(artist)}" track:"${plain(title)}"`)) ?? (await find(`${artist} ${title}`));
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
  const found = ((await deezer(`https://api.deezer.com/search/album?q=${encodeURIComponent(`${r.artist} ${r.title}`)}&limit=10`)) as { data?: Album[] } | null)?.data ?? [];
  const album = pickBestMatch(found, r, (a) => ({ artist: a.artist?.name ?? "", title: a.title ?? "" }));
  if (!album?.id) return null;
  const songs = ((await deezer(`https://api.deezer.com/album/${album.id}`)) as { tracks?: { data?: { title?: string; rank?: number }[] } } | null)?.tracks?.data?.filter((t) => t.title) ?? [];
  const same = songs.find((t) => nameKey(t.title!) === nameKey(r.title));
  return (same ?? songs.sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0))[0])?.title ?? null;
}

/** Records for a few words. Null when Deezer wouldn't answer. */
export async function wordsOutside(words: string, limit = 10): Promise<Release[] | null> {
  const found = (await deezer(`https://api.deezer.com/search/album?q=${encodeURIComponent(words)}&limit=${limit}`)) as { data?: Album[] } | null;
  if (!found?.data) return null;
  const records = await Promise.all(found.data.slice(0, limit).map((a, i) => whole(a, i < 6)));
  return records.filter((r): r is Release => r !== null);
}
