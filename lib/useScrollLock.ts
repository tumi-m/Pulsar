"use client";

import { useEffect } from "react";
import { handheld } from "@/lib/orbit/page";

/**
 * Locks background page scroll while an overlay is open — fixing the mobile
 * glitch where the page scrolls *behind* a sheet/modal (scroll-bleed) and the
 * body jumps when the sheet closes.
 *
 * - Ref-counted, so stacked overlays (e.g. tracklist → sample page) don't
 *   unlock the page early.
 * - Mobile/tablet only: on desktop (≥1024px) overlays are side panels and the
 *   grid on the other half must stay scrollable, so we leave native scroll be.
 * - Uses the iOS-safe `position: fixed` technique and restores the exact scroll
 *   position on release.
 * - Marks the lock on `<html>` as `data-scroll-locked` (docs/redesign.md §6).
 *   Pinning the body and restoring the offset both move the page, and neither
 *   is the visitor scrolling: the busy flags (`lib/busy.ts`) and the navbar's
 *   hide-on-scroll read this attribute and ignore that movement. So it is set
 *   BEFORE the body is pinned, and removed one animation frame AFTER the
 *   restore — the restore's scroll event is dispatched in that next frame,
 *   before its rAF callbacks, so it still sees the lock.
 * - On a phone the pin waits until the overlay has arrived. Pinning has the
 *   browser lay the page out and draw all of it again, and that landed in the
 *   tap itself: nothing moved until the whole wall had been redrawn behind it.
 *   Until then the page is held by hand: a drag that would reach it is refused
 *   (`hold`). Anything else that could move it, a wheel, a key, a second finger,
 *   a text field, pins it there and then.
 */
const LOCKED = "data-scroll-locked";

let locks = 0;
let savedY = 0;
/** The pending "remove the attribute" frame after a release. */
let unmarkFrame = 0;

