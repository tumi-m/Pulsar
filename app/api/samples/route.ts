import { NextRequest, NextResponse } from "next/server";
import { guard, LOOKUPS } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * GET /api/samples?artist=...&title=...
 *
 * WhoSampled-style sample data, keyless: the curated catalogue first, then
 * MusicBrainz relationships (the only openly-licensed graph; WhoSampled has no
 * free API). Returns what this recording SAMPLES, what SAMPLED it, what it
 * COVERS, what COVERED it, and any REMIX relationships. Empty arrays when
 * nothing is documented.
 *
 * `timing` says where a sample lands and where it was taken from. MusicBrainz
 * carries no in-song times, so it comes from the published research set in
 * lib/sample100, and is null for everything outside it. Never estimated.
 */

import { sampleLinks } from "@/lib/lookup/samples";
import type { RelationRole, SampleRef } from "@/lib/sample-ref";

export type { RelationRole, SampleRef };

/** A week for the whole answer; half of one is good for a minute, then it is asked again. */
const answer = (samples: SampleRef[], whole: boolean) => {
  const seconds = whole ? 604_800 : 60;
  return NextResponse.json(
    { samples, whole },
    { headers: { "Netlify-Vary": "query", "Cache-Control": `public, max-age=${seconds}`, "CDN-Cache-Control": `public, max-age=${seconds}` } }
  );
};

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = searchParams.get("artist")?.slice(0, 200);
  const title = searchParams.get("title")?.slice(0, 200);
  if (!artist || !title) {
    return NextResponse.json({ error: "artist and title required" }, { status: 400 });
  }

  const over = guard(req, "samples", LOOKUPS);
  if (over) return over;

  const { samples, whole } = await sampleLinks(artist, title);
  return answer(samples, whole);
}
