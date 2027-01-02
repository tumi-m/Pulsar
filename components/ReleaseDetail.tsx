"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { motion, AnimatePresence, useIsPresent } from "motion/react";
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
  Heart,
  Sparkles,
} from "lucide-react";
import { shareRecord } from "@/lib/share";
import type { Release } from "@/lib/types";
import { releaseDate } from "@/lib/utils";
import { swap, useReducedMotion, type SwapDir } from "@/lib/motion";
import { useSong } from "@/lib/heard";
import { useTrackState } from "@/lib/playerStore";
import type { TrackSamples } from "@/lib/albumSamples";
import { useSheetModule, type SheetModule } from "@/lib/useSheetModule";
import { useCollectionState } from "@/lib/useCollectionState";
import { toggleFavorite } from "@/lib/collection";
import { emit, onRequest, request } from "@/lib/events";
import { namedRecord } from "@/lib/clips/feed";
import { lazyPanel, lostWords } from "@/lib/lazyPanel";
import { WAIT, within } from "@/lib/net";
import { sampleSaid } from "@/lib/sample-ref";
import { Artwork } from "./Artwork";
import { CrateIcon } from "./CrateIcon";
import { PLATFORMS } from "./platforms";
import { usePlayerActions, type QueueInit } from "./player/PlayerProvider";
import { LinerDoor } from "./liner/LinerDoor";
import { PlayNextKey } from "./player/PlayNextKey";
import { StationKey } from "./player/StationKey";
import { VisualCanvas, VISUAL_MODES, type VisualMode } from "./VisualCanvas";
import type { SampleRef, SampleSubject } from "./SamplePage";
import type { LyricsSubject } from "./LyricsPanel";

/** When to look again for years that weren't known in time. */
const YEARS_AFTER_MS = [8_000, 15_000];

/** Shown in the lyrics view for the moment its chunk is still on the way. */
function ViewPending({ label }: { label: string }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
      <span className="h-1.5 w-1.5 rounded-full bg-lilac motion-safe:animate-ping" />
      <p className="text-[14px] text-ink/75">{label}</p>
    </div>
  );
}

/** The same view when its code isn't coming: what happened, and both ways on. */
function ViewLost({ onBack, retry }: { onBack: () => void; retry: () => void }) {
  return (
    <div role="status" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="max-w-[36ch] text-[15px] text-ink/80">{lostWords()}</p>
      <div className="flex gap-2">
        <button type="button" onClick={onBack} className="deck-key press-key min-h-11 px-5 text-[14px] font-medium">
          Back
        </button>
        <button type="button" onClick={retry} className="deck-key press-key min-h-11 px-5 text-[14px] font-medium">
          Try again
        </button>
      </div>
    </div>
  );
}

/** The breakdown opens over the album, so it has nowhere of its own to say this. */
function SamplesLost({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    request("pulsar-toast", lostWords());
    onClose();
  }, [onClose]);
  return null;
}

// The lyrics view only mounts on demand — keep it out of the main bundle. The
// Lyrics keys start the download on pointerdown, ahead of their click.
const loadLiner = () => import("./liner/LinerNotes");
const LinerNotes = lazyPanel(() => loadLiner().then((m) => m.LinerNotes), { loading: () => <ViewPending label="Turning it over…" /> });

const loadLyrics = () => import("./LyricsPanel");
const LyricsPanel = lazyPanel(() => loadLyrics().then((m) => m.LyricsPanel), {
  waits: [1_500, 4_000],
  loading: () => <ViewPending label="Finding lyrics…" />,
  lost: ({ onBack, retry }) => <ViewLost onBack={onBack} retry={retry} />,
});
const warmLyrics = () => void loadLyrics().catch(() => {});
// The sample-breakdown sheet (YouTube player + graph) also mounts on demand.
const loadSamplePage = () => import("./SamplePage");
const SamplePage = lazyPanel(() => loadSamplePage().then((m) => m.SamplePage), {
  waits: [1_500],
  lost: SamplesLost,
});

