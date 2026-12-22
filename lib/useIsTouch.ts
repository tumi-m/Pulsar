"use client";

import { useSyncExternalStore } from "react";

/**
 * True on devices with no hover (phones/tablets).
 *
 * Controls that only appear on hover are unreachable on touch: Motion's hover
 * gesture filters out touch pointers, and CSS `group-hover` never fires.
 * Components use this to render those controls permanently instead, so actions
 * like favourite / add-to-crate / remove are actually usable on a phone.
 *
 * One shared store for the whole app: every tile on the grid asks, and each
 * used to create its own MediaQueryList, listener and state. Now there is one
 * `matchMedia("(hover: none)")` and one `change` listener however many hooks
 * are mounted; it is attached by the first subscriber and removed with the
 * last.
 *
 * The server snapshot is `false`, so server HTML and the hydrating render
 * agree; React then re-renders with the real value. A component mounted after
 * hydration reads the real value on its first render, with no flash.
 */

const QUERY = "(hover: none)";

let mql: MediaQueryList | null = null;
const subscribers = new Set<() => void>();

function query(): MediaQueryList | null {
  if (mql) return mql;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  mql = window.matchMedia(QUERY);
  return mql;
}

function onChange() {
  subscribers.forEach((fn) => fn());
}

function listen(list: MediaQueryList, on: boolean) {
  // Safari < 14 has only the deprecated addListener/removeListener.
  if (typeof list.addEventListener === "function") {
    if (on) list.addEventListener("change", onChange);
    else list.removeEventListener("change", onChange);
  } else if (on) list.addListener(onChange);
  else list.removeListener(onChange);
}

function subscribe(cb: () => void): () => void {
  subscribers.add(cb);
  const list = subscribers.size === 1 ? query() : null;
  if (list) listen(list, true);
  return () => {
    subscribers.delete(cb);
    if (subscribers.size === 0 && mql) {
      listen(mql, false);
      // Re-query on the next subscription rather than holding a list nobody
      // listens to.
      mql = null;
    }
  };
}

function getSnapshot(): boolean {
  return query()?.matches ?? false;
}

function getServerSnapshot(): boolean {
  return false;
}

export function useIsTouch(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
