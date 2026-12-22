import { pickBestMatch } from "../match";
import { previewGoodFor } from "../preview-match";
import { either } from "./either";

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
  try {
    const searchRes = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(`${artist} ${title}`)}&entity=album&limit=10`,
      { signal: AbortSignal.timeout(8000), next: { revalidate: 86400 } }
    );
    if (!searchRes.ok) return null;
    const search = await searchRes.json();
    const albums: Array<{ collectionId?: number; artistName?: string; collectionName?: string; releaseDate?: string }> =
      search.results ?? [];
    // Must match artist AND title. There is deliberately no "first album by
    // this artist" fallback — that is what showed Kanye's "Bully" tracklist
    // under "Donda". No match means no tracklist.
    const album = pickBestMatch(albums, { artist, title }, (a) => ({
      artist: a.artistName ?? "",
      title: a.collectionName ?? "",
    }));
    if (!album?.collectionId) return null;
    const releaseDate = album.releaseDate ? album.releaseDate.slice(0, 10) : null;

    const lookupRes = await fetch(
      `https://itunes.apple.com/lookup?id=${album.collectionId}&entity=song&limit=200`,
      { signal: AbortSignal.timeout(8000), next: { revalidate: 86400 } }
    );
    if (!lookupRes.ok) return null;
    const lookup = await lookupRes.json();
    const items: Array<{
      wrapperType?: string;
      kind?: string;
      trackNumber?: number;
      trackName?: string;
      trackTimeMillis?: number;
      previewUrl?: string;
    }> = lookup.results ?? [];
    const tracks = items
      .filter((i) => i.wrapperType === "track" && i.kind === "song" && i.trackName)
      .map((i) => ({
        number: i.trackNumber ?? 0,
        title: i.trackName!,
        durationMs: i.trackTimeMillis ?? 0,
        previewUrl: i.previewUrl ? proxied(i.previewUrl) : null,
      }))
      .sort((a, b) => a.number - b.number);
    return tracks.length ? { tracks, releaseDate, goodFor: previewGoodFor(items.map((i) => i.previewUrl)) } : null;
  } catch {
    return null;
  }
}

async function fromDeezer(artist: string, title: string): Promise<AlbumResult | null> {
  try {
    const searchRes = await fetch(
      `https://api.deezer.com/search/album?q=${encodeURIComponent(`${artist} ${title}`)}&limit=10`,
      { signal: AbortSignal.timeout(8000), next: { revalidate: 86400 } }
    );
    if (!searchRes.ok) return null;
    const search = await searchRes.json();
    // This path previously matched on ARTIST ONLY and never looked at the
    // title, so it would happily return any record by the artist.
    const candidates: Array<{ id?: number; title?: string; artist?: { name?: string } }> =
      search.data ?? [];
    const album = pickBestMatch(candidates, { artist, title }, (a) => ({
      artist: a.artist?.name ?? "",
      title: a.title ?? "",
    }));
    if (!album?.id) return null;
    const albRes = await fetch(`https://api.deezer.com/album/${album.id}`, {
      signal: AbortSignal.timeout(8000),
      // Its previews are signed, and run out (previewGoodFor).
      next: { revalidate: 300 },
    });
    if (!albRes.ok) return null;
    const alb = await albRes.json();
    const releaseDate: string | null =
      typeof alb.release_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(alb.release_date)
        ? alb.release_date
        : null;
    const listed: { track_position?: number; title?: string; duration?: number; preview?: string }[] = alb.tracks?.data ?? [];
    const tracks: Track[] = listed.map((t, i) => ({
      number: t.track_position ?? i + 1,
      title: t.title ?? "",
      durationMs: (t.duration ?? 0) * 1000,
      previewUrl: t.preview ? proxied(t.preview) : null,
    }));
    return tracks.length ? { tracks, releaseDate, goodFor: previewGoodFor(listed.map((t) => t.preview)) } : null;
  } catch {
    return null;
  }
}

/** Null when neither has the album. */
export const tracklist = (artist: string, title: string): Promise<AlbumResult | null> => either(() => fromITunes(artist, title), () => fromDeezer(artist, title));
