"use client";

import { useEffect, type RefObject } from "react";

/**
 * A page that opens on open sky (.hero, app/styles/chrome.css) says when that
 * has scrolled away: html[data-hero-out]. The navbar and the search row then
 * bring some night of their own, so what passes under them doesn't show.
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
    return () => {
      io.disconnect();
      root.removeAttribute("data-hero-out");
    };
  }, [ref]);
}
