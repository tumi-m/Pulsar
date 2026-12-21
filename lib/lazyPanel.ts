import dynamic from "next/dynamic";
import type { ComponentType } from "react";

/** Waits between tries at a chunk that didn't arrive. */
const RETRY_MS = [1_500, 5_000, 15_000];

/** Load a chunk, trying again after a flaky network, and settle for `fallback` in the end. */
export async function loadWithRetry<T>(load: () => Promise<T>, fallback: T, waits: readonly number[] = RETRY_MS): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await load();
    } catch {
      if (i >= waits.length) return fallback;
      await new Promise((r) => setTimeout(r, waits[i]));
    }
  }
}

const Nothing = () => null;

/**
 * A panel whose code follows the page rather than riding in it: nothing here
 * is on screen until it is asked for, and a key pressed first waits for it
 * (lib/events request/onRequest).
 *
 * Not next/dynamic on its own: a chunk that fails to load is rethrown while
 * rendering, which takes the whole route down to its error page for a panel
 * nobody had opened.
 */
export function lazyPanel<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  return dynamic<P>(() => loadWithRetry<ComponentType<P>>(load, Nothing), { ssr: false });
}
