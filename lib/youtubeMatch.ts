/**
 * Telling whether a YouTube search hit is the record that was asked for. Shared
 * by the export, which searches as the listener, and /api/ytvideo, which
 * searches for the player.
 */

import { artistFit, holds } from "./identity";

export const squash = (x: string) =>
  x
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

/** YouTube's search writes its titles in HTML: "Don&#39;t Stop", "Simon &amp; Garfunkel". */
const NAMED: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
export const plainText = (x: string) =>
  x.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|quot|apos|lt|gt|nbsp));/gi, (all, dec, hex, word) => {
    if (word) return NAMED[word.toLowerCase()];
    const code = parseInt(dec ?? hex, dec ? 10 : 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

export interface Snippet {
  title?: string;
  channelTitle?: string;
}

/**
 * The video's title has to hold the song's, and the artist has to be in the
 * title or be the channel ("Artist - Topic", "ArtistVEVO"). The top hit used to
 * be taken whatever it was.
 */
export function looksLikeSong(artist: string, title: string, snippet: Snippet | undefined): boolean {
  const video = plainText(snippet?.title ?? "");
  // "Artist - Topic", and "ArtistVEVO", which is run together.
  const channel = plainText(snippet?.channelTitle ?? "").replace(/\s*(- topic|vevo|official)$/i, "");
  if (!holds(video, title.replace(/\s*[([](?:feat|ft|with)\b[^)\]]*[)\]]/gi, ""))) return false;
  return holds(video, artist) || artistFit(artist, channel) > 0 || artistFit(squash(artist), channel) > 0;
}

/** Other versions of a song, when the version itself wasn't asked for. */
const OTHER = /\b(live|cover|karaoke|instrumental|remix|sped up|slowed|reverb|nightcore|reaction|tutorial|lesson|8d)\b/i;

const LIVE = /\b(live|session|sessions|tiny desk|unplugged|in concert|performs?|performance|festival)\b/i;

/** The song played live by the people who made it, or null: a studio video isn't a performance. */
export function liveHit<T extends { snippet?: Snippet }>(artist: string, title: string, hits: readonly T[]): T | null {
  return hits.find((h) => LIVE.test(plainText(h.snippet?.title ?? "").toLowerCase().replace(title.toLowerCase(), "")) && !/\b(cover|karaoke|reaction|tutorial|lesson)\b/i.test(h.snippet?.title ?? "") && looksLikeSong(artist, title, h.snippet)) ?? null;
}

/** The hit to play: a match, preferring the artist's own upload of the song itself. */
export function bestHit<T extends { snippet?: Snippet }>(artist: string, title: string, hits: readonly T[]): T | null {
  const score = (h: T) => {
    const s = h.snippet ?? {};
    return (/ - topic$|vevo$/i.test(s.channelTitle ?? "") ? 2 : 0) - (OTHER.test(s.title ?? "") && !OTHER.test(title) ? 3 : 0);
  };
  const ok = hits.filter((h) => looksLikeSong(artist, title, h.snippet));
  return ok.sort((x, y) => score(y) - score(x))[0] ?? null;
}
