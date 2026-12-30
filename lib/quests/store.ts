"use client";

/**
 * Pulsar — quests: the listener's side of the engine.
 *
 * Which quests are running, how far along each one is, and the badges already
 * earned, kept in localStorage ("pulsar_quests_v1") so a quest survives a
 * reload and works with no account and no Supabase. lib/quests/sync.ts mirrors
 * it to the server for signed-in listeners; this module never needs that.
 *
 * Progress only ever moves on facts: the app emits what the listener did on
 * the bus (lib/events — a counted listen, a crate add, a favourite, a sample
 * breakdown shown, an export), startQuestTracking() turns each into a
 * QuestEvent, and the pure reducer in ./progress decides what that ticked.
 *
 * Storage is treated as hostile, the way lib/sfx and lib/collection treat it:
 * missing, corrupt, from another schema version, or blocked outright (some
 * private modes throw on every access). Anything unreadable starts empty, and
 * a store that can't write keeps working in memory for the rest of the visit.
 *
 * Tiny and client-only on purpose: QuestEngine mounts this in the root layout,
 * so it is in every page's first load. It must not import the catalogue, the
 * sample graph, zod or anything under lib/ai.
 */

import { useSyncExternalStore } from "react";
import { emit, on } from "../events";
import { playSfx } from "../sfx";
import { applyQuestEvent, startProgress } from "./progress";
import {
  QUEST_SCHEMA_VERSION,
  type EarnedBadge,
  type Quest,
  type QuestEvent,
  type QuestProgress,
  type QuestStep,
} from "./types";

export const QUESTS_KEY = "pulsar_quests_v1";
/** More running at once stops being a quest and becomes a to-do list. */
export const MAX_ACTIVE_QUESTS = 5;
export const MAX_BADGES = 100;
/**
 * Nothing waits on the daily fetch, so it may take as long as the route may:
 * on a cold day the route writes the quest on the request path, within its
 * 60s maxDuration. Past that, the request is dead anyway.
 */
const DAILY_TIMEOUT_MS = 65_000;
/**
 * After an ask that didn't bring today's daily (an error, no network, or a
 * CDN copy from before UTC midnight), wait this long before the next: the
 * route's s-maxage, so a stale copy has had the chance to be replaced.
 */
const DAILY_RETRY_MS = 600_000;

export interface QuestState {
  version: number;
  active: Quest[];
  progress: Record<string, QuestProgress>;
  /** Newest first. */
  badges: EarnedBadge[];
  /** The UTC day of the newest daily quest this listener has been given. */
  dailyDay?: string;
  /** Given up here, and still to be taken off the server (lib/quests/sync). */
  dropped?: string[];
  /** Running here, and on the server when this device last heard. */
  synced?: string[];
}

/** What components read. `ready` is false on the server and during hydration. */
export interface QuestsView {
  active: Quest[];
  progress: Record<string, QuestProgress>;
  badges: EarnedBadge[];
  ready: boolean;
}

const emptyState = (): QuestState => ({ version: QUEST_SCHEMA_VERSION, active: [], progress: {}, badges: [] });

/** "2026-12-16" — the day a daily quest belongs to, in UTC like the server's. */
export const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/* ── shape checks ────────────────────────────────────────────────
   Stored quests come back from localStorage, another tab, the daily route and
   Supabase. The reducer trusts a step's shape (a crate step without a release
   would throw inside sameSong), so anything malformed is dropped at the door
   rather than crashing the first event that reaches it. */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isSong = (v: unknown) => isObj(v) && typeof v.artist === "string" && typeof v.title === "string";

/**
 * Every field of a counted step's filter, as the type the matcher reads it:
 * it folds genre, artist and label as strings, so a number in one of them
 * throws on the first listen or crate add that reaches the step. Null is
 * "not set", as the matcher treats it.
 */
function isFilter(v: unknown): boolean {
  if (!isObj(v)) return false;
  const text = (x: unknown) => x == null || typeof x === "string";
  return (
    text(v.genre) &&
    text(v.mood) &&
    text(v.artist) &&
    text(v.label) &&
    (v.decade == null || (typeof v.decade === "number" && Number.isFinite(v.decade)))
  );
}