interface Track {
  number: number;
  title: string;
  durationMs: number;
  previewUrl: string | null;
  /** What to listen for in it, from the back of the sleeve. */
  hear?: string;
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
  sleeve_title: release.title,
});

// ── Sample lookups (WhoSampled-style) ──────────────────────────
// One song's connections. An album's come together (lib/albumSamples).
const sampleCache = new Map<string, SampleRef[]>();
/** `early` gets what Pulsar has checked itself, at once: MusicBrainz takes one question a second. */
async function fetchSamples(artist: string, title: string, early: (s: SampleRef[]) => void): Promise<SampleRef[]> {
  const key = `${artist}|${title}`.toLowerCase();
  const cached = sampleCache.get(key);
  if (cached) return cached;
  const known = await import("@/lib/samples-known").then((m) => m.knownSamples(artist, title)).catch(() => []);
  if (known.length) early(known);
  try {
    const res = await fetch(`/api/samples?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`, {
      signal: within(WAIT.samples),
    });
    const data = (await res.json()) as { samples?: SampleRef[]; whole?: boolean };
    if (!res.ok || !Array.isArray(data.samples)) return known;
    // Only a whole answer is remembered: half of one, or none, is asked for again.
    if (data.whole !== false) sampleCache.set(key, data.samples);
    return data.samples;
  } catch {
    return known; // unanswered, what is already known still stands
  }
}

/* ── In-sheet navigation ───────────────────────────────────────────
   The album is the root view; lyrics and the artist's discography are pushed
   on top of it (PanelViews), so Back and Escape pop them before they close
   the sheet. */

type View = { kind: "album" } | { kind: "discography" } | { kind: "liner" } | { kind: "lyrics"; subject: LyricsSubject };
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
 *  that appears only once documented samples are found. */
