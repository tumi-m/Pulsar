"use client";

import { useRef } from "react";
import { QUIZ, settleTaste } from "@/lib/taste";
import { emit } from "@/lib/events";
import { Mood } from "./Mood";

/**
 * The survey's first pair, on the home page: an invitation in passing. Tapping
 * a picture is the first answer, and the rest follow full screen. It is in the
 * server's HTML and hidden before the first paint for anyone who has answered
 * or said not now (html[data-tasted], lib/prepaint.ts), so nothing jumps.
 */
export function TasteInvite() {
  const ref = useRef<HTMLElement>(null);
  const [pair] = QUIZ;

  const later = () => {
    const el = ref.current;
    const go = () => settleTaste("skipped");
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches || !el.animate) return go();
    el.animate({ opacity: [1, 0] }, { duration: 200, easing: "ease-out", fill: "forwards" }).finished.then(go, go);
  };

  return (
    <section ref={ref} aria-labelledby="taste" className="taste-invite mx-auto max-w-[1720px] px-4 pb-14 md:px-7 md:pb-20">
      <h2 id="taste" className="font-wide text-[24px] font-light tracking-[-0.035em] md:text-[25px] md:tracking-[-0.03em]">
        Which one feels like you?
      </h2>
      <div className="mb-4 mt-1 flex items-baseline justify-between gap-6 md:mb-5">
        <p className="text-[14px] text-ink/75 [text-wrap:balance]">Four pairs of pictures, and the wall rearranges itself around you.</p>
        <button type="button" onClick={later} className="panel-link shrink-0 text-[14px]">
          Not now
        </button>
      </div>
      <div className="taste-pair">
        {pair.options.map((o) => (
          <button key={o.id} type="button" className="mood-key" aria-label={o.label} onClick={() => emit("pulsar-retake-quiz", { picked: o.id })}>
            <Mood kind={o.visual} sizes="50vw" />
          </button>
        ))}
      </div>
    </section>
  );
}
