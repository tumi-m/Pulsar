"use client";

import { memo, useLayoutEffect, useRef } from "react";
import { usePlayerActions, useTransport } from "./PlayerProvider";

const said = (s: number) =>
  Number.isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00";

/** Where the song is, or how long it is. Ticks 4×/s, so it is on its own. */
export function Clock({ scrub = null, whole = false }: { scrub?: number | null; whole?: boolean }) {
  const { elapsed, duration } = useTransport();
  const at = whole ? duration : scrub !== null ? scrub * duration : elapsed;
  return (
    <span className={`w-[34px] flex-shrink-0 ${whole ? "" : "text-right text-ink"}`} data-clock={whole ? "whole" : "now"}>
      {duration > 0 ? said(at) : "-:--"}
    </span>
  );
}

/** Where it is drawn: a phone's bar's top edge, between a desk's two clocks, or across the whole screen. */
export type ScrubberPlace = "edge" | "inline" | "wide";
const PLACES: Record<ScrubberPlace, { root: string; groove: string }> = {
  edge: { root: "absolute -top-2.5 left-6 right-6 z-10 h-6", groove: "top-[9px] h-[3px]" },
  inline: { root: "relative h-11 min-w-0 flex-1", groove: "top-[20px] h-1" },
  wide: { root: "relative h-9 w-full", groove: "top-[15px] h-[5px]" },
};

/**
 * A real drag target. Compositor only: the fill is a scaleX, the thumb a
 * translateX, written straight to the DOM. A tick glides; a jump back (a skip,
 * a restart, a song going round again) is written with the transition off, so
 * it resets in one frame with no travel (§5.7).
 */
export const Scrubber = memo(function Scrubber({
  scrub,
  setScrub,
  place = "edge",
}: {
  scrub: number | null;
  place?: ScrubberPlace;
  setScrub: (v: number | null) => void;
}) {
  const { progress } = useTransport();
  const { seek } = usePlayerActions();
  const shown = Math.max(0, Math.min(1, scrub ?? progress));
  const scrubbing = scrub !== null;
  const fillRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLSpanElement | null>(null);
  const last = useRef(0);

  useLayoutEffect(() => {
    const jump = scrubbing || shown < last.current;
    last.current = shown;
    for (const [el, value] of [
      [fillRef.current, `scaleX(${shown})`],
      [thumbRef.current, `translateX(${shown * 100}%)`],
    ] as const) {
      if (!el) continue;
      el.style.transition = jump ? "none" : "";
      el.style.transform = value;
    }
  }, [shown, scrubbing]);

  const fractionFrom = (e: React.PointerEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  };
  const look = PLACES[place];

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(shown * 100)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") seek(Math.min(1, progress + 0.05));
        if (e.key === "ArrowLeft") seek(Math.max(0, progress - 0.05));
      }}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        setScrub(fractionFrom(e));
      }}
      onPointerMove={(e) => {
        if (scrubbing) setScrub(fractionFrom(e));
      }}
      onPointerUp={(e) => {
        if (!scrubbing) return;
        seek(fractionFrom(e));
        setScrub(null);
      }}
      onPointerCancel={() => setScrub(null)}
      className={`group cursor-pointer touch-none ${look.root}`}
    >
      <div className={`absolute left-0 right-0 overflow-hidden rounded-full bg-ink/15 ${look.groove}`}>
        <div ref={fillRef} className="np-scrub-fill h-full w-full bg-transport" />
      </div>
      {/* The thumb: on hover, always while dragging, and always where there is room for one. */}
      <span ref={thumbRef} className="np-scrub-thumb-track pointer-events-none absolute inset-x-0 top-0 h-full">
        <span
          className={`absolute left-0 top-1/2 rounded-full bg-cream shadow-peach transition-opacity duration-fast ${
            place === "wide" ? "-ml-[7px] -mt-[7px] h-3.5 w-3.5" : "-ml-1.5 -mt-1.5 h-3 w-3"
          } ${scrubbing || place === "wide" ? "opacity-100" : "opacity-0 [@media(hover:hover)]:group-hover:opacity-100"}`}
        />
      </span>
    </div>
  );
});
