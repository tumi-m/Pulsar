"use client";

import { useState, useEffect, useRef, useCallback, memo, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { motion } from "motion/react";
import { Heart, ListStart, Play, Pause, Sparkles } from "lucide-react";
import { CrateIcon } from "./CrateIcon";
import type { Release } from "@/lib/types";
import { isToday, isYesterday } from "@/lib/utils";
import type { MediaFormat } from "@/lib/format";
import { PhysicalMedia, type Slip } from "./PhysicalMedia";
import { Artwork } from "./Artwork";
import { toggleFavorite } from "@/lib/collection";
import { request } from "@/lib/events";
import { useCollectionMember } from "@/lib/useCollectionState";
import { askedFor } from "./player/PlayNextKey";
import { usePlayerActions } from "./player/PlayerProvider";
import { useTrackState } from "@/lib/playerStore";
import { DUR, ms, pop, useReducedMotion } from "@/lib/motion";
import { playSfx } from "@/lib/sfx";

interface ReleaseCardProps {
  release: Release;
  index: number;
  size?: 0 | 1 | 2;
  forYou?: boolean;
  /** It follows a section header, so CSS may draw it at double size (grid.css). */
  lead?: boolean;
  format: MediaFormat;
  onOpen: (release: Release) => void;
  /**
   * Appended after hydration (infinite scroll): fade in with `.tile-enter`.
   * A number is the tile's place in its page; the first 12 stagger 20 ms
   * apart. Server-rendered tiles never pass it — they are simply there.
   */
  enter?: boolean | number;
}

/** A touch held this long is a long-press: the tile shows its held state. */
const HOLD_MS = 450;
/** A finger that travels further than this is scrolling, not holding. */
const SLOP_PX = 8;
/** How long the release's click guard waits for the click it swallows. */
const GUARD_MS = 400;
/**
 * Hover intent: a mouse must rest this long (DUR.instant) before a tile shows
 * its keys. A pointer sweeping across the grid no longer flashes the keys of
 * every tile it crosses, and a click that lands as the pointer arrives opens
 * the album rather than hitting a play key that appeared under it.
 */
const HOVER_INTENT_MS = ms(DUR.instant);

/** One touch on the tile, from pointerdown until it lifts or is cancelled. */
interface Press {
  id: number;
  x: number;
  y: number;
  held: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  /** Removes the scroll listener that cancels the press. */
  unwatch: () => void;
}

/**
 * One record in the grid.
 *
 * It renders when ITS state changes and at no other time: whether it is the
 * one playing comes from the per-id player store (lib/playerStore), whether
 * it is a favourite or crated from the per-id collection store, and the
 * player's actions are identity-stable. A play, pause or skip re-renders the
 * tile it leaves and the tile it lands on; a heart tap re-renders that tile.
 * Hover, scroll, press, compact, keyboard focus and the held state are CSS on
 * classes and attributes (app/styles/tiles.css), so none of them render at
 * all: the only render a pointer causes here is a long-press's reveal. The
 * record that slides out after a rest renders itself (PhysicalMedia).
 */
function ReleaseCardBase({ release, size = 0, forYou = false, lead = false, format, onOpen, enter }: ReleaseCardProps) {
  const { play, playNext, toggle } = usePlayerActions();
  // Base-id match: an album's tile lights up while one of its tracks plays.
  const track = useTrackState(release.id);
  const isCurrent = track !== null;
  const isPlayingThis = track === "playing";
  const reduce = useReducedMotion();
  const { fav, inList } = useCollectionMember(release.id);

  const rootRef = useRef<HTMLDivElement | null>(null);
  // On touch the controls reveal for ONE tile at a time, after a long-press —
  // showing them on every tile buried the artwork under a wall of buttons.
  const [pressRevealed, setPressRevealed] = useState(false);
  const press = useRef<Press | null>(null);
  /** Disarms the click guard a long-press arms on release. */
  const disarmGuard = useRef<(() => void) | null>(null);
  // Belt and braces for the cover: the root guard swallows the release's
  // click before it gets here, but the cover never opens on a long-press.
  const suppressClick = useRef(false);

  useEffect(() => {
    if (!pressRevealed) return;
    // A touch anywhere but this tile's own controls dismisses them, so only
    // one tile is ever armed. Its own controls must NOT dismiss: hiding the
    // play triangle between press and release sent the tap's click to the
    // tile's wrapper (the common ancestor) and the tap did nothing.
    const dismiss = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t && rootRef.current?.contains(t) && t.closest(".tile-ctrl")) return;
      setPressRevealed(false);
    };
    window.addEventListener("pointerdown", dismiss, { capture: true });
    return () => window.removeEventListener("pointerdown", dismiss, { capture: true });
  }, [pressRevealed]);

  /** End a press without revealing anything (lifted early, moved, cancelled, scrolled). */
  const cancelPress = () => {
    const p = press.current;
    if (!p) return;
    press.current = null;
    if (p.timer) clearTimeout(p.timer);
    p.unwatch();
    rootRef.current?.removeAttribute("data-held");
  };

  /**
   * Swallow the click this release produces, whatever it lands on.
   *
   * By the time the finger lifts, the controls are on their way in — and the
   * click a held touch produces is delivered to whatever is under it then.
   * Before this guard, a 700 ms hold played the record or opened its album
   * at three of four places on a tile. Capture phase on the tile root runs
   * before any control's handler; it disarms on the next pointerdown or after
   * GUARD_MS, so the next real tap goes through.
   */
  const armGuard = () => {
    const root = rootRef.current;
    if (!root) return;
    disarmGuard.current?.();
    suppressClick.current = true;
    const swallow = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      disarm();
    };
    const timer = setTimeout(() => disarm(), GUARD_MS);
    function disarm() {
      root!.removeEventListener("click", swallow, true);
      window.removeEventListener("pointerdown", disarm, true);
      clearTimeout(timer);
      suppressClick.current = false;
      if (disarmGuard.current === disarm) disarmGuard.current = null;
    }
    root.addEventListener("click", swallow, true);
    window.addEventListener("pointerdown", disarm, true);
    disarmGuard.current = disarm;
  };

  // Unmounting mid-press or mid-guard leaves nothing behind. (cancelPress
  // only touches refs, so the first render's copy is as good as any.)
  useEffect(
    () => () => {
      cancelPress();
      disarmGuard.current?.();
    },
    []
  );

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    cancelPress();
    // Touch only. A mouse has hover, and a pen's long-press is its own thing.
    if (e.pointerType !== "touch" || !e.isPrimary) return;
    // Mid-scroll (lib/busy), a finger landing is a scroll catch, not a press.
    if (document.documentElement.hasAttribute("data-scrolling")) return;
    // The page, or any container of this tile, scrolling under the finger
    // ends the press. Capture, because scroll doesn't bubble; filtered,
    // because something unrelated scrolling elsewhere must not.
    const onScroll = (ev: Event) => {
      const t = ev.target;
      if (t === document || t === window || (t instanceof Node && t.contains(rootRef.current))) cancelPress();
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    const p: Press = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      held: false,
      timer: null,
      unwatch: () => window.removeEventListener("scroll", onScroll, { capture: true }),
    };
    p.timer = setTimeout(() => {
      p.timer = null;
      p.held = true;
      // Held, nothing revealed: the controls arrive on release, never under
      // a finger that is still down.
      rootRef.current?.setAttribute("data-held", "");
      playSfx("key");
    }, HOLD_MS);
    press.current = p;
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || e.pointerId !== p.id) return;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP_PX) cancelPress();
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || e.pointerId !== p.id) return;
    const held = p.held;
    cancelPress();
    if (!held) return; // a tap: its click goes through untouched
    armGuard();
    setPressRevealed(true);
  };

  // Rest on a tile and its record slides a little way out from behind the
  // cover (.slip, tiles.css), so the wall stays calm until someone lingers. It
  // goes to whichever side has room.
  const slip = useRef<Slip>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHoverTimers = () => {
    for (const t of [hoverTimer, armTimer]) {
      if (t.current) clearTimeout(t.current);
      t.current = null;
    }
  };

  // clearHoverTimers only touches refs.
  useEffect(() => () => clearHoverTimers(), []);

  // Hover is attributes, not state: a mouse crossing the grid (or leaving a
  // tile for the player bar) used to render every tile it touched, twice.
  // `data-hover` (after HOVER_INTENT_MS) shows the play key and quick keys.
  const hoverStart = () => {
    clearHoverTimers();
    hoverTimer.current = setTimeout(() => rootRef.current?.setAttribute("data-hover", ""), HOVER_INTENT_MS);
    armTimer.current = setTimeout(() => {
      const box = rootRef.current?.getBoundingClientRect();
      if (box) slip.current?.out(box.right + box.width * 0.25 > window.innerWidth ? "left" : "right");
    }, 900);
  };
  const hoverEnd = () => {
    clearHoverTimers();
    rootRef.current?.removeAttribute("data-hover");
    slip.current?.in();
  };

  const isFresh = isToday(release.release_date) || isYesterday(release.release_date);
  const big = size === 2;

  const rootStyle: CSSProperties = {
    contentVisibility: "auto",
    // Reserve the tile's box so skipping paint never collapses the grid or
    // makes the scrollbar jump.
    containIntrinsicSize: "auto 320px",
    // content-visibility implies paint containment, which clipped the hover
    // scale, ring and glow exactly at the tile's edge. Let them spill, and let
    // half a record out.
    overflowClipMargin: "160px",
  };
  if (typeof enter === "number") (rootStyle as Record<string, string | number>)["--enter-i"] = Math.min(enter, 11);

  return (
    <div
      ref={rootRef}
      data-release-id={release.id}
      data-current={isCurrent || undefined}
      // Reels on a coverless tile turn while it plays (see .jcard in globals).
      data-playing={isPlayingThis ? "true" : undefined}
      // A long-press's reveal: the play key and quick keys, until a touch
      // lands anywhere else.
      data-revealed={pressRevealed || undefined}
      className={`tile group relative ${size === 2 ? "col-span-2 row-span-2" : ""}${
        enter ? " tile-enter" : ""
      }`}
      style={rootStyle}
      // Hover is a mouse's (or a pen's). A touch fires pointerenter too, and
      // revealing on it put the controls under the finger before it lifted.
      onPointerEnter={(e) => {
        if (e.pointerType !== "touch") hoverStart();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== "touch") hoverEnd();
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={cancelPress}
      // A held touch is the tile's own gesture: no image menu, no selection.
      onContextMenu={(e) => {
        if (press.current || pressRevealed) e.preventDefault();
      }}
      // No whileTap anywhere on the tile. Motion's press gesture captures the
      // pointer on touch, and a captured press delivers its `click` to the
      // wrapper instead of the cover button inside it — on phones, tapping a
      // tile did nothing at all. The press feedback is CSS (.tile-btn:active).
      //
      // Keyboard focus shows the controls in CSS, not here:
      // `.tile:has(:focus-visible) .tile-ctrl` (tiles.css). :focus-visible,
      // because a tap focuses the cover too, and revealing on that put the
      // play triangle under the finger between press and release — the click
      // then went to the wrapper and the tap did nothing. CSS, because focus
      // coming back to a tile (closing its album with Escape) and leaving it
      // again must not render the tile, let alone every tile it passes.
    >
      <button
        type="button"
        onClick={() => {
          if (suppressClick.current) {
            suppressClick.current = false;
            return;
          }
          // Tapping anywhere OUTSIDE the play triangle opens album mode and
          // plays — the visualiser only comes up via its own Visualise button.
          play(release);
          onOpen(release);
        }}
        aria-label={`${release.artist} — ${release.title}. Open album`}
        className="tile-btn block w-full rounded-[3px] outline-none focus-visible:ring-2 focus-visible:ring-ink/40"
      >
        <PhysicalMedia
          ref={slip}
          id={release.id}
          src={release.artwork_url}
          artist={release.artist}
          title={release.title}
          genre={release.genre}
          format={format}
        />
        {/* .tile-cover floats up while the controls show (hover or a
            long-press's reveal): tiles.css. */}
        <div
          // Always square: a sleeve is square, and a 2:1 tile cut every cover
          // in half. Size 1 is a taste signal (the sparkle), not a shape.
          className="tile-cover relative aspect-square w-full overflow-hidden rounded-[3px] ring-1 ring-ink/[0.06]"
        >
          <Artwork
            src={release.artwork_url}
            artist={release.artist}
            title={release.title}
            genre={release.genre}
            sizes={big || lead ? "(max-width: 1023px) 100vw, 50vw" : undefined}
          />

          {/* fresh-drop pill — more visible than a dot */}
          {isFresh && (
            // Butter is the palette's "new", with dark type so it reads on any
            // artwork.
            <span
              className="absolute right-2 top-2 z-10 rounded-full bg-butter px-2 py-0.5 text-[13px] font-semibold text-deck"
            >
              New
            </span>
          )}

          {/* Taste badge — a small sparkle rather than a "FOR YOU" text block,
              which covered too much artwork and read as clutter at any tile
              size. The label survives as the accessible name. */}
          {forYou && size > 0 && (
            <span
              title="Picked for you"
              aria-label="Picked for you"
              className="on-art absolute left-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full"
            >
              <Sparkles size={11} className="text-peach" />
            </span>
          )}
        </div>
        {/* What it is and whose. Under every cover where a finger does the
            looking, and in a search; elsewhere it comes with the pointer
            (tiles.css). The button says it to a screen reader already. */}
        <span aria-hidden className="tile-cap">
          <span>{release.title}</span> <span className="tile-who">{release.artist}</span>
        </span>
      </button>

      {/* The play key — centre. Plays (or pauses) the preview; it never opens
          the album. Centred by a flex wrapper, not translate utilities: the
          key's own transform belongs to its scale-in, and press-key moves it
          with the separate `translate` property. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex aspect-square items-center justify-center">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            // A record that is current (or whose track is) toggles; any other
            // plays, and the provider adopts the grid as its queue.
            if (isCurrent) toggle();
            else play(release);
          }}
          aria-label={isPlayingThis ? "Pause" : "Play preview"}
          aria-busy={track === "loading" || undefined}
          // Shown on the current tile, on hover, after a long-press and under
          // keyboard focus; hidden, it takes no pointer at all — an opacity-0
          // button still takes taps, so tapping a tile's centre played it
          // instead of opening the album (tiles.css).
          className={`tile-ctrl tile-ctrl-play press-key flex items-center justify-center rounded-full on-art ${
            big ? "h-20 w-20" : "h-14 w-14"
          }`}
        >
          {isPlayingThis ? (
            <Pause size={big ? 26 : 18} className="text-peach" fill="currentColor" aria-hidden />
          ) : (
            <Play size={big ? 26 : 18} className="ml-0.5 text-ink" fill="currentColor" aria-hidden />
          )}
        </button>
      </div>

      {/* quick actions — one pill across the top of the tile:
          Favourite · Crate · Play next. Opaque deck, no blur. */}
      {/* Hidden means untouchable (tiles.css). Invisible, these took taps: on
          a phone, tapping near the top of any tile silently favourited it. */}
      <div
        className={`tile-ctrl tile-quick absolute inset-x-2 top-2 z-20 flex items-stretch overflow-hidden rounded-full on-art`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleFavorite(release);
          }}
          aria-label={fav ? "Remove from favorites" : "Add to favorites"}
          className={`press-key flex flex-1 items-center justify-center hover:bg-rose/15 ${big ? "h-12" : "h-10"}`}
        >
          {/* Pops when it fills, so a tap visibly "took". */}
          <motion.span
            key={fav ? "fav" : "not"}
            className="flex"
            variants={pop(reduce)}
            initial={fav ? "hidden" : false}
            animate="show"
          >
            <Heart size={big ? 22 : 19} className={fav ? "fill-rose text-rose" : "text-rose"} aria-hidden />
          </motion.span>
        </button>
        <span className="my-2 w-px bg-ink/20" aria-hidden />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            request("pulsar-crate-picker", release);
          }}
          aria-label="Add to a crate"
          className={`press-key flex flex-1 items-center justify-center hover:bg-peach/20 ${big ? "h-12" : "h-10"}`}
        >
          <motion.span
            key={inList ? "in" : "out"}
            className="flex"
            variants={pop(reduce)}
            initial={inList ? "hidden" : false}
            animate="show"
          >
            <CrateIcon size={big ? 22 : 19} filled={inList} className="text-peach" />
          </motion.span>
        </button>
        {/* Not on the one that is on (tiles.css). */}
        <span className="tile-next my-2 w-px bg-ink/20" aria-hidden />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            askedFor(release, playNext(release));
          }}
          aria-label="Play next"
          className={`tile-next press-key flex flex-1 items-center justify-center hover:bg-aqua/20 ${big ? "h-12" : "h-10"}`}
        >
          <ListStart size={big ? 22 : 19} className="text-aqua" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/**
 * Memoised on its props, which the grid keeps stable (the release object, its
 * size, `onOpen`). Everything that changes while the page is used — what is
 * playing, favourites and crates, scroll, compact, held — reaches the tile by
 * id or through CSS, so the grid re-rendering never re-renders its tiles.
 */
export const ReleaseCard = memo(ReleaseCardBase);
