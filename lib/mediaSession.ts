/**
 * Media Session: the lock screen, the notification shade, headphone and
 * keyboard media keys (docs/redesign.md §5.5).
 *
 * Feature-detected, and every call is in try/catch — browsers implement
 * different subsets and some throw on actions they don't know. The OS keys call
 * the same next()/previous() as the bar.
 *
 * Deliberately NOT registered: seekbackward/seekforward. With them, iOS shows
 * ±10 s keys in place of the track keys. They are set to null explicitly.
 */

import type { Release } from "./types";
import { isTrackDisplay, type QueueInfo } from "./queue";

export interface SessionState {
  current: Release | null;
  playing: boolean;
  queue: QueueInfo | null;
  /** The release a `#n` track display belongs to, when known (its album). */
  record?: Release | null;
  /** The song a record's preview is of. */
  song?: { title: string } | null;
}

export interface SessionActions {
  play(): void;
  pause(): void;
  stop(): void;
  /** Seconds. */
  seekTo(seconds: number): void;
  next(): void;
  previous(): void;
}

const ACTIONS: MediaSessionAction[] = [
  "play",
  "pause",
  "stop",
  "seekto",
  "previoustrack",
  "nexttrack",
  "seekbackward",
  "seekforward",
];

export function mediaSessionSupported(): boolean {
  return typeof navigator !== "undefined" && "mediaSession" in navigator && Boolean(navigator.mediaSession);
}

/** The metadata album line: the album title for a `#n` track, otherwise the queue label. */
export function albumFor(current: Release, queue: QueueInfo | null, record?: Release | null): string {
  if (isTrackDisplay(current)) return record?.title ?? (queue?.source === "album" ? queue.label : "");
  return queue?.label ?? "";
}

/**
 * Artwork at 96, 256 and 512, from the URLs the bar's <Artwork> already
 * requests: our own proxy as-is, anything else through the image optimiser
 * (which only serves its configured widths — 640 stands in for 512).
 */
export function artworkFor(r: Pick<Release, "artwork_url" | "artist" | "title" | "sleeve_title">): MediaImage[] {
  const src = r.artwork_url;
  const proxy = `/api/artwork?artist=${encodeURIComponent(r.artist)}&title=${encodeURIComponent(r.sleeve_title ?? r.title)}`;
  const at = (w: number) =>
    !src ? proxy : src.startsWith("/api/") ? src : `/_next/image?url=${encodeURIComponent(src)}&w=${w}&q=75`;
  return [
    { src: at(96), sizes: "96x96" },
    { src: at(256), sizes: "256x256" },
    { src: at(640), sizes: "512x512" },
  ];
}

function setHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null) {
  try {
    navigator.mediaSession.setActionHandler(action, handler);
  } catch {
    // An action this browser doesn't know — fine.
  }
}

/** The metadata last written, so a re-sync doesn't refetch the artwork. */
let lastMeta: string | null = null;

/** Mirror the player into the session: metadata on a new track, handlers, playback state. */
export function syncMediaSession(state: SessionState, actions: SessionActions): void {
  if (!mediaSessionSupported()) return;
  const { current, playing, queue } = state;
  if (!current) {
    clearMediaSession();
    return;
  }
  const ms = navigator.mediaSession;
  // A song off a record is that song, and the record is where it is from.
  const title = state.song?.title ?? current.title;
  const album = state.song ? current.title : albumFor(current, queue, state.record);
  const key = [current.id, title, current.artist, album, current.artwork_url].join("\n");
  if (key !== lastMeta) {
    try {
      if (typeof MediaMetadata !== "undefined") {
        ms.metadata = new MediaMetadata({
          title,
          artist: current.artist,
          album,
          artwork: artworkFor(current),
        });
        lastMeta = key;
      }
    } catch {
      // Leave the old metadata rather than fail the sync.
    }
  }
  setHandler("play", () => actions.play());
  setHandler("pause", () => actions.pause());
  setHandler("stop", () => actions.stop());
  setHandler("seekto", (d) => {
    if (typeof d.seekTime === "number" && Number.isFinite(d.seekTime)) actions.seekTo(d.seekTime);
  });
  setHandler("previoustrack", () => actions.previous());
  // Null when there is nothing next, so the OS greys the key out.
  setHandler("nexttrack", queue?.canNext ? () => actions.next() : null);
  setHandler("seekbackward", null);
  setHandler("seekforward", null);
  try {
    ms.playbackState = playing ? "playing" : "paused";
  } catch {
    // ignore
  }
}

/** Position for the OS scrubber. Only with a finite duration; never called on timeupdate. */
export function setMediaPosition(audio: Pick<HTMLMediaElement, "duration" | "currentTime" | "playbackRate">): void {
  if (!mediaSessionSupported()) return;
  const duration = audio.duration;
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState?.({
      duration,
      position: Math.min(duration, Math.max(0, audio.currentTime || 0)),
      playbackRate: audio.playbackRate || 1,
    });
  } catch {
    // ignore
  }
}

/** stop(): no metadata, no handlers, nothing playing. */
export function clearMediaSession(): void {
  lastMeta = null;
  if (!mediaSessionSupported()) return;
  const ms = navigator.mediaSession;
  try {
    ms.metadata = null;
  } catch {
    // ignore
  }
  for (const a of ACTIONS) setHandler(a, null);
  try {
    ms.playbackState = "none";
    ms.setPositionState?.();
  } catch {
    // ignore
  }
}