function isStep(v: unknown): v is QuestStep {
  if (!isObj(v) || typeof v.id !== "string" || typeof v.label !== "string") return false;
  switch (v.kind) {
    case "listen":
    case "crate":
    case "favorite":
      return isSong(v.release);
    case "listen_matching":
    case "crate_matching":
      return isFilter(v.filter) && typeof v.count === "number" && Number.isFinite(v.count);
    case "open_samples":
      return isSong(v.song);
    case "export":
      return true;
    default:
      return false;
  }
}

export function isQuest(v: unknown): v is Quest {
  return (
    isObj(v) &&
    v.version === QUEST_SCHEMA_VERSION &&
    typeof v.id === "string" &&
    v.id.length > 0 &&
    (v.kind === "daily" || v.kind === "personal") &&
    typeof v.title === "string" &&
    isObj(v.badge) &&
    Array.isArray(v.steps) &&
    v.steps.length > 0 &&
    v.steps.every(isStep)
  );
}

function isBadge(v: unknown): v is EarnedBadge {
  return (
    isObj(v) &&
    typeof v.questId === "string" &&
    typeof v.title === "string" &&
    isObj(v.badge) &&
    typeof v.completedAt === "string"
  );
}

const expired = (q: Quest, now: Date) => {
  if (!q.expiresAt) return false;
  const t = Date.parse(q.expiresAt);
  return Number.isFinite(t) && t < now.getTime();
};

/** A daily's day: its own field, else the day it was written. */
const dayOf = (q: Quest) => q.day ?? q.createdAt?.slice(0, 10) ?? "";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (d: unknown): d is string => typeof d === "string" && DAY.test(d);

/**
 * The day in a daily quest's id, or null for any other id. Both shapes in
 * use: "daily-2026-12-16" (Quest.id's contract) and the content-hashed
 * "daily-2026-12-16-<hash>" the quest master stamps (lib/quests/agent
 * dailyQuestId). A badge or a synced row keeps only the id, and that is
 * enough to know which day's daily it was.
 */
export function dailyIdDay(id: string): string | null {
  const m = /^daily-(\d{4}-\d{2}-\d{2})(?:$|-)/.exec(id);
  return m ? m[1] : null;
}

/**
 * Bring any state — parsed from storage, merged by sync — back inside the
 * rules: valid quests only, none expired, at most one daily (the newest), at
 * most MAX_ACTIVE_QUESTS, nothing already earned still running, and progress
 * for exactly the running quests. Progress that doesn't belong to its quest
 * is restarted: the reducer ignores progress whose questId doesn't match, so
 * keeping it would freeze that quest forever.
 */
export function normaliseQuestState(input: Partial<QuestState> | null | undefined, now: Date): QuestState {
  const badges: EarnedBadge[] = [];
  const earned = new Set<string>();
  for (const b of Array.isArray(input?.badges) ? input.badges : []) {
    if (!isBadge(b) || earned.has(b.questId)) continue;
    earned.add(b.questId);
    badges.push(b);
  }
  badges.sort((a, b) => (a.completedAt < b.completedAt ? 1 : a.completedAt > b.completedAt ? -1 : 0));

  const running = (Array.isArray(input?.active) ? input.active : []).filter(
    (q): q is Quest => isQuest(q) && !expired(q, now) && !earned.has(q.id)
  );
  const newestDaily = running
    .filter((q) => q.kind === "daily")
    .reduce<Quest | null>((best, q) => (!best || dayOf(q) > dayOf(best) ? q : best), null);
  const seen = new Set<string>();
  const active: Quest[] = [];
  for (const q of running) {
    if (seen.has(q.id) || (q.kind === "daily" && q !== newestDaily)) continue;
    seen.add(q.id);
    active.push(q);
  }
  active.splice(MAX_ACTIVE_QUESTS);

  const stored = isObj(input?.progress) ? (input.progress as Record<string, unknown>) : {};
  const progress: Record<string, QuestProgress> = {};
  for (const q of active) {
    const p = stored[q.id];
    progress[q.id] =
      isObj(p) && p.questId === q.id && isObj(p.steps) && typeof p.startedAt === "string"
        ? (p as unknown as QuestProgress)
        : startProgress(q, now);
  }

  // The newest daily this listener has been given, however it got here: the
  // stored mark, the daily on the board, or one already earned. A daily that
  // arrived by sync never went through addQuest, and without this an
  // abandoned one would be fetched straight back on the next load.
  const dailyDay = [
    input?.dailyDay,
    ...active.filter((q) => q.kind === "daily").map(dayOf),
    ...badges.map((b) => dailyIdDay(b.questId)),
  ]
    .filter(isDay)
    .sort()
    .pop();
  const listed = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string"))].slice(-50) : []);
  const dropped = listed(input?.dropped).filter((id) => !active.some((q) => q.id === id));
  const synced = listed(input?.synced);
  return {
    version: QUEST_SCHEMA_VERSION,
    active,
    progress,
    badges: badges.slice(0, MAX_BADGES),
    ...(dailyDay ? { dailyDay } : {}),
    ...(dropped.length ? { dropped } : {}),
    ...(synced.length ? { synced } : {}),
  };
}

