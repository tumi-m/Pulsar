"use client";

import {
  createContext,
  useContext,
  useRef,
  useState,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
} from "react";
import type { Sound } from "@/lib/beat/ear";
import type { Release } from "@/lib/types";
import { currentUserId, recordListen } from "@/lib/sync";
import { emit, request } from "@/lib/events";
import {
  AUTO_SKIP_DELAY_MS,
  SINGLE_LABEL,
  advanceOnEnd,
  askNext,
  baseId,
  carry,
  drop,
  indexOfId,
  loopAudio,
  makeQueue,
  moveTo,
  planNext,
  planPrevious,
  pushCapped,
  queueInfo,
  recordFor,
  rejoin,
  restoreQueue,
  sameInfo,
  shouldAutoSkip,
  upcoming,
  urlAt,
  withShuffle,
  type Entry,
  type Move,
  type PlayMode,
  type Queue,
  type QueueInfo,
  type QueueInit,
  type QueueSource,
  type Upcoming,
} from "@/lib/queue";
import { publishTrack } from "@/lib/playerStore";
import type { SessionActions } from "@/lib/mediaSession";
import { listeningWith, serviceLabel, setConnect, useConnect, type ServiceId } from "@/lib/connect/store";
import type { ListenEngine } from "@/lib/connect/types";
import { WAIT, isOffline } from "@/lib/net";
import { heard, songOf } from "@/lib/heard";
import { cachePreview, forgetPreview, getCachedPreview, pendingPreview, prefetchPreview, previewLookupUrl } from "@/lib/previewCache";

/** lib/mediaSession, loaded the first time something plays — the home page doesn't pay for it. */
type MediaSessionModule = typeof import("@/lib/mediaSession");
let mediaSessionModule: MediaSessionModule | null = null;
const loadMediaSession = (): Promise<MediaSessionModule> =>
  import("@/lib/mediaSession").then((m) => (mediaSessionModule = m));
/** Media Session present: it routes the media keys itself (see the keyboard listener). */
const hasMediaSession = () => typeof navigator !== "undefined" && "mediaSession" in navigator;

/** The streaming services' players, loaded only for a listener who has connected one. */
let servicesLoading: Promise<typeof import("@/lib/connect")> | null = null;
const loadServices = () =>
  (servicesLoading ??= import("@/lib/connect").catch((e) => {
    servicesLoading = null; // a chunk that didn't arrive can be asked for again
    throw e;
  }));

export type { PlayMode, QueueInfo, QueueInit, QueueSource };

/**
 * Global preview player — the shared audio surface behind the
 * Now-Playing bar (Apple/Spotify/Tidal-style). Any tile can start a 30s
 * preview inline while the user keeps browsing. One <audio> element;
 * the Now-Playing bar and quick-play buttons all read this context.
 *
 * With a streaming service connected (lib/connect), the same actions play the
 * whole song from it instead, and fall back to the preview when the service
 * doesn't have it.
 *
 * Next/previous (docs/redesign.md §5): the queue, the history and the forward
 * stack live in refs and follow lib/queue's rules; what the UI needs of them is
 * mirrored into PlayerState as `queue` (QueueInfo). Actions read refs only, so
 * the actions object keeps one identity for the whole visit, and the hot path
 * a tile needs (is this record playing?) goes through lib/playerStore by id.
 */

export interface PlayOptions {
  queue?: QueueInit;
  index?: number;
  /** Seconds into the song to start from, where a service plays all of it. */
  at?: number;
}

export interface PlayerActions {
  play(r: Release, o?: PlayOptions): void;
  /**
   * Play an already-resolved preview URL. The third argument is either the
   * queue options of §5.1, or — the tracklist's original call — the record a
   * track display counts for on the quest bus (see PendingListen).
   */
  playDirect(display: Release, url: string, o?: PlayOptions | Release): void;
  playFrom(q: QueueInit, index: number, at?: number): void;
  /**
   * Change what comes after the record that is on, without touching the sound.
   * False when it isn't in the list, or when `only` is given and what is
   * playing now is some other kind of queue.
   */
  keepOn(q: QueueInit, only?: QueueSource): boolean;
  /** Next, whatever the list was going to do. "on": it is what is playing. With nothing on, it plays. */
  playNext(r: Release): "playing" | "next" | "on";
  /** What is coming, as far as anybody knows; go straight to one of them; or take one out. */
  coming(most?: number): ReturnType<typeof upcoming>;
  skipTo(u: Upcoming): void;
  dropNext(u: Upcoming): void;
  /**
   * Play the whole song from a moment in it. Only a connected service can: a
   * preview is thirty seconds from somewhere unknown. False when none is.
   */
  playAt(r: Release, seconds: number): boolean;
  next(): void;
  previous(): void;
  toggle(): void;
  stop(): void;
  seek(f: number): void;
  toggleShuffle(): void;
  setMode(m: PlayMode): void;
  /** ReleaseGrid: the grid list, adopted by a plain play(r) of one of its records. */
  setContextProvider(fn: (() => QueueInit | null) | null): void;
  /** Today's taste picker, used by next() in shuffle on the grid, search or a single. */
  setShufflePool(fn: ((cur: Release | null) => Release | null) | null): void;
  /** @deprecated alias of setShufflePool, kept one release. */
  setNextProvider: PlayerActions["setShufflePool"];
  /** Build the analyser graph (desktop only) — called from the visualiser's
   *  open gesture so audio reactivity is available without touching mobile
   *  playback reliability. */
  ensureGraph(): AnalyserNode | null;
  /** Shared Web Audio analyser (created on the first gesture-driven play).
   *  The visualizer reads this so it reliably tracks the already-playing
   *  audio — critical on iOS/Safari where autoplay is blocked. */
  getAnalyser(): AnalyserNode | null;
  /** What is sounding this instant, for lib/beat/ear.ts to say what it is doing. */
  getSound(): Sound;
}

export interface PlayerState {
  current: Release | null;
  playing: boolean;
  loading: boolean;
  hasAudio: boolean;
  shuffle: boolean;
  /** Last playback error surfaced to the UI (null when healthy). */
  error: string | null;
  mode: PlayMode;
  queue: QueueInfo | null;
  /** What moved `current` last, for the title swap and the LCD flash; `moveSeq` counts moves. */
  lastMove: Move | null;
  moveSeq: number;
  /** "No preview — skipped N" while next/previous passes over records with no preview. */
  skipNote: string | null;
  /** The service the whole song is playing from, or null for a preview. */
  service: ServiceId | null;
}

/**
 * Hot transport values — updated ~4×/s by `timeupdate`.
 *
 * Kept in a SEPARATE context on purpose: context updates re-render every
 * consumer of that context regardless of `memo`, so folding these into the
 * main player context made every mounted tile re-render four times a second
 * while a preview played. Only the transport bars read this.
 */
interface TransportCtx {
  progress: number; // 0..1
  /** Seconds elapsed / total, so the transport can show real times. */
  elapsed: number;
  duration: number;
}

/**
 * 0.05s of true silence — 8kHz mono 8-bit PCM, 400 real frames.
 *
 * The clip this replaced declared a `data` chunk of ZERO bytes: a valid header
 * with no audio behind it. Chromium tolerates that (it fires loadedmetadata,
 * though duration comes back null); Safari is stricter about media it cannot
 * decode, and this unlock exists for Safari. Rather than rely on a malformed
 * file being tolerated, prime with something that genuinely plays.
 */
const SILENT_WAV =
  "data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA";

/**
 * Turn a failed play() into something a screenshot can diagnose.
 *
 * "Playback was blocked" was a guess dressed as a diagnosis: it assumed the
 * autoplay policy, when the same branch is reached by a decode failure, a CORS
 * rejection, or a dead URL. Three rounds of fixes were aimed at the wrong
 * cause because the message never distinguished them. The browser knows
 * exactly what went wrong — so say it.
 */
function describePlayFailure(audio: HTMLAudioElement, err: unknown): string {
  const name = err && typeof err === "object" && "name" in err ? String((err as Error).name) : "";
  // MediaError beats the play() rejection: it says why the MEDIA failed rather
  // than why the call was refused.
  switch (audio.error?.code) {
    case 1:
      return "Playback aborted — tap play to retry";
    case 2:
      return "Network error loading the preview";
    case 3:
      return "This preview couldn't be decoded";
    case 4:
      return "Preview unavailable from the source";
  }
  if (name === "NotAllowedError") return "Your browser blocked audio — tap play again";
  if (name === "NotSupportedError") return "Preview format not supported here";
  if (name === "AbortError") return "Playback interrupted — tap play to retry";
  if (!audio.currentSrc && !audio.getAttribute("src")) return "Preview didn't load — tap play to retry";
  return name ? `Playback failed (${name})` : "Playback failed — tap play to retry";
}

