"use client";

import { useEffect } from "react";

/** Partly out of a shelf that snaps. The least it could move is undone by the snapping: it has to go where it would snap. */
function cutOff(el: HTMLElement): boolean {
  for (let list = el.parentElement; list; list = list.parentElement) {
    if (list.scrollWidth <= list.clientWidth + 1 || getComputedStyle(list).scrollSnapType === "none") continue;
    const [at, of] = [el.getBoundingClientRect(), list.getBoundingClientRect()];
    return at.left < of.left - 1 || at.right > of.right + 1;
  }
  return false;
}

/**
 * Whoever goes by the Tab key sees all of what they land on. A browser leaves
 * a list that scrolls sideways where it is if any of the next thing shows, and
 * a sliver of a sleeve counts as showing.
 */
export function useTabStops() {
  useEffect(() => {
    let tabbed = false;
    const down = (e: KeyboardEvent) => {
      tabbed = e.key === "Tab";
    };
    const pressed = () => {
      tabbed = false;
    };
    const land = (e: FocusEvent) => {
      const el = e.target;
      if (!tabbed || !(el instanceof HTMLElement)) return;
      // After whoever else is moving things for the same focus.
      requestAnimationFrame(() => {
        if (document.activeElement === el) el.scrollIntoView?.({ block: "nearest", inline: cutOff(el) ? "start" : "nearest", behavior: "instant" });
      });
    };
    document.addEventListener("keydown", down, true);
    document.addEventListener("pointerdown", pressed, true);
    document.addEventListener("focusin", land);
    return () => {
      document.removeEventListener("keydown", down, true);
      document.removeEventListener("pointerdown", pressed, true);
      document.removeEventListener("focusin", land);
    };
  }, []);
}
