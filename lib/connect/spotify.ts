"use client";

/**
 * Whole songs from Spotify, through its Web Playback SDK: this tab becomes a
 * device called Pulsar on the listener's account. Spotify allows that for
 * Premium accounts only.
 */

import type { Release } from "../types";
import { LISTEN_SCOPES, urisForRelease, spotifyApi, spotifyToken } from "../dsp/spotify";
import { isGone } from "../dsp/asking";
import { abortIf, finder, loadScript, MOST_PLAYLISTS, MOST_SONGS, ServiceError, type EngineEvents, type ListenEngine, type ServicePlaylist } from "./types";

interface SdkState {
  paused: boolean;
  position: number;
  duration: number;
  loading?: boolean;
  track_window: { current_track: { id: string | null; uri: string } | null; previous_tracks: { id: string | null }[] };
}
interface SdkPlayer {
  connect(): Promise<boolean>;
  disconnect(): void;
  addListener(event: string, cb: (d: never) => void): void;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seek(ms: number): Promise<void>;
  activateElement?(): Promise<void>;
}
type SdkWindow = Window & {
  Spotify?: { Player: new (o: { name: string; getOAuthToken(cb: (t: string) => void): void; volume?: number }) => SdkPlayer };
  onSpotifyWebPlaybackSDKReady?: () => void;
};

const SDK = "https://sdk.scdn.co/spotify-player.js";
const PREMIUM = "Spotify only plays whole songs for Premium accounts. You'll hear previews instead.";
const SIGN_IN = "Your Spotify sign-in has ended. Connect again to hear whole songs.";

async function loadSdk(): Promise<void> {
  const w = window as SdkWindow;
  if (w.Spotify) return;
  await new Promise<void>((resolve, reject) => {
    w.onSpotifyWebPlaybackSDKReady = resolve;
    loadScript(SDK).catch(() => reject(new ServiceError("Spotify's player couldn't load. A content blocker may be stopping it.")));
    setTimeout(() => reject(new ServiceError("Spotify's player took too long to load.")), 15_000);
  });
}

const findSong = finder(async (r) => {
  const token = await spotifyToken(LISTEN_SCOPES);
  if (!token) throw new ServiceError(SIGN_IN, true);
  let failed: Error | null = null;
  const [uri] = await urisForRelease(r, token, (e) => (failed = e), "songs");
  if (!uri && failed) throw failed;
  return uri ?? null;
});

export function spotifyEngine(): ListenEngine {
  let player: SdkPlayer | null = null;
  let device: Promise<string> | null = null;
  let last: { state: SdkState; at: number } | null = null;
  /** Ended fires as several state changes; report the song's end once. */
  let ended = false;
  let wanted = false;
  let fatal: ServiceError | null = null;

  const position = () => {
    if (!last) return { at: 0, duration: 0 };
    const { state, at } = last;
    const ms = state.position + (state.paused ? 0 : performance.now() - at);
    return { at: Math.min(ms, state.duration) / 1000, duration: state.duration / 1000 };
  };

  const engine: ListenEngine = {
    id: "spotify",
    events: { playing() {}, ended() {}, failed() {} } as EngineEvents,
    unlock: () => void player?.activateElement?.().catch(() => {}),
    prepare: (r) => void findSong(r).catch(() => {}),
    position,
    isPlaying: () => Boolean(last && !last.state.paused),
    play: () => {
      wanted = true;
      void player?.resume();
    },
    pause: () => {
      wanted = false;
      void player?.pause();
    },
    seek: (s) => {
      if (last) last = { state: { ...last.state, position: s * 1000 }, at: performance.now() };
      void player?.seek(Math.max(0, Math.round(s * 1000)));
    },
    stop: () => {
      wanted = false;
      last = null;
      void player?.pause();
    },
    async start(r, at, signal) {
      if (fatal) throw fatal;
      const [id, uri] = await Promise.all([connect(), findSong(r)]);
      abortIf(signal);
      if (!uri) return false;
      const token = await spotifyToken(LISTEN_SCOPES);
      if (!token) throw new ServiceError(SIGN_IN, true);
      abortIf(signal);
      wanted = true;
      ended = false;
      last = null;
      const body = JSON.stringify({ uris: [uri], position_ms: Math.max(0, Math.round(at * 1000)) });
      /** False when Spotify knows no such device. */
      const go = (on: string) =>
        spotifyApi(`/me/player/play?device_id=${encodeURIComponent(on)}`, token, { method: "PUT", body, signal }).then(
          () => true,
          (e) => {
            if (signal.aborted || !isGone(e)) throw e;
            return false;
          }
        );
      if (await go(id)) return true;
      // A device that has just appeared is unknown to the Web API for a moment.
      await new Promise((done) => setTimeout(done, 700));
      abortIf(signal);
      if (await go(await connect())) return true;
      // And one that has slept too long is forgotten for good, though nothing
      // here says so: every song failed until the page was loaded again.
      abortIf(signal);
      letGo();
      const next = await connect();
      abortIf(signal);
      if (await go(next)) return true;
      throw new ServiceError("Spotify lost sight of this page. Reload it to hear whole songs again.");
    },
  };

  function letGo() {
    const old = player;
    device = null;
    player = null;
    last = null;
    old?.disconnect();
  }

  function connect(): Promise<string> {
    if (device) return device;
    const mine = (async () => {
      if (!(await spotifyToken(LISTEN_SCOPES))) throw new ServiceError(SIGN_IN, true);
      await loadSdk();
      const p = new (window as SdkWindow).Spotify!.Player({
        name: "Pulsar",
        getOAuthToken: (cb) => void spotifyToken(LISTEN_SCOPES).then((t) => t && cb(t)),
        volume: 1,
      });
      player = p;
      return new Promise<string>((resolve, reject) => {
        const no = (e: ServiceError) => {
          reject(e);
          if (wanted) engine.events.failed(e.message);
        };
        // connect() can stay pending for good when the account isn't allowed on
        // the app, with no event to say so.
        const slow = setTimeout(
          () => no(new ServiceError("Spotify didn't answer. If this Pulsar is new, your account may still need adding to its Spotify app.")),
          12_000
        );
        p.addListener("ready", ({ device_id }: { device_id: string }) => {
          clearTimeout(slow);
          resolve(device_id);
          // Said again on coming back online, and not always with the same name.
          if (player === p) device = Promise.resolve(device_id);
        });
        p.addListener("account_error", () => no((fatal = new ServiceError(PREMIUM))));
        p.addListener("authentication_error", () => no(new ServiceError(SIGN_IN, true)));
        p.addListener("initialization_error", () =>
          no((fatal = new ServiceError("This browser can't play protected audio, so Spotify won't play here.")))
        );
        p.addListener("playback_error", () => wanted && engine.events.failed("Spotify couldn't play this song."));
        p.addListener("autoplay_failed", () => engine.events.playing(false));
        p.addListener("player_state_changed", (s: SdkState | null) => {
          if (player !== p) return;
          if (!s) {
            // Playback moved to another device.
            if (last) engine.events.playing(false);
            last = null;
            return;
          }
          const track = s.track_window.current_track?.id;
          const over = s.paused && s.position === 0 && last !== null && s.track_window.previous_tracks.some((t) => t.id === track);
          last = { state: s, at: performance.now() };
          if (over) {
            if (!ended) {
              ended = true;
              engine.events.playing(false);
              engine.events.ended();
            }
            return;
          }
          if (!s.paused) ended = false;
          if (!s.loading) engine.events.playing(!s.paused);
        });
        void p.connect().then((ok) => ok || no(new ServiceError("Spotify refused the connection.")));
      });
    })();
    device = mine;
    mine.catch(() => device === mine && letGo());
    return mine;
  }

  return engine;
}

