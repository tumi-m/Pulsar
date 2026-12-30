import { NextRequest, NextResponse } from "next/server";
import { discography } from "@/lib/lookup/artist";
import { guard, LOOKUPS } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * GET /api/artist?name=...
 *
 * Returns an artist's discography (albums/EPs/singles) as Release-shaped
 * objects with generated platform deep links — keyless via Deezer. Powers the
 * clickable artist name in the album view.
 */

// Kept for a day, a failure was a day of "no records".
const unavailable = () => NextResponse.json({ releases: [], error: "unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });

export async function GET(req: NextRequest) {
  const name = new URL(req.url).searchParams.get("name")?.slice(0, 200);
  if (!name) return NextResponse.json({ error: "name required", releases: [] }, { status: 400 });

  const over = guard(req, "artist", LOOKUPS);
  if (over) return over;

  const found = await discography(name).catch(() => null);
  if (!found) return unavailable();
  if (!found.artist) return NextResponse.json({ releases: [] });
  return NextResponse.json(
    { releases: found.releases },
    { headers: { "Cache-Control": "public, max-age=86400", "CDN-Cache-Control": "public, max-age=86400", "Netlify-Vary": "query" } }
  );
}
