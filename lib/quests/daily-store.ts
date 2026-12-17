/**
 * Pulsar — quests: where the day's quest is kept.
 *
 * One row per UTC day in Supabase `daily_quests` (migration 0005). The daily
 * job (npm run quests:daily) writes tomorrow's and today's ahead of time, and
 * /api/quests/daily writes one it had to generate itself. Every server reads
 * the same row, so every instance serves the same AI quest.
 *
 * Optional like the rest of Supabase in Pulsar: with no project configured,
 * or with the migration not yet applied, reads answer null and writes false,
 * and callers carry on with what they have (lookupDailyQuest says which of
 * those it was). Nothing here throws, and nothing here waits long — the
 * daily route is on the request path.
 *
 * Writes never replace a row: the first quest stored for a day is the day's
 * quest. Two instances generating at once both try, one wins, and both then
 * serve the winner.
 *
 * Server-only: writes use the service-role key.
 */

import { z } from "zod";
import { supabase, supabaseAdmin } from "../supabase";
import { MAX_STEPS, MIN_STEPS, QUEST_ACCENTS, QUEST_SCHEMA_VERSION, type Quest, type QuestAccent, type QuestStepKind } from "./types";
import { QUEST_STEP_KINDS } from "./validate";

export const DAILY_QUESTS_TABLE = "daily_quests";

/** Past this a read reports "nothing stored": the route has a quest to serve without it. Callers may ask for less. */
const READ_TIMEOUT_MS = 4_000;
const WRITE_TIMEOUT_MS = 8_000;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

type DbError = { message?: string; code?: string } | null;

/** The two calls this module makes. supabase-js carries no Database generic here (see lib/sync.ts). */
interface DailyTable {
  select(columns: string): {
    eq(column: string, value: string): { maybeSingle(): PromiseLike<{ data: unknown; error: DbError }> };
  };
  upsert(
    row: { day: string; quest: Quest },
    options: { onConflict: string; ignoreDuplicates: boolean }
  ): PromiseLike<{ error: DbError }>;
}

const tableOf = (db: unknown): DailyTable => (db as { from(name: string): DailyTable }).from(DAILY_QUESTS_TABLE);

const env = (name: string) => (process.env[name] ?? "").trim();

/** Can the public (anon) client read the table? */
export function dailyStoreReadable(): boolean {
  return Boolean(env("NEXT_PUBLIC_SUPABASE_URL") && env("NEXT_PUBLIC_SUPABASE_ANON_KEY"));
}

/** Can this process write the table? Needs the service-role key. */
export function dailyStoreWritable(): boolean {
  return Boolean(env("NEXT_PUBLIC_SUPABASE_URL") && env("SUPABASE_SERVICE_ROLE_KEY"));
}

/* ── logging, once per cause ────────────────────────────────────── */

const warned = new Set<string>();

/** PostgREST's "no such table" (PGRST205) and Postgres's (42P01): the migration isn't applied. */
const missingTable = (e: DbError) => e?.code === "PGRST205" || e?.code === "42P01";

function warnOnce(op: "read" | "write", error: DbError | string): void {
  const text = typeof error === "string" ? error : missingTable(error) ? "missing-table" : (error?.message ?? "error");
  const key = `${op}:${text}`;
  if (warned.has(key)) return;
  warned.add(key);
  if (text === "missing-table") {
    console.warn(`[quests] ${DAILY_QUESTS_TABLE} table not found — apply supabase/migrations/0005_quests.sql. Serving quests without it.`);
  } else {
    console.warn(`[quests] daily quest ${op} failed: ${text.slice(0, 200)}`);
  }
}

function withTimeout<T>(p: PromiseLike<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  return Promise.race([Promise.resolve(p), late]).finally(() => clearTimeout(timer));
}

/* ── what a stored row must look like ───────────────────────────── */

const ref = z.object({ artist: z.string().min(1), title: z.string().min(1) }).passthrough();

/**
 * Enough of a Quest to render and track: the row was written by our own
 * job, but a hand edit in the dashboard or an older schema version must
 * read as "nothing stored", not crash the panel.
 */
const storedStep = z
  .object({
    id: z.string().min(1).max(16),
    kind: z.enum(QUEST_STEP_KINDS as [QuestStepKind, ...QuestStepKind[]]),
    label: z.string().min(1).max(400),
    release: ref.optional(),
    song: ref.optional(),
    filter: z.record(z.unknown()).optional(),
    count: z.number().int().min(1).optional(),
  })
  .passthrough()
  .refine((s) => {
    if (s.kind === "listen" || s.kind === "crate" || s.kind === "favorite") return Boolean(s.release);
    if (s.kind === "open_samples") return Boolean(s.song);
    if (s.kind === "listen_matching" || s.kind === "crate_matching") return Boolean(s.filter && s.count);
    return true;
  }, "step is missing what its kind needs");

