/**
 * TIDAL — Authorization Code + PKCE, no client secret.
 *
 * WHY THIS EXISTS
 *
 * TIDAL is the only remaining major service whose playlist-write API is open to
 * new applications. Deezer stopped issuing tokens to new apps and SoundCloud's
 * API is closed, so the realistic ceiling for native export is Spotify + Apple +
 * YouTube + TIDAL, and this is the fourth.
 *
 * It uses the same flow as ./spotify.ts — Authorization Code with PKCE, public
 * client, no secret — so this file is deliberately shaped like that one.
 *
 * ⚠ WRITTEN AGAINST DOCUMENTATION, NOT AGAINST A LIVE API.
 *
 * The session that wrote this could not reach openapi.tidal.com (egress
 * blocked), so no request here has ever been executed. The endpoint paths, the
 * JSON:API envelopes and the search response shape are from TIDAL's published
 * contract and are the most likely thing to be wrong on first run.
 *
 * Two deliberate consequences:
 *   1. Nothing activates until a client id is configured — `configured()`
 *      returns false, so the export sheet keeps offering CSV as it does today.
 *      An unverified provider cannot break a working feature.
 *   2. Errors are surfaced verbatim rather than swallowed. When you first run
 *      this, a wrong path will say so — `TIDAL API 404 at /playlists` — instead
 *      of quietly producing an empty playlist. That is the difference between
 *      ten minutes of fixing and a day of guessing.
 *
 * Access note: TIDAL approves Open API access per client id rather than issuing
 * it instantly, so the id has to be requested before any of this can run.
 *   https://developer.tidal.com/documentation
 */

import { WAIT, within } from "../net";
import type { Release } from "../types";
import { normaliseArtist } from "../match";
import {
  base64url,
  clearToken,
  cleanUrl,
  randomString,
  readSession,
  readToken,
  redirectUri,
  saveToken,
  setAuthError,
  sha256,
  searchTerm,
  sameTitle,
  catalogId,
  takeAuthError,
  type BuildResult,
  type DspProvider,
  type ExportDepth,
  type ProgressFn,
  DEFAULT_EXPORT,
  covers,
  forgetPlaylists,
  leftoverNote,
  madePlaylist,
  missingFrom,
  partialNote,
  rememberPlaylist,
  renewToken,
  newOAuthState,
  rememberAuthClient,
  authClient,
  checkOAuthState,
} from "./shared";

let CLIENT_ID = process.env.NEXT_PUBLIC_TIDAL_CLIENT_ID ?? "";
export function setTidalClientId(id: string) {
  if (id) CLIENT_ID = id;
}

const AUTH_URL = "https://login.tidal.com/authorize";
const TOKEN_URL = "https://auth.tidal.com/v1/oauth2/token";
const API_BASE = "https://openapi.tidal.com/v2";

/** Only what an export needs: find tracks, make a playlist, put them in it. */
// search.read: catalogue search with a user token may require it, and without
// it every lookup would 403 in a way "reconnect" can never fix. Changing this
// string forces a clean re-consent for existing tokens (see readScopes).
const SCOPES = "playlists.write playlists.read collection.read user.read search.read";
const SCOPE_KEY = "pulsar_tidal_scopes";
const VERIFIER_KEY = "pulsar_tidal_verifier";
const JUST_AUTHED = "pulsar_tidal_just_authed";

/** TIDAL requires a country code on catalogue reads. */
function countryCode(): string {
  try {
    const loc = navigator.language.split("-")[1];
    return loc && /^[A-Z]{2}$/i.test(loc) ? loc.toUpperCase() : "US";
  } catch {
    return "US";
  }
}

