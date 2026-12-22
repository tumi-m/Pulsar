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

/** Lettering is fitted to the plate: short titles expanded, long ones condensed. */
export function plateFit(title: string): { fontStretch: string; fontSize: string } {
  const n = title.length;
  if (n <= 9) return { fontStretch: "122%", fontSize: "clamp(40px, 7.4vw, 116px)" };
  if (n <= 18) return { fontStretch: "104%", fontSize: "clamp(32px, 5.4vw, 86px)" };
  if (n <= 32) return { fontStretch: "88%", fontSize: "clamp(28px, 4.6vw, 72px)" };
  return { fontStretch: "74%", fontSize: "clamp(25px, 3.8vw, 58px)" };
}
