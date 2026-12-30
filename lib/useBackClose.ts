"use client";

import { useEffect, useRef } from "react";

/**
 * Closes an overlay with the Android hardware Back button (and the browser's
 * back gesture) instead of navigating away from the site, or with the Escape
 * key — the standard keyboard dismissal desktop users expect.
 *
 * Pushes a history entry when the overlay opens and closes it on `popstate`.
 * When the overlay is dismissed some other way (a close button, the scrim) the
 * pushed entry is popped back off so Back doesn't have to be pressed twice.
 *
 * Overlays stack — the tracklist opens over a release, which opens over the
 * grid — and only the TOP one may react. Each instance used to listen for
 * itself, which broke stacking two ways:
 *
 *  - Closing the inner overlay with its button called history.back(); the
 *    resulting popstate reached the OUTER overlay's still-attached listener,
 *    which closed as well. One tap on ✕ closed both.
 *  - Every instance listened for Escape on `window`. stopPropagation() can't
 *    stop other listeners on the same target, so one Escape closed the lot.
 *
 * Now there is one popstate and one keydown listener for the whole app, and
 * they act on the top of a stack. The history.back() a button-close issues is
 * counted and swallowed, so it can't be mistaken for the user pressing Back.
 *
 * And one overlay often opens as another shuts: a record from the crate, the
 * Selector from the crate's menu. history.back() lands later, so it took the
 * new one's entry as well as the old one's, and Back with the record open left
 * the site. So an entry isn't given up at once: whoever opens in the same
 * moment has it, and whoever opens while one is on its way out waits for it.
 */

interface Entry {
  id: number;
  close: (byBack: boolean) => void;
  /** Set when the user pressed Back for this overlay (its entry is already gone). */
  popped: boolean;
  /** Its entry is in the history. */
  pushed: boolean;
  /** The address under it, when it has one of its own. */
  under?: string;
}

const stack: Entry[] = [];
let nextId = 0;
/** history.back() calls we issued ourselves, whose popstate must be ignored. */
let selfPops = 0;
/** The entry of one that has just shut, until everything in the same change has opened: next door may want it. */
let spare: Entry | null = null;
/** Waiting for the history to be where they can add to it. */
const waiting = new Set<() => void>();
let installed = false;

const marked = (): number | undefined => window.history.state?.pulsarOverlay;
const here = () => window.location.pathname + window.location.search;

/**
 * An entry is still being given up. As it goes the browser puts the page back
 * where it was scrolled to under it, so whoever wants it somewhere else waits.
 */
export const historyBusy = () => selfPops > 0 || spare !== null;

function settled() {
  if (selfPops > 0) return;
  const all = [...waiting];
  waiting.clear();
  all.forEach((go) => go());
}

function giveUp(entry: Entry) {
  if (marked() !== entry.id) return;
  selfPops += 1;
  window.history.back();
}

function enter(entry: Entry, at?: string) {
  const left = spare;
  if (left && marked() === left.id) {
    spare = null;
    entry.under = left.under;
    window.history.replaceState({ pulsarOverlay: entry.id }, "", at ?? entry.under);
  } else {
    // Come in by that address, the page under it is the page without it.
    if (at && here() === at) window.history.replaceState({}, "", window.location.pathname);
    if (at) entry.under = here();
    // Marked with our id so we can tell our own entry from real navigation.
    window.history.pushState({ pulsarOverlay: entry.id }, "", at);
  }
  entry.pushed = true;
}

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("popstate", () => {
    if (selfPops > 0) {
      selfPops -= 1;
      settled();
      return;
    }
    const top = stack[stack.length - 1];
    if (!top) return;
    top.popped = true;
    top.close(true);
  });
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const top = stack[stack.length - 1];
    if (!top) return;
    e.stopPropagation();
    top.close(false);
  });
}

/**
 * `address`: where this overlay can be come back to. It is the page's own path
 * with a question after it, so a reload or a copied address opens it again.
 * `onClose` is told whether it was Back, which has used the entry up.
 */
export function useBackClose(active: boolean, onClose: (byBack: boolean) => void, address?: string) {
  const entryRef = useRef<Entry | null>(null);
  const addressRef = useRef(address);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!active || typeof window === "undefined") return;
    install();

    const entry: Entry = { id: ++nextId, close: (byBack) => closeRef.current(byBack), popped: false, pushed: false };
    stack.push(entry);
    entryRef.current = entry;
    const go = () => {
      waiting.delete(go);
      if (!entry.pushed) enter(entry, addressRef.current);
    };
    if (selfPops > 0) {
      waiting.add(go);
      // A popstate that never comes mustn't cost them their Back.
      setTimeout(() => waiting.has(go) && go(), 250);
    } else go();

    return () => {
      const i = stack.indexOf(entry);
      if (i !== -1) stack.splice(i, 1);
      waiting.delete(go);
      // Closed by a button/scrim rather than Back — remove the entry we added,
      // and make sure the popstate that causes isn't read as a Back press.
      if (!entry.popped && entry.pushed && marked() === entry.id) {
        spare = entry;
        queueMicrotask(() => {
          if (spare !== entry) return;
          spare = null;
          giveUp(entry);
        });
      }
    };
  }, [active]);

  // Something else is in it now, in the same place in the history.
  useEffect(() => {
    if (addressRef.current === address) return;
    addressRef.current = address;
    const id = entryRef.current?.id;
    if (address && id && marked() === id) window.history.replaceState({ pulsarOverlay: id }, "", address);
  }, [address]);
}

/**
 * Run `go` once a panel that is being closed has given up its history entry. Closing a panel pops it
 * with history.back() (above), and a navigation or another panel's
 * entry pushed before that lands would be the one popped.
 */
export function afterClose(go: () => void) {
  let ran = false;
  const once = () => {
    if (ran) return;
    ran = true;
    window.removeEventListener("popstate", once);
    go();
  };
  window.addEventListener("popstate", once);
  setTimeout(once, 250);
}
