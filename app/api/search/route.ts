import { NextRequest, NextResponse } from "next/server";
import { searchReleases } from "@/lib/supabase";
import { labelFor } from "@/lib/labels";
import { guard, LOOKUPS } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * GET /api/search?q=...
 *
 * Server-side search across the full Supabase archive (which grows daily and
 * can be far larger than the homepage's 2000-release client payload). Returns
 * matching releases newest-first, or a 502 when the archive didn't answer: the
 * grid still has its own results, and says the rest may be missing.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q") ?? "";
  if (!q.trim()) return NextResponse.json({ releases: [], count: 0 });

  const over = guard(req, "search", LOOKUPS);
  if (over) return over;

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
  } catch (err) {
    console.error("[search]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "the archive did not answer" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
