"use client";

/**
 * Pulsar — quests: the cross-device mirror.
 *
 * Same design as the collection sync (lib/sync.ts): localStorage stays the
 * offline-first source of truth (lib/quests/store.ts), and for a signed-in
 * listener this mirrors it to Supabase's `quest_progress` — one row per quest,
 * owner-only RLS — so a quest started on the phone can be finished on the
 * laptop. On sign-in the remote copy is MERGED in, never written over the
 * local one; after that every change is pushed up.
 *
 * Best-effort throughout. Signed out, Supabase unconfigured, offline, or the
 * quests migration (0005) not applied yet: every call resolves quietly and the
 * quests carry on locally.
 *
 * Loaded on demand by SyncBridge — only a signed-in listener ever needs it,
 * so it stays out of the first load.
 */

import { supabase } from "../supabase";
import { syncConfigured } from "../sync";
import { isQuestComplete, startProgress } from "./progress";
import {
  MAX_BADGES,
  dailyIdDay,
  getQuestState,
  isQuest,
  replaceQuestState,
  utcDay,
  type QuestState,
} from "./store";
import {
  QUEST_SCHEMA_VERSION,
  type EarnedBadge,
  type Quest,
  type QuestProgress,
  type QuestStep,
  type StepProgress,
} from "./types";

/* ── merge (pure) ────────────────────────────────────────────────
   Two devices only ever ADD facts: a step one of them finished stays
   finished, a record one of them counted stays counted. So every field merges
   towards "more done", and nothing a device did is lost. */

const earliest = (a?: string, b?: string) => (!a ? b : !b ? a : a < b ? a : b);
const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : 0);
const counted = (step?: QuestStep) => step?.kind === "listen_matching" || step?.kind === "crate_matching";
/** A counted step's goal, read the way the reducer reads it. */
const goal = (step: QuestStep) =>
  step.kind === "listen_matching" || step.kind === "crate_matching" ? Math.max(1, Math.floor(step.count) || 1) : 1;

function mergeStep(a: StepProgress | undefined, b: StepProgress | undefined, step?: QuestStep): StepProgress {
  const seen = [...new Set([...(Array.isArray(a?.seen) ? a.seen : []), ...(Array.isArray(b?.seen) ? b.seen : [])])];
  // Distinct records counted on either device: the union is the true count
  // for a counted step (each device counted only what it saw).
  const count = Math.max(num(a?.count), num(b?.count), counted(step) ? seen.length : 0);
  const done = a?.done === true || b?.done === true || (!!step && counted(step) && count >= goal(step));
  const doneAt = done ? earliest(a?.done ? a.doneAt : undefined, b?.done ? b.doneAt : undefined) : undefined;
  return { count, done, seen, ...(doneAt ? { doneAt } : {}) };
}

/** One quest's progress from two devices, step by step. */
export function mergeQuestProgress(
  quest: Quest | undefined,
  a: QuestProgress | undefined,
  b: QuestProgress | undefined
): QuestProgress | undefined {
  if (!a || !b) return a ?? b;
  const ids = new Set([
    ...(quest?.steps.map((s) => s.id) ?? []),
    ...Object.keys(a.steps ?? {}),
    ...Object.keys(b.steps ?? {}),
  ]);
  const steps: Record<string, StepProgress> = {};
  for (const id of ids) {
    steps[id] = mergeStep(a.steps?.[id], b.steps?.[id], quest?.steps.find((s) => s.id === id));
  }
  const completedAt = earliest(a.completedAt, b.completedAt);
  return {
    questId: a.questId,
    steps,
    startedAt: earliest(a.startedAt, b.startedAt) ?? a.startedAt,
    ...(completedAt ? { completedAt } : {}),
  };
}

const newestFirst = (x: EarnedBadge, y: EarnedBadge) =>
  x.completedAt < y.completedAt ? 1 : x.completedAt > y.completedAt ? -1 : 0;