/** The listener's playlists. */
export async function spotifyPlaylists(): Promise<ServicePlaylist[]> {
  const token = await spotifyToken(LISTEN_SCOPES);
  if (!token) throw new ServiceError(SIGN_IN, true);
  const out: ServicePlaylist[] = [];
  let path: string | null = "/me/playlists?limit=50";
  while (path && out.length < MOST_PLAYLISTS) {
    const page = (await spotifyApi(path, token)) as {
      items?: ({ id?: string; name?: string; images?: { url: string }[] | null; items?: { total?: number }; tracks?: { total?: number } } | null)[];
      next?: string | null;
    };
    for (const p of page.items ?? []) {
      if (p?.id) out.push({ id: p.id, name: p.name || "Untitled", count: p.items?.total ?? p.tracks?.total ?? null, artwork: p.images?.[0]?.url ?? null });
    }
    path = page.next ? page.next.replace("https://api.spotify.com/v1", "") : null;
  }
  return out;
}

interface ApiTrack {
  id?: string;
  type?: string;
  name?: string;
  artists?: { name?: string }[];
  album?: { name?: string; images?: { url: string }[]; release_date?: string };
  external_urls?: { spotify?: string };
}

export async function spotifyPlaylistSongs(id: string): Promise<Release[]> {
  const token = await spotifyToken(LISTEN_SCOPES);
  if (!token) throw new ServiceError(SIGN_IN, true);
  const out: Release[] = [];
  let path: string | null = `/playlists/${id}/items?limit=100`;
  while (path && out.length < MOST_SONGS) {
    let page: { items?: { item?: ApiTrack; track?: ApiTrack }[]; next?: string | null };
    try {
      page = (await spotifyApi(path, token)) as typeof page;
    } catch (e) {
      // Apps still on the API from before February 2026 have /tracks instead.
      if ((e as { status?: number }).status !== 404 || !path.includes("/items")) throw e;
      path = path.replace("/items", "/tracks");
      continue;
    }
    for (const row of page.items ?? []) {
      const t = row.item ?? row.track;
      if (!t?.id || !t.name || t.type === "episode") continue;
      out.push(
        song("sp", t.id, t.artists?.[0]?.name ?? "Unknown artist", t.name, t.album?.images?.[1]?.url ?? t.album?.images?.[0]?.url, t.album?.release_date, {
          spotify: t.external_urls?.spotify ?? `https://open.spotify.com/track/${t.id}`,
        })
      );
    }
    path = page.next ? page.next.replace("https://api.spotify.com/v1", "") : null;
  }
  return out;
}

/** A song from a service, as a Pulsar record. */
export function song(
  prefix: string,
  id: string,
  artist: string,
  title: string,
  artwork: string | null | undefined,
  date: string | null | undefined,
  links: Partial<Release>
): Release {
  return {
    id: `${prefix}:${id}`,
    title,
    artist,
    type: "single",
    artwork_url: artwork ?? "",
    release_date: date && /^\d{4}/.test(date) ? (date.length === 4 ? `${date}-01-01` : date) : "",
    genre: null,
    tags: [],
    mood: null,
    spotify: null,
    apple_music: null,
    tidal: null,
    soundcloud: null,
    youtube_music: null,
    boomplay: null,
    created_at: "",
    curator_note: null,
    ...links,
  } as Release;
}
