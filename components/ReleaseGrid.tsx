"use client";

import { useState, useMemo, useEffect, useLayoutEffect, useRef, useCallback, type ReactNode } from "react";
import { motion, AnimatePresence } from "motion/react";
import { WAIT, within } from "@/lib/net";
import type { Release } from "@/lib/types";
import { ReleaseCard } from "./ReleaseCard";
import { SectionHeader } from "./SectionHeader";
import { ReleaseDetail } from "./ReleaseDetail";
import { GenreFilter } from "./GenreFilter";
import { SearchBar } from "./SearchBar";
import { Segmented } from "./Segmented";
import { FloatingDock } from "./FloatingDock";
import { usePlayerActions, type QueueInit } from "./player/PlayerProvider";
import { recordKey } from "@/lib/match";
import { findRecords, searchLocal } from "@/lib/search";
import { genreBucket, GENRE_BUCKETS, type GenreBucket } from "@/lib/utils";
import { useFound } from "@/lib/useFound";
import { watchWall } from "@/lib/headings";
import {
  buildAllSectionHeaders,
  SECTION_MIN,
  SECTION_ROW,
  clampCols,
  colsForWidth,
  computeCols,
  gridGrouping,
  isCompact,
  parseZoom,
  ZOOM_KEY,
  type Grouping,
  type ViewMode,
} from "@/lib/grid";
import { createVisibleTracker, measure, play as playFlip } from "@/lib/flipGrid";
import { DUR, SPRING, useReducedMotion } from "@/lib/motion";
import { useLean } from "@/lib/physics";
import { SlidersHorizontal } from "lucide-react";
import { on, onRequest, request } from "@/lib/events";
import { setShelf } from "@/lib/dig/shelf";
import { lazyPanel } from "@/lib/lazyPanel";
import { loadFormat, type MediaFormat } from "@/lib/format";
import { loadShowType, saveShowType, SHOW_TYPES, type ShowType } from "@/lib/settings";
import {
  loadProfile,
  scoreRelease,
  tileSizes,
  learnedProfile,
  type TasteProfile,
} from "@/lib/taste";
import { getFavorites, getPlaylist } from "@/lib/collection";

// Panels render nothing until they are asked for, so their code follows the
// page instead of riding in it. A key pressed before one lands still opens it:
// lib/events holds the request until its listener mounts (onRequest).
const OnboardingQuiz = lazyPanel(() => import("./OnboardingQuiz").then((m) => m.OnboardingQuiz));
const Visualizer = lazyPanel(() => import("./Visualizer").then((m) => m.Visualizer));
const SamplesExplorer = lazyPanel(() => import("./SamplesExplorer").then((m) => m.SamplesExplorer));

interface ReleaseGridProps {
  releases: Release[];
}

const PAGE = 60;
/** The album opens as the right-half panel from here, and the grid is pushed. */
const DESKTOP = "(min-width: 1024px)";
/** At most this many in-view tiles are FLIP'd (lib/flipGrid). */
const FLIP_MAX = 24;
/** `.tile-pulse` (tiles.css) runs this long after "Show in grid". */
const PULSE_MS = 900;
/** Where `scrollend` is missing, "Show in grid" pulses this long after it scrolls. */
const SCROLL_LAND_MS = 1200;
/** …and where it exists, at the latest this long after (if no scroll happened). */
const SCROLLEND_GRACE_MS = 3000;
/** The pinch HUD stays up this long after the last step. */
const HUD_MS = 900;
/** A trackpad pinch (ctrl+wheel) re-arms after this long with no wheel. */
const WHEEL_REARM_MS = 250;

const VIEWS: readonly { id: ViewMode; label: string }[] = [
  { id: "latest", label: "Latest" },
  { id: "streamed", label: "Most played" },
  { id: "foryou", label: "For you" },
];
/** A tile's entrance: its place in an appended page (true for the first), or none. */
type Enter = number | true | undefined;

/**
 * Write the grid's columns on <html> (docs/redesign.md §4.3): the same four
 * things the pre-paint script writes before the first paint (lib/prepaint.ts),
 * here with the view's grouping rules. CSS does the rest — no React render.
 * Each is written only when it changes.
 */
function writeGridAttrs(cols: number, group: Grouping) {
  const d = document.documentElement;
  const c = String(cols);
  if (d.style.getPropertyValue("--cols") !== c) d.style.setProperty("--cols", c);
  if (d.getAttribute("data-cols") !== c) d.setAttribute("data-cols", c);
  if (d.getAttribute("data-group") !== group) d.setAttribute("data-group", group);
  const compact = isCompact(cols, window.innerWidth);
  if (d.hasAttribute("data-compact") !== compact) d.toggleAttribute("data-compact", compact);
}

const tileSelector = (id: string) =>
  `[data-release-id="${typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id}"]`;

/**
 * The anchor a FLIP keeps in place: `prefer` (the tapped or pinched tile)
 * while it is in view, else the first tile in view.
 */
function pickAnchor(first: Map<string, DOMRect>, prefer: string | null | undefined): string | null {
  const vh = window.innerHeight;
  const inView = (r: DOMRect | undefined) => Boolean(r && r.bottom > 0 && r.top < vh);
  if (prefer && inView(first.get(prefer))) return prefer;
  for (const [id, r] of first) if (inView(r)) return id;
  return null;
}

/**
 * The album pushes a history entry (lib/useBackClose) and closing it goes
 * back — and going back restores the scroll offset saved at the push, which
 * is from before the close's anchor: the page smooth-scrolled ~200 px away
 * from the tile the FLIP had just held still. While the album is open on lg
 * the entry under it restores nothing (the mode is per entry: it is set before
 * the push, and the album's own entry gets it back once pushed); the mode
 * comes back once the close's traversal has read it.
 */
interface ScrollHold {
  /** The mode to put back, while one is held. */
  mode: ScrollRestoration | null;
  /** A pending put-back from the last close. */
  reset: (() => void) | null;
}

function holdScrollRestoration(hold: ScrollHold) {
  if (hold.mode != null || typeof history === "undefined" || !("scrollRestoration" in history)) return;
  hold.reset?.();
  hold.mode = history.scrollRestoration;
  history.scrollRestoration = "manual";
}

function releaseScrollRestoration(hold: ScrollHold) {
  const mode = hold.mode;
  if (mode == null) return;
  hold.mode = null;
  let frame = 0;
  const reset = () => {
    window.removeEventListener("popstate", onPop);
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    hold.reset = null;
    history.scrollRestoration = mode;
  };
  // The close's history.back() lands after this; put the mode back a frame
  // after its popstate.
  const onPop = () => {
    frame = requestAnimationFrame(reset);
  };
  window.addEventListener("popstate", onPop, { once: true });
  // A close that came from the browser's Back has already traversed, and no
  // second popstate follows.
  const timer = setTimeout(reset, 1000);
  hold.reset = reset;
}

