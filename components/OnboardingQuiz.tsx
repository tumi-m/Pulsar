"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { X } from "lucide-react";
import { QUIZ, buildProfile, saveProfile, type TasteProfile } from "@/lib/taste";
import { saveTheme } from "@/lib/theme";
import { DUR, useReducedMotion } from "@/lib/motion";
import { Portal } from "./Portal";
import { Mood } from "./Mood";
import { useBackClose } from "@/lib/useBackClose";
import { useScrollLock } from "@/lib/useScrollLock";
import { useDialog } from "@/lib/useDialog";

// Each vibe choice leans toward a sky; the majority wins.
const OPTION_THEME: Record<string, string> = {
  sunrise: "solaris", // bright, outdoors, moving
  storm: "solaris",
  night: "nebula",
  ocean: "sagan", // the blue hour
  grid: "escher", // black, white, precise
  static: "aurora",
  silk: "dream",
  vinyl: "daybreak", // warm, and a little worn
};

function themeFromPicks(picks: string[]): string {
  const tally: Record<string, number> = {};
  for (const p of picks) {
    const t = OPTION_THEME[p];
    if (t) tally[t] = (tally[t] ?? 0) + 1;
  }
  return Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "nebula";
}

interface OnboardingQuizProps {
  /** Already chosen, on the home page: the first pair is answered. */
  first?: string;
  onComplete: (profile: TasteProfile) => void;
  onClose: () => void;
}

/**
 * The visual survey: four pairs of pictures, and no words on them. Opened by
 * asking for it (components/TasteInvite, the Selector, the filters), never by
 * arriving.
 */
export function OnboardingQuiz({ first, onComplete, onClose }: OnboardingQuizProps) {
  const [picks, setPicks] = useState<string[]>(first ? [first] : []);
  const [chosen, setChosen] = useState<string | null>(null);
  const reduced = useReducedMotion();
  const step = Math.min(picks.length, QUIZ.length - 1);
  const question = QUIZ[step];
  // Escape and the phone's back gesture leave it, like any other panel.
  useBackClose(true, onClose);
  useScrollLock(true);
  const dialogRef = useDialog(true, { modal: true });

  const wait = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (wait.current && clearTimeout(wait.current)), []);

  function pick(id: string) {
    if (chosen) return;
    const next = [...picks, id];
    setChosen(id);
    wait.current = setTimeout(
      () => {
        if (next.length < QUIZ.length) {
          setChosen(null);
          setPicks(next);
          return;
        }
        const profile = buildProfile(next);
        saveProfile(profile);
        saveTheme(themeFromPicks(next)); // a first sky, from what they liked
        onComplete(profile);
      },
      reduced ? 0 : DUR.base * 1000 + 120
    );
  }

  return (
    <Portal>
      {/* Portalled to <body> so it escapes <main>'s stacking context: the
          navbar would otherwise paint over it. */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Visual survey"
        className="panel-sky fixed inset-0 z-modal flex flex-col"
      >
        <div className="flex items-center gap-4 px-4 pb-1 pt-[max(10px,env(safe-area-inset-top))] md:px-7 md:pt-5">
          <p className="text-[15px] font-medium tabular-nums text-ink/80" aria-live="polite">
            {step + 1} of {QUIZ.length}
          </p>
          <div className="flex flex-1 gap-1.5" aria-hidden>
            {QUIZ.map((q, i) => (
              <span
                key={q.id}
                className={`h-[3px] flex-1 rounded-full transition-colors duration-base ${i <= step ? "bg-cream" : "bg-white/[0.16]"}`}
              />
            ))}
          </div>
          <button type="button" onClick={onClose} aria-label="Close the survey" className="panel-key">
            <X size={20} aria-hidden />
          </button>
        </div>
        <h2 className="font-wide px-4 pb-4 pt-3 text-[28px] font-light leading-[1.05] tracking-[-0.035em] text-cream md:px-7 md:pb-6 md:text-[44px]">
          Which one feels like you?
        </h2>

        {/* The two pictures take the rest of the screen: stacked halves on a
            phone, side by side from sm. */}
        <div
          key={question.id}
          data-chosen={chosen || undefined}
          className="quiz-pair grid min-h-0 flex-1 grid-rows-2 gap-3 px-3 pb-[max(10px,env(safe-area-inset-bottom))] sm:grid-cols-2 sm:grid-rows-1 md:gap-[18px] md:px-7 md:pb-7"
        >
          {question.options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => pick(opt.id)}
              data-on={chosen === opt.id || undefined}
              aria-label={opt.label}
              className="mood-key"
            >
              <Mood kind={opt.visual} sizes="(min-width: 640px) 50vw, 100vw" eager />
            </button>
          ))}
        </div>
      </motion.div>
    </Portal>
  );
}
