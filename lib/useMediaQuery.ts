"use client";

import { useSyncExternalStore } from "react";

/**
 * A media query as a value, through one shared store per query.
 *
 * Every hook that asks the same question shares one `MediaQueryList` and one
 * `change` listener, attached by its first subscriber and removed with its
 * last. A panel that picks its shell by breakpoint (`ResponsivePanel` in
 * components/ui/Sheet.tsx) is rendered by the album sheet, the crate, Samples
 * and more, all mounted for the whole visit; each used to make its own list
 * and its own state.
 *
 * The server snapshot is `false`, so server HTML and the hydrating render
 * agree; React re-renders with the real value straight after hydration. A
 * component mounted later reads the real value on its first render, with no
 * flash. Write queries so that `false` is the safe, mobile-first answer
 * (`(min-width: 1024px)`, not `(max-width: 1023px)`).
 *
 * The value is a primitive boolean, so `useSyncExternalStore` compares it with
 * `Object.is` and a component re-renders only when the answer flips.
 */

/** The app's one desktop breakpoint (Tailwind `lg`). useDialog and useScrollLock use the same. */
export const LG_QUERY = "(min-width: 1024px)";

interface Store {
  list: MediaQueryList | null;
  subscribers: Set<() => void>;
  notify: () => void;
  /** Stable per query: a new function each render would make React resubscribe each render. */
  subscribe: (cb: () => void) => () => void;
  getSnapshot: () => boolean;
}

const stores = new Map<string, Store>();

function listen(l: MediaQueryList, fn: () => void, on: boolean) {
  // Safari < 14 has only the deprecated addListener/removeListener.
  if (typeof l.addEventListener === "function") {
    if (on) l.addEventListener("change", fn);
    else l.removeEventListener("change", fn);
  } else if (on) l.addListener(fn);
  else l.removeListener(fn);
}

function store(query: string): Store {
  const found = stores.get(query);
  if (found) return found;

  const s: Store = {
    list: null,
    subscribers: new Set(),
    notify: () => s.subscribers.forEach((fn) => fn()),
    subscribe(cb) {
      s.subscribers.add(cb);
      if (s.subscribers.size === 1) {
        const l = mediaList(s, query);
        if (l) listen(l, s.notify, true);
      }
      return () => {
        s.subscribers.delete(cb);
        if (s.subscribers.size === 0 && s.list) {
          listen(s.list, s.notify, false);
          // Re-query on the next subscription rather than hold a list nobody hears.
          s.list = null;
        }
      };
    },
    getSnapshot: () => mediaList(s, query)?.matches ?? false,
  };
  stores.set(query, s);
  return s;
}

/** The query's list, made on first use. Null where there is no matchMedia. */
function mediaList(s: Store, query: string): MediaQueryList | null {
  if (s.list) return s.list;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  s.list = window.matchMedia(query);
  return s.list;
}

const serverSnapshot = () => false;

/** Live `matchMedia(query).matches`; `false` on the server and while hydrating. */
export function useMediaQuery(query: string): boolean {
  const s = store(query);
  return useSyncExternalStore(s.subscribe, s.getSnapshot, serverSnapshot);
}

/** At or above the `lg` breakpoint: side panels rather than bottom sheets. */
export function useIsDesktop(): boolean {
  return useMediaQuery(LG_QUERY);
}

/** Test seam: drop every list and listener, so a test can swap `matchMedia`. */
export function __resetMediaQueries() {
  stores.forEach((s) => {
    if (s.list) listen(s.list, s.notify, false);
    s.list = null;
    s.subscribers.clear();
  });
  stores.clear();
}
