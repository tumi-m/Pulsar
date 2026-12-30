#!/usr/bin/env tsx
/**
 * Pulsar — the notes desk.
 *
 * Every record in the archive that has nothing written on its sleeve gets a
 * note, a mood and the words for how it sounds (lib/notes/note.ts), newest
 * first, until the time or the number runs out. The rest wait for tomorrow. A
 * record is written about once. A quiet night's turns go to notes from before
 * there were rules: the ones that call a record a journey, or count its songs.
 *
 * Run:        npm run notes
 * Scheduled:  GitHub Actions, after the ingest (.github/workflows/daily-agent.yml)
 *
 *   NOTES_LIMIT        records in one run (300). Each is two or three requests.
 *   NOTES_MINUTES      and how long it may take (45).
 *   NOTES_CONCURRENCY  records at once (2). Ollama's Pro plan runs three
 *                      requests at a time, and one is for whoever is on the site.
 */

import { plentyLeft } from "../lib/ai/allowance";
import { aiConfig, type AiConfig } from "../lib/ai/config";
import { soFar } from "../lib/ai/meter";
import { tracklist } from "../lib/lookup/album";
import { aboutIt, coverOf, placeOf } from "../lib/notes/facts";
import { isWorn, writeNote } from "../lib/notes/note";
import { supabaseAdmin } from "../lib/supabase";
import type { Release } from "../lib/types";
import { config } from "./env";
import { finish, notesVerdict } from "./verdict";

config();

/** The job runs on a developer's machine as often as not: no address means a local Ollama, and an address is enough without a key. */
function deskConfig(): AiConfig {
  const cfg = aiConfig();
  return { ...cfg, baseUrl: cfg.baseUrl || "http://localhost:11434" };
}

type Row = Pick<Release, "id" | "artist" | "title" | "type" | "genre" | "release_date" | "artwork_url" | "tags" | "mood"> & { curator_note?: string | null };

export interface NotesResult {
  waiting: number;
  written: number;
  missed: number;
  /** Why it stopped before the end, if it did. */
  stopped?: "time" | "no-model" | "no-answers" | "failing" | "plan";
}

const IN_A_ROW = 6;
/** Per cent of the plan's session and week that is for the site, not for this. */
const PLENTY = [25, 25] as const;
const COLUMNS = "id,artist,title,type,genre,release_date,artwork_url,tags,mood,curator_note";
/** One request's worth of old notes to look through. */
const LOOKED_AT = 1_000;
const shuffled = <T>(xs: T[]): T[] => xs.map((x) => ({ x, at: Math.random() })).sort((a, b) => a.at - b.at).map(({ x }) => x);

export async function writeNotes(o: { limit: number; minutes: number; concurrency?: number }): Promise<NotesResult> {
  if (o.limit <= 0 || o.minutes <= 0) return { waiting: 0, written: 0, missed: 0 };
  const until = Date.now() + o.minutes * 60_000;
  // One begun just before the end gets a little longer, and no more.
  const signal = AbortSignal.timeout(o.minutes * 60_000 + 30_000);
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("releases")
    .select(COLUMNS)
    .is("curator_note", null)
    .order("release_date", { ascending: false })
    .limit(Math.min(1000, o.limit));
  if (error) throw new Error(`Failed to read the archive: ${error.message}`);
  const rows = (data as Row[] | null) ?? [];
  const fresh = rows.length;
  if (fresh < o.limit) {
    const old = await db.from("releases").select(COLUMNS).like("curator_note", "_%").order("release_date", { ascending: false }).limit(LOOKED_AT);
    // Not the same few every night: one that can't be bettered keeps what it has.
    if (!old.error) rows.push(...shuffled(((old.data as Row[] | null) ?? []).filter((r) => isWorn(r.curator_note ?? ""))).slice(0, o.limit - fresh));
  }

  const cfg = deskConfig();
  const out: NotesResult = { waiting: rows.length, written: 0, missed: 0 };
  let next = 0;
  let row = 0;
  let silent = 0;
  let last = "";
  let blank = 0;
  let again = 0;
  let kept = 0;
  const knew = { record: 0, artist: 0, neither: 0 };

  const desk = async () => {
    while (next < rows.length && !out.stopped) {
      if (Date.now() > until) return void (out.stopped = "time");
      if (!(await plentyLeft(...PLENTY))) return void (out.stopped = "plan");
      const r = rows[next++];
      // The other desk took the last one while this one was asking.
      if (!r) return;
      // A note is for good, so one that somebody didn't answer for waits for another night.
      const asked = await Promise.all([r.type === "single" ? null : tracklist(r.artist, r.title), coverOf(r.artwork_url), placeOf(r), aboutIt(r)]).catch((err: unknown) => (err instanceof Error ? err.message : String(err)));
      if (typeof asked === "string") {
        out.missed++;
        last = asked;
        if (++silent >= IN_A_ROW) out.stopped = out.written ? "failing" : "no-answers";
        continue;
      }
      silent = 0;
      const [songs, cover, place, about] = asked;
      const got = await writeNote({ record: r, tracks: songs?.tracks.map((t) => t.title) ?? [], ...place, ...about, cover }, { config: cfg, requireKey: false, signal });
      if (!got.ok) {
        out.missed++;
        last = got.why;
        // The odd one is a hard record. Several together is no model, or no more allowance.
        if (/unconfigured|network|HTTP 40[1-4]/.test(got.why) && ++row >= IN_A_ROW) out.stopped = out.written ? "failing" : "no-model";
        continue;
      }
      row = 0;
      const { note, mood, sonics, knows } = got.value;
      // Nothing to say is no reason to take away what is there.
      if (r.curator_note && !note) {
        kept++;
        continue;
      }
      const saving = db
        .from("releases")
        // Nothing worth saying is an answer too: empty isn't asked about again.
        .update({ curator_note: note, ...(mood ? { mood } : {}), ...(sonics.length ? { tags: [...new Set([...(r.tags ?? []), ...sonics])] } : {}) } as never)
        .eq("id", r.id);
      // Somebody else may have got there first, and theirs stands.
      const { data: saved, error: failed } = await (r.curator_note ? saving.eq("curator_note", r.curator_note) : saving.is("curator_note", null)).select("id");
      if (failed || !(saved as unknown[] | null)?.length) {
        out.missed++;
        last = failed?.message ?? "somebody else had written it";
        continue;
      }
      knew[knows]++;
      out.written++;
      if (r.curator_note) again++;
      if (!note) blank++;
      if (out.written <= 5 || out.written % 25 === 0) console.log(`   ${out.written}. ${r.artist}, ${r.title} (${knows}): ${note || "nothing worth saying"}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.concurrency ?? 2, 8)) }, desk));

  const m = soFar();
  console.log(`   Wrote ${out.written} of ${rows.length} (knew ${knew.record}, knew the artist of ${knew.artist}, knew neither for ${knew.neither}), left ${blank} blank, ${again} of them in place of a worn one, ${kept} old ones not bettered, missed ${out.missed}${last ? `, last because: ${last.slice(0, 160)}` : ""}.`);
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
    finish("Sleeve notes", notesVerdict(null, process.env));
  }
  writeNotes({ limit: number("NOTES_LIMIT", 300), minutes: number("NOTES_MINUTES", 45), concurrency: number("NOTES_CONCURRENCY", 2) })
    .then((r) => finish("Sleeve notes", notesVerdict(r, process.env)))
    .catch((err) => {
      console.error("The notes desk failed:", err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
