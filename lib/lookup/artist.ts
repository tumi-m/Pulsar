import { titleKey } from "../identity";
import { nameKey } from "../match";
import { sameArtist } from "../samples-match";
import { stableId, type Found } from "../release-id";
import type { Release, ReleaseType } from "../types";
import { boomplaySearchUrl } from "../utils";
import { daysBy, isEdition } from "./dates";

/**
 * An artist's records, and who is near them, from Deezer's keyless API.
 * /api/artist and the Selector both ask here.
 */

const sp = (q: string) => `https://open.spotify.com/search/${encodeURIComponent(q)}`;
const am = (q: string) => `https://music.apple.com/search?term=${encodeURIComponent(q)}`;
const td = (q: string) => `https://tidal.com/search?q=${encodeURIComponent(q)}`;
const sc = (q: string) => `https://soundcloud.com/search?q=${encodeURIComponent(q)}`;
const yt = (q: string) => `https://music.youtube.com/search?q=${encodeURIComponent(q)}`;
const bp = (q: string) => boomplaySearchUrl(q);

export interface DeezerArtist {
  id?: number;
  name?: string;
  nb_fan?: number;
}

/**
 * The artist asked for, or null. The search answers something for any words:
 * "Queen" can begin with Queen Naija, and the first hit used to be taken as it
 * was. Two acts with one name are told apart by who has the listeners. A credit
 * of two people ("Kabza De Small & DJ Maphorisa") is answered by the one named
 * first that it has.
 */
export function pickArtist(found: DeezerArtist[], name: string): DeezerArtist | null {
  const known = found.filter((a) => a.id && a.name);
  const same = known.filter((a) => nameKey(a.name!) === nameKey(name)).sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0));
  if (same[0]) return same[0];
  // Their whole name has to be in the credit, not the credit in their name.
  const at = (a: DeezerArtist) => nameKey(name).indexOf(nameKey(a.name!));
  return known.filter((a) => at(a) >= 0 && sameArtist(a.name!, name)).sort((a, b) => at(a) - at(b))[0] ?? null;
}

interface DeezerAlbum {
  id?: number;
  title?: string;
  cover_xl?: string;
  cover_big?: string;
  release_date?: string;
  record_type?: string;
}

/**
 * One question to Deezer; null when it wouldn't answer. Over its quota it says
 * so with a 200, which a cache keeps like any other answer: that one is asked
 * again past the cache.
 */
export async function deezer(url: string): Promise<unknown | null> {
  const ask = async (init: RequestInit): Promise<unknown | null> => {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), ...init });
    return res.ok ? await res.json() : null;
  };
  const refused = (body: unknown) => typeof body === "object" && body !== null && "error" in body;
  try {
    let body = await ask({ next: { revalidate: 86400 } });
    if (refused(body)) body = await ask({ cache: "no-store" });
    return refused(body) ? null : body;
  } catch {
    return null;
  }
}

/** A record Deezer has, as Pulsar holds one, with a search link for each service. */
export function asRelease(r: { artist: string; title: string; type: ReleaseType; cover: string; date?: string | null; genre?: string | null; label?: string | null; found?: Found }): Release {
  const q = `${r.artist} ${r.title}`;
  const date = r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && !r.date.startsWith("0000") ? r.date : "1900-01-01";
  return {
    id: stableId(r.artist, r.title),
    artist: r.artist,
    title: r.title,
    type: r.type,
    artwork_url: r.cover,
    release_date: date,
    genre: r.genre ?? null,
    tags: [],
    mood: null,
    spotify: sp(q),
    apple_music: am(q),
    tidal: td(q),
    soundcloud: sc(q),
    youtube_music: yt(q),
    boomplay: bp(q),
    created_at: `${date}T00:00:00Z`,
    curator_note: null,
    ...(r.label ? { label: r.label } : {}),
    ...(r.found ? { found: r.found } : {}),
  };
}

export interface Discography {
  /** As Deezer spells it; null when it has nobody by the name. */
  artist: string | null;
  /** Newest first. */
  releases: Release[];
  /** When false, some have no year because nobody who knows was answering. */
  sure: boolean;
  /** Who their listeners also play. Only when asked for. */
  near?: string[];
}

/** Null when Deezer wouldn't answer, which is not the same as having nothing. */
export async function discography(name: string, withNear = false): Promise<Discography | null> {
  const search = (await deezer(`https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=10`)) as { data?: DeezerArtist[] } | null;
  if (!search?.data) return null;
  const artist = pickArtist(search.data, name);
  if (!artist) return { artist: null, releases: [], sure: true };
  const by = artist.name!;
  const [albums, related, days] = (await Promise.all([
    deezer(`https://api.deezer.com/artist/${artist.id}/albums?limit=100`),
    withNear ? deezer(`https://api.deezer.com/artist/${artist.id}/related?limit=12`) : null,
    daysBy(by),
  ])) as [{ data?: DeezerAlbum[] } | null, { data?: DeezerArtist[] } | null, Awaited<ReturnType<typeof daysBy>>];
  if (!albums?.data) return null;

  const named = new Map<string, Release>();
  let sure = true;
  for (const a of albums.data) {
    const title = a.title?.trim();
    const art = a.cover_xl ?? a.cover_big;
    if (!title || !art) continue;
    const key = titleKey(title);
    const type: ReleaseType =
      a.record_type === "single" ? "single" : a.record_type === "ep" ? "ep" : "album";
    // One of each, and the album rather than the single it is named after.
    const has = named.get(key);
    if (has && (has.type !== "single" || type === "single")) continue;
    const first = days.day({ artist: by, title });
    if (!first && !days.sure) sure = false;
    // Deezer has the day of its edition: a single's is as good as any, and an album's only when nobody else has the album.
    const date = first ?? (days.sure && !isEdition(title) && (days.whole || type === "single") ? a.release_date : null);
    named.set(key, asRelease({ artist: by, title, type, cover: art, date, ...(a.id ? { found: `deezer-${a.id}` } : {}) }));
  }
  // newest first
  const releases = [...named.values()].sort((a, b) => b.release_date.localeCompare(a.release_date));
  return { artist: by, releases, sure, ...(withNear ? { near: (related?.data ?? []).flatMap((a) => (a.name ? [a.name] : [])) } : {}) };
}
