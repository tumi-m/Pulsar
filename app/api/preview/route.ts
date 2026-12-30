import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

import { EDITION, titleKey } from "@/lib/identity";
import { listenFor } from "@/lib/liner/book";
import { answerOf, eitherOf } from "@/lib/lookup/either";
import { songTitle } from "@/lib/lookup/songs";
import { guard } from "@/lib/rate-limit";
import { isCompilation, pickPreview, previewCaching, previewGoodFor } from "@/lib/preview-match";

interface Preview {
  previewUrl: string; // proxied
  track: string;
  artist: string;
  artworkUrl: string | null;
  source: "itunes" | "deezer";
  /** Seconds the address will still work for. */
  goodFor: number;
}
type Found = Preview & { sure: number };

function proxied(src: string): string {
  return `/api/preview/stream?src=${encodeURIComponent(src)}`;
}

/**
 * GET /api/preview?artist=...&title=...
 *
 * Finds a free 30-second preview MP3 for a release via keyless APIs
 * (iTunes Search primary, Deezer fallback). Returns metadata plus a
 * same-origin proxied stream URL so the Web Audio analyser can read the
 * waveform cross-origin-safely. Powers the live visualizer.
 */

async function fromITunes(artist: string, title: string): Promise<Found | null> {
  // Prefer tracks from the matching album, else a plain song search.
  const urls = [
    `https://itunes.apple.com/search?term=${encodeURIComponent(title)}&attribute=albumTerm&entity=song&limit=25`,
    `https://itunes.apple.com/search?term=${encodeURIComponent(`${artist} ${title}`)}&entity=song&limit=25`,
  ];
  let refused = 0;
  let found: Found | null = null;
  for (const url of urls) {
    // One that hangs isn't asked a second time: it throws, and that is the end of it.
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), next: { revalidate: 86400 } });
    if (!res.ok) {
      refused++;
      continue;
    }
    const data = await answerOf<{ results?: { artistName?: string; trackName?: string; collectionName?: string; previewUrl?: string; artworkUrl100?: string }[] }>(res);
    const best = pickPreview(data.results ?? [], { artist, title }, (r) => ({
      artist: r.artistName ?? "",
      album: r.collectionName ?? "",
      track: r.trackName ?? "",
      url: r.previewUrl,
    }));
    if (best && best.sure > (found?.sure ?? 0)) {
      const { hit, sure } = best;
      found = {
        sure,
        goodFor: previewGoodFor([hit.previewUrl]),
        previewUrl: proxied(hit.previewUrl ?? ""),
        track: hit.trackName ?? title,
        artist: hit.artistName ?? artist,
        artworkUrl: hit.artworkUrl100?.replace("100x100bb", "600x600bb") ?? null,
        source: "itunes",
      };
      if (sure >= EDITION) break;
    }
  }
  // The one that was refused may be the one that has it.
  if (refused && !found) throw new Error("refused");
  return found;
}

async function fromDeezer(artist: string, title: string): Promise<Found | null> {
  const compilation = isCompilation(artist);
  const res = await fetch(
    // "Various Artists <album>" matches nothing on Deezer; search the album
    // title alone and verify it via the album name on each result.
    `https://api.deezer.com/search?q=${encodeURIComponent(compilation ? title : `${artist} ${title}`)}&limit=25`,
    // Not for long: the addresses in it are signed, and run out (previewGoodFor).
    { signal: AbortSignal.timeout(8000), next: { revalidate: 300 } }
  );
  const data = await answerOf<{ data?: { preview?: string; title?: string; artist?: { name?: string }; album?: { title?: string; cover_big?: string } }[] }>(res);
  const best = pickPreview(data.data ?? [], { artist, title }, (r) => ({
    artist: r.artist?.name ?? "",
    album: r.album?.title ?? "",
    track: r.title ?? "",
    url: r.preview,
  }));
  if (!best) return null;
  const { hit, sure } = best;
  return {
    sure,
    goodFor: previewGoodFor([hit.preview]),
    previewUrl: proxied(hit.preview ?? ""),
    track: hit.title ?? title,
    artist: hit.artist?.name ?? artist,
    artworkUrl: hit.album?.cover_big ?? null,
    source: "deezer",
  };
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = searchParams.get("artist")?.slice(0, 200);
  const title = searchParams.get("title")?.slice(0, 200);
  if (!artist || !title) {
    return NextResponse.json({ error: "artist and title required" }, { status: 400 });
  }
  // iTunes and Deezer count the whole site's look-ups as one caller's. Far more
  // than anybody can listen to, and an end to a script.
  const over = guard(req, "preview", { limit: 400, windowMs: 600_000 });
  if (over) return over;

  // What one shop has only nearly, the other may have exactly.
  let next: Found | null = null;
  const surely = (look: typeof fromITunes) => async () => {
    const got = await look(artist, title);
    if (!got || got.sure >= EDITION) return got;
    if (got.sure > (next?.sure ?? 0)) next = got;
    return null;
  };
  let found: Found | null;
  let silent = false;
  try {
    found = await eitherOf(surely(fromITunes), surely(fromDeezer));
  } catch {
    [found, silent] = [null, true];
  }
  // Nearly it will do, and for a minute if the other shop may yet have it exactly.
  found ??= next;
  if (!found && silent) {
    // "No preview available" is only for a song that has none.
    return NextResponse.json({ error: "nobody answered" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
  if (!found) {
    return NextResponse.json(
      { error: "no preview available" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  const { sure: _, ...preview } = found;
  // Asked for a record, it plays one song of it: say which, unless that is what was asked for.
  const song = songTitle(preview.track);
  const hear = (await listenFor(artist, title))(song);
  return NextResponse.json({ ...preview, ...(hear || titleKey(song) !== titleKey(title) ? { song, hear } : {}) }, { headers: previewCaching(silent ? Math.min(60, preview.goodFor) : preview.goodFor) });
}