const storedQuest = z
  .object({
    version: z.literal(QUEST_SCHEMA_VERSION),
    id: z.string().min(1).max(100),
    kind: z.literal("daily"),
    source: z.enum(["ai", "template"]),
    title: z.string().min(1),
    blurb: z.string(),
    badge: z.object({ name: z.string().min(1), accent: z.enum(QUEST_ACCENTS as [QuestAccent, ...QuestAccent[]]) }),
    steps: z.array(storedStep).min(MIN_STEPS).max(MAX_STEPS),
    createdAt: z.string(),
    day: z.string(),
  })
  .passthrough();

/** The stored quest for `day` if it is one, else null. */
export function parseStoredQuest(value: unknown, day: string): Quest | null {
  const r = storedQuest.safeParse(value);
  if (!r.success || r.data.day !== day) return null;
  return r.data as unknown as Quest;
}

/* ── read / write ───────────────────────────────────────────────── */

/**
 * Why a read came back the way it did. Most callers only need the quest; the
 * daily job needs to tell "nothing stored yet" (write one) from "there is no
 * table" (writing is bound to fail, so don't pay a model to write one).
 *
 *  - ok:            the table answered; `quest` is the day's, or null for none
 *                   (or for a row that isn't a usable quest)
 *  - unconfigured:  no Supabase keys for the client asked for
 *  - missing-table: migration 0005 isn't applied
 *  - failed:        timed out, or any other error
 */
export type DailyReadStatus = "ok" | "unconfigured" | "missing-table" | "failed";

export interface DailyRead {
  quest: Quest | null;
  status: DailyReadStatus;
}

export interface DailyStoreOptions {
  /**
   * Wait at most this long — never longer than the store's own limit. The
   * daily route passes what is left of its request, so a slow database can't
   * carry it past the host's cut-off.
   */
  timeoutMs?: number;
}

const within = (limit: number, asked?: number) =>
  typeof asked === "number" && Number.isFinite(asked) ? Math.max(0, Math.min(limit, asked)) : limit;

/**
 * The day's stored quest and what the read found. `admin` reads with the
 * service-role key, for the daily job, which may run without the anon key.
 */
export async function lookupDailyQuest(day: string, opts: { admin?: boolean } & DailyStoreOptions = {}): Promise<DailyRead> {
  if (!DAY.test(day)) return { quest: null, status: "failed" };
  const admin = Boolean(opts.admin);
  if (admin ? !dailyStoreWritable() : !dailyStoreReadable()) return { quest: null, status: "unconfigured" };
  try {
    const db = admin ? supabaseAdmin() : supabase;
    const res = await withTimeout(tableOf(db).select("quest").eq("day", day).maybeSingle(), within(READ_TIMEOUT_MS, opts.timeoutMs));
    if (res === "timeout") {
      warnOnce("read", "timed out");
      return { quest: null, status: "failed" };
    }
    if (res.error) {
      warnOnce("read", res.error);
      return { quest: null, status: missingTable(res.error) ? "missing-table" : "failed" };
    }
    const row = res.data as { quest?: unknown } | null;
    return { quest: row ? parseStoredQuest(row.quest, day) : null, status: "ok" };
  } catch (err) {
    warnOnce("read", err instanceof Error ? err.message : String(err));
    return { quest: null, status: "failed" };
  }
}

/**
 * The day's stored quest, or null: none stored, Supabase not configured, the
 * table missing, the row unreadable, or the database slow to answer.
 */
export async function readDailyQuest(day: string, opts: { admin?: boolean } & DailyStoreOptions = {}): Promise<Quest | null> {
  return (await lookupDailyQuest(day, opts)).quest;
}

/**
 * Store a daily quest, unless the day already has one (that one stays).
 * True when the write went through — whichever quest ended up stored; read
 * the day back to serve the winner. False when there is no service-role key,
 * the quest isn't a daily, or the write failed.
 */
export async function writeDailyQuest(quest: Quest, opts: DailyStoreOptions = {}): Promise<boolean> {
  if (!dailyStoreWritable()) return false;
  const day = quest?.day;
  if (quest?.kind !== "daily" || typeof day !== "string" || !DAY.test(day)) return false;
  try {
    const res = await withTimeout(
      tableOf(supabaseAdmin()).upsert({ day, quest }, { onConflict: "day", ignoreDuplicates: true }),
      within(WRITE_TIMEOUT_MS, opts.timeoutMs)
    );
    if (res === "timeout") {
      warnOnce("write", "timed out");
      return false;
    }
    if (res.error) {
      warnOnce("write", res.error);
      return false;
    }
    return true;
  } catch (err) {
    warnOnce("write", err instanceof Error ? err.message : String(err));
    return false;
  }
}
