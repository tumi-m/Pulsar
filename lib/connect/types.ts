import type { Release } from "../types";
import { isTrackDisplay } from "../queue";
import type { ServiceId } from "./store";

/** What a playing service tells the player. */
export interface EngineEvents {
  playing(on: boolean): void;
  ended(): void;
  /** Playback broke off. A sentence for the listener. */
  failed(message: string): void;
}

/** One service's player, driven the way PlayerProvider drives its <audio>. */
export interface ListenEngine {
  readonly id: ServiceId;
  events: EngineEvents;
  /**
   * Play a record's song from `at` seconds. False when the service doesn't
   * have it, so the caller can play the preview instead. Throws when the
   * service itself can't play: no Premium, signed out, no network.
   */
  start(r: Release, at: number, signal: AbortSignal): Promise<boolean>;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  stop(): void;
  isPlaying(): boolean;
  position(): { at: number; duration: number };
  /** Inside a tap: lets the browser play sound later, once the song is found. */
  unlock?(): void;
  /** Find the next song early, so a skip doesn't wait for a search. */
  prepare?(r: Release): void;
}

/** A playlist of the listener's own, on a service. */
export interface ServicePlaylist {
  id: string;
  name: string;
  count: number | null;
  artwork: string | null;
}

/** As many of a listener's playlists as are fetched, and as many songs of one. */
export const MOST_PLAYLISTS = 500;
export const MOST_SONGS = 500;

/** Can't play from this service at all, however often it is asked. */
export class ServiceError extends Error {
  /** True when signing in again could fix it. */
  constructor(message: string, readonly signIn = false) {
    super(message);
  }
}

/**
 * The record as one song. An album track is shown as `album#3`, keeping the
 * album's own type and links: following those would play track one every time.
 */
export function asSong(r: Release): Release {
  if (!isTrackDisplay(r)) return r;
  return { ...r, type: "single", clean_title: undefined, spotify: null, apple_music: null, tidal: null, youtube_music: null };
}

/** What a song is called when remembering where it was found. */
export const songKey = (r: Release): string =>
  `${r.artist}|${r.clean_title || r.title}|${isTrackDisplay(r) ? "track" : r.type}`.toLowerCase();

export function abortIf(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("Superseded", "AbortError");
}

export function loadScript(src: string, timeoutMs = 12_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    const t = setTimeout(() => reject(new Error("timed out")), timeoutMs);
    s.src = src;
    s.async = true;
    s.onload = () => (clearTimeout(t), resolve());
    s.onerror = () => (clearTimeout(t), s.remove(), reject(new Error("blocked")));
    document.head.appendChild(s);
  });
}

/** Songs already found on a service this visit, and the ones it doesn't have. */
export function finder(find: (r: Release) => Promise<string | null>) {
  const known = new Map<string, Promise<string | null>>();
  return (r: Release): Promise<string | null> => {
    const k = songKey(r);
    let p = known.get(k);
    if (!p) {
      p = find(asSong(r));
      known.set(k, p);
      p.catch(() => known.delete(k)); // a failed search is not an answer
    }
    return p;
  };
}
