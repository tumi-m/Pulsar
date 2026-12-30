"use client";

import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { AnimatePresence, motion } from "motion/react";
import { RadioTower, Repeat1, Shuffle, X } from "lucide-react";
import { DUR, EASE, SPRING, fadeUp, useReducedMotion } from "@/lib/motion";
import { said, type Upcoming } from "@/lib/queue";
import { playSfx } from "@/lib/sfx";
import { startStation, useStation } from "@/lib/station/store";
import type { Release } from "@/lib/types";
import { Artwork } from "../Artwork";
import { Disc } from "./Disc";
import { usePlayerActions, usePlayerState } from "./PlayerProvider";

/**
 * What is coming, over the bar: press one to go straight to it, or take it out.
 * It is worked out by the rules ⏭ goes by, so it is never wrong about them.
 */
export function QueuePanel({ onClose, opener, focus, place }: { onClose: () => void; opener: RefObject<HTMLElement | null>; focus: boolean; place: "bar" | "page" }) {
  const { current, playing, queue, shuffle, mode } = usePlayerState();
  const actions = usePlayerActions();
  const station = useStation();
  const reduced = useReducedMotion();
  const root = useRef<HTMLDivElement>(null);
  const onStation = queue?.source === "station";

  // Read off the player whenever anything that decides it has changed.
  const { list, more, pick } = useMemo(
    () => actions.coming(40),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [actions, current, queue, shuffle, mode]
  );

  // Focus goes back as it closes, not once it has faded: by then it is nowhere.
  const leave = () => {
    if (root.current?.contains(document.activeElement)) opener.current?.focus();
    onClose();
  };

  // Before it is painted: with an effect of the later kind it was on the screen for a moment without hearing Escape.
  useLayoutEffect(() => {
    const el = root.current;
    const from = opener.current;
    if (focus) el?.querySelector<HTMLElement>("button")?.focus();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!el?.contains(t) && !from?.contains(t) && !(t as Element).closest?.("[data-transport], [data-queue-key], [data-bar-scrim]")) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && leave();
    // On the full screen, Escape and Back belong to what this is over (FullPlayer):
    // answered here as well, one press put both away.
    if (place === "page") {
      return () => {
        if (el?.contains(document.activeElement)) from?.focus();
      };
    }
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
    // Once: `onClose` only sets state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!current || !queue) return null;

  // Two of one record keep their own rows.
  const times = new Map<string, number>();
  const keyOf = (u: Upcoming) => {
    const n = times.get(u.release.id) ?? 0;
    times.set(u.release.id, n + 1);
    return `${u.release.id}/${n}`;
  };

  return (
    <motion.div
      ref={root}
      role="group"
      aria-label="Up next"
      variants={fadeUp(reduced, 8)}
      initial="hidden"
      animate="show"
      exit="exit"
      className={`np-menu np-queue flex flex-col ${place === "page" ? "np-full-over" : "absolute bottom-full right-0 mb-[calc(10px+var(--well-h,0px))] max-h-[min(560px,calc(100dvh-var(--player-h,0px)-var(--well-h,0px)-72px))] w-[400px]"}`}
    >
      <div className="flex-shrink-0 px-5 pb-3 pt-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-wide text-[21px] font-light leading-tight">Up next</h2>
            <p className="mt-0.5 truncate text-[14px] text-ink/70">
              {onStation ? `A station from ${queue.label}` : queue.source === "single" ? "Just the one record" : queue.source === "search" ? `From the ${said(queue.label).replace(/^S/, "s")}` : `From ${said(queue.label)}`}
            </p>
          </div>
          <button type="button" onClick={leave} aria-label="Close" className="panel-key -mr-2 -mt-1.5">
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {!onStation && (
            <button type="button" aria-pressed={shuffle} onClick={() => (playSfx("key"), actions.toggleShuffle())} className="np-switch press-key">
              <Shuffle size={15} aria-hidden />
              Shuffle
            </button>
          )}
          <button
            type="button"
            aria-pressed={mode === "loop"}
            onClick={() => (playSfx("key"), actions.setMode(mode === "loop" ? "cont" : "loop"))}
            className="np-switch press-key"
          >
            <Repeat1 size={16} aria-hidden />
            Repeat this one
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pb-3">
        <div className="np-row" aria-current="true">
          <RowArt release={current} playing={playing} on />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-medium leading-snug">{current.title}</span>
            <span className="block truncate text-[13.5px] text-peach">
              {mode === "loop" ? "On now, until you move on" : "On now"}
            </span>
          </span>
        </div>

        <ol>
          <AnimatePresence initial={false}>
            {list.map((u) => (
              <motion.li
                key={keyOf(u)}
                layout={reduced ? false : "position"}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, transition: { duration: DUR.instant, ease: EASE.out } }}
                transition={SPRING}
                className="np-row"
              >
                <button type="button" onClick={() => (playSfx("key"), actions.skipTo(u))} aria-label={`Play ${u.release.title} by ${u.release.artist} now`} className="press-surface flex min-w-0 flex-1 items-center gap-3 rounded-[14px] text-left">
                  <RowArt release={u.release} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-medium leading-snug">{u.release.title}</span>
                    {/* Why it is coming is worth a second line; an artist's name isn't. */}
                    <span className={`block text-[13.5px] leading-snug text-ink/70 ${onStation ? "line-clamp-2" : "truncate"}`}>
                      {u.release.artist}
                      {u.asked ? <span className="text-aqua">, your pick</span> : onStation && station.why[u.release.id] ? `. ${station.why[u.release.id]}` : null}
                    </span>
                  </span>
                </button>
                <button type="button" onClick={() => actions.dropNext(u)} aria-label={`Take ${u.release.title} out`} title="Take it out" className="np-util press-key flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full">
                  <X size={16} aria-hidden />
                </button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ol>

        <p className="px-2.5 pt-2 text-[14px] leading-relaxed text-ink/70">
          {pick
            ? `${list.length ? "Then" : "Next is"} a shuffle pick, from what you tend to like.`
            : more
              ? `And ${more.toLocaleString("en-GB")} more after that.`
              : list.length
                ? "Then it stops."
                : onStation
                  ? station.state === "lost"
                    ? "Nobody answered about what comes next. It will ask again."
                    : "Choosing what comes next."
                  : "Nothing after this. Press the queue key on any record to line it up."}
        </p>
        {!onStation && !pick && !more && !list.length && (
          <button type="button" onClick={() => startStation(current, actions)} className="deck-key press-key ml-2.5 mt-3 flex h-11 items-center gap-2 px-4 text-[14px] font-medium">
            <RadioTower size={16} aria-hidden />
            Let a station carry on
          </button>
        )}
      </div>
    </motion.div>
  );
}

function RowArt({ release, playing = false, on = false }: { release: Release; playing?: boolean; on?: boolean }) {
  return (
    <span className="np-art" data-out={(on && playing) || undefined}>
      {on && <Disc playing={playing} />}
      <span className="np-cover">
        <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} sizes="48px" />
      </span>
    </span>
  );
}
