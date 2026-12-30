/**
 * Apple Music — MusicKit JS. Uses a developer token (minted server-side at
 * /api/apple-token from an Apple Developer MusicKit key) and a Music User Token
 * obtained via an in-page authorize() popup — no full-page redirect.
 *
 * Enable by setting NEXT_PUBLIC_APPLE_MUSIC_ENABLED=true and the server env
 * APPLE_TEAM_ID / APPLE_KEY_ID / APPLE_PRIVATE_KEY (requires a paid Apple
 * Developer membership).
 */

import { WAIT, within } from "../net";
import type { Release } from "../types";
import {
  searchTerm,
  pickFor,
  catalogId,
  DEFAULT_EXPORT,
  forgetPlaylists,
  leftoverNote,
  madePlaylist,
  missingFrom,
  partialNote,
  rememberPlaylist,
  type BuildResult,
  type DspProvider,
  type ExportDepth,
  type ProgressFn,
} from "./shared";
import { HttpError, inWords, isGone, matchAll, notes, StopError, unsureNote, waitAsTold } from "./asking";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    MusicKit?: any;
  }
}

let ENABLED = process.env.NEXT_PUBLIC_APPLE_MUSIC_ENABLED === "true";
export function setAppleEnabled(v: boolean) {
  ENABLED = v;
}
const MUSICKIT_SRC = "https://js-cdn.music.apple.com/musickit/v3/musickit.js";

let musicKitReady: Promise<any> | null = null;

/** Newer than the one MusicKit was started with, once that has run out. */
let newerPass: string | null = null;
async function developerToken(init?: RequestInit): Promise<string> {
  const res = await fetch("/api/apple-token", { ...init, signal: within(WAIT.quick) });
  if (!res.ok) throw new Error("Apple Music is not configured on the server.");
  const { token } = await res.json();
  if (!token) throw new Error("Apple Music developer token unavailable.");
  return token;
}

/** The configured MusicKit instance: the export and the player share one. */
export async function loadMusicKit(): Promise<any> {
  if (musicKitReady) return musicKitReady;
  musicKitReady = (async () => {
    const token = await developerToken();

    // Inject the MusicKit script once.
    if (!window.MusicKit) {
      const script = new Promise<void>((resolve, reject) => {
        const s = document.createElement("script");
        s.src = MUSICKIT_SRC;
        s.async = true;
        s.onload = () => resolve();
        s.onerror = () => reject(new Error("Failed to load MusicKit."));
        document.head.appendChild(s);
      });
      await withTimeout(script, WAIT.quick);
    }
    await window.MusicKit.configure({
      developerToken: token,
      app: { name: "Pulsar", build: "1.0" },
    });
    return window.MusicKit.getInstance();
  })();
  // A failed load used to stay cached for the life of the page, so every retry
  // re-threw the same error without trying again. Forget it on failure.
  musicKitReady.catch(() => {
    musicKitReady = null;
  });
  return musicKitReady;
}

/**
 * Start loading MusicKit ahead of the click. Exported so the export sheet can
 * call it when it opens: authorize() opens a popup, and browsers only allow a
 * popup inside the user's click. Loading MusicKit (a token fetch plus a script)
 * AFTER the click spent that activation, so Safari — and often Chrome — blocked
 * the Apple sign-in window and the export failed before it began.
 */
export function prepareAppleMusic(): void {
  if (!ENABLED || typeof window === "undefined") return;
  loadMusicKit().catch(() => {
    musicKitReady = null; // let a later attempt retry
  });
}

class AppleFatalError extends StopError {}

