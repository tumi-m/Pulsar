import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/health
 *
 * Whether the archive is there, how much is in it, and how long since anything
 * was added: more than a day or two and the nightly job isn't doing its work.
 * Always a 200, `status` says how it is. Asked as a visitor asks, with the
 * public key, so it is the site's own view of it. Why something failed is in
 * the server's log and not in the answer, which anybody can read.
 */
export async function GET() {
  const timestamp = new Date().toISOString();
  const say = (body: Record<string, unknown>) =>
    // A minute at the edge, so asking it over and over asks the database once.
    NextResponse.json({ ...body, timestamp }, { headers: { "Cache-Control": "public, s-maxage=60" } });

  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
    return say({ status: "degraded", supabase: false, note: "No archive is connected, so the site runs on the live feed." });

  try {
    const [all, last, out] = await Promise.all([
      supabase.from("releases").select("id", { count: "exact", head: true }),
      supabase.from("releases").select("created_at").order("created_at", { ascending: false }).limit(1),
      supabase.from("releases").select("release_date").order("release_date", { ascending: false }).limit(1),
    ]);
    const failed = all.error ?? last.error ?? out.error;
    if (failed) throw new Error(failed.message || "no reason given");
    const added = (last.data as { created_at: string }[] | null)?.[0]?.created_at ?? null;
    return say({
      status: "ok",
      supabase: true,
      releaseCount: all.count ?? 0,
      lastAdded: added,
      stalenessDays: added ? Math.max(0, Math.floor((Date.now() - Date.parse(added)) / 86_400_000)) : null,
      latestReleaseDate: (out.data as { release_date: string }[] | null)?.[0]?.release_date ?? null,
    });
  } catch (err) {
    console.error("[health]", err instanceof Error ? err.message : err);
    return say({ status: "degraded", supabase: true, note: "The archive isn't answering." });
  }
}
