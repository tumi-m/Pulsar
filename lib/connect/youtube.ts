"use client";

/**
 * Whole songs from YouTube, in YouTube's own embedded player.
 *
 * YouTube Music has no player for other apps. Its songs are YouTube videos,
 * though, and those may be played in the embed, on YouTube's terms: the video
 * stays on screen, at 200 pixels or more each way, with nothing over it. So a
 * small screen comes up beside the page while this service plays, and whatever
 * has a better place for it (a phone's full-screen player, Clips) can offer that
 * instead (components/player/VideoPlace.tsx).
 */

import type { Release } from "../types";
import { loadYouTubeApi, type WindowWithYT, type YTPlayer } from "../useYouTubePlayer";
import { api, foundBefore, rememberFound } from "../dsp/youtube";
import { plainTitle, readToken } from "../dsp/shared";
import { WAIT, within } from "../net";
import { song } from "./spotify";
import { abortIf, finder, MOST_PLAYLISTS, MOST_SONGS, ServiceError, type EngineEvents, type ListenEngine, type ServicePlaylist } from "./types";

const ENDED = 0;
const PLAYING = 1;
const PAUSED = 2;
const BUFFERING = 3;

const idIn = (url: string | null | undefined) => url?.match(/(?:watch\?(?:[^#]*&)?v=|youtu\.be\/)([\w-]{11})/)?.[1] ?? null;

const findSong = finder(async (r) => {
  const known = idIn(r.youtube_music) ?? foundBefore(r);
  if (known) return known;
  const res = await fetch(`/api/ytvideo?artist=${encodeURIComponent(r.artist)}&title=${encodeURIComponent(plainTitle(r))}`, { signal: within(WAIT.quick) });
  const { videoId, reason } = (await res.json()) as { videoId: string | null; reason: string };
  if (videoId) rememberFound(r, videoId);
  else if (reason === "no-key") throw new ServiceError("This Pulsar can't search YouTube yet. Its owner needs to add a YouTube API key.");
  else if (reason === "api-error") throw new Error("YouTube search is busy");
  return videoId;
});

// ── where the picture goes ──────────────────────────────────────
let slot: HTMLElement | null = null;
let place: () => void = () => {};
/** Offer the video a place on the page, or take it back with null: only `mine`, if that is said, and not one somebody has offered since. */
export function setVideoSlot(el: HTMLElement | null, mine?: HTMLElement) {
  if (mine && slot !== mine) return;
  slot = el;
  place();
}

export function youtubeEngine(): ListenEngine {
  let player: YTPlayer | null = null;
  let ready: Promise<YTPlayer> | null = null;
  let well: HTMLDivElement | null = null;
  /** Settles the start in flight: true once it plays, false if it can't be. */
  let settle: ((ok: boolean) => void) | null = null;
  /** As the key says it: a video that has stopped to load is still on. */
  let on = false;
  let track = 0;

  const show = (on: boolean) => {
    if (!well) return;
    well.hidden = !on;
    document.documentElement.toggleAttribute("data-video-well", on && !slot);
    place();
  };
  place = () => {
    if (!well || well.hidden) return;
    document.documentElement.toggleAttribute("data-video-well", !slot);
    const r = slot?.getBoundingClientRect();
    well.classList.toggle("is-docked", Boolean(r));
    Object.assign(
      well.style,
      r
        ? { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` }
        : { left: "", top: "", width: "", height: "" }
    );
  };
  /** Follow the slot while there is one: it moves with a scrolling page. */
  const follow = () => {
    track = requestAnimationFrame(follow);
    if (slot) place();
  };

  const engine: ListenEngine = {
    id: "youtube_music",
    events: { playing() {}, ended() {}, failed() {} } as EngineEvents,
    isPlaying: () => on,
    position: () => {
      try {
        return { at: player?.getCurrentTime() ?? 0, duration: player?.getDuration() ?? 0 };
      } catch {
        return { at: 0, duration: 0 };
      }
    },
    play: () => {
      show(true);
      player?.playVideo();
    },
    pause: () => {
      player?.pauseVideo();
    },
    seek: (s) => player?.seekTo(Math.max(0, s), true),
    stop: () => {
      settle?.(false);
      player?.stopVideo();
      show(false);
      cancelAnimationFrame(track);
    },
    async start(r, at, signal) {
      const id = await findSong(r);
      abortIf(signal);
      if (!id) return false;
      const p = await open();
      abortIf(signal);
      settle?.(false);
      on = false;
      show(true);
      cancelAnimationFrame(track);
      follow();
      let mine: (ok: boolean) => void = () => {};
      const played = new Promise<boolean>((resolve) => (mine = resolve));
      settle = mine;
      // Some phones won't start a video without a tap on it. It is on
      // screen, so leave it there to be tapped.
      const patience = setTimeout(() => mine(true), 5_000);
      p.loadVideoById({ videoId: id, startSeconds: Math.max(0, at) });
      const ok = await played;
      clearTimeout(patience);
      // A skip has already put the next song's here: leave that one alone.
      if (settle === mine) settle = null;
      if (!ok && !signal.aborted) show(false);
      return ok;
    },
  };

  function open(): Promise<YTPlayer> {
    ready ??= (async () => {
      if (!(await loadYouTubeApi())) throw new ServiceError("YouTube's player couldn't load. A content blocker may be stopping it.");
      well = document.createElement("div");
      well.className = "video-well on-bar";
      well.setAttribute("role", "region");
      well.setAttribute("aria-label", "YouTube video");
      const mount = document.createElement("div");
      well.append(mount);
      document.body.append(well);
      window.addEventListener("resize", place);
      return new Promise<YTPlayer>((resolve) => {
        const made = new (window as WindowWithYT).YT!.Player(mount, {
          width: "100%",
          height: "100%",
          playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
          events: {
            onReady: () => resolve((player = made)),
            onStateChange: ({ data }: { data: number }) => {
              if (data !== BUFFERING) on = data === PLAYING;
              if (data === PLAYING) {
                settle?.(true);
                engine.events.playing(true);
              } else if (data === PAUSED) engine.events.playing(false);
              else if (data === ENDED) {
                engine.events.playing(false);
                engine.events.ended();
              }
            },
            // Removed, private, or not allowed in other sites' pages.
            onError: () => (settle ? settle(false) : engine.events.failed("YouTube couldn't play this video.")),
          },
        });
      });
    })();
    ready.catch(() => (ready = null));
    return ready;
  }

  return engine;
}

// ── the listener's playlists, once they have signed in with Google ──
const signedIn = () => {
  const t = readToken("youtube");
  if (!t) throw new ServiceError("Sign in with Google to see your playlists.", true);
  return t.access_token;
};

export async function youtubePlaylists(): Promise<ServicePlaylist[]> {
  const token = signedIn();
  const out: ServicePlaylist[] = [];
  let next = "";
  do {
    const page = await api(`/playlists?part=snippet,contentDetails&mine=true&maxResults=50${next ? `&pageToken=${next}` : ""}`, token);
    for (const p of (page?.items ?? []) as { id: string; snippet?: { title?: string; thumbnails?: { medium?: { url: string } } }; contentDetails?: { itemCount?: number } }[]) {
      out.push({ id: p.id, name: p.snippet?.title || "Untitled", count: p.contentDetails?.itemCount ?? null, artwork: p.snippet?.thumbnails?.medium?.url ?? null });
    }
    next = page?.nextPageToken ?? "";
  } while (next && out.length < MOST_PLAYLISTS);
  return out;
}

/** "Artist - Topic" channels carry the bare song title; other uploads say "Artist - Song (Official Video)". */
export function readVideoTitle(title: string, channel: string): { artist: string; title: string } {
  const clean = (t: string) => t.replace(/\s*[([](?:official|lyric|audio|video|visuali[sz]er|hd|hq|4k|mv|m\/v)[^)\]]*[)\]]/gi, "").trim();
  if (/ - Topic$/.test(channel)) return { artist: channel.replace(/ - Topic$/, ""), title: clean(title) };
  const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  return m ? { artist: m[1].trim(), title: clean(m[2]) } : { artist: channel.replace(/VEVO$/, ""), title: clean(title) };
}

export async function youtubePlaylistSongs(id: string): Promise<Release[]> {
  const token = signedIn();
  const out: Release[] = [];
  let next = "";
  do {
    const page = await api(
      `/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=${encodeURIComponent(id)}${next ? `&pageToken=${next}` : ""}`,
      token
    );
    for (const it of (page?.items ?? []) as {
      contentDetails?: { videoId?: string };
      snippet?: { title?: string; videoOwnerChannelTitle?: string; thumbnails?: { high?: { url: string }; medium?: { url: string } } };
    }[]) {
      const vid = it.contentDetails?.videoId;
      const owner = it.snippet?.videoOwnerChannelTitle;
      if (!vid || !owner) continue; // deleted and private videos have no owner
      const { artist, title } = readVideoTitle(it.snippet?.title ?? "", owner);
      out.push(
        song("yt", vid, artist, title, it.snippet?.thumbnails?.high?.url ?? it.snippet?.thumbnails?.medium?.url, null, {
          youtube_music: `https://music.youtube.com/watch?v=${vid}`,
        })
      );
    }
    next = page?.nextPageToken ?? "";
  } while (next && out.length < MOST_SONGS);
  return out;
}
