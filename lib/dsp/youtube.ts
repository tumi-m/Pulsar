/**
 * YouTube Music — Google OAuth (Authorization Code + PKCE) + YouTube Data API v3.
 *
 * Needs NEXT_PUBLIC_GOOGLE_CLIENT_ID (public) and GOOGLE_CLIENT_SECRET
 * (server-only, used by /api/youtube-token) from a Google Cloud OAuth
 * "Web application" whose authorised JavaScript origin and redirect URI are
 * this site's origin. The `youtube` scope is sensitive, so for public use the
 * consent screen must be verified by Google.
 *
 * Note: each track search costs 100 quota units (default 10k/day ≈ 100 lookups).
 */

import { WAIT, within } from "../net";
import type { Release } from "../types";
import { bestHit, squash, type Snippet } from "../youtubeMatch";
import {
  base64url,
  cleanUrl,
  clearToken,
  randomString,
  readToken,
  redirectUri,
  saveToken,
  searchTerm,
  plainTitle,
  sha256,
  type BuildResult,
  type DspProvider,
  type ProgressFn,
  DEFAULT_EXPORT,
  forgetPlaylists,
  madePlaylist,
  rememberPlaylist,
  readSession,
  newOAuthState,
  checkOAuthState,
  setAuthError,
  takeAuthError,
} from "./shared";
import { GONE_AFTER, HttpError, inWords, isGone, notes, StopError, unsureNote, waitAsTold } from "./asking";

// Build-time inline, overlaid at runtime by /api/dsp-config (see
// ensureDspConfig in ./index.ts) so setting the env var works without a
// redeploy.
let CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? "";
export function setGoogleClientId(id: string) {
  if (id) CLIENT_ID = id;
}
const SCOPE = "https://www.googleapis.com/auth/youtube";
const VERIFIER_KEY = "pulsar_youtube_verifier";

