"use client";

import { ArrowRight, ChevronLeft, X } from "lucide-react";
import { motion } from "motion/react";
import { useMemo, type ReactNode } from "react";
import { Mood } from "@/components/Mood";
import { fadeUp, staggerParent, type Reduced } from "@/lib/motion";
import { QUIZ } from "@/lib/taste";

/** Things to ask, as ruled lines: one tap asks it. */
export function Prompts({ list, onAsk, className = "" }: { list: readonly string[]; onAsk: (q: string) => void; className?: string }) {
  return (
    <ul className={`divide-y divide-white/[0.1] border-y border-white/[0.1] ${className}`}>
      {list.map((s) => (
        <li key={s}>
          <button
            type="button"
            onClick={() => onAsk(s)}
            className="group flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left text-[16px] text-ink/85 transition-colors duration-instant hover:text-ink active:text-peach"
          >
            <span className="[text-wrap:pretty]">{s}</span>
            <ArrowRight size={17} className="flex-shrink-0 text-ink/65 group-hover:text-peach" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Two of the survey's pairs, drawn still: what "tap a picture" means. */
function SurveyPictures() {
  return (
    <span className="grid grid-cols-2 gap-1.5" aria-hidden>
      {(["sunrise", "ocean", "grid", "silk"] as const).map((kind) => (
        <span key={kind} className="relative aspect-square overflow-hidden rounded-xl">
          <Mood kind={kind} sizes="90px" />
        </span>
      ))}
    </span>
  );
}

const CARD = "dig-card press-surface";

/**
 * The way in. Saying it in words comes first, so the field is right here.
 * Beside it, the two ways in for when there are no words.
 */
export function Door({
  enter,
  reduce,
  composer,
  prompts,
  onAsk,
  onPicture,
  onSurvey,
  onClose,
}: {
  enter: boolean;
  reduce: Reduced;
  composer: ReactNode;
  prompts: readonly string[];
  onAsk: (q: string) => void;
  /** Null when the model here can't see. */
  onPicture: (() => void) | null;
  onSurvey: () => void;
  onClose: () => void;
}) {
  const item = useMemo(() => fadeUp(reduce, 8), [reduce]);
  const parent = useMemo(() => staggerParent(reduce, 3, 0.12), [reduce]);
  const initial = enter ? "hidden" : false;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="panel-head lg:!pl-10 lg:!pr-4 lg:!pt-4">
        <h2 className="panel-title">The Selector</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="panel-key">
          <X size={20} aria-hidden />
        </button>
      </div>
      <motion.div
        variants={parent}
        initial={initial}
        animate="show"
        className="grid min-h-0 flex-1 content-start gap-7 overflow-y-auto overscroll-contain px-5 pb-8 pt-4 lg:grid-cols-[1.5fr_1fr] lg:gap-x-12 lg:px-10 lg:pb-10 lg:pt-6"
      >
        <motion.div variants={item} initial={initial}>
          <h3 className="font-wide text-[30px] font-light leading-[1.05] tracking-[-0.035em] lg:text-[44px]">What should the room sound like?</h3>
          <div className="mt-6">{composer}</div>
          <Prompts list={prompts} onAsk={onAsk} className="mt-5" />
        </motion.div>
        <motion.div variants={item} initial={initial} className="grid content-start gap-3 lg:pt-1">
          {onPicture && (
            <button type="button" onClick={onPicture} className={CARD}>
              <span className="dig-polaroids" aria-hidden>
                <span>
                  <Mood kind="ocean" sizes="110px" />
                </span>
                <span>
                  <Mood kind="sunrise" sizes="110px" />
                </span>
              </span>
              <span>
                <b>Show it a picture</b>
                <small>The view from here, a sleeve, your own shelf, somebody’s playlist.</small>
              </span>
            </button>
          )}
          <button type="button" onClick={onSurvey} className={CARD}>
            <SurveyPictures />
            <span>
              <b>No words? Take the picture quiz</b>
              <small>{QUIZ.length} pairs of pictures. Tap the one that feels like you.</small>
            </span>
          </button>
        </motion.div>
      </motion.div>
    </div>
  );
}

/**
 * The survey's own door. The survey is the full-screen quiz the wall owns (it
 * re-tunes For You when it finishes), so this says what it is and hands over.
 */
export function SurveyDoor({ onBack, onStart, onClose }: { onBack: () => void; onStart: () => void; onClose: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="panel-head">
        <button type="button" onClick={onBack} aria-label="Back" className="panel-key">
          <ChevronLeft size={20} aria-hidden />
        </button>
        <h2 className="panel-title">Picture quiz</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="panel-key">
          <X size={20} aria-hidden />
        </button>
      </div>
      <div className="mx-auto my-auto grid w-full max-w-3xl items-center gap-7 px-5 py-6 sm:grid-cols-2 sm:gap-10 sm:px-8">
        <span className="mx-auto block w-full max-w-[260px] sm:max-w-none">
          <SurveyPictures />
        </span>
        <div>
          <p className="font-wide text-[28px] font-light leading-[1.08] tracking-[-0.035em] sm:text-[34px]">{QUIZ.length} pairs of pictures</p>
          <p className="mt-3 text-[16px] leading-relaxed text-ink/80">Tap the one in each pair that feels like you. Your picks rearrange the wall and choose your sky.</p>
          <button type="button" data-dialog-autofocus onClick={onStart} className="play-key press-key mt-6 flex h-12 items-center px-6">
            <span className="key-legend text-[14px]">Start the quiz</span>
          </button>
        </div>
      </div>
    </div>
  );
}
