"use client";

import { AnimatePresence, motion, type Variants } from "motion/react";
import { useEffect, useRef } from "react";
import { useLiner } from "@/lib/liner/useLiner";
import { DUR, useReducedMotion } from "@/lib/motion";
import type { Release } from "@/lib/types";
import { Artwork } from "../Artwork";
import { Back } from "./Back";
import "./liner.css";

/**
 * The back of the sleeve (lib/liner). While it is written the front rocks in
 * somebody's hand; then it goes round to edge-on and the back comes the rest of
 * the way, which is also how two things of different sizes can be one turn.
 */

const FLIP = 1500;
const TURN: Variants = {
  front: { opacity: 1, rotateY: 0 },
  edge: { rotateY: 90, transition: { duration: 0.26, ease: [0.5, 0, 0.9, 0.5] } },
  behind: { opacity: 1, rotateY: -90 },
  back: { opacity: 1, rotateY: 0, transition: { type: "spring", stiffness: 120, damping: 17, mass: 0.9 } },
};
const FADE: Variants = {
  front: { opacity: 1 },
  edge: { opacity: 0, transition: { duration: DUR.instant } },
  behind: { opacity: 0 },
  back: { opacity: 1, transition: { duration: DUR.instant } },
};

const SORRY = {
  off: "Nobody is writing sleeves here at the moment.",
  busy: "That’s a lot of sleeves for one hour. The rest will still be here later.",
  unknown: "This one couldn’t be found in any of the books, so there is nothing to go on.",
  bare: "It was looked at properly, and there was nothing that could be said for certain. So it says nothing.",
  failed: "It didn’t get written. The connection or the writer gave up half way.",
} as const;

export interface LinerNotesProps {
  release: Release;
  /** Open one of the records it is filed next to. A page of its own without it. */
  onOpen?: (r: Release) => void;
}

export function LinerNotes({ release, onOpen }: LinerNotesProps) {
  const reduced = useReducedMotion();
  const { steps, notes, how, again } = useLiner(release.artist, release.title);
  const turn = reduced ? FADE : TURN;
  const backRef = useRef<HTMLElement>(null);
  const waited = useRef(false);
  if (!notes) waited.current = true;
  // Somebody waited for this, and a screen reader's cursor is where the wait was.
  useEffect(() => {
    if (notes && waited.current && (document.activeElement === document.body || document.activeElement?.closest("[data-liner]"))) backRef.current?.focus({ preventScroll: true });
  }, [notes]);
  // Turned over at the foot of the window, it was under the player: it looked as if nothing had happened.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as it opens, once
  }, []);
  const sorry = how && how !== "done" ? SORRY[how] : null;

  return (
    <div ref={root} className="liner liner-open" data-liner="" style={{ perspective: FLIP }}>
      <AnimatePresence mode="wait" initial={false}>
        {notes ? (
          <motion.div key="back" variants={turn} initial="behind" animate="back" className="liner-turn">
            <Back ref={backRef} release={release} notes={notes} how={how} onOpen={onOpen} onAgain={again} />
          </motion.div>
        ) : (
          <motion.div key="front" variants={turn} initial="front" animate="front" exit="edge" className="liner-wait">
            <span className="liner-hand" data-still={sorry ? "" : undefined}>
              <span className="liner-front">
                <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} sizes="200px" />
              </span>
            </span>
            {sorry ? (
              <div className="liner-said" role="status">
                <p>{sorry}</p>
                {(how === "failed" || how === "busy") && (
                  <button type="button" onClick={again} className="deck-key press-key mt-4 h-11 px-5 text-[14px] font-medium">
                    Try again
                  </button>
                )}
              </div>
            ) : (
              <div className="liner-said" data-late="">
                <p>Nobody has turned this one over before. Give it a minute.</p>
                <ol role="status">
                  {steps.map((s, i) => (
                    <li key={s} data-on={i === steps.length - 1 || undefined}>
                      {s}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
