import { NextRequest, NextResponse } from "next/server";
import { artistMatches, nameKey, pickBestMatch } from "@/lib/match";
import { guard, LOOKUPS } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * GET /api/parent?artist=...&title=...
 *
 * For a single, find the parent project (album/EP/mixtape) it belongs to via
 * the iTunes Search API. Returns { album: { title, artist, artwork } } when the
 * collection has more than one track, else { album: null }. Powers the
 * clickable song title → full tracklist.
 */

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = searchParams.get("artist")?.slice(0, 200);
  const title = searchParams.get("title")?.slice(0, 200);
  if (!artist || !title) {
    return NextResponse.json({ error: "artist and title required", album: null }, { status: 400 });
  }

  const over = guard(req, "parent", LOOKUPS);
  if (over) return over;

  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(`${artist} ${title}`)}&entity=song&limit=10`,
      { signal: AbortSignal.timeout(8000), next: { revalidate: 86400 } }
    );
    if (!res.ok) throw new Error(`itunes ${res.status}`);
    const data = await res.json();
    const results: Array<{
      artistName?: string;
      trackName?: string;
      collectionName?: string;
      trackCount?: number;
      artworkUrl100?: string;
      /** Only there when the album is somebody else's: a compilation, a soundtrack. */
      collectionArtistName?: string;
    }> = data.results ?? [];
    // Their own album before "Now 45", which has the song as well.
    const own = (r: (typeof results)[number]) => !r.collectionArtistName || artistMatches(artist, r.collectionArtistName);
    results.sort((a, b) => Number(own(b)) - Number(own(a)));

    // The song by our artist whose title matches — read its parent collection.
    // No artist-only fallback: picking any track by the artist would send the
    // user to an unrelated project.
    const song = pickBestMatch(results, { artist, title }, (r) => ({
      artist: r.artistName ?? "",
      title: r.trackName ?? "",
    }));

    const collection = song?.collectionName?.trim();
    const trackCount = song?.trackCount ?? 0;

    // Only a "project" if it has more than one track and isn't the single itself.
    if (!collection || trackCount <= 1 || nameKey(collection) === nameKey(title)) {
      return NextResponse.json({ album: null });
    }

    return NextResponse.json(
      {
        album: {
          title: collection,
          artist: song?.artistName ?? artist,
          artwork: song?.artworkUrl100?.replace("100x100bb", "600x600bb") ?? null,
        },
      },
      { headers: { "Cache-Control": "public, max-age=86400", "CDN-Cache-Control": "public, max-age=86400", "Netlify-Vary": "query" } }
    );
  } catch {
    // Not the same as not being on one.
    return NextResponse.json({ error: "nobody answered", album: null }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
