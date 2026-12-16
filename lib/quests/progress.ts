/**
 * Pulsar — quests: the progress reducer.
 *
 * The app, not the model, decides when a step is done: every fact the
 * listener produces (a counted listen, a crate add, a favourite, a sample
 * breakdown shown, an export) is folded into the quest's progress here.
 *
 * Pure and immutable — the store keeps progress in localStorage and syncs it
 * to Supabase, and both of those compare snapshots, so a reducer that mutated
 * its input would make a change invisible. Steps are independent: they can be
 * finished in any order, and one event can tick several of them (a listen can
 * be both "play Untrue" and "one of three 2000s records").
 *
 * Client-safe: imports only the matcher and types.
 */

import { releaseMatchesFilter, sameSong, songKey } from "./match";
import type { Quest, QuestEvent, QuestProgress, QuestStep, StepProgress } from "./types";

export interface QuestEventResult {
  progress: QuestProgress;
  /** False when the event touched nothing; `progress` is then the input object. */
  changed: boolean;
  /** Steps this event finished. */
  completedStepIds: string[];
  /** True only on the event that finished the last open step. */
  questCompleted: boolean;
}

const fresh = (): StepProgress => ({ count: 0, done: false, seen: [] });

/** Progress for a quest the listener has just picked up. */
export function startProgress(quest: Quest, now: Date): QuestProgress {
  const steps: Record<string, StepProgress> = {};
  for (const step of quest.steps) steps[step.id] = fresh();
  return { questId: quest.id, steps, startedAt: now.toISOString() };
}

/**
 * A step's progress as stored, or fresh when it is missing or damaged. Stored
 * progress comes back from localStorage and Supabase, and a quest can gain a
 * step its saved progress never saw; neither should throw.
 */
function readStep(progress: QuestProgress, id: string): StepProgress {
  const sp = progress.steps?.[id];
  if (!sp || typeof sp !== "object") return fresh();
  return {
    ...sp,
    count: Number.isFinite(sp.count) ? sp.count : 0,
    done: sp.done === true,
    seen: Array.isArray(sp.seen) ? sp.seen : [],
  };
}

/** How many distinct matches a counted step needs (never less than 1). */
function target(step: QuestStep): number {
  if (step.kind !== "listen_matching" && step.kind !== "crate_matching") return 1;
  const n = Math.floor(step.count);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

/** One step's response to one event, or null when the event doesn't apply. */
function advance(step: QuestStep, sp: StepProgress, event: QuestEvent, at: string): StepProgress | null {
  const single = (hit: boolean, key: string): StepProgress | null =>
    hit ? { count: 1, done: true, seen: key ? [key] : [], doneAt: at } : null;

  const counted = (hit: boolean, key: string): StepProgress | null => {
    // A record already counted doesn't count again: three plays of one record
    // is not "three records".
    if (!hit || sp.seen.includes(key)) return null;
    const count = sp.count + 1;
    const done = count >= target(step);
    return { count, done, seen: [...sp.seen, key], ...(done ? { doneAt: at } : {}) };
  };

  switch (step.kind) {
    case "listen":
    case "crate":
    case "favorite": {
      if (event.type !== "listen" && event.type !== "crate" && event.type !== "favorite") return null;
      if (event.type !== step.kind) return null;
      return single(sameSong(step.release, event.release), songKey(event.release.artist, event.release.title));
    }
    case "listen_matching":
    case "crate_matching": {
      const want = step.kind === "listen_matching" ? "listen" : "crate";
      if (event.type !== want) return null;
      return counted(
        releaseMatchesFilter(event.release, step.filter),
        songKey(event.release.artist, event.release.title)
      );
    }
    case "open_samples": {
      if (event.type !== "samples") return null;
      return single(sameSong(step.song, event.song), songKey(event.song.artist, event.song.title));
    }
    case "export":
      return single(event.type === "export", "");
    default:
      return null;
  }
}

/** Every step done (or the quest already stamped complete). */
export function isQuestComplete(quest: Quest, progress: QuestProgress): boolean {
  if (progress.completedAt) return true;
  return quest.steps.length > 0 && quest.steps.every((s) => readStep(progress, s.id).done);
}

/**
 * Fold one event into a quest's progress. Never mutates its inputs; returns
 * the same `progress` object (changed: false) when nothing moved.
 *
 * A finished quest ignores everything — a badge, once earned, is not undone
 * or re-awarded by whatever the listener does next — and so does a finished
 * step.
 */
export function applyQuestEvent(
  quest: Quest,
  progress: QuestProgress,
  event: QuestEvent,
  now: Date
): QuestEventResult {
  const unchanged: QuestEventResult = { progress, changed: false, completedStepIds: [], questCompleted: false };
  if (!event || progress.completedAt || progress.questId !== quest.id) return unchanged;
  if ((event.type === "listen" || event.type === "crate" || event.type === "favorite") && !event.release) return unchanged;
  if (event.type === "samples" && !event.song) return unchanged;

  const at = now.toISOString();
  const updates: Record<string, StepProgress> = {};
  const completedStepIds: string[] = [];

  for (const step of quest.steps) {
    const sp = readStep(progress, step.id);
    if (sp.done) continue;
    const next = advance(step, sp, event, at);
    if (!next) continue;
    updates[step.id] = next;
    if (next.done) completedStepIds.push(step.id);
  }

  if (!Object.keys(updates).length) return unchanged;

  const steps = { ...progress.steps, ...updates };
  const draft: QuestProgress = { ...progress, steps };
  const questCompleted = quest.steps.length > 0 && quest.steps.every((s) => readStep(draft, s.id).done);
  return {
    progress: questCompleted ? { ...draft, completedAt: at } : draft,
    changed: true,
    completedStepIds,
    questCompleted,
  };
}

/** The readout beside a step: "2/3", "0/1", or "done". */
export function stepProgressText(step: QuestStep, sp: StepProgress | undefined): string {
  if (sp?.done) return "done";
  const goal = target(step);
  const count = sp && Number.isFinite(sp.count) ? Math.max(0, Math.min(sp.count, goal)) : 0;
  return `${count}/${goal}`;
}
