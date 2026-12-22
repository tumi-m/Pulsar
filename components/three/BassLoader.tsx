"use client";

import { motion } from "motion/react";
import { useReducedMotion } from "@/lib/motion";

/**
 * BassLoader — the designed loader (P1).
 *
 * A title, not a spinner: the wordmark arrives letter by letter, then holds. Honours
 * prefers-reduced-motion with a plain crossfade.
 */

const LETTERS = ["P", "u", "l", "s", "a", "r"];

export function BassLoader({
  caption = "Now entering the Observatory",
}: {
  caption?: string;
}) {
  const reduced = useReducedMotion();

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-deck"
      role="status"
      aria-label="Loading the Observatory"
    >
      <div className="flex select-none" aria-hidden="true">
        {LETTERS.map((letter, i) => (
          <motion.span
            key={i}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              delay: 0.09 * i,
              duration: reduced ? 0.2 : 0.7,
              ease: [0.22, 1, 0.36, 1],
            }}
            className="font-wide text-5xl font-light text-ink md:text-7xl"
          >
            {letter}
          </motion.span>
        ))}
      </div>
      <motion.p
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.7, duration: reduced ? 0.2 : 0.6 }}
        className="mt-4 text-[15px] text-ink/70"
      >
        {caption}
      </motion.p>
    </div>
  );
}