/** When the last step of finished progress was done. */
const finishedAt = (p: QuestProgress) =>
  p.completedAt ??
  Object.values(p.steps ?? {}).reduce<string | undefined>(
    (latest, s) => (s?.doneAt && (!latest || s.doneAt > latest) ? s.doneAt : latest),
    undefined
  ) ??
  p.startedAt;

/**
 * Combine this device's quests with the server's. Quests are a union by id
 * (this device's version and order first); badges are a union by quest id;
 * progress merges step-wise (see mergeQuestProgress). A quest one device
 * finished is finished everywhere, and one whose steps were finished between
 * two devices — the first two here, the last one there — is finished too.
 *
 * Pure: the store normalises the result (expiry, one daily, the cap on
 * running quests) when it is written.
 */
export function mergeQuestStates(local: QuestState, remote: QuestState): QuestState {
  const badges: EarnedBadge[] = [];
  const earned = new Set<string>();
  for (const b of [...(local.badges ?? []), ...(remote.badges ?? [])]) {
    if (!b || earned.has(b.questId)) continue;
    earned.add(b.questId);
    badges.push(b);
  }

  const active: Quest[] = [];
  const progress: Record<string, QuestProgress> = {};
  const seen = new Set<string>();
  for (const quest of [...(local.active ?? []), ...(remote.active ?? [])]) {
    if (!quest || seen.has(quest.id) || earned.has(quest.id)) continue;
    seen.add(quest.id);
    const p = mergeQuestProgress(quest, local.progress?.[quest.id], remote.progress?.[quest.id]);
    if (p && isQuestComplete(quest, p)) {
      earned.add(quest.id);
      badges.push({ questId: quest.id, title: quest.title, badge: quest.badge, completedAt: finishedAt(p) });
      continue;
    }
    active.push(quest);
    if (p) progress[quest.id] = p;
  }

  badges.sort(newestFirst);
  const dailyDay = [local.dailyDay, remote.dailyDay].filter((d): d is string => !!d).sort().pop();
  return {
    version: QUEST_SCHEMA_VERSION,
    active,
    progress,
    badges: badges.slice(0, MAX_BADGES),
    ...(dailyDay ? { dailyDay } : {}),
  };
}

/* ── Supabase ────────────────────────────────────────────────────── */

/** Same cast as lib/sync.ts: the client proxy carries no generated types. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const table = () => supabase.from("quest_progress") as any;

interface QuestRow {
  quest_id: string;
  quest: unknown;
  progress: unknown;
  completed_at: string | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A missing table (migration 0005 not applied) fails every call the same way.
 * Say so once per page, not on every change.
 */
let warned = false;
function warnOnce(what: string, err: unknown) {
  if (warned) return;
  warned = true;
  console.warn(`[sync] quests ${what}:`, err instanceof Error ? err.message : (err as { message?: string })?.message ?? err);
}

/**
 * The quests this device has held while signed in as each user: merged in at
 * sign-in, or pushed up from here. A push deletes a running row only for one
 * of these that is gone here — abandoned, expired or replaced on THIS device.
 * Any other running row (bar a dead daily, see pushQuests) was started on
 * another device, after this one last merged or before it has merged at all
 * (SyncBridge pushes on the first change, and on a new day the daily quest
 * usually lands before the sign-in pull does), and deleting it would throw
 * that quest away for good.
 */
const held = new Map<string, Set<string>>();
function heldBy(userId: string): Set<string> {
  let ids = held.get(userId);
  if (!ids) held.set(userId, (ids = new Set()));
  return ids;
}

/**
 * One sync at a time, in the order asked. A push reads the store, awaits the
 * server, then writes from what it read: two running at once let the older
 * one land last — a running row written over a badge, an abandoned quest's
 * row put back. The sign-in merge queues here too, so no push is half done
 * while it reads the server (a row about to be deleted would be merged back).
 *
 * A sync that never settles (a request the network dropped on the floor)
 * stops holding up the rest after STUCK_MS.
 */
