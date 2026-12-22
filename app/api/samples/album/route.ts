import { NextRequest, NextResponse } from "next/server";
import { albumLinks } from "@/lib/lookup/samples";
import { isCompilation } from "@/lib/preview-match";
import { guard } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * GET /api/samples/album?artist=&title=
 *
 * What every song on an album samples, and what samples it: the songs that
 * have something, by title. `whole` is false when MusicBrainz wouldn't answer
 * all of it, and then it is only kept for a minute.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = searchParams.get("artist")?.slice(0, 200);
  const title = searchParams.get("title")?.slice(0, 200);
  if (!artist || !title) return NextResponse.json({ error: "artist and title required" }, { status: 400 });
  // MusicBrainz counts the whole site as one caller, and allows it one a second.
  const over = guard(req, "samples-album", { limit: 120, windowMs: 600_000 });
  if (over) return over;

  // Nobody made "Various Artists": its songs would be looked up under the wrong name.
  const { tracks, whole } = isCompilation(artist) ? { tracks: [], whole: true } : await albumLinks(artist, title);
  const seconds = whole ? 604_800 : 60;
  return NextResponse.json(
    { tracks, whole },
    { headers: { "Netlify-Vary": "query", "Cache-Control": `public, max-age=${seconds}`, "CDN-Cache-Control": `public, max-age=${seconds}` } }
  );
}