// Mirrored into localStorage because some mobile browsers drop sessionStorage
// across the OAuth round-trip, which would strand the user in a redirect loop.
function setVerifier(v: string) {
  try {
    sessionStorage.setItem(VERIFIER_KEY, v);
    localStorage.setItem(VERIFIER_KEY, v);
  } catch {
    /* storage unavailable */
  }
}
function getVerifier(): string | null {
  try {
    return sessionStorage.getItem(VERIFIER_KEY) ?? localStorage.getItem(VERIFIER_KEY);
  } catch {
    return null;
  }
}
function clearVerifier() {
  try {
    sessionStorage.removeItem(VERIFIER_KEY);
    localStorage.removeItem(VERIFIER_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Authorization Code + PKCE.
 *
 * NOT the implicit flow: Google deprecated `response_type=token` and no longer
 * supports it for new integrations, so a freshly-created OAuth client cannot
 * use it at all. The code is exchanged for a token by /api/youtube-token,
 * because Google's Web-application client type requires the client secret on
 * the exchange and a secret must never reach the browser.
 */
export async function beginAuth() {
  const verifier = randomString(48);
  const challenge = base64url(await sha256(verifier));
  setVerifier(verifier);
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPE,
    state: newOAuthState("youtube"),
    include_granted_scopes: "true",
    access_type: "online",
    code_challenge_method: "S256",
    code_challenge: challenge,
  });
  // Ask for consent the first time only. Google's web clients can't renew a
  // session without a server-held secret, so a later export does go back to
  // Google, but without `prompt` it returns straight away.
  if (!readSession("youtube")) params.set("prompt", "consent");
  window.location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/** Fatal for the whole export — callers must stop rather than skip a track. */
class YouTubeFatalError extends StopError {
  constructor(message: string, readonly reason = "") {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function errorReason(res: Response): Promise<string> {
  try {
    const body = await res.clone().json();
    return body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? "";
  } catch {
    return "";
  }
}

export async function api(path: string, token: string, init?: RequestInit, attempt = 0): Promise<Record<string, unknown> & { nextPageToken?: string; items?: unknown[]; id?: string }> {
  const res = await fetch(`https://www.googleapis.com/youtube/v3${path}`, {
    ...init,
    signal: within(WAIT.lookup, init?.signal),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  if (res.status === 401) {
    const reason = await errorReason(res);
    if (/youtubeSignupRequired/i.test(reason)) {
      // Not an expired session: this Google account has no YouTube channel, so
      // it can't own a playlist. Calling it "expired" sent people round the
      // consent screen in a loop, spending quota each time.
      throw new YouTubeFatalError(
        "This Google account doesn't have a YouTube channel yet, so it can't own a playlist. " +
          "Create one at youtube.com/create_channel, then export again."
      );
    }
    // Kept, it was sent again until its hour was up, and refused every time.
    clearToken("youtube");
    throw new YouTubeFatalError("YouTube session expired — reconnect to continue.");
  }
  if (res.status === 429 || (res.status === 403 && /rateLimit/i.test(await errorReason(res)))) {
    await waitAsTold("YouTube", res, attempt);
    return api(path, token, init, attempt + 1);
  }
  // 409 is YouTube's word for a song that arrived while it was still busy with
  // the last one: nothing was done, so it can be sent again. Any other write
  // that failed may have been carried out.
  if (attempt < 2 && (res.status === 409 || (res.status >= 500 && (init?.method ?? "GET") === "GET"))) {
    await sleep(700 * (attempt + 1));
    return api(path, token, init, attempt + 1);
  }
  if (res.status === 403) {
    // The YouTube Data API is quota-metered: a search costs 100 units against
    // a 10,000/day default shared by the whole project.
    const reason = await errorReason(res);
    if (/quota|dailyLimit/i.test(reason)) {
      throw new YouTubeFatalError(
        "YouTube's daily API quota is used up (about 65 records a day across everyone using " +
          "this Pulsar). It resets at midnight Pacific time; the owner can request more in Google Cloud."
      );
    }
    if (/accessNotConfigured|SERVICE_DISABLED/i.test(reason)) {
      throw new YouTubeFatalError(
        "The YouTube Data API v3 isn't enabled in this app's Google Cloud project. The site " +
          "owner needs to enable it, then you can export again."
      );
    }
    throw new YouTubeFatalError(
      "YouTube refused the request. If the app isn't verified by Google yet, add this " +
        "account as a test user on the OAuth consent screen.",
      reason
    );
  }
  if (!res.ok) throw new HttpError(res.status, `YouTube API ${res.status}`);
  return res.json();
}
/**
 * Videos already found, by record. A search costs 100 of the day's 10,000 quota
 * units and everything else costs next to nothing, so exporting a crate again
 * after adding two records should spend two searches, not forty.
 */
const FOUND_KEY = "pulsar_yt_found_v1";
const foundKey = (r: Release) => `${squash(r.artist)}|${squash(plainTitle(r))}`;
export function foundBefore(r: Release): string | null {
  try {
    return JSON.parse(localStorage.getItem(FOUND_KEY) || "{}")[foundKey(r)] ?? null;
  } catch {
    return null;
  }
}
export function rememberFound(r: Release, id: string) {
  try {
    const all = Object.entries(JSON.parse(localStorage.getItem(FOUND_KEY) || "{}"));
    localStorage.setItem(FOUND_KEY, JSON.stringify(Object.fromEntries([...all.slice(-499), [foundKey(r), id]])));
  } catch {
    /* ignore */
  }
}

function forgetFound(r: Release) {
  try {
    const all = JSON.parse(localStorage.getItem(FOUND_KEY) || "{}");
    delete all[foundKey(r)];
    localStorage.setItem(FOUND_KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
}

async function videoIdFor(r: Release, token: string): Promise<string | null> {
  const known = foundBefore(r);
  if (known) return known;
  const q = encodeURIComponent(searchTerm(r));
  // videoCategoryId=10 is YouTube's Music category; five results so one can be
  // checked against the record. A search costs the same 100 units at any size.
  const found = await api(
    `/search?part=snippet&type=video&videoCategoryId=10&maxResults=5&q=${q}`,
    token
  );
  const items = (found?.items ?? []) as { id?: { videoId?: string }; snippet?: Snippet }[];
  const id = bestHit(r.artist, plainTitle(r), items)?.id?.videoId ?? null;
  if (id) rememberFound(r, id);
  return id;
}

const urlOf = (id: string) => `https://music.youtube.com/playlist?list=${id}`;

export const youtubeProvider: DspProvider = {
  key: "youtube_music",
  label: "YouTube Music",
  configured: () => CLIENT_ID.length > 0,

  // One video per record either way: YouTube has albums as single uploads far
  // more reliably than as tracklists, and the quota wouldn't cover them.
  async createPlaylist(name, releases, onProgress?: ProgressFn, options = DEFAULT_EXPORT): Promise<BuildResult | "redirecting"> {
    const token = readToken("youtube", 5 * 60_000); // enough to outlast a big crate
    if (!token) {
      // A failed sign-in left a reason: show it rather than bouncing the user
      // back to Google's consent screen, which is what made this a loop.
      const authErr = takeAuthError("youtube");
      if (authErr) throw new Error(authErr);
      await beginAuth();
      return "redirecting";
    }
    // Search and add as we go, creating the playlist at the FIRST match. The
    // project's whole daily quota is ~65 records (100 units per search, 50 per
    // add), so searching an entire large crate before creating anything — the
    // previous order — spent it all on searches and created nothing. Adding as
    // we go keeps what was built when the quota runs out, and creating only at
    // the first match still means a crate with no matches creates nothing.
    let playlistId: string | null = null;
    let trackCount = 0;
    let matchedReleases = 0;
    let insertFailures = 0;
    const unmatched: string[] = [];
    const added = new Set<string>();
    const counted = new Set<string>();
    let addedTracks = 0;

    /** What is in a playlist. Costs one unit a page. */
    const read = async (id: string) => {
      let page = "";
      do {
        const res = await api(
          `/playlistItems?part=contentDetails&maxResults=50&playlistId=${encodeURIComponent(id)}${page ? `&pageToken=${page}` : ""}`,
          token.access_token
        );
        for (const it of (res?.items ?? []) as { contentDetails?: { videoId?: string } }[]) {
          if (it.contentDetails?.videoId) added.add(it.contentDetails.videoId);
        }
        page = res?.nextPageToken ?? "";
      } while (page && added.size < 1000);
    };

    // This crate's playlist from last time, if it is still there.
    const made = options.fresh ? null : madePlaylist("youtube_music", name);
    if (made) {
      try {
        await read(made.id);
        playlistId = made.id;
      } catch (e) {
        // Deleted, or another account's: make a new one. Not being able to read
        // it just now is neither, and making another then leaves two.
        if (!isGone(e) && !(e instanceof YouTubeFatalError && /playlist/i.test(e.reason))) {
          throw e instanceof StopError ? e : new Error(`Couldn't read the playlist you made before. ${inWords(e as Error)}. Try again in a moment.`);
        }
        forgetPlaylists("youtube_music", name);
        added.clear();
      }
    }

    const create = async (): Promise<string> => {
      const playlist = await api("/playlists?part=snippet,status", token.access_token, {
        method: "POST",
        body: JSON.stringify({
          // YouTube caps titles at 150 characters.
          snippet: { title: name.slice(0, 150), description: "Made with Pulsar — music discovery." },
          status: { privacyStatus: "private" },
        }),
      });
      if (!playlist?.id) throw new Error("YouTube didn't return a playlist.");
      // Before anything goes in, and whatever happens next: an export that is
      // cancelled or breaks off carries on in this one, not in another.
      rememberPlaylist("youtube_music", name, playlist.id, urlOf(playlist.id));
      return playlist.id;
    };

    const unsure = new Set<number>();
    let inARow = 0;
    /** Find one record's video and see that it is in the playlist. */
    const add = async (i: number) => {
      const r = releases[i];
      try {
        const videoId = await videoIdFor(r, token.access_token);
        if (!videoId) unmatched.push(`${r.artist} — ${r.title}`);
        else {
          if (!added.has(videoId)) {
            playlistId ??= await create();
            try {
              await api("/playlistItems?part=snippet", token.access_token, {
                method: "POST",
                body: JSON.stringify({
                  snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } },
                }),
              });
            } catch (e) {
              // Turned down, for this video: it is no use asking again.
              if (!(e instanceof HttpError && e.status < 500)) throw e;
              if (isGone(e)) forgetFound(r); // taken down since it was found
              insertFailures++;
              unsure.delete(i);
              return;
            }
            added.add(videoId);
            addedTracks++;
          }
          // In the playlist now, or already: from last time, or another record.
          matchedReleases++;
          if (!counted.has(videoId)) trackCount++;
          counted.add(videoId);
        }
        unsure.delete(i);
        inARow = 0;
      } catch (e) {
        if (e instanceof StopError) throw e;
        unsure.add(i);
        if (++inARow >= GONE_AFTER) throw new StopError(`YouTube stopped answering. ${inWords(e as Error)}.`);
      }
    };

    let stopped: string | undefined;
    let i = 0;
    try {
      for (; i < releases.length; i++) {
        await add(i);
        onProgress?.(Math.min(i + 1, releases.length - unsure.size), releases.length);
      }
      if (unsure.size) {
        // One that went in without YouTube saying so mustn't go in twice.
        if (playlistId) await read(playlistId).catch(() => {});
        inARow = 0;
        for (const again of [...unsure]) await add(again);
      }
      onProgress?.(releases.length, releases.length);
    } catch (e) {
      // Keep what was built: the playlist exists and holds what was added.
      if (!(e instanceof StopError) || !playlistId || !trackCount) throw e;
      stopped = `Stopped after ${i} of ${releases.length} records: ${e.message}`;
    }

    if (!playlistId || trackCount === 0) {
      if (unsure.size) throw new Error("Couldn't reach YouTube to look the records up. Check your connection and try again.");
      if (insertFailures > 0) {
        throw new Error("YouTube created the playlist but wouldn't add any videos to it. Try again in a moment.");
      }
      throw new Error(
        `None of the ${releases.length} record${releases.length === 1 ? "" : "s"} could be found on YouTube, so no playlist was created.`
      );
    }
    const note = stopped ?? notes(
      insertFailures > 0 ? `${insertFailures} video${insertFailures === 1 ? "" : "s"} couldn't be added.` : undefined,
      unsureNote("YouTube", [...unsure].map((n) => `${releases[n].artist} — ${releases[n].title}`))
    );
    const url = urlOf(playlistId);
    rememberPlaylist("youtube_music", name, playlistId, url);
    return {
      provider: "youtube_music",
      url,
      updated: Boolean(made) && playlistId === made?.id,
      addedTracks,
      name,
      addedReleases: matchedReleases,
      totalReleases: releases.length,
      trackCount,
      note,
      unmatched,
    };
  },

  disconnect() {
    clearToken("youtube");
    clearVerifier();
    forgetPlaylists("youtube_music");
  },

  async completeRedirect(): Promise<boolean> {
    const url = new URL(window.location.href);
    const stateCheck = checkOAuthState("youtube", url.searchParams.get("state"));
    if (stateCheck === "other") return false;
    if (stateCheck === "mismatch") {
      // Not a sign-in this browser started. Don't spend the code.
      cleanUrl();
      clearVerifier();
      setAuthError("youtube", "YouTube sign-in couldn't be verified. Please try exporting again.");
      return false;
    }

    const oauthError = url.searchParams.get("error");
    const code = url.searchParams.get("code");
    const verifier = getVerifier();
    cleanUrl(); // tidy the address bar whatever the outcome

    // Every failure below used to be a bare `return false`: no message, and on
    // a failed exchange the spent verifier was left behind. The export then
    // found no token and sent the user straight back to Google's consent
    // screen — a silent loop with no way to learn what was wrong. Each exit
    // now leaves a reason the export surfaces instead of redirecting again.
    if (oauthError) {
      setAuthError(
        "youtube",
        oauthError === "access_denied"
          ? "YouTube sign-in was cancelled. Export again to retry."
          : `Google refused the sign-in ("${oauthError}"). Check the OAuth client's authorised redirect URI is exactly ${redirectUri()}.`
      );
      clearVerifier();
      return false;
    }
    if (!code || !verifier) {
      setAuthError("youtube", "YouTube sign-in didn't complete (the browser lost its sign-in state). Please try again.");
      clearVerifier();
      return false;
    }

    try {
      const res = await fetch("/api/youtube-token", {
        method: "POST",
        signal: within(WAIT.lookup),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, verifier, redirectUri: redirectUri() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.access_token) {
        setAuthError(
          "youtube",
          `YouTube sign-in failed: ${data.error || `the token exchange returned ${res.status}`}.`
        );
        return false;
      }
      saveToken("youtube", data.access_token, data.expires_in ?? 3600);
      return true;
    } catch {
      setAuthError("youtube", "YouTube sign-in failed: couldn't reach the server to finish it. Please try again.");
      return false;
    } finally {
      // A verifier is single-use. Leaving a spent one behind poisoned the next attempt.
      clearVerifier();
    }
  },
};
