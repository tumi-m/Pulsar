import { IMITATION } from "../identity";
import { recordKey } from "../match";
import { searchLocal, searchNear } from "../search";
import type { Release, ReleaseType } from "../types";
import { asRelease } from "./artist";
import { firstOut } from "./dates";
import { answerOf, either } from "./either";

/**
 * Records by a few words, from the keyless catalogues: what the wall's search
 * asks when Pulsar's own hundreds don't have it. And one of them again by where
 * it was found, for its page.
 */

interface AppleAlbum {
  collectionId?: number;
  artistName?: string;
  collectionArtistName?: string;
  collectionName?: string;
  collectionViewUrl?: string;
  releaseDate?: string;
  primaryGenreName?: string;
  artworkUrl100?: string;
  trackCount?: number;
}
interface DeezerAlbum {
  id?: number;
  title?: string;
  artist?: { name?: string };
  cover_xl?: string;
  cover_big?: string;
  record_type?: string;
  release_date?: string;
  label?: string;
  genres?: { data?: { name?: string }[] };
}

/** Apple says what kind of record it is at the end of its name: "Juicy - Single". */
const KIND = /\s+-\s+(single|ep)$/i;

function fromApple(a: AppleAlbum): Release | null {
  const artist = (a.collectionArtistName ?? a.artistName)?.trim();
  const name = a.collectionName?.trim();
  if (!a.collectionId || !artist || !name || !a.artworkUrl100) return null;
  const said = KIND.exec(name)?.[1].toLowerCase() as ReleaseType | undefined;
  return {
    ...asRelease({
      artist,
      title: name.replace(KIND, ""),
      type: said ?? (a.trackCount === 1 ? "single" : "album"),
      cover: a.artworkUrl100.replace("100x100bb", "1000x1000bb"),
      date: a.releaseDate?.slice(0, 10),
      genre: a.primaryGenreName,
      found: `apple-${a.collectionId}`,
    }),
    ...(a.collectionViewUrl ? { apple_music: a.collectionViewUrl } : {}),
  };
}

function fromDeezer(a: DeezerAlbum): Release | null {
  const artist = a.artist?.name?.trim();
  const title = a.title?.trim();
  const cover = a.cover_xl ?? a.cover_big;
  if (!a.id || !artist || !title || !cover) return null;
  const type: ReleaseType = a.record_type === "single" || a.record_type === "ep" ? a.record_type : "album";
  return asRelease({ artist, title, type, cover, date: a.release_date, genre: a.genres?.data?.[0]?.name, label: a.label, found: `deezer-${a.id}` });
}

const ask = async <T>(url: string) => answerOf<T>(await fetch(url, { signal: AbortSignal.timeout(6000), next: { revalidate: 86_400 } }));
const apple = async (path: string) => ((await ask<{ results?: AppleAlbum[] }>(`https://itunes.apple.com/${path}`)).results ?? []).flatMap((a) => fromApple(a) ?? []);

/** One of each, and none by people who didn't make it. */
function tidy(found: Release[], words: string, most: number): Release[] {
  // Unless that is what was asked for: "Lullaby" is a record by the Cure.
  const pretend = (r: Release) => IMITATION.test(`${r.artist} ${r.title}`) && !IMITATION.test(words);
  const seen = new Set<string>();
  return found
    .filter((r) => {
      const key = recordKey(r.artist, r.title);
      return !pretend(r) && !seen.has(key) && seen.add(key);
    })
    .slice(0, most);
}

/**
 * Null when neither catalogue would answer, which is not the same as there
 * being nothing. Both answer any words with something, so what comes back has
 * to have them in it, or nearly: they know who "kendrik lamar" is. When no
 * record does, they may be a song's, and then it is the records it is on.
 */
export async function findAlbums(words: string, most = 24): Promise<Release[] | null> {
  const q = encodeURIComponent(words);
  let answered = false;
  const fits = (list: Release[]) => {
    const exact = searchLocal(list, words);
    return exact.length ? exact : searchNear(list, words);
  };
  const some = (look: () => Promise<Release[]>) => async () => {
    const got = tidy(await look(), words, most);
    answered = true;
    return got.length ? got : null;
  };
  const found = await either(
    some(async () => fits(await apple(`search?term=${q}&entity=album&limit=50`))),
    some(async () => fits(((await ask<{ data?: DeezerAlbum[] }>(`https://api.deezer.com/search/album?q=${q}&limit=50`)).data ?? []).flatMap((a) => fromDeezer(a) ?? [])))
  );
  if (found) return found;
  const bySong = await some(() => apple(`search?term=${q}&entity=song&limit=30`))().catch(() => null);
  return bySong ?? (answered ? [] : null);
}

/** The one that was found there, or null. Throws when it wouldn't answer. */
export async function albumAt(by: "apple" | "deezer", id: string): Promise<Release | null> {
  if (by === "apple") return (await apple(`lookup?id=${id}&entity=album`))[0] ?? null;
  const a = await ask<DeezerAlbum>(`https://api.deezer.com/album/${id}`);
  const named = { artist: a.artist?.name ?? "", title: a.title ?? "" };
  const { date, sure } = await firstOut(named);
  return fromDeezer({ ...a, release_date: date ?? (sure ? a.release_date : undefined) });
}
