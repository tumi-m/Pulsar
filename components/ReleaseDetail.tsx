"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence, useIsPresent } from "motion/react";
import dynamic from "next/dynamic";
import {
  X,
  Check,
  Link as LinkIcon,
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Share2,
  Mic2,
  AudioLines,
} from "lucide-react";
import type { Release } from "@/lib/types";
import { formatDate } from "@/lib/utils";
import { swap, useReducedMotion, type SwapDir } from "@/lib/motion";
import { useTrackState } from "@/lib/playerStore";
import { Artwork } from "./Artwork";
import { PLATFORMS } from "./platforms";
import { usePlayerActions, type QueueInit } from "./player/PlayerProvider";
import { VisualCanvas, VISUAL_MODES, type VisualMode } from "./VisualCanvas";
import type { SampleRef, SampleSubject } from "./SamplePage";
import type { LyricsSubject } from "./LyricsPanel";

/** Shown in the lyrics view for the moment its chunk is still on the way. */
function ViewPending({ label }: { label: string }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
      <span className="h-1.5 w-1.5 rounded-full bg-tps motion-safe:animate-ping" />
      <p className="text-[11px] uppercase tracking-widest text-ink/40">{label}</p>
    </div>
  );
}

// The lyrics view only mounts on demand — keep it out of the main bundle. The
// Lyrics keys start the download on pointerdown, ahead of their click.
const loadLyrics = () => import("./LyricsPanel");
const LyricsPanel = dynamic(() => loadLyrics().then((m) => m.LyricsPanel), {
  ssr: false,
  loading: () => <ViewPending label="Finding lyrics…" />,
});
const warmLyrics = () => void loadLyrics().catch(() => {});
// The panel primitives (components/ui/Sheet) arrive just after the page rather
// than with it: the sheet renders nothing until a release is opened, so they
// stay out of "/"'s First Load JS (§3's budget; "lazy panels"). ReleaseDetail
// is mounted with the grid and asks for them straight away, so they are here
// long before the first tap; one that beats them gets its sheet the moment
// they land, sliding in as usual.
type SheetModule = typeof import("./ui/Sheet");
let sheetModule: SheetModule | null = null;
let sheetLoading: Promise<SheetModule> | null = null;
function loadSheet(): Promise<SheetModule> {
  sheetLoading ??= import("./ui/Sheet").then((m) => (sheetModule = m));
  return sheetLoading;
}
function useSheetModule(): SheetModule | null {
  const [mod, setMod] = useState(sheetModule);
  useEffect(() => {
    if (mod) return;
    let live = true;
    loadSheet().then(
      (m) => live && setMod(m),
      () => {
        sheetLoading = null; // a failed chunk load can be retried by the next mount
      }
    );
    return () => {
      live = false;
    };
  }, [mod]);
  return mod;
}

// The sample-breakdown sheet (YouTube player + graph) also mounts on demand.
const SamplePage = dynamic(
  () => import("./SamplePage").then((m) => m.SamplePage),
  { ssr: false }
);

interface Track {
  number: number;
  title: string;
  durationMs: number;
  previewUrl: string | null;
}

interface ReleaseDetailProps {
  release: Release | null;
  onClose: () => void;
  onOpen?: (release: Release) => void;
  onVisualize?: (release: Release) => void;
}

