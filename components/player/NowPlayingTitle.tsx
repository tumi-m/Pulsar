"use client";

import { memo, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, motion, type Variants } from "motion/react";
import { Artwork } from "../Artwork";
import { Disc } from "./Disc";
import { RadioTower, Shuffle } from "lucide-react";
import { usePlayerActions, usePlayerState, useTransport, type PlayerState } from "./PlayerProvider";
import { TransportKeys } from "./TransportKeys";
import { useSong } from "@/lib/heard";
import { lower } from "@/lib/lower";
import { swap, useReducedMotion, type SwapDir } from "@/lib/motion";
import { useStation } from "@/lib/station/store";

/**
 * The now-playing title block — artwork, title and a status line — shared by
 * the bar and the MiniPlayer (docs/redesign.md §5.7).
 *
 * A skip swaps it in place: `AnimatePresence mode="popLayout"` keyed by the
 * track, inside a fixed-size clip, so the old title leaves while the new one
 * arrives and nothing around it moves. Next slides out to the left (−12 px)
 * and in from the right (+12 px); previous mirrors it; a tap elsewhere or an
 * auto-advance crossfades in place. A press mid-swap re-targets from wherever
 * the title is; nothing queues up. Under reduced motion it is an opacity
 * change at DUR.instant, and in a hidden tab nothing animates at all.
 *
 * The second line is status when there is any — an error, "No preview —
 * skipped N" — and otherwise the artist (or the caller's `meta`). It replaces
 * the artist rather than adding a line, so the bar's height, and with it
 * --player-h, never changes on a skip.
 *
 * An sr-only `role="status"` says "Now playing {title} by {artist}" after a
 * next, previous or auto-advance — not on pause, and not on a tap (the
 * listener chose that record and is looking at it).
 */

/** Which way the swap travels for a move. */
export function swapDirFor(move: PlayerState["lastMove"]): SwapDir {
  return move === "next" ? 1 : move === "prev" ? -1 : 0;
}

/** What the live region says, derived from state: it changes only on a move to another record. */
export function announcementFor(s: Pick<PlayerState, "current" | "lastMove">): string {
  const moved = s.lastMove === "next" || s.lastMove === "prev" || s.lastMove === "auto";
  return moved && s.current ? `Now playing ${s.current.title} by ${s.current.artist}` : "";
}

/** No travel and no fade: a tab nobody is looking at swaps instantly. */
const STILL: Variants = {
  hidden: { opacity: 1 },
  show: { opacity: 1, transition: { type: false } },
  exit: { opacity: 0, transition: { type: false } },
};

export interface NowPlayingTitleProps {
  size?: "bar" | "mini";
  /** A layer over the artwork's foot (the bar's level meter, below lg). */
  artOverlay?: ReactNode;
  /** SHUF / CONT marks before the artist, where there is no LCD lamp (phone). */
  marks?: boolean;
  /** Replaces the artist line when there is no status to show (the MiniPlayer's LCD time). */
  meta?: ReactNode;
  /** Own the sr-only live region. One per page: the bar has it, the MiniPlayer doesn't. */
  announce?: boolean;
  className?: string;
}

