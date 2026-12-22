import { boomplaySearchUrl } from "@/lib/utils";
import { NextRequest, NextResponse } from "next/server";
import { nameKey } from "@/lib/match";
import { sameArtist } from "@/lib/samples-match";
import type { Release, ReleaseType } from "@/lib/types";

export const runtime = "nodejs";

/**
 * GET /api/artist?name=...
 *
 * Returns an artist's discography (albums/EPs/singles) as Release-shaped
 * objects with generated platform deep links — keyless via Deezer. Powers the
 * clickable artist name in the album view.
 */

const sp = (q: string) => `https://open.spotify.com/search/${encodeURIComponent(q)}`;
const am = (q: string) => `https://music.apple.com/search?term=${encodeURIComponent(q)}`;
const td = (q: string) => `https://tidal.com/search?q=${encodeURIComponent(q)}`;
const sc = (q: string) => `https://soundcloud.com/search?q=${encodeURIComponent(q)}`;
const yt = (q: string) => `https://music.youtube.com/search?q=${encodeURIComponent(q)}`;
const bp = (q: string) => boomplaySearchUrl(q);

interface DeezerArtist {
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
function pickArtist(found: DeezerArtist[], name: string): DeezerArtist | null {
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

async function fetchJSON(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), next: { revalidate: 86400 } });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function stableId(artist: string, title: string): string {
  let h = 0;
  const s = `${artist}::${title}`.toLowerCase();
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return `discog-${(h >>> 0).toString(36)}`;
}

const unavailable = () => NextResponse.json({ releases: [], error: "unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const name = searchParams.get("name")?.slice(0, 200);
  if (!name) return NextResponse.json({ error: "name required", releases: [] }, { status: 400 });

  try {
    const search = (await fetchJSON(
      `https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=10`
    )) as { data?: DeezerArtist[] } | null;
    if (!search?.data) return unavailable();
    const artist = pickArtist(search.data, name);
    if (!artist) return NextResponse.json({ releases: [] });
    const by = artist.name!;

    const albums = (await fetchJSON(
      `https://api.deezer.com/artist/${artist.id}/albums?limit=100`
    )) as { data?: DeezerAlbum[] } | null;
    // Kept for a day, a failure was a day of "no records".
    if (!albums?.data) return unavailable();

    const seen = new Set<string>();
    const releases: Release[] = [];
    for (const a of albums.data) {
      const title = a.title?.trim();
      const art = a.cover_xl ?? a.cover_big;
      if (!title || !art) continue;
      const key = nameKey(title);
      if (seen.has(key)) continue;
      seen.add(key);
      const type: ReleaseType =
        a.record_type === "single" ? "single" : a.record_type === "ep" ? "ep" : "album";
      const date =
        a.release_date && /^\d{4}-\d{2}-\d{2}$/.test(a.release_date) ? a.release_date : "";
      const q = `${by} ${title}`;
      releases.push({
        id: stableId(by, title),
        artist: by,
        title,
        type,
        artwork_url: art,
        release_date: date || "1900-01-01",
        genre: null,
        tags: [],
        mood: null,
        spotify: sp(q),
        apple_music: am(q),
        tidal: td(q),
        soundcloud: sc(q),
        youtube_music: yt(q),
        boomplay: bp(q),
        created_at: (date || "1900-01-01") + "T00:00:00Z",
        curator_note: null,
      });
    }
    // newest first
    releases.sort((a, b) => (a.release_date < b.release_date ? 1 : -1));
    return NextResponse.json(
      { releases },
      { headers: { "Cache-Control": "public, max-age=86400", "CDN-Cache-Control": "public, max-age=86400", "Netlify-Vary": "query" } }
    );
  } catch {
    return unavailable();
  }
}