const fmtDur = (ms: number) => {
  if (!ms) return "";
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * A track as the player knows it: the album with the track's title and its
 * own id. The album's id alone is shared by every row of the tracklist, which
 * used to make shuffle mark the whole album played and made "open release"
 * open the track as if it were the album. To the quest engine a track counts
 * as its album (the provider's recordFor: the grid's row, or the album queue's
 * label), never as a record of its own.
 */
const trackDisplay = (release: Release, track: Track): Release => ({
  ...release,
  id: `${release.id}#${track.number}`,
  title: track.title,
});

// ── Sample lookups (WhoSampled-style) ──────────────────────────
// Cached + throttled so a whole tracklist scrolling into view doesn't stampede
// MusicBrainz. Results are keyed by artist|title and reused across renders.
const sampleCache = new Map<string, SampleRef[]>();
let sampleActive = 0;
const sampleQueue: (() => void)[] = [];
function pumpSamples() {
  while (sampleActive < 3 && sampleQueue.length) sampleQueue.shift()!();
}
function fetchSamples(artist: string, title: string): Promise<SampleRef[]> {
  const key = `${artist}|${title}`.toLowerCase();
  const cached = sampleCache.get(key);
  if (cached) return Promise.resolve(cached);
  return new Promise((resolve) => {
    sampleQueue.push(async () => {
      sampleActive++;
      try {
        const res = await fetch(
          `/api/samples?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`
        );
        const data = await res.json();
        const s: SampleRef[] = Array.isArray(data.samples) ? data.samples : [];
        sampleCache.set(key, s);
        resolve(s);
      } catch {
        sampleCache.set(key, []);
        resolve([]);
      } finally {
        sampleActive--;
        pumpSamples();
      }
    });
    pumpSamples();
  });
}

/* ── In-sheet navigation ───────────────────────────────────────────
   The album is the root view; lyrics and the artist's discography are pushed
   on top of it (PanelViews), so Back and Escape pop them before they close
   the sheet. */

type View = { kind: "album" } | { kind: "discography" } | { kind: "lyrics"; subject: LyricsSubject };
const ROOT: View = { kind: "album" };
const viewKey = (v: View) => (v.kind === "lyrics" ? `lyrics:${v.subject.artist}|${v.subject.title}` : v.kind);

/** A view stack and the direction of its last move, for PanelViews. */
function usePanelNav() {
  const [nav, setNav] = useState<{ stack: View[]; dir: SwapDir }>({ stack: [ROOT], dir: 0 });
  const push = useCallback(
    (v: View) =>
      setNav((n) =>
        viewKey(n.stack[n.stack.length - 1]) === viewKey(v) ? n : { stack: [...n.stack, v], dir: 1 }
      ),
    []
  );
  const pop = useCallback(
    () => setNav((n) => (n.stack.length > 1 ? { stack: n.stack.slice(0, -1), dir: -1 } : n)),
    []
  );
  const reset = useCallback(() => setNav((n) => (n.stack.length > 1 ? { stack: [ROOT], dir: 0 } : n)), []);
  return { view: nav.stack[nav.stack.length - 1], depth: nav.stack.length - 1, dir: nav.dir, push, pop, reset };
}

/** One album track row: play/pause, a Lyrics action, and a Sample indicator
 *  that appears only once documented samples are found (lazily, on scroll). */
function TrackRow({
  release,
  track,
  display,
  queue,
  index,
  onOpenSample,
  onOpenLyrics,
}: {
  release: Release;
  track: Track;
  /** This track as the player knows it (`${albumId}#${n}`). */
  display: Release;
  /** The album's queue: every track, in order, with its preview URL (null = none). */
  queue: QueueInit;
  index: number;
  onOpenSample: (subject: SampleSubject, samples: SampleRef[]) => void;
  onOpenLyrics: (subject: LyricsSubject) => void;
}) {
  const actions = usePlayerActions();
  // This row's own state, by its exact id: a skip re-renders the row it left
  // and the row it lands on, and nothing else in the sheet.
  const state = useTrackState(display.id, { exact: true });
  const isThis = state !== null;
  const playingThis = state === "playing";
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [samples, setSamples] = useState<SampleRef[] | null>(null);
  const hasSample = Boolean(samples && samples.length > 0);

  // Detect samples once the row nears the viewport.
  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    let done = false;
    let cancelled = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !done) {
          done = true;
          io.disconnect();
          // Guard the async resolve: the row can scroll away / unmount before
          // the sample lookup returns, which would setState on a gone node.
          fetchSamples(release.artist, track.title).then((s) => {
            if (!cancelled) setSamples(s);
          });
        }
      },
      { rootMargin: "150px" }
    );
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, [release.artist, track.title]);

  return (
    <div
      ref={rowRef}
      className={`group flex items-center gap-2.5 rounded-xl border px-2.5 py-1.5 transition-colors duration-fast ${
        isThis ? "border-tps/30 bg-tps/[0.10]" : "border-white/10 bg-white/[0.05] hover:bg-white/[0.09]"
      }`}
    >
      <button
        onClick={() => {
          if (isThis) actions.toggle();
          // The album plays as a queue: ⏭ goes to the next track with a
          // preview, and after the last one on into the grid after the album.
          else if (track.previewUrl) actions.playFrom(queue, index);
        }}
        disabled={!track.previewUrl}
        aria-label={playingThis ? "Pause" : "Play track"}
        className="relative -my-3 flex h-6 w-6 flex-shrink-0 items-center justify-center text-ink/45 transition-colors duration-fast group-hover:text-ink disabled:opacity-30 before:absolute before:inset-[-9px] before:content-['']"
      >
        <span className="group-hover:hidden">
          {playingThis ? (
            <Pause size={12} className="text-tps" fill="currentColor" />
          ) : (
            <span className="text-[11px] font-mono">{track.number || "•"}</span>
          )}
        </span>
        <span className="hidden group-hover:inline">
          {playingThis ? <Pause size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
        </span>
      </button>

      <span className={`flex-1 truncate text-[13px] ${isThis ? "text-tps" : "text-ink/85"}`}>{track.title}</span>

      {/* Sample indicator — only when a song actually has a documented sample */}
      {hasSample && (
        <button
          onClick={() =>
            onOpenSample({ artist: release.artist, title: track.title, artwork_url: release.artwork_url }, samples!)
          }
          aria-label="View sample breakdown"
          title="Contains a sample — see the breakdown"
          className="press-key relative -my-3 flex flex-shrink-0 items-center gap-1 rounded-full border border-sony/40 bg-sony/15 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-[0.14em] text-sony shadow-[0_0_12px_rgba(242,102,44,0.35)] before:absolute before:inset-[-10px] before:content-['']"
        >
          <AudioLines size={10} />
          Smp
        </button>
      )}

      {/* Lyrics — always available per track */}
      <button
        onPointerDown={warmLyrics}
        onClick={() => onOpenLyrics({ artist: release.artist, title: track.title })}
        aria-label="View lyrics"
        title="Lyrics"
        className="relative -my-3 flex h-6 w-6 flex-shrink-0 items-center justify-center text-ink/45 transition-colors duration-fast hover:text-tps before:absolute before:inset-[-9px] before:content-['']"
      >
        <Mic2 size={13} />
      </button>

      <span className="w-9 flex-shrink-0 text-right font-mono text-[10px] text-ink/30">{fmtDur(track.durationMs)}</span>
    </div>
  );
}

