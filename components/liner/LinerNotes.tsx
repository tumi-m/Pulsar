"use client";

import { Play } from "lucide-react";
import { AnimatePresence, motion, type Variants } from "motion/react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { namedRecord } from "@/lib/clips/feed";
import type { LinerNotes as Notes } from "@/lib/liner/types";
import { useLiner } from "@/lib/liner/useLiner";
import { DUR, useReducedMotion } from "@/lib/motion";
import type { Release } from "@/lib/types";
import { Artwork } from "../Artwork";
import { usePlayerActions } from "../player/PlayerProvider";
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

const listed = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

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
  const sorry = how && how !== "done" ? SORRY[how] : null;

  return (
    <div className="liner" data-liner="" style={{ perspective: FLIP }}>
      <AnimatePresence mode="wait" initial={false}>
        {notes ? (
          <motion.div key="back" variants={turn} initial="behind" animate="back" className="liner-turn">
            <Back ref={backRef} release={release} notes={notes} onOpen={onOpen} />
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
              <div className="liner-said">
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

function Back({ ref, release, notes, onOpen }: { ref: React.Ref<HTMLElement>; release: Release; notes: Notes; onOpen?: (r: Release) => void }) {
  const { play } = usePlayerActions();
  const year = release.release_date.startsWith("1900") ? "" : release.release_date.slice(0, 4);
  return (
    <article ref={ref} tabIndex={-1} className="liner-back" aria-label={`Liner notes for ${release.title}`}>
      <span className="liner-spine" aria-hidden>
        <span>
          <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} sizes="90px" />
        </span>
      </span>
      <span className="liner-ring" aria-hidden />
      <header>
        <h3>{release.title}</h3>
        <p>{[release.artist, year, release.label].filter(Boolean).join(", ")}</p>
      </header>
      <div className="liner-cols">
        <div className="liner-text">
          {notes.paragraphs.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        {(notes.listen.length > 0 || notes.next.length > 0) && (
          <div className="liner-side">
            {notes.listen.length > 0 && (
              <section>
                <h4>Listen for</h4>
                <ul>
                  {notes.listen.map((l) => (
                    <li key={l.song}>
                      <button type="button" className="liner-song" aria-label={`Play ${l.song}. ${l.line}`} onClick={() => play({ ...namedRecord(release.artist, l.song, year), artwork_url: release.artwork_url, genre: release.genre, mood: release.mood })}>
                        <Play size={13} fill="currentColor" strokeWidth={0} aria-hidden />
                        <span>
                          <b>{l.song}</b>
                          {l.line}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {notes.next.length > 0 && (
              <section>
                <h4>File next to</h4>
                <ul>
                  {notes.next.map(({ release: r, why }) => {
                    const inside = (
                      <>
                        <span className="liner-thumb">
                          <Artwork src={r.artwork_url} artist={r.artist} title={r.title} genre={r.genre} sizes="56px" />
                        </span>
                        <span>
                          <b>{r.title}</b>
                          <span className="liner-by">{r.artist}</span>
                          {why}
                        </span>
                      </>
                    );
                    return (
                      <li key={r.id}>
                        {onOpen ? (
                          <button type="button" className="liner-next" onClick={() => onOpen(r)}>
                            {inside}
                          </button>
                        ) : (
                          <Link href={`/release/${encodeURIComponent(r.id)}`} prefetch={false} className="liner-next">
                            {inside}
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>
      <footer>
        Written by {notes.by}
        {notes.from.length ? ` from ${listed(notes.from)}` : ""}, then read over line by line.{notes.knows === "record" ? "" : " It hadn’t heard this one."} It can still be wrong.
      </footer>
    </article>
  );
}
