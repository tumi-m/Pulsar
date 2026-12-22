import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

import { either } from "@/lib/lookup/either";
import { guard } from "@/lib/rate-limit";
import { isCompilation, pickPreview, previewCaching, previewGoodFor } from "@/lib/preview-match";

interface Preview {
  previewUrl: string; // proxied
  track: string;
  artist: string;
  artworkUrl: string | null;
  source: "itunes" | "deezer";
  /** Seconds the address will still work for. */
  goodFor: number;
}

function proxied(src: string): string {
  return `/api/preview/stream?src=${encodeURIComponent(src)}`;
}

/**
 * GET /api/preview?artist=...&title=...
 *
 * Finds a free 30-second preview MP3 for a release via keyless APIs
 * (iTunes Search primary, Deezer fallback). Returns metadata plus a
 * same-origin proxied stream URL so the Web Audio analyser can read the
 * waveform cross-origin-safely. Powers the live visualizer.
 */

async function fromITunes(artist: string, title: string): Promise<Preview | null> {
  try {
    // Prefer tracks from the matching album, else a plain song search.
    const urls = [
      `https://itunes.apple.com/search?term=${encodeURIComponent(title)}&attribute=albumTerm&entity=song&limit=25`,
      `https://itunes.apple.com/search?term=${encodeURIComponent(`${artist} ${title}`)}&entity=song&limit=10`,
    ];
    for (const url of urls) {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000), next: { revalidate: 86400 } });
      if (!res.ok) continue;
      const data = await res.json();
      const results: Array<{
        artistName?: string;
        trackName?: string;
        collectionName?: string;
        previewUrl?: string;
        artworkUrl100?: string;
      }> = data.results ?? [];
      const best = pickPreview(results, { artist, title }, (r) => ({
        artist: r.artistName ?? "",
        album: r.collectionName ?? "",
        track: r.trackName ?? "",
        url: r.previewUrl,
      }));
      if (best?.previewUrl) {
        return {
          goodFor: previewGoodFor([best.previewUrl]),
          previewUrl: proxied(best.previewUrl),
          track: best.trackName ?? title,
          artist: best.artistName ?? artist,
          artworkUrl: best.artworkUrl100?.replace("100x100bb", "600x600bb") ?? null,
          source: "itunes",
        };
      }
    }
  } catch {
    /* fall through */
  }
  return null;
}

async function fromDeezer(artist: string, title: string): Promise<Preview | null> {
  const compilation = isCompilation(artist);
  try {
    const res = await fetch(
      // "Various Artists <album>" matches nothing on Deezer; search the album
      // title alone and verify it via the album name on each result.
      `https://api.deezer.com/search?q=${encodeURIComponent(compilation ? title : `${artist} ${title}`)}&limit=25`,
      // Not for long: the addresses in it are signed, and run out (previewGoodFor).
      { signal: AbortSignal.timeout(8000), next: { revalidate: 300 } }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const results: Array<{
      preview?: string;
      title?: string;
      artist?: { name?: string };
      album?: { title?: string; cover_big?: string };
    }> = data.data ?? [];
    const best = pickPreview(results, { artist, title }, (r) => ({
      artist: r.artist?.name ?? "",
      album: r.album?.title ?? "",
      track: r.title ?? "",
      url: r.preview,
    }));
    if (best?.preview) {
      return {
        goodFor: previewGoodFor([best.preview]),
        previewUrl: proxied(best.preview),
        track: best.title ?? title,
        artist: best.artist?.name ?? artist,
        artworkUrl: best.album?.cover_big ?? null,
        source: "deezer",
      };
    }
  } catch {
    /* fall through */
  }
  return null;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = searchParams.get("artist")?.slice(0, 200);
  const title = searchParams.get("title")?.slice(0, 200);
  if (!artist || !title) {
    return NextResponse.json({ error: "artist and title required" }, { status: 400 });
  }
  // iTunes and Deezer count the whole site's look-ups as one caller's. Far more
  // than anybody can listen to, and an end to a script.
  const over = guard(req, "preview", { limit: 400, windowMs: 600_000 });
  if (over) return over;

  const preview = await either(() => fromITunes(artist, title), () => fromDeezer(artist, title));
  if (!preview) {
    return NextResponse.json(
      { error: "no preview available" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(preview, { headers: previewCaching(preview.goodFor) });
}
