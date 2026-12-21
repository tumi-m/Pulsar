"use client";

import { useState, useMemo, useEffect, useLayoutEffect, useRef, useCallback, type ReactNode } from "react";
import { motion, AnimatePresence } from "motion/react";
import type { Release } from "@/lib/types";
import { ReleaseCard } from "./ReleaseCard";
import { SectionHeader } from "./SectionHeader";
import { ReleaseDetail } from "./ReleaseDetail";
import { GenreFilter } from "./GenreFilter";
import { OnboardingQuiz } from "./OnboardingQuiz";
import { FormatPicker } from "./FormatPicker";
import { FloatingDock } from "./FloatingDock";
import { Visualizer } from "./Visualizer";
import { AiChat } from "./AiChat";
import { CratePicker } from "./CratePicker";
import { SamplesExplorer } from "./SamplesExplorer";
import { usePlayerActions, type QueueInit } from "./player/PlayerProvider";
import { genreBucket, GENRE_BUCKETS, type GenreBucket } from "@/lib/utils";
import {
  buildAllSectionHeaders,
  clampCols,
  colsForWidth,
  computeCols,
  gridGrouping,
  isCompact,
  parseZoom,
  ZOOM_KEY,
  type Grouping,
} from "@/lib/grid";
import { createVisibleTracker, measure, play as playFlip } from "@/lib/flipGrid";
import { DUR, SPRING, useReducedMotion } from "@/lib/motion";
import { on } from "@/lib/events";
import { loadFormat, saveFormat, type MediaFormat } from "@/lib/format";
import {
  loadProfile,
  clearProfile,
  scoreRelease,
  tileSizes,
  learnedProfile,
  type TasteProfile,
} from "@/lib/taste";
import { getFavorites, getPlaylist } from "@/lib/collection";

interface ReleaseGridProps {
  releases: Release[];
}

const PAGE = 60;
const SKIP_KEY = "pulsar_quiz_skipped";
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
/** The search block rests at the top until the page has scrolled past this. */
const AT_TOP_Y = 80;

type ViewMode = "latest" | "streamed" | "foryou";
type ReleaseType = "all" | "album" | "ep" | "single";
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
  const compact = isCompact(cols);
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