export const NowPlayingTitle = memo(function NowPlayingTitle({
  size = "bar",
  artOverlay,
  marks = false,
  meta,
  announce = true,
  className = "",
}: NowPlayingTitleProps) {
  const state = usePlayerState();
  const { current, playing, lastMove, error, skipNote, loading, shuffle, queue } = state;
  const reduced = useReducedMotion();
  const dir = swapDirFor(lastMove);
  // Read at the render a skip causes, which is when it matters.
  const hiddenTab = typeof document !== "undefined" && document.hidden;
  const variants = hiddenTab ? STILL : swap(reduced, dir);
  const station = useStation();
  // On a station, what this has to do with the one before it.
  const onStation = queue?.source === "station";
  const why = onStation && current ? (station.why[current.id] ?? (station.state === "asking" && !queue.canNext ? "choosing what comes next" : "")) : "";

  // A record was pressed and one song of it is playing: which one.
  const heard = useSong(current?.id);
  const song = !why && !state.service && current?.type !== "single" ? heard?.title : undefined;

  const move = announcementFor(state);
  const said = move && current && onStation && station.why[current.id] ? `${move}: ${lower(station.why[current.id])}` : move;

  const status: { text: string; tone: "warn" | "note" } | null =
    error && !loading
      ? { text: error, tone: "warn" }
      : skipNote
        ? { text: skipNote, tone: "note" }
        : null;

  const mini = size === "mini";

  // The clip holds its size through a swap. On desktop the track button is
  // sized to its content, so the clip is as wide as the title in flow — and
  // popLayout takes the leaving title out of flow, so a shorter incoming title
  // would shrink the clip at once and cut the leaving one off mid-exit
  // ("ALLIGATOR B|"). So on a change of record the clip keeps at least the
  // width it had (min-width, written straight to the element: React doesn't
  // own its style) until every leaving title is gone, then lets go. Nothing
  // beside it moves either way: the spacer after the button takes the slack.
  const id = current?.id ?? null;
  const clipRef = useRef<HTMLSpanElement | null>(null);
  /** The clip's width as last laid out, kept by a ResizeObserver (no layout reads of our own). */
  const clipWidth = useRef(0);
  useEffect(() => {
    const clip = clipRef.current;
    if (!clip || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) clipWidth.current = entry.contentRect.width;
    });
    ro.observe(clip);
    return () => ro.disconnect();
  }, []);
  const shownId = useRef(id);
  useLayoutEffect(() => {
    const was = shownId.current;
    shownId.current = id;
    const clip = clipRef.current;
    if (!clip || was === null || id === null || was === id || clipWidth.current <= 0) return;
    // A press mid-swap holds at the wider of the two: the clip is already
    // held at least as wide as everything still leaving.
    clip.style.minWidth = `${clipWidth.current}px`;
  }, [id]);
  const letGo = () => {
    if (clipRef.current) clipRef.current.style.minWidth = "";
  };

  return (
    <span className={`relative flex min-w-0 flex-1 ${className}`}>
      {/* The clip: fixed height, full width of its slot, and never narrower
          during a swap than before it. The exiting title is popped out of
          flow (popLayout) and leaves inside it. */}
      <span ref={clipRef} className="relative block h-11 min-w-0 flex-1 overflow-hidden" data-np-clip>
        <AnimatePresence mode="popLayout" initial={false} custom={dir} onExitComplete={letGo}>
          {current && (
            <motion.span
              key={current.id}
              custom={dir}
              variants={variants}
              initial="hidden"
              animate="show"
              exit="exit"
              // The e2e suite samples this block's position through a skip
              // (≤ 2 distinct positions under reduce, §3).
              data-np-title={current.id}
              className="flex h-11 w-full min-w-0 items-center gap-3"
            >
              <span className="np-art" data-out={playing || undefined}>
                <Disc playing={playing} />
                <span className="np-cover">
                  <Artwork src={current.artwork_url} artist={current.artist} title={current.sleeve_title ?? current.title} genre={current.genre} sizes="44px" />
                  {artOverlay}
                </span>
              </span>
              <span className="min-w-0 flex-1 text-left">
                <span
                  className={`block truncate text-[15px] font-semibold leading-tight text-ink ${
                    mini ? "" : "lg:text-[16px]"
                  }`}
                >
                  {current.title}
                </span>
                {status ? (
                  <span
                    className={`mt-0.5 block truncate text-[13px] font-medium ${
                      status.tone === "warn" ? "text-butter" : "text-ink/65"
                    }`}
                  >
                    {status.text}
                  </span>
                ) : meta ? (
                  <span className="mt-0.5 block truncate">{meta}</span>
                ) : (
                  <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
                    {marks && shuffle && <Shuffle size={13} strokeWidth={2.4} className="flex-shrink-0 text-peach" aria-hidden data-np-shuffle />}
                    {onStation && <RadioTower size={13} strokeWidth={2.2} className="flex-shrink-0 text-aqua" aria-hidden />}
                    {/* Keyed: Chrome keeps the name kerned to a comma that has gone, and clips its last letter. */}
                    <span key={why ? "why" : song ? "song" : "name"} className="truncate text-[13px] leading-tight text-ink/75">
                      {/* A phone's bar ends soon after a name: the song goes first there, or it is never seen. */}
                      {song && marks && `${song}, `}
                      {current.artist}
                      {/* A phone has no room for it here: StationWhy says it over the bar. */}
                      {why && (!marks || !station.why[current.id]) && <span className="text-ink/60">, {lower(why)}</span>}
                      {song && !marks && <span className="text-ink/60">, playing {song}</span>}
                    </span>
                  </span>
                )}
              </span>
            </motion.span>
          )}
        </AnimatePresence>
      </span>
      {announce && (
        <span className="sr-only" role="status" aria-live="polite">
          {said}
        </span>
      )}
    </span>
  );
});

