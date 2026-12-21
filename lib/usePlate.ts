"use client";

import { useEffect, type RefObject } from "react";

/**
 * A page that starts with a painted plate (.hero-plate, app/styles/chrome.css)
 * says when it has scrolled under the navbar: html[data-hero-out]. The navbar
 * then closes with its own strip of trim, which until then is the plate's.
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
