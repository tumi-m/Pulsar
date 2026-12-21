"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/lib/motion";

/** What the machine can do, one line at a time. */
const LINES = [
  "Lyrics for every track",
  "Find the samples behind a song",
  "Playlists on Spotify, Apple and more",
  "Keep your own crates",
  "Music videos and live sets",
  "The Selector finds your vibe",
];
const HOLD_MS = 6000;

/**
 * The readout on the faceplate. It changes line every 6 s with a plain
 * crossfade, only while it is on screen and the tab is visible, and stops
 * after one pass on the line it started with. Under reduced motion it doesn't
 * change at all.
 */
export function FeatureReel() {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLParagraphElement>(null);
  const [i, setI] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (reduced || !el || typeof IntersectionObserver === "undefined") return;
    let step = 0;
    let seen = false;
    const io = new IntersectionObserver(([e]) => (seen = e.isIntersecting));
    io.observe(el);
    const id = setInterval(() => {
      if (!seen || document.hidden) return;
      setI(++step % LINES.length);
      if (step === LINES.length) clearInterval(id);
    }, HOLD_MS);
    return () => {
      clearInterval(id);
      io.disconnect();
    };
  }, [reduced]);

  return (
    <p ref={ref} className="lcd hidden h-9 w-[292px] items-center overflow-hidden px-3 font-mono text-[13px] font-medium md:grid">
      {LINES.map((line, k) => (
        <span
          key={line}
          aria-hidden={k !== i}
          className={`col-start-1 row-start-1 truncate transition-opacity duration-base ease-out ${k === i ? "opacity-100" : "opacity-0"}`}
        >
          {line}
        </span>
      ))}
    </p>
  );
}
