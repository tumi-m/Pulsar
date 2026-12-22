import type { TrackLinks } from "./lookup/samples";
import { WAIT, within } from "./net";
import type { SampleRef } from "./sample-ref";
import { knownSamples } from "./samples-known";
import { sameSong } from "./samples-match";

/** Answers for this visit, by album. Half an answer isn't kept. */
const kept = new Map<string, TrackLinks[]>();

/** What each song has, by its title in the track list. Songs with nothing aren't in it. */
export type TrackSamples = ReadonlyMap<string, SampleRef[]>;

/**
 * Which songs of an album have samples: `tell` hears what Pulsar has checked
 * itself at once, and the rest when MusicBrainz has been asked about the album.
 */
export async function albumSamples(artist: string, album: string, titles: readonly string[], tell: (s: TrackSamples) => void, signal?: AbortSignal): Promise<void> {
  const known = new Map(titles.map((t) => [t, knownSamples(artist, t)] as const).filter(([, s]) => s.length));
  if (known.size) tell(known);

  const key = `${artist}|${album}`.toLowerCase();
  let tracks = kept.get(key);
  if (!tracks) {
    try {
      const res = await fetch(`/api/samples/album?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(album)}`, { signal: within(WAIT.samples, signal) });
      if (!res.ok) return;
      const data = (await res.json()) as { tracks?: TrackLinks[]; whole?: boolean };
      tracks = Array.isArray(data.tracks) ? data.tracks : [];
      if (data.whole) kept.set(key, tracks);
    } catch {
      return; // unanswered: what is already known stands
    }
  }
  if (signal?.aborted || !tracks.length) return;
  const all = new Map(known);
  for (const t of titles) {
    const found = tracks.find((x) => sameSong(x.title, t))?.samples ?? [];
    if (found.length > (known.get(t)?.length ?? 0)) all.set(t, found);
  }
  tell(all);
}

/** Tests only. */
export const _resetAlbumSamples = (): void => kept.clear();
