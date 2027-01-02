"use client";

import { startTransition, useEffect, useState } from "react";

/**
 * Once the frame being made now is on its way to the screen: for what a press
 * sets going but needn't wait for. A tap's whole answer used to be built, laid
 * out and painted before any of it moved.
 */
export function afterPaint(run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(run, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

/** False for the frame `on` turns true in, true from the next, false again the moment it isn't. */
export function useAfterPaint(on: boolean): boolean {
  const [since, setSince] = useState(false);
  if (since && !on) setSince(false);
  useEffect(() => {
    if (!on) return;
    return afterPaint(() => startTransition(() => setSince(true)));
  }, [on]);
  return on && since;
}
