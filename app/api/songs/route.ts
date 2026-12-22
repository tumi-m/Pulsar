import { NextRequest, NextResponse } from "next/server";
import { findSongs } from "@/lib/lookup/songs";
import { guard } from "@/lib/rate-limit";

export const runtime = "nodejs";

/** GET /api/songs?q=: any song by a few words, for the sample search. 502 when nobody would answer. */
export async function GET(req: NextRequest) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (q.length < 2) return NextResponse.json({ songs: [] });
  // The catalogues count the whole site as one caller.
  const over = guard(req, "songs", { limit: 240, windowMs: 600_000 });
  if (over) return over;

  const songs = await findSongs(q);
  if (!songs) return NextResponse.json({ error: "nobody answered", songs: [] }, { status: 502, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json(
    { songs },
    {
      headers: {
        "Cache-Control": "public, max-age=3600",
        "CDN-Cache-Control": "public, max-age=86400",
        // Netlify caches by path alone unless it is told otherwise.
        "Netlify-Vary": "query",
      },
    }
  );
}