/** authorize() can wait forever on a popup the user abandoned; don't let it. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timed out")), ms)),
  ]);
}

/** The instance whose user token a 401/403 should invalidate. */
let currentMusic: any = null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function amApi(music: any, path: string, init?: RequestInit, attempt = 0): Promise<any> {
  const pass = newerPass ?? music.developerToken;
  const res = await fetch(`https://api.music.apple.com${path}`, {
    ...init,
    signal: within(WAIT.lookup, init?.signal),
    headers: {
      Authorization: `Bearer ${pass}`,
      // Catalogue reads work signed out; only library calls need the user.
      ...(music.musicUserToken ? { "Music-User-Token": music.musicUserToken } : {}),
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  // A big crate is a hundred quick searches. A 429 used to be swallowed as "not
  // on Apple Music", record after record.
  if (res.status === 429) {
    await waitAsTold("Apple Music", res, attempt);
    return amApi(music, path, init, attempt + 1);
  }
  if (res.status >= 500 && attempt < 2 && (init?.method ?? "GET") === "GET") {
    await sleep(600 * (attempt + 1));
    return amApi(music, path, init, attempt + 1);
  }
  // 401 is about Pulsar's own pass, which runs out in a page left open for
  // days. It has nothing to do with the listener, who stays signed in.
  if (res.status === 401) {
    const current = () => newerPass ?? music.developerToken;
    if (pass === current() && attempt < 2) newerPass = await developerToken({ cache: "reload" }).catch(() => pass);
    if (pass !== current()) return amApi(music, path, init, attempt + 1);
    throw new AppleFatalError("Apple Music rejected the developer token. Check APPLE_TEAM_ID, APPLE_KEY_ID and APPLE_PRIVATE_KEY on the server.");
  }
  if (res.status === 403) {
    // MusicKit hands back a cached Music User Token from authorize(); if it was
    // revoked, every later export reused it and failed identically. Drop it so
    // the next attempt asks again.
    try {
      await currentMusic?.unauthorize?.();
    } catch {
      /* best effort */
    }
    throw new AppleFatalError("Apple Music refused access. This account needs an active Apple Music subscription.");
  }
  if (!res.ok) throw new HttpError(res.status, `Apple Music API ${res.status}`);
  return res.status === 204 ? null : res.json();
}

const named = (x: any) => ({ artist: x?.attributes?.artistName, title: x?.attributes?.name });

/** The songs of an album, or the one it is known by (Apple marks its popular tracks). */
async function songsOf(music: any, storefront: string, album: string, depth: ExportDepth): Promise<string[]> {
  const songs: any[] = [];
  let next: string | null = `/v1/catalog/${storefront}/albums/${album}/tracks?limit=100`;
  while (next && songs.length < 300) {
    const page: any = await amApi(music, next);
    songs.push(...(page?.data ?? []).filter((t: any) => t?.type === "songs" && t?.id));
    next = page?.next ?? null;
  }
  if (depth === "songs") {
    const lead = songs.find((t: any) => t?.meta?.popularity >= 0.7) ?? songs[0];
    return lead ? [String(lead.id)] : [];
  }
  return songs.map((t: any) => String(t.id));
}

/**
 * Song ids for one release. Albums and EPs expand to their full tracklist (as
 * Spotify's provider does); singles resolve to one song. Every match is
 * artist-checked: this took the first search hit whatever it was, so a common
 * title could drop a stranger's song into the playlist.
 */
export async function songIdsFor(
  music: any,
  storefront: string,
  r: Release,
  depth: ExportDepth = "albums",
  onError?: (e: Error) => void
): Promise<string[]> {
  const term = encodeURIComponent(searchTerm(r));
  try {
    // Chart records link straight to their Apple album: use it rather than
    // re-searching. Falls back to search if it isn't in this storefront.
    const direct = catalogId(r, "apple_music");
    if (direct?.kind === "track") return [direct.id];
    if (direct) {
      const ids = await songsOf(music, storefront, direct.id, depth).catch((e) => {
        if (isGone(e)) return [];
        throw e;
      });
      if (ids.length) return ids;
    }
    if (r.type === "album" || r.type === "ep") {
      const found = await amApi(music, `/v1/catalog/${storefront}/search?types=albums&limit=5&term=${term}`);
      const album = pickFor<any>(r, found?.results?.albums?.data ?? [], named, true);
      if (album?.id) {
        const ids = await songsOf(music, storefront, album.id, depth);
        if (ids.length) return ids;
      }
    }
    const found = await amApi(music, `/v1/catalog/${storefront}/search?types=songs&limit=5&term=${term}`);
    const song = pickFor<any>(r, found?.results?.songs?.data ?? [], named, true);
    return song?.id ? [String(song.id)] : [];
  } catch (e) {
    if (e instanceof StopError) throw e;
    // A failed lookup is not "not on Apple Music": report it.
    onError?.(e instanceof Error ? e : new Error(String(e)));
    return [];
  }
}

/** Sign in to Apple Music. Call it from a click: it opens a pop-up. */
export async function authorizeApple(): Promise<any> {
  const music = await loadMusicKit();
  currentMusic = music;
  try {
    // A popup: it only opens inside the user's click, which is why the sheet
    // preloads MusicKit (prepareAppleMusic) before anyone taps export.
    await withTimeout(music.authorize(), 120_000); // sets music.musicUserToken
  } catch {
    throw new Error("Apple Music sign-in didn't open or was closed. Allow pop-ups for this site and try again.");
  }
  if (!music.musicUserToken) throw new Error("Apple Music sign-in didn't complete.");
  return music;
}

export const appleProvider: DspProvider = {
  key: "apple_music",
  label: "Apple Music",
  configured: () => ENABLED,

  async disconnect() {
    try {
      const music = currentMusic ?? (musicKitReady ? await musicKitReady : null);
      await music?.unauthorize?.();
    } catch {
      /* nothing to forget */
    }
    forgetPlaylists("apple_music");
  },

  async createPlaylist(name, releases, onProgress?: ProgressFn, options = DEFAULT_EXPORT): Promise<BuildResult | "redirecting"> {
    const music = await authorizeApple();
    const storefront = music.storefrontId || "us";

    const { ids: wanted, found: addedReleases, unmatched, unsure } = await matchAll(
      "Apple Music",
      releases,
      (r, failed) => songIdsFor(music, storefront, r, options.depth, failed),
      onProgress
    );
    const trackData = wanted.map((id) => ({ id, type: "songs" as const }));

    const BATCH = 100;
    const append = async (id: string, list: typeof trackData): Promise<{ added: number; stopped?: Error }> => {
      let added = 0;
      for (let i = 0; i < list.length; i += BATCH) {
        const data = list.slice(i, i + BATCH);
        try {
          await amApi(music, `/v1/me/library/playlists/${id}/tracks`, { method: "POST", body: JSON.stringify({ data }) });
        } catch (e) {
          return { added, stopped: e instanceof Error ? e : new Error(String(e)) };
        }
        added += data.length;
      }
      return { added };
    };
    const result = (id: string | undefined, extra: Partial<BuildResult>): BuildResult => {
      const url = id ? `https://music.apple.com/library/playlist/${id}` : "https://music.apple.com/library";
      if (id) rememberPlaylist("apple_music", name, id, url);
      return {
        provider: "apple_music",
        url,
        name,
        addedReleases,
        totalReleases: releases.length,
        trackCount: trackData.length,
        unmatched,
        ...extra,
        note: notes(extra.note, unsureNote("Apple Music", unsure)),
      };
    };

    // This crate's playlist from last time. Apple's API can add songs to a
    // library playlist and can't remove any, so an update adds what is missing
    // and says what it had to leave.
    const made = options.fresh ? null : madePlaylist("apple_music", name);
    if (made) {
      let have: string[] | null = [];
      try {
        let next: string | null = `/v1/me/library/playlists/${made.id}/tracks?limit=100`;
        while (next && have.length < 2000) {
          const page: any = await amApi(music, next);
          for (const t of page?.data ?? []) {
            const id = t?.attributes?.playParams?.catalogId ?? t?.id;
            if (id) have.push(String(id));
          }
          next = page?.next ?? null;
        }
      } catch (e) {
        // An empty library playlist answers 404 too, and so does a deleted one.
        // Anything else says nothing about the playlist: making another because
        // this one couldn't be read just now leaves two.
        if (!isGone(e)) throw e instanceof StopError ? e : new Error(`Couldn't read the playlist you made before. ${inWords(e as Error)}. Try again in a moment.`);
        have = null;
      }
      if (have) {
        const todo = new Set(missingFrom(have, wanted));
        const r = await append(made.id, trackData.filter((t) => todo.has(t.id)));
        const want = new Set(wanted);
        return result(made.id, {
          updated: true,
          addedTracks: r.added,
          trackCount: wanted.length - todo.size + r.added,
          note: r.stopped
            ? partialNote("Apple Music", r.added, todo.size, r.stopped.message)
            : leftoverNote("Apple Music", have.filter((id) => !want.has(id)).length),
        });
      }
      forgetPlaylists("apple_music", name);
    }

    // Create with the first batch, append the rest: one request carrying an
    // entire large crate risks the API's request limits and fails all-or-nothing.
    const created = await amApi(music, "/v1/me/library/playlists", {
      method: "POST",
      body: JSON.stringify({
        attributes: { name, description: "Made with Pulsar — music discovery." },
        relationships: { tracks: { data: trackData.slice(0, BATCH) } },
      }),
    });
    const id = created?.data?.[0]?.id as string | undefined;
    const first = Math.min(BATCH, trackData.length);
    const r = id ? await append(id, trackData.slice(BATCH)) : { added: 0, stopped: undefined };
    return result(id, {
      trackCount: first + r.added,
      note: r.stopped ? partialNote("Apple Music", first + r.added, trackData.length, r.stopped.message) : undefined,
    });
  },
};
