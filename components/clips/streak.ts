"use client";

import { useSyncExternalStore } from "react";

/** How many in a row somebody has named by ear, and the most they ever have. */
const KEY = "pulsar_ear_best";
let state = { run: 0, best: 0 };
let read = false;
const subs = new Set<() => void>();
const ZERO = { run: 0, best: 0 };

function get() {
  if (!read) {
    read = true;
    try {
      state = { run: 0, best: Math.max(0, Number(localStorage.getItem(KEY)) || 0) };
    } catch {
      /* private mode: this visit only */
    }
  }
  return state;
}

export function answered(right: boolean): void {
  const s = get();
  const run = right ? s.run + 1 : 0;
  state = { run, best: Math.max(s.best, run) };
  if (state.best !== s.best) {
    try {
      localStorage.setItem(KEY, String(state.best));
    } catch {
      /* it still counts */
    }
  }
  subs.forEach((f) => f());
}

export function useStreak(): { run: number; best: number } {
  return useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), get, () => ZERO);
}