/* ── the MiniPlayer's deck ─────────────────────────────────────── */

/**
 * The MiniPlayer's working parts: the scrub edge, the title block with its
 * LCD time, and the mini key bank — everything inside the strip's row but the
 * optional ⤢ and × (docs/redesign.md §5.4). It lives here, in the lazy
 * "transport" chunk with the title block it is built on, so the pages that
 * carry a MiniPlayer ship only the strip's shell in their first load.
 */
export function MiniDeck() {
  return (
    <>
      <MiniScrub />
      {/* The bar owns the "Now playing …" live region; one per page. */}
      <NowPlayingTitle size="mini" announce={false} meta={<MiniTime />} />
      {/* 36 + 8 + 44 + 8 + 36 */}
      <span className="flex h-10 w-[132px] flex-shrink-0 items-center justify-end">
        <TransportKeys variant="mini" />
      </span>
    </>
  );
}

/** "0:14 / 0:30", the only part of the strip that ticks. */
function MiniTime() {
  const { elapsed, duration } = useTransport();
  const { service } = usePlayerState();
  return (
    <span
      className="font-mono text-[13px] tabular-nums text-ink/75"
    >
      {/* The length used to fall back to a hard-coded "0:30" — a guess shown as a fact. */}
      {duration ? clock(elapsed) : "-:--"} / {duration ? clock(duration) : "-:--"}
      {!service && <span className="ml-1.5 text-ink/50">preview</span>}
    </span>
  );
}

/**
 * The strip's top edge: progress, and a drag target to scrub. Absolutely
 * placed against the strip (the row it sits in is not positioned), so it takes
 * no part in the row's layout.
 */
function MiniScrub() {
  const { progress } = useTransport();
  const { seek } = usePlayerActions();
  const barRef = useRef<HTMLDivElement>(null);
  const scrub = (clientX: number) => {
    const el = barRef.current;
    if (!el) return;
    const { left, width } = el.getBoundingClientRect();
    if (width > 0) seek((clientX - left) / width);
  };
  const p = Math.max(0, Math.min(1, progress));
  return (
    <div
      ref={barRef}
      // Capture the pointer, or the drag dies the moment a finger drifts off a
      // 16px-tall strip — which on a phone is almost immediately.
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        scrub(e.clientX);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) scrub(e.clientX);
      }}
      role="slider"
      aria-label="Seek within preview"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(p * 100)}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") seek(Math.min(1, progress + 0.05));
        if (e.key === "ArrowLeft") seek(Math.max(0, progress - 0.05));
      }}
      className="group absolute inset-x-0 top-0 z-10 h-6 cursor-pointer touch-none"
    >
      <div className="absolute inset-x-0 top-0 h-[3px] overflow-hidden bg-ink/10">
        {/* scaleX, not width, and no transition: a skip resets it in one frame. */}
        <div className="np-scrub-fill h-full w-full bg-transport" style={{ transform: `scaleX(${p})`, transition: "none" }} />
      </div>
    </div>
  );
}

function clock(s: number) {
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}