/** Why a record didn't play: nobody has a preview of it, or nobody could be asked. */
type Miss = "none" | "lost";
/**
 * "No preview available" used to stand for both, so a dropped connection was
 * reported as every record in the crate having nothing to play.
 */
const sayMiss = (why: Miss): string =>
  why === "none" ? "No preview available" : isOffline() ? "You’re offline. Tap play when you’re back" : "Didn’t load. Tap play to try again";
/** A press made offline is carried out if the connection returns this soon. Music long after it is a fright. */
const PARKED_MS = 90_000;
/** Silence this long after a play is worth a spinner. */
const BUFFER_GRACE_MS = 600;

/** Actions: one identity for the whole visit. */
const Ctx = createContext<PlayerActions | null>(null);
/** State: memoised; changes on play, pause, skip, error — never on a tick. */
const StateCtx = createContext<PlayerState | null>(null);
const Transport = createContext<TransportCtx | null>(null);

/** The stable actions. Tiles and rows use this (plus lib/playerStore), never the state. */
export function usePlayerActions(): PlayerActions {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("usePlayerActions must be used within PlayerProvider");
  return ctx;
}

/** The player's state — the bar, MiniPlayer, Visualizer and row lists only. */
export function usePlayerState(): PlayerState {
  const ctx = useContext(StateCtx);
  if (!ctx) throw new Error("usePlayerState must be used within PlayerProvider");
  return ctx;
}

/** Compatibility: actions and state merged, so unchanged call sites keep working. */
export function usePlayer(): PlayerActions & PlayerState {
  const actions = useContext(Ctx);
  const state = useContext(StateCtx);
  const merged = useMemo(() => (actions && state ? { ...actions, ...state } : null), [actions, state]);
  if (!merged) throw new Error("usePlayer must be used within PlayerProvider");
  return merged;
}

/** Hot transport values (progress/elapsed/duration) — transport bars only. */
export function useTransport(): TransportCtx {
  const ctx = useContext(Transport);
  if (!ctx) throw new Error("useTransport must be used within PlayerProvider");
  return ctx;
}

/** Seconds of real playback before a preview counts as a listen. */
export const LISTEN_AFTER_S = 5;

/**
 * A listen waiting to be counted: what is playing, and the record it counts
 * for on the quest bus.
 *
 * They differ for an album track. A tracklist row plays the album with the
 * TRACK's title and a `${albumId}#${n}` id (ReleaseDetail), which to the quest
 * engine is a record of its own: three tracks of one album would be "three
 * records", and none of them the album. So a track counts for quests as its
 * record when the caller names it, and not at all when it doesn't. The listen
 * history still gets the track itself.
 */
export interface PendingListen {
  played: Release;
  record: Release | null;
}

/**
 * The listen a playback tick completes, if any: the pending one, once
 * LISTEN_AFTER_S of it has really played. It is TAKEN — the ref is cleared —
 * so one play counts once however many ticks follow (and a looping preview
 * coming round again isn't a second listen). Every listener's counted listen
 * goes on the bus for the quest engine; only signed-in ones also reach the
 * taste history (see onTime), which is what this returns.
 */
export function takeCountedListen(pending: { current: PendingListen | null }, seconds: number): Release | null {
  const listen = pending.current;
  if (!listen || !(seconds >= LISTEN_AFTER_S)) return null;
  pending.current = null;
  if (listen.record) emit("pulsar-listen-counted", listen.record);
  return listen.played;
}

/** How long "No preview — skipped N" stays up once the skipping stops. */
const SKIP_NOTE_MS = 4000;
/** A preview lookup shorter than this never shows its tile as loading (see the store publish). */
const LOADING_GRACE_MS = 150;

