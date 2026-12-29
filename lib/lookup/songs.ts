import { nameKey, normaliseTitle } from "../match";
import { either } from "./either";

/**
 * Songs by a few words, from the keyless catalogues: what the sample search
 * asks when Pulsar's own few hundred don't have it.
 */
export interface FoundSong {
  artist: string;
  title: string;
  year?: string;
  artwork?: string;
}

/** Recordings of the song by nobody who made it. They come up first for anything famous. */
export const IMITATION = /\b(karaoke|tribute|made famous|in the style of|originally performed|cover version|lullaby|8-?bit|workout mix|backing track|instrumental version)\b/i;

/** "Juicy (2005 Remaster)", "Juicy - Remastered" and "Juicy (Radio Edit)" are Juicy, and are looked up as Juicy. */
export const songTitle = (title: string): string =>
  title
    .replace(/\s*[([][^)\]]*\b(remaster(ed)?|deluxe|explicit|clean|album version|single version|feat\.?|ft\.?|featuring|with)\b[^)\]]*[)\]]/gi, "")
    .replace(/\s*[([](\d{4} (digital )?(re)?(mix|master)(\/(mix|master))?|radio (edit|mix|version)|lp (mix|version)|edited)[)\]]/gi, "")
    .replace(/\s+[-–—]\s+([\d]{4}\s+)?(remaster(ed)?|single version|album version|mono|stereo)\b.*$/i, "")
    .trim() || title.trim();

/** One line a song, imitations and repeats left out, in the order they came. */
export function tidy(found: readonly (FoundSong & { album?: string })[], limit = 12): FoundSong[] {
  const seen = new Set<string>();
  const out: FoundSong[] = [];
  for (const { album, ...s } of found) {
    if (!s.artist || !s.title || IMITATION.test(`${s.artist} ${s.title} ${album ?? ""}`)) continue;
    const title = songTitle(s.title);
    // "Kanye West, JAY-Z & Rihanna" and "Kanye West" are one song between them.
    const key = `${nameKey(s.artist.split(/,|&|\bfeat\b|\bft\b/i)[0])}::${nameKey(normaliseTitle(title)) || nameKey(title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...s, title });
    if (out.length === limit) break;
  }
  return out;
}

async function json(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, { signal: AbortSignal.timeout(6000), next: { revalidate: 86_400 } });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
}

/** Null when neither catalogue would answer, which is not the same as there being nothing. */
export async function findSongs(words: string): Promise<FoundSong[] | null> {
  let answered = false;
  const ask = (url: string, read: (d: Record<string, unknown>) => (FoundSong & { album?: string })[]) => async () => {
    const songs = tidy(read(await json(url)));
    answered = true;
    return songs.length ? songs : null;
  };
  const q = encodeURIComponent(words);
  const found = await either(
    ask(`https://itunes.apple.com/search?term=${q}&entity=song&limit=40`, (d) =>
      ((d.results ?? []) as { artistName?: string; trackName?: string; collectionName?: string; releaseDate?: string; artworkUrl100?: string }[]).map((r) => ({
        artist: r.artistName ?? "",
        title: r.trackName ?? "",
        album: r.collectionName,
        ...(r.releaseDate ? { year: r.releaseDate.slice(0, 4) } : {}),
        ...(r.artworkUrl100 ? { artwork: r.artworkUrl100.replace("100x100bb", "300x300bb") } : {}),
      }))
    ),
    ask(`https://api.deezer.com/search?q=${q}&limit=40`, (d) =>
      ((d.data ?? []) as { title?: string; artist?: { name?: string }; album?: { title?: string; cover_medium?: string } }[]).map((r) => ({
        artist: r.artist?.name ?? "",
        title: r.title ?? "",
        album: r.album?.title,
        ...(r.album?.cover_medium ? { artwork: r.album.cover_medium } : {}),
      }))
    )
  );
  return found ?? (answered ? [] : null);
}