/**
 * The Visualise key. Its EQ, light sweep and record LED are CSS loops
 * (app/styles/album.css) that run only while this record — the album or one
 * of its tracks — is playing: `data-playing` comes from the per-id store, so
 * a play or pause re-renders this key and nothing else in the sheet.
 */
function VisualiseKey({ release, onPress }: { release: Release; onPress: () => void }) {
  const playing = useTrackState(release.id) === "playing";
  return (
    <button
      onClick={onPress}
      data-playing={playing ? "true" : "false"}
      className="album-cta press-key relative flex w-full items-center justify-center gap-4 overflow-hidden rounded-2xl px-5 py-[22px]"
    >
      <span aria-hidden className="album-cta-dots pointer-events-none absolute inset-0" />
      <span aria-hidden className="album-cta-glow pointer-events-none absolute inset-0" />
      <span aria-hidden className="cta-sweep" />
      {/* the equaliser */}
      <span className="album-cta-icon relative flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full ring-1 ring-white/25">
        <span className="flex h-[19px] items-end gap-[3px]" aria-hidden>
          <span className="eq-bar" />
          <span className="eq-bar" />
          <span className="eq-bar" />
          <span className="eq-bar" />
        </span>
      </span>
      <span className="relative flex flex-col items-start leading-none">
        <span className="text-xl font-black uppercase tracking-[0.22em] text-white">Visualise</span>
        <span className="mt-1.5 text-[9px] font-bold uppercase tracking-[0.28em] text-white/40">Live audio-reactive</span>
      </span>
      {/* Nothing signature red record LED */}
      <span aria-hidden className="rec-dot absolute right-5 h-2.5 w-2.5 rounded-full" />
    </button>
  );
}

/** A release in the artist's discography: a tap opens it, its key plays it in the discography queue. */
function DiscographyTile({
  release,
  onOpen,
  onPlay,
}: {
  release: Release;
  onOpen?: (r: Release) => void;
  onPlay: () => void;
}) {
  const actions = usePlayerActions();
  const state = useTrackState(release.id);
  const playing = state === "playing";
  const year = release.release_date && release.release_date !== "1900-01-01" ? release.release_date.slice(0, 4) : "";
  return (
    <div className="relative">
      <button
        onClick={() => onOpen?.(release)}
        aria-label={`${release.artist} — ${release.title}. Open`}
        className="press-surface block w-full rounded-lg p-1 text-left"
      >
        <div
          className={`relative aspect-square w-full overflow-hidden rounded-md ring-1 transition-colors duration-fast ${
            state ? "ring-sony/70" : "ring-white/10"
          }`}
        >
          <Artwork src={release.artwork_url} artist={release.artist} title={release.title} sizes="160px" />
        </div>
        <p className="mt-1 truncate text-[11px] font-bold uppercase text-ink">{release.title}</p>
        <p className="truncate text-[9px] uppercase tracking-wide text-ink/45">
          {release.type}
          {year ? ` · ${year}` : ""}
        </p>
      </button>
      {/* The play key sits on the art's corner, outside the open button. */}
      <div className="pointer-events-none absolute inset-x-1 top-1 aspect-square">
        <button
          onClick={() => (state ? actions.toggle() : onPlay())}
          aria-label={playing ? `Pause ${release.title}` : `Play ${release.title}`}
          className="press-key pointer-events-auto absolute bottom-1.5 right-1.5 flex h-8 w-8 items-center justify-center rounded-full border border-chrome-700/70 bg-deck-600 text-ink shadow-key before:absolute before:inset-[-6px] before:content-['']"
        >
          {playing ? (
            <Pause size={12} className="text-sony" fill="currentColor" />
          ) : (
            <Play size={12} className="translate-x-px" fill="currentColor" />
          )}
        </button>
      </div>
    </div>
  );
}

const ALBUM_SAMPLE = "data-album-sample";

