/**
 * Pulsar — quests: the shared contract.
 *
 * A quest is a short themed challenge — 3 to 6 steps a listener completes by
 * doing things in the app (playing a record, crating one, opening a sample
 * breakdown, exporting a crate). An AI agent writes quests from Pulsar's own
 * catalogue; the APP decides when a step is done, from real events. The model
 * never judges progress.
 *
 * Everything here is plain data so it can cross the server/client boundary,
 * live in localStorage, and sync to Supabase as JSON.
 *
 * Identity: catalogue ids are positional ("catalog-012") and shift whenever
 * the catalogue changes, so a step names its record by artist + title
 * (matched with lib/match normalisation) and carries a snapshot of the
 * release for display and for opening it.
 */

import type { MoodTag, Release } from "../types";

/** Bumped when the stored shape changes incompatibly. */
export const QUEST_SCHEMA_VERSION = 1;

export const MIN_STEPS = 3;
export const MAX_STEPS = 6;
/** Highest `count` a counted step may ask for. */
export const MAX_STEP_COUNT = 5;

export const TEXT_LIMITS = {
  title: 60,
  blurb: 220,
  badgeName: 32,
  stepLabel: 90,
  stepHint: 160,
} as const;

/** Walkman palette keys (tailwind.config.ts). */
export type QuestAccent = "sony" | "tps" | "sport" | "lcd" | "vu";
export const QUEST_ACCENTS: readonly QuestAccent[] = ["sony", "tps", "sport", "lcd", "vu"];

/** A song referenced by a step (sample breakdowns are per song, not release). */
export interface SongRef {
  artist: string;
  title: string;
}

/**
 * A condition a release must meet to count for a `*_matching` step. At least
 * one field is set; every set field must match.
 *  - genre:  case-insensitive match against `genre` or any of `tags`
 *  - mood:   exact MoodTag
 *  - decade: 4-digit decade start, e.g. 1990 matches 1990–1999 release_date
 *  - artist: lib/match artistMatches
 *  - label:  case-insensitive equality with `label`
 */
export interface QuestFilter {
  genre?: string;
  mood?: MoodTag;
  decade?: number;
  artist?: string;
  label?: string;
}

interface StepBase {
  /** "s1", "s2", … unique within the quest. */
  id: string;
  /** What the listener sees, e.g. "Play Burial's Untrue". ≤ TEXT_LIMITS.stepLabel. */
  label: string;
  /** Optional pre-written nudge. ≤ TEXT_LIMITS.stepHint. */
  hint?: string;
}

/** Play this record until the player counts a listen. */
export interface ListenStep extends StepBase {
  kind: "listen";
  release: Release;
}
/** Count `count` listens of distinct records matching `filter`. */
export interface ListenMatchingStep extends StepBase {
  kind: "listen_matching";
  filter: QuestFilter;
  count: number;
}
/** Add this record to any crate. */
export interface CrateStep extends StepBase {
  kind: "crate";
  release: Release;
}
/** Add `count` distinct records matching `filter` to any crate. */
export interface CrateMatchingStep extends StepBase {
  kind: "crate_matching";
  filter: QuestFilter;
  count: number;
}
/** Favourite this record. */
export interface FavoriteStep extends StepBase {
  kind: "favorite";
  release: Release;
}
/** Open this song's sample breakdown. */
export interface SamplesStep extends StepBase {
  kind: "open_samples";
  song: SongRef;
}
/** Export any crate (a playlist on a service, a CSV, or a share card). */
export interface ExportStep extends StepBase {
  kind: "export";
}

export type QuestStep =
  | ListenStep
  | ListenMatchingStep
  | CrateStep
  | CrateMatchingStep
  | FavoriteStep
  | SamplesStep
  | ExportStep;

export type QuestStepKind = QuestStep["kind"];

export interface Quest {
  version: typeof QUEST_SCHEMA_VERSION;
  /** Stable id: "daily-<day>-<content hash>" for dailies (lib/quests/agent
   *  dailyQuestId, so two instances that wrote different dailies for the same
   *  day don't share progress), "p-<random>" for personal ones. */
  id: string;
  kind: "daily" | "personal";
  /** Who wrote it: the agent, or the deterministic template fallback. */
  source: "ai" | "template";
  /** Model tag when source is "ai". */
  model?: string;
  title: string;
  blurb: string;
  badge: { name: string; accent: QuestAccent };
  steps: QuestStep[];
  /** ISO timestamp. */
  createdAt: string;
  /** Daily quests: the UTC day they belong to, "YYYY-MM-DD". */
  day?: string;
  /** ISO timestamp after which an unfinished quest is retired. */
  expiresAt?: string;
}

/** Something the listener did, as the quest engine sees it. */
export type QuestEvent =
  | { type: "listen"; release: Release }
  | { type: "crate"; release: Release }
  | { type: "favorite"; release: Release }
  | { type: "samples"; song: SongRef }
  | { type: "export"; provider: string };

export interface StepProgress {
  /** Distinct matches so far (1 for single-target steps once done). */
  count: number;
  done: boolean;
  /** Normalised artist::title keys already counted, so repeats don't count twice. */
  seen: string[];
  doneAt?: string;
}

export interface QuestProgress {
  questId: string;
  steps: Record<string, StepProgress>;
  startedAt: string;
  completedAt?: string;
}

/** A finished quest, kept on the badge shelf. */
export interface EarnedBadge {
  questId: string;
  title: string;
  badge: Quest["badge"];
  completedAt: string;
}

/**
 * What the client tells the generator about the listener. Untrusted input:
 * the API validates and clamps every field.
 */
export interface TasteSummary {
  /** Genre bucket → weight 0..1 (lib/taste). */
  genres?: Record<string, number>;
  /** MoodTag → weight 0..1. */
  moods?: Record<string, number>;
  /** Most-played / most-crated artists, ≤ 10. */
  topArtists?: string[];
  /** Recently counted listens, ≤ 20. */
  recent?: SongRef[];
  /** What's already in their crates, ≤ 30. */
  crated?: SongRef[];
  /** Titles of recent quests, so a new one doesn't repeat them, ≤ 10. */
  avoidTitles?: string[];
}

/* ── API shapes ─────────────────────────────────────────────────── */

/** GET /api/quests/daily */
export interface DailyQuestResponse {
  quest: Quest;
}

/** POST /api/quests/generate — body: { taste?: TasteSummary } */
export interface GenerateQuestResponse {
  quest: Quest;
}

/** POST /api/quests/hint — body: { quest: Quest; stepId: string } */
export interface QuestHintResponse {
  hint: string;
  source: "ai" | "static";
}
