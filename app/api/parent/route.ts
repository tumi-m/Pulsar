import { NextRequest, NextResponse } from "next/server";
import { homeOf } from "@/lib/lookup/home";
import { guard, LOOKUPS } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * GET /api/parent?artist=...&title=...
 *
 * The album a single is on, for "Open the full project": { album: { title,
 * artist, artwork } }, or { album: null }, with `itself` when the album has the
 * song's own name.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = searchParams.get("artist")?.trim().slice(0, 200);
  const title = searchParams.get("title")?.trim().slice(0, 200);
  if (!artist || !title) return NextResponse.json({ error: "artist and title required", album: null }, { status: 400 });

  const over = guard(req, "parent", LOOKUPS);
  if (over) return over;

  try {
    const { home, sure } = await homeOf(artist, title);
    const body = home === "itself" ? { album: null, itself: true } : { album: home && { title: home.title, artist: home.artist, artwork: home.artwork } };
    // Without the one who knows, it is asked again soon.
    const keep = `public, max-age=${sure ? 86_400 : 600}`;
    return NextResponse.json(body, { headers: { "Cache-Control": keep, "CDN-Cache-Control": keep, "Netlify-Vary": "query" } });
  } catch {
    // Not the same as not being on one.
    return NextResponse.json({ error: "nobody answered", album: null }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
