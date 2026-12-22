"use client";

import dynamic from "next/dynamic";
import { motion, AnimatePresence } from "motion/react";
import { X, Maximize2 } from "lucide-react";
import { usePlayerActions, usePlayerState } from "./PlayerProvider";
import { fadeUp, useReducedMotion } from "@/lib/motion";

// The strip's working parts — the scrub edge, the bar's own title block (with
// the LCD time) and key bank — come from the transport chunk, which the bar
// preloads when the browser is idle and loads on the first play; the strip is
// only drawn once something plays, by when the bar has asked for it. Not in
// any page's first load. Until it lands, the row holds slots of the final
// sizes, so nothing moves.
const MiniDeck = dynamic(() => import(/* webpackChunkName: "transport" */ "./NowPlayingTitle").then((m) => m.MiniDeck), {
  ssr: false,
  loading: () => (
    <>
      <span className="block h-11 min-w-0 flex-1" aria-hidden />
      <span className="block h-10 w-[132px] flex-shrink-0" aria-hidden />
    </>
  ),
});

/**
 * Compact transport strip for use INSIDE a panel.
 *
 * The full NowPlayingBar is `fixed bottom-0 z-player`, and the Selector sheet
 * covers it at full height — so whenever the Selector was open the player bar
 * was buried underneath it. You could start a 30-second preview from a result
 * row and then get nothing: no transport, no progress, no elapsed time, and no
 * way to pause except finding and re-tapping the same artwork.
 *
 * This renders in normal flow wherever it's placed, so a panel can carry its
 * own transport without fighting the global bar for z-index. Layout
 * (docs/redesign.md §5.4): [art 44][title / LCD time][⏮ 36×40][▶ 44×40]
 * [⏭ 36×40][× from sm up], every key with a 44 px hit area. The title block
 * and the keys are the bar's own (NowPlayingTitle, TransportKeys), so a skip
 * looks and behaves the same in both.
 */
export function MiniPlayer({
  onExpand,
  className = "",
}: {
  /** Optional — shows a button to open the full visualiser. */
  onExpand?: () => void;
  className?: string;
}) {
  const { current } = usePlayerState();
  const { stop } = usePlayerActions();
  const reduced = useReducedMotion();

  return (
    <AnimatePresence>
      {current && (
        <motion.div
          variants={fadeUp(reduced, 8)}
          initial="hidden"
          animate="show"
          exit="exit"
          className={`np-mini relative overflow-hidden ${className}`}
        >
          <div className="flex items-center gap-2.5 p-2.5 pt-3.5">
            <MiniDeck />

            {onExpand && (
              <button
                type="button"
                onClick={onExpand}
                aria-label="Open visualiser"
                className="press-key hidden h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-ink/75 transition-colors duration-instant hover:bg-ink/10 hover:text-ink sm:flex"
              >
                <Maximize2 size={15} />
              </button>
            )}

            <button
              type="button"
              onClick={stop}
              aria-label="Stop preview"
              className="hidden h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-ink/60 transition-colors duration-instant hover:bg-ink/10 hover:text-ink sm:flex"
            >
              <X size={16} />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