interface AlbumSheetProps {
  release: Release;
  /** The sheet is open (false while it leaves). */
  open: boolean;
  onClose: () => void;
  onOpen?: (release: Release) => void;
  onVisualize?: (release: Release) => void;
  /** True (once) when a control in the sheet opened this release: the new content takes focus. */
  takeFocus: () => boolean;
  /** The panel primitives' in-panel navigation (loaded with the sheet). */
  PanelViews: SheetModule["PanelViews"];
}

/**
 * One release's content: the album view and the views pushed over it.
 * Keyed by release id inside the sheet, so everything that belongs to a
 * release (its tracks, discography, visualiser, overlays and view stack) is
 * its own, and a release swapped in starts clean while the one leaving keeps
 * what it showed until it has faded.
 */
function AlbumSheet({ release, open, onClose, onOpen, onVisualize, takeFocus, PanelViews }: AlbumSheetProps) {
  const actions = usePlayerActions();
  const present = useIsPresent();
  const nav = usePanelNav();
  const { push: navPush, pop: navPop, reset: navReset } = nav;
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Which release is currently open — read by in-flight fetches so a late
  // response can tell whether it's still relevant.
  const releaseIdRef = useRef<string | null>(release.id);
  useEffect(() => {
    releaseIdRef.current = release.id;
    return () => {
      releaseIdRef.current = null;
    };
  }, [release.id]);

  const [copied, setCopied] = useState<string | null>(null);
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [tracksOpen, setTracksOpen] = useState(true);
  const [origDate, setOrigDate] = useState<string | null>(null);
  const [visualMode, setVisualMode] = useState<VisualMode>("video");
  // The visualiser stays OFF until the user taps the Visualise button.
  const [showVisual, setShowVisual] = useState(false);
  // Artist discography (crate-style grid), fetched on demand.
  const [discog, setDiscog] = useState<Release[] | null>(null);
  const [discogLoading, setDiscogLoading] = useState(false);
  // WhoSampled-style sample breakdown overlay.
  const [sampleSubject, setSampleSubject] = useState<SampleSubject | null>(null);
  const [sampleList, setSampleList] = useState<SampleRef[]>([]);
  // For a single (no tracklist), detect its own samples so the header can show
  // the indicator only when there's something to show.
  const [singleSamples, setSingleSamples] = useState<SampleRef[] | null>(null);

  // A new release object under the same id (opened again from the bar or a
  // deep link) starts over like a new one: the album view, no visualiser, no
  // discography, no overlay. A different id is a different AlbumSheet.
  const [seen, setSeen] = useState(release);
  if (seen !== release) {
    setSeen(release);
    setShowVisual(false);
    setDiscog(null);
    setSampleSubject(null);
    setTracks(null);
    setOrigDate(null);
    setSingleSamples(null);
    navReset();
  }

  // A swap started from inside the sheet (a discography record, the parent
  // project) leaves focus on a control that is about to go: take it here.
  useEffect(() => {
    if (takeFocus()) rootRef.current?.focus({ preventScroll: true });
  }, [takeFocus]);

  // A single detects its own samples (albums detect per-track in TrackRow).
  // Its state starts empty for each release: a new id is a fresh AlbumSheet,
  // and a new object under the same id is reset during render, above.
  useEffect(() => {
    if (release.type !== "single") return;
    let cancelled = false;
    fetchSamples(release.artist, release.title).then((s) => {
      if (!cancelled) setSingleSamples(s);
    });
    return () => {
      cancelled = true;
    };
  }, [release]);

  // Fetch the whole album's tracklist + original release date when selected.
  // Loading is "an album with no tracklist yet" (reset with the release, above).
  const isAlbum = release.type === "album" || release.type === "ep";
  const tracksLoading = isAlbum && tracks === null;
  useEffect(() => {
    if (release.type !== "album" && release.type !== "ep") return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/album?artist=${encodeURIComponent(release.artist)}&title=${encodeURIComponent(release.title)}`
        );
        const data = await res.json();
        if (cancelled) return;
        setTracks(Array.isArray(data.tracks) ? data.tracks : []);
        if (typeof data.releaseDate === "string") setOrigDate(data.releaseDate);
      } catch {
        if (!cancelled) setTracks([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [release]);

  // The album as a queue: every track in order, each with its preview URL
  // (null where there is none, which next/previous step over). Snapshotted
  // per tracklist, so the queue a row starts is the one the sheet shows.
  const albumQueue = useMemo<QueueInit | null>(() => {
    if (!tracks || tracks.length === 0) return null;
    return {
      source: "album",
      label: release.title,
      items: tracks.map((t) => trackDisplay(release, t)),
      urls: tracks.map((t) => t.previewUrl ?? null),
    };
  }, [release, tracks]);
  const firstPlayable = albumQueue ? albumQueue.urls!.findIndex((u) => u !== null) : -1;

  const openSample = useCallback((subject: SampleSubject, samples: SampleRef[]) => {
    setSampleSubject(subject);
    setSampleList(samples);
  }, []);
  const openLyrics = useCallback((subject: LyricsSubject) => navPush({ kind: "lyrics", subject }), [navPush]);

  // While the album holds a sample breakdown open, lift it over the sheet
  // (album.css). Cleared once the breakdown has gone, or with this content.
  useEffect(() => {
    if (sampleSubject) document.documentElement.setAttribute(ALBUM_SAMPLE, "");
  }, [sampleSubject]);
  useEffect(() => () => document.documentElement.removeAttribute(ALBUM_SAMPLE), []);

  const openDiscography = useCallback(async () => {
    // Remember which release this request belongs to: if the user switches
    // releases while it's in flight, a late response must not repopulate the
    // view with the previous artist's discography under the new header.
    const forId = release.id;
    navPush({ kind: "discography" });
    setDiscogLoading(true);
    setDiscog([]);
    try {
      const res = await fetch(`/api/artist?name=${encodeURIComponent(release.artist)}`);
      const data = await res.json();
      if (releaseIdRef.current !== forId) return; // stale — a different release is open
      setDiscog(Array.isArray(data.releases) ? data.releases : []);
    } catch {
      if (releaseIdRef.current === forId) setDiscog([]);
    } finally {
      if (releaseIdRef.current === forId) setDiscogLoading(false);
    }
  }, [release.id, release.artist, navPush]);

  // The now-playing bar can ask us to jump straight to the discography. Only
  // the content on show answers: one leaving in a crossfade does not.
  useEffect(() => {
    if (!present) return;
    const show = () => void openDiscography();
    window.addEventListener("pulsar-show-discography", show);
    return () => window.removeEventListener("pulsar-show-discography", show);
  }, [present, openDiscography]);

  // For a single: jump to the parent project's full tracklist (if there is one).
  const [parentLoading, setParentLoading] = useState(false);
  async function openParentProject() {
    if (!onOpen) return;
    // Same guard: a late response must not navigate to the parent project of a
    // single the user has already moved on from.
    const forId = release.id;
    setParentLoading(true);
    try {
      const res = await fetch(
        `/api/parent?artist=${encodeURIComponent(release.artist)}&title=${encodeURIComponent(release.title)}`
      );
      const data = await res.json();
      if (releaseIdRef.current !== forId) return; // stale
      if (data.album?.title) {
        onOpen({
          ...release,
          id: `album-${release.id}`,
          title: data.album.title,
          type: "album",
          artwork_url: data.album.artwork ?? release.artwork_url,
        });
      }
    } catch {
      /* no parent found */
    } finally {
      if (releaseIdRef.current === forId) setParentLoading(false);
    }
  }

  const cycleVisual = (dir: 1 | -1) =>
    setVisualMode((m) => {
      const i = VISUAL_MODES.findIndex((x) => x.id === m);
      return VISUAL_MODES[(i + dir + VISUAL_MODES.length) % VISUAL_MODES.length].id;
    });

  const available = PLATFORMS.filter((p) => Boolean(release[p.key]));

  async function copyLink(key: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(key);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      /* clipboard unavailable */
    }
  }

  async function shareRelease() {
    const url = typeof window !== "undefined" ? window.location.href : "";
    const data = { title: `${release.title} — ${release.artist}`, text: "Found on PULSAR", url };
    try {
      if (navigator.share) await navigator.share(data);
      else {
        await navigator.clipboard.writeText(url);
        setCopied("share");
        setTimeout(() => setCopied(null), 1600);
      }
    } catch {
      /* cancelled */
    }
  }

  const kindLabel = release.type === "single" ? "Single" : release.type === "ep" ? "EP" : "Album";
  const view = nav.view;

  /* ── the album view ── */
  const albumView = (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* The title bar: opaque, part of the sheet. On a phone it is also a
          drag handle for pull-to-dismiss (the close key is not). */}
      <div
        data-sheet-drag=""
        className="flex flex-shrink-0 touch-none items-center justify-between gap-3 border-b border-white/10 px-3 py-2 lg:touch-auto"
      >
        <span className="flex min-w-0 items-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-ink/80">
          {kindLabel}
          <span className="text-ink/25">·</span>
          <span className="truncate normal-case tracking-tight text-ink">{release.title}</span>
        </span>
        <button
          onClick={onClose}
          aria-label="Close"
          className="press-key flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border border-white/25 bg-white/[0.08] text-ink/80 transition-colors duration-fast hover:border-white/60 hover:text-ink"
        >
          <X size={13} strokeWidth={2.5} />
        </button>
      </div>

      {/* header row — artwork, meta */}
      <div className="flex flex-shrink-0 items-start gap-4 border-b border-ink/5 p-5">
        <div className="relative h-24 w-24 flex-shrink-0 overflow-hidden rounded-lg">
          <Artwork src={release.artwork_url} artist={release.artist} title={release.title} sizes="96px" />
        </div>
        <div className="min-w-0 flex-1 pt-1">
          {release.type === "single" && onOpen ? (
            <button
              onClick={openParentProject}
              disabled={parentLoading}
              title="Open the full project"
              className="text-left text-lg font-bold uppercase leading-tight tracking-tight text-ink underline decoration-ink/25 underline-offset-[3px] transition-colors duration-fast hover:decoration-ink/60 disabled:opacity-60"
            >
              {release.title}
              {parentLoading && <span className="ml-2 text-[10px] text-ink/40">…</span>}
            </button>
          ) : (
            <h2 className="text-lg font-bold uppercase leading-tight tracking-tight text-ink">{release.title}</h2>
          )}
          <button
            onClick={() => void openDiscography()}
            className="mt-0.5 text-left text-sm text-ink/65 underline decoration-ink/25 underline-offset-[3px] transition-colors duration-fast hover:text-ink hover:decoration-ink/50"
            title={`See ${release.artist}'s discography`}
          >
            {release.artist}
          </button>
          <p className="mt-2 text-[10px] font-mono uppercase tracking-[0.18em] text-ink/35">
            {release.type} · {formatDate(origDate ?? release.release_date)}
            {release.genre ? ` · ${release.genre}` : ""}
          </p>
          {/* DSP platform logos next to the artist / release date */}
          {available.length > 0 && (
            <div className="mt-2 flex items-center gap-1.5">
              {available.map((p) => (
                <a
                  key={p.key}
                  href={release[p.key]!}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={p.hint}
                  title={p.label}
                  className="flex h-6 w-6 items-center justify-center rounded-full transition-opacity duration-fast hover:opacity-80"
                  style={{ backgroundColor: `${p.color}26`, color: p.color }}
                >
                  <span className="[&>svg]:h-3.5 [&>svg]:w-3.5">
                    <p.Icon />
                  </span>
                </a>
              ))}
            </div>
          )}
          {release.label && (
            <p className="mt-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-lcd/70">▪ {release.label}</p>
          )}

          {/* single: Sample breakdown (only if found) + Lyrics */}
          {release.type === "single" && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {singleSamples && singleSamples.length > 0 && (
                <button
                  onClick={() =>
                    openSample(
                      { artist: release.artist, title: release.title, artwork_url: release.artwork_url },
                      singleSamples
                    )
                  }
                  className="press-key flex items-center gap-1.5 rounded-full border border-sony/40 bg-sony/15 px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.16em] text-sony shadow-[0_0_14px_rgba(242,102,44,0.35)]"
                >
                  <AudioLines size={12} />
                  {singleSamples.length} Sample{singleSamples.length > 1 ? "s" : ""}
                </button>
              )}
              <button
                onPointerDown={warmLyrics}
                onClick={() => openLyrics({ artist: release.artist, title: release.title })}
                className="press-key flex items-center gap-1.5 rounded-full border border-tps/40 bg-tps/10 px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.16em] text-tps"
              >
                <Mic2 size={12} />
                Lyrics
              </button>
            </div>
          )}
        </div>
      </div>

      {/* scrollable body — the sheet ends at the transport's top, so nothing
          here runs under the bar */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {release.curator_note && (
          <p className="border-b border-ink/5 px-5 py-4 text-sm italic leading-relaxed text-ink/60">
            {release.curator_note}
          </p>
        )}

        {/* visualiser — sits ABOVE the tracklist (above the first track).
            OFF by default; only shown once the user taps Visualise. */}
        {onVisualize && (
          <div className="border-b border-ink/5 p-3">
            {!showVisual ? (
              <VisualiseKey
                release={release}
                onPress={() => {
                  actions.play(release);
                  actions.ensureGraph(); // desktop: build analyser in-gesture
                  setShowVisual(true);
                }}
              />
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between px-1">
                  <span className="text-[10px] font-mono uppercase tracking-[0.22em] text-ink/35">Visualise</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => {
                        onVisualize(release);
                        onClose(); // leave tracklist → full-screen visual
                      }}
                      aria-label="Expand visualiser"
                      title="Expand"
                      className="press-key flex h-8 w-8 items-center justify-center rounded-full border border-white/20 text-ink/70 transition-colors duration-fast hover:border-white/50 hover:text-ink"
                    >
                      <Maximize2 size={12} strokeWidth={2.5} />
                    </button>
                    <button
                      onClick={() => setShowVisual(false)}
                      aria-label="Hide visualiser"
                      title="Hide"
                      className="press-key flex h-8 w-8 items-center justify-center rounded-full border border-white/20 text-ink/70 transition-colors duration-fast hover:border-white/50 hover:text-ink"
                    >
                      <X size={12} strokeWidth={2.5} />
                    </button>
                  </div>
                </div>
                <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-white/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_10px_30px_rgba(0,0,0,0.5)]">
                  <VisualCanvas release={release} mode={visualMode} className="absolute inset-0 h-full w-full" />
                  <div className="absolute inset-x-0 bottom-0 z-10 flex items-center justify-center gap-1 p-2">
                    <div className="flex items-center gap-1 rounded-full border border-white/15 bg-deck/90 p-1">
                      <button
                        onClick={() => cycleVisual(-1)}
                        aria-label="Previous visualisation"
                        className="flex h-8 w-8 items-center justify-center rounded-full text-ink/70 transition-colors duration-fast hover:bg-white/10 hover:text-ink"
                      >
                        <ChevronLeft size={15} />
                      </button>
                      <span className="min-w-[64px] text-center text-[10px] font-bold uppercase tracking-[0.14em] text-ink">
                        {VISUAL_MODES.find((m) => m.id === visualMode)?.label}
                      </span>
                      <button
                        onClick={() => cycleVisual(1)}
                        aria-label="Next visualisation"
                        className="flex h-8 w-8 items-center justify-center rounded-full text-ink/70 transition-colors duration-fast hover:bg-white/10 hover:text-ink"
                      >
                        <ChevronRight size={15} />
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* whole-album tracklist (albums / EPs) — collapsible, instantly */}
        {isAlbum && (
          <div className="border-b border-ink/5 p-3">
            <div className="flex min-h-9 items-center gap-2 px-2 pb-2 pt-1">
              <button
                onClick={() => setTracksOpen((v) => !v)}
                aria-expanded={tracksOpen}
                className="flex min-w-0 flex-1 items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.22em] text-ink/35 transition-colors duration-fast hover:text-ink/60"
              >
                <span className="flex items-center gap-1.5">
                  <span className={`transition-transform duration-fast ${tracksOpen ? "rotate-90" : ""}`}>›</span>
                  Tracklist
                </span>
                {tracks && tracks.length > 0 && <span>{tracks.length} tracks</span>}
              </button>
              {/* The album in order, as one continuous queue (CONT). */}
              {albumQueue && firstPlayable >= 0 && (
                <button
                  onClick={() => actions.playFrom({ ...albumQueue, mode: "cont" }, firstPlayable)}
                  className="press-key flex h-7 flex-shrink-0 items-center gap-1.5 rounded-[10px] border border-chrome-700/70 bg-deck-600 px-2.5 text-[10px] font-bold uppercase tracking-[0.16em] text-ink shadow-key"
                >
                  <Play size={11} fill="currentColor" />
                  Play album
                </button>
              )}
            </div>
            {tracksLoading && <p className="px-2 py-3 text-[11px] text-ink/30">Loading tracks…</p>}
            {!tracksLoading && tracks && tracks.length === 0 && (
              <p className="px-2 py-3 text-[11px] text-ink/30">Tracklist unavailable for this release.</p>
            )}
            {tracksOpen && tracks && albumQueue && (
              <div className="album-fade-in space-y-1">
                {tracks.map((t, i) => (
                  <TrackRow
                    key={`${t.number}-${t.title}`}
                    release={release}
                    track={t}
                    display={albumQueue.items[i]}
                    queue={albumQueue}
                    index={i}
                    onOpenSample={openSample}
                    onOpenLyrics={openLyrics}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        <div className="p-3">
          <div className="flex items-center justify-between px-2 pb-2 pt-1">
            <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-ink/35">Listen on your service</p>
            <button
              onClick={shareRelease}
              aria-label="Share"
              className="press-key flex items-center gap-1.5 rounded-full border border-white/20 px-2.5 py-1 text-[10px] font-bold uppercase tracking-widest text-ink/75 transition-colors duration-fast hover:border-white/50 hover:text-ink"
            >
              {copied === "share" ? <Check size={12} className="text-lcd" /> : <Share2 size={12} />}
              Share
            </button>
          </div>
          <div className="space-y-1">
            {available.map((p) => (
              <div key={p.key} className="group flex items-stretch gap-1">
                <a
                  href={release[p.key]!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="album-row press-surface flex flex-1 items-center gap-3 rounded-xl px-3 py-2.5"
                >
                  <span
                    className="flex h-9 w-9 items-center justify-center rounded-lg"
                    style={{ backgroundColor: `${p.color}1f`, color: p.color }}
                  >
                    <p.Icon />
                  </span>
                  <span className="flex-1 text-sm font-medium text-ink">{p.label}</span>
                  <svg
                    viewBox="0 0 16 16"
                    className="h-3.5 w-3.5 text-ink/25 transition-colors duration-fast group-hover:text-ink/70"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <path d="M5 3l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </a>
                <button
                  onClick={() => copyLink(p.key, release[p.key]!)}
                  aria-label={`Copy ${p.label} link`}
                  className="album-row press-surface flex w-9 items-center justify-center rounded-xl text-ink/25 transition-colors duration-fast hover:text-ink/70"
                >
                  {copied === p.key ? <Check size={14} className="text-lcd" /> : <LinkIcon size={13} />}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  /* ── the discography view ── */
  const discographyView = (
    <section aria-label={`Discography — ${release.artist}`} className="flex min-h-0 flex-1 flex-col">
      <div
        data-sheet-drag=""
        className="flex flex-shrink-0 touch-none items-center gap-3 border-b border-white/10 px-4 py-3 lg:touch-auto"
      >
        <button
          onClick={navPop}
          aria-label="Back"
          className="press-key flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full border border-white/20 text-ink/75 transition-colors duration-fast hover:border-white/50 hover:text-ink"
        >
          <span className="text-lg leading-none">‹</span>
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-[9px] font-bold uppercase tracking-[0.3em] text-ink/40">Discography</p>
          <h3 className="truncate text-base font-bold uppercase tracking-tight text-ink">{release.artist}</h3>
        </div>
        <button
          onClick={onClose}
          aria-label="Close"
          className="press-key flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-ink/50 transition-colors duration-fast hover:bg-white/10 hover:text-ink"
        >
          <X size={16} />
        </button>
      </div>
      {discogLoading || discog === null ? (
        <ViewPending label="Loading discography…" />
      ) : discog.length === 0 ? (
        <p className="flex flex-1 items-center justify-center px-6 text-center text-[11px] uppercase tracking-widest text-ink/40">
          No discography found
        </p>
      ) : (
        <div className="album-fade-in grid min-h-0 flex-1 grid-cols-2 content-start gap-2 overflow-y-auto overscroll-contain p-3 sm:grid-cols-3">
          {discog.map((r, i) => (
            <DiscographyTile
              key={r.id}
              release={r}
              onOpen={onOpen}
              onPlay={() => actions.playFrom({ source: "discography", label: release.artist, items: discog }, i)}
            />
          ))}
        </div>
      )}
    </section>
  );

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      // The content leaving in a crossfade is still on screen for a moment:
      // nothing in it can be reached or pressed.
      inert={!present}
      className="flex min-h-0 flex-1 flex-col outline-none focus-visible:outline-none"
    >
      <PanelViews viewKey={viewKey(view)} dir={nav.dir} onBack={nav.depth > 0 && present ? navPop : undefined}>
        {view.kind === "lyrics" ? (
          <LyricsPanel subject={view.subject} onBack={navPop} onClose={onClose} />
        ) : view.kind === "discography" ? (
          discographyView
        ) : (
          albumView
        )}
      </PanelViews>

      {/* WhoSampled-style sample breakdown overlay */}
      <AnimatePresence onExitComplete={() => document.documentElement.removeAttribute(ALBUM_SAMPLE)}>
        {open && present && sampleSubject && (
          <SamplePage subject={sampleSubject} samples={sampleList} onClose={() => setSampleSubject(null)} />
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * The album sheet (docs/redesign.md §4.6): the right half on lg, beside the
 * grid it pushes, and a bottom sheet on a phone — both ending at the top of
 * the transport. For an album (or EP) it fetches and shows the whole
 * tracklist, which plays as a queue; each track plays its own 30 s preview.
 *
 * The shell is the shared ResponsivePanel: its slide is the one motion an
 * open or close makes (opacity only under reduced motion). Opening another
 * release while it is open (a discography record, a single's parent project,
 * another tile) does not re-slide it: the content is keyed by release inside
 * the panel and crossfades in place.
 */
export function ReleaseDetail({ release, onClose, onOpen, onVisualize }: ReleaseDetailProps) {
  const reduced = useReducedMotion();
  const sheet = useSheetModule();
  const open = Boolean(release);
  // The last release shown, so the content can stay on screen while the sheet leaves.
  const [last, setLast] = useState<Release | null>(release);
  if (release && release !== last) setLast(release);
  const shown = release ?? last;

  // A release opened from a control inside the sheet hands focus to the new
  // content; one opened from the grid beside it leaves focus in the grid.
  const refocus = useRef(false);
  const shownId = shown?.id ?? null;
  const openFromSheet = useCallback(
    (r: Release) => {
      if (r.id !== shownId) refocus.current = true;
      onOpen?.(r);
    },
    [onOpen, shownId]
  );
  const takeFocus = useCallback(() => {
    const take = refocus.current;
    refocus.current = false;
    return take;
  }, []);

  if (!sheet) return null;
  const { ResponsivePanel } = sheet;
  return (
    <ResponsivePanel
      open={open}
      onClose={onClose}
      label={shown ? `${shown.title} by ${shown.artist}` : "Album"}
      width="50vw"
      className="relative"
    >
      {shown && (
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={shown.id}
            variants={swap(reduced, 0)}
            initial="hidden"
            animate="show"
            exit="exit"
            className="flex min-h-0 flex-1 flex-col"
          >
            <AlbumSheet
              release={shown}
              open={open}
              onClose={onClose}
              onOpen={onOpen ? openFromSheet : undefined}
              onVisualize={onVisualize}
              takeFocus={takeFocus}
              PanelViews={sheet.PanelViews}
            />
          </motion.div>
        </AnimatePresence>
      )}
    </ResponsivePanel>
  );
}
