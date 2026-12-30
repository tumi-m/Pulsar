/**
 * Pulsar — quests on two devices, made into one. Pure: no storage, no network.
 *
 * Two devices only ever ADD facts: a step one of them finished stays finished,
 * a record one of them counted stays counted. So every field merges towards
 * "more done", and nothing a device did is lost. A quest given up is the one
 * thing taken away, and it is written down (`dropped`), as is what the server
 * was last seen to have (`synced`): without the two, "given up over there" and
 * "started over here" look the same, and given up quests came back.
 */

import { isQuestComplete } from "./progress";
import { MAX_BADGES, type QuestState } from "./store";
import { QUEST_SCHEMA_VERSION, type EarnedBadge, type Quest, type QuestProgress, type QuestStep, type StepProgress } from "./types";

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

export const newestFirst = (x: EarnedBadge, y: EarnedBadge) =>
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
  const there = new Set((remote.active ?? []).map((q) => q?.id));
  // It was on the server and isn't: given up on another device.
  const goneThere = new Set((local.synced ?? []).filter((id) => !there.has(id)));
  const goneHere = new Set(local.dropped);
  const running = [...(local.active ?? []).filter((q) => !goneThere.has(q?.id)), ...(remote.active ?? []).filter((q) => !goneHere.has(q?.id))];
  for (const quest of running) {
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
    ...(local.dropped?.length ? { dropped: local.dropped } : {}),
    ...(local.synced?.length ? { synced: local.synced } : {}),
  };
}
