/**
 * DSP playlist-creation registry.
 *
 * `exportCrate(key, …)` builds a real playlist on the chosen service when a
 * provider exists and is configured; the caller falls back to CSV import
 * otherwise (or when creation throws). `handleDspRedirect()` runs on app boot to
 * finish any OAuth round-trip and hand back the crate that was mid-export.
 */

import type { Release } from "../types";
import {
  clearPending,
  clearToken,
  configKnown,
  loadDspConfig,
  missingConfig,
  readPending,
  rememberDspConfig,
  savePending,
  DEFAULT_EXPORT,
  type BuildResult,
  type DspProvider,
  type ExportOptions,
  type Pending,
  type ProgressFn,
  takeAuthError,
  hasOutstandingState,
  dropState,
} from "./shared";
import { spotifyProvider, setSpotifyClientId } from "./spotify";
import { tidalProvider, setTidalClientId } from "./tidal";
import { youtubeProvider, setGoogleClientId } from "./youtube";
import { appleProvider, setAppleEnabled, prepareAppleMusic } from "./apple";
export { prepareAppleMusic };

const PROVIDERS: Record<string, DspProvider> = {
  [spotifyProvider.key]: spotifyProvider,
  [youtubeProvider.key]: youtubeProvider,
  [appleProvider.key]: appleProvider,
  [tidalProvider.key]: tidalProvider,
};

/**
 * Pull the live DSP client configuration from the server and overlay it on the
 * build-time NEXT_PUBLIC_* inlines. Call once on boot and whenever the export
 * sheet opens — this is what makes a client id set in the Vercel dashboard
 * take effect without rebuilding the client bundle (Vercel still applies env
 * changes only to new deployments, so a redeploy is needed either way).
 */
export async function ensureDspConfig(force = false): Promise<void> {
  const cfg = rememberDspConfig(await loadDspConfig(force));
  setSpotifyClientId(cfg.spotifyClientId);
  setGoogleClientId(cfg.googleClientId);
  setTidalClientId(cfg.tidalClientId);
  setAppleEnabled(cfg.appleEnabled);
}

/**
 * Does this DSP support real, in-app playlist creation right now? A client id
 * isn't enough on its own — the server may still lack a secret or key the flow
 * needs (see /api/dsp-config), and offering it then sends the user through a
 * consent screen only to fail on the way back.
 */
export function providerConfigured(key: string): boolean {
  const p = PROVIDERS[key];
  return !!p && p.configured() && missingConfig(key).length === 0;
}

/** Whether anybody has been able to say what is set up here. */
export const providersKnown = (): boolean => configKnown();

/** Which server settings a service still needs before it can create playlists. */
export function providerMissing(key: string): string[] {
  return missingConfig(key);
}

/**
 * Forget the stored token for a provider so the next export re-runs consent.
 * The usual reason: the user authorised with a different account than the one
 * allow-listed on the developer dashboard, so every call comes back 403 and
 * retrying with the same token can only ever fail the same way.
 */
export async function disconnectProvider(key: string) {
  // Each provider clears its OWN sign-in. This called clearToken(key) with the
  // provider key — but YouTube stores its token as "youtube", not
  // "youtube_music", and Apple keeps no token at all — so "Reconnect" there
  // cleared nothing and the next attempt reused the same failing session.
  const p = PROVIDERS[key];
  if (p?.disconnect) await p.disconnect();
  else clearToken(key);
  clearPending();
}

/**
 * Build a playlist on `key`. For redirect-based providers that aren't yet
 * authorised, stashes the crate and returns "redirecting" (the build resumes
 * after consent via handleDspRedirect). Throws on a real failure so the caller
 * can fall back to CSV.
 */
export async function exportCrate(
  key: string,
  name: string,
  releases: Release[],
  onProgress?: ProgressFn,
  options: ExportOptions = DEFAULT_EXPORT
): Promise<BuildResult | "redirecting"> {
  // Make sure a client id set after the last deploy is in hand before
  // redirecting out to a consent screen.
  await ensureDspConfig();
  const provider = PROVIDERS[key];
  if (!provider) throw new Error(`No playlist provider for ${key}`);
  // Remember what we're building so we can resume after an OAuth redirect.
  savePending({ provider: key, name, releases, options });
  let result: BuildResult | "redirecting" | undefined;
  try {
    result = await provider.createPlaylist(name, releases, onProgress, options);
    return result;
  } finally {
    // Only a redirect needs the crate kept for later. A failure used to leave
    // it in storage, where a later, unrelated sign-in with the same service
    // could resume an export the user had already seen fail.
    if (result !== "redirecting") clearPending();
  }
}

