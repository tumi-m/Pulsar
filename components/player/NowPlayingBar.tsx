"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { motion, AnimatePresence } from "motion/react";
import {
  ArrowRight,
  ChevronUp,
  Disc3,
  LayoutGrid,
  ListMusic,
  Maximize2,
  Radio,
  Shuffle,
  SkipForward,
  Sparkles,
  X,
} from "lucide-react";
import { usePlayerActions, usePlayerState, useTransport, type QueueInfo } from "./PlayerProvider";
import { serviceLabel, type ServiceId } from "@/lib/connect/store";
import { TransportKeys } from "./TransportKeys";
import { CrateIcon } from "../CrateIcon";
import { inAnyCrate } from "@/lib/collection";
import { LG_QUERY, useMediaQuery } from "@/lib/useMediaQuery";
import { DUR, SPRING, fadeUp, ms, useReducedMotion } from "@/lib/motion";
import { emit, request } from "@/lib/events";
import { useAtHome } from "@/lib/useAtHome";
import { baseId, type Move } from "@/lib/queue";
import { playSfx } from "@/lib/sfx";
import type { Release } from "@/lib/types";

/**
 * Now-Playing bar — the persistent bottom transport, built as the top panel of
 * a Walkman: brushed aluminium face, a groove the tape position runs along, an
 * LCD for the queue, time and level, and one orange key that does the thing
 * you came for (docs/redesign.md §5.4, §5.7).
 *
 * Desktop (≥ 768): [track ▸ menu] · [Rive glass, xl] [LCD] [⏮ ▶ ⏭ tray] |
 * [Shuffle][Crate][Visualise] [× Close].
 * Phone: [track ⌃ menu] [⏮ ▶ ⏭]; Shuffle, Crate, Visualise and Close live in
 * the track menu.
 *
 * One layout is rendered at a time (chosen by media query; the bar only exists
 * on the client, after a play), so there is one set of keys in the DOM.
 */

/* Content first: the frame the bar slides in on already says what is playing
   and can pause it, however slow the network.
   - The key bank (TransportKeys) ships with the bar: it is small, and it is
     the one part that must work from the first frame.
   - The title block (NowPlayingTitle, shared with the MiniPlayer) is fetched
     after the page is up — "/" is over its budget, and the bar draws nothing
     until something plays — and preloaded as soon as the browser is idle
     (preloadTransport). Until it lands, TitleStandIn draws the same title and
     artist in the same slot, so its arrival moves nothing.
   - The level meter (and lib/audio-engine behind it), the Rive glass's
     wrapper and the visualiser panel only decorate, and simply arrive, each in
     a slot of its own final size. */
const NowPlayingTitle = dynamic(
  () => import(/* webpackChunkName: "transport" */ "./NowPlayingTitle").then((m) => m.NowPlayingTitle),
  { ssr: false, loading: () => <TitleStandIn /> },
);
const LevelMeter = dynamic(() => import(/* webpackChunkName: "bar-deck" */ "./LevelMeter").then((m) => m.LevelMeter), { ssr: false });
const RiveDeck = dynamic(() => import(/* webpackChunkName: "bar-deck" */ "../RiveDeck").then((m) => m.RiveDeck), {
  ssr: false,
  // RiveDeck's own unlit glass, so the slot is there from the first frame.
  loading: () => (
    <span
      aria-hidden="true"
      className="pointer-events-none relative block h-11 flex-shrink-0 overflow-hidden rounded-md"
      style={{ aspectRatio: "210 / 108", background: "#0d0e10" }}
    />
  ),
});
const Visualizer = dynamic(() => import("../Visualizer").then((m) => m.Visualizer), { ssr: false });

/** Fetch the title block while nothing is happening, so the first play finds it. */
export function preloadTransport(): () => void {
  if (typeof window === "undefined") return () => {};
  const load = () => void import(/* webpackChunkName: "transport" */ "./NowPlayingTitle").catch(() => {});
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(load, { timeout: 3000 });
    return () => w.cancelIdleCallback?.(id);
  }
  const t = setTimeout(load, 1200);
  return () => clearTimeout(t);
}

/**
 * The title block as the bar's first frame draws it while NowPlayingTitle is
 * on its way: NowPlayingTitle's own slot and row, with an artwork well, the
 * title and the artist. Still — no swap, no status, no live region — and the
 * real block takes its place without moving a thing.
 */
export function TitleStandIn() {
  const { current } = usePlayerState();
  return (
    <span className="relative flex min-w-0 flex-1">
      <span className="relative block h-11 min-w-0 flex-1 overflow-hidden">
        {current && (
          <span data-np-title={current.id} className="flex h-11 w-full min-w-0 items-center gap-3">
            <span className="relative h-11 w-11 flex-shrink-0 overflow-hidden rounded-md">
              <span className="absolute inset-0 bg-deck-600" />
            </span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate text-[15px] font-semibold leading-tight text-ink lg:text-[16px]">
                {current.title}
              </span>
              <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
                <span className="truncate text-[13px] leading-tight text-ink/75">{current.artist}</span>
              </span>
            </span>
          </span>
        )}
      </span>
    </span>
  );
}

/**
 * Is anything listening for the menu's "Show in grid"? The grid answers it
 * (docs/redesign.md §7.1 W2-A: scroll to the tile and pulse it), and holds
 * `html[data-show-in-grid]` for as long as that listener is mounted. The bar
 * is on every route and the grid only on the home page — and the bar shipped
 * ahead of the grid's listener — so without the flag the row would close the
 * menu and do nothing. Read when the menu renders, which is after a tap.
 */
const gridListens = () => document.documentElement.hasAttribute("data-show-in-grid");

/**
 * Is this record in any crate? One listener, for the one record the bar shows.
 * (Not `useCollectionState`: importing that from this lazy chunk splits it out
 * of the grid's concatenated module, which costs the home page's first load
 * ~0.3 kB, and the bar has no use for its per-tile diffing.)
 */
function subscribeCollection(onChange: () => void): () => void {
  window.addEventListener("pulsar-collection-change", onChange);
  return () => window.removeEventListener("pulsar-collection-change", onChange);
}
function useInCrate(id: string | null): boolean {
  return useSyncExternalStore(
    subscribeCollection,
    () => (id ? inAnyCrate(id) : false),
    () => false,
  );
}

const MD_QUERY = "(min-width: 768px)";
const XL_QUERY = "(min-width: 1280px)";
const MENU_ID = "np-track-menu";

/** What the LCD's counter line says for DUR.slow after a move. */
const FLASH: Partial<Record<Move, string>> = { next: "▸▸ FF", prev: "REW ◂◂", restart: "0:00" };

const UTIL_KEY =
  "press-key relative flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[10px] border shadow-key";