const STUCK_MS = 30_000;
let queue: Promise<void> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const prev = queue;
  const run = prev.then(task);
  queue = prev.then(
    () =>
      new Promise<void>((next) => {
        const timer = setTimeout(next, STUCK_MS);
        const done = () => {
          clearTimeout(timer);
          next();
        };
        run.then(done, done);
      })
  );
  return run;
}
/** A push already waiting its turn, per user: it reads the store when it runs, so it covers later changes too. */
const waiting = new Map<string, Promise<void>>();

/** Rows → the store's shape. Anything malformed is skipped. */
export function rowsToQuestState(rows: QuestRow[]): QuestState {
  const active: Quest[] = [];
  const progress: Record<string, QuestProgress> = {};
  const badges: EarnedBadge[] = [];
  for (const row of rows) {
    if (!row || typeof row.quest_id !== "string") continue;
    const q = row.quest;
    if (row.completed_at) {
      if (isObj(q) && typeof q.title === "string" && isObj(q.badge)) {
        badges.push({
          questId: row.quest_id,
          title: q.title,
          badge: q.badge as EarnedBadge["badge"],
          completedAt: row.completed_at,
        });
      }
      continue;
    }
    if (!isQuest(q) || q.id !== row.quest_id) continue;
    active.push(q);
    const p = row.progress;
    if (isObj(p) && p.questId === q.id && isObj(p.steps)) progress[q.id] = p as unknown as QuestProgress;
  }
  return { version: QUEST_SCHEMA_VERSION, active, progress, badges: badges.sort(newestFirst) };
}

/**
 * The server's quests for `userId`, or null when there are none (or no
 * table, or no network) — the caller then keeps the local copy untouched.
 */
export async function pullQuests(userId: string): Promise<QuestState | null> {
  if (!syncConfigured()) return null;
  try {
    const { data, error } = await table()
      .select("quest_id, quest, progress, completed_at")
      .eq("user_id", userId);
    if (error) {
      warnOnce("pull", error);
      return null;
    }
    if (!Array.isArray(data) || !data.length) return null;
    return rowsToQuestState(data as QuestRow[]);
  } catch (err) {
    warnOnce("pull", err);
    return null;
  }
}

/**
 * Mirror this device's quests up for `userId`. Upserts on (user_id,
 * quest_id), the table's unique key, and never moves the server backwards:
 *  • a running quest's progress is merged with the server's before it is
 *    written, so a device that is behind doesn't undo what another did;
 *  • a quest the server already has as finished is left finished;
 *  • finished rows are never deleted — a badge is earned for good, even when
 *    this device has never heard of it;
 *  • a running row is deleted only when this device held that quest and no
 *    longer does (see `held`) — the way lib/sync.ts reconciles crates removed
 *    on one device, minus the rows this device never saw;
 *  • …or when it is a daily older than this device's current day. Dailies
 *    retire at the end of their UTC day and a newer one replaces an older one,
 *    so every device drops such a row on its next load. It is deleted whoever
 *    held it: on a fresh page the day's daily usually lands before the
 *    sign-in pull, so yesterday's is gone here before this page ever held it,
 *    and nothing else would ever delete it.
 *
 * Pushes queue behind each other (see `serial`), and a push asked for while
 * another is still waiting to start is that same push.
 */
export function pushQuests(userId: string): Promise<void> {
  const queued = waiting.get(userId);
  if (queued) return queued;
  const run = serial(() => {
    waiting.delete(userId);
    return pushNow(userId);
  });
  waiting.set(userId, run);
  return run;
}