/**
 * On app boot: if we've returned from a provider's OAuth consent screen, finish
 * the token exchange and return the crate that was pending so the UI can resume
 * building it. Returns null when there's nothing to resume.
 */
/** Outcome of a returning OAuth redirect that queued an export and failed. */
export interface RedirectFailure {
  failed: Pending["provider"];
  options?: ExportOptions;
  /** The provider's own reason, when it recorded one. */
  message: string | null;
  /** The crate that was waiting, so the UI can retry or fall back to CSV. */
  name: string;
  releases: Release[];
}

/** Which OAuth state namespace each redirect-based provider uses. */
const STATE_KEY: Partial<Record<Pending["provider"], string>> = {
  spotify: "spotify",
  tidal: "tidal",
  youtube_music: "youtube",
};

/** What a sign-in that never came back usually means, per service. */
const ABANDONED: Partial<Record<Pending["provider"], string>> = {
  spotify:
    "Spotify didn't send you back. If it showed “INVALID_CLIENT: Invalid redirect URI”, " +
    "this site's address isn't registered in the Spotify app; otherwise the account may not be approved for this Pulsar.",
  youtube_music:
    "Google didn't send you back. If it said the app is blocked or unverified, the account " +
    "needs adding as a test user — and Google refuses sign-in inside some in-app browsers; open Pulsar in your browser instead.",
  tidal:
    "TIDAL didn't send you back. Usually the redirect URI isn't registered for this client id, or the id isn't approved yet.",
};

/** Which auth-error key each export provider records its reason under. */
const AUTH_ERROR_KEY: Partial<Record<Pending["provider"], string>> = {
  spotify: "spotify",
  tidal: "tidal",
  youtube_music: "youtube",
};

/** Signed in successfully, but there was no crate waiting to resume. */
export interface RedirectConnected {
  connected: string;
}

export async function handleDspRedirect(): Promise<Pending | RedirectFailure | RedirectConnected | null> {
  if (typeof window === "undefined") return null;
  // `error=` counts too: a declined consent comes back with an error and no
  // code, and used to be ignored here — so no provider ever saw it, nothing
  // was recorded, and the ?error=… stayed in the address bar.
  const hasResponse =
    window.location.search.includes("code=") ||
    window.location.search.includes("error=") ||
    window.location.hash.includes("access_token=");
  const pending = readPending();

  if (!hasResponse) {
    // An abandoned round-trip: a crate was queued and this browser sent the
    // user to a sign-in that never came back. That's what a misregistered
    // redirect URI, an unapproved account or an in-app browser Google refuses
    // all look like — the service shows its own error page and never
    // redirects, so pressing Back returned to Pulsar with no word of it.
    const stateKey = pending ? STATE_KEY[pending.provider] : undefined;
    if (pending && stateKey && hasOutstandingState(stateKey)) {
      dropState(stateKey);
      clearPending();
      return {
        failed: pending.provider,
        message: ABANDONED[pending.provider] ?? null,
        name: pending.name,
        releases: pending.releases,
        options: pending.options,
      };
    }
    return null;
  }

  // Complete the exchange even when the pending crate was lost (cleared
  // storage, a different tab, ITP). Otherwise the authorisation code would be
  // discarded, the token never saved, and every future export would bounce the
  // user to Spotify again in a loop. Each provider checks the `state` parameter
  // to decide whether the response belongs to it.
  for (const provider of Object.values(PROVIDERS)) {
    if (!provider.completeRedirect) continue;
    const ok = await provider.completeRedirect();
    if (!ok) continue;
    // Authorised. Resume the build only if this is the crate we queued.
    if (pending && pending.provider === provider.key) return pending;
    clearPending();
    // Connected, but the queued crate was lost (another tab, cleared storage).
    // Say so — returning nothing left the user wondering if anything happened.
    return { connected: provider.key };
  }

  // Nobody claimed it: consent denied, or the exchange failed. Drop the pending
  // crate so it can't silently re-trigger an export on a later page load — and
  // report it. This returned null, so someone who went to Google or Spotify to
  // export a crate came back to a homepage with no word of what happened.
  if (pending) {
    clearPending();
    const key = AUTH_ERROR_KEY[pending.provider];
    return {
      failed: pending.provider,
      message: key ? takeAuthError(key) : null,
      name: pending.name,
      releases: pending.releases,
      options: pending.options,
    };
  }
  return null;
}

export { DEFAULT_EXPORT, madePlaylist } from "./shared";
export type { BuildResult, ExportDepth, ExportOptions, Pending } from "./shared";