function cancelUnmark() {
  if (unmarkFrame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(unmarkFrame);
  unmarkFrame = 0;
}

/** Long enough for any overlay to have arrived (SPRING, lib/motion). */
const ARRIVED_MS = 900;
/** And for a flick inside it to have run out, before the page is touched. */
const QUIET_MS = 250;

let pinned = false;
/** Lets go of a page held by hand. */
let letGo: (() => void) | null = null;

function apply() {
  const html = document.documentElement;
  // A release's pending un-mark must not fire under this new lock.
  cancelUnmark();
  // Mark first: pinning the body below already changes the scroll position.
  if (!html.hasAttribute(LOCKED)) html.setAttribute(LOCKED, "");
  if (handheld()) hold();
  else pin();
}

function pin() {
  letGo?.();
  if (pinned) return;
  pinned = true;
  savedY = window.scrollY;
  const b = document.body;
  b.style.position = "fixed";
  b.style.top = `-${savedY}px`;
  b.style.left = "0";
  b.style.right = "0";
  b.style.width = "100%";
}

/**
 * Whether a drag from `from` has something of its own to move, short of the page.
 * `dx`, `dy`: how far the finger has gone.
 */
export function movesSomething(from: Element | null, dx: number, dy: number): boolean {
  const across = Math.abs(dx) > Math.abs(dy);
  for (let el = from; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (el instanceof HTMLInputElement && el.type === "range") return across;
    const style = getComputedStyle(el);
    if (!/auto|scroll/.test(across ? style.overflowX : style.overflowY)) continue;
    const room = across ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
    if (room <= 1) continue;
    // At its end already, the drag is handed on to whatever is round it, unless it says not to.
    const at = across ? el.scrollLeft : el.scrollTop;
    const left = (across ? dx : dy) > 0 ? at : room - at;
    if (left > 1 || /contain|none/.test(across ? style.overscrollBehaviorX : style.overscrollBehaviorY)) return true;
  }
  return false;
}

const TYPED_IN = "input:not([type=range], [type=checkbox], [type=radio], [type=button]), textarea, select, [contenteditable]";

/** Keep the page where it is without touching it, and pin it once nothing is going on. */
function hold() {
  let x = 0;
  let y = 0;
  let down = false;
  /** This drag would move the page. Settled at its first step, as the browser settles it. */
  let refuse: boolean | null = null;
  let last = 0;
  const began = performance.now();

  const start = (e: TouchEvent) => {
    down = true;
    if (e.touches.length > 1) return pin();
    refuse = null;
    x = e.touches[0].clientX;
    y = e.touches[0].clientY;
  };
  const move = (e: TouchEvent) => {
    if (!e.cancelable || e.touches.length > 1) return;
    const at = e.touches[0];
    refuse ??= !movesSomething(e.target as Element | null, at.clientX - x, at.clientY - y);
    if (refuse) e.preventDefault();
  };
  const end = (e: TouchEvent) => {
    down = e.touches.length > 0;
    last = performance.now();
  };
  const scrolled = () => {
    last = performance.now();
  };
  const key = (e: KeyboardEvent) => {
    if (/^( |PageUp|PageDown|Home|End|Arrow.*)$/.test(e.key)) pin();
  };
  const typing = (e: FocusEvent) => {
    if ((e.target as Element | null)?.matches?.(TYPED_IN)) pin();
  };

  const look = () => {
    const now = performance.now();
    const wait = Math.max(began + ARRIVED_MS - now, last + QUIET_MS - now, down ? QUIET_MS : 0);
    if (wait > 0) timer = setTimeout(look, wait);
    else pin();
  };
  let timer = setTimeout(look, ARRIVED_MS);

  const quietly = { capture: true, passive: true } as const;
  const firmly = { capture: true, passive: false } as const;
  document.addEventListener("touchstart", start, quietly);
  document.addEventListener("touchmove", move, firmly);
  document.addEventListener("touchend", end, quietly);
  document.addEventListener("touchcancel", end, quietly);
  document.addEventListener("scroll", scrolled, quietly);
  document.addEventListener("wheel", pin, quietly);
  document.addEventListener("keydown", key, quietly);
  document.addEventListener("focusin", typing);
  letGo = () => {
    letGo = null;
    clearTimeout(timer);
    document.removeEventListener("touchstart", start, quietly);
    document.removeEventListener("touchmove", move, firmly);
    document.removeEventListener("touchend", end, quietly);
    document.removeEventListener("touchcancel", end, quietly);
    document.removeEventListener("scroll", scrolled, quietly);
    document.removeEventListener("wheel", pin, quietly);
    document.removeEventListener("keydown", key, quietly);
    document.removeEventListener("focusin", typing);
  };
  // One that opens with its cursor already in a field (the Selector).
  if (document.activeElement?.matches(TYPED_IN)) pin();
}

function release() {
  letGo?.();
  if (pinned) unpin();

  // Keep the mark through the frame that delivers the restore's scroll event.
  cancelUnmark();
  const unmark = () => {
    unmarkFrame = 0;
    if (locks === 0) document.documentElement.removeAttribute(LOCKED);
  };
  if (typeof requestAnimationFrame === "function") unmarkFrame = requestAnimationFrame(unmark);
  else unmark();
}

function unpin() {
  pinned = false;
  const b = document.body;
  b.style.position = "";
  b.style.top = "";
  b.style.left = "";
  b.style.right = "";
  b.style.width = "";
  // The app sets `scroll-behavior: smooth` globally, which this inherited:
  // restoring the position became a ~500ms animation that anything else
  // touching the scroller could cut short. Measured on the built app, closing
  // a sheet from 840px left the feed at 209px — you lost your place every
  // time. Restoring a saved offset is a correction, not a journey; it has to
  // be instant.
  const html = document.documentElement;
  const previous = html.style.scrollBehavior;
  html.style.scrollBehavior = "auto";
  window.scrollTo(0, savedY);
  html.style.scrollBehavior = previous;
}

export function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active || typeof window === "undefined") return;
    // Desktop overlays are side panels — keep the page scrollable.
    if (window.matchMedia("(min-width: 1024px)").matches) return;
    if (locks === 0) apply();
    locks++;
    let released = false;
    return () => {
      // Every unmount path runs this once; a second call must not steal
      // another overlay's lock.
      if (released) return;
      released = true;
      locks = Math.max(0, locks - 1);
      if (locks === 0) release();
    };
  }, [active]);
}
