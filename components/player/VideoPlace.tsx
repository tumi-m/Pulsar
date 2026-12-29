"use client";

import { useLayoutEffect, useRef } from "react";

/**
 * A place for YouTube's own picture (lib/connect/youtube.ts). It has to be seen
 * for as long as it plays, with nothing on top of it, so where a sleeve has the
 * middle of the screen it gives it up. In the full-screen player, what comes up
 * over the page stops short of `--video-b`, where the picture ends.
 */
export function VideoPlace({ className }: { className: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const page = el.closest<HTMLElement>(".np-full-page");
    const html = document.documentElement;
    let here = true;
    const watch = new ResizeObserver(() => page && html.style.setProperty("--video-b", `${Math.round(el.getBoundingClientRect().bottom - page.getBoundingClientRect().top)}px`));
    if (page) {
      watch.observe(page);
      watch.observe(el);
    }
    void import("@/lib/connect").then((m) => here && m.setVideoSlot(el));
    return () => {
      here = false;
      watch.disconnect();
      if (page) html.style.removeProperty("--video-b");
      void import("@/lib/connect").then((m) => m.setVideoSlot(null, el));
    };
  }, []);
  return <div ref={ref} className={className} />;
}