function parse(raw: string | null, now: Date): QuestState {
  if (!raw) return emptyState();
  try {
    const v: unknown = JSON.parse(raw);
    // Another schema version is a different shape: start over rather than
    // feed the reducer something it was never written for.
    if (!isObj(v) || v.version !== QUEST_SCHEMA_VERSION) return emptyState();
    return normaliseQuestState(v as Partial<QuestState>, now);
  } catch {
    return emptyState();
  }
}

/* ── the store ───────────────────────────────────────────────────
   localStorage is the source of truth while it works: every action re-reads
   it first, so two tabs acting a moment apart don't overwrite each other. The
   module copy is the fallback when storage is blocked, and the cache that
   keeps React's snapshot stable between changes. */

const viewOf = (s: QuestState): QuestsView => ({
  active: s.active,
  progress: s.progress,
  badges: s.badges,
  ready: true,
});

const SERVER_VIEW: QuestsView = Object.freeze({ active: [], progress: {}, badges: [], ready: false });

let state: QuestState = emptyState();
let view: QuestsView = viewOf(state);
/** The stored string `state` was parsed from; undefined until first read. */
let lastRaw: string | null | undefined;
let storageUsable = true;
const listeners = new Set<() => void>();

/** The current state, re-read from storage when it changed underneath us. */
function current(): QuestState {
  if (typeof window === "undefined") return state;
  if (storageUsable) {
    try {
      const raw = localStorage.getItem(QUESTS_KEY);
      if (raw !== lastRaw) {
        lastRaw = raw;
        state = parse(raw, new Date());
        view = viewOf(state);
      }
    } catch {
      storageUsable = false;
    }
  }
  return state;
}

function commit(next: QuestState, quietly = false): void {
  // Module state on the server is shared by every request: never write it.
  if (typeof window === "undefined") return;
  state = next;
  if (!quietly) view = viewOf(next);
  if (storageUsable) {
    try {
      const raw = JSON.stringify(next);
      localStorage.setItem(QUESTS_KEY, raw);
      lastRaw = raw;
    } catch {
      // Blocked or full. Re-reading storage now would bring back the state
      // before this change, so stay in memory for the rest of the visit.
      storageUsable = false;
    }
  }
  if (!quietly) for (const fn of [...listeners]) fn();
}

/** What the server is known to have, and to be rid of. Nothing on the page changes, so nobody is told. */
export function markQuests(mark: Pick<QuestState, "dropped" | "synced">): void {
  const s = current();
  const next = normaliseQuestState({ ...s, ...mark }, new Date());
  if (JSON.stringify([next.dropped, next.synced]) !== JSON.stringify([s.dropped, s.synced])) commit({ ...s, dropped: next.dropped, synced: next.synced }, true);
}