export function ReleaseGrid({ releases }: ReleaseGridProps) {
  const actions = usePlayerActions();
  const reduced = useReducedMotion();
  const [activeGenre, setActiveGenre] = useState<GenreBucket | null>(null);
  const [activeType, setActiveType] = useState<ReleaseType>("all");
  const [activeLabel, setActiveLabel] = useState<string | null>(null);
  const [view, setView] = useState<ViewMode>("latest");
  const [selectedRelease, setSelectedRelease] = useState<Release | null>(null);
  const [visualizing, setVisualizing] = useState<Release | null>(null);
  const [visible, setVisible] = useState(PAGE);
  const [profile, setProfile] = useState<TasteProfile | null>(null);
  const [showQuiz, setShowQuiz] = useState(false);
  const [format, setFormat] = useState<MediaFormat>("vinyl");
  const [showRefine, setShowRefine] = useState(false);
  const [showGenres, setShowGenres] = useState(false);
  const [query, setQuery] = useState("");
  // Server-side search results reach beyond the homepage's ~600-release
  // payload into the full Supabase archive (which grows daily). Only fetched
  // when the local query is too thin to be useful.
  const [serverResults, setServerResults] = useState<Release[]>([]);
  const searching = query.trim().length > 0;

  /* Live values for the handlers below, which are registered once. */
  const gridRef = useRef<HTMLDivElement | null>(null);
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
      return;
    }
    // The request is aborted when the query changes. Before, only the debounce
    // timer was cleared: a slow response for "radio" could land after the one
    // for "radiohead" and merge its results into the newer search.
    const ctrl = new AbortController();
    setServerResults([]); // never show the previous query's archive hits under this one
    const handle = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : { releases: [] }))
        .then((d) => {
          if (!ctrl.signal.aborted) setServerResults((d.releases ?? []) as Release[]);
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setServerResults([]);
        });
    }, 350);
    return () => {
      clearTimeout(handle);
      ctrl.abort();
    };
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

  /* ── The search block's resting place (interim, until W3-A) ─────
     At the top it rests under the hero; once scrolled it docks at the bottom.
     That used to be React state set on every scroll event; it is now one 1 px
     sentinel at y = 80 and an IntersectionObserver, so it changes once per
     crossing. The sentinel sits on <body> at a document position that doesn't
     depend on what the hero or the page wrap around the grid. */
  const [atTop, setAtTop] = useState(true);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const s = document.createElement("div");
    s.setAttribute("aria-hidden", "true");
    s.style.cssText = `position:absolute;left:0;top:${AT_TOP_Y}px;width:1px;height:1px;pointer-events:none;visibility:hidden`;
    document.body.appendChild(s);
    const io = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      if (e) setAtTop(e.isIntersecting);
    });
    io.observe(s);
    return () => {
      io.disconnect();
      s.remove();
    };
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
    if (!target) return;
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

  const retakeQuiz = useCallback(() => {
    clearProfile();
    localStorage.removeItem(SKIP_KEY);
    setProfile(null);
    profileRef.current = null;
    setView("latest");
    freezeTaste(null);
    setShowQuiz(true);
  }, [freezeTaste]);

  useEffect(() => {
    const p = loadProfile();
    if (p) setProfile(p);
    else if (!localStorage.getItem(SKIP_KEY)) setShowQuiz(true);
    profileRef.current = p;
    freezeTaste(p);
    setFormat(loadFormat());
    const onChange = () => {
      rankCache.current = null;
    };
    const onFormat = (e: Event) => setFormat((e as CustomEvent<MediaFormat>).detail);
    const onType = (e: Event) => {
      setActiveType((e as CustomEvent<ReleaseType>).detail);
      freezeTaste(profileRef.current);
      setVisible(PAGE);
    };
    // (No onSearch/onCloseDetail — those event channels were dead: nothing
    // dispatches pulsar-search or pulsar-close-detail anymore.)
    // The now-playing bar can send the user into the album sheet, or straight
    // into the artist's discography, for whatever is currently playing.
    const onOpenRelease = (e: Event) => openRelease((e as CustomEvent<Release>).detail);
    let discography: ReturnType<typeof setTimeout> | null = null;
    const onOpenDiscography = (e: Event) => {
      openRelease((e as CustomEvent<Release>).detail);
      // Let the detail sheet mount before asking it to show the discography.
      discography = setTimeout(() => window.dispatchEvent(new CustomEvent("pulsar-show-discography")), 60);
    };
    window.addEventListener("pulsar-open-release", onOpenRelease);
    window.addEventListener("pulsar-open-discography", onOpenDiscography);
    window.addEventListener("pulsar-collection-change", onChange);
    window.addEventListener("pulsar-format-change", onFormat);
    window.addEventListener("pulsar-type-change", onType);
    window.addEventListener("pulsar-retake-quiz", retakeQuiz);
    return () => {
      window.removeEventListener("pulsar-collection-change", onChange);
      window.removeEventListener("pulsar-format-change", onFormat);
      window.removeEventListener("pulsar-type-change", onType);
      window.removeEventListener("pulsar-retake-quiz", retakeQuiz);
      window.removeEventListener("pulsar-open-release", onOpenRelease);
      window.removeEventListener("pulsar-open-discography", onOpenDiscography);
      if (discography) clearTimeout(discography);
    };
  }, [freezeTaste, openRelease, retakeQuiz]);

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

  const filtered = useMemo(() => {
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
    if (activeType !== "all") list = list.filter((r) => r.type === activeType);
    if (activeGenre) list = list.filter((r) => genreBucket(r.genre) === activeGenre);
    if (activeLabel) list = list.filter((r) => r.label === activeLabel);
    const q = query.trim().toLowerCase();
    if (q) {
      // Local results first…
      const local = list.filter(
        (r) =>
          r.artist.toLowerCase().includes(q) ||
          r.title.toLowerCase().includes(q) ||
          (r.genre ?? "").toLowerCase().includes(q) ||
          (r.label ?? "").toLowerCase().includes(q)
      );
      // …then merge in server-only matches (deduped by id) so the deep
      // catalogue — beyond the homepage payload — is reachable.
      if (serverResults.length) {
        const have = new Set(local.map((r) => r.id));
        const extra = serverResults.filter((r) => !have.has(r.id));
        list = [...local, ...extra];
      } else {
        list = local;
      }
    }
    return list;
  }, [releases, activeGenre, activeType, activeLabel, view, taste, query, serverResults]);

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
              ? "MOST STREAMED"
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
  const headers = useMemo(() => (showHeaders ? buildAllSectionHeaders(shown) : []), [shown, showHeaders]);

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

  const refineActive =
    view !== "latest" || Boolean(activeLabel) || format !== "vinyl";

  const changeView = (v: ViewMode) => {
    setView(v);
    freezeTaste(profileRef.current);
    resetPage();
  };

  // One flat list: the headers interleaved before their bucket's first tile.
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
        format={format}
        onOpen={openRelease}
        enter={enterFlags.get(release.id)}
      />,
    );
  });

  const hudGrouping = hudCols == null ? "none" : gridGrouping({ cols: hudCols, view, searching });

  return (
    <>
      {/* onboarding quiz — first visit only */}
      <AnimatePresence>
        {showQuiz && (
          <OnboardingQuiz
            onComplete={(p) => {
              setProfile(p);
              profileRef.current = p;
              freezeTaste(p);
              setShowQuiz(false);
              setView("foryou");
            }}
            onSkip={() => {
              localStorage.setItem(SKIP_KEY, "1");
              setShowQuiz(false);
            }}
          />
        )}
      </AnimatePresence>

      {/* Everything the album push reflows. On lg, html[data-detail] gives the
          right half to the panel at once (grid.css; no padding transition).
          Bottom padding keeps the last row clear of the player bar. */}
      <div className="grid-wrap pb-[calc(var(--player-h,0px)_+_110px)]">
        {/* ── search block (interim until W3-A extracts it) — rests under the
            hero at the top and docks above the player once scrolled. It jumps
            between the two anchors: no layout animation. Drawers open away
            from the anchored edge, so the row itself never moves. ── */}
        <div
          className={`fixed left-0 right-0 z-chrome flex items-center gap-2 px-4 ${
            detailOpen
              ? "flex-col-reverse opacity-0 pointer-events-none lg:right-[50vw] lg:opacity-100 lg:pointer-events-auto bottom-[calc(var(--player-h,0px)_+_12px)]"
              : atTop
                ? "flex-col top-[248px] md:top-[318px]"
                : "flex-col-reverse bottom-[calc(var(--player-h,0px)_+_12px)]"
          }`}
        >
          {/* ONE compact, immersive control row: menu · search · genre · refine.
              Only as wide as its contents → maximal screen real estate. */}
          <div
            className="flex max-w-[94vw] items-center gap-2 rounded-2xl border border-chrome-700/60 p-1.5"
            // The deck's control strip: brushed metal under a polished lip.
            // Opaque: nothing translucent (or blurred) over the moving grid.
            style={{
              background:
                "repeating-linear-gradient(90deg, rgba(255,255,255,0.03) 0 1px, transparent 1px 3px)," +
                "linear-gradient(180deg, rgb(40,48,57), rgb(20,25,30))",
              boxShadow: "inset 0 1px 0 rgba(231,235,238,0.2), 0 12px 32px rgba(0,0,0,0.55)",
            }}
          >
            <button
              onClick={() => window.dispatchEvent(new CustomEvent("pulsar-toggle-sidebar"))}
              aria-label="Open menu"
              className="press-key flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[10px] border border-chrome-700/70 bg-deck-600 text-ink-100 shadow-key"
            >
              <span className="flex flex-col gap-[3px]">
                <span className="h-[2px] w-4 rounded-full bg-current" />
                <span className="h-[2px] w-4 rounded-full bg-current" />
                <span className="h-[2px] w-4 rounded-full bg-current" />
              </span>
            </button>

            {/* search — flexes to fill, shrinking so genre/refine always fit */}
            <div
              className={`search-rainbow min-w-0 flex-1 rounded-[11px] p-[1.5px] transition-opacity duration-base ease-out sm:w-[300px] sm:flex-none md:w-[380px] ${
                atTop ? "opacity-100" : "opacity-[0.6]"
              }`}
            >
              {/* An opaque recessed window; the gradient is a thin lit bezel. */}
              <div
                className="flex w-full items-center gap-2 rounded-[10px] px-3 py-1.5"
                style={{
                  background: "linear-gradient(180deg, #0e1216 0%, #161b21 100%)",
                  boxShadow: "inset 0 1px 3px rgba(0,0,0,0.85), inset 0 -1px 0 rgba(231,235,238,0.05)",
                }}
              >
                <svg viewBox="0 0 20 20" className="h-4 w-4 flex-shrink-0 text-ink/70" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="9" cy="9" r="6" />
                  <path d="M14 14l4 4" strokeLinecap="round" />
                </svg>
                <input
                  value={query}
                  onFocus={() => {
                    // While scrolled, the bar rests at the bottom where the
                    // on-screen keyboard covers it. Return to the top so the
                    // field (and results) stay visible while typing.
                    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    resetPage();
                  }}
                  placeholder="Search artists, albums…"
                  className="w-full bg-transparent text-sm font-medium text-ink placeholder:text-ink-400 focus:outline-none"
                />
                {query && (
                  <button
                    onClick={() => setQuery("")}
                    aria-label="Clear search"
                    className="flex-shrink-0 text-ink/40 hover:text-ink"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
            {/* expandable Genre button — compact on mobile so it always fits */}
            <button
              onClick={() => setShowGenres((v) => !v)}
              aria-expanded={showGenres}
              className={`press-key flex min-h-9 flex-shrink-0 items-center gap-1 rounded-[10px] border px-3 py-1 text-[9px] font-bold uppercase tracking-[0.1em] shadow-key sm:min-h-0 sm:gap-1.5 sm:px-3.5 sm:py-1.5 sm:text-[10px] sm:tracking-[0.16em] ${
                activeGenre
                  ? "border-tps/60 bg-tps/20 text-[#bcd4f0]" // filter engaged → lit, like a held key
                  : "border-chrome-700/60 bg-deck-600 text-ink-400 hover:text-ink"
              }`}
            >
              {activeGenre ?? "Genre"}
              <span className={showGenres ? "rotate-180" : ""}>⌄</span>
            </button>
            <button
              onClick={() => setShowRefine((v) => !v)}
              aria-expanded={showRefine}
              className={`press-key flex min-h-9 flex-shrink-0 items-center gap-1 rounded-[10px] border px-3 py-1 text-[9px] font-bold uppercase tracking-[0.1em] shadow-key sm:min-h-0 sm:gap-1.5 sm:px-3.5 sm:py-1.5 sm:text-[10px] sm:tracking-[0.2em] ${
                refineActive
                  ? "border-tps/60 bg-tps/20 text-[#bcd4f0]" // filter engaged → lit, like a held key
                  : showRefine
                    ? "border-chrome-500/60 bg-deck-700 text-ink shadow-keyed"
                    : "border-chrome-700/60 bg-deck-600 text-ink-400 hover:text-ink"
              }`}
            >
              Refine
              {/* the engaged-filter lamp */}
              {refineActive && <span className="h-1.5 w-1.5 rounded-full bg-lcd shadow-[0_0_6px_rgba(126,217,174,0.8)]" />}
              <span className={showRefine ? "rotate-180" : ""}>⌄</span>
            </button>
          </div>

          {/* genre drawer — pills, hidden until the Genre button is tapped.
              Opacity only: the drawer's height is never animated. */}
          <AnimatePresence>
            {showGenres && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: DUR.fast }}
              >
                <div
                  className="mx-auto mb-1 max-w-[92vw] rounded-2xl border border-white/[0.12] p-2.5"
                  style={{
                    background: "rgb(12,12,20)",
                    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.12), 0 18px 44px rgba(0,0,0,0.6)",
                  }}
                >
                  <GenreFilter
                    active={activeGenre}
                    onChange={(g) => {
                      setActiveGenre(g);
                      freezeTaste(profileRef.current);
                      resetPage();
                      setShowGenres(false);
                    }}
                    available={available}
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* refine drawer — advanced controls, hidden by default */}
          <AnimatePresence>
            {showRefine && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: DUR.fast }}
              >
                <div
                  className="mx-auto mb-1 flex max-w-[92vw] flex-col gap-3 rounded-2xl border border-white/[0.12] p-3"
                  style={{
                    background: "rgb(12,12,20)",
                    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.12), 0 18px 44px rgba(0,0,0,0.6)",
                  }}
                >
                  {/* view + format — macOS-style segmented controls (sky blue) */}
                  <div className="flex flex-wrap items-center gap-3">
                    <div
                      className="flex items-center gap-0.5 rounded-lg p-1"
                      style={{
                        background: "linear-gradient(160deg, #26262e, #14141a)",
                        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.08), inset 0 -2px 4px rgba(0,0,0,0.5), 0 4px 12px rgba(0,0,0,0.4)",
                      }}
                    >
                      {(["latest", ...(hasCharts ? ["streamed"] : []), ...(profile ? ["foryou"] : [])] as ViewMode[]).map(
                        (v) => {
                          const isActive = view === v;
                          return (
                            <button
                              key={v}
                              aria-pressed={isActive}
                              onClick={() => changeView(v)}
                              className="relative rounded-md px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.12em] transition-colors"
                            >
                              {isActive && (
                                <motion.span
                                  layoutId="view-active"
                                  className="absolute inset-0 rounded-md"
                                  style={{
                                    background: "linear-gradient(160deg, #9dc0e8, #4e86c7)",
                                    boxShadow: "0 1px 3px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.5)",
                                  }}
                                  transition={SPRING}
                                />
                              )}
                              <span className={`relative ${isActive ? "text-deck" : "text-[#bcd4f0]"}`}>
                                {v === "latest" ? "Latest" : v === "streamed" ? "Most Streamed" : "For You"}
                              </span>
                            </button>
                          );
                        }
                      )}
                    </div>
                    <span className="hidden h-4 w-px bg-ink/15 sm:block" />
                    <FormatPicker
                      active={format}
                      onChange={(f) => {
                        setFormat(f);
                        saveFormat(f);
                      }}
                    />
                    <button
                      onClick={retakeQuiz}
                      className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#9dc0e8]/80 transition-colors hover:text-[#bcd4f0]"
                    >
                      {profile ? "Retake quiz →" : "Take quiz →"}
                    </button>
                  </div>

                  {/* labels */}
                  {labels.length > 0 && (
                    <div className="scrollbar-none flex items-center gap-1.5 overflow-x-auto">
                      <span className="flex-shrink-0 pr-1 text-[10px] font-bold uppercase tracking-[0.24em] text-[#9dc0e8]/70">
                        Label
                      </span>
                      <button
                        aria-pressed={activeLabel === null}
                        onClick={() => {
                          setActiveLabel(null);
                          freezeTaste(profileRef.current);
                          resetPage();
                        }}
                        className={`flex-shrink-0 rounded-md px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.16em] transition-colors ${
                          activeLabel === null
                            ? "bg-[#4e86c7] text-deck shadow-[0_1px_3px_rgba(0,0,0,0.5)]"
                            : "bg-white/[0.06] text-[#bcd4f0] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] hover:bg-white/[0.1] hover:text-white"
                        }`}
                      >
                        All
                      </button>
                      {labels.map((l) => (
                        <button
                          key={l}
                          aria-pressed={activeLabel === l}
                          onClick={() => {
                            setActiveLabel(activeLabel === l ? null : l);
                            freezeTaste(profileRef.current);
                            resetPage();
                          }}
                          className={`flex-shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] transition-colors ${
                            activeLabel === l
                              ? "bg-[#4e86c7] text-deck shadow-[0_1px_3px_rgba(0,0,0,0.5)]"
                              : "bg-white/[0.06] text-[#bcd4f0] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] hover:bg-white/[0.1] hover:text-white"
                          }`}
                        >
                          {l}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Screen readers heard nothing when a search or filter changed the
            grid — no live region existed anywhere in the app. This announces
            the outcome, not every keystroke: it only speaks when the count
            changes, and it's visually hidden. */}
        <p className="sr-only" role="status" aria-live="polite">
          {query.trim() || activeGenre || refineActive
            ? filtered.length === 0
              ? `No releases match${query.trim() ? ` “${query.trim()}”` : " these filters"}.`
              : `${filtered.length} release${filtered.length === 1 ? "" : "s"} found.`
            : ""}
        </p>

        {/* The grid: one tree for the whole visit. Columns, grouping, search,
            the album push and pinch never change a tile's parent or key; the
            columns come from --cols (grid.css). Empty, it stays mounted. */}
        <div ref={gridRef} className="release-grid grid">
          {items}
        </div>

        {shown.length === 0 && (
          /* Say whether a search, the filters or the catalogue is the cause,
             and offer the undo. */
          <div className="flex flex-col items-center justify-center gap-3 px-6 py-24 text-center">
            <p className="font-mono text-sm tracking-widest text-ink/45">
              {query.trim() ? "NO MATCHES" : "NOTHING HERE YET"}
            </p>
            {query.trim() ? (
              <p className="max-w-xs text-sm leading-relaxed text-ink/50">
                Nothing matched{" "}
                <span className="font-semibold text-ink/80">“{query.trim()}”</span>
                {activeGenre || refineActive ? " with your filters applied." : "."}
              </p>
            ) : activeGenre || refineActive ? (
              <p className="max-w-xs text-sm leading-relaxed text-ink/50">
                No releases match these filters.
              </p>
            ) : null}
            {(query.trim() || activeGenre || refineActive) && (
              <button
                onClick={() => {
                  setQuery("");
                  setActiveGenre(null);
                  setActiveLabel(null);
                  setView("latest");
                  setFormat("vinyl");
                  freezeTaste(profileRef.current);
                  resetPage();
                }}
                className="min-h-9 rounded-full border border-ink/25 px-4 py-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-ink/80 transition-colors hover:border-ink/60 hover:text-ink"
              >
                Clear search &amp; filters
              </button>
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
                className="flex flex-col items-center gap-2 rounded-2xl border border-chrome-700/60 bg-deck/95 px-6 py-4"
                style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,0.18), 0 16px 44px rgba(0,0,0,0.6)" }}
              >
                <div
                  className="grid gap-[3px]"
                  style={{ gridTemplateColumns: `repeat(${hudCols}, 1fr)` }}
                >
                  {Array.from({ length: hudCols * 2 }).map((_, k) => (
                    <span key={k} className="h-2.5 w-2.5 rounded-[3px] bg-ink/85" />
                  ))}
                </div>
                <span className="text-[11px] font-bold uppercase tracking-[0.24em] text-ink/70">
                  {hudCols} across
                </span>
                {/* mirror the Photos library: tell the user the grid is now
                    grouped, and by what */}
                {hudGrouping !== "none" && (
                  <span className="text-[9px] font-bold uppercase tracking-[0.2em] text-tps/80">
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
            <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.25em] text-ink/30">
              <span className="h-1.5 w-1.5 rounded-full bg-sony" />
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

      {/* floating 3D dock — favorites / crate / share */}
      <FloatingDock format={format} onOpen={openRelease} />

      {/* AI mood/taste assistant */}
      <AiChat releases={releases} />

      {/* "add to which crate?" picker (event-driven, global) */}
      <CratePicker />

      {/* Samples mode — opened from the navbar */}
      <SamplesExplorer releases={releases} />
    </>
  );
}
