import { NextRequest, NextResponse } from "next/server";
import { guard, LOOKUPS } from "@/lib/rate-limit";
import { getReleases, getTodaysReleases } from "@/lib/supabase";

export const runtime = "nodejs";
export const revalidate = 300; // 5 minutes

const MAX_LIMIT = 100;

function parseLimit(raw: string | null): number | undefined {
  if (raw == null || raw === "") return undefined;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.min(n, MAX_LIMIT);
}

const MOODS = new Set(["euphoric", "melancholic", "energetic", "ambient", "raw", "cinematic", "hypnotic", "tender"]);

/** A day there is: Postgres won't look for the 31st of February, and calls it an error. */
const isDay = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

const bad = (error: string) => NextResponse.json({ error }, { status: 400, headers: { "Cache-Control": "no-store" } });

/**
 * GET /api/releases?mood=&date=YYYY-MM-DD&limit=, or ?today=true: the archive,
 * newest first. 400 for a mood or a day there isn't, 502 when it didn't answer.
 */

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const mood = searchParams.get("mood")?.trim() || undefined;
  const date = searchParams.get("date")?.trim() || undefined;
  if (mood && !MOODS.has(mood)) return bad(`mood is one of ${[...MOODS].join(", ")}`);
  if (date && !isDay(date)) return bad("date is a day, as YYYY-MM-DD");
  const over = guard(req, "releases", LOOKUPS);
  if (over) return over;

  try {
    const today = searchParams.get("today");
    const limit = parseLimit(searchParams.get("limit"));

    let releases;
    if (today === "true") {
      releases = await getTodaysReleases(limit ?? MAX_LIMIT);
    } else {
      releases = await getReleases({ mood, date, limit });
    }

    return NextResponse.json(
      { releases, count: releases.length },
      {
        headers: {
          "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
          // Netlify caches functions by PATH only unless this is set — without
          // it ?mood=X and ?date=Y would all serve the same cached body.
          "Netlify-Vary": "query",
        },
      }
    );
  } catch (err) {
    console.error("GET /api/releases error:", err);
    return NextResponse.json(
      { error: "the archive did not answer" },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
