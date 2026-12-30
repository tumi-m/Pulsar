import { NextRequest, NextResponse } from "next/server";
import { guard } from "@/lib/rate-limit";
import { timingSafeEqual } from "@/lib/crypto";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Trigger auth accepts either secret:
 *   • AGENT_TRIGGER_SECRET — the operator/admin secret (header only)
 *   • CRON_SECRET          — Vercel Crons send `Authorization: Bearer $CRON_SECRET`
 *                            without any custom configuration
 *
 * The secret is NEVER accepted as a query parameter: URLs land in access
 * logs, proxy logs, browser history and Referer headers.
 */
function isAuthorized(req: NextRequest): boolean {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const presented = header.slice(7);

  const adminSecret = process.env.AGENT_TRIGGER_SECRET;
  if (adminSecret && timingSafeEqual(presented, adminSecret)) return true;

  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && timingSafeEqual(presented, cronSecret)) return true;

  return false;
}

export async function POST(req: NextRequest) {
  // Ingest is a long Supabase write burst — don't let one IP spam it.
  const limited = guard(req, "agent", { limit: 5, windowMs: 3_600_000 });
  if (limited) return limited;

  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return runIngestResponse();
}

async function runIngestResponse() {
  try {
    // Reliable path: ingest fresh releases from the free Apple RSS feeds
    // into Supabase. Needs only the Supabase service key.
    const [{ runIngest }, { ingestVerdict }] = await Promise.all([import("@/agent/ingest"), import("@/agent/verdict")]);
    const result = await runIngest();
    const wrong = ingestVerdict(result, process.env);
    if (wrong) console.error(`[agent] ${wrong}`);

    return NextResponse.json(
      {
        success: result.saved > 0,
        releases_found: result.found,
        releases_saved: result.saved,
        releases_failed: result.failed,
        releases_enriched: result.enriched,
        ...(result.skipped ? { skipped: result.reason } : {}),
        run_at: new Date().toISOString(),
      },
      // Whoever set it off sees a status and nothing else.
      { status: wrong ? 502 : 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Ingest trigger error:", err);
    // Generic body only — internal error text (Supabase/undici internals)
    // must not reach the client. Details live in the server logs.
    return NextResponse.json({ error: "Ingest run failed" }, { status: 500 });
  }
}

// Health check, and the way in for a cron that can only GET (Vercel's sends
// `Authorization: Bearer $CRON_SECRET`). None is set up: the nightly job is GitHub's.
export async function GET(req: NextRequest) {
  if (isAuthorized(req)) {
    return runIngestResponse();
  }
  return NextResponse.json({
    status: "ok",
    service: "pulsar-agent",
    timestamp: new Date().toISOString(),
  });
}