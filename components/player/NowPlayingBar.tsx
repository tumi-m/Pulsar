"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { motion, AnimatePresence } from "motion/react";
import {
  Album,
  ArrowRight,
  ChevronUp,
  Disc3,
  LayoutGrid,
  ListMusic,
  Orbit,
  Maximize2,
  Radio,
  RadioTower,
  Shuffle,
  Sparkles,
  X,
} from "lucide-react";
import { Disc } from "./Disc";
import { usePlayerActions, usePlayerState, useTransport, type QueueInfo } from "./PlayerProvider";
import { serviceLabel, type ServiceId } from "@/lib/connect/store";
import { TransportKeys } from "./TransportKeys";
import { CrateIcon } from "../CrateIcon";
import { inAnyCrate } from "@/lib/collection";
import { LG_QUERY, useMediaQuery } from "@/lib/useMediaQuery";
import { DUR, SPRING, fadeUp, useReducedMotion } from "@/lib/motion";
import { emit, request } from "@/lib/events";
import { lazyPanel } from "@/lib/lazyPanel";
import { useSong } from "@/lib/heard";
import { useAtHome } from "@/lib/useAtHome";
import { baseId, said } from "@/lib/queue";
import { playSfx } from "@/lib/sfx";
import { startStation, useStation } from "@/lib/station/store";
import type { Release } from "@/lib/types";

/**
 * Now-Playing bar: the player, floating at the foot of every page. The record
 * slides out of its sleeve and turns while it plays, and one cream key does the
 * thing you came for.
 *
 * Desktop (≥ 768): [track ▸ menu] [⏮ ▶ ⏭] [0:12 ──●── 0:30] [source] |
 * [Shuffle][Crate][Visualise] [× Close].
 * Phone: [track ⌃ menu] [⏮ ▶ ⏭], the song running along the top edge; Shuffle,
 * Crate, Visualise and Close live in the track menu. Where you are in the list,
 * and continuous play, are in that menu at every width.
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
const NowPlayingTitle = lazyPanel(
  () => import(/* webpackChunkName: "transport" */ "./NowPlayingTitle").then((m) => m.NowPlayingTitle),
  { loading: () => <TitleStandIn />, lost: () => <TitleStandIn /> },
);
const QueuePanel = lazyPanel(() => import(/* webpackChunkName: "queue" */ "./QueuePanel").then((m) => m.QueuePanel));
const StationWhy = lazyPanel(() => import("./StationWhy").then((m) => m.StationWhy));
const LevelMeter = lazyPanel(() => import(/* webpackChunkName: "bar-deck" */ "./LevelMeter").then((m) => m.LevelMeter));
const Visualizer = lazyPanel(() => import("../Visualizer").then((m) => m.Visualizer));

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
 * title and the artist. Still — no swap, no live region — and the real block
 * takes its place without moving a thing. It does say what went wrong: a
 * connection that lost the real block has most likely lost the song too.
 */
export function TitleStandIn() {
  const { current, playing, error, loading } = usePlayerState();
  return (
    <span className="relative flex min-w-0 flex-1">
      <span className="relative block h-11 min-w-0 flex-1 overflow-hidden">
        {current && (
          <span data-np-title={current.id} className="flex h-11 w-full min-w-0 items-center gap-3">
            <span className="np-art" data-out={playing || undefined}>
              <Disc playing={playing} />
              <span className="np-cover">
                <span className="absolute inset-0 bg-deck-600" />
              </span>
            </span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate text-[15px] font-semibold leading-tight text-ink lg:text-[16px]">
                {current.title}
              </span>
              {error && !loading ? (
                <span className="mt-0.5 block truncate text-[13px] font-medium text-butter">{error}</span>
              ) : (
                <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[13px] leading-tight text-ink/75">{current.artist}</span>
                </span>
              )}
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
const MENU_ID = "np-track-menu";

const UTIL_KEY =
  "np-util press-key relative flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full";

export function NowPlayingBar() {
  const atHome = useAtHome();
  // A clip is its own player: the bar comes back when you leave.
  const path = usePathname();
  const away = path === "/clips";
  const router = useRouter();
  const { current, playing, shuffle, mode, queue, service } = usePlayerState();
  const onStation = queue?.source === "station";
  const actions = usePlayerActions();
  const { stop, ensureGraph, getSound, toggleShuffle, setMode, next, previous } = actions;
  const swipe = useSwipe(next, previous);
  const desktop = useMediaQuery(MD_QUERY);
  const lg = useMediaQuery(LG_QUERY);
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
  // What is coming, and whether the keyboard asked. It outlives a change of
  // track, unlike the menu: a skip only moves it along.
  const [queueUp, setQueueUp] = useState<{ byKeys: boolean; fromMenu: boolean } | null>(null);
  if (queueUp && !current) setQueueUp(null);
  const queueKey = useRef<HTMLButtonElement | null>(null);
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

  // Publish the bar's real height as --bar-h: with the phone's tabs under it,
  // that is --player-h (globals.css), which floating UI sits above.
  // It changes with the safe-area inset and the breakpoint, so it is measured
  // rather than assumed. It no longer changes on a skip or an error: status
  // replaces the artist line instead of adding one.
  const barRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const el = barRef.current;
    if (!current || away || !el) {
      root.style.removeProperty("--bar-h");
      return;
    }
    const publish = () => root.style.setProperty("--bar-h", `${Math.ceil(el.offsetHeight)}px`);
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--bar-h");
    };
  }, [current, away]);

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
      if (menuRef.current?.contains(t) || menuToggleRef.current?.contains(t) || (t as Element).closest?.("[data-bar-scrim]")) return;
      setMenuFor(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMenuFor(null);
      menuToggleRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    if (focusMenu.current) {
      focusMenu.current = false;
      menuRef.current?.querySelector<HTMLElement>("button")?.focus();
    }
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
      // However the menu closes — a row (Up next, Visualise, Add to crate…),
      // Shift+N/P moving the track, Escape — focus that was inside it goes
      // back to the track button, rather than falling to <body> when the row
      // it was on leaves. (The menu is still in the DOM here: it is exiting.)
      if (menu?.contains(document.activeElement)) toggle?.focus();
    };
  }, [menuOpen]);

  // Contract §6: other chrome (the phone search dock) steps aside for either.
  const something = menuOpen || queueUp !== null;
  useLayoutEffect(() => {
    if (!something) return;
    const root = document.documentElement;
    root.setAttribute("data-bar-menu", "");
    return () => root.removeAttribute("data-bar-menu");
  }, [something]);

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
      {/* On a phone the page behind steps back, and a tap on it only puts the
          menu away: it used to play whatever tile was under the finger. */}
      <AnimatePresence>
        {something && !desktop && current && !away && (
          <motion.div
            key="scrim"
            data-bar-scrim
            aria-hidden
            className="np-scrim fixed inset-0 z-player"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: DUR.instant }}
            onClick={() => {
              setMenuFor(null);
              setQueueUp(null);
            }}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {current && !away && (
          <motion.div
            ref={barRef}
            role="region"
            aria-label="Player"
            // First appearance: it floats up. The whole transform string animates so
            // Motion can hand it to WAAPI. Under reduced motion it is simply
            // there.
            initial={reduced ? false : { transform: "translateY(100%)" }}
            animate={{ transform: "translateY(0%)" }}
            exit={reduced ? { opacity: 0, transition: { duration: DUR.instant } } : { transform: "translateY(100%)" }}
            transition={SPRING}
            className="np-float fixed inset-x-0 bottom-0 z-player"
          >
            <div className="np-dock" data-playing={playing}>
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
                  className="np-menu absolute bottom-full left-0 mb-2.5 max-h-[calc(100dvh-var(--player-h,0px)-72px)] w-[min(100%,330px)] overflow-y-auto overscroll-contain"
                >
                  <MenuHeader queue={queue} current={current} service={Boolean(service)} />

                  <MenuRow
                    icon={<ListMusic size={15} />}
                    tone="bg-aqua/15 text-aqua"
                    label={`See what is coming up${queue?.upNext ? `. Next: ${queue.upNext.title} by ${queue.upNext.artist}` : ""}`}
                    onClick={(e) => {
                      closeMenu();
                      setQueueUp({ byKeys: e.detail === 0, fromMenu: true });
                    }}
                  >
                    <span className="block truncate">
                      Up next
                      {queue?.canNext && <span className="text-ink/70">: {queue.upNext ? queue.upNext.title : "a shuffle pick"}</span>}
                    </span>
                  </MenuRow>

                  <MenuRow
                    icon={<CrateIcon size={15} filled={inCrate} />}
                    tone="bg-peach/15 text-peach"
                    onClick={() => {
                      closeMenu();
                      request("pulsar-crate-picker", current);
                    }}
                  >
                    {inCrate ? "In a crate — add to another" : "Add to crate"}
                  </MenuRow>

                  <MenuRow
                    icon={<Radio size={15} />}
                    tone="bg-peach/20 text-peach"
                    onClick={() => {
                      closeMenu();
                      request("pulsar-open-services", null);
                    }}
                  >
                    {service ? `Listening with ${serviceLabel(service)}` : "Hear the whole song"}
                  </MenuRow>

                  <MenuRow
                    icon={<RadioTower size={15} />}
                    tone="bg-aqua/15 text-aqua"
                    onClick={() => {
                      closeMenu();
                      startStation(current, actions);
                    }}
                  >
                    {onStation ? "Start again from this one" : "Start a station from this"}
                  </MenuRow>

                  {!onStation && (
                    <MenuRow
                      icon={<Shuffle size={15} />}
                      tone="bg-butter/15 text-butter"
                      pressed={shuffle}
                      onClick={toggleShuffle}
                    >
                      Shuffle
                    </MenuRow>
                  )}

                  <MenuRow
                    icon={<ArrowRight size={15} />}
                    tone="bg-aqua/15 text-aqua"
                    pressed={mode === "cont"}
                    onClick={() => setMode(mode === "cont" ? "loop" : "cont")}
                  >
                    Continuous play
                  </MenuRow>

                  <MenuRow
                    icon={<Sparkles size={15} />}
                    tone="bg-peach/20 text-peach"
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

                  {path !== "/listen" && (
                    <MenuRow
                      icon={<Orbit size={15} />}
                      tone="bg-lilac/20 text-lilac"
                      onClick={() => {
                        closeMenu();
                        router.push("/listen");
                      }}
                    >
                      Look inside it, in the listening room
                    </MenuRow>
                  )}

                  <MenuRow
                    icon={<Album size={15} />}
                    tone="bg-lilac/20 text-lilac"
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
                    tone="bg-peach/15 text-peach"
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

            <AnimatePresence>
              {queueUp && (
                <QueuePanel key="queue" wide={desktop} focus={queueUp.byKeys} opener={queueUp.fromMenu ? menuToggleRef : queueKey} onClose={() => setQueueUp(null)} />
              )}
            </AnimatePresence>

            {!desktop && onStation && <StationWhy hidden={menuOpen || queueUp !== null} />}
            {!desktop && <BarScrubber scrub={scrub} setScrub={setScrub} />}

            <div
              className={`flex items-center ${desktop ? "gap-2 py-2.5 pl-3 pr-2.5 lg:gap-3" : "gap-2 py-2 pl-2 pr-2.5"}`}
            >
              {/* The track: art, title, status. A tap opens the menu. Desktop:
                  sized to its content (up to 22rem). Phone: it takes what the
                  keys leave, and it is the crate's flight target. */}
              <button
                ref={menuToggleRef}
                type="button"
                onClick={(e) => {
                  // detail 0: Enter or Space, not a pointer.
                  if (swipe.swallow()) return;
                  if (!menuOpen && e.detail === 0) focusMenu.current = true;
                  setQueueUp(null);
                  setMenuFor(menuOpen ? null : current.id);
                }}
                {...(desktop ? {} : swipe.handlers)}
                aria-expanded={menuOpen}
                aria-controls={menuOpen ? MENU_ID : undefined}
                aria-label={`${current.title} by ${current.artist} — open options`}
                data-crate-target={desktop ? undefined : "4"}
                className={`np-track group press-surface flex min-w-0 items-center gap-1.5 rounded-[28px] py-0.5 pl-0.5 pr-1.5 text-left ${
                  desktop ? `flex-initial ${onStation ? "max-w-[19rem] xl:max-w-[27rem]" : "max-w-[19rem]"}` : "flex-1 overflow-x-clip"
                }`}
              >
                <NowPlayingTitle
                  marks={!desktop}
                  artOverlay={
                    <>
                      {/* The one thing on the bar that moves with the music,
                          at the foot of the sleeve. */}
                      {playing && (
                        <span className="pointer-events-none absolute inset-x-0 bottom-0 h-[26px] bg-gradient-to-t from-deck/75 to-transparent px-[9px] pb-[6px] pt-[8px]">
                          <LevelMeter
                            playing={playing && scrub === null}
                            getSound={getSound}
                            bars={5}
                            className="h-full w-full text-cream drop-shadow-[0_1px_3px_rgba(6,3,20,0.7)]"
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
                    className={`np-more flex-shrink-0 text-ink/65 transition-transform duration-fast ${menuOpen ? "rotate-180" : ""}`}
                  />
                )}
              </button>

              <TransportKeys variant={desktop ? "bar" : "barPhone"} />

              {desktop && (
                <span className="flex min-w-[150px] flex-1 items-center gap-3 px-1.5 text-[13.5px] tabular-nums text-ink/70 lg:px-3">
                  <Clock scrub={scrub} />
                  <BarScrubber inline scrub={scrub} setScrub={setScrub} />
                  <Clock whole />
                </span>
              )}

              {desktop && lg && <SourceKey service={service} />}

              {desktop && (
                <>
                  <span className="mx-0.5 h-8 w-px flex-shrink-0 bg-white/10" aria-hidden />

                  <button
                    ref={queueKey}
                    type="button"
                    onClick={(e) => {
                      playSfx("key");
                      setQueueUp(queueUp ? null : { byKeys: e.detail === 0, fromMenu: false });
                    }}
                    aria-label="Up next"
                    data-queue-key
                    aria-expanded={queueUp !== null}
                    title="Up next"
                    className={UTIL_KEY}
                    data-on={queueUp !== null || undefined}
                  >
                    <ListMusic size={18} />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (onStation) return;
                      playSfx("key");
                      toggleShuffle();
                    }}
                    aria-label="Shuffle"
                    aria-pressed={shuffle && !onStation}
                    aria-disabled={onStation || undefined}
                    title={onStation ? "A station is already in the order it was chosen" : "Shuffle"}
                    className={`${UTIL_KEY} ${onStation ? "opacity-40" : ""} max-lg:hidden`}
                  >
                    <Shuffle size={16} />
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
                    className={UTIL_KEY}
                    data-on={inCrate || undefined}
                  >
                    <CrateIcon size={17} filled={inCrate} />
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      playSfx("key");
                      openVisualizer(e.detail === 0);
                    }}
                    aria-label="Open visualiser"
                    title="Visualise"
                    className={UTIL_KEY}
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
                    className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-ink/55 transition-colors duration-instant hover:bg-ink/10 hover:text-ink"
                  >
                    <X size={17} />
                  </button>
                </>
              )}
            </div>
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
      className="press-key flex h-11 flex-shrink-0 items-center gap-2 rounded-full px-3 text-[14px] text-ink/80 hover:text-ink"
    >
      <span className={`h-2 w-2 rounded-full ${service ? "bg-aqua" : "bg-chrome-500"}`} aria-hidden />
      {label}
    </button>
  );
}

/* ── the swipe ─────────────────────────────────────────────── */

/** Travel that turns the record over, and how far the title goes with a finger. */
const TURN_PX = 56;
const GIVE = 0.55;

/**
 * On a phone, a finger drawn across the title is next (to the left) or previous
 * (to the right). The title goes with it, and springs back or gives way to the
 * next one. Up and down still scrolls the page.
 */
function useSwipe(next: () => void, previous: () => void) {
  const from = useRef<{ id: number; x: number; y: number; dx: number; on: boolean } | null>(null);
  const swiped = useRef(false);
  const [handlers] = useState(() => {
    const slide = (el: HTMLElement, x: number, held: boolean) => {
      const inner = el.firstElementChild as HTMLElement | null;
      if (!inner) return;
      inner.style.transition = held ? "none" : "translate var(--spring-ms) var(--spring), opacity var(--spring-ms) var(--spring)";
      inner.style.translate = x ? `${x * GIVE}px` : "";
      inner.style.opacity = x ? String(1 - Math.min(0.55, Math.abs(x) / 260)) : "";
    };
    const end = (e: React.PointerEvent<HTMLElement>, count: boolean) => {
      const f = from.current;
      if (!f || f.id !== e.pointerId) return;
      from.current = null;
      if (!f.on) return;
      slide(e.currentTarget, 0, false);
      swiped.current = true;
      // The click this makes, if it makes one, comes before the next task.
      setTimeout(() => (swiped.current = false), 0);
      if (!count || Math.abs(f.dx) < TURN_PX) return;
      playSfx("key");
      if (f.dx < 0) act.current.next();
      else act.current.previous();
    };
    return {
      style: { touchAction: "pan-y" } as const,
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (e.isPrimary && e.pointerType === "touch") from.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, on: false };
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        const f = from.current;
        if (!f || f.id !== e.pointerId) return;
        f.dx = e.clientX - f.x;
        if (!f.on && Math.abs(f.dx) > 10 && Math.abs(f.dx) > Math.abs(e.clientY - f.y) * 1.4) {
          f.on = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        if (f.on) slide(e.currentTarget, f.dx, true);
      },
      onPointerUp: (e: React.PointerEvent<HTMLElement>) => end(e, true),
      onPointerCancel: (e: React.PointerEvent<HTMLElement>) => end(e, false),
    };
  });
  const act = useRef({ next, previous });
  useEffect(() => {
    act.current = { next, previous };
  });
  /** Whether the click that has just arrived was the end of a swipe. */
  const swallow = () => swiped.current;
  return { handlers, swallow };
}

/* ── the menu ─────────────────────────────────────────────────── */

function MenuHeader({ queue, current, service }: { queue: QueueInfo | null; current: Release; service: boolean }) {
  const station = useStation();
  const heard = useSong(current.id);
  const song = service || current.type === "single" ? null : heard;
  if (queue?.source === "station") {
    const why = station.why[current.id];
    return (
      <div className="px-5 pb-2 pt-4">
        <p className="truncate text-[13px] text-ink/65">A station from {queue.label}</p>
        {(why || station.state !== "on") && (
          <p className="mt-1 text-[14.5px] leading-snug text-ink/90">
            {why ?? (station.state === "asking" ? "Choosing what comes next." : "Nobody answered about what comes next. It will ask again.")}
          </p>
        )}
      </div>
    );
  }
  const place = (
    <p className={`truncate text-[13px] text-ink/65 ${song ? "" : "px-5 pb-1.5 pt-4"}`}>
      {queue ? (
        <>
          {said(queue.label)} · {queue.pos} of {queue.len}
        </>
      ) : (
        "Preview"
      )}
    </p>
  );
  if (!song) return place;
  return (
    <div className="px-5 pb-2 pt-4">
      {place}
      <p className="mt-1 text-[15px] leading-snug text-ink">{song.title}</p>
      {song.hear && <p className="mt-0.5 text-pretty text-[14px] leading-snug text-ink/75">{song.hear}</p>}
    </div>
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
      <span className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full ${tone}`}>{icon}</span>
      <span className="min-w-0 flex-1 text-[14px] text-ink">{children}</span>
      {pressed !== undefined && <span className="np-led" data-on={pressed} aria-hidden />}
    </button>
  );
}

/* ── the clocks ───────────────────────────────────────────────── */

const clock = (s: number) =>
  Number.isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00";

/** Where the song is, or how long it is. Ticks 4×/s, so it is on its own. */
function Clock({ scrub = null, whole = false }: { scrub?: number | null; whole?: boolean }) {
  const { elapsed, duration } = useTransport();
  const at = whole ? duration : scrub !== null ? scrub * duration : elapsed;
  return (
    <span className={`w-[34px] flex-shrink-0 ${whole ? "" : "text-right text-ink"}`} data-clock={whole ? "whole" : "now"}>
      {duration > 0 ? clock(at) : "-:--"}
    </span>
  );
}

/* ── the scrubber ─────────────────────────────────────────────── */

/**
 * A real drag target: between the two clocks on a desktop (`inline`), along the
 * bar's top edge on a phone. Compositor only: the fill is a
 * scaleX, the thumb a translateX, written straight to the DOM. A tick glides;
 * a jump back — a skip, a restart, the preview looping round — is written with
 * the transition off, so it resets in one frame with no travel (§5.7).
 */
const BarScrubber = memo(function BarScrubber({
  scrub,
  setScrub,
  inline = false,
}: {
  scrub: number | null;
  inline?: boolean;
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
      className={`group cursor-pointer touch-none ${inline ? "relative h-11 min-w-0 flex-1" : "absolute -top-2.5 left-6 right-6 z-10 h-6"}`}
    >
      <div className={`absolute left-0 right-0 overflow-hidden rounded-full bg-ink/15 ${inline ? "top-[20px] h-1" : "top-[9px] h-[3px]"}`}>
        <div ref={fillRef} className="np-scrub-fill h-full w-full bg-transport" />
      </div>
      {/* thumb — on hover, and always while dragging */}
      <span ref={thumbRef} className="np-scrub-thumb-track pointer-events-none absolute inset-x-0 top-0 h-full">
        <span
          className={`absolute left-0 top-1/2 -ml-1.5 -mt-1.5 h-3 w-3 rounded-full bg-cream shadow-peach transition-opacity duration-fast ${
            scrubbing ? "opacity-100" : "opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
          }`}
        />
      </span>
    </div>
  );
});