// Mirrored to localStorage: some mobile browsers drop sessionStorage across the
// OAuth round-trip, which strands the user in a redirect loop.
function setVerifier(v: string) {
  try {
    sessionStorage.setItem(VERIFIER_KEY, v);
    localStorage.setItem(VERIFIER_KEY, v);
  } catch {
    /* storage unavailable — auth will fail loudly rather than silently */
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
function safeGet(k: string): string | null {
  try {
    return sessionStorage.getItem(k);
  } catch {
    return null;
  }
}
function safeSet(k: string, v: string) {
  try {
    sessionStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
}
function safeRemove(k: string) {
  try {
    sessionStorage.removeItem(k);
  } catch {
    /* ignore */
  }
}
/** A working token that covers what an export needs, renewed if it has to be. */
async function tidalToken(minValidityMs: number): Promise<string | null> {
  const session = readSession("tidal");
  if (!session) return null;
  let granted = session.scope;
  try {
    granted ??= localStorage.getItem(SCOPE_KEY) ?? "";
  } catch {
    granted ??= "";
  }
  if (!covers(granted, SCOPES)) return null;
  if (readToken("tidal", minValidityMs)) return session.access_token;
  return (await renewToken("tidal", TOKEN_URL, CLIENT_ID))?.access_token ?? null;
}

async function beginAuth() {
  const verifier = randomString(48);
  const challenge = base64url(await sha256(verifier));
  setVerifier(verifier);
  rememberAuthClient("tidal", CLIENT_ID);
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: "code",
    redirect_uri: redirectUri(),
    scope: SCOPES,
    state: newOAuthState("tidal"),
    code_challenge_method: "S256",
    code_challenge: challenge,
  });
  window.location.href = `${AUTH_URL}?${params.toString()}`;
}

/** Fatal for the whole export — callers must stop rather than skip a track. */
class TidalAuthError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Minimal shapes of the TIDAL JSON:API responses this code reads. */
interface TidalResource {
  type?: string;
  id?: string;
  attributes?: {
    name?: string;
    artistName?: string;
    artists?: { name?: string }[];
  };
}

async function api(
  path: string,
  token: string,
  init?: RequestInit,
  attempt = 0
): Promise<Record<string, unknown>> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    signal: within(WAIT.lookup, init?.signal),
    headers: {
      Authorization: `Bearer ${token}`,
      // TIDAL's v2 API is JSON:API — the vnd.api+json content type is required
      // on writes and it rejects application/json with a 415.
      Accept: "application/vnd.api+json",
      ...(init?.body ? { "Content-Type": "application/vnd.api+json" } : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (res.status === 429 && attempt < 3) {
    const wait = Number(res.headers.get("Retry-After") ?? "2");
    await sleep(Math.min(Math.max(wait, 1), 10) * 1000);
    return api(path, token, init, attempt + 1);
  }
  if (res.status === 401) {
    clearToken("tidal");
    throw new TidalAuthError("TIDAL session expired — tap export again to reconnect.");
  }
  if (res.status === 403) {
    throw new TidalAuthError(
      "TIDAL refused the request (403). The usual cause is that this client id " +
        "hasn't been approved for Open API access yet, or the token is missing the " +
        "playlists.write scope — disconnect and reconnect to re-consent."
    );
  }
  // Reads only: a POST that failed may still have been carried out, and sending
  // it again makes a second playlist, or every song twice.
  if (res.status >= 500 && attempt < 2 && (init?.method ?? "GET").toUpperCase() === "GET") {
    await sleep(600 * (attempt + 1));
    return api(path, token, init, attempt + 1);
  }
  if (!res.ok) {
    // Say WHERE it failed. Because these paths are unverified, the first real
    // run is a debugging session and a bare status code wastes it.
    let detail = "";
    try {
      const body = await res.json();
      detail = body?.errors?.[0]?.detail ?? body?.errors?.[0]?.title ?? "";
    } catch {
      /* no JSON body */
    }
    throw new Error(`TIDAL API ${res.status} at ${path}${detail ? ` — ${detail}` : ""}`);
  }
  return res.status === 204 ? {} : ((await res.json()) as Record<string, unknown>);
}

const normalise = (s: string) =>
  normaliseArtist(s.replace(/\(.*?\)|\[.*?\]/g, ""));

/** Does a TIDAL result actually belong to the artist we asked for? */
export function tidalArtistMatches(want: string, got: string | undefined): boolean {
  const w = normalise(want);
  const g = normalise(got ?? "");
  return g.length > 0 && (g.includes(w) || w.includes(g));
}

/** JSON:API resource identifier. */
interface Ref {
  id?: string;
  type?: string;
}
interface TidalNode {
  id?: string;
  type?: string;
  attributes?: { title?: string; name?: string };
  relationships?: Record<string, { data?: Ref[] | Ref | null }>;
}

const refs = (rel: { data?: Ref[] | Ref | null } | undefined): Ref[] =>
  Array.isArray(rel?.data) ? rel!.data : rel?.data ? [rel.data] : [];

/**
 * Search the catalogue. TIDAL moved search in mid-2026 from
 * `/searchResults/{query}` to `/searchResults?filter[query]=…`: the old form
 * "placed arbitrary search text in an ID path" and now answers 400
 * INVALID_RESOURCE_ID, so every lookup this provider made failed. Returns the
 * hits of `kind` in relevance order, with their attributes where included.
 */
async function search(term: string, kind: "tracks" | "albums", token: string): Promise<TidalNode[]> {
  const q = term.replace(/[\\/]+/g, " ").replace(/\s+/g, " ").trim();
  const found = await api(
    `/searchResults?filter[query]=${encodeURIComponent(q)}&countryCode=${countryCode()}&include=${kind}`,
    token
  );
  const data = found?.data as TidalNode[] | TidalNode | undefined;
  const root = Array.isArray(data) ? data[0] : data;
  const order = refs(root?.relationships?.[kind]).map((r) => r.id).filter(Boolean) as string[];
  const included = ((found?.included as TidalNode[] | undefined) ?? []).filter((n) => n?.type === kind);
  const byId = new Map(included.map((n) => [String(n.id), n]));
  // Relevance order comes from the relationship; `included` order isn't guaranteed.
  const ordered = order.map((id) => byId.get(id) ?? { id, type: kind });
  return (ordered.length ? ordered : included).slice(0, 10);
}

/**
 * Artist names for a set of tracks or albums, by id. TIDAL v2 doesn't put
 * artist names on a track — they live behind `relationships.artists` — so the
 * old check, which read `attributes.artists[].name` / `artistName` (the v1
 * shape), never saw a name and rejected every candidate. Fetched in one call.
 */
async function artistNames(kind: "tracks" | "albums", ids: string[], token: string): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!ids.length) return out;
  const res = await api(
    `/${kind}?filter[id]=${ids.map(encodeURIComponent).join(",")}&countryCode=${countryCode()}&include=artists`,
    token
  );
  const nodes = ((Array.isArray(res?.data) ? res.data : [res?.data]) as TidalNode[]).filter(Boolean);
  const names = new Map(
    ((res?.included as TidalNode[] | undefined) ?? [])
      .filter((n) => n?.type === "artists")
      .map((n) => [String(n.id), n.attributes?.name ?? ""])
  );
  for (const n of nodes) {
    out.set(String(n.id), refs(n.relationships?.artists).map((a) => names.get(String(a.id)) ?? "").filter(Boolean));
  }
  return out;
}

