import type { QuestsView } from "./store";
import type { Quest, QuestProgress } from "./types";

/**
 * What the navbar's readout needs from the board: small, and free of the
 * panel's code, because the readout is in every page's first load.
 */

/** How many of the quest's steps are finished. */
export function doneCount(quest: Quest, progress: QuestProgress | undefined): number {
  return quest.steps.filter((s) => progress?.steps[s.id]?.done).length;
}

const lastTouched = (p: QuestProgress | undefined): string =>
  Object.values(p?.steps ?? {}).reduce((latest, s) => (s.doneAt && s.doneAt > latest ? s.doneAt : latest), "");

/**
 * The quest to follow: the one whose step was finished most recently, else
 * today's, else the first on the board.
 */
export function trackedQuest({ active, progress }: Pick<QuestsView, "active" | "progress">): Quest | null {
  let best: Quest | null = null;
  let bestAt = "";
  for (const q of active) {
    const at = lastTouched(progress[q.id]);
    if (at > bestAt) [best, bestAt] = [q, at];
  }
  return best ?? active.find((q) => q.kind === "daily") ?? active[0] ?? null;
}