export function NowPlayingBar() {
  const atHome = useAtHome();
  const { current, playing, shuffle, mode, queue, lastMove, moveSeq, service } = usePlayerState();
  const { stop, ensureGraph, getAnalyser, toggleShuffle, setMode, next } = usePlayerActions();
  const desktop = useMediaQuery(MD_QUERY);
  const lg = useMediaQuery(LG_QUERY);
  const xl = useMediaQuery(XL_QUERY);
  const reduced = useReducedMotion();
  const [expanded, setExpanded] = useState<Release | null>(null);
  // "Where do you want to go?" menu, opened by tapping the track. It belongs
  // to the record it was opened on, so a change of track closes it and it
  // never describes the wrong song.
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const menuOpen = current !== null && menuFor === current.id;
  // …and forgets it, so going back to that record (⏮, Shift+P, the lock
  // screen) doesn't pop the menu open again by itself.
  if (menuFor !== null && !menuOpen) setMenuFor(null);
  // While the scrubber is held: the dragged position (0..1), which the LCD
  // time and the Rive glass show instead of the audio's.
  const [scrub, setScrub] = useState<number | null>(null);
  // "Visualise" from the menu opens the panel once the menu has gone. A
  // reopen of the menu before then cancels it (the menu effect clears it), so
  // it can never fire on some later, unrelated close.
  const visualiseAfterMenu = useRef(false);
  // Opened from the keyboard: move focus into the menu.
  const focusMenu = useRef(false);
  // The visualiser was opened from the keyboard: it takes focus, and gives it
  // back when it closes.
  const [visualiserFocus, setVisualiserFocus] = useState(false);
  const visualiseByKeys = useRef(false);
  const inCrate = useInCrate(current ? current.id : null);

  useEffect(() => preloadTransport(), []);

  // While the visualiser is open it shows what is playing: a skip, an
  // auto-advance or a tap elsewhere moves it along, and a stop leaves it on the
  // last record it showed — never back on the one it was opened on. Kept here
  // rather than read from `current` at render, so it has a record to hold when
  // `current` goes to null, and so a skip that lands before the panel's chunk
  // (or before the menu has finished leaving) still opens it on the right one.
  if (expanded && current && expanded.id !== current.id) setExpanded(current);

  // Publish the bar's real height as --player-h so floating UI can sit above it.
  // It changes with the safe-area inset and the breakpoint, so it is measured
  // rather than assumed. It no longer changes on a skip or an error: status
  // replaces the artist line instead of adding one.
  const barRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const el = barRef.current;
    if (!current || !el) {
      root.style.setProperty("--player-h", "0px");
      return;
    }
    // The dock under it stops padding for the home indicator (search.css).
    root.setAttribute("data-player-open", "");
    const publish = () => root.style.setProperty("--player-h", `${Math.ceil(el.offsetHeight)}px`);
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.setProperty("--player-h", "0px");
      root.removeAttribute("data-player-open");
    };
  }, [current]);

  // Dismiss on a press anywhere outside the menu, or Escape. A document
  // listener: the bar's transform makes it the containing block for fixed
  // descendants, so a "full-screen" scrim inside it would be clamped to the bar.
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuToggleRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!menuOpen) return;
    // A Visualise still waiting on the last close is dropped: the listener
    // came back to the menu instead (AnimatePresence cancels that exit, so its
    // onExitComplete never runs to take the request).
    visualiseAfterMenu.current = false;
    const menu = menuRef.current;
    const toggle = menuToggleRef.current;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || menuToggleRef.current?.contains(t)) return;
      setMenuFor(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMenuFor(null);
      menuToggleRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    // Contract §6: other chrome (the phone search dock) steps aside for it.
    const root = document.documentElement;
    root.setAttribute("data-bar-menu", "");
    if (focusMenu.current) {
      focusMenu.current = false;
      menuRef.current?.querySelector<HTMLElement>("button")?.focus();
    }
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
      root.removeAttribute("data-bar-menu");
      // However the menu closes — a row (Up next, Visualise, Add to crate…),
      // Shift+N/P moving the track, Escape — focus that was inside it goes
      // back to the track button, rather than falling to <body> when the row
      // it was on leaves. (The menu is still in the DOM here: it is exiting.)
      if (menu?.contains(document.activeElement)) toggle?.focus();
    };
  }, [menuOpen]);

  // The LCD flash: ▸▸ FF / REW ◂◂ / 0:00 for DUR.slow after a move, then the
  // counter again. A text change, so it runs under reduced motion too (ms()
  // without `reduced`). Derived from the move; the timer only marks it done.
  const flashText = (lastMove && FLASH[lastMove]) ?? null;
  const [flashDone, setFlashDone] = useState(0);
  const flash = flashText && flashDone !== moveSeq ? flashText : null;
  useEffect(() => {
    if (!flashText) return;
    const t = setTimeout(() => setFlashDone(moveSeq), ms(DUR.slow));
    return () => clearTimeout(t);
  }, [moveSeq, flashText]);

  function openVisualizer(byKeys: boolean) {
    // Build the analyser in-gesture (desktop only); mobile uses idle visuals.
    ensureGraph();
    if (!current) return;
    setVisualiserFocus(byKeys);
    setExpanded(current);
  }

  const closeMenu = () => setMenuFor(null);

  return (
    <>
      <AnimatePresence>
        {current && (
          <motion.div
            ref={barRef}
            role="region"
            aria-label="Player"
            // First appearance: a slide, never a fade — the bar is opaque
            // hardware, not glass. The whole transform string animates so
            // Motion can hand it to WAAPI. Under reduced motion it is simply
            // there.
            initial={reduced ? false : { transform: "translateY(100%)" }}
            animate={{ transform: "translateY(0%)" }}
            exit={reduced ? { opacity: 0, transition: { duration: DUR.instant } } : { transform: "translateY(100%)" }}
            transition={SPRING}
            className="fixed inset-x-0 bottom-0 z-player border-t border-chrome-300/25 pb-[env(safe-area-inset-bottom)]"
            style={{
              // Brushed aluminium: a fine vertical grain over a cool metal tone,
              // with the polished lip of the top bezel catching the light.
              background:
                "repeating-linear-gradient(90deg, rgba(255,255,255,0.035) 0 1px, transparent 1px 3px)," +
                "linear-gradient(180deg, rgb(38,46,55) 0%, rgb(22,27,33) 60%, rgb(16,20,24) 100%)",
              boxShadow: "inset 0 1px 0 rgba(231,235,238,0.18), 0 -18px 40px rgba(0,0,0,0.45)",
            }}
          >
            <AnimatePresence
              onExitComplete={() => {
                // The visualiser waits for the menu to leave, so the two never
                // animate over each other.
                if (!visualiseAfterMenu.current) return;
                visualiseAfterMenu.current = false;
                openVisualizer(visualiseByKeys.current);
              }}
            >
              {menuOpen && (
                <motion.div
                  ref={menuRef}
                  id={MENU_ID}
                  role="group"
                  aria-label="Track options"
                  variants={fadeUp(reduced, 8)}
                  initial="hidden"
                  animate="show"
                  exit="exit"
                  className="np-menu absolute bottom-full left-3 mb-2 max-h-[calc(100dvh-var(--player-h,0px)-72px)] w-[min(calc(100vw-24px),320px)] overflow-y-auto overscroll-contain rounded-2xl border border-white/[0.12] md:left-6 lg:left-8"
                >
                  <MenuHeader queue={queue} />

                  {queue?.canNext && (
                    <MenuRow
                      icon={<SkipForward size={15} fill="currentColor" />}
                      tone="bg-lcd/15 text-lcd"
                      label={
                        queue.upNext
                          ? `Up next: ${queue.upNext.title} — ${queue.upNext.artist}`
                          : "Up next: a shuffle pick"
                      }
                      onClick={() => {
                        closeMenu();
                        playSfx("key");
                        next();
                      }}
                    >
                      <span className="block truncate">
                        <span className="text-ink/70">Up next: </span>
                        {queue.upNext ? (
                          <>
                            {queue.upNext.title}
                            <span className="text-ink/70"> — {queue.upNext.artist}</span>
                          </>
                        ) : (
                          <span className="text-ink/70">a shuffle pick</span>
                        )}
                      </span>
                    </MenuRow>
                  )}

                  <MenuRow
                    icon={<CrateIcon size={15} filled={inCrate} />}
                    tone="bg-[#c08a4e]/20 text-[#e0a45c]"
                    onClick={() => {
                      closeMenu();
                      request("pulsar-crate-picker", current);
                    }}
                  >
                    {inCrate ? "In a crate — add to another" : "Add to crate"}
                  </MenuRow>

                  <MenuRow
                    icon={<Radio size={15} />}
                    tone="bg-sony/20 text-sony"
                    onClick={() => {
                      closeMenu();
                      request("pulsar-open-services", null);
                    }}
                  >
                    {service ? `Listening with ${serviceLabel(service)}` : "Hear the whole song"}
                  </MenuRow>

                  <MenuRow
                    icon={<Shuffle size={15} />}
                    tone="bg-sport/15 text-sport"
                    pressed={shuffle}
                    onClick={toggleShuffle}
                  >
                    Shuffle
                  </MenuRow>

                  <MenuRow
                    icon={<ArrowRight size={15} />}
                    tone="bg-lcd/15 text-lcd"
                    pressed={mode === "cont"}
                    onClick={() => setMode(mode === "cont" ? "loop" : "cont")}
                  >
                    Continuous play
                  </MenuRow>

                  <MenuRow
                    icon={<Sparkles size={15} />}
                    tone="bg-sony/20 text-sony"
                    onClick={(e) => {
                      // The analyser is built inside the tap; the panel opens
                      // once the menu has finished leaving.
                      ensureGraph();
                      visualiseAfterMenu.current = true;
                      // detail 0: Enter or Space, not a pointer.
                      visualiseByKeys.current = e.detail === 0;
                      closeMenu();
                    }}
                  >
                    Visualise
                  </MenuRow>

                  <MenuRow
                    icon={<ListMusic size={15} />}
                    tone="bg-tps/20 text-tps"
                    onClick={() => {
                      closeMenu();
                      // ReleaseGrid owns the album sheet. A track display's id
                      // is `${albumId}#${n}` — strip the suffix so this opens
                      // the ALBUM, not the track as a release.
                      const albumId = baseId(current.id);
                      const target = albumId !== current.id ? { ...current, id: albumId } : current;
                      atHome(() => request("pulsar-open-release", target));
                    }}
                  >
                    Full album
                  </MenuRow>

                  <MenuRow
                    icon={<Disc3 size={15} />}
                    tone="bg-[#c08a4e]/20 text-[#e0a45c]"
                    onClick={() => {
                      closeMenu();
                      atHome(() => request("pulsar-open-discography", current));
                    }}
                  >
                    <span className="block truncate">{current.artist}&rsquo;s discography</span>
                  </MenuRow>

                  {gridListens() && (
                    <MenuRow
                      icon={<LayoutGrid size={15} />}
                      tone="bg-white/10 text-ink/80"
                      onClick={() => {
                        closeMenu();
                        emit("pulsar-show-in-grid", { id: baseId(current.id) });
                      }}
                    >
                      Show in grid
                    </MenuRow>
                  )}

                  <MenuRow
                    icon={<X size={15} />}
                    tone="bg-white/10 text-ink/70"
                    onClick={() => {
                      closeMenu();
                      stop();
                    }}
                  >
                    Stop &amp; close player
                  </MenuRow>
                </motion.div>
              )}
            </AnimatePresence>

            <BarScrubber scrub={scrub} setScrub={setScrub} />

            <div
              className={`mx-auto flex max-w-screen-2xl items-center ${
                desktop ? "gap-2 px-6 py-2.5 lg:gap-3 lg:px-8" : "gap-3 px-4 py-2"
              }`}
            >
              {/* The track: art, title, status. A tap opens the menu. Desktop:
                  sized to its content (up to 22rem). Phone: it takes what the
                  keys leave, and it is the crate's flight target. */}
              <button
                ref={menuToggleRef}
                type="button"
                onClick={(e) => {
                  // detail 0: Enter or Space, not a pointer.
                  if (!menuOpen && e.detail === 0) focusMenu.current = true;
                  setMenuFor(menuOpen ? null : current.id);
                }}
                aria-expanded={menuOpen}
                aria-controls={menuOpen ? MENU_ID : undefined}
                aria-label={`${current.title} by ${current.artist} — open options`}
                data-crate-target={desktop ? undefined : "4"}
                className={`group press-surface flex min-w-0 items-center gap-1.5 rounded-lg py-0.5 pl-0.5 pr-1.5 text-left ${
                  desktop ? "max-w-[22rem] flex-initial" : "flex-1"
                }`}
              >
                <NowPlayingTitle
                  chips={!desktop}
                  artOverlay={
                    <>
                      {/* A phone has no LCD (and so no meter in it): the
                          meter sits over the artwork's foot instead, the one
                          thing on the bar that moves with the music. */}
                      {!desktop && playing && (
                        <span className="pointer-events-none absolute inset-x-1 bottom-1 h-3">
                          <LevelMeter
                            playing={playing}
                            getAnalyser={getAnalyser}
                            bars={5}
                            className="h-full w-full text-lcd drop-shadow-[0_0_6px_rgba(126,217,174,0.6)]"
                          />
                        </span>
                      )}
                      {desktop && (
                        <span className="absolute inset-0 flex items-center justify-center bg-deck/55 opacity-0 transition-opacity duration-fast [@media(hover:hover)]:group-hover:opacity-100">
                          <ChevronUp size={16} className="text-white" />
                        </span>
                      )}
                    </>
                  }
                />
                {!desktop && (
                  <ChevronUp
                    size={14}
                    aria-hidden
                    className={`flex-shrink-0 text-ink/65 transition-transform duration-fast ${menuOpen ? "rotate-180" : ""}`}
                  />
                )}
              </button>

              {desktop && <span className="min-w-0 flex-1" aria-hidden />}

              {/* The title's glass: Rive's LCD, lit by the player state. xl
                  only — below that the bar has no width to spare, and nothing
                  is fetched. */}
              {desktop && xl && <DeckGlass scrub={scrub} />}

              {desktop && lg && <SourceKey service={service} />}

              {desktop && (
                <Lcd
                  queue={queue}
                  flash={flash}
                  scrub={scrub}
                  playing={playing}
                  shuffle={shuffle}
                  mode={mode}
                  wide={lg}
                  getAnalyser={getAnalyser}
                  onMode={() => {
                    playSfx("key");
                    setMode(mode === "cont" ? "loop" : "cont");
                  }}
                />
              )}

              <TransportKeys variant={desktop ? "bar" : "barPhone"} />

              {desktop && (
                <>
                  <span className="mx-0.5 h-8 w-px flex-shrink-0 bg-white/10" aria-hidden />

                  <button
                    type="button"
                    onClick={() => {
                      playSfx("key");
                      toggleShuffle();
                    }}
                    aria-label="Shuffle"
                    aria-pressed={shuffle}
                    title="Shuffle"
                    className={`${UTIL_KEY} border-chrome-700/70 bg-deck-600 ${shuffle ? "text-sport" : "text-ink/75"}`}
                  >
                    <Shuffle size={16} />
                    <span className="np-led absolute right-1.5 top-1.5" data-on={shuffle} aria-hidden />
                  </button>

                  {/* Add to crate — the crate's flight target on desktop. */}
                  <button
                    type="button"
                    onClick={() => {
                      playSfx("key");
                      request("pulsar-crate-picker", current);
                    }}
                    aria-label="Add to a crate"
                    title={inCrate ? "In a crate" : "Add to a crate"}
                    data-crate-target="4"
                    className={`${UTIL_KEY} ${
                      inCrate ? "border-[#c08a4e]/60 bg-[#c08a4e]/20" : "border-chrome-700/70 bg-deck-600"
                    }`}
                  >
                    <CrateIcon size={17} filled={inCrate} className={inCrate ? "text-[#c08a4e]" : "text-ink/75"} />
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      playSfx("key");
                      openVisualizer(e.detail === 0);
                    }}
                    aria-label="Open visualizer"
                    title="Visualise"
                    className={`${UTIL_KEY} border-chrome-700/70 bg-deck-600 text-ink-400`}
                  >
                    <Maximize2 size={16} />
                  </button>

                  {/* Close — last and visually quietest, so it's never mistaken
                      for a transport control. Deliberately not a key: silent. */}
                  <button
                    type="button"
                    onClick={stop}
                    aria-label="Close player"
                    title="Close player"
                    className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[10px] text-ink-600 transition-colors duration-instant hover:bg-deck-600 hover:text-ink"
                  >
                    <X size={17} />
                  </button>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Follows the current track on next, previous and auto-advance:
          `expanded` is kept on whatever is playing while it is open (above),
          and stays on the last record shown after a stop. */}
      <Visualizer
        release={expanded}
        follow
        autoFocus={visualiserFocus}
        onClose={() => {
          setExpanded(null);
          setVisualiserFocus(false);
        }}
      />
    </>
  );
}

