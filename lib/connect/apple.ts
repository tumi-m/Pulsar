"use client";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Whole songs from Apple Music, through MusicKit on the Web. */

import type { Release } from "../types";
import { amApi, authorizeApple, loadMusicKit, songIdsFor } from "../dsp/apple";
import { song } from "./spotify";
import { abortIf, finder, MOST_PLAYLISTS, MOST_SONGS, ServiceError, type EngineEvents, type ListenEngine, type ServicePlaylist } from "./types";

/** MusicKit.PlaybackStates. */
const PLAYING = 2;
const PAUSED = 3;
const STOPPED = 4;
const ENDED = 5;
const COMPLETED = 10;
/** Loading, seeking, waiting, stalled. */
const BETWEEN = new Set([1, 6, 8, 9]);

const findSong = finder(async (r) => {
  const music = await loadMusicKit();
  let failed: Error | null = null;
  const [id] = await songIdsFor(music, music.storefrontId ?? "us", r, "songs", (e) => (failed = e));
  if (!id && failed) throw failed;
  return id ?? null;
});

export function appleEngine(): ListenEngine {
  let music: any = null;
  let mine = false; // MusicKit reports the outgoing song's end while a new one loads
  let ended = false;
  /** As the key says it: a song that has stopped to load, or is being moved along, is still on. */
  let on = false;

  const engine: ListenEngine = {
    id: "apple_music",
    events: { playing() {}, ended() {}, failed() {} } as EngineEvents,
    prepare: (r) => void findSong(r).catch(() => {}),
    isPlaying: () => music?.playbackState === PLAYING || (on && BETWEEN.has(music?.playbackState)),
    position: () => ({ at: music?.currentPlaybackTime ?? 0, duration: music?.currentPlaybackDuration ?? 0 }),
    play: () => void music?.play()?.catch?.(() => engine.events.failed("Apple Music couldn't carry on.")),
    pause: () => void music?.pause?.(),
    seek: (s) => void music?.seekToTime?.(Math.max(0, s)),
    stop: () => {
      mine = false;
      void music?.stop?.();
    },
    async start(r, at, signal) {
      if (!music) {
        music = await loadMusicKit().catch(() => {
          throw new ServiceError("Apple Music couldn't load. A content blocker may be stopping it.");
        });
        music.addEventListener("playbackStateDidChange", ({ state }: { state: number }) => {
          if (!mine) return;
          if (!BETWEEN.has(state)) on = state === PLAYING;
          if (state === PLAYING) {
            ended = false;
            engine.events.playing(true);
          } else if (state === PAUSED || state === STOPPED) engine.events.playing(false);
          else if ((state === ENDED || state === COMPLETED) && !ended) {
            ended = true;
            engine.events.playing(false);
            engine.events.ended();
          }
        });
        music.addEventListener("mediaPlaybackError", () => mine && engine.events.failed("Apple Music couldn't play this song."));
      }
      if (!music.isAuthorized) throw new ServiceError("Your Apple Music sign-in has ended. Connect again to hear whole songs.", true);
      const id = await findSong(r);
      abortIf(signal);
      if (!id) return false;
      mine = on = false;
      await music.setQueue({ song: id, startTime: Math.max(0, at) });
      abortIf(signal);
      mine = true;
      ended = false;
      await music.play();
      return true;
    },
  };
  return engine;
}

export const appleSignIn = authorizeApple;

const artworkUrl = (a: any): string | null => (a?.url ? String(a.url).replace("{w}", "600").replace("{h}", "600") : null);

export async function applePlaylists(): Promise<ServicePlaylist[]> {
  const music = await loadMusicKit();
  const out: ServicePlaylist[] = [];
  let next: string | null = "/v1/me/library/playlists?limit=100";
  while (next && out.length < MOST_PLAYLISTS) {
    const page: any = await amApi(music, next);
    for (const p of page?.data ?? []) {
      out.push({ id: String(p.id), name: p.attributes?.name ?? "Untitled", count: null, artwork: artworkUrl(p.attributes?.artwork) });
    }
    next = page?.next ?? null;
  }
  return out;
}

export async function applePlaylistSongs(id: string): Promise<Release[]> {
  const music = await loadMusicKit();
  const out: Release[] = [];
  let next: string | null = `/v1/me/library/playlists/${encodeURIComponent(id)}/tracks?limit=100`;
  while (next && out.length < MOST_SONGS) {
    const page: any = await amApi(music, next);
    for (const t of page?.data ?? []) {
      const a = t.attributes;
      if (!a?.name || !a?.artistName) continue;
      const catalog = a.playParams?.catalogId;
      out.push(
        song("am", String(catalog ?? t.id), a.artistName, a.name, artworkUrl(a.artwork), a.releaseDate, {
          apple_music: catalog ? `https://music.apple.com/song/${catalog}` : null,
        })
      );
    }
    next = page?.next ?? null;
  }
  return out;
}
