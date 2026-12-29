"use client";

import { memo } from "react";
import { Loader2, Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { usePlayerActions, usePlayerState } from "./PlayerProvider";
import { playSfx } from "@/lib/sfx";

/**
 * The transport's key bank: ⏮ ▶ ⏭ (docs/redesign.md §5.4).
 *
 * All three keys are always rendered, so nothing shifts when a list runs out.
 * ▶ is the one cream key; ⏮ and ⏭ are quiet. A key that can't act right
 * now is dimmed, with `aria-disabled="true"` — never the `disabled`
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

export type TransportVariant = "bar" | "barPhone" | "mini" | "full";

interface Look {
  /** The bank: the space between the keys. */
  bank: string;
  side: string;
  main: string;
  sideIcon: number;
  mainIcon: number;
}

const LOOKS: Record<TransportVariant, Look> = {
  // Desktop bar: [⏮ 44][▶ 52][⏭ 44].
  bar: { bank: "gap-1.5", side: "h-11 w-11", main: "h-[52px] w-[52px]", sideIcon: 18, mainIcon: 21 },
  // Phone bar: [⏮ 36×44][▶ 48][⏭ 36×44]; the sides get 44 px hit areas.
  barPhone: { bank: "gap-1", side: "h-11 w-9", main: "h-12 w-12", sideIcon: 17, mainIcon: 20 },
  // The whole screen of a phone: [⏮ 60][▶ 76][⏭ 60].
  full: { bank: "gap-5 max-[349px]:gap-3", side: "h-[60px] w-[60px]", main: "h-[76px] w-[76px]", sideIcon: 28, mainIcon: 32 },
  // MiniPlayer: [⏮ 36×40][▶ 40][⏭ 36×40], 44 px hit areas.
  mini: { bank: "gap-2", side: "h-10 w-9", main: "h-10 w-10", sideIcon: 16, mainIcon: 17 },
};

/* Drawn in app/styles/player.css. */
const SIDE = "tk-key tk-key-side press-key flex flex-shrink-0 items-center justify-center rounded-full";
const MAIN = "tk-key tk-key-main press-key flex flex-shrink-0 items-center justify-center rounded-full";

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
  // A record called off while it loaded is waiting to be asked for again.
  const asleep = current !== null && !hasAudio && !loading && error === null;
  // While a preview is looked up there is nothing to pause, only the wait to
  // call off: `toggle` does that, and the key says so.
  const looking = current !== null && loading && !hasAudio;

  const desktop = variant === "bar";
  const mainLabel = retry
    ? "Retry"
    : looking
      ? "Cancel"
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
        className={`${SIDE} ${look.side}`}
      >
        <SkipBack size={look.sideIcon} fill="currentColor" aria-hidden />
      </button>

      <button
        type="button"
        onClick={press(current !== null, (retry || asleep) && current ? () => play(current) : toggle)}
        aria-label={mainLabel}
        aria-disabled={current !== null ? undefined : "true"}
        className={`${MAIN} ${look.main}`}
      >
        {loading ? (
          <>
            <Loader2 size={look.mainIcon} className="animate-spin" aria-hidden />
            {looking && <span className="tk-stop" aria-hidden />}
          </>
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
        className={`${SIDE} ${look.side}`}
      >
        <SkipForward size={look.sideIcon} fill="currentColor" aria-hidden />
      </button>
    </div>
  );
});
