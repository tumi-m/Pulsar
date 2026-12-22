import { NextRequest, NextResponse } from "next/server";
import { searchReleases } from "@/lib/supabase";
import { labelFor } from "@/lib/labels";

export const runtime = "nodejs";

/**
 * GET /api/search?q=...
 *
 * Server-side search across the full Supabase archive (which grows daily and
 * can be far larger than the homepage's 2000-release client payload). Returns
 * matching releases newest-first. Falls back to an empty list on any error so
 * the grid simply shows its local results instead of breaking.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q") ?? "";
  if (!q.trim()) return NextResponse.json({ releases: [], count: 0 });

  try {
    // DB rows have no label column; the catalogue's label map fills it so a
    // record found by search still counts toward a label quest.
    const releases = (await searchReleases(q, 60)).map((r) =>
      r.label ? r : { ...r, label: labelFor(r.artist, r.title) }
    );
    return NextResponse.json(
      { releases, count: releases.length },
      {
        headers: {
          "Cache-Control": "public, max-age=60", "CDN-Cache-Control": "public, max-age=60",
          // Netlify caches functions by PATH only unless this is set — without
          // it every distinct ?q= would serve the first query's cached body.
          "Netlify-Vary": "query",
        },
      }
    );
  } catch {
    return NextResponse.json({ releases: [], count: 0 });
  }
}
