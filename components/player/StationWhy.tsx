"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { DUR, EASE, useReducedMotion } from "@/lib/motion";
import { useStation } from "@/lib/station/store";
import { usePlayerState } from "./PlayerProvider";

/** Long enough to read nine words twice. */
const STAYS_MS = 5_200;

/**
 * On a phone, where the bar has room for a name and no more: what a station's
 * song has to do with the one before it, over the bar for a moment as it comes
 * on. The bar's menu keeps it. Nothing to press, so nothing in the way.
 */
export function StationWhy({ hidden }: { hidden: boolean }) {
  const { current, queue } = usePlayerState();
  const { why } = useStation();
  const reduced = useReducedMotion();
  const said = queue?.source === "station" && current ? (why[current.id] ?? "") : "";
  const [read, setRead] = useState("");
  const id = current?.id ?? "";
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setRead(id), STAYS_MS);
    return () => clearTimeout(t);
  }, [id, said]);
  const up = said && !hidden && read !== id;
  return (
    <AnimatePresence initial={false}>
      {up && (
        <motion.p
          key={id}
          className="np-why"
          aria-hidden
          initial={{ opacity: 0, y: reduced ? 0 : 10 }}
          animate={{ opacity: 1, y: 0, transition: { duration: reduced ? DUR.instant : DUR.base, ease: EASE.out } }}
          exit={{ opacity: 0, transition: { duration: DUR.instant } }}
        >
          {said}
        </motion.p>
      )}
    </AnimatePresence>
  );
}