function TrackRow({
  release,
  track,
  display,
  queue,
  index,
  samples,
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
  /** What it samples and what samples it, once that is known. */
  samples: SampleRef[] | undefined;
  onOpenSample: (subject: SampleSubject, samples: SampleRef[]) => void;
  onOpenLyrics: (subject: LyricsSubject) => void;
}) {
  const actions = usePlayerActions();
  // This row's own state, by its exact id: a skip re-renders the row it left
  // and the row it lands on, and nothing else in the sheet.
  const state = useTrackState(display.id, { exact: true });
  // Or the record was pressed as a whole, and this is the song it is playing.
  const whole = useTrackState(release.id, { exact: true });
  const chosen = useSong(release.id)?.track === track.title ? whole : null;
  const isThis = state !== null || chosen !== null;
  const playingThis = state === "playing" || chosen === "playing";
  return (
    <div
      className={`group flex min-h-11 flex-wrap content-center items-center gap-x-3 gap-y-0.5 rounded-2xl px-2.5 transition-colors duration-fast ${track.hear ? "py-2.5" : ""} ${
        isThis ? "bg-white/[0.08]" : "hover:bg-white/[0.05]"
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
        className="relative -my-3 flex h-6 w-6 flex-shrink-0 items-center justify-center text-ink/65 transition-colors duration-fast group-hover:text-ink disabled:opacity-30 before:absolute before:inset-[-9px] before:content-['']"
      >
        <span className="group-hover:hidden">
          {playingThis ? (
            <Pause size={12} className="text-peach" fill="currentColor" />
          ) : (
            <span className="font-mono text-[13px]">{track.number || "•"}</span>
          )}
        </span>
        <span className="hidden group-hover:inline">
          {playingThis ? <Pause size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
        </span>
      </button>

      <span className={`min-w-0 flex-1 truncate text-[15px] font-medium ${isThis ? "text-peach" : track.previewUrl ? "text-ink" : "text-ink/65"}`}>{track.title}</span>

      {/* Sample indicator — only when a song actually has a documented sample */}
      {samples && samples.length > 0 && (
        <button
          onClick={() =>
            onOpenSample({ artist: release.artist, title: track.title, artwork_url: release.artwork_url }, samples)
          }
          aria-label="View sample breakdown"
          title="Contains a sample — see the breakdown"
          className="press-key relative -my-3 flex flex-shrink-0 items-center gap-1.5 rounded-xl bg-white/10 px-2 py-1 text-[13px] font-medium text-ink before:absolute before:inset-[-10px] before:content-['']"
        >
          <AudioLines size={12} aria-hidden />
          Samples
        </button>
      )}

      {/* Lyrics — always available per track */}
      <button
        onPointerDown={warmLyrics}
        onClick={() => onOpenLyrics({ artist: release.artist, title: track.title })}
        aria-label="View lyrics"
        title="Lyrics"
        className="relative -my-3 flex h-6 w-6 flex-shrink-0 items-center justify-center text-ink/65 transition-colors duration-fast hover:text-lilac before:absolute before:inset-[-9px] before:content-['']"
      >
        <Mic2 size={13} />
      </button>

      <span className="w-10 flex-shrink-0 text-right font-mono text-[13px] text-ink/70">{fmtDur(track.durationMs)}</span>

      {/* Under all of it, so that a phone gives it the width of the row. */}
      {track.hear && <p className="basis-full text-pretty pl-9 pr-1 text-[13.5px] leading-snug text-ink/70">{track.hear}</p>}
    </div>
  );
}

/**
 * The Visualise key. Its EQ is a CSS loop (app/styles/album.css) that runs only
 * while this record — the album or one of its tracks — is playing:
 * `data-playing` comes from the per-id store, so a play or pause re-renders
 * this key and nothing else in the sheet.
 */
function VisualiseKey({ release, on, onPress }: { release: Release; on: boolean; onPress: () => void }) {
  const playing = useTrackState(release.id) === "playing";
  return (
    <button
      type="button"
      onClick={onPress}
      aria-pressed={on}
      data-playing={playing}
      className="deck-key press-key flex h-11 items-center justify-center gap-2.5 max-sm:w-11 sm:px-4"
    >
      <span className="flex h-[15px] items-end gap-[2px]" aria-hidden>
        <span className="eq-bar" />
        <span className="eq-bar" />
        <span className="eq-bar" />
        <span className="eq-bar" />
      </span>
      <span className="key-legend max-sm:sr-only">Visualise</span>
    </button>
  );
}

/** The one light key: the album in order, or the record's preview. */
function PlayKey({ release, onPlay, album }: { release: Release; onPlay: () => void; album: boolean }) {
  const actions = usePlayerActions();
  const track = useTrackState(release.id);
  const playing = track === "playing";
  return (
    <button
      type="button"
      onClick={() => (track ? actions.toggle() : onPlay())}
      aria-busy={track === "loading" || undefined}
      className="play-key press-key flex h-11 items-center gap-2 px-4 sm:px-5"
    >
      {playing ? <Pause size={16} fill="currentColor" aria-hidden /> : <Play size={16} fill="currentColor" aria-hidden />}
      <span className="key-legend">
        {playing ? "Pause" : "Play"}
        {/* Five keys share a phone's one row. */}
        {!playing && album && <span className="max-sm:sr-only"> album</span>}
      </span>
    </button>
  );
}

/** Favorite and crate, by id: neither re-renders the sheet. */
function KeepKeys({ release }: { release: Release }) {
  const { fav, inList } = useCollectionState(release.id);
  return (
    <>
      <button
        type="button"
        onClick={() => request("pulsar-crate-picker", release)}
        aria-label={inList ? "In your crate. Add to another" : "Add to a crate"}
        className="deck-key press-key flex h-11 min-w-11 items-center justify-center gap-2 px-3.5 max-[374px]:px-0 sm:px-4"
      >
        <CrateIcon size={18} filled={inList} className="text-peach" />
        <span className="key-legend max-[374px]:sr-only">Crate</span>
      </button>
      <button
        type="button"
        onClick={() => toggleFavorite(release)}
        aria-label={fav ? "Remove from favorites" : "Add to favorites"}
        aria-pressed={fav}
        className="deck-key press-key flex h-11 w-11 items-center justify-center"
      >
        <Heart size={18} className={fav ? "fill-rose text-rose" : ""} aria-hidden />
      </button>
    </>
  );
}

/** Lettering fitted to the sheet, as on the faceplate. */
function titleFit(title: string): CSSProperties {
  const n = title.length;
  if (n <= 12) return { fontStretch: "116%", fontSize: "clamp(30px, 3.2vw, 46px)" };
  if (n <= 28) return { fontStretch: "100%", fontSize: "clamp(26px, 2.6vw, 38px)" };
  return { fontStretch: "84%", fontSize: "clamp(22px, 2.1vw, 31px)" };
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
        className="press-surface block w-full rounded-2xl p-1 text-left"
      >
        <div
          className={`relative aspect-square w-full overflow-hidden rounded-[3px] ring-1 transition-colors duration-fast ${
            state ? "ring-peach/70" : "ring-white/10"
          }`}
        >
          <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} sizes="160px" />
        </div>
        <p className="mt-1.5 truncate text-[14px] font-medium text-ink">{release.title}</p>
        <p className="truncate text-[13px] text-ink/70">
          {release.type === "ep" ? "EP" : release.type === "single" ? "Single" : "Album"}
          {year ? `, ${year}` : ""}
        </p>
      </button>
      {/* The play key sits on the art's corner, outside the open button. */}
      <div className="pointer-events-none absolute inset-x-1 top-1 aspect-square">
        <button
          onClick={() => (state ? actions.toggle() : onPlay())}
          aria-label={playing ? `Pause ${release.title}` : `Play ${release.title}`}
          className="press-key pointer-events-auto absolute bottom-1.5 right-1.5 flex h-8 w-8 items-center justify-center rounded-full on-art before:absolute before:inset-[-6px] before:content-['']"
        >
          {playing ? (
            <Pause size={12} className="text-peach" fill="currentColor" />
          ) : (
            <Play size={12} className="translate-x-px" fill="currentColor" />
          )}
        </button>
      </div>
    </div>
  );
}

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
  /** The list was asked for and no answer came, which is not the same as there being none. */
  const [tracksLost, setTracksLost] = useState(false);
  const [tracksAsk, setTracksAsk] = useState(0);
  const [trackSamples, setTrackSamples] = useState<TrackSamples | null>(null);
  const [origDate, setOrigDate] = useState<string | null>(null);
  const [visualMode, setVisualMode] = useState<VisualMode>("video");
  // The visualiser stays OFF until the user taps the Visualise button.
  const [showVisual, setShowVisual] = useState(false);
  // Artist discography (crate-style grid), fetched on demand.
  const [discog, setDiscog] = useState<Release[] | null>(null);
  const [discogLoading, setDiscogLoading] = useState(false);
  /** Some came without a year, because whoever knows it was slow. It is still being asked, so look again for a bit. */
  const [yearsDue, setYearsDue] = useState<{ forId: string; tries: number } | null>(null);
  // WhoSampled-style sample breakdown overlay.
  const [sampleSubject, setSampleSubject] = useState<SampleSubject | null>(null);
  const [sampleList, setSampleList] = useState<SampleRef[]>([]);
  const openSubject = useRef<SampleSubject | null>(null);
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
    setYearsDue(null);
    setSampleSubject(null);
    setTracks(null);
    setTracksLost(false);
    setTrackSamples(null);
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
    const show = (s: SampleRef[]) => {
      if (!cancelled) setSingleSamples(s);
    };
    fetchSamples(release.artist, release.title, show).then(show);
    return () => {
      cancelled = true;
    };
  }, [release]);

  // Fetch the whole album's tracklist + original release date when selected.
  // Loading is "an album with no tracklist yet" (reset with the release, above).
  const isAlbum = release.type === "album" || release.type === "ep";
  const tracksLoading = isAlbum && tracks === null && !tracksLost;
  useEffect(() => {
    if (release.type !== "album" && release.type !== "ep") return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/album?artist=${encodeURIComponent(release.artist)}&title=${encodeURIComponent(release.title)}`, {
          signal: within(WAIT.lookup),
        });
        // 404 is the answer "nobody has it". Anything else is no answer.
        if (!res.ok && res.status !== 404) throw new Error(String(res.status));
        const data = await res.json();
        if (cancelled) return;
        setTracks(Array.isArray(data.tracks) ? data.tracks : []);
        if (typeof data.releaseDate === "string") setOrigDate(data.releaseDate);
      } catch {
        if (!cancelled) setTracksLost(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [release, tracksAsk]);

  // Which of its songs have samples: asked once for the album, not once a song.
  useEffect(() => {
    if (!tracks?.length) return;
    const ctl = new AbortController();
    void import("@/lib/albumSamples")
      .then((m) => m.albumSamples(release.artist, release.title, tracks.map((t) => t.title), (s) => !ctl.signal.aborted && setTrackSamples(s), ctl.signal))
      .catch(() => {});
    return () => ctl.abort();
  }, [release, tracks]);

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
    // The album's answer is one recording of the song. Asked about by itself it
    // is all of them, so whatever that adds joins the breakdown while it is open.
    void fetchSamples(subject.artist, subject.title, () => {}).then((all) => {
      if (openSubject.current === subject && all.length > samples.length) setSampleList(all);
    });
    openSubject.current = subject;
  }, []);
  const openLyrics = useCallback((subject: LyricsSubject) => navPush({ kind: "lyrics", subject }), [navPush]);

  const [discogLost, setDiscogLost] = useState(false);
  useEffect(() => {
    if (!yearsDue || yearsDue.forId !== release.id || yearsDue.tries >= YEARS_AFTER_MS.length) return;
    let live = true;
    const t = setTimeout(async () => {
      const data = await fetch(`/api/artist?name=${encodeURIComponent(release.artist)}`, { signal: within(WAIT.lookup), cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (!live) return;
      if (data && !data.more && data.releases?.length) return setDiscog(data.releases);
      setYearsDue({ ...yearsDue, tries: yearsDue.tries + 1 });
    }, YEARS_AFTER_MS[yearsDue.tries]);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [yearsDue, release.id, release.artist]);
  const lookUpDiscography = useCallback(async () => {
    // Remember which release this request belongs to: if the user switches
    // releases while it's in flight, a late response must not repopulate the
    // view with the previous artist's discography under the new header.
    const forId = release.id;
    setDiscogLoading(true);
    setDiscogLost(false);
    setDiscog([]);
    try {
      const res = await fetch(`/api/artist?name=${encodeURIComponent(release.artist)}`, { signal: within(WAIT.lookup) });
      const data = await res.json();
      if (releaseIdRef.current !== forId) return; // stale — a different release is open
      if (!res.ok) throw new Error(String(res.status));
      setDiscog(Array.isArray(data.releases) ? data.releases : []);
      setYearsDue(data.more ? { forId, tries: 0 } : null);
    } catch {
      if (releaseIdRef.current === forId) setDiscogLost(true);
    } finally {
      if (releaseIdRef.current === forId) setDiscogLoading(false);
    }
  }, [release.id, release.artist]);
  const openDiscography = useCallback(() => {
    navPush({ kind: "discography" });
    void lookUpDiscography();
  }, [navPush, lookUpDiscography]);

  // The now-playing bar can ask us to jump straight to the discography. Only
  // the content on show answers: one leaving in a crossfade does not.
  useEffect(() => {
    if (!present) return;
    return onRequest("pulsar-show-discography", () => void openDiscography());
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
        `/api/parent?artist=${encodeURIComponent(release.artist)}&title=${encodeURIComponent(release.title)}`,
        { signal: within(WAIT.lookup) }
      );
      const data = await res.json();
      if (releaseIdRef.current !== forId) return; // stale
      if (!res.ok) throw new Error(String(res.status));
      if (data.itself) return request("pulsar-toast", `It’s on the album of the same name, and this is its page.`);
      if (!data.album?.title) return request("pulsar-toast", `Couldn’t find an album with ${release.title} on it.`);
      // Its own links, label and note belong to the single, not to the album.
      onOpen({
        ...namedRecord(release.artist, data.album.title, release.release_date.slice(0, 4)),
        id: `album-${release.id}`,
        type: "album",
        genre: release.genre,
        mood: release.mood,
        // Looked up by name without one: the single has a sleeve of its own.
        artwork_url: data.album.artwork ?? null,
      });
    } catch {
      if (releaseIdRef.current === forId) request("pulsar-toast", "The album couldn’t be looked up just now. Try again in a moment.");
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
    if ((await shareRecord(release)) !== "copied") return;
    setCopied("share");
    request("pulsar-toast", "Link copied");
    setTimeout(() => setCopied(null), 1600);
  }

  const kindLabel = release.type === "single" ? "Single" : release.type === "ep" ? "EP" : "Album";
  const view = nav.view;
  const facts = [kindLabel, releaseDate(origDate ?? release.release_date), release.genre, release.label].filter(Boolean);

  /* ── the album view ── */
  const albumView = (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* The panel's keys. On a phone the strip is also the drag handle for
          pull-to-dismiss (its keys are not). */}
      <div
        data-sheet-drag=""
        className="flex flex-shrink-0 touch-none items-center justify-end gap-1 px-2.5 pt-1.5 lg:touch-auto lg:pt-2.5"
      >
        <button type="button" onClick={shareRelease} aria-label="Share" className="panel-key">
          {copied === "share" ? <Check size={18} className="text-aqua" aria-hidden /> : <Share2 size={18} aria-hidden />}
        </button>
        <button type="button" onClick={onClose} aria-label="Close" className="panel-key">
          <X size={20} aria-hidden />
        </button>
      </div>

      {/* The sheet ends at the transport's top, so nothing here runs under the bar. */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-8 lg:px-8">
        <div className="flex items-end gap-4 lg:gap-7">
          <div data-cover-of={release.id} className="album-sleeve relative w-[38%] max-w-[240px] flex-shrink-0 overflow-hidden rounded-[4px]">
            <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} sizes="240px" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="hero-title -mb-[0.16em] !line-clamp-4 pb-[0.16em]" style={titleFit(release.title)}>
              {release.title}
            </h2>
            <button
              type="button"
              onClick={() => void openDiscography()}
              className="mt-1 text-left text-[17px] font-medium text-ink underline decoration-ink/35 underline-offset-4 transition-colors duration-fast hover:decoration-ink"
              title={`See ${release.artist}'s discography`}
            >
              {release.artist}
            </button>
            <p className="mt-2 text-[14px] leading-snug text-ink/75">{facts.join(", ")}</p>
            {release.type === "single" && onOpen && (
              <button
                type="button"
                onClick={openParentProject}
                disabled={parentLoading}
                className="mt-2 text-left text-[14px] font-medium text-ink/85 underline decoration-ink/35 underline-offset-4 hover:text-ink disabled:opacity-60"
              >
                {parentLoading ? "Finding the album…" : "Open the full project"}
              </button>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-1.5 sm:gap-2">
          <PlayKey
            release={release}
            album={Boolean(albumQueue) && firstPlayable >= 0}
            onPlay={() =>
              albumQueue && firstPlayable >= 0
                ? actions.playFrom({ ...albumQueue, mode: "cont" }, firstPlayable)
                : actions.play(release)
            }
          />
          <KeepKeys release={release} />
          {onVisualize && (
            <VisualiseKey
              release={release}
              on={showVisual}
              onPress={() => {
                if (showVisual) {
                  setShowVisual(false);
                  return;
                }
                actions.play(release);
                actions.ensureGraph(); // desktop: build analyser in-gesture
                setShowVisual(true);
              }}
            />
          )}
          {release.type === "single" && (
            <button
              type="button"
              onPointerDown={warmLyrics}
              onClick={() => openLyrics({ artist: release.artist, title: release.title })}
              className="deck-key press-key flex h-11 items-center gap-2 px-4"
            >
              <Mic2 size={16} aria-hidden />
              <span className="key-legend">Lyrics</span>
            </button>
          )}
          {release.type === "single" && singleSamples && singleSamples.length > 0 && (
            <button
              type="button"
              onClick={() =>
                openSample(
                  { artist: release.artist, title: release.title, artwork_url: release.artwork_url },
                  singleSamples
                )
              }
              className="deck-key press-key flex h-11 items-center gap-2 px-4"
            >
              <AudioLines size={16} aria-hidden />
              <span className="key-legend">
                {singleSamples.length} sample{singleSamples.length > 1 ? "s" : ""}
              </span>
            </button>
          )}
          {/* On a phone the two that need saying what they are get a line of their own. */}
          <span className="h-0 basis-full sm:hidden" aria-hidden />
          <PlayNextKey release={release} />
          <StationKey release={release} />
          <button
            type="button"
            onClick={() =>
              request("pulsar-ai-ask", {
                about: release,
                facts: [
                  release.curator_note ?? "",
                  release.label ? `It came out on ${release.label}.` : "",
                  tracks?.length ? `Its songs, in order: ${tracks.map((t) => t.title).join(", ")}` : "",
                  ...(singleSamples ?? []).slice(0, 5).map(sampleSaid),
                ].filter(Boolean),
              })
            }
            aria-label={`Ask the Selector about ${release.title}`}
            className="deck-key press-key flex h-11 items-center justify-center gap-2 px-3.5 sm:px-4"
          >
            <Sparkles size={16} className="text-peach" aria-hidden />
            <span className="key-legend">Ask</span>
          </button>
        </div>

        {/* The visualiser: a screen under the keys, only once it is asked for. */}
        {onVisualize && showVisual && (
          <div className="album-fade-in relative mt-4 aspect-video w-full overflow-hidden rounded-[20px] bg-black ring-1 ring-white/15">
            <VisualCanvas release={release} mode={visualMode} className="absolute inset-0 h-full w-full" />
            <div className="absolute inset-x-0 bottom-0 z-10 flex items-center justify-center p-2">
              <div className="flex items-center rounded-2xl bg-deck/90 ring-1 ring-white/15">
                <button type="button" onClick={() => cycleVisual(-1)} aria-label="Previous visualisation" className="panel-key !h-10 !w-10">
                  <ChevronLeft size={17} aria-hidden />
                </button>
                <span className="min-w-[84px] text-center text-[13px] font-medium text-ink">
                  {VISUAL_MODES.find((m) => m.id === visualMode)?.label}
                </span>
                <button type="button" onClick={() => cycleVisual(1)} aria-label="Next visualisation" className="panel-key !h-10 !w-10">
                  <ChevronRight size={17} aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onVisualize(release);
                    onClose(); // leave tracklist → full-screen visual
                  }}
                  aria-label="Expand visualiser"
                  title="Expand"
                  className="panel-key !h-10 !w-10"
                >
                  <Maximize2 size={14} strokeWidth={2.4} aria-hidden />
                </button>
              </div>
            </div>
          </div>
        )}

        {release.curator_note && (
          <p className="mt-6 max-w-[62ch] text-[16px] leading-relaxed text-ink/85">{release.curator_note}</p>
        )}
        <LinerDoor className={release.curator_note ? "mt-2" : "mt-5"} onWarm={() => void loadLiner().catch(() => {})} onOpen={() => navPush({ kind: "liner" })} />

        {/* the whole album (albums and EPs); a record with no tracklist says nothing */}
        {isAlbum && (tracksLoading || tracksLost || (tracks && tracks.length > 0)) && (
          <section className="mt-7" aria-label="Tracklist">
            <h3 className="album-h">
              Tracks
              {tracks && tracks.length > 0 && <span className="album-h-count">{tracks.length}</span>}
            </h3>
            {tracksLoading && (
              <div role="status" aria-label="Loading tracks" className="grid auto-rows-max grid-cols-1 gap-1">
                {[62, 48, 70, 54, 40].map((w) => (
                  <div key={w} className="flex h-11 items-center px-2.5">
                    <span className="skeleton h-3.5 rounded" style={{ width: `${w}%` }} />
                  </div>
                ))}
              </div>
            )}
            {tracksLost && (
              <div role="status" className="album-fade-in flex flex-wrap items-center justify-between gap-3 rounded-[18px] bg-white/[0.06] px-4 py-3 ring-1 ring-inset ring-white/[0.08]">
                <p className="text-[15px] text-ink/80">The track list didn&rsquo;t load.</p>
                <button
                  type="button"
                  onClick={() => {
                    setTracksLost(false);
                    setTracksAsk((n) => n + 1);
                  }}
                  className="deck-key press-key min-h-11 px-5 text-[14px] font-medium"
                >
                  Try again
                </button>
              </div>
            )}
            {tracks && albumQueue && (
              <div className="album-fade-in -mx-2.5">
                {tracks.map((t, i) => (
                  <TrackRow
                    key={`${t.number}-${t.title}`}
                    release={release}
                    track={t}
                    display={albumQueue.items[i]}
                    queue={albumQueue}
                    index={i}
                    samples={trackSamples?.get(t.title)}
                    onOpenSample={openSample}
                    onOpenLyrics={openLyrics}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {available.length > 0 && (
          <section className="mt-7" aria-label="Listen on your service">
            <h3 className="album-h">Hear all of it</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {available.map((p) => (
                <div key={p.key} className="flex items-stretch overflow-hidden rounded-[18px] bg-white/[0.06] ring-1 ring-inset ring-white/[0.08]">
                  <a
                    href={release[p.key]!}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={p.hint}
                    className="album-row press-surface flex min-h-12 min-w-0 flex-1 items-center gap-3 pl-3.5"
                  >
                    <span className="flex-shrink-0 [&>svg]:h-5 [&>svg]:w-5" style={{ color: p.color }}>
                      <p.Icon />
                    </span>
                    <span className="truncate text-[15px] font-medium text-ink">{p.label}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => copyLink(p.key, release[p.key]!)}
                    aria-label={`Copy ${p.label} link`}
                    className="album-row press-surface flex w-11 flex-shrink-0 items-center justify-center text-ink/70 transition-colors duration-fast hover:text-ink"
                  >
                    {copied === p.key ? <Check size={16} className="text-aqua" /> : <LinkIcon size={15} />}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );

  /* ── the discography view ── */
  const discographyView = (
    <section aria-label={`Discography — ${release.artist}`} className="flex min-h-0 flex-1 flex-col">
      <div
        data-sheet-drag=""
        className="panel-head touch-none lg:touch-auto"
      >
        <button type="button" onClick={navPop} aria-label="Back" className="panel-key">
          <ChevronLeft size={20} aria-hidden />
        </button>
        <h3 className="panel-title">{release.artist}</h3>
        <button type="button" onClick={onClose} aria-label="Close" className="panel-key">
          <X size={18} aria-hidden />
        </button>
      </div>
      {discogLoading || discog === null ? (
        <ViewPending label="Loading discography…" />
      ) : discogLost ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          <p className="text-[15px] text-ink/75">Their records couldn’t be looked up just now.</p>
          <button type="button" onClick={() => void lookUpDiscography()} className="deck-key press-key h-11 px-5 text-[14px] font-medium">
            Try again
          </button>
        </div>
      ) : discog.length === 0 ? (
        <p className="flex flex-1 items-center justify-center px-6 text-center text-[15px] text-ink/75">
          No other records found for this artist.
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
        ) : view.kind === "liner" ? (
          <section aria-label={`Liner notes, ${release.title}`} className="flex min-h-0 flex-1 flex-col">
            <div data-sheet-drag="" className="panel-head touch-none lg:touch-auto">
              <button type="button" onClick={navPop} aria-label="Back" className="panel-key">
                <ChevronLeft size={20} aria-hidden />
              </button>
              <h3 className="panel-title">Liner notes</h3>
              <button type="button" onClick={onClose} aria-label="Close" className="panel-key">
                <X size={18} aria-hidden />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pb-8 pt-1 lg:px-7">
              <LinerNotes release={release} onOpen={onOpen} />
            </div>
          </section>
        ) : (
          albumView
        )}
      </PanelViews>

      {/* WhoSampled-style sample breakdown overlay */}
      <AnimatePresence>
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
