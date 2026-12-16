"use client";

import {
  createContext,
  useContext,
  useRef,
  useState,
  useCallback,
  useEffect,
  useMemo,
} from "react";
import type { Release } from "@/lib/types";
import { currentUserId, recordListen } from "@/lib/sync";
import { emit } from "@/lib/events";

/**
 * Global preview player — the shared audio surface behind the
 * Now-Playing bar (Apple/Spotify/Tidal-style). Any tile can start a 30s
 * preview inline while the user keeps browsing. One <audio> element;
 * the Now-Playing bar and quick-play buttons all read this context.
 */

interface PlayerCtx {
  current: Release | null;
  playing: boolean;
  loading: boolean;
  hasAudio: boolean;
  shuffle: boolean;
  /** Last playback error surfaced to the UI (null when healthy). */
  error: string | null;
  play: (release: Release) => void;
  /** `record`: the release a track display belongs to, so its listen counts
   *  for that record's quests (see PendingListen). */
  playDirect: (display: Release, previewUrl: string, record?: Release) => void;
  toggle: () => void;
  toggleShuffle: () => void;
  stop: () => void;
  seek: (fraction: number) => void;
  /** ReleaseGrid registers a picker that returns the next taste-ranked
   *  release to play when a preview ends in shuffle mode. */
  setNextProvider: (fn: ((current: Release | null) => Release | null) | null) => void;
  /** Build the analyser graph (desktop only) — called from the visualiser's
   *  open gesture so audio reactivity is available without touching mobile
   *  playback reliability. */
  ensureGraph: () => AnalyserNode | null;
  /** Shared Web Audio analyser (created on the first gesture-driven play).
   *  The visualizer reads this so it reliably tracks the already-playing
   *  audio — critical on iOS/Safari where autoplay is blocked. */
  getAnalyser: () => AnalyserNode | null;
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

const Ctx = createContext<PlayerCtx | null>(null);
const Transport = createContext<TransportCtx | null>(null);

export function usePlayer(): PlayerCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("usePlayer must be used within PlayerProvider");
  return ctx;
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

/** ReleaseDetail's track displays; NowPlayingBar strips the same suffix. */
const isTrackDisplay = (r: Release) => r.id.includes("#");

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

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /** A track whose listen will be logged once it has genuinely played. */
  const pendingListenRef = useRef<PendingListen | null>(null);
  const [current, setCurrent] = useState<Release | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);
  const [hasAudio, setHasAudio] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqIdRef = useRef(0);
  const ctxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const shuffleRef = useRef(false);
  const currentRef = useRef<Release | null>(null);
  const nextProviderRef = useRef<((current: Release | null) => Release | null) | null>(null);
  const playRef = useRef<((release: Release) => void) | null>(null);

  useEffect(() => {
    currentRef.current = current;
  }, [current]);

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

  // iOS/mobile audio unlock. Safari blocks a play() that isn't inside a user
  // gesture — and ours runs after an async preview fetch, which loses the
  // gesture. On the first touch we (a) resume the AudioContext and (b) prime
  // the <audio> element with a silent clip so later programmatic play() calls
  // are allowed. Runs once, and never touches src after that so it can't
  // interrupt real playback.
  const unlockedRef = useRef(false);
  /** Bumped whenever a real source is assigned, invalidating an in-flight prime. */
  const primeTokenRef = useRef(0);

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

    const onTime = () => {
      // Count a listen once a few seconds have really played: for everyone on
      // the bus (quests), and in the listen history for signed-in users (it
      // feeds the taste engine). It used to be logged as soon as the source
      // was assigned — before play() had even been attempted — so blocked,
      // dead and immediately-skipped previews all counted as taste.
      const pending = takeCountedListen(pendingListenRef, audio.currentTime || 0);
      if (pending) {
        currentUserId()
          .then((uid) => {
            if (uid) void recordListen(uid, pending);
          })
          .catch(() => {});
      }
      setElapsed(audio.currentTime || 0);
      if (audio.duration) {
        setDuration(audio.duration);
        setProgress(audio.currentTime / audio.duration);
      }
    };
    const onEnd = () => {
      setPlaying(false);
      setProgress(0);
      // Shuffle mode: jump to the next release ranked higher for the user.
      if (shuffleRef.current && nextProviderRef.current) {
        const next = nextProviderRef.current(currentRef.current);
        if (next) playRef.current?.(next);
      }
    };
    const onPlay = () => {
      setPlaying(true);
      // Whatever started it, a playing track has no business sitting under a
      // "didn't load — retry" line.
      setError(null);
    };
    const onPause = () => setPlaying(false);
    // Surface load/decode failures instead of failing silently. The audio
    // element's `error` event fires when the (proxied) MP3 502s or is
    // truncated — a top cause of "sometimes music doesn't play".
    const onError = () => {
      if (reqIdRef.current === 0) return;
      setError("Couldn’t load this preview");
      setHasAudio(false);
      setPlaying(false);
      setLoading(false);
    };

    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("ended", onEnd);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("error", onError);
    return () => {
      audio.pause();
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("ended", onEnd);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("error", onError);
    };
  }, []);

  const play = useCallback(
    async (release: Release) => {
      const audio = audioRef.current;
      if (!audio) return;
      // NOTE: we deliberately do NOT route through Web Audio here. Playback is
      // the plain <audio> element so it's reliable on mobile Chrome/Safari (a
      // suspended AudioContext would otherwise play silently). The analyser
      // graph is built lazily, on desktop, only when the visualiser opens.
      if (ctxRef.current?.state === "suspended") ctxRef.current.resume().catch(() => {});

      // Prime the element NOW, synchronously, while we still hold the user
      // activation from the tap that called this. Everything below awaits a
      // network round-trip for the preview URL, and by the time that resolves
      // the activation is spent — which is precisely why playback was being
      // blocked. The document-level listener usually gets here first, but this
      // covers the case where it didn't, or where its attempt failed.
      const unlocking = unlockedRef.current ? null : unlockAudio();

      // Same track → just toggle. Track displays carry a unique id
      // (`${albumId}#${trackNumber}`), so id equality is exact identity —
      // an album play after a track play correctly switches instead of
      // collapsing into a pause toggle.
      if (current?.id === release.id && hasAudio) {
        if (audio.paused) {
          // This is also where the Retry button lands. It used to swallow the
          // rejection, so a failed retry changed nothing on screen, and a
          // successful one left the error pinned under a playing track.
          audio.play().then(
            () => setError(null),
            (err) => {
              setError(describePlayFailure(audio, err));
              setPlaying(false);
            }
          );
        } else audio.pause();
        return;
      }

      const reqId = ++reqIdRef.current;
      setCurrent(release);
      setLoading(true);
      setHasAudio(false);
      setProgress(0);
      setError(null);
      audio.pause();

      try {
        const res = await fetch(
          `/api/preview?artist=${encodeURIComponent(release.artist)}&title=${encodeURIComponent(release.title)}`
        );
        if (reqId !== reqIdRef.current) return; // superseded
        if (!res.ok) throw new Error("no preview");
        const data = await res.json();
        if (reqId !== reqIdRef.current) return;
        if (!data.previewUrl) throw new Error("no preview");
        audio.src = data.previewUrl;
        audio.load();
        // A prime started before this fetch is still pending; stop its teardown
        // from clearing what we just assigned.
        primeTokenRef.current++;
        setHasAudio(true);
        // The listen is logged once playback has actually run (see onTime).
        pendingListenRef.current = { played: release, record: release };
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
          await audio.play().catch((err) => {
            if (reqId === reqIdRef.current) {
              setError(describePlayFailure(audio, err));
              setPlaying(false);
            }
          });
        }
      } catch {
        if (reqId === reqIdRef.current) {
          setHasAudio(false);
          setPlaying(false);
          setError("No preview available");
        }
      } finally {
        if (reqId === reqIdRef.current) setLoading(false);
      }
    },
    [current, hasAudio, unlockAudio]
  );

  // Play a specific, already-resolved preview URL (e.g. an album track).
  const playDirect = useCallback(
    (display: Release, previewUrl: string, record?: Release) => {
      const audio = audioRef.current;
      if (!audio) return;
      // Supersede guard: an async play() flow in flight (play()'s fetch →
      // prime → play chain) must not clobber this direct assignment. Bumping
      // the shared request id invalidates any stale continuation.
      reqIdRef.current++;
      setCurrent(display);
      setLoading(false);
      setHasAudio(true);
      setProgress(0);
      setError(null);
      audio.src = previewUrl;
      audio.load();
      primeTokenRef.current++;
      pendingListenRef.current = {
        played: display,
        record: record ?? (isTrackDisplay(display) ? null : display),
      };
      // playDirect is called with an already-resolved URL, so there's no fetch
      // in the way — but the element may still never have been primed if this
      // is the listener's first interaction with audio.
      audio.play().catch(async () => {
        await unlockAudio();
        await audio.play().catch((err) => {
          setError(describePlayFailure(audio, err));
          setPlaying(false);
        });
      });
    },
    [unlockAudio]
  );

  // Keep a stable ref to play() so the audio "ended" handler can advance.
  useEffect(() => {
    playRef.current = play;
  }, [play]);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !hasAudio) return;
    if (ctxRef.current?.state === "suspended") ctxRef.current.resume().catch(() => {});
    if (!audio.paused) {
      audio.pause();
      return;
    }
    // This tap IS a user activation, so prime first if we never managed to —
    // that is exactly the state someone is in when they've been told to tap
    // play again.
    void unlockAudio().then(() => {
      audio.play().then(
        () => setError(null),
        (err) => {
          // Never swallow this. Swallowing it is why tapping again appeared to
          // do nothing whatsoever: the element had no source, play() rejected,
          // and the failure went into an empty catch.
          setError(describePlayFailure(audio, err));
          setPlaying(false);
        }
      );
    });
  }, [hasAudio, unlockAudio]);

  // Shuffle: when ON, previews stop looping so "ended" can advance to the
  // next taste-ranked track; when OFF, previews loop as before.
  const toggleShuffle = useCallback(() => {
    setShuffle((on) => {
      const next = !on;
      shuffleRef.current = next;
      const audio = audioRef.current;
      if (audio) audio.loop = !next;
      return next;
    });
  }, []);

  const setNextProvider = useCallback(
    (fn: ((current: Release | null) => Release | null) | null) => {
      nextProviderRef.current = fn;
    },
    []
  );

  const stop = useCallback(() => {
    // Supersede any play() still waiting on its preview lookup. Without this,
    // closing the player during the spinner let the fetch land afterwards and
    // start audio with no transport on screen — nothing to pause it with short
    // of reloading the page.
    reqIdRef.current++;
    primeTokenRef.current++;
    pendingListenRef.current = null;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
      audio.removeAttribute("src");
      audio.load();
    }
    setCurrent(null);
    setPlaying(false);
    setHasAudio(false);
    setProgress(0);
    setError(null);
  }, []);

  const seek = useCallback((fraction: number) => {
    const audio = audioRef.current;
    if (audio && audio.duration) {
      audio.currentTime = Math.max(0, Math.min(1, fraction)) * audio.duration;
    }
  }, []);

  const transportValue = { progress, elapsed, duration };

  // Memoised on what it actually contains. It was an object literal, rebuilt
  // on every render — and this provider re-renders four times a second during
  // playback for the transport's progress. Every usePlayer() consumer, which
  // includes every tile in the grid (memo() can't stop a context update),
  // re-rendered with it. The Transport context split exists to prevent exactly
  // that; the fresh literal defeated it.
  const value = useMemo(
    () => ({
      current, playing, loading, hasAudio, shuffle, error,
      play, playDirect, toggle, toggleShuffle, stop, seek, setNextProvider, ensureGraph, getAnalyser,
    }),
    [
      current, playing, loading, hasAudio, shuffle, error,
      play, playDirect, toggle, toggleShuffle, stop, seek, setNextProvider, ensureGraph, getAnalyser,
    ]
  );

  return (
    <Ctx.Provider value={value}>
      <Transport.Provider value={transportValue}>{children}</Transport.Provider>
    </Ctx.Provider>
  );
}
