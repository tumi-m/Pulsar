"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { QUIZ, buildProfile, saveProfile, type TasteProfile } from "@/lib/taste";
import { saveTheme } from "@/lib/theme";
import { Portal } from "./Portal";
import { useBackClose } from "@/lib/useBackClose";
import { useScrollLock } from "@/lib/useScrollLock";
import { useDialog } from "@/lib/useDialog";
import "./quiz.css";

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
  onComplete: (profile: TasteProfile) => void;
  onSkip: () => void;
}

/** The survey's pictures. No words on them: you pick what you feel. */
function Visual({ kind }: { kind: string }) {
  switch (kind) {
    case "storm":
      return (
        <span className="quiz-art bg-[linear-gradient(180deg,#8a2f4a_0%,#3a1236_70%,#160a1e_100%)]">
          {[8, 21, 33, 47, 60, 74, 88].map((left, i) => (
            <span
              key={left}
              className="q-bolt absolute top-0 w-[1.8cqmin] origin-top bg-gradient-to-b from-[#ffc3a8] via-[#ff5a3c] to-transparent"
              style={{ left: `${left}%`, height: `${54 + ((i * 23) % 40)}%`, animationDelay: `${i * -0.37}s` }}
            />
          ))}
        </span>
      );
    case "ocean":
      return (
        <span className="quiz-art bg-[#0a2136]">
          {["#143a5c", "#1c4f7a", "#2a6699", "#3f82b8"].map((c, i) => (
            <span
              key={c}
              className="q-swell absolute inset-x-[-30%] h-[90%] rounded-[50%]"
              style={{ top: `${26 + i * 17}%`, backgroundColor: c, animationDelay: `${i * -2.6}s`, animationDuration: `${7 + i * 2}s` }}
            />
          ))}
        </span>
      );
    case "vinyl":
      return (
        <span className="quiz-art flex items-center justify-center bg-[linear-gradient(180deg,#4a2f7a,#d9708f)]">
          <span className="q-spin relative block h-[84cqmin] w-[84cqmin] rounded-full bg-[repeating-radial-gradient(circle,#0f0a1e_0_0.9cqmin,#231a38_0.9cqmin_1.4cqmin)]">
            <span className="absolute inset-0 rounded-full bg-[conic-gradient(from_20deg,transparent_0_8%,rgb(255_255_255/0.16)_12%,transparent_18%_58%,rgb(255_255_255/0.16)_62%,transparent_68%)]" />
            <span className="absolute inset-[33%] rounded-full bg-[#ffdf9e]" />
            <span className="absolute inset-[48%] rounded-full bg-[#4a2f7a]" />
            <span className="absolute left-1/2 top-[37%] h-[4%] w-[12%] -translate-x-1/2 rounded-full bg-[#14181d]/70" />
          </span>
        </span>
      );
    case "grid":
      return (
        <span className="quiz-art bg-[#100c22]">
          <span className="absolute inset-x-0 top-0 h-[46%] bg-gradient-to-b from-[#100c22] to-[#4a2248]" />
          <span className="absolute inset-x-[-60%] bottom-[-20%] top-[46%] overflow-hidden [transform-origin:top] [transform:perspective(60cqmin)_rotateX(52deg)]">
            <span className="q-road absolute inset-x-0 bottom-0 top-[-9cqmin] bg-[linear-gradient(#ffab8f_0.5cqmin,transparent_0.5cqmin),linear-gradient(90deg,#ffab8f_0.5cqmin,transparent_0.5cqmin)] bg-[size:9cqmin_9cqmin]" />
          </span>
          <span className="absolute inset-x-0 top-[46%] h-[0.7cqmin] bg-[#ffb48f]" />
        </span>
      );
    case "night":
      return (
        <span className="quiz-art bg-[#0c1830]">
          {[...Array(26)].map((_, i) => (
            <span
              key={i}
              className="q-star absolute h-[1cqmin] w-[1cqmin] rounded-full bg-[#dfe8f7]"
              style={{ left: `${(i * 41 + 7) % 100}%`, top: `${(i * 29 + 4) % 78}%`, animationDelay: `${i * -0.31}s` }}
            />
          ))}
          <span className="absolute right-[16%] top-[16%] h-[24cqmin] w-[24cqmin] rounded-full bg-[#f6f1ff]" />
          <span className="absolute inset-x-[-10%] bottom-[-34%] h-[56%] rounded-[50%] bg-[#060b16]" />
        </span>
      );
    case "sunrise":
      return (
        <span className="quiz-art bg-[linear-gradient(180deg,#35306e_0%,#c0608a_54%,#ffa878_82%)]">
          <span className="q-rise absolute bottom-[8%] left-1/2 -ml-[21cqmin] h-[42cqmin] w-[42cqmin] rounded-full bg-[#ffdf9e]" />
          <span className="absolute inset-x-0 bottom-0 h-[20%] bg-[#1e1230]" />
        </span>
      );
    case "static":
      return (
        <span className="quiz-art bg-[#1a1630]">
          <span
            className="absolute inset-0 opacity-60"
            style={{
              backgroundImage:
                "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")",
            }}
          />
          {[12, 34, 41, 73].map((top, i) => (
            <span
              key={top}
              className="q-tear absolute inset-x-0 bg-[#f6f1ff]"
              style={{ top: `${top}%`, height: `${[1, 5, 0.8, 2.4][i]}cqmin`, opacity: [0.7, 0.25, 0.8, 0.45][i], animationDelay: `${i * -0.4}s` }}
            />
          ))}
        </span>
      );
    case "silk":
      return (
        <span className="quiz-art bg-[#8f6bb0]">
          {["#a884c8", "#c79fd4", "#e6bcd6", "#f7dccf"].map((c, i) => (
            <span
              key={c}
              className="q-swell absolute inset-x-[-40%] h-[70%] rounded-[50%]"
              style={{
                top: `${4 + i * 23}%`,
                rotate: `${i % 2 ? 9 : -11}deg`,
                background: `linear-gradient(180deg, ${c}, #8262b4)`,
                animationDelay: `${i * -3}s`,
                animationDuration: `${9 + i * 2}s`,
              }}
            />
          ))}
        </span>
      );
    default:
      return <span className="quiz-art bg-deck-800" />;
  }
}

