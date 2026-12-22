"use client";

import { useEffect } from "react";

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

function apply() {
  const html = document.documentElement;
  // A release's pending un-mark must not fire under this new lock.
  cancelUnmark();
  // Mark first: pinning the body below already changes the scroll position.
  if (!html.hasAttribute(LOCKED)) html.setAttribute(LOCKED, "");
  savedY = window.scrollY;
  const b = document.body;
  b.style.position = "fixed";
  b.style.top = `-${savedY}px`;
  b.style.left = "0";
  b.style.right = "0";
  b.style.width = "100%";
}

function release() {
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

  // Keep the mark through the frame that delivers the restore's scroll event.
  cancelUnmark();
  const unmark = () => {
    unmarkFrame = 0;
    if (locks === 0) html.removeAttribute(LOCKED);
  };
  if (typeof requestAnimationFrame === "function") unmarkFrame = requestAnimationFrame(unmark);
  else unmark();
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
