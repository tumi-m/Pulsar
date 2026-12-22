#!/usr/bin/env tsx
/**
 * Pulsar — the notes desk.
 *
 * Every record in the archive that has nothing written on its sleeve gets a
 * note, a mood and the words for how it sounds (lib/notes/note.ts), newest
 * first, until the time or the number runs out. The rest wait for tomorrow. A
 * record is written about once.
 *
 * Run:        npm run notes
 * Scheduled:  GitHub Actions, after the ingest (.github/workflows/daily-agent.yml)
 *
 *   NOTES_LIMIT        records in one run (300). Each is two or three requests.
 *   NOTES_MINUTES      and how long it may take (45).
 *   NOTES_CONCURRENCY  records at once (2). Ollama's Pro plan runs three
 *                      requests at a time, and one is for whoever is on the site.
 */

import { aiConfig, type AiConfig } from "../lib/ai/config";
import { soFar } from "../lib/ai/meter";
import { tracklist } from "../lib/lookup/album";
import { writeNote } from "../lib/notes/note";
import { supabaseAdmin } from "../lib/supabase";
import type { Release } from "../lib/types";
import { config } from "./env";

config();

/** The job runs on a developer's machine as often as not: no address means a local Ollama, and an address is enough without a key. */
function deskConfig(): AiConfig {
  const cfg = aiConfig();
  return { ...cfg, baseUrl: cfg.baseUrl || "http://localhost:11434" };
}

const COVER_HOSTS = /(^|\.)(mzstatic\.com|dzcdn\.net|coverartarchive\.org|archive\.org|wikimedia\.org|scdn\.co)$/i;
const LARGEST_COVER = 1_500_000;

/** The cover as the model takes it, or undefined. */
export async function coverOf(address: string | null | undefined): Promise<string | undefined> {
  try {
    const url = new URL(address ?? "");
    if (url.protocol !== "https:" || !COVER_HOSTS.test(url.hostname)) return undefined;
    // Big enough to read the lettering, and no bigger.
    const res = await fetch(url.href.replace(/\/\d+x\d+(bb)?(-\d+)?\.(jpg|png|webp)$/i, "/600x600bb.jpg"), { signal: AbortSignal.timeout(10_000) });
    if (!res.ok || !/^image\/(jpeg|png|webp)/.test(res.headers.get("content-type") ?? "")) return undefined;
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.length && bytes.length <= LARGEST_COVER ? bytes.toString("base64") : undefined;
  } catch {
    return undefined;
  }
}

type Row = Pick<Release, "id" | "artist" | "title" | "type" | "genre" | "release_date" | "artwork_url" | "tags" | "mood">;

export interface NotesResult {
  waiting: number;
  written: number;
  missed: number;
  /** Why it stopped before the end, if it did. */
  stopped?: "time" | "no-model" | "failing";
}

const IN_A_ROW = 6;

export async function writeNotes(o: { limit: number; minutes: number; concurrency?: number }): Promise<NotesResult> {
  if (o.limit <= 0 || o.minutes <= 0) return { waiting: 0, written: 0, missed: 0 };
  const until = Date.now() + o.minutes * 60_000;
  // One begun just before the end gets a little longer, and no more.
  const signal = AbortSignal.timeout(o.minutes * 60_000 + 30_000);
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("releases")
    .select("id,artist,title,type,genre,release_date,artwork_url,tags,mood")
    .is("curator_note", null)
    .order("release_date", { ascending: false })
    .limit(Math.min(1000, o.limit));
  if (error) throw new Error(`Failed to read the archive: ${error.message}`);
  const rows = (data as Row[] | null) ?? [];

  const cfg = deskConfig();
  const out: NotesResult = { waiting: rows.length, written: 0, missed: 0 };
  let next = 0;
  let row = 0;
  let last = "";
  const knew = { record: 0, artist: 0, neither: 0 };

  const desk = async () => {
    while (next < rows.length && !out.stopped) {
      if (Date.now() > until) return void (out.stopped = "time");
      const r = rows[next++];
      const [songs, cover] = await Promise.all([r.type === "single" ? null : tracklist(r.artist, r.title).catch(() => null), coverOf(r.artwork_url)]);
      const got = await writeNote({ record: r, tracks: songs?.tracks.map((t) => t.title) ?? [], cover }, { config: cfg, requireKey: false, signal });
      if (!got.ok) {
        out.missed++;
        last = got.why;
        // The odd one is a hard record. Several together is no model, or no more allowance.
        if (/unconfigured|network|HTTP 40[1-4]/.test(got.why) && ++row >= IN_A_ROW) out.stopped = out.written ? "failing" : "no-model";
        continue;
      }
      row = 0;
      const { note, mood, sonics, knows } = got.value;
      const { error: failed } = await db
        .from("releases")
        .update({ curator_note: note, ...(mood ? { mood } : {}), ...(sonics.length ? { tags: [...new Set([...(r.tags ?? []), ...sonics])] } : {}) } as never)
        .eq("id", r.id)
        // Somebody else may have got there first, and theirs stands.
        .is("curator_note", null);
      if (failed) {
        out.missed++;
        last = failed.message;
        continue;
      }
      knew[knows]++;
      out.written++;
      if (out.written <= 5 || out.written % 25 === 0) console.log(`   ${out.written}. ${r.artist}, ${r.title}: ${note}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.concurrency ?? 2, 8)) }, desk));

  const m = soFar();
  console.log(`   Wrote ${out.written} of ${rows.length} (knew ${knew.record}, knew the artist of ${knew.artist}, knew neither for ${knew.neither}), missed ${out.missed}${last ? `, last because: ${last.slice(0, 160)}` : ""}.`);
  console.log(`   Model: ${cfg.model}. ${m.requests} requests, ${m.read.toLocaleString("en-GB")} tokens read, ${m.written.toLocaleString("en-GB")} written${out.stopped ? `. Stopped early: ${out.stopped}` : ""}.`);
  return out;
}

const number = (name: string, otherwise: number) => {
  const n = Number((process.env[name] ?? "").trim() || NaN);
  return Number.isFinite(n) && n >= 0 ? n : otherwise;
};

if (process.argv[1] && /notes\.ts$/.test(process.argv[1])) {
  console.log("\n✍️  PULSAR — the notes desk");
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.log("ℹ️  Supabase isn't configured, so there is no archive to write about.");
    process.exit(0);
  }
  writeNotes({ limit: number("NOTES_LIMIT", 300), minutes: number("NOTES_MINUTES", 45), concurrency: number("NOTES_CONCURRENCY", 2) })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("The notes desk failed:", err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
