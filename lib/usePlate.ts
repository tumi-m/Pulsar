"use client";

import { useEffect, type RefObject } from "react";

/** Where the navbar's night ends (.site-nav::before). */
const UNDER = 86;

/**
 * A page that opens on open sky (.hero, app/styles/chrome.css) says two things
 * about itself: when its words have come up as far as the navbar
 * (html[data-under]), which then brings some night of its own so they don't
 * show through the keys, and when the sky has gone altogether
 * (html[data-hero-out]).
 */
export function usePlate(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const root = document.documentElement;
    const io = new IntersectionObserver(
      (entries) => root.toggleAttribute("data-hero-out", !entries[entries.length - 1].isIntersecting),
      { rootMargin: "-62px 0px 0px 0px" }
    );
    io.observe(el);
    // Its first words, whole, below where the navbar's night ends.
    const words = el.querySelector("h1:not(.sr-only), h2:not(.sr-only)") ?? el;
    const under = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1];
        root.toggleAttribute("data-under", last.boundingClientRect.top < UNDER);
      },
      { rootMargin: `-${UNDER}px 0px 100000px 0px`, threshold: [0, 0.5, 1] }
    );
    under.observe(words);
    return () => {
      io.disconnect();
      under.disconnect();
      root.removeAttribute("data-hero-out");
      root.removeAttribute("data-under");
    };
  }, [ref]);
}