/**
 * Resolve one saved release to TIDAL track ids.
 *
 * Both the artist and the title must match, as on the other providers. Albums
 * and EPs expand to their tracklist; singles resolve to one track. A lookup
 * that ERRORS (as opposed to finding nothing) is reported through `onError`,
 * so a broken search shows up as a failure instead of "0 found".
 */
export async function trackIdsForRelease(
  r: Release,
  token: string,
  onError?: (e: Error) => void,
  depth: ExportDepth = "albums"
): Promise<string[]> {
  const term = searchTerm(r);
  const direct = catalogId(r, "tidal");
  if (direct?.kind === "track") return [direct.id];
  const albumItems = async (albumId: string) => {
    const ids: string[] = [];
    let next: string | null = `/albums/${albumId}/relationships/items?countryCode=${countryCode()}`;
    while (next && ids.length < (depth === "songs" ? 1 : 300)) {
      const page = await api(next, token);
      for (const it of refs(page as { data?: Ref[] })) if (it.type === "tracks" && it.id) ids.push(String(it.id));
      const link = (page?.links as { next?: string } | undefined)?.next;
      next = link ? link.replace(API_BASE, "") : null;
    }
    return depth === "songs" ? ids.slice(0, 1) : ids;
  };
  if (direct?.kind === "album") {
    try {
      const ids = await albumItems(direct.id);
      if (ids.length) return ids;
    } catch (e) {
      if (e instanceof TidalAuthError) throw e;
    }
  }
  const pick = async (kind: "tracks" | "albums") => {
    const hits = (await search(term, kind, token)).filter((n) => sameTitle(r, n.attributes?.title));
    if (!hits.length) return null;
    const names = await artistNames(kind, hits.map((h) => String(h.id)), token);
    return hits.find((h) => (names.get(String(h.id)) ?? []).some((a) => tidalArtistMatches(r.artist, a))) ?? null;
  };

  try {
    if (r.type === "album" || r.type === "ep") {
      try {
        const album = await pick("albums");
        if (album?.id) {
          const ids = await albumItems(String(album.id));
          if (ids.length) return ids;
        }
      } catch (e) {
        if (e instanceof TidalAuthError) throw e;
        /* fall back to a single verified track */
      }
    }
    const track = await pick("tracks");
    return track?.id ? [String(track.id)] : [];
  } catch (e) {
    if (e instanceof TidalAuthError) throw e;
    onError?.(e instanceof Error ? e : new Error(String(e)));
    return [];
  }
}

