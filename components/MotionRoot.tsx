"use client";

import { useEffect, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { startBusyFlags } from "@/lib/busy";

/**
 * The motion root, inside PlayerProvider in app/layout.tsx.
 *
 * - `<MotionConfig reducedMotion="user">` is the backstop for reduced motion:
 *   any Motion animation that forgot to ask lib/motion's useReducedMotion
 *   still drops its transform travel when the visitor asked for less motion.
 *   Components keep providing their own reduced form; this only catches
 *   what slips through.
 * - It starts the busy flags (`data-scrolling`, `data-hidden` on `<html>`,
 *   lib/busy.ts) once for the whole app, so CSS can pause loops and turn
 *   off press effects without React rendering anything.
 */
export function MotionRoot({ children }: { children: ReactNode }) {
  useEffect(() => startBusyFlags(), []);
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