export function OnboardingQuiz({ onComplete, onSkip }: OnboardingQuizProps) {
  const [step, setStep] = useState(0);
  const [picks, setPicks] = useState<string[]>([]);
  const question = QUIZ[step];
  // Escape and the phone's back gesture used to do nothing here — or, worse,
  // navigate off the site — leaving SKIP as the only way out.
  useBackClose(true, onSkip);
  useScrollLock(true);
  const dialogRef = useDialog(true, { modal: true });

  function pick(optionId: string) {
    const next = [...picks, optionId];
    if (step + 1 < QUIZ.length) {
      setPicks(next);
      setStep(step + 1);
    } else {
      const profile = buildProfile(next);
      saveProfile(profile);
      saveTheme(themeFromPicks(next)); // set a starting theme from their vibe
      onComplete(profile);
    }
  }

  return (
    <Portal>
      {/* Portalled to <body> so the quiz escapes <main>'s z-10 stacking
          context — otherwise the Navbar (z-40) paints over the quiz header and
          the SKIP button is unclickable. */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Visual survey"
        className="fixed inset-0 z-modal flex flex-col bg-deck"
      >
        <div className="flex items-center gap-4 px-4 pb-1 pt-[max(10px,env(safe-area-inset-top))] md:px-6 md:pt-5">
          <p className="text-[15px] font-medium tabular-nums text-ink/80" aria-live="polite">
            {step + 1} of {QUIZ.length}
          </p>
          <div className="flex flex-1 gap-1.5" aria-hidden>
            {QUIZ.map((q, i) => (
              <span
                key={q.id}
                className={`h-1 flex-1 rounded-full transition-colors duration-base ${i <= step ? "bg-peach" : "bg-white/[0.16]"}`}
              />
            ))}
          </div>
          <button type="button" onClick={onSkip} className="deck-key press-key h-11 px-4 text-[14px] font-medium">
            Skip
          </button>
        </div>
        <h2 className="font-wide px-4 pb-4 pt-3 text-[26px] font-light leading-[1.05] tracking-[-0.035em] text-ink md:px-6 md:pb-5 md:text-[44px]">
          Which one feels like you?
        </h2>

        {/* The two pictures take the rest of the screen: stacked halves on a
            phone, side by side from sm. */}
        <div
          key={question.id}
          className="quiz-pair grid min-h-0 flex-1 grid-rows-2 gap-3 px-3 pb-[max(8px,env(safe-area-inset-bottom))] sm:grid-cols-2 sm:grid-rows-1 md:gap-4 md:px-6 md:pb-6"
        >
          {question.options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => pick(opt.id)}
              aria-label={opt.label}
              className="press-surface relative min-h-0 overflow-hidden rounded-[28px] outline-none ring-inset after:absolute after:inset-0 after:rounded-[28px] after:ring-0 after:ring-inset after:ring-ink after:transition-[box-shadow] after:duration-instant hover:after:ring-2 focus-visible:after:ring-4"
            >
              <Visual kind={opt.visual} />
            </button>
          ))}
        </div>
      </motion.div>
    </Portal>
  );
}
