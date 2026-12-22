import { createElement, useEffect, useState, type ComponentType } from "react";
import { isOffline } from "./net";

/** Waits between tries at a chunk that didn't arrive. */
const RETRY_MS = [1_500, 5_000, 15_000];

/** `ms`, or until the connection comes back, whichever is first. */
const pause = (ms: number) =>
  new Promise<void>((done) => {
    const end = () => {
      clearTimeout(t);
      if (typeof window !== "undefined") window.removeEventListener("online", end);
      done();
    };
    const t = setTimeout(end, ms);
    if (typeof window !== "undefined") window.addEventListener("online", end);
  });

/** Load a chunk, trying again after a flaky network, and settle for `fallback` in the end. */
export async function loadWithRetry<T>(load: () => Promise<T>, fallback: T, waits: readonly number[] = RETRY_MS): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await load();
    } catch {
      if (i >= waits.length) return fallback;
      await pause(waits[i]);
    }
  }
}

export interface LazyOptions<P> {
  /** Drawn while the code is on its way. */
  loading?: ComponentType<P>;
  /** Drawn when it isn't coming, with a way to ask again. Nothing, by default. */
  lost?: ComponentType<P & { retry: () => void }>;
  waits?: readonly number[];
}

/**
 * A part whose code follows the page rather than riding in it: a panel nobody
 * has asked for yet (a key pressed first waits for it, lib/events
 * request/onRequest), or a flourish the page can do without.
 *
 * Not next/dynamic: that rethrows a chunk that failed to load while rendering,
 * and a meter that didn't arrive took the whole site down to its error page. It
 * also remembers the failure for the rest of the visit. This one keeps what is
 * around it standing, tries a few times, and starts again when the connection
 * comes back, when it is next opened, or when somebody presses `retry`.
 */
export function lazyPanel<P extends object>(load: () => Promise<ComponentType<P>>, { loading, lost, waits }: LazyOptions<P> = {}): ComponentType<P> {
  let kept: ComponentType<P> | null = null;
  return function Late(props: P) {
    const [Part, setPart] = useState<ComponentType<P> | null>(() => kept);
    const [gone, setGone] = useState(false);
    const [turn, setTurn] = useState(0);

    useEffect(() => {
      if (Part) return;
      let live = true;
      const again = () => {
        setGone(false);
        setTurn((n) => n + 1);
      };
      void loadWithRetry<ComponentType<P> | null>(load, null, waits).then((got) => {
        if (got) kept = got;
        if (!live) return;
        if (got) return setPart(() => got);
        setGone(true);
        window.addEventListener("online", again, { once: true });
      });
      return () => {
        live = false;
        window.removeEventListener("online", again);
      };
    }, [Part, turn]);

    if (Part) return createElement(Part, props);
    if (gone && lost)
      return createElement(lost, {
        ...props,
        retry: () => {
          setGone(false);
          setTurn((n) => n + 1);
        },
      });
    return loading ? createElement(loading, props) : null;
  };
}

/** What to say about something that didn't arrive. */
export const lostWords = (): string => (isOffline() ? "You’re offline. Try again when you’re back." : "That didn’t load. Try again in a moment.");