/**
 * Tile sizes, frozen per page: page k's sizes are what tileSizes gives the
 * first k+1 pages, so a page appended by infinite scroll never re-ranks — and
 * never re-sizes — the pages above it. Page 1 is exactly what it always was.
 * Without a profile the sizes depend only on the index, so one pass will do.
 */
function frozenSizes(list: Release[], taste: TasteProfile | null): number[] {
  if (!taste) return tileSizes(list, null);
  const out: number[] = [];
  for (let start = 0; start < list.length; start += PAGE) {
    const end = Math.min(list.length, start + PAGE);
    const s = tileSizes(list.slice(0, end), taste);
    for (let i = start; i < end; i++) out.push(s[i] ?? 0);
  }
  return out;
}

/** A labelled setting in the filter panel. */
function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="eyebrow mb-2 text-ink/75">{label}</p>
      {children}
    </div>
  );
}

export function ReleaseGrid({ releases }: ReleaseGridProps) {
  const actions = usePlayerActions();
  const reduced = useReducedMotion();
  const [activeGenre, setActiveGenre] = useState<GenreBucket | null>(null);
  const [activeType, setActiveType] = useState<ShowType>("all");
  const [activeLabel, setActiveLabel] = useState<string | null>(null);
  const [view, setView] = useState<ViewMode>("latest");
  const [selectedRelease, setSelectedRelease] = useState<Release | null>(null);
  const [visualizing, setVisualizing] = useState<Release | null>(null);
  const [visible, setVisible] = useState(PAGE);
  const [profile, setProfile] = useState<TasteProfile | null>(null);
  /** The survey: shut, or open with the first pair answered or not. */
  const [survey, setSurvey] = useState<{ first?: string } | null>(null);
  const toWall = useRef(false);
  const [format, setFormat] = useState<MediaFormat>("vinyl");
  const [query, setQuery] = useState("");
  // Server-side search results reach beyond the homepage's ~600-release
  // payload into the full Supabase archive (which grows daily). Only fetched
  // when the local query is too thin to be useful.
  const [serverResults, setServerResults] = useState<Release[]>([]);
  const [archive, setArchive] = useState<"quiet" | "asking" | "lost">("quiet");
  const [archiveAsk, setArchiveAsk] = useState(0);
  const searching = query.trim().length > 0;
  // And past the archive, every record there is: a shop that says "No matches"
  // to somebody's favourite record isn't much of a shop. Only when the wall has
  // little to show, since the catalogues count the whole site as one caller.
  const thin = useMemo(() => searching && searchLocal(releases, query).length < 24, [searching, releases, query]);
  const elsewhere = useFound<Release>("/api/albums", "releases", thin ? query : "");

  // The search is in the address: it is there after a reload, or Back from a
  // record's page, and it can be sent to somebody.
  const fromAddress = useRef(false);
  useEffect(() => {
    if (!fromAddress.current) {
      fromAddress.current = true;
      const q = new URLSearchParams(window.location.search).get("q")?.slice(0, 120);
      if (q?.trim()) {
        // After hydration, which knows of no search.
        setTimeout(() => setQuery(q), 0);
        return;
      }
    }
    const write = () => {
      const url = new URL(window.location.href);
      const q = query.trim();
      if (url.pathname !== "/" || (url.searchParams.get("q") ?? "") === q) return;
      if (q) url.searchParams.set("q", q);
      else url.searchParams.delete("q");
      // An open panel's own entry keeps its mark (lib/useBackClose).
      const overlay = window.history.state?.pulsarOverlay;
      window.history.replaceState(overlay ? { pulsarOverlay: overlay } : {}, "", url);
    };
    const t = setTimeout(write, 400);
    // Shutting a panel goes back to an address from before the last few letters.
    window.addEventListener("popstate", write);
    return () => {
      clearTimeout(t);
      window.removeEventListener("popstate", write);
    };
  }, [query]);

  /* Live values for the handlers below, which are registered once. */
  const gridRef = useRef<HTMLDivElement | null>(null);
  const wallMark = useRef<HTMLElement>(null);
  useEffect(() => (wallMark.current ? watchWall(wallMark.current) : undefined), []);
  useLean(gridRef);
  const reducedRef = useRef(reduced);
  const viewRef = useRef<ViewMode>(view);
  const searchingRef = useRef(searching);
  const selectedRef = useRef<Release | null>(null);
  const profileRef = useRef<TasteProfile | null>(null);
  const releasesRef = useRef(releases);
  useEffect(() => {
    reducedRef.current = reduced;
  }, [reduced]);
  useEffect(() => {
    selectedRef.current = selectedRelease;
  }, [selectedRelease]);
  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  // Debounced server-side search: when the local query is thin (< 24 results
  // in the shipped payload), ask the archive so deep-catalogue matches still
  // surface. Merged + deduped with local results below.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setServerResults([]);
      setArchive("quiet");
      return;
    }
    setArchive("asking");
    // The request is aborted when the query changes. Before, only the debounce
    // timer was cleared: a slow response for "radio" could land after the one
    // for "radiohead" and merge its results into the newer search.
    const ctrl = new AbortController();
    setServerResults([]); // never show the previous query's archive hits under this one
    const handle = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: within(WAIT.quick, ctrl.signal) })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`search said ${r.status}`))))
        .then((d) => {
          if (ctrl.signal.aborted) return;
          setServerResults((d.releases ?? []) as Release[]);
          setArchive("quiet");
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setArchive("lost");
        });
    }, 350);
    return () => {
      clearTimeout(handle);
      ctrl.abort();
    };
  }, [query, archiveAsk]);

  // Typed at the top of the page, a search looked as if it had found nothing at
  // all: what it found was below the fold. It comes up at the first pause, and
  // again if something late pushes it down, unless a hand has taken the page
  // somewhere else meanwhile.
  //
  // By hand, a frame at a time, from where the wall really is. The browser's own
  // smooth scroll aims once, at a wall that is still changing height; and Chrome
  // adds a jump made while one is running to the end of it, so on a slow machine
  // the page flew six hundred pixels past what had been found.
  useEffect(() => {
    if (!query.trim()) return;
    let frame = 0;
    // Where the browser would stop: under what covers the top of the page (html, scroll-padding), and the wall's own margin.
    const px = (v: string) => parseFloat(v) || 0;
    const covered = () => px(getComputedStyle(document.documentElement).scrollPaddingTop) + (gridRef.current ? px(getComputedStyle(gridRef.current).scrollMarginTop) : 0);
    const away = () => (gridRef.current ? gridRef.current.getBoundingClientRect().top - covered() : 0);
    const bringUp = () => {
      // The first thing found, which is a heading lower than the wall it is on.
      const top = (gridRef.current?.querySelector("[data-release-id]") ?? gridRef.current)?.getBoundingClientRect().top ?? 0;
      if (frame || top < (window.visualViewport?.height ?? window.innerHeight) * 0.45) return;
      let last = performance.now();
      const step = (now: number) => {
        const left = away();
        // A busy page hands over frames that began before this did: never no time at all.
        const by = reducedRef.current || Math.abs(left) < 1.5 ? left : left * (1 - Math.exp(-Math.max(8, now - last) / 95));
        window.scrollTo({ top: window.scrollY + by, behavior: "instant" });
        // Landed, or as far as the page goes.
        const room = left > 0 ? document.documentElement.scrollHeight - window.innerHeight - window.scrollY : window.scrollY;
        frame = Math.abs(by - left) < 0.01 || room < 1 ? 0 : requestAnimationFrame(step);
        last = now;
      };
      frame = requestAnimationFrame(step);
    };
    const late = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(bringUp);
    const timers = [
      setTimeout(() => {
        bringUp();
        late?.observe(document.body);
      }, 240),
      setTimeout(() => late?.disconnect(), 9_000),
    ];
    const stop = () => {
      timers.forEach(clearTimeout);
      cancelAnimationFrame(frame);
      late?.disconnect();
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchmove", stop);
      window.removeEventListener("pointerdown", stop);
      window.removeEventListener("keydown", stop);
    };
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchmove", stop, { passive: true });
    // The scroll bar, a record, Page Down. Another letter starts all this again.
    window.addEventListener("pointerdown", stop);
    window.addEventListener("keydown", stop);
    return stop;
  }, [query]);

  /* ── Columns: CSS, written on <html> ───────────────────────────
     The pre-paint script set --cols, data-cols, data-group and data-compact
     before the first paint. From here resize, pinch and the view write them
     directly; React keeps a column count only for the pinch HUD. Pinch OUT →
     fewer, bigger tiles; pinch IN → more per row. `zoom` is a delta from the
     width's base count, so the choice survives resizes and rotation. */
  const zoomRef = useRef(0);
  /** The columns as last written on <html> (set at mount). */
  const colsRef = useRef(0);
  const syncGrid = useCallback(() => {
    const cols = computeCols(colsForWidth(window.innerWidth), zoomRef.current);
    colsRef.current = cols;
    writeGridAttrs(cols, gridGrouping({ cols, view: viewRef.current, searching: searchingRef.current }));
    return cols;
  }, []);

  useEffect(() => {
    try {
      zoomRef.current = parseZoom(localStorage.getItem(ZOOM_KEY));
    } catch {
      zoomRef.current = 0;
    }
    syncGrid();
    let frame = 0;
    const onResize = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        syncGrid();
      });
    };
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      window.removeEventListener("resize", onResize);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [syncGrid]);

  // The grouping follows the view: only the date-ordered Latest view, and not
  // while searching. A CSS change: the headers are always in the tree.
  useEffect(() => {
    viewRef.current = view;
    searchingRef.current = searching;
    syncGrid();
  }, [view, searching, syncGrid]);

  const [hudCols, setHudCols] = useState<number | null>(null);
  const hudTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (hudTimer.current) clearTimeout(hudTimer.current);
    },
    [],
  );

  // One column step: measure the tiles in view, write the new columns, then
  // FLIP them from their old boxes, keeping the tile under the pinch in place.
  const stepZoom = useCallback(
    (dir: 1 | -1, at?: { x: number; y: number }) => {
      const cur = colsRef.current;
      const next = clampCols(cur + dir);
      if (next === cur) return; // already at a limit
      const grid = gridRef.current;
      const under =
        at && typeof document.elementFromPoint === "function"
          ? document.elementFromPoint(at.x, at.y)?.closest("[data-release-id]")?.getAttribute("data-release-id")
          : null;
      const first = grid ? measure(grid, FLIP_MAX, under) : new Map<string, DOMRect>();
      zoomRef.current = next - colsForWidth(window.innerWidth);
      try {
        localStorage.setItem(ZOOM_KEY, String(zoomRef.current));
      } catch {
        /* storage unavailable: the step still applies for this visit */
      }
      syncGrid();
      if (grid) playFlip(first, grid, { anchorId: pickAnchor(first, under), reduced: reducedRef.current });
      setHudCols(next);
      if (hudTimer.current) clearTimeout(hudTimer.current);
      hudTimer.current = setTimeout(() => setHudCols(null), HUD_MS);
    },
    [syncGrid],
  );

  // Native pinch (two fingers) and trackpad pinch (ctrl+wheel), one column
  // step per gesture. Nothing here slows a scroll: touchstart is passive, and
  // the non-passive touchmove the pinch needs (to stop the page panning under
  // it) is only attached while a second finger is down.
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const mid = (t: TouchList) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
    let startDist: number | null = null;
    let stepped = false;
    let moveOn = false;

    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || startDist == null) return;
      e.preventDefault(); // we own the pinch; one-finger scroll never gets here
      if (stepped) return; // one step per gesture
      const ratio = dist(e.touches) / startDist;
      if (ratio > 1.25 || ratio < 0.8) {
        stepped = true;
        // Spread apart → zoom in → fewer columns; pinch together → more.
        stepZoom(ratio > 1 ? -1 : 1, mid(e.touches));
      }
    };
    const detach = () => {
      if (!moveOn) return;
      el.removeEventListener("touchmove", onMove);
      moveOn = false;
    };
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2 || selectedRef.current) return;
      startDist = dist(e.touches);
      stepped = false;
      if (!moveOn) {
        el.addEventListener("touchmove", onMove, { passive: false });
        moveOn = true;
      }
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length >= 2) return;
      startDist = null;
      stepped = false; // re-armed for the next gesture
      detach();
    };

    let wheelArmed = true;
    let wheelIdle: ReturnType<typeof setTimeout> | null = null;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return; // a plain wheel is a scroll: hands off
      e.preventDefault();
      if (wheelIdle) clearTimeout(wheelIdle);
      wheelIdle = setTimeout(() => {
        wheelArmed = true;
      }, WHEEL_REARM_MS);
      if (!wheelArmed || selectedRef.current) return;
      wheelArmed = false;
      stepZoom(e.deltaY > 0 ? 1 : -1, { x: e.clientX, y: e.clientY });
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      detach();
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
      el.removeEventListener("wheel", onWheel);
      if (wheelIdle) clearTimeout(wheelIdle);
    };
  }, [stepZoom]);

  // Which tiles are in view, for the FLIP's measurements (one IntersectionObserver).
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const tracker = createVisibleTracker(el);
    return () => tracker.disconnect();
  }, []);

  /* ── Album open and close: the desktop push ─────────────────────
     On lg the album is the right half. The grid reserves that half and drops
     to 3 columns through CSS (html[data-detail], app/styles/grid.css), and the
     tiles in view FLIP from their old boxes in the same frame, anchored on the
     tapped tile — all before React renders the panel. Below lg the sheet
     covers the grid and nothing moves. */
  const detailOpen = Boolean(selectedRelease);
  const scrollHold = useRef<ScrollHold>({ mode: null, reset: null });
  const openRelease = useCallback((r: Release) => {
    const root = document.documentElement;
    if (!root.hasAttribute("data-detail")) {
      const grid = gridRef.current;
      if (grid && window.matchMedia(DESKTOP).matches) {
        holdScrollRestoration(scrollHold.current);
        const first = measure(grid, FLIP_MAX, r.id);
        root.setAttribute("data-detail", "");
        playFlip(first, grid, { anchorId: pickAnchor(first, r.id), reduced: reducedRef.current });
      } else {
        root.setAttribute("data-detail", "");
      }
    }
    setSelectedRelease(r);
  }, []);
  const closeDetail = useCallback(() => {
    const root = document.documentElement;
    if (root.hasAttribute("data-detail")) {
      const grid = gridRef.current;
      if (grid && window.matchMedia(DESKTOP).matches) {
        const sel = selectedRef.current?.id ?? null;
        const first = measure(grid, FLIP_MAX, sel);
        root.removeAttribute("data-detail");
        playFlip(first, grid, { anchorId: pickAnchor(first, sel), reduced: reducedRef.current });
      } else {
        root.removeAttribute("data-detail");
      }
    }
    releaseScrollRestoration(scrollHold.current);
    setSelectedRelease(null);
  }, []);
  // Every open and close goes through the two above; this only keeps the
  // attribute honest if the selection changes some other way, and clears it
  // (and a held scroll restoration) when the grid unmounts.
  useEffect(() => {
    const root = document.documentElement;
    if (detailOpen !== root.hasAttribute("data-detail")) root.toggleAttribute("data-detail", detailOpen);
  }, [detailOpen]);
  // Only the entry under the album is held: the album's own entry (pushed by
  // ReleaseDetail, whose effects run before this one) restores as usual, so
  // leaving for another page and coming back still finds your place.
  useEffect(() => {
    const mode = scrollHold.current.mode;
    if (detailOpen && mode != null && history.state?.pulsarOverlay != null) history.scrollRestoration = mode;
  }, [detailOpen]);
  useEffect(() => {
    const hold = scrollHold.current;
    return () => {
      document.documentElement.removeAttribute("data-detail");
      hold.reset?.();
      if (hold.mode != null) history.scrollRestoration = hold.mode;
      hold.mode = null;
    };
  }, []);

  // Other chrome still listens for this (the navbar's symmetric header, the dock).
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("pulsar-detail-open", { detail: detailOpen }));
  }, [detailOpen]);

  // `/?play=<release id>` — the release page's "Play in PULSAR" CTA lands
  // here. Find the release in the grid catalogue, open its detail sheet,
  // and start the preview once. Runs once on mount.
  const playedFromParamRef = useRef(false);
  useEffect(() => {
    if (playedFromParamRef.current) return;
    const id = new URLSearchParams(window.location.search).get("play");
    if (!id) return;
    playedFromParamRef.current = true;
    const target = releases.find((r) => r.id === id);
    // Not on the wall today: it still has a page.
    if (!target) return window.location.replace(`/release/${encodeURIComponent(id)}`);
    // Deferred to a task: this effect runs during hydration, and the
    // synchronous setState inside it cascades renders on first paint.
    setTimeout(() => {
      openRelease(target);
      actions.play(target);
    }, 0);
    // Clean the URL so a refresh doesn't replay it.
    window.history.replaceState({}, "", window.location.pathname);
  }, [releases, actions, openRelease]);

  /* ── Taste ──────────────────────────────────────────────────────
     Tile sizes, the "For You" badges and the For You order come from a
     snapshot of the taste profile (quiz + learned from the collection), taken
     at mount, on a view or filter change and when the quiz completes — never
     on a favourite or a crate add, which used to resize tiles under the
     finger that had just tapped the heart. Collections live in localStorage,
     which the server doesn't have, so the first snapshot is taken after mount
     (the server and the hydration render both see none). */
  const [taste, setTaste] = useState<TasteProfile | null>(null);
  const freezeTaste = useCallback((p: TasteProfile | null) => {
    setTaste(learnedProfile(p, getFavorites(), getPlaylist()));
  }, []);

  // Today's shuffle pool ranks every release by the LIVE taste (it should
  // learn from the heart you just tapped). Computed when the picker runs, and
  // cached until the collection or the profile changes, so a favourite costs
  // the grid no render at all.
  const rankCache = useRef<Release[] | null>(null);
  useEffect(() => {
    releasesRef.current = releases;
    rankCache.current = null;
  }, [releases, profile]);
  const rankedForYou = useCallback((): Release[] => {
    if (rankCache.current) return rankCache.current;
    const live = learnedProfile(profileRef.current, getFavorites(), getPlaylist());
    const all = releasesRef.current;
    const list = live
      ? all
          .map((r) => ({ r, s: scoreRelease(r, live) }))
          .sort((a, b) => b.s - a.s)
          .map(({ r }) => r)
      : all;
    rankCache.current = list;
    return list;
  }, []);

  // What they told it last time stands until they finish telling it again.
  const openSurvey = useCallback((first?: string) => setSurvey({ first }), []);

  useEffect(() => {
    const p = loadProfile();
    if (p) setProfile(p);
    profileRef.current = p;
    freezeTaste(p);
    setFormat(loadFormat());
    // The menu showed the one chosen last time; the wall showed everything.
    setActiveType(loadShowType());
    const onChange = () => {
      rankCache.current = null;
    };
    const onFormat = (e: Event) => setFormat((e as CustomEvent<MediaFormat>).detail);
    const onType = (e: Event) => {
      setActiveType((e as CustomEvent<ShowType>).detail);
      freezeTaste(profileRef.current);
      setVisible(PAGE);
    };
    // (No onSearch/onCloseDetail — those event channels were dead: nothing
    // dispatches pulsar-search or pulsar-close-detail anymore.)
    // The now-playing bar can send the user into the album sheet, or straight
    // into the artist's discography, for whatever is currently playing.
    // Requests, so one made on another page opens on arrival here.
    const offOpen = onRequest("pulsar-open-release", openRelease);
    const offDiscography = onRequest("pulsar-open-discography", (r) => {
      openRelease(r);
      // Let the detail sheet swap to this record before asking it to show the
      // discography; one that is still loading takes the request when it mounts.
      // Not called off below: these listeners are put up again whenever what they
      // call changes, and the press that asked for this has only been made once.
      setTimeout(() => request("pulsar-show-discography"), 60);
    });
    window.addEventListener("pulsar-collection-change", onChange);
    window.addEventListener("pulsar-format-change", onFormat);
    window.addEventListener("pulsar-type-change", onType);
    const offSurvey = onRequest("pulsar-retake-quiz", (d) => openSurvey(d?.picked));
    // Home, from home, is home without a search on it.
    const onHome = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.('a[href="/"]')) setQuery("");
    };
    document.addEventListener("click", onHome);
    const offWall = onRequest("pulsar-show-wall", (v) => {
      setQuery("");
      setActiveGenre(null);
      setView(v);
      freezeTaste(profileRef.current);
      setVisible(PAGE);
      requestAnimationFrame(() => document.querySelector(".grid-wrap")?.scrollIntoView({ block: "start", behavior: reducedRef.current ? "instant" : "smooth" }));
    });
    return () => {
      offWall();
      document.removeEventListener("click", onHome);
      window.removeEventListener("pulsar-collection-change", onChange);
      window.removeEventListener("pulsar-format-change", onFormat);
      window.removeEventListener("pulsar-type-change", onType);
      offSurvey();
      offOpen();
      offDiscography();
    };
  }, [freezeTaste, openRelease, openSurvey]);

  // What the Selector finds on the shelf when it has nobody to ask.
  useEffect(() => setShelf(releases), [releases]);

  // Tracks already played this shuffle cycle — so shuffle never repeats a song
  // until the whole pool has been heard.
  const playedRef = useRef<Set<string>>(new Set());

  // Today's shuffle picker: next() in shuffle on the grid, a search or a
  // single draws the next taste-ranked record that hasn't played yet (no
  // repeats until the pool is dry). The Visualizer follows the player itself
  // now (`follow`), so the picker no longer reaches into it.
  useEffect(() => {
    actions.setShufflePool((cur) => {
      const baseOf = (r: Release) => r.id.split("#")[0];
      // Track displays share the album's id prefix — count the ALBUM as
      // played, not just the individual track, so shuffle doesn't pick
      // another track off the same album right away.
      if (cur) playedRef.current.add(baseOf(cur));
      const ranked = rankedForYou();
      const pool = ranked.slice(0, Math.max(20, Math.min(120, ranked.length)));
      let fresh = pool.filter((r) => !playedRef.current.has(baseOf(r)));
      if (!fresh.length) {
        // Whole pool heard — start a new cycle (still skip the current album).
        playedRef.current.clear();
        if (cur) playedRef.current.add(baseOf(cur));
        fresh = pool.filter((r) => baseOf(r) !== (cur ? baseOf(cur) : ""));
      }
      if (!fresh.length) return null;
      const next = fresh[Math.floor(Math.random() * fresh.length)];
      playedRef.current.add(baseOf(next));
      return next;
    });
    return () => actions.setShufflePool(null);
  }, [actions, rankedForYou]);

  const labels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of releases) {
      if (r.label) counts.set(r.label, (counts.get(r.label) ?? 0) + 1);
    }
    return [...counts.entries()]
      .filter(([, n]) => n >= 2)
      .sort((a, b) => b[1] - a[1])
      .map(([l]) => l);
  }, [releases]);

  const available = useMemo(() => {
    const present = new Set<GenreBucket>();
    for (const r of releases) {
      const b = genreBucket(r.genre);
      if (b) present.add(b);
    }
    return GENRE_BUCKETS.filter((g) => present.has(g));
  }, [releases]);

  const hasCharts = useMemo(() => releases.some((r) => (r.popularity ?? 0) > 0), [releases]);

  const { filtered, close, beyond } = useMemo(() => {
    // What the filters let through, of the page's records and the archive's alike.
    const kept = (r: Release) =>
      (activeType === "all" || r.type === activeType) && (!activeGenre || genreBucket(r.genre) === activeGenre) && (!activeLabel || r.label === activeLabel);
    let list = releases;
    if (view === "streamed") {
      list = list.filter((r) => (r.popularity ?? 0) > 0).sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
    } else if (view === "foryou" && taste) {
      list = list
        .map((r) => ({ r, s: scoreRelease(r, taste) }))
        .filter(({ s }) => s > 0)
        .sort((a, b) => b.s - a.s)
        .map(({ r }) => r);
    }
    if (activeType !== "all" || activeGenre || activeLabel) list = list.filter(kept);
    if (!query.trim()) return { filtered: list, close: false, beyond: 0 };
    const others = [...serverResults, ...elsewhere.found];
    const here = findRecords(list, others.filter(kept), query);
    // Nothing, because of a filter somebody forgot was on, is worth saying.
    const all = here.found.length || list === releases ? 0 : findRecords(releases, others, query).found.length;
    return { filtered: here.found, close: here.close, beyond: all };
  }, [releases, activeGenre, activeType, activeLabel, view, taste, query, serverResults, elsewhere.found]);
  /** An empty wall is not the answer while somebody is still being asked, nor when one of them never said. */
  const asking = archive === "asking" || elsewhere.state === "looking";
  const lost = !asking && (archive === "lost" || elsewhere.state === "lost");

  // The grid's list is the queue a plain play(r) of one of its records adopts
  // (docs/redesign.md §5.1 rule 2, §5.3): ⏭/⏮ walk the full `filtered` list
  // in DOM order, pages not loaded yet included; headers are not items. The
  // provider reads a ref, so it is registered once and always answers with
  // the list as it is now; a press snapshots it.
  const gridQueueRef = useRef<QueueInit | null>(null);
  const filteredRef = useRef<Release[]>(filtered);
  const gridSearch = query.trim();
  useEffect(() => {
    filteredRef.current = filtered;
    gridQueueRef.current = {
      source: gridSearch ? "search" : "grid",
      label: gridSearch
        ? `SEARCH "${gridSearch}"`
        : activeGenre
          ? activeGenre.toUpperCase()
          : view === "foryou"
            ? "FOR YOU"
            : view === "streamed"
              ? "MOST PLAYED"
              : "LATEST",
      items: filtered,
    };
  }, [filtered, gridSearch, activeGenre, view]);
  useEffect(() => {
    actions.setContextProvider(() => gridQueueRef.current);
    return () => actions.setContextProvider(null);
  }, [actions]);

  // `shown` only changes when the filter set or the page truly changes.
  const shown = useMemo(() => filtered.slice(0, visible), [filtered, visible]);
  // While searching every tile is the same size, so results pack with no gaps;
  // otherwise the frozen taste-driven sizes.
  const sizes = useMemo(() => (searching ? null : frozenSizes(filtered, taste)), [filtered, taste, searching]);
  const hasMore = visible < filtered.length;

  // The date headers of all three levels, interleaved before the first record
  // of each bucket. Only in the date-ordered Latest view and not while
  // searching; CSS shows the level html[data-group] names (iOS Photos-style:
  // the further you zoom out, the coarser — day → month → year).
  const showHeaders = view === "latest" && !searching;
  const headers = useMemo(() => (showHeaders ? buildAllSectionHeaders(filtered, SECTION_MIN, SECTION_ROW) : []), [filtered, showHeaders]);

  /* ── Entrances ─────────────────────────────────────────────────
     Server HTML is the final state: the tiles there never fade in. Only tiles
     that infinite scroll appends after hydration enter (ReleaseCard `enter`,
     tiles.css .tile-enter), and an id enters once per visit. The value is the
     tile's place in its page, which ReleaseCard turns into the stagger
     (--enter-i: min(i, 11) × 20 ms, so the first 12 of a page arrive 20 ms
     apart). The first of a page passes `true`: its delay is 0, and a 0 would
     read as "no entrance". A tile keeps the value it mounted with for as long
     as it stays mounted, so a later grid render (the next page, the search
     block docking) never changes the prop and never re-renders it. */
  const firstPageRef = useRef<number | null>(null);
  const mountedEnterRef = useRef<Map<string, Enter>>(new Map());
  const enteredRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    // The page the server rendered and the client hydrated.
    if (firstPageRef.current == null) firstPageRef.current = Math.min(PAGE, filteredRef.current.length);
  }, []);
  const firstPage = firstPageRef.current;
  const mountedEnter = mountedEnterRef.current;
  const entered = enteredRef.current;
  const enterFlags = new Map<string, Enter>();
  shown.forEach((r, i) => {
    if (mountedEnter.has(r.id)) {
      enterFlags.set(r.id, mountedEnter.get(r.id));
      return;
    }
    const enters = firstPage != null && i >= firstPage && !entered.has(r.id);
    const inPage = enters ? (i - firstPage) % PAGE : 0;
    enterFlags.set(r.id, enters ? (inPage > 0 ? inPage : true) : undefined);
  });
  useLayoutEffect(() => {
    // Commit-time bookkeeping (render only reads it): which ids are mounted
    // with which value, and which have entered.
    for (const [id, enter] of enterFlags) if (enter !== undefined) enteredRef.current.add(id);
    mountedEnterRef.current = enterFlags;
  });

  const resetPage = () => setVisible(PAGE);

  // Infinite scroll — auto-load the next page as the sentinel nears view.
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible((v) => v + PAGE);
        }
      },
      { rootMargin: "800px 0px" } // prefetch well before the bottom
    );
    io.observe(el);
    return () => io.disconnect();
    // `visible` is in the deps so the observer is rebuilt after each page. An
    // IntersectionObserver only fires on a *transition*, so if the sentinel is
    // still inside the 800px band after loading (a short filtered list), it
    // would otherwise never fire again and "Loading more" would stall forever.
  }, [hasMore, filtered.length, visible]);

  /* ── "Show in grid" (the track menu) ───────────────────────────
     Scroll the record's tile to the middle of the screen, focus it and pulse
     it (.tile-pulse, tiles.css). A record further down than the loaded pages
     is paged in first. html[data-show-in-grid] tells the bar there is
     someone to answer, for as long as this listener is mounted.
     The pulse waits for a smooth scroll to land (a long one takes a couple of
     seconds), so it plays where it can be seen. */
  /** Stops the pending or running pulse and takes its class off. */
  const stopPulse = useRef<(() => void) | null>(null);
  const pendingReveal = useRef<string | null>(null);
  const revealTile = useCallback((el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const travel = Math.abs(r.top + r.height / 2 - window.innerHeight / 2);
    const smooth = !reducedRef.current && travel >= 2;
    el.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "instant" });
    // Focus without a second scroll; the menu that sent us here returns focus
    // to its own key only if focus is still inside it.
    const target = el.querySelector<HTMLElement>(".tile-btn, button") ?? el;
    target.focus({ preventScroll: true });
    stopPulse.current?.();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const start = () => {
      window.removeEventListener("scrollend", start);
      if (timer) clearTimeout(timer);
      // Restart the pulse if it is already running on this tile.
      el.classList.remove("tile-pulse");
      void el.offsetWidth;
      el.classList.add("tile-pulse");
      timer = setTimeout(stop, PULSE_MS);
    };
    const stop = () => {
      window.removeEventListener("scrollend", start);
      if (timer) clearTimeout(timer);
      el.classList.remove("tile-pulse");
      if (stopPulse.current === stop) stopPulse.current = null;
    };
    stopPulse.current = stop;
    if (!smooth) {
      start();
      return;
    }
    window.addEventListener("scrollend", start);
    // Without scrollend, or if the page had nowhere to scroll (no scrollend
    // comes), pulse anyway.
    timer = setTimeout(start, "onscrollend" in window ? SCROLLEND_GRACE_MS : SCROLL_LAND_MS);
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-show-in-grid", "");
    const off = on("pulsar-show-in-grid", ({ id }) => {
      const grid = gridRef.current;
      if (!grid) return;
      const el = grid.querySelector<HTMLElement>(tileSelector(id));
      if (el) {
        revealTile(el);
        return;
      }
      const idx = filteredRef.current.findIndex((r) => r.id === id);
      if (idx < 0) return; // filtered out: nothing to show
      pendingReveal.current = id;
      setVisible((v) => Math.max(v, Math.ceil((idx + 1) / PAGE) * PAGE));
    });
    return () => {
      off();
      root.removeAttribute("data-show-in-grid");
      stopPulse.current?.();
    };
  }, [revealTile]);
  useEffect(() => {
    const id = pendingReveal.current;
    if (!id) return;
    const el = gridRef.current?.querySelector<HTMLElement>(tileSelector(id));
    if (!el) return;
    pendingReveal.current = null;
    revealTile(el);
  }, [shown, revealTile]);

  const views = VIEWS.filter((v) => v.id === "latest" || (v.id === "streamed" ? hasCharts : Boolean(profile)));
  const suggestions = useMemo(() => releases.slice(1, 6), [releases]);

  const refineActive = view !== "latest" || Boolean(activeLabel) || activeType !== "all";

  const filtering = refineActive || Boolean(activeGenre);
  /** What the wall is, where there are no dates to say it: "Gospel EPs", "Most played", "Albums for you". */
  const only = activeType === "all" ? "" : SHOW_TYPES.find((t) => t.id === activeType)!.label;
  const heading = searching
    ? close
      ? "Closest"
      : "Found"
    : view === "foryou" && (activeGenre || only)
      ? `${[activeGenre, only].filter(Boolean).join(" ")} for you`
      : [activeGenre ?? VIEWS.find((v) => v.id === view)!.label, only].filter(Boolean).join(" ");

  const changeView = (v: ViewMode) => {
    setView(v);
    freezeTaste(profileRef.current);
    resetPage();
  };
  const changeGenre = (g: GenreBucket | null) => {
    setActiveGenre(g);
    freezeTaste(profileRef.current);
    resetPage();
    showGridTop();
  };
  const clearFilters = () => {
    setActiveGenre(null);
    setActiveLabel(null);
    setView("latest");
    saveShowType("all");
    freezeTaste(profileRef.current);
    resetPage();
  };

  /** Bring the top of the shelf back under the control band, if it is above it. */
  const showGridTop = () => {
    const grid = gridRef.current;
    if (!grid) return;
    const styles = getComputedStyle(grid);
    const top = grid.getBoundingClientRect().top - (parseFloat(styles.scrollMarginTop) || 0);
    if (top < -1) window.scrollBy({ top, behavior: "instant" });
  };

  // One flat list: the headers interleaved before their bucket's first tile.
  // The record after a header is that section's lead, drawn at double size by
  // CSS; it asks for the larger cover up front.
  const leads = new Set(headers.map((s) => s.beforeIndex));
  const items: ReactNode[] = [];
  let h = 0;
  shown.forEach((release, i) => {
    while (h < headers.length && headers[h].beforeIndex === i) {
      const s = headers[h++];
      items.push(
        <SectionHeader
          key={`h:${s.level}:${s.key}:${s.beforeIndex}`}
          level={s.level}
          bucket={s.key}
          label={s.label}
          count={s.count}
          range={s.range}
        />,
      );
    }
    const size = (sizes?.[i] ?? 0) as 0 | 1 | 2;
    items.push(
      <ReleaseCard
        key={release.id}
        release={release}
        index={i}
        size={size}
        forYou={Boolean(taste) && size > 0}
        lead={leads.has(i)}
        format={format}
        onOpen={openRelease}
        enter={enterFlags.get(release.id)}
      />,
    );
  });

  const hudGrouping = hudCols == null ? "none" : gridGrouping({ cols: hudCols, view, searching });

  return (
    <>
      {/* The visual survey, when it is asked for. Finished, it leaves you at the
          wall, which is what just changed; once it has gone, because the page
          is put back where it was as it goes. */}
      <AnimatePresence
        onExitComplete={() => {
          if (!toWall.current) return;
          toWall.current = false;
          // Once the page has been put back where it was. That took a frame
          // on a computer and several on a phone, which was left half a screen
          // short of the wall it had just arranged.
          let frames = 40;
          const land = () => {
            if (frames-- > 0 && document.body.style.position === "fixed") return void requestAnimationFrame(land);
            document.querySelector(".grid-wrap")?.scrollIntoView({ block: "start", behavior: "instant" });
          };
          requestAnimationFrame(() => requestAnimationFrame(land));
        }}
      >
        {survey && (
          <OnboardingQuiz
            first={survey.first}
            onComplete={(p) => {
              setProfile(p);
              profileRef.current = p;
              freezeTaste(p);
              setSurvey(null);
              setView("foryou");
              toWall.current = true;
            }}
            onClose={() => setSurvey(null)}
          />
        )}
      </AnimatePresence>

      {/* Everything the album push reflows. On lg, html[data-detail] gives the
          right half to the panel at once (grid.css; no padding transition). The
          page's footer clears the player bar. */}
      {/* While searching it is never shorter than the screen: three records make
          a page with nowhere to scroll, and they stayed half-way down it. */}
      <i ref={wallMark} aria-hidden className="pointer-events-none -mt-[57px] mb-[56px] block h-px" />
      <div className={`grid-wrap pb-6 ${query.trim() ? "min-h-[100svh]" : ""}`}>
        <SearchBar
          query={query}
          onQuery={(q) => {
            // Results start at the top of the shelf; typing from further down
            // would otherwise filter a page nobody can see.
            if (q && !query) showGridTop();
            setQuery(q);
            resetPage();
          }}
          filtering={filtering}
          genres={
            <GenreFilter active={activeGenre} onChange={changeGenre} available={available} />
          }
          filters={
            <>
              {views.length > 1 && (
                <FilterRow label="Order">
                  <Segmented label="Order" options={views} value={view} onChange={changeView} />
                </FilterRow>
              )}
              <div className="lg:hidden">
                <FilterRow label="Genre">
                  <GenreFilter layout="panel" active={activeGenre} onChange={changeGenre} available={available} />
                </FilterRow>
              </div>
              <FilterRow label="Releases">
                <Segmented label="Releases" options={SHOW_TYPES} value={activeType} onChange={saveShowType} />
              </FilterRow>
              {labels.length > 0 && (
                <FilterRow label="Record label">
                  <select
                    value={activeLabel ?? ""}
                    aria-label="Record label"
                    onChange={(e) => {
                      setActiveLabel(e.target.value || null);
                      freezeTaste(profileRef.current);
                      resetPage();
                    }}
                    className="well well-list h-11 w-full rounded-full px-4 text-[14px] font-medium"
                  >
                    <option value="">All labels</option>
                    {labels.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </FilterRow>
              )}
              <div className="flex items-center justify-between gap-3 border-t border-white/10 pt-4">
                <button type="button" onClick={() => openSurvey()} className="deck-key press-key h-11 px-4 text-[14px] font-medium">
                  {profile ? "Retake the taste quiz" : "Take the taste quiz"}
                </button>
                {(refineActive || activeGenre) && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="h-11 px-2 text-[14px] font-medium text-ink/80 underline decoration-ink/40 underline-offset-4 hover:text-ink"
                  >
                    Reset
                  </button>
                )}
              </div>
            </>
          }
        />

        {/* Screen readers heard nothing when a search or filter changed the
            grid — no live region existed anywhere in the app. This announces
            the outcome, not every keystroke: it only speaks when the count
            changes, and it's visually hidden. */}
        <p className="sr-only" role="status" aria-live="polite">
          {query.trim() || activeGenre || refineActive
            ? filtered.length === 0
              ? searching && asking
                ? ""
                : `No releases match${query.trim() ? ` “${query.trim()}”` : " these filters"}.`
              : `${filtered.length} release${filtered.length === 1 ? "" : "s"} found.`
            : ""}
        </p>

        {shown.length > 0 && (
          <div className="wall-head">
            <h2 className="sec-h-label">
              <span className="sec-h-title">{heading}</span>
              <span className="sec-h-count">
                {filtered.length} {filtered.length === 1 ? "record" : "records"}
                {searching && asking && ", and still looking"}
              </span>
            </h2>
            <button type="button" onClick={() => request("pulsar-open-search", "filters")} className="deck-key press-key flex h-11 items-center gap-2 px-4 text-[14px] font-medium">
              <SlidersHorizontal size={16} strokeWidth={2.2} aria-hidden />
              Filter
              {filtering && <span className="h-2 w-2 rounded-full bg-aqua" aria-hidden />}
            </button>
          </div>
        )}

        {/* The grid: one tree for the whole visit. Columns, grouping, search,
            the album push and pinch never change a tile's parent or key; the
            columns come from --cols (grid.css). Empty, it stays mounted. */}
        <div ref={gridRef} className="release-grid grid" data-names={searching || undefined}>
          {items}
        </div>

        {shown.length === 0 && (
          /* Say whether a search, the filters or the catalogue is the cause,
             and offer the undo. */
          <div className="flex min-h-[46vh] flex-col items-center justify-center gap-4 px-6 text-center">
            <p className="font-wide text-[24px] font-light leading-tight">
              {!searching ? "Nothing here yet" : beyond ? "Behind a filter" : asking ? "Looking everywhere" : lost ? "Not on the wall" : "No matches"}
            </p>
            {(query.trim() || activeGenre || refineActive) && (
              <>
                <p className="max-w-sm text-[15px] leading-relaxed text-ink/75">
                  {beyond > 0 ? (
                    <>
                      Without {activeGenre && !refineActive ? <>{activeGenre} on</> : "your filters on"} there {beyond === 1 ? "is a record" : `are ${beyond} records`} for{" "}
                      <span className="font-medium text-ink">“{query.trim()}”</span>.
                    </>
                  ) : searching && asking ? (
                    <>
                      <span className="font-medium text-ink">“{query.trim()}”</span> isn&rsquo;t on the wall. Asking everybody else.
                    </>
                  ) : searching && lost ? (
                    <>
                      Not everybody answered, so <span className="font-medium text-ink">“{query.trim()}”</span> may still be out there.
                    </>
                  ) : query.trim() ? (
                    <>
                      Nothing matched <span className="font-medium text-ink">“{query.trim()}”</span>
                      {activeGenre || refineActive ? " with your filters on." : "."}
                    </>
                  ) : (
                    "No records match these filters."
                  )}
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {beyond > 0 && (
                    <button type="button" onClick={clearFilters} className="play-key press-key h-11 px-5 text-[14px] font-medium">
                      <span className="key-legend">Show {beyond === 1 ? "it" : "them"}</span>
                    </button>
                  )}
                  {searching && lost && !beyond && (
                    <button
                      type="button"
                      onClick={() => {
                        setArchiveAsk((n) => n + 1);
                        elsewhere.again();
                      }}
                      className="deck-key press-key h-11 px-5 text-[14px] font-medium"
                    >
                      Try again
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      if (!beyond) clearFilters();
                    }}
                    className="deck-key press-key h-11 px-5 text-[14px] font-medium"
                  >
                    {!searching ? "Clear filters" : filtering && !beyond ? "Clear search and filters" : "Clear search"}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* The pinch readout, iOS Photos style. It only fades: no scale, no
            travel, and the same under reduced motion. Centred by a flex
            wrapper, so no transform is ever needed to place it. */}
        <AnimatePresence>
          {hudCols != null && (
            <motion.div
              key="hud"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: DUR.fast }}
              className="pointer-events-none fixed inset-0 z-toast flex items-center justify-center"
            >
              <div
                className="flex flex-col items-center gap-2 rounded-[28px] bg-deck/95 px-6 py-4 shadow-[0_26px_70px_rgb(4_2_16/0.6)] ring-1 ring-ink/10"
              >
                <div
                  className="grid gap-[3px]"
                  style={{ gridTemplateColumns: `repeat(${hudCols}, 1fr)` }}
                >
                  {Array.from({ length: hudCols * 2 }).map((_, k) => (
                    <span key={k} className="h-2.5 w-2.5 rounded-[3px] bg-ink/85" />
                  ))}
                </div>
                <span className="text-[14px] font-medium text-ink/80">
                  {hudCols} across
                </span>
                {/* mirror the Photos library: tell the user the grid is now
                    grouped, and by what */}
                {hudGrouping !== "none" && (
                  <span className="text-[13px] font-medium text-ink/70">
                    Grouped by {hudGrouping}
                  </span>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* infinite-scroll sentinel + a lit (not blinking) loading lamp */}
        {hasMore && (
          <div ref={sentinelRef} className="flex justify-center py-14">
            <div className="flex items-center gap-2 text-[13px] font-medium text-ink/70">
              <span className="h-1.5 w-1.5 rounded-full bg-peach" />
              Loading more
            </div>
          </div>
        )}
      </div>

      {/* the album: the right half on lg (the grid is pushed), a sheet below */}
      <ReleaseDetail
        release={selectedRelease}
        onClose={closeDetail}
        onOpen={openRelease}
        onVisualize={(r) => {
          closeDetail();
          setVisualizing(r);
        }}
      />

      {/* live audio-reactive visualizer; follows ⏭/⏮ and auto-advance */}
      <Visualizer release={visualizing} follow onClose={() => setVisualizing(null)} />

      {/* crates, favorites and their exports */}
      <FloatingDock onOpen={openRelease} suggestions={suggestions} />

      {/* AI mood/taste assistant */}

      {/* Samples mode — opened from the navbar */}
      <SamplesExplorer releases={releases} />
    </>
  );
}
