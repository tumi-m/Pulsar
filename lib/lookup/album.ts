import { pick } from "../identity";
import { previewGoodFor } from "../preview-match";
import { firstOut } from "./dates";
import { answerOf, eitherOf } from "./either";

/**
 * An album's songs, from keyless APIs: iTunes first, then Deezer. /api/album
 * and the Selector both ask here.
 */

const proxied = (src: string) => `/api/preview/stream?src=${encodeURIComponent(src)}`;

export interface Track {
  number: number;
  title: string;
  durationMs: number;
  previewUrl: string | null;
}

export interface AlbumResult {
  tracks: Track[];
  releaseDate: string | null; // original project release date (YYYY-MM-DD)
  /** Seconds its previews' addresses will still work for. */
  goodFor: number;
}

async function fromITunes(artist: string, title: string): Promise<AlbumResult | null> {
  const searchRes = await fetch(
    `https://itunes.apple.com/search?term=${encodeURIComponent(`${artist} ${title}`)}&entity=album&limit=25`,
    { signal: AbortSignal.timeout(8000), next: { revalidate: 86400 } }
  );
  const search = await answerOf<{ results?: { collectionId?: number; artistName?: string; collectionName?: string; releaseDate?: string }[] }>(searchRes);
  const albums = search.results ?? [];
  // Must match artist AND title. There is deliberately no "first album by
  // this artist" fallback — that is what showed Kanye's "Bully" tracklist
  // under "Donda". No match means no tracklist.
  const album = pick(albums, { artist, title }, (a) => ({
    artist: a.artistName ?? "",
    title: a.collectionName ?? "",
  }));
  if (!album?.collectionId) return null;
  const releaseDate = album.releaseDate ? album.releaseDate.slice(0, 10) : null;

  const lookupRes = await fetch(
    `https://itunes.apple.com/lookup?id=${album.collectionId}&entity=song&limit=200`,
    { signal: AbortSignal.timeout(8000), next: { revalidate: 86400 } }
  );
  const lookup = await answerOf<{
    results?: { wrapperType?: string; kind?: string; discNumber?: number; trackCount?: number; trackNumber?: number; trackName?: string; trackTimeMillis?: number; previewUrl?: string }[];
  }>(lookupRes);
  const items = lookup.results ?? [];
  const songs = items.filter((i) => i.wrapperType === "track" && i.kind === "song" && i.trackName);
  // Every disc counts from one. Sorted by that alone, a double album was two albums shuffled.
  const sides = new Map<number, number>();
  for (const i of songs) sides.set(i.discNumber ?? 1, Math.max(sides.get(i.discNumber ?? 1) ?? 0, i.trackCount ?? 0, i.trackNumber ?? 0));
  const before = (disc: number) => [...sides].reduce((n, [d, count]) => (d < disc ? n + count : n), 0);
  const tracks = songs
    .map((i) => ({
      number: before(i.discNumber ?? 1) + (i.trackNumber ?? 0),
      title: i.trackName!,
      durationMs: i.trackTimeMillis ?? 0,
      previewUrl: i.previewUrl ? proxied(i.previewUrl) : null,
    }))
    .sort((a, b) => a.number - b.number);
  return tracks.length ? { tracks, releaseDate, goodFor: previewGoodFor(items.map((i) => i.previewUrl)) } : null;
}

async function fromDeezer(artist: string, title: string): Promise<AlbumResult | null> {
  const searchRes = await fetch(
    `https://api.deezer.com/search/album?q=${encodeURIComponent(`${artist} ${title}`)}&limit=25`,
    { signal: AbortSignal.timeout(8000), next: { revalidate: 86400 } }
  );
  const search = await answerOf<{ data?: { id?: number; title?: string; artist?: { name?: string } }[] }>(searchRes);
  // This path previously matched on ARTIST ONLY and never looked at the
  // title, so it would happily return any record by the artist.
  const candidates = search.data ?? [];
  const album = pick(candidates, { artist, title }, (a) => ({
    artist: a.artist?.name ?? "",
    title: a.title ?? "",
  }));
  if (!album?.id) return null;
  const [albRes, first] = await Promise.all([
    fetch(`https://api.deezer.com/album/${album.id}`, {
      signal: AbortSignal.timeout(8000),
      // Its previews are signed, and run out (previewGoodFor).
      next: { revalidate: 300 },
    }),
    firstOut({ artist, title }),
  ]);
  const alb = await answerOf<{ release_date?: string; tracks?: { data?: { title?: string; duration?: number; preview?: string }[] } }>(albRes);
  const releaseDate: string | null = first.date
    ? first.date
    : !first.sure
      ? null
      : typeof alb.release_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(alb.release_date)
      ? alb.release_date
      : null;
  const listed = alb.tracks?.data ?? [];
  const tracks: Track[] = listed.map((t, i) => ({
    // In the order it gives them, which is the record's: its positions begin again on every disc.
    number: i + 1,
    title: t.title ?? "",
    durationMs: (t.duration ?? 0) * 1000,
    previewUrl: t.preview ? proxied(t.preview) : null,
  }));
  return tracks.length ? { tracks, releaseDate, goodFor: previewGoodFor(listed.map((t) => t.preview)) } : null;
}

/** Null when neither has the album. Throws Unanswered when that isn't certain. */
export const tracklist = (artist: string, title: string): Promise<AlbumResult | null> => eitherOf(() => fromITunes(artist, title), () => fromDeezer(artist, title));