/** Keys typed into these are text, never transport shortcuts. */
function isEditable(t: EventTarget | null): boolean {
  return (
    typeof Element !== "undefined" &&
    t instanceof Element &&
    Boolean(t.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))
  );
}

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /** A track whose listen will be logged once it has genuinely played. */
  const pendingListenRef = useRef<PendingListen | null>(null);
  const [current, setCurrentState] = useState<Release | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);
  const [hasAudio, setHasAudioState] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setModeState] = useState<PlayMode>("loop");
  const [queue, setQueueInfo] = useState<QueueInfo | null>(null);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [moveSeq, setMoveSeq] = useState(0);
  const [skipNote, setSkipNote] = useState<string | null>(null);
  /** The record a press just started, until the element answers (play, a failure). Tiles only. */
  const [starting, setStarting] = useState<string | null>(null);
  /** When the lookup in flight started, for the tile's loading grace. */
  const loadingSinceRef = useRef<{ id: string | null; at: number } | null>(null);
  const reqIdRef = useRef(0);
  /** The streaming service playing now; null while the <audio> element is. */
  const engineRef = useRef<ListenEngine | null>(null);
  const [service, setService] = useState<ServiceId | null>(null);
  const connected = useConnect();
  /** The listener picked Loop or Continuous themselves. */
  const modePickedRef = useRef(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const shuffleRef = useRef(false);
  const modeRef = useRef<PlayMode>("loop");
  // Written by the actions as they act (not mirrored from state in an effect),
  // so a second press in the same frame already sees the first one's result.
  const currentRef = useRef<Release | null>(null);
  const hasAudioRef = useRef(false);
  /** The record the current display counts for, and the URL it plays from once known. */
  const recordRef = useRef<Release | null>(null);
  const urlRef = useRef<string | null>(null);
  /** The queue, history (last 50 started) and forward stack (§5.2). */
  const queueRef = useRef<Queue | null>(null);
  const historyRef = useRef<Entry[]>([]);
  const forwardRef = useRef<Entry[]>([]);
  const infoRef = useRef<QueueInfo | null>(null);
  const contextRef = useRef<(() => QueueInit | null) | null>(null);
  const poolRef = useRef<((current: Release | null) => Release | null) | null>(null);
  /** The preview lookup in flight; a newer press aborts it. */
  const abortRef = useRef<AbortController | null>(null);
  /** What started the current record, and how many records with no preview were passed over in a row. */
  const moveRef = useRef<Move | null>(null);
  const skipsRef = useRef(0);
  const skipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** What a tick of playback, and a song's end, do: the <audio> element's events and a service's both use them. */
  const tickRef = useRef<(at: number, length: number) => void>(() => {});
  const endRef = useRef<() => void>(() => {});
  /** The address playing was kept from earlier (an album's, a past lookup's), not just asked for. */
  const keptRef = useRef(false);
  /** The sound at the address didn't load: what can be done about it. True when something was. */
  const recoverRef = useRef<() => boolean>(() => false);
  /** next()/previous() for the audio listeners and the auto-skip timer, which outlive a render. */
  const stepRef = useRef<(dir: 1 | -1, move: Move) => boolean>(() => false);

  const setCurrent = useCallback((r: Release | null) => {
    currentRef.current = r;
    setCurrentState(r);
  }, []);

  const setHasAudio = useCallback((v: boolean) => {
    hasAudioRef.current = v;
    setHasAudioState(v);
  }, []);

  /** Re-derive QueueInfo from the refs; state only changes when something visible did. */
  const syncInfo = useCallback(() => {
    const info = queueInfo(queueRef.current, {
      shuffle: shuffleRef.current,
      forward: forwardRef.current,
      pool: Boolean(poolRef.current),
    });
    if (sameInfo(info, infoRef.current)) return;
    infoRef.current = info;
    setQueueInfo(info);
  }, []);

  const markMove = useCallback((m: Move) => {
    moveRef.current = m;
    setLastMove(m);
    setMoveSeq((n) => n + 1);
  }, []);

  /** A press by the listener ends any run of auto-skips. */
  const resetSkips = useCallback(() => {
    skipsRef.current = 0;
    if (skipTimerRef.current) clearTimeout(skipTimerRef.current);
    if (noteTimerRef.current) clearTimeout(noteTimerRef.current);
    skipTimerRef.current = null;
    noteTimerRef.current = null;
    setSkipNote(null);
  }, []);

  // Build the Web Audio graph once, on a user gesture. iOS requires the
  // AudioContext be created/resumed inside a gesture, so this is called
  // from play()/playDirect()/toggle().
  const ensureGraph = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return null;
    // Never build the Web Audio graph on touch/mobile: routing the <audio>
    // element through an AudioContext (which mobile keeps suspending) makes
    // playback unreliable. Mobile visuals use the time-based fallback instead.
    const isTouch =
      typeof window !== "undefined" &&
      ((window.matchMedia && window.matchMedia("(pointer: coarse)").matches) ||
        "ontouchstart" in window);
    if (isTouch) return null;
    if (!ctxRef.current) {
      try {
        const AC =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AC();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.45; // snappier, more in-sync with beats
        const source = ctx.createMediaElementSource(audio);
        source.connect(analyser);
        analyser.connect(ctx.destination);
        ctxRef.current = ctx;
        analyserRef.current = analyser;
        sourceRef.current = source;
      } catch {
        return null;
      }
    }
    if (ctxRef.current.state === "suspended") ctxRef.current.resume().catch(() => {});
    return analyserRef.current;
  }, []);

  const getAnalyser = useCallback(() => analyserRef.current, []);

  const getSound = useCallback((): Sound => {
    const engine = engineRef.current;
    // A connected service plays inside its own walls: how far in it is, and no more.
    if (engine) return { url: null, at: engine.position().at, running: engine.isPlaying(), lag: 0, analyser: null };
    const audio = audioRef.current;
    const url = urlRef.current;
    if (!audio || !url) return { url: null, at: 0, running: false, lag: 0, analyser: null };
    const ctx = ctxRef.current;
    return {
      url,
      at: audio.currentTime,
      // Data to play now, as well as permission: a stall is not music.
      running: !audio.paused && !audio.ended && audio.readyState > 2,
      lag: ctx ? ctx.outputLatency || ctx.baseLatency || 0 : 0,
      analyser: analyserRef.current,
    };
  }, []);

  // iOS/mobile audio unlock. Safari blocks a play() that isn't inside a user
  // gesture — and ours runs after an async preview fetch, which loses the
  // gesture. On the first touch we (a) resume the AudioContext and (b) prime
  // the <audio> element with a silent clip so later programmatic play() calls
  // are allowed. Runs once, and never touches src after that so it can't
  // interrupt real playback.
  const unlockedRef = useRef(false);
  /**
   * Somebody pressed pause. A play() still waiting for its data is rejected by
   * that, exactly as a cold element rejects one, and both start again after a
   * refusal: on a slow line pause was undone a moment later. Cleared whenever
   * something is asked to play.
   */
  const heldRef = useRef(false);
  const hold = useCallback(() => {
    heldRef.current = true;
    audioRef.current?.pause();
  }, []);
  /** Bumped whenever a real source is assigned, invalidating an in-flight prime. */
  const primeTokenRef = useRef(0);
  /** The request still being looked up: there is nothing to pause yet, only this to call off. */
  const lookingRef = useRef(0);
  /** A press that found no connection, to be carried out if there is one soon. */
  const parkedRef = useRef<{ reqId: number; at: number } | null>(null);
  /** A sound that was started and has not arrived, or has run dry. */
  const dryRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const flowing = useCallback(() => {
    dryRef.current.forEach(clearTimeout);
    dryRef.current = [];
  }, []);

  /**
   * Prime the <audio> element inside a real user gesture.
   *
   * Safari only allows a programmatic play() if the element has already played
   * once from a genuine user activation. Ours runs AFTER an async preview
   * fetch, which spends the activation — so without this every first play is
   * rejected and the user is told "Playback was blocked".
   *
   * Returns the play promise so callers can wait for it if they need to.
   */
  const unlockAudio = useCallback((): Promise<void> => {
    ctxRef.current?.resume?.().catch(() => {});
    const audio = audioRef.current;
    if (!audio || unlockedRef.current) return Promise.resolve();

    // Never prime over a real track. This assigned the silent clip
    // unconditionally, so every path that called it with a preview already
    // loaded — play()'s pre-check, playDirect's retry, the Retry button, and
    // the document-wide tap listener — replaced the preview it was meant to
    // rescue and then "resumed" silence. That is the "tap to retry does
    // nothing" failure. When a track is loaded, the gesture's job is simply to
    // let the caller play THAT element, which unlocks it in the same act.
    const loaded = audio.getAttribute("src");
    if (loaded && loaded !== SILENT_WAV) return Promise.resolve();

    // Priming is asynchronous, and play() assigns the REAL preview URL while
    // this promise is still pending. The teardown below must therefore never
    // touch an element that has moved on: clearing the src here deleted the
    // track we were about to play, so playback failed, and every later tap hit
    // a source-less element and did nothing at all.
    const token = ++primeTokenRef.current;
    audio.src = SILENT_WAV;
    return audio.play().then(
      () => {
        // Only NOW is the element genuinely activated. This flag used to be set
        // BEFORE the attempt, so a single failure permanently disabled
        // unlocking for the rest of the session — the guard `!unlockedRef
        // .current` then skipped every later gesture.
        unlockedRef.current = true;
        // Superseded: a real source was assigned while we were priming. Leave
        // it completely alone.
        if (primeTokenRef.current !== token) return;
        audio.pause();
        audio.currentTime = 0;
        audio.removeAttribute("src");
      },
      () => {
        // Leave unlockedRef false so the next gesture tries again.
      }
    );
  }, []);

  useEffect(() => {
    const onGesture = () => {
      void unlockAudio();
    };
    // Capture phase: a component calling stopPropagation() on pointerdown
    // would otherwise stop the unlock from ever running.
    const opts = { capture: true } as const;
    document.addEventListener("pointerdown", onGesture, opts);
    document.addEventListener("touchend", onGesture, opts);
    document.addEventListener("keydown", onGesture, opts);
    return () => {
      document.removeEventListener("pointerdown", onGesture, opts);
      document.removeEventListener("touchend", onGesture, opts);
      document.removeEventListener("keydown", onGesture, opts);
    };
  }, [unlockAudio]);

  useEffect(() => {
    const audio = new Audio();
    audio.crossOrigin = "anonymous";
    audio.preload = "auto";
    audio.loop = true; // previews loop by default so the visuals never stop
    // Safari (esp. iOS): must play inline, not fullscreen.
    audio.setAttribute("playsinline", "");
    audio.setAttribute("webkit-playsinline", "");
    audioRef.current = audio;

    // The unlock's silent prime plays and pauses the element. Those events are
    // not the listener's music: letting them flip `playing` re-rendered every
    // tile five times on the first click anywhere on the page.
    const priming = () => {
      const src = audio.getAttribute("src");
      return !src || src === SILENT_WAV;
    };

    const onTime = () => tickRef.current(audio.currentTime || 0, audio.duration || 0);
    tickRef.current = (at, length) => {
      // Count a listen once a few seconds have really played: for everyone on
      // the bus (quests), and in the listen history for signed-in users (it
      // feeds the taste engine). It used to be logged as soon as the source
      // was assigned — before play() had even been attempted — so blocked,
      // dead and immediately-skipped previews all counted as taste.
      const pending = takeCountedListen(pendingListenRef, at);
      if (pending) {
        currentUserId()
          .then((uid) => {
            if (uid) void recordListen(uid, pending);
          })
          .catch(() => {});
      }
      setElapsed(at);
      if (length) {
        setDuration(length);
        setProgress(at / length);
      }
    };
    const onEnd = () => endRef.current();
    endRef.current = () => {
      setPlaying(false);
      setProgress(0);
      // Shuffle or CONT: advance (§5.2). With nothing next it simply stops at
      // the end; in LOOP the element loops and never gets here. A new run of
      // auto-skips starts from zero.
      if (advanceOnEnd(modeRef.current, shuffleRef.current)) {
        skipsRef.current = 0;
        const { source } = queueRef.current ?? {};
        if (!stepRef.current(1, "auto") && source) emit("pulsar-queue-end", { source });
      }
    };
    const onPlay = () => {
      if (priming()) return;
      setPlaying(true);
      setStarting(null);
      // Whatever started it, a playing track has no business sitting under a
      // "didn't load — retry" line.
      setError(null);
      mediaSessionModule?.setMediaPosition(audio);
    };
    // `play` is the press; `playing` is the sound. In between, and whenever it
    // runs dry, the browser waits for as long as the connection does: the
    // record turned in silence with nothing to say why.
    const onWaiting = () => {
      if (priming() || engineRef.current || audio.paused) return;
      flowing();
      const reqId = reqIdRef.current;
      const still = () => reqId === reqIdRef.current && !audio.paused;
      dryRef.current = [
        setTimeout(() => still() && setLoading(true), BUFFER_GRACE_MS),
        setTimeout(() => {
          if (!still()) return;
          // Whatever is still waiting on this play() must not press it again.
          reqIdRef.current++;
          audio.pause();
          audio.removeAttribute("src");
          audio.load();
          urlRef.current = null;
          failed(sayMiss("lost"));
        }, WAIT.lookup),
      ];
    };
    const onPlaying = () => {
      if (priming() || engineRef.current) return;
      flowing();
      setLoading(false);
    };
    const onPause = () => {
      // The preview giving way to a service's song is not a pause.
      if (priming() || engineRef.current) return;
      if (dryRef.current.length) {
        flowing();
        // The lookup's own spinner is not this one's to take down.
        if (hasAudioRef.current) setLoading(false);
      }
      setPlaying(false);
      // A pause of the loaded track ends a start; the lookup's own pause of
      // the outgoing one (nothing loaded yet) doesn't.
      if (hasAudioRef.current) setStarting(null);
      mediaSessionModule?.setMediaPosition(audio);
    };
    // Lock-screen position: on these events only, never on timeupdate.
    const onPosition = () => {
      if (!priming()) mediaSessionModule?.setMediaPosition(audio);
    };
    // Surface load/decode failures instead of failing silently. The audio
    // element's `error` event fires when the (proxied) MP3 502s or is
    // truncated — a top cause of "sometimes music doesn't play".
    const onError = () => failed(isOffline() ? sayMiss("lost") : "Couldn’t load this preview");
    const failed = (message: string) => {
      if (reqIdRef.current === 0 || engineRef.current) return;
      flowing();
      if (recoverRef.current()) return;
      setError(message);
      setHasAudio(false);
      setPlaying(false);
      setStarting(null);
      setLoading(false);
    };

    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("ended", onEnd);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("waiting", onWaiting);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("error", onError);
    audio.addEventListener("loadedmetadata", onPosition);
    audio.addEventListener("seeked", onPosition);
    audio.addEventListener("ratechange", onPosition);
    return () => {
      audio.pause();
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("ended", onEnd);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("waiting", onWaiting);
      audio.removeEventListener("playing", onPlaying);
      flowing();
      audio.removeEventListener("error", onError);
      audio.removeEventListener("loadedmetadata", onPosition);
      audio.removeEventListener("seeked", onPosition);
      audio.removeEventListener("ratechange", onPosition);
    };
  }, [flowing, setHasAudio]);

  /** Hand the speakers back to the <audio> element. */
  const leaveService = useCallback(() => {
    engineRef.current?.stop();
    engineRef.current = null;
    setService(null);
  }, []);

  /**
   * Play a specific, already-resolved preview URL — playDirect's body, now
   * also next()/previous() whenever the URL is known (album tracks, the
   * preview cache): src is assigned and play() called synchronously, inside
   * the gesture or Media Session handler that asked, which iOS allows.
   */
  const playUrl = useCallback(
    (display: Release, previewUrl: string, record: Release | null) => {
      const audio = audioRef.current;
      if (!audio) return;
      // Supersede guard: an async play() flow in flight (play()'s fetch →
      // prime → play chain) must not clobber this direct assignment. Bumping
      // the shared request id invalidates any stale continuation, and the
      // lookup itself is aborted.
      const reqId = ++reqIdRef.current;
      heldRef.current = false;
      parkedRef.current = null;
      abortRef.current?.abort();
      abortRef.current = null;
      flowing();
      leaveService();
      setCurrent(display);
      setStarting(display.id);
      recordRef.current = record;
      urlRef.current = previewUrl;
      keptRef.current = true;
      setLoading(false);
      setHasAudio(true);
      setProgress(0);
      setElapsed(0);
      setError(null);
      audio.src = previewUrl;
      audio.load();
      primeTokenRef.current++;
      pendingListenRef.current = { played: display, record };
      // playDirect is called with an already-resolved URL, so there's no fetch
      // in the way — but the element may still never have been primed if this
      // is the listener's first interaction with audio.
      audio.play().catch(async () => {
        // Superseded by a newer press (its new src aborted this play): leave
        // the element to that one.
        if (reqId !== reqIdRef.current || heldRef.current) return;
        await unlockAudio();
        if (reqId !== reqIdRef.current || heldRef.current) return;
        await audio.play().catch((err) => {
          // A sound that didn't load is the error event's to deal with.
          if (reqId !== reqIdRef.current || heldRef.current || audio.error) return;
          setError(describePlayFailure(audio, err));
          setPlaying(false);
          setStarting(null);
        });
      });
    },
    [flowing, leaveService, setCurrent, setHasAudio, unlockAudio]
  );

  /**
   * A next/previous landed on a record with no preview: keep going the same
   * way after a beat, at most MAX_AUTO_SKIPS times in a row. Returns false
   * when it won't (a tap, the cap reached, or no connection to skip with) so
   * the caller shows the error.
   */
  const autoSkip = useCallback((reqId: number, why: Miss): boolean => {
    const move = moveRef.current;
    // With no connection the next one will be no better, nor the one after.
    if (why === "lost" && isOffline()) return false;
    if (!shouldAutoSkip(move, skipsRef.current)) return false;
    skipsRef.current += 1;
    setSkipNote(`${why === "none" ? "No preview" : "Didn’t load"} — skipped ${skipsRef.current}`);
    if (noteTimerRef.current) clearTimeout(noteTimerRef.current);
    noteTimerRef.current = null;
    const dir = move === "prev" ? -1 : 1;
    skipTimerRef.current = setTimeout(() => {
      skipTimerRef.current = null;
      if (reqId !== reqIdRef.current) return; // something else was pressed
      const moved = stepRef.current(dir, dir === 1 ? "next" : "prev");
      if (!moved) setError(sayMiss(why));
      noteTimerRef.current = setTimeout(() => setSkipNote(null), SKIP_NOTE_MS);
    }, AUTO_SKIP_DELAY_MS);
    return true;
  }, []);

  /** Look the preview up, then play it: play()'s original fetch → prime → play chain. */
  const lookup = useCallback(
    async (release: Release, record: Release | null, unlocking: Promise<void> | null, afresh = false) => {
      const audio = audioRef.current;
      if (!audio) return;
      const reqId = ++reqIdRef.current;
      lookingRef.current = reqId;
      heldRef.current = false;
      parkedRef.current = null;
      flowing();
      leaveService();
      setCurrent(release);
      setStarting(release.id);
      recordRef.current = record;
      urlRef.current = null;
      keptRef.current = false;
      setLoading(true);
      setHasAudio(false);
      setProgress(0);
      setElapsed(0);
      setError(null);
      audio.pause();
      // Rapid presses: the newest lookup wins, and the ones it replaces stop.
      abortRef.current?.abort();
      const ctl = new AbortController();
      abortRef.current = ctl;
      // Long enough for the slowest honest answer, and then it says so.
      const given = new Promise<null>((r) => ctl.signal.addEventListener("abort", () => r(null), { once: true }));
      const patience = setTimeout(() => ctl.abort(), WAIT.lookup);
      let why: Miss = "lost";

      try {
        // The up-next prefetch for this very record may still be in flight (⏭
        // pressed before it landed): join it rather than ask a second time.
        const joined = pendingPreview(release.id);
        let previewUrl: string | null | undefined;
        if (joined) previewUrl = await Promise.race([joined, given]);
        if (reqId !== reqIdRef.current) return; // superseded
        // Joined to nothing is not an answer: it may only have been lost.
        if (!previewUrl) {
          const res = await fetch(previewLookupUrl(release), { signal: ctl.signal, ...(afresh ? { cache: "reload" as const } : {}) });
          if (reqId !== reqIdRef.current) return;
          // 404 is an answer. Anything else is not having got one.
          if (res.status === 404) why = "none";
          if (!res.ok) throw new Error("no preview");
          const found = await res.json();
          previewUrl = found.previewUrl;
          heard(release.id, found);
          if (!previewUrl) why = "none";
        }
        clearTimeout(patience);
        if (reqId !== reqIdRef.current) return;
        if (!previewUrl) throw new Error("no preview");
        lookingRef.current = 0;
        cachePreview(release.id, previewUrl);
        // The album's own copy of the address was dead, or this would not have
        // been asked for: it gets the new one.
        const q = queueRef.current;
        const i = q?.urls ? indexOfId(q.items, release.id) : -1;
        if (q?.urls && i >= 0 && q.urls[i]) queueRef.current = { ...q, urls: q.urls.map((u, k) => (k === i ? previewUrl! : u)) };
        audio.src = previewUrl;
        audio.load();
        // A prime started before this fetch is still pending; stop its teardown
        // from clearing what we just assigned.
        primeTokenRef.current++;
        urlRef.current = previewUrl;
        setHasAudio(true);
        // The listen is logged once playback has actually run (see onTime).
        pendingListenRef.current = { played: release, record };
        // Make sure the priming play() has finished before we start the real
        // one — two concurrent play() calls on the same element make Safari
        // reject both. A bare 140ms sleep used to stand in for this and lost
        // the race whenever the silent clip took longer.
        if (unlocking) await unlocking.catch(() => {});
        if (reqId !== reqIdRef.current) return;

        try {
          await audio.play();
        } catch {
          // One retry: on a cold element the src may not be ready on the first
          // attempt even when permission is fine.
          await new Promise((r) => setTimeout(r, 140));
          if (reqId !== reqIdRef.current || heldRef.current) return;
          await audio.play().catch((err) => {
            if (reqId === reqIdRef.current && !heldRef.current && !audio.error) {
              setError(describePlayFailure(audio, err));
              setPlaying(false);
              setStarting(null);
            }
          });
        }
      } catch {
        if (reqId === reqIdRef.current) {
          setHasAudio(false);
          setPlaying(false);
          setStarting(null);
          if (!autoSkip(reqId, why)) {
            setError(sayMiss(why));
            if (why === "lost" && isOffline()) parkedRef.current = { reqId, at: Date.now() };
          }
        }
      } finally {
        clearTimeout(patience);
        if (lookingRef.current === reqId) lookingRef.current = 0;
        if (reqId === reqIdRef.current) setLoading(false);
      }
    },
    [autoSkip, flowing, leaveService, setCurrent, setHasAudio]
  );

  /** Call off a lookup that is taking too long. The record stays, ready to be asked for again. */
  const callOff = useCallback(() => {
    if (!lookingRef.current || lookingRef.current !== reqIdRef.current) return;
    lookingRef.current = 0;
    reqIdRef.current++;
    abortRef.current?.abort();
    abortRef.current = null;
    resetSkips();
    leaveService();
    setLoading(false);
    setPlaying(false);
    setStarting(null);
  }, [leaveService, resetSkips]);

  // Out of the tunnel: what was pressed in it plays.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const back = () => {
      const parked = parkedRef.current;
      if (!parked || Date.now() - parked.at > PARKED_MS) return;
      // The browser says so a moment before anything can be reached.
      clearTimeout(t);
      t = setTimeout(() => {
        if (parkedRef.current !== parked || parked.reqId !== reqIdRef.current || !currentRef.current) return;
        void lookup(currentRef.current, recordRef.current, null);
      }, 700);
    };
    window.addEventListener("online", back);
    return () => {
      clearTimeout(t);
      window.removeEventListener("online", back);
    };
  }, [lookup]);

  // A preview that won't load. One kept from earlier has most likely run out
  // (Deezer signs its addresses for a few minutes), and used to fail the same
  // way on every retry: forget it and ask again, once. A new one that fails is
  // a record with no preview, and next/previous pass over it like any other.
  useEffect(() => {
    recoverRef.current = () => {
      const release = currentRef.current;
      if (!release) return false;
      forgetPreview(release.id);
      const kept = keptRef.current;
      keptRef.current = false;
      if (kept) {
        void lookup(release, recordRef.current, null, true);
        return true;
      }
      if (!autoSkip(reqIdRef.current, "lost")) return false;
      setHasAudio(false);
      setPlaying(false);
      setStarting(null);
      setLoading(false);
      return true;
    };
  }, [autoSkip, lookup, setHasAudio]);

  const setMode = useCallback(
    (m: PlayMode) => {
      modeRef.current = m;
      setModeState(m);
      const audio = audioRef.current;
      if (audio) audio.loop = loopAudio(m, shuffleRef.current);
      syncInfo();
    },
    [syncInfo]
  );

  /**
   * Play the whole song from the connected service, or `preview` when there is
   * no service, or it doesn't have the song. The outgoing sound stops at once,
   * and the bar shows the new song while the service is asked for it.
   */
  const viaService = useCallback(
    (release: Release, record: Release | null, at: number, preview: () => void): boolean => {
      const id = listeningWith();
      if (!id) return false;
      // Still inside the tap: let whichever player ends up with the song make
      // a sound once it has been found.
      const unlocking = unlockAudio();
      const reqId = ++reqIdRef.current;
      lookingRef.current = reqId;
      parkedRef.current = null;
      abortRef.current?.abort();
      const ctl = new AbortController();
      abortRef.current = ctl;
      const outgoing = engineRef.current;
      outgoing?.unlock?.();
      outgoing?.pause();
      pendingListenRef.current = null;
      setCurrent(release);
      setStarting(release.id);
      recordRef.current = record;
      urlRef.current = null;
      setLoading(true);
      setHasAudio(false);
      setPlaying(false);
      setProgress(0);
      setElapsed(at);
      setDuration(0);
      setError(null);
      const live = () => reqId === reqIdRef.current;
      void (async () => {
        try {
          const services = await loadServices();
          const engine = services.engineFor(id);
          engine.unlock?.();
          engine.events = {
            playing: (on) => {
              if (engineRef.current !== engine) return;
              setPlaying(on);
              if (!on) return;
              setStarting(null);
              setError(null);
            },
            ended: () => {
              if (engineRef.current !== engine) return;
              if (advanceOnEnd(modeRef.current, shuffleRef.current)) endRef.current();
              else {
                engine.seek(0);
                engine.play();
              }
            },
            failed: (message) => {
              if (engineRef.current !== engine) return;
              setError(message);
              setPlaying(false);
              setStarting(null);
            },
          };
          await unlocking.catch(() => {});
          if (!live()) return;
          audioRef.current?.pause();
          engineRef.current = engine;
          let late: ReturnType<typeof setTimeout> | undefined;
          const found = await Promise.race([
            engine.start(release, at, ctl.signal),
            new Promise<never>((_, no) => (late = setTimeout(() => no(new Error("The service didn't answer.")), WAIT.lookup))),
          ]).finally(() => clearTimeout(late));
          if (!live()) return;
          if (!found) {
            preview();
            setSkipNote(`Not on ${serviceLabel(id)}. Playing a preview`);
            if (noteTimerRef.current) clearTimeout(noteTimerRef.current);
            noteTimerRef.current = setTimeout(() => setSkipNote(null), SKIP_NOTE_MS);
            return;
          }
          // A preview loops because it is thirty seconds long. A whole song
          // going round again is only right when it was asked for.
          if (!modePickedRef.current) setMode("cont");
          setService(id);
          lookingRef.current = 0;
          setHasAudio(true);
          setLoading(false);
          setPlaying(engine.isPlaying());
          setStarting(null);
          pendingListenRef.current = { played: release, record };
        } catch (e) {
          if (!live() || ctl.signal.aborted) return;
          const { message, signIn } = (await loadServices().catch(() => null))?.explain(e) ?? { message: "", signIn: false };
          if (!live()) return;
          // The service can't be used: say why once, where it can be put right,
          // and carry on with previews rather than fail on every song.
          preview();
          if (!message) return;
          if (signIn || /Premium|protected audio/.test(message)) setConnect({ service: null, status: "off", problem: message });
          request("pulsar-toast", message);
        }
      })();
      return true;
    },
    [setCurrent, setHasAudio, setMode, unlockAudio]
  );

  /** Start an entry: synchronously when its URL is known (queue or cache), else via the lookup. */
  const load = useCallback(
    (t: Entry) => {
      const preview = () => {
        const known = t.url ?? getCachedPreview(t.release.id);
        if (known) playUrl(t.release, known, t.record);
        else void lookup(t.release, t.record, unlockedRef.current ? null : unlockAudio());
      };
      if (!viaService(t.release, t.record, 0, preview)) preview();
    },
    [lookup, playUrl, unlockAudio, viaService]
  );

  /**
   * play(r) with no explicit queue picks its source (§5.1), first match wins:
   * the current record keeps its queue; the grid's list adopts it; the current
   * queue moves its cursor; otherwise a single.
   */
  const adopt = useCallback((release: Release): Queue => {
    const q = queueRef.current;
    if (q && currentRef.current?.id === release.id) return q;
    const ctx = contextRef.current?.() ?? null;
    if (ctx) {
      const i = indexOfId(ctx.items, release.id);
      if (i >= 0) return makeQueue(ctx, i, shuffleRef.current);
    }
    if (q) {
      const i = indexOfId(q.items, release.id);
      if (i >= 0) return moveTo(q, i);
    }
    return makeQueue({ source: "single", label: SINGLE_LABEL, items: [release] }, 0, shuffleRef.current);
  }, []);

  /**
   * A play that isn't next/previous (a "jump"): install the queue — explicit,
   * or adopted — record the outgoing track in history and clear the forward
   * stack. Returns the queue.
   */
  const beginJump = useCallback(
    (release: Release, o?: PlayOptions): Queue => {
      let q: Queue | null = null;
      if (o?.queue) {
        if (o.queue.mode) setMode(o.queue.mode);
        const i = o.index ?? indexOfId(o.queue.items, release.id);
        if (i >= 0 && o.queue.items[i]?.id === release.id) q = makeQueue(o.queue, i, shuffleRef.current);
      }
      q ??= adopt(release);
      // What they had asked for next is still next, whatever they put on meanwhile.
      q = carry(queueRef.current, q);
      const cur = currentRef.current;
      if (cur && cur.id !== release.id) {
        historyRef.current = pushCapped(historyRef.current, {
          release: cur,
          url: urlRef.current,
          record: recordRef.current,
          queue: queueRef.current,
        });
      }
      forwardRef.current = [];
      resetSkips();
      queueRef.current = q;
      markMove("jump");
      return q;
    },
    [adopt, markMove, resetSkips, setMode]
  );

  /** How much of what is on has played, 0 to 1. Null when it had nothing to play. */
  const farIn = useCallback((): number | null => {
    if (skipsRef.current > 0) return null;
    const engine = engineRef.current;
    const audio = audioRef.current;
    if (!hasAudioRef.current || !audio) return 0;
    const { at, duration } = engine ? engine.position() : audio.currentTime ? { at: audio.currentTime, duration: audio.duration } : { at: 0, duration: 0 };
    return duration > 0 ? Math.min(1, at / duration) : 0;
  }, []);

  /** ⏭ / auto-advance. Returns whether it moved. */
  const advance = useCallback(
    (move: Move): boolean => {
      const q = queueRef.current;
      const cur = currentRef.current;
      if (!q || !cur) return false;
      const c = { shuffle: shuffleRef.current, forward: forwardRef.current.length, pool: Boolean(poolRef.current) };
      let plan = planNext(q, c);
      let target: Entry | null = null;
      if (plan?.kind === "forward") {
        const f = forwardRef.current;
        target = f[f.length - 1];
        forwardRef.current = f.slice(0, -1);
        // The queue it played in comes back with it, wherever that was.
        queueRef.current = restoreQueue(target, q, shuffleRef.current);
      } else if (plan?.kind === "pool") {
        const pick = poolRef.current?.(cur) ?? null;
        if (pick) {
          const nq = adopt(pick);
          queueRef.current = nq;
          target = { release: pick, url: null, record: recordFor(pick, nq) };
        } else {
          plan = planNext(q, { ...c, pool: false });
        }
      }
      if (!target && plan && (plan.kind === "order" || plan.kind === "list" || plan.kind === "parent")) {
        const nq = plan.queue;
        const item = nq.items[nq.index];
        queueRef.current = nq;
        target = { release: item, url: urlAt(nq, nq.index) ?? null, record: recordFor(item, nq) };
      }
      if (!target) return false;
      historyRef.current = pushCapped(historyRef.current, {
        release: cur,
        url: urlRef.current,
        record: recordRef.current,
        queue: q,
      });
      const far = move === "auto" ? 1 : farIn();
      markMove(move);
      load(target);
      syncInfo();
      emit("pulsar-track-skip", { from: cur, to: target.release, dir: 1, source: queueRef.current!.source, far });
      return true;
    },
    [adopt, farIn, load, markMove, syncInfo]
  );

  /** ⏮. Returns whether it moved to another record (a restart is not a move). */
  const back = useCallback((): boolean => {
    const q = queueRef.current;
    const cur = currentRef.current;
    const audio = audioRef.current;
    if (!q || !cur || !audio) return false;
    // Read from the element at press time — but only when it holds THIS
    // record: during a lookup (or after a miss) it still has the previous
    // record's src and position, which must not turn ⏮ into a restart.
    const engine = engineRef.current;
    const loaded = hasAudioRef.current && (urlRef.current !== null || engine !== null);
    const plan = planPrevious(q, {
      currentTime: !loaded ? 0 : engine ? engine.position().at : audio.currentTime || 0,
      shuffle: shuffleRef.current,
      history: historyRef.current.length,
    });
    if (plan.kind === "restart") {
      if (loaded && engine) engine.seek(0);
      else if (loaded) audio.currentTime = 0;
      setProgress(0);
      setElapsed(0);
      markMove("restart");
      return false;
    }
    const outgoing: Entry = { release: cur, url: urlRef.current, record: recordRef.current, queue: q };
    let target: Entry;
    if (plan.kind === "history") {
      const h = historyRef.current;
      target = h[h.length - 1];
      historyRef.current = h.slice(0, -1);
      forwardRef.current = pushCapped(forwardRef.current, outgoing);
      // Back into the queue it played in: a crate record after a grid tap, a
      // grid record after a taste-pool pick from outside the list.
      queueRef.current = carry(q, restoreQueue(target, q, shuffleRef.current));
    } else {
      const nq = plan.queue;
      const item = nq.items[nq.index];
      historyRef.current = pushCapped(historyRef.current, outgoing);
      queueRef.current = nq;
      target = { release: item, url: urlAt(nq, nq.index) ?? null, record: recordFor(item, nq) };
    }
    const far = farIn();
    markMove("prev");
    load(target);
    syncInfo();
    emit("pulsar-track-skip", { from: cur, to: target.release, dir: -1, source: queueRef.current!.source, far });
    return true;
  }, [farIn, load, markMove, syncInfo]);

  useEffect(() => {
    stepRef.current = (dir, move) => (dir === 1 ? advance(move) : back());
  }, [advance, back]);

  const play = useCallback(
    async (release: Release, o?: PlayOptions) => {
      const audio = audioRef.current;
      if (!audio) return;
      // NOTE: we deliberately do NOT route through Web Audio here. Playback is
      // the plain <audio> element so it's reliable on mobile Chrome/Safari (a
      // suspended AudioContext would otherwise play silently). The analyser
      // graph is built lazily, on desktop, only when the visualiser opens.
      if (ctxRef.current?.state === "suspended") ctxRef.current.resume().catch(() => {});

      // Same track → just toggle (and keep its queue). Track displays carry a
      // unique id (`${albumId}#${trackNumber}`), so id equality is exact
      // identity — an album play after a track play correctly switches instead
      // of collapsing into a pause toggle. An explicit queue is always a fresh
      // start.
      const sameTrack = !o?.queue && currentRef.current?.id === release.id && hasAudioRef.current;

      let record: Release | null = null;
      if (!sameTrack) {
        const q = beginJump(release, o);
        record = recordFor(release, q);
        // A known URL (an album track's, or a cached lookup) plays right here,
        // synchronously, inside the gesture.
        const queued = q.items[q.index]?.id === release.id ? urlAt(q, q.index) : undefined;
        const known = typeof queued === "string" ? queued : getCachedPreview(release.id);
        syncInfo();
        const preview = () => (known ? playUrl(release, known, record) : void lookup(release, record, null));
        if (viaService(release, record, o?.at ?? 0, preview)) return;
        if (known) {
          playUrl(release, known, record);
          return;
        }
      }

      // Prime the element NOW, synchronously, while we still hold the user
      // activation from the tap that called this. Everything below awaits a
      // network round-trip for the preview URL, and by the time that resolves
      // the activation is spent — which is precisely why playback was being
      // blocked. The document-level listener usually gets here first, but this
      // covers the case where it didn't, or where its attempt failed.
      const unlocking = unlockedRef.current ? null : unlockAudio();

      if (sameTrack) {
        const engine = engineRef.current;
        if (engine) {
          if (engine.isPlaying()) engine.pause();
          else engine.play();
          return;
        }
        if (audio.paused) {
          heldRef.current = false;
          // This is also where the Retry button lands. It used to swallow the
          // rejection, so a failed retry changed nothing on screen, and a
          // successful one left the error pinned under a playing track.
          audio.play().then(
            () => setError(null),
            (err) => {
              if (heldRef.current) return;
              setError(describePlayFailure(audio, err));
              setPlaying(false);
            }
          );
        } else hold();
        return;
      }

      await lookup(release, record, unlocking);
    },
    [beginJump, hold, lookup, playUrl, syncInfo, unlockAudio, viaService]
  );

  const playAt = useCallback(
    (release: Release, seconds: number): boolean => {
      if (!listeningWith()) return false;
      const engine = engineRef.current;
      if (engine && currentRef.current?.id === release.id && hasAudioRef.current) {
        engine.seek(seconds);
        engine.play();
        return true;
      }
      const q = beginJump(release);
      const record = recordFor(release, q);
      syncInfo();
      return viaService(release, record, seconds, () => void lookup(release, record, null));
    },
    [beginJump, lookup, syncInfo, viaService]
  );

  // Play a specific, already-resolved preview URL (e.g. an album track).
  const playDirect = useCallback(
    (display: Release, previewUrl: string, o?: PlayOptions | Release) => {
      if (!audioRef.current) return;
      // The tracklist's original call names the record as the third argument.
      const named = o && "id" in o ? (o as Release) : null;
      const q = beginJump(display, named ? undefined : (o as PlayOptions | undefined));
      const record = named ?? recordFor(display, q);
      const preview = () => playUrl(display, previewUrl, record);
      if (!viaService(display, record, 0, preview)) preview();
      syncInfo();
    },
    [beginJump, playUrl, syncInfo, viaService]
  );

  /**
   * Play a list from `index`: an album, a crate, the Selector's results, a
   * sample chain, a quest. An album with no parent continues into the grid's
   * list after it, when the grid has it.
   */
  const playFrom = useCallback(
    (init: QueueInit, index: number, at?: number) => {
      if (!audioRef.current) return;
      const item = init.items[index];
      if (!item) return;
      let q = init;
      if (init.source === "album" && !init.parent) {
        const ctx = contextRef.current?.() ?? null;
        const at = ctx ? indexOfId(ctx.items, baseId(item.id)) : -1;
        if (ctx && at >= 0) q = { ...init, parent: { source: ctx.source, label: ctx.label, items: ctx.items, index: at } };
      }
      const queued = q.urls?.[index];
      if (typeof queued === "string") playDirect(item, queued, { queue: q, index });
      else void play(item, { queue: q, index, at });
    },
    [play, playDirect]
  );

  const keepOn = useCallback(
    (init: QueueInit, only?: QueueSource): boolean => {
      const cur = currentRef.current;
      if (!cur || (only && queueRef.current?.source !== only)) return false;
      const joined = rejoin(queueRef.current, init, cur, shuffleRef.current);
      if (!joined) return false;
      if (init.mode && init.mode !== modeRef.current) setMode(init.mode);
      queueRef.current = joined;
      forwardRef.current = [];
      syncInfo();
      return true;
    },
    [setMode, syncInfo]
  );

  /* The list of what is coming, and a hand in it (lib/queue: askNext, upcoming, drop). */
  const coming = useCallback(
    (most?: number) => upcoming(queueRef.current, { shuffle: shuffleRef.current, forward: forwardRef.current, pool: Boolean(poolRef.current) }, most),
    []
  );

  const playNext = useCallback(
    (release: Release): "playing" | "next" | "on" => {
      const q = queueRef.current;
      const cur = currentRef.current;
      if (!q || !cur) {
        void play(release);
        return "playing";
      }
      if (cur.id === release.id) return "on";
      queueRef.current = askNext(q, release);
      // On its own it went round and round: now there is something to go on to.
      if (!modePickedRef.current && modeRef.current !== "cont") setMode("cont");
      syncInfo();
      return "next";
    },
    [play, setMode, syncInfo]
  );

  const skipTo = useCallback(
    (u: Upcoming) => {
      const cur = currentRef.current;
      const q = queueRef.current;
      if (!cur || !q) return;
      resetSkips();
      historyRef.current = pushCapped(historyRef.current, { release: cur, url: urlRef.current, record: recordRef.current, queue: q });
      forwardRef.current = forwardRef.current.slice(0, u.forward);
      queueRef.current = u.queue;
      const far = farIn();
      markMove("next");
      load({ release: u.release, url: urlAt(u.queue, u.queue.index) ?? null, record: recordFor(u.release, u.queue) });
      syncInfo();
      emit("pulsar-track-skip", { from: cur, to: u.release, dir: 1, source: u.queue.source, far });
    },
    [farIn, load, markMove, resetSkips, syncInfo]
  );

  const dropNext = useCallback(
    (u: Upcoming) => {
      const q = queueRef.current;
      if (!q) return;
      const stack = forwardRef.current;
      const again = stack[u.forward];
      // Its place on the forward stack, if that is where it was coming from.
      if (again?.release === u.release) forwardRef.current = stack.filter((_, i) => i !== u.forward);
      queueRef.current = again?.release === u.release ? { ...q, edits: (q.edits ?? 0) + 1 } : drop(q, u);
      syncInfo();
    },
    [syncInfo]
  );

  const next = useCallback(() => {
    resetSkips();
    advance("next");
  }, [advance, resetSkips]);

  const previous = useCallback(() => {
    resetSkips();
    back();
  }, [back, resetSkips]);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    // Nothing to pause yet, and somebody has had enough of waiting for it.
    if (!hasAudioRef.current) return callOff();
    const engine = engineRef.current;
    if (engine) {
      if (engine.isPlaying()) engine.pause();
      else {
        engine.unlock?.();
        engine.play();
      }
      return;
    }
    if (ctxRef.current?.state === "suspended") ctxRef.current.resume().catch(() => {});
    if (!audio.paused) return hold();
    heldRef.current = false;
    // This tap IS a user activation, so prime first if we never managed to —
    // that is exactly the state someone is in when they've been told to tap
    // play again.
    void unlockAudio().then(() => {
      audio.play().then(
        () => setError(null),
        (err) => {
          // Pressed again before it had anything to play.
          if (heldRef.current) return;
          // Never swallow this. Swallowing it is why tapping again appeared to
          // do nothing whatsoever: the element had no source, play() rejected,
          // and the failure went into an empty catch.
          setError(describePlayFailure(audio, err));
          setPlaying(false);
        }
      );
    });
  }, [callOff, hasAudioRef, hold, unlockAudio]);

  // Shuffle: when ON, previews stop looping so "ended" can advance; a bounded
  // list gets a fixed permutation (current first). Turning it OFF resumes the
  // list at the cursor.
  const toggleShuffle = useCallback(() => {
    const on = !shuffleRef.current;
    shuffleRef.current = on;
    setShuffle(on);
    const audio = audioRef.current;
    if (audio) audio.loop = loopAudio(modeRef.current, on);
    if (queueRef.current) queueRef.current = withShuffle(queueRef.current, on);
    forwardRef.current = [];
    syncInfo();
  }, [syncInfo]);

  const setContextProvider = useCallback((fn: (() => QueueInit | null) | null) => {
    contextRef.current = fn;
  }, []);

  const setShufflePool = useCallback(
    (fn: ((current: Release | null) => Release | null) | null) => {
      const had = Boolean(poolRef.current);
      poolRef.current = fn;
      // Only whether one exists is visible (⏭ in a grid shuffle). Deferred:
      // a consumer that re-registers in an effect (cleanup null, then fn, in
      // one commit) must see no change — syncing each step would publish a
      // fresh QueueInfo, re-render it, and re-run its effect forever.
      if (had !== Boolean(fn)) queueMicrotask(syncInfo);
    },
    [syncInfo]
  );

  const stop = useCallback(() => {
    // Supersede any play() still waiting on its preview lookup. Without this,
    // closing the player during the spinner let the fetch land afterwards and
    // start audio with no transport on screen — nothing to pause it with short
    // of reloading the page.
    reqIdRef.current++;
    primeTokenRef.current++;
    pendingListenRef.current = null;
    parkedRef.current = null;
    flowing();
    abortRef.current?.abort();
    abortRef.current = null;
    resetSkips();
    leaveService();
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
      audio.removeAttribute("src");
      audio.load();
    }
    setCurrent(null);
    setStarting(null);
    recordRef.current = null;
    urlRef.current = null;
    setPlaying(false);
    setLoading(false);
    setHasAudio(false);
    setProgress(0);
    setError(null);
    // The queue, history, forward stack and Media Session go with it.
    queueRef.current = null;
    historyRef.current = [];
    forwardRef.current = [];
    moveRef.current = null;
    setLastMove(null);
    syncInfo();
    mediaSessionModule?.clearMediaSession();
  }, [flowing, leaveService, resetSkips, setCurrent, setHasAudio, syncInfo]);

  const seek = useCallback((fraction: number) => {
    const engine = engineRef.current;
    if (engine) {
      const { duration: length } = engine.position();
      if (!length) return;
      const to = Math.max(0, Math.min(1, fraction)) * length;
      engine.seek(to);
      setElapsed(to);
      setProgress(to / length);
      return;
    }
    const audio = audioRef.current;
    if (audio && audio.duration) {
      audio.currentTime = Math.max(0, Math.min(1, fraction)) * audio.duration;
    }
  }, []);

  // Tiles read "is this one playing?" from the per-id store, published once
  // the change is committed and before paint, so the tile ring and the bar
  // change in the same frame.
  //
  // A tile shows the press, not the plumbing. The record a press just started
  // reads as playing until the element answers (the outgoing track's pause, the
  // gap before `play` fires), and a preview lookup shows as loading only once
  // it outlasts LOADING_GRACE_MS. Most land well inside it, so a skip — even
  // one that has to look its preview up — re-renders the old tile and the new
  // one, once each (§3), and a slow one still gets its spinner.
  useLayoutEffect(() => {
    const id = current?.id ?? null;
    const on = playing || (id !== null && starting === id);
    if (!loading) {
      loadingSinceRef.current = null;
      publishTrack({ id, playing: on, loading: false });
      return;
    }
    const now = performance.now();
    let since = loadingSinceRef.current;
    if (!since || since.id !== id) since = loadingSinceRef.current = { id, at: now };
    const left = LOADING_GRACE_MS - (now - since.at);
    publishTrack({ id, playing: on, loading: left <= 0 });
    if (left <= 0) return;
    const t = setTimeout(() => publishTrack({ id, playing: on, loading: true }), left);
    return () => clearTimeout(t);
  }, [current, playing, loading, starting]);
  useLayoutEffect(() => () => publishTrack({ id: null, playing: false, loading: false }), []);

  // Media Session: the lock screen and media keys drive the same actions.
  const sessionActions = useMemo<SessionActions>(
    () => ({
      play: () => {
        const audio = audioRef.current;
        if (!audio) return;
        if (!hasAudioRef.current) {
          if (currentRef.current) void play(currentRef.current);
        } else if (engineRef.current ? !engineRef.current.isPlaying() : audio.paused) toggle();
      },
      pause: () => {
        if (engineRef.current) return engineRef.current.pause();
        const audio = audioRef.current;
        if (audio && !audio.paused) hold();
      },
      stop,
      seekTo: (s: number) => {
        if (engineRef.current) return engineRef.current.seek(s);
        const audio = audioRef.current;
        if (audio && audio.getAttribute("src")) audio.currentTime = Math.max(0, s);
      },
      next,
      previous,
    }),
    [hold, next, play, previous, stop, toggle]
  );
  useEffect(() => {
    if (!current && !mediaSessionModule) return; // nothing has played yet: don't load it
    let live = true;
    const state = { current, playing, queue, record: recordRef.current };
    void loadMediaSession()
      .then((ms) => {
        if (!live) return; // a newer state is syncing
        // By now the look-up has said which song it is. A service plays the record from the top.
        ms.syncMediaSession({ ...state, song: engineRef.current ? null : songOf(current?.id) }, sessionActions);
        const audio = audioRef.current;
        const pos = engineRef.current?.position();
        if (pos) ms.setMediaPosition({ currentTime: pos.at, duration: pos.duration, playbackRate: 1 });
        else if (audio && audio.getAttribute("src") && current) ms.setMediaPosition(audio);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [current, playing, queue, sessionActions]);

  // A service's player has no `timeupdate`: ask it where it is, as often.
  useEffect(() => {
    if (!service || !playing) return;
    const tick = () => {
      const pos = engineRef.current?.position();
      if (pos) tickRef.current(pos.at, pos.duration);
    };
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [service, playing]);

  // Disconnected from the panel mid-song: the song goes with it.
  useEffect(() => {
    if (service && connected.service !== service) stop();
  }, [connected.service, service, stop]);

  // Connected on an earlier visit: have its player ready for the first tap.
  useEffect(() => {
    const id = listeningWith();
    if (!id) return;
    const t = setTimeout(() => void loadServices().then((m) => m.engineFor(id)).catch(() => {}), 1500);
    return () => clearTimeout(t);
  }, [connected.status]);

  // Keyboard (§5.6): Shift+N / Shift+P, and the media keys only where Media
  // Session is missing (it already routes them, and twice would skip two).
  // Never Space, K or the arrows; never while typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!currentRef.current || isEditable(e.target)) return;
      const k = e.key;
      let act: (() => void) | null = null;
      if (e.shiftKey && (k === "N" || k === "n")) act = next;
      else if (e.shiftKey && (k === "P" || k === "p")) act = previous;
      else if (!hasMediaSession()) {
        if (k === "MediaTrackNext") act = next;
        else if (k === "MediaTrackPrevious") act = previous;
        else if (k === "MediaPlayPause") act = toggle;
      }
      if (!act) return;
      e.preventDefault();
      act();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [next, previous, toggle]);

  // While a real track plays, look up what ⏭ will play, so the skip can start
  // synchronously (iOS lock screen). Skipped under Save-Data, and when the URL
  // is already known.
  useEffect(() => {
    const up = queue?.upNext;
    if (!playing || !up) return;
    if (engineRef.current) return engineRef.current.prepare?.(up);
    const q = queueRef.current;
    const i = q ? indexOfId(q.items, up.id) : -1;
    if (q && i >= 0 && typeof urlAt(q, i) === "string") return;
    if (forwardRef.current.some((e) => e.release.id === up.id && e.url)) return;
    void prefetchPreview(up);
  }, [playing, queue]);

  // Timers outlive nothing.
  useEffect(
    () => () => {
      if (skipTimerRef.current) clearTimeout(skipTimerRef.current);
      if (noteTimerRef.current) clearTimeout(noteTimerRef.current);
      abortRef.current?.abort();
    },
    []
  );

  const pickMode = useCallback(
    (m: PlayMode) => {
      modePickedRef.current = true;
      setMode(m);
    },
    [setMode]
  );

  const transportValue = { progress, elapsed, duration };

  // Identity-stable: every action reads refs, so this object is built once.
  const actions = useMemo<PlayerActions>(
    () => ({
      play: (r, o) => void play(r, o),
      playDirect,
      playFrom,
      keepOn,
      playNext,
      coming,
      skipTo,
      dropNext,
      playAt,
      next,
      previous,
      toggle,
      stop,
      seek,
      toggleShuffle,
      setMode: pickMode,
      setContextProvider,
      setShufflePool,
      setNextProvider: setShufflePool,
      ensureGraph,
      getAnalyser,
      getSound,
    }),
    [
      play, playDirect, playFrom, keepOn, playNext, coming, skipTo, dropNext, playAt, next, previous, toggle, stop, seek, toggleShuffle, pickMode,
      setContextProvider, setShufflePool, ensureGraph, getAnalyser, getSound,
    ]
  );

  // Memoised on what it actually contains. It was an object literal, rebuilt
  // on every render — and this provider re-renders four times a second during
  // playback for the transport's progress. Every usePlayer() consumer, which
  // includes every tile in the grid (memo() can't stop a context update),
  // re-rendered with it. The Transport context split exists to prevent exactly
  // that; the fresh literal defeated it.
  const state = useMemo<PlayerState>(
    () => ({ current, playing, loading, hasAudio, shuffle, error, mode, queue, lastMove, moveSeq, skipNote, service }),
    [current, playing, loading, hasAudio, shuffle, error, mode, queue, lastMove, moveSeq, skipNote, service]
  );

  return (
    <Ctx.Provider value={actions}>
      <StateCtx.Provider value={state}>
        <Transport.Provider value={transportValue}>{children}</Transport.Provider>
      </StateCtx.Provider>
    </Ctx.Provider>
  );
}