export const tidalProvider: DspProvider = {
  key: "tidal",
  label: "TIDAL",
  // Dormant until a client id exists. With none, the export sheet keeps
  // offering the CSV flow rather than a button that can only fail.
  configured: () => CLIENT_ID.length > 0,

  async createPlaylist(name, releases, onProgress?: ProgressFn, options = DEFAULT_EXPORT): Promise<BuildResult | "redirecting"> {
    const token = await tidalToken(5 * 60_000); // enough to outlast a big crate

    if (!token) {
      const authErr = takeAuthError("tidal");
      if (authErr) throw new Error(authErr);
      if (safeGet(JUST_AUTHED)) {
        safeRemove(JUST_AUTHED);
        throw new Error(
          "Couldn't complete TIDAL sign-in. Check the app's Redirect URI is exactly " +
            `${redirectUri()} and that this client id has been approved for Open API access.`
        );
      }
      await beginAuth();
      return "redirecting";
    }
    safeRemove(JUST_AUTHED);

    const seen = new Set<string>();
    const ids: string[] = [];
    let addedReleases = 0;
    const unmatched: string[] = [];
    const lookup: { errors: number; last: Error | null } = { errors: 0, last: null };
    for (let i = 0; i < releases.length; i++) {
      const found = await trackIdsForRelease(releases[i], token, (e) => {
        lookup.errors++;
        lookup.last = e;
      }, options.depth);
      if (found.length) addedReleases++;
      else unmatched.push(`${releases[i].artist} — ${releases[i].title}`);
      for (const id of found) {
        if (!seen.has(id)) {
          seen.add(id);
          ids.push(id);
        }
      }
      onProgress?.(i + 1, releases.length);
    }

    // Every lookup failed outright: that's a broken search, not an empty
    // catalogue — say what TIDAL said.
    if (ids.length === 0 && lookup.errors > 0 && lookup.last) {
      throw new Error(`TIDAL search failed — ${lookup.last.message}`);
    }
    // Match first, then create — see the Spotify provider for why.
    if (ids.length === 0) {
      throw new Error(
        `None of the ${releases.length} record${releases.length === 1 ? "" : "s"} could be found on TIDAL, so no playlist was created.`
      );
    }

    /** Add songs 20 at a time; some in and then an error is a partial playlist, not a failure. */
    const add = async (id: string, list: string[]): Promise<{ added: number; stopped?: Error }> => {
      let added = 0;
      for (let i = 0; i < list.length; i += 20) {
        const batch = list.slice(i, i + 20);
        try {
          await api(`/playlists/${id}/relationships/items`, token, {
            method: "POST",
            body: JSON.stringify({ data: batch.map((x) => ({ id: x, type: "tracks" })) }),
          });
        } catch (e) {
          if (added === 0) throw e;
          return { added, stopped: e instanceof Error ? e : new Error(String(e)) };
        }
        added += batch.length;
      }
      return { added };
    };
    const result = (id: string, extra: Partial<BuildResult>): BuildResult => {
      const url = `https://tidal.com/playlist/${id}`;
      rememberPlaylist("tidal", name, id, url);
      return { provider: "tidal", url, name, addedReleases, totalReleases: releases.length, trackCount: ids.length, unmatched, ...extra };
    };

    const made = options.fresh ? null : madePlaylist("tidal", name);
    if (made) {
      let have: string[] | null = null;
      try {
        have = [];
        let next: string | null = `/playlists/${made.id}/relationships/items?countryCode=${countryCode()}`;
        while (next && have.length < 2000) {
          const page: Record<string, unknown> = await api(next, token);
          for (const it of refs(page as { data?: Ref[] })) if (it.id) have.push(String(it.id));
          const link = (page?.links as { next?: string } | undefined)?.next;
          next = link ? link.replace(API_BASE, "") : null;
        }
      } catch {
        have = null; // deleted, or another account's: make a new one
      }
      if (have) {
        const todo = missingFrom(have, ids);
        const r = todo.length ? await add(made.id, todo) : { added: 0 as number, stopped: undefined as Error | undefined };
        const wanted = new Set(ids);
        return result(made.id, {
          updated: true,
          addedTracks: r.added,
          trackCount: ids.length - todo.length + r.added,
          note: r.stopped
            ? partialNote("TIDAL", r.added, todo.length, r.stopped.message)
            : leftoverNote("TIDAL", have.filter((x) => !wanted.has(x)).length),
        });
      }
      forgetPlaylists("tidal", name);
    }

    const playlist = await api("/playlists", token, {
      method: "POST",
      body: JSON.stringify({
        data: {
          type: "playlists",
          attributes: {
            name,
            description: "Made with Pulsar — music discovery.",
            accessType: "UNLISTED",
          },
        },
      }),
    });
    const playlistId = (playlist?.data as { id?: string } | undefined)?.id;
    if (!playlistId) throw new Error("TIDAL didn't return a playlist id.");
    const r = await add(playlistId, ids);
    return result(playlistId, {
      trackCount: r.added,
      note: r.stopped ? partialNote("TIDAL", r.added, ids.length, r.stopped.message) : undefined,
    });
  },

  disconnect() {
    clearToken("tidal");
    clearVerifier();
    forgetPlaylists("tidal");
  },

  async completeRedirect(): Promise<boolean> {
    const url = new URL(window.location.href);
    const stateCheck = checkOAuthState("tidal", url.searchParams.get("state"));
    if (stateCheck === "other") return false;
    if (stateCheck === "mismatch") {
      // Not a sign-in this browser started. Don't spend the code.
      cleanUrl();
      clearVerifier();
      setAuthError("tidal", "TIDAL sign-in couldn't be verified. Please try exporting again.");
      return false;
    }

    const error = url.searchParams.get("error");
    if (error) {
      setAuthError("tidal", `TIDAL sign-in was refused: ${error}`);
      cleanUrl();
      return false;
    }

    const code = url.searchParams.get("code");
    const verifier = getVerifier();
    cleanUrl();
    if (!code || !verifier) return false;

    try {
      // Public client + PKCE: the verifier stands in for a secret, so this
      // exchange is safe from the browser and needs no server route (unlike
      // Google, whose Web client type demands a secret).
      const res = await fetch(TOKEN_URL, {
        method: "POST",
        signal: within(WAIT.lookup),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: authClient("tidal", CLIENT_ID),
          code,
          redirect_uri: redirectUri(),
          code_verifier: verifier,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.access_token) {
        setAuthError(
          "tidal",
          data.error_description || data.error || "TIDAL token exchange failed."
        );
        return false;
      }
      saveToken("tidal", data.access_token, Number(data.expires_in ?? 3600), {
        refresh_token: data.refresh_token,
        scope: data.scope ?? SCOPES,
      });
      safeSet(JUST_AUTHED, "1");
      return true;
    } catch {
      setAuthError("tidal", "Couldn't reach TIDAL to complete sign-in.");
      return false;
    } finally {
      clearVerifier();
    }
  },
};
