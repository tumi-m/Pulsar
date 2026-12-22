#!/usr/bin/env tsx
/**
 * Pulsar — Daily Ingest Job
 *
 * The reliable, zero-cost daily agent. Pulls new releases from Apple's
 * free Marketing Tools RSS feeds (no API key) and upserts them into
 * Supabase so the catalog grows every day with fresh, real releases —
 * each with artwork and five streaming links.
 *
 * Run:        npm run ingest
 * Scheduled:  GitHub Actions / cron (see .github/workflows/daily-agent.yml)
 *
 * This needs ONLY the Supabase env vars. The Claude-powered discovery
 * agent (agent/index.ts) remains available as an optional richer path
 * when ANTHROPIC_API_KEY + a search API are configured.
 */

import { getLiveFeed } from "../lib/feed";
import { saveRelease, supabaseAdmin } from "../lib/supabase";
import { writeNotes } from "./notes";
import { config } from "./env";

config();

export interface IngestResult {
  found: number;
  saved: number;
  failed: number;
  enriched: number;
  skipped: boolean;
  reason?: string;
}

export async function runIngest(): Promise<IngestResult> {
  const start = Date.now();
  console.log(`\n${"─".repeat(56)}`);
  console.log(`🎵 PULSAR — Daily Ingest`);
  console.log(`   Started: ${new Date().toISOString()}`);
  console.log(`${"─".repeat(56)}\n`);

  // If Supabase isn't configured there's nothing to persist to. Treat this
  // as a clean no-op (NOT a failure) so scheduled runs never error out.
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    console.log(
      "ℹ️  Supabase not configured — skipping ingest (the live site still\n" +
        "   shows fresh music from the Apple feed without a database).\n"
    );
    return { found: 0, saved: 0, failed: 0, enriched: 0, skipped: true, reason: "no-supabase-config" };
  }

  const feed = await getLiveFeed();
  console.log(`Fetched ${feed.length} releases from the live feed.`);

  const releases = feed;
  let saved = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const r of releases) {
    try {
      await saveRelease({
        artist: r.artist,
        title: r.title,
        type: r.type,
        artwork_url: r.artwork_url,
        release_date: r.release_date,
        genre: r.genre ?? undefined,
        tags: r.tags,
        mood: r.mood ?? undefined,
        spotify: r.spotify,
        apple_music: r.apple_music,
        tidal: r.tidal,
        soundcloud: r.soundcloud,
        youtube_music: r.youtube_music,
        curator_note: r.curator_note ?? undefined,
      });
      saved++;
    } catch (err) {
      failed++;
      const msg = err instanceof Error ? err.message : String(err);
      if (errors.length < 5) errors.push(`${r.artist} — ${r.title}: ${msg}`);
    }
  }

  // Then a few of the ones with nothing written on them, in whatever time is
  // left. The nightly job sets ENRICH_LIMIT=0 and leaves it to `npm run notes`,
  // which has the hour this may not have: a Vercel function is stopped at five
  // minutes. A model that isn't there costs nothing but the notes.
  const limit = Number(process.env.ENRICH_LIMIT ?? "12");
  const minutes = Math.min(2, (240_000 - (Date.now() - start)) / 60_000);
  const enriched = await writeNotes({ limit: Number.isFinite(limit) ? limit : 12, minutes }).then(
    (n) => n.written,
    (err) => {
      console.warn(`   No notes: ${err instanceof Error ? err.message : err}`);
      return 0;
    }
  );

  const durationMs = Date.now() - start;
  console.log(`\n${"─".repeat(56)}`);
  console.log(`✅ Ingest complete`);
  console.log(`   Saved:    ${saved}`);
  console.log(`   Enriched: ${enriched}`);
  console.log(`   Failed:   ${failed}`);
  console.log(`   Duration: ${(durationMs / 1000).toFixed(1)}s`);
  if (errors.length) console.log(`   First errors:\n     ${errors.join("\n     ")}`);
  console.log(`${"─".repeat(56)}\n`);

  // Best-effort audit log (ignored if agent_runs table / creds absent)
  try {
    await supabaseAdmin().from("agent_runs").insert({
      releases_found: releases.length,
      releases_saved: saved,
      errors,
      duration_ms: durationMs,
      success: saved > 0,
    });
  } catch {
    /* non-fatal */
  }

  return { found: releases.length, saved, failed, enriched, skipped: false };
}

// CLI entry — only when run directly (not when imported by the API route).
// A quiet run (nothing new, or Supabase deliberately unconfigured) is a SUCCESS
// so the schedule never emails a failure for a normal day. But a run where we
// FOUND releases and every single write failed is a misconfiguration — almost
// always a bad SUPABASE URL/key or a missing schema — so surface it loudly
// instead of reporting a green tick that hides a broken pipeline.
if (process.argv[1] && /ingest\.ts$/.test(process.argv[1])) {
  runIngest()
    .then((r) => {
      if (!r.skipped && r.found > 0 && r.saved === 0) {
        console.error(
          `\n✗ Found ${r.found} releases but saved NONE (${r.failed} failed).\n` +
            `  Check that:\n` +
            `   • NEXT_PUBLIC_SUPABASE_URL is the bare project origin —\n` +
            `     https://<project>.supabase.co  (NOT .../rest/v1/)\n` +
            `   • SUPABASE_SERVICE_ROLE_KEY is the service-role (secret) key\n` +
            `   • supabase/schema.sql has been applied (the upsert needs the\n` +
            `     unique (artist, title) constraint)\n`
        );
        process.exit(1);
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error("Ingest fatal error:", err);
      process.exit(1);
    });
}
