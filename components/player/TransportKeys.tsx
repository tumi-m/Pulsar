"use client";

import { memo } from "react";
import { Loader2, Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { usePlayerActions, usePlayerState } from "./PlayerProvider";
import { playSfx } from "@/lib/sfx";

/**
 * The transport's key bank: ⏮ ▶ ⏭ (docs/redesign.md §5.4).
 *
 * All three keys are always rendered, so nothing shifts when a list runs out.
 * ▶ is the one orange key; ⏮ and ⏭ are graphite. A key that can't act right
 * now is unlit grey with `aria-disabled="true"` — never the `disabled`
 * attribute, which would drop keyboard focus the moment the last record of a
 * list started playing.
 *
 * The labels are "Previous track" and "Next track": neither contains "Play"
 * nor "skip", which the e2e suite's `[aria-label*="Play" i]` and `/skip/i`
 * selectors already mean other things by.
 *
 * Reads the player's state and actions itself and is memoised, so the bar's
 * 4×/s transport tick never re-renders it.
 *
 * The bar imports this statically (it is small): the frame the bar slides in
 * on can always pause what it is playing, however slow the network. Nothing
 * here may import NowPlayingTitle — that block, and the MiniPlayer's deck
 * built on it, stay in the lazy "transport" chunk.
 */

export type TransportVariant = "bar" | "barPhone" | "mini";

interface Look {
  /** The bank: gap, and the tray on desktop. */
  bank: string;
  side: string;
  main: string;
  sideIcon: number;
  mainIcon: number;
  radius: string;
}

const LOOKS: Record<TransportVariant, Look> = {
  // Desktop bar: [⏮ 44][▶ 56×48][⏭ 44] in a recessed tray.
  bar: { bank: "tk-tray gap-1.5", side: "h-11 w-11", main: "h-12 w-14", sideIcon: 17, mainIcon: 20, radius: "rounded-[10px]" },
  // Phone bar: [⏮ 40×44][▶ 52×48][⏭ 40×44]; the sides get 44 px hit areas.
  barPhone: { bank: "gap-1.5", side: "h-11 w-10", main: "h-12 w-[52px]", sideIcon: 16, mainIcon: 20, radius: "rounded-[10px]" },
  // MiniPlayer: [⏮ 36×40][▶ 44×40][⏭ 36×40], 44 px hit areas.
  mini: { bank: "gap-2", side: "h-10 w-9", main: "h-10 w-11", sideIcon: 15, mainIcon: 17, radius: "rounded-[10px]" },
};

const GRAPHITE =
  "tk-key tk-key-graphite press-key flex flex-shrink-0 items-center justify-center border border-chrome-700/70 bg-deck-600 shadow-key aria-disabled:border-chrome-700/40 aria-disabled:bg-deck-700 aria-disabled:text-ink-600 text-ink";
const ORANGE =
  "tk-key tk-key-main press-key flex flex-shrink-0 items-center justify-center border border-[#b84516] bg-transport text-deck shadow-key aria-disabled:border-chrome-700/60 aria-disabled:bg-deck-600 aria-disabled:bg-none aria-disabled:text-ink-600";

export interface TransportKeysProps {
  variant?: TransportVariant;
  className?: string;
}

export const TransportKeys = memo(function TransportKeys({ variant = "bar", className = "" }: TransportKeysProps) {
  const { current, playing, loading, hasAudio, error, queue } = usePlayerState();
  const { next, previous, toggle, play } = usePlayerActions();
  const look = LOOKS[variant];

  // ⏮ is lit whenever a track is loaded (it restarts or goes back); ⏭ only
  // when there is something next. An error leaves both lit (§5.9).
  const canPrev = current !== null && (queue?.canPrev ?? true);
  const canNext = current !== null && Boolean(queue?.canNext);
  // A failed preview turns ▶ into Retry, in place: the status line says what
  // went wrong, and the bar's height never changes for it.
  const retry = current !== null && error !== null && !loading;
  // Lit while a preview loads (it carries the spinner), but a press then has
  // nothing to toggle yet.
  const mainLit = current !== null && (retry || hasAudio || loading);
  const mainActs = current !== null && (retry || hasAudio);

  const desktop = variant === "bar";
  const mainLabel = retry
    ? "Retry"
    : playing
      ? variant === "mini" && current
        ? `Pause ${current.title}`
        : "Pause"
      : variant === "mini" && current
        ? `Play ${current.title}`
        : "Play";

  // The keys click when interface sounds are on (lib/sfx), and only when they act.
  const press = (lit: boolean, act: () => void) => () => {
    if (!lit) return;
    playSfx("key");
    act();
  };

  return (
    <div className={`flex flex-shrink-0 items-center ${look.bank} ${className}`} data-transport={variant}>
      <button
        type="button"
        onClick={press(canPrev, previous)}
        aria-label="Previous track"
        aria-keyshortcuts="Shift+P"
        aria-disabled={canPrev ? undefined : "true"}
        title={desktop ? "Previous track (Shift+P)" : undefined}
        className={`${GRAPHITE} ${look.side} ${look.radius}`}
      >
        <SkipBack size={look.sideIcon} fill="currentColor" aria-hidden />
      </button>

      <button
        type="button"
        onClick={press(mainActs, retry && current ? () => play(current) : toggle)}
        aria-label={mainLabel}
        aria-disabled={mainLit ? undefined : "true"}
        className={`${ORANGE} ${look.main} ${variant === "mini" ? look.radius : "rounded-[12px]"}`}
      >
        {loading ? (
          <Loader2 size={look.mainIcon} className="animate-spin" aria-hidden />
        ) : retry ? (
          <RotateCcw size={look.mainIcon - 2} strokeWidth={2.5} aria-hidden />
        ) : playing ? (
          <Pause size={look.mainIcon} fill="currentColor" aria-hidden />
        ) : (
          <Play size={look.mainIcon} className="ml-0.5" fill="currentColor" aria-hidden />
        )}
      </button>

      <button
        type="button"
        onClick={press(canNext, next)}
        aria-label="Next track"
        aria-keyshortcuts="Shift+N"
        aria-disabled={canNext ? undefined : "true"}
        title={desktop ? "Next track (Shift+N)" : undefined}
        className={`${GRAPHITE} ${look.side} ${look.radius}`}
      >
        <SkipForward size={look.sideIcon} fill="currentColor" aria-hidden />
      </button>
    </div>
  );
});