async function pushNow(userId: string): Promise<void> {
  if (!syncConfigured()) return;
  try {
    const s = getQuestState();
    const mine = heldBy(userId);
    const { data: remoteRows, error: readError } = await table()
      .select("quest_id, progress, completed_at")
      .eq("user_id", userId);
    if (readError) {
      warnOnce("read", readError);
      return;
    }
    const remote = new Map<string, Omit<QuestRow, "quest">>();
    for (const r of (remoteRows ?? []) as QuestRow[]) if (r?.quest_id) remote.set(r.quest_id, r);

    const now = new Date();
    const updatedAt = now.toISOString();
    // This device's current day: today, or a later daily it was already given.
    const currentDay = [utcDay(now), s.dailyDay ?? ""].sort().pop()!;
    const retired = (id: string) => {
      const day = dailyIdDay(id);
      return day !== null && day < currentDay;
    };
    // A daily still on this board past its day (a tab open across midnight,
    // before any event retired it) isn't written back up as running.
    const live = s.active.filter((q) => !retired(q.id));

    const rows: Record<string, unknown>[] = [];
    for (const quest of live) {
      const there = remote.get(quest.id);
      if (there?.completed_at) continue; // finished elsewhere; the next sign-in brings the badge down
      const mine = s.progress[quest.id] ?? startProgress(quest, now);
      const theirs = isObj(there?.progress) && there.progress.questId === quest.id
        ? (there.progress as unknown as QuestProgress)
        : undefined;
      rows.push({
        user_id: userId,
        quest_id: quest.id,
        quest,
        progress: mergeQuestProgress(quest, mine, theirs) ?? mine,
        completed_at: null,
        updated_at: updatedAt,
      });
    }
    for (const b of s.badges) {
      if (remote.get(b.questId)?.completed_at) continue; // already there
      rows.push({
        user_id: userId,
        quest_id: b.questId,
        // The full quest isn't kept once it's earned — the shelf only needs
        // what the badge shows, and that is all a pull reads back.
        quest: { id: b.questId, title: b.title, badge: b.badge },
        progress: { questId: b.questId, steps: {}, startedAt: b.completedAt, completedAt: b.completedAt },
        completed_at: b.completedAt,
        updated_at: updatedAt,
      });
    }

    const keep = new Set([...live.map((q) => q.id), ...s.badges.map((b) => b.questId)]);
    const stale = [...remote.values()]
      .filter((r) => !r.completed_at && !keep.has(r.quest_id) && (mine.has(r.quest_id) || retired(r.quest_id)))
      .map((r) => r.quest_id);
    if (stale.length) {
      const { error } = await table().delete().eq("user_id", userId).in("quest_id", stale);
      if (error) warnOnce("delete", error);
      else for (const id of stale) mine.delete(id);
    }

    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      const { error } = await table().upsert(chunk, { onConflict: "user_id,quest_id" });
      if (error) {
        warnOnce("upsert", error);
        return;
      }
      for (const row of chunk) mine.add(row.quest_id as string);
    }
  } catch (err) {
    warnOnce("push", err);
  }
}

/**
 * Sign-in: merge the server's quests into this device's, then push the union
 * back up. Merge, never overwrite — the same rule SyncBridge applies to the
 * collection. Queued with the pushes, as one step: see `serial`.
 */
export function syncQuestsOnSignIn(userId: string): Promise<void> {
  return serial(async () => {
    const remote = await pullQuests(userId);
    if (remote) {
      replaceQuestState(mergeQuestStates(getQuestState(), remote));
      // Held from now on: only what the merge actually kept running here. A
      // quest it couldn't fit (this board full) stays on the server for the
      // next device rather than being deleted by this one's push.
      const mine = heldBy(userId);
      for (const q of getQuestState().active) mine.add(q.id);
    }
    // Not pushQuests: that would queue behind this very step and wait forever.
    await pushNow(userId);
  });
}

/** Tests only: forget what this page has synced, as a fresh load would. */
export function _resetQuestSync(): void {
  held.clear();
  warned = false;
  queue = Promise.resolve();
  waiting.clear();
}