/** What is playing: a preview, or the whole song and where from. Opens "Listen with". */
function SourceKey({ service }: { service: ServiceId | null }) {
  const label = service ? serviceLabel(service) : "Preview";
  return (
    <button
      type="button"
      onClick={() => {
        playSfx("key");
        request("pulsar-open-services", null);
      }}
      aria-label={service ? `Whole songs from ${label}. Change` : "Playing a 30-second preview. Hear whole songs"}
      title={service ? "Listen with" : "Hear whole songs"}
      className="press-key flex h-11 flex-shrink-0 items-center gap-2 rounded-[10px] px-3 text-[14px] font-semibold text-ink/80 hover:text-ink"
    >
      <span className={`h-2 w-2 rounded-full ${service ? "bg-lcd" : "bg-chrome-500"}`} aria-hidden />
      {label}
    </button>
  );
}

/* ── the menu ─────────────────────────────────────────────────── */

function MenuHeader({ queue }: { queue: QueueInfo | null }) {
  return (
    <p className="truncate border-b border-white/[0.08] px-4 py-2.5 font-mono text-[11px] font-bold uppercase tracking-[0.04em] text-ink/65">
      {queue ? (
        <>
          {queue.label} · {queue.pos} of {queue.len}
        </>
      ) : (
        "Preview"
      )}
    </p>
  );
}

