"use client";

/**
 * The services themselves: signing in, playing, and the listener's playlists.
 * Loaded with import() the first time one is needed (./store ships instead).
 */

import type { Release } from "../types";
import { ensureDspConfig, providerConfigured, providerMissing, providersKnown } from "../dsp";
import { saveTrip } from "../dsp/shared";
import { StopError } from "../dsp/asking";
import { spotifyCanListen, spotifySignIn } from "../dsp/spotify";
import { beginAuth as googleSignIn } from "../dsp/youtube";
import { applePlaylists, applePlaylistSongs, appleEngine, appleSignIn } from "./apple";
import { WAIT, within } from "../net";
import { spotifyEngine, spotifyPlaylists, spotifyPlaylistSongs } from "./spotify";
import { youtubeEngine, youtubePlaylists, youtubePlaylistSongs } from "./youtube";
import { setConnect, type ServiceId } from "./store";
import { ServiceError, type ListenEngine, type ServicePlaylist } from "./types";

export { setVideoSlot } from "./youtube";
export { ServiceError } from "./types";
export type { ListenEngine, ServicePlaylist } from "./types";

const make: Record<ServiceId, () => ListenEngine> = {
  spotify: spotifyEngine,
  apple_music: appleEngine,
  youtube_music: youtubeEngine,
};
const made: Partial<Record<ServiceId, ListenEngine>> = {};

/** The one player for a service. */
export const engineFor = (id: ServiceId): ListenEngine => (made[id] ??= make[id]());

export type Readiness = { ok: true } | { ok: false; missing: string[] };

/** Which services this Pulsar is set up to play from, and what the others lack. */
export async function readiness(): Promise<Record<ServiceId, Readiness>> {
  const [yt] = await Promise.all([
    fetch("/api/ytvideo?probe=1", { signal: within(WAIT.quick) }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ensureDspConfig(true).catch(() => {}),
  ]);
  // Not having heard is not the same as not being set up.
  if (!yt || !providersKnown()) throw new Error("nobody answered");
  const of = (id: "spotify" | "apple_music"): Readiness =>
    providerConfigured(id) ? { ok: true } : { ok: false, missing: providerMissing(id) };
  return {
    spotify: of("spotify"),
    apple_music: of("apple_music"),
    youtube_music: yt?.ready ? { ok: true } : { ok: false, missing: ["YOUTUBE_API_KEY"] },
  };
}

/** A sentence for the listener, whatever went wrong. */
export function explain(e: unknown): { message: string; signIn: boolean } {
  if (e instanceof ServiceError) return { message: e.message, signIn: e.signIn };
  if (e instanceof StopError) return { message: e.message, signIn: /expired/.test(e.message) };
  return { message: "That didn't work. Check your connection and try again.", signIn: false };
}

/**
 * Connect a service, from a tap. Spotify leaves the page for its consent screen
 * and comes back (ExportCenter finishes the job); the others stay here.
 */
export async function connect(id: ServiceId): Promise<void> {
  setConnect({ service: id, status: "connecting", problem: null });
  try {
    if (id === "spotify" && !spotifyCanListen()) {
      await ensureDspConfig();
      saveTrip({ listen: true, from: window.location.pathname });
      await spotifySignIn();
      return;
    }
    if (id === "apple_music") await appleSignIn();
    setConnect({ service: id, status: "on", problem: null });
  } catch (e) {
    setConnect({ service: null, status: "off", problem: explain(e).message });
  }
}

/** Back to previews. The sign-in is kept, so connecting again is one tap. */
export function disconnect() {
  for (const e of Object.values(made)) e.stop();
  setConnect({ service: null, status: "off", problem: null });
}

/** Google's sign-in, which YouTube needs for playlists but not for playing. */
export async function signInToGoogle() {
  await ensureDspConfig();
  saveTrip({ listen: true, from: window.location.pathname });
  await googleSignIn();
}

export const playlistsOf = (id: ServiceId): Promise<ServicePlaylist[]> =>
  ({ spotify: spotifyPlaylists, apple_music: applePlaylists, youtube_music: youtubePlaylists })[id]();

export const playlistSongs = (id: ServiceId, playlist: string): Promise<Release[]> =>
  ({ spotify: spotifyPlaylistSongs, apple_music: applePlaylistSongs, youtube_music: youtubePlaylistSongs })[id](playlist);
