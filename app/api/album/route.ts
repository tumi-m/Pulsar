import { NextRequest, NextResponse } from "next/server";
import { listenFor } from "@/lib/liner/book";
import { tracklist } from "@/lib/lookup/album";
import { previewCaching } from "@/lib/preview-match";
import { guard, LOOKUPS } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * GET /api/album?artist=...&title=...
 *
 * Returns the full tracklist for an album via keyless APIs (iTunes lookup
 * primary, Deezer fallback): track number, title, duration, and a
 * same-origin proxied 30s preview URL, and what to listen for in it (`hear`) if
 * the back of the record's sleeve says. Powers the album view.
 */

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = searchParams.get("artist")?.slice(0, 200);
  const title = searchParams.get("title")?.slice(0, 200);
  if (!artist || !title) {
    return NextResponse.json({ error: "artist and title required" }, { status: 400 });
  }

  const over = guard(req, "album", LOOKUPS);
  if (over) return over;

  let result;
  try {
    result = await tracklist(artist, title);
  } catch {
    // The page says it didn't load, and has a way to ask again.
    return NextResponse.json({ error: "nobody answered" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
  if (!result) {
    return NextResponse.json(
      { error: "no tracklist found", tracks: [], releaseDate: null },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  const line = await listenFor(artist, title);
  return NextResponse.json(
    { tracks: result.tracks.map((t) => ({ ...t, hear: line(t.title) })), releaseDate: result.releaseDate },
    { headers: previewCaching(result.goodFor) }
  );
}