function MenuRow({
  icon,
  tone,
  label,
  pressed,
  onClick,
  children,
}: {
  icon: ReactNode;
  tone: string;
  /** When the visible text is split across styled spans. */
  label?: string;
  /** A lamp row (Shuffle, Continuous play): toggles in place, the menu stays. */
  pressed?: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      className="np-menu-row press-surface flex min-h-[44px] w-full items-center gap-3 px-4 py-2 text-left"
    >
      <span className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg ${tone}`}>{icon}</span>
      <span className="min-w-0 flex-1 text-[13px] font-medium text-ink">{children}</span>
      {pressed !== undefined && <span className="np-led" data-on={pressed} aria-hidden />}
    </button>
  );
}

/* ── the LCD ──────────────────────────────────────────────────── */

const pad = (n: number, width: number) => String(n).padStart(Math.max(2, String(width).length), "0");

function Lcd({
  queue,
  flash,
  scrub,
  playing,
  shuffle,
  mode,
  wide,
  getAnalyser,
  onMode,
}: {
  queue: QueueInfo | null;
  flash: string | null;
  scrub: number | null;
  playing: boolean;
  shuffle: boolean;
  mode: "loop" | "cont";
  /** lg and up: the full seven-bar ladder. Below lg (768–1023) a narrow four-bar one, so the meter is in the LCD at every desktop width (§5.4). */
  wide: boolean;
  getAnalyser: () => AnalyserNode | null;
  onMode: () => void;
}) {
  const lamp = shuffle ? "shuf" : mode;
  return (
    <span className="np-lcd flex h-11 flex-shrink-0 items-center gap-2 rounded-md border border-black/60 pl-2.5 pr-1 lg:gap-2.5">
      {/* Two lines, fixed width, so a flash or a longer label never moves the
          keys beside it: `LABEL 03/12` over `0:14 / 0:30`. */}
      <span className="np-lcd-text flex w-[96px] flex-col justify-center gap-1 font-mono leading-none text-lcd">
        <span className="flex h-[10px] items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.04em]" data-lcd="counter">
          {flash ? (
            <span className="np-lcd-flash">{flash}</span>
          ) : queue ? (
            <>
              <span className="min-w-0 truncate text-lcd/60">{queue.label}</span>
              <span className="flex-shrink-0 tabular-nums">
                {pad(queue.pos, queue.len)}/{pad(queue.len, queue.len)}
              </span>
            </>
          ) : (
            <span className="text-lcd/60">--/--</span>
          )}
        </span>
        <LcdTime scrub={scrub} />
      </span>
      <span className={`block h-5 flex-shrink-0 ${wide ? "w-11" : "w-6"}`} data-lcd="meter">
        <LevelMeter
          playing={playing && scrub === null}
          getAnalyser={getAnalyser}
          bars={wide ? 7 : 4}
          segments={6}
          className="h-full w-full"
        />
      </span>
      <button
        type="button"
        onClick={onMode}
        data-mode={lamp}
        aria-label="Continuous play"
        aria-pressed={mode === "cont"}
        title={mode === "cont" ? "Continuous: plays on through the list — click for loop" : "Loop: the preview repeats — click for continuous"}
        className="np-lamp press-surface flex h-9 w-[46px] flex-shrink-0 flex-col items-center justify-center gap-1 rounded-[6px] font-mono text-[11px] font-bold uppercase tracking-[0.04em] text-lcd"
      >
        <span className="np-lamp-led" aria-hidden />
        {lamp === "shuf" ? "SHUF" : lamp === "cont" ? "CONT" : "LOOP"}
      </button>
    </span>
  );
}

const clock = (s: number) =>
  Number.isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00";

/** The time line — the only part of the LCD that ticks, so only it re-renders 4×/s. */
function LcdTime({ scrub }: { scrub: number | null }) {
  const { elapsed, duration } = useTransport();
  // With no length known there is no tape loaded: a deck shows dashes, not a
  // confident "0:00 / 0:00" that reads as a zero-second track.
  return (
    <span className="text-[12px] tabular-nums tracking-[0.04em]" data-lcd="time">
      {duration > 0 ? clock(scrub !== null ? scrub * duration : elapsed) : "-:--"}
      <span className="text-lcd/35"> / </span>
      <span className="text-lcd/70">{duration > 0 ? clock(duration) : "-:--"}</span>
    </span>
  );
}

/** The Rive glass, fed the shown position (the scrub while dragging). */
function DeckGlass({ scrub }: { scrub: number | null }) {
  const { progress } = useTransport();
  return <RiveDeck progress={scrub ?? progress} />;
}

/* ── the scrubber ─────────────────────────────────────────────── */

/**
 * A real drag target along the bar's top edge. Compositor only: the fill is a
 * scaleX, the thumb a translateX, written straight to the DOM. A tick glides;
 * a jump back — a skip, a restart, the preview looping round — is written with
 * the transition off, so it resets in one frame with no travel (§5.7).
 */
const BarScrubber = memo(function BarScrubber({
  scrub,
  setScrub,
}: {
  scrub: number | null;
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
      className="group absolute -top-2 left-0 right-0 z-10 h-5 cursor-pointer touch-none"
    >
      <div className="absolute left-0 right-0 top-2 h-1 overflow-hidden rounded-full bg-deck shadow-[inset_0_1px_2px_rgba(0,0,0,0.85)]">
        <div ref={fillRef} className="np-scrub-fill h-full w-full bg-transport" />
      </div>
      {/* thumb — on hover, and always while dragging */}
      <span ref={thumbRef} className="np-scrub-thumb-track pointer-events-none absolute inset-x-0 top-0 h-full">
        <span
          className={`absolute left-0 top-1/2 -ml-1.5 -mt-1.5 h-3 w-3 rounded-full border border-chrome-500 bg-gradient-to-b from-chrome-100 to-chrome-300 shadow-key transition-opacity duration-fast ${
            scrubbing ? "opacity-100" : "opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
          }`}
        />
      </span>
    </div>
  );
});
