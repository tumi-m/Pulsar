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
 * This needs only the Supabase env vars. The older discovery agent
 * (agent/index.ts) is a separate thing, and nothing runs it.
 */

import { getLiveFeed } from "../lib/feed";
import { saveRelease, supabaseAdmin } from "../lib/supabase";
import { writeNotes } from "./notes";
import { config } from "./env";
import { finish, ingestVerdict } from "./verdict";

config();

export interface IngestResult {
  found: number;
  saved: number;
  failed: number;
  enriched: number;
  skipped: boolean;
  reason?: string;
}

/** Writes at a time. One by one, a few thousand records would take the whole of the job's hour. */
const HANDS = 4;

/** What the feed finds, said and not saved: a look at it without touching the archive. */
export async function lookOnly(minutes: number): Promise<void> {
  const feed = await getLiveFeed({ minutes, dated: true });
  console.log(`${feed.length} releases. The newest, and some from further down:`);
  const from = Math.max(1, Math.floor(feed.length / 25));
  for (const r of [...feed.slice(0, 15), ...feed.slice(15).filter((_, i) => i % from === 0)]) console.log(`   ${r.release_date}  ${r.artist}, ${r.title} (${r.type}${r.genre ? `, ${r.genre}` : ""})`);
}

/** `minutes`: how long the feed may take over its long lists (lib/feed). None, where there are only seconds. */
export async function runIngest({ minutes = 0 }: { minutes?: number } = {}): Promise<IngestResult> {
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

  const feed = await getLiveFeed({ minutes, dated: true });
  console.log(`Fetched ${feed.length} releases from the live feed.`);

  const releases = feed;
  let saved = 0;
  let failed = 0;
  const errors: string[] = [];

  let at = 0;
  const save = async (r: (typeof releases)[number]) => {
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
        boomplay: r.boomplay,
        curator_note: r.curator_note ?? undefined,
      });
      saved++;
    } catch (err) {
      failed++;
      const msg = err instanceof Error ? err.message : String(err);
      if (errors.length < 5) errors.push(`${r.artist} — ${r.title}: ${msg}`);
    }
  };
  await Promise.all(
    Array.from({ length: HANDS }, async () => {
      while (at < releases.length) await save(releases[at++]);
    })
  );

  // Then a few of the ones with nothing written on them, in whatever time is
  // left. The nightly job sets ENRICH_LIMIT=0 and leaves it to `npm run notes`,
  // which has the hour this may not have: a Vercel function is stopped at five
  // minutes. A model that isn't there costs nothing but the notes.
  const limit = Number(process.env.ENRICH_LIMIT ?? "12");
  const left = Math.min(2, (240_000 - (Date.now() - start)) / 60_000);
  const enriched = await writeNotes({ limit: Number.isFinite(limit) ? limit : 12, minutes: left }).then(
    (n) => n.written,
    (err) => {
      console.warn(`   No notes: ${err instanceof Error ? err.message : err}`);
      return 0;
    }
  );

  const durationMs = Date.now() - start;
  console.log(`\n${"─".repeat(56)}`);
  console.log(`Ingest over`);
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
      success: !ingestVerdict({ found: releases.length, saved, failed, enriched, skipped: false }, process.env),
    });
  } catch {
    /* non-fatal */
  }

  return { found: releases.length, saved, failed, enriched, skipped: false };
}

// Only when run directly, and not when the API route brings it in. What makes a
// night a bad one is in verdict.ts.
//
//   npm run ingest               everything, and saves it
//   npm run ingest -- --look 3   three minutes of looking, and nothing saved
const MINUTES = 9;
const look = process.argv.indexOf("--look");
if (process.argv[1] && /ingest\.ts$/.test(process.argv[1])) {
  const fatal = (err: unknown) => (console.error("Ingest fatal error:", err), process.exit(1));
  if (look > 0) lookOnly(Number(process.argv[look + 1]) || MINUTES).then(() => process.exit(0), fatal);
  else runIngest({ minutes: MINUTES }).then((r) => finish("Ingest", ingestVerdict(r, process.env)), fatal);
}
