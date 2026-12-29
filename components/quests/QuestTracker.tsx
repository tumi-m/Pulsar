"use client";

import { ListChecks } from "lucide-react";
import { request } from "@/lib/events";
import { useQuests } from "@/lib/quests/store";
import { doneCount, trackedQuest } from "@/lib/quests/track";

/**
 * The housing's quest counter: a small LCD in the navbar, on every page while
 * a quest is running. It opens the quests panel. The count is keyed, so a
 * finished step rolls the new number in (chrome.css `.quest-count`).
 */
export function QuestTracker() {
  const view = useQuests();
  const quest = trackedQuest(view);
  if (!quest) return null;
  const done = doneCount(quest, view.progress[quest.id]);
  const total = quest.steps.length;
  return (
    <button
      type="button"
      onClick={() => request("pulsar-open-quests")}
      aria-label={`Quest: ${quest.title}, ${done} of ${total} steps done`}
      className="lcd press-key hidden h-10 flex-shrink-0 items-center gap-2 overflow-hidden px-3 font-mono text-[14px] font-semibold tabular-nums min-[360px]:flex"
    >
      {/* Nought out of four says nothing to anyone who hasn't begun. */}
      <span className={done ? "hidden min-[390px]:inline" : undefined}>Quest</span>
      {/* "1/3" of what? Where the word doesn't fit, a list with ticks on it says. */}
      {done > 0 && <ListChecks size={16} strokeWidth={2.2} className="flex-shrink-0 min-[390px]:hidden" aria-hidden />}
      {done > 0 && (
        <span key={done} className="quest-count">
          {done}/{total}
        </span>
      )}
    </button>
  );
}