/** Every committed change, in this tab or (via `storage`) another. */
export function subscribeQuests(fn: () => void): () => void {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => {
    if (e.key === QUESTS_KEY || e.key === null) fn();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

function getSnapshot(): QuestsView {
  current();
  return view;
}
const getServerSnapshot = () => SERVER_VIEW;

/** React binding. Re-renders only when the quest state actually changes. */
export function useQuests(): QuestsView {
  // The server has no storage: it renders "nothing yet" (ready: false), so
  // hydration matches and the stored quests arrive on the first client pass.
  return useSyncExternalStore(subscribeQuests, getSnapshot, getServerSnapshot);
}

/** A copy-free read for non-React callers (sync, tests). */
export function getQuestState(): QuestState {
  return current();
}

/**
 * Replace the whole state — the sign-in merge in lib/quests/sync.ts. The
 * result is normalised like anything read from storage, and nothing is
 * written (or announced) when it is what's already there.
 */
export function replaceQuestState(next: QuestState, now: Date = new Date()): void {
  const clean = normaliseQuestState(next, now);
  if (JSON.stringify(clean) === JSON.stringify(current())) return;
  commit(clean);
}

/* ── actions ─────────────────────────────────────────────────── */

/**
 * Take on a quest. Returns false when it isn't added: malformed, expired,
 * already running or already earned, an older daily than the one running, or
 * no free slot (a full board is the listener's to clear, never ours — quietly
 * dropping a quest would throw its progress away).
 */
export function addQuest(quest: Quest, now: Date = new Date()): boolean {
  if (!isQuest(quest) || expired(quest, now)) return false;
  const s = current();
  if (s.active.some((q) => q.id === quest.id) || s.badges.some((b) => b.questId === quest.id)) {
    // Today's daily is already here (merged in from another device, say):
    // note its day, so ensureDailyQuest stops asking and an abandoned one
    // stays abandoned.
    const day = dayOf(quest);
    if (quest.kind === "daily" && isDay(day) && (!s.dailyDay || day > s.dailyDay)) commit({ ...s, dailyDay: day });
    return false;
  }

  let active = s.active.filter((q) => !expired(q, now));
  if (quest.kind === "daily") {
    const old = active.find((q) => q.kind === "daily");
    // One daily at a time: a newer day's quest replaces yesterday's; an older
    // one (a cached response, another tab behind) never replaces today's.
    if (old && dayOf(old) >= dayOf(quest)) return false;
    active = active.filter((q) => q.kind !== "daily");
  }
  if (active.length >= MAX_ACTIVE_QUESTS) return false;

  const progress: Record<string, QuestProgress> = {};
  for (const q of active) if (s.progress[q.id]) progress[q.id] = s.progress[q.id];
  progress[quest.id] = startProgress(quest, now);

  const next: QuestState = { ...s, active: [...active, quest], progress };
  if (quest.kind === "daily") {
    const day = dayOf(quest);
    if (isDay(day) && (!s.dailyDay || day > s.dailyDay)) next.dailyDay = day;
  }
  commit(next);
  return true;
}

/** Drop a running quest and its progress. Earned badges are never touched. */
export function abandonQuest(id: string): void {
  const s = current();
  if (!s.active.some((q) => q.id === id)) return;
  const progress = { ...s.progress };
  delete progress[id];
  commit({ ...s, active: s.active.filter((q) => q.id !== id), progress, dropped: [...(s.dropped ?? []), id].slice(-50) });
}

/**
 * Fold something the listener did into every running quest. A quest whose
 * last step this finishes leaves the board for the badge shelf, and the bus
 * hears about it ("pulsar-quest-complete") so the UI can celebrate. Returns
 * the ids of the quests it completed.
 */
export function recordQuestEvent(event: QuestEvent, now: Date = new Date()): string[] {
  const s = current();
  if (!s.active.length || !event) return [];

  let moved = false;
  const active: Quest[] = [];
  const progress: Record<string, QuestProgress> = {};
  const finished: { quest: Quest; at: string }[] = [];

  for (const quest of s.active) {
    // A quest past its date is retired, not advanced.
    if (expired(quest, now)) {
      moved = true;
      continue;
    }
    const before = s.progress[quest.id] ?? startProgress(quest, now);
    let result: ReturnType<typeof applyQuestEvent>;
    try {
      result = applyQuestEvent(quest, before, event, now);
    } catch {
      // Damage the shape checks didn't catch. This quest sits the event out;
      // the throw must not stop it reaching every other quest (they would
      // all freeze, for every event, until this one was abandoned).
      active.push(quest);
      progress[quest.id] = before;
      continue;
    }
    if (result.changed) moved = true;
    if (result.questCompleted) {
      finished.push({ quest, at: result.progress.completedAt ?? now.toISOString() });
      continue;
    }
    active.push(quest);
    progress[quest.id] = result.progress;
  }
  if (!moved) return [];

  const earned: EarnedBadge[] = finished.map(({ quest, at }) => ({
    questId: quest.id,
    title: quest.title,
    badge: quest.badge,
    completedAt: at,
  }));
  commit({
    ...s,
    active,
    progress,
    badges: [...earned, ...s.badges.filter((b) => !earned.some((e) => e.questId === b.questId))].slice(
      0,
      MAX_BADGES
    ),
  });

  // Announced after the commit, so a listener reading the store sees the badge.
  for (const { quest } of finished) emit("pulsar-quest-complete", { questId: quest.id, title: quest.title });
  if (finished.length) playSfx("success");
  return finished.map(({ quest }) => quest.id);
}

/** The name docs/quests.md uses. */
export { recordQuestEvent as questEvent };

/* ── wiring ──────────────────────────────────────────────────── */

let stopListening: (() => void) | null = null;
let trackers = 0;

const releaseOk = (r: unknown): r is Extract<QuestEvent, { release: unknown }>["release"] => isSong(r);

/**
 * Turn the app's facts into quest events. Idempotent: any number of callers
 * share one set of bus listeners, which go away when the last caller
 * unsubscribes (so React's double-mounted effects in development don't count
 * everything twice).
 */
export function startQuestTracking(): () => void {
  if (typeof window === "undefined") return () => {};
  if (!stopListening) {
    const offs = [
      on("pulsar-listen-counted", (release) => {
        if (releaseOk(release)) recordQuestEvent({ type: "listen", release });
      }),
      on("pulsar-crate-added", (release) => {
        if (releaseOk(release)) recordQuestEvent({ type: "crate", release });
      }),
      on("pulsar-favorited", (release) => {
        if (releaseOk(release)) recordQuestEvent({ type: "favorite", release });
      }),
      on("pulsar-samples-viewed", (song) => {
        if (isSong(song)) recordQuestEvent({ type: "samples", song: { artist: song.artist, title: song.title } });
      }),
      on("pulsar-export-done", (detail) => {
        recordQuestEvent({ type: "export", provider: String(detail?.provider ?? "") });
      }),
    ];
    stopListening = () => offs.forEach((off) => off());
  }
  trackers++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    trackers--;
    if (trackers === 0 && stopListening) {
      stopListening();
      stopListening = null;
    }
  };
}

/** The UTC day this tab has had its daily answer for. */
let dailySettledFor: string | null = null;
/**
 * No ask before this (epoch ms). Stamped as a request goes out, so it is also
 * what stops a second caller asking while the first waits: the request gives
 * up (DAILY_TIMEOUT_MS) long before the backoff ends.
 */
let dailyRetryAt = 0;

/**
 * Pick up today's daily quest, quietly. Callable as often as you like (the
 * engine calls it on a timer and whenever the tab comes back into view, so a
 * tab left open past UTC midnight gets the new day's quest): it asks only
 * when the day hasn't been settled yet, never twice at once, and never again
 * within DAILY_RETRY_MS of an ask that didn't settle it.
 *
 * The day is settled by an answer that is today's daily (or a later one),
 * whether or not it fits on the board, or by finding today's daily already
 * taken on — running, finished or abandoned (an abandoned daily stays
 * abandoned). Every failure is ignored and only delays the next ask: no route,
 * no network, a slow model, a bad body, or yesterday's quest from the CDN.
 * Resolves true when a quest was added.
 */
export async function ensureDailyQuest(now: Date = new Date()): Promise<boolean> {
  if (typeof window === "undefined" || typeof fetch !== "function") return false;
  const today = utcDay(now);
  if (dailySettledFor === today || now.getTime() < dailyRetryAt) return false;
  const s = current();
  if (s.dailyDay && s.dailyDay >= today) {
    dailySettledFor = today;
    return false;
  }

  // Until an answer proves usable, the next ask waits out the backoff.
  dailyRetryAt = now.getTime() + DAILY_RETRY_MS;
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = setTimeout(() => ctl?.abort(), DAILY_TIMEOUT_MS);
  try {
    const res = await fetch("/api/quests/daily", {
      headers: { accept: "application/json" },
      ...(ctl ? { signal: ctl.signal } : {}),
    });
    if (!res.ok) return false;
    const body: unknown = await res.json();
    const quest = isObj(body) ? body.quest : null;
    if (!isQuest(quest) || quest.kind !== "daily") return false;
    // The route is CDN-cached (s-maxage plus stale-while-revalidate), so just
    // after midnight it can still answer with yesterday's quest, already
    // expired. That isn't today's answer: try again after the backoff.
    if (dayOf(quest) < today) return false;
    dailySettledFor = today;
    dailyRetryAt = 0;
    return addQuest(quest, now);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Tests only: forget the module state, as a fresh page load would. */
export function _resetQuestStore(): void {
  state = emptyState();
  view = viewOf(state);
  lastRaw = undefined;
  storageUsable = true;
  listeners.clear();
  stopListening?.();
  stopListening = null;
  trackers = 0;
  dailySettledFor = null;
  dailyRetryAt = 0;
}
