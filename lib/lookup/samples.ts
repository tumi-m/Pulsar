import { creditName, musicbrainz, quoted } from "../musicbrainz";
import type { RelationRole, SampleRef } from "../sample-ref";
import { knownSamples } from "../samples-known";
import { CLOSE, isOther, titleFit, titleKey, VERSION } from "../identity";
import { lookupKey, sameArtist, sameRecord, sameSong, sameTaker } from "../samples-match";
import { lookupTiming } from "../samples-media";

/**
 * What a song samples, and what samples it: the curated catalogue first, then
 * MusicBrainz. /api/samples and the Selector both ask here.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Map a MusicBrainz relation type + direction to one of our graph roles. */
function classifyRel(type: string, direction: string): RelationRole | null {
  const t = type.toLowerCase();
  if (/sampl/.test(t)) return direction === "backward" ? "sampledBy" : "samples";
  if (/cover/.test(t)) return direction === "backward" ? "coveredBy" : "covers";
  if (/remix/.test(t)) return direction === "backward" ? "remixedBy" : "remixOf";
  // Some MB entries use "compilation" or "other version" loosely — skip those.
  return null;
}

function describe(role: RelationRole, title: string, artist: string | null): string {
  const by = artist ? ` by ${artist}` : "";
  switch (role) {
    case "samples":    return `Samples \u201C${title}\u201D${by}`;
    case "sampledBy":  return `Sampled in \u201C${title}\u201D${by}`;
    case "covers":     return `Covers \u201C${title}\u201D${by}`;
    case "coveredBy":  return `Covered by \u201C${title}\u201D${by}`;
    case "remixOf":    return `Remix of \u201C${title}\u201D${by}`;
    case "remixedBy":  return `Remixed in \u201C${title}\u201D${by}`;
  }
}

/** "What it samples" first (the classic question), then sampled in, then the cover and remix families. */
const ORDER: Record<RelationRole, number> = { samples: 0, sampledBy: 1, covers: 2, coveredBy: 3, remixOf: 4, remixedBy: 5 };
const keyOf = (role: string, artist: string | null | undefined, title: string) => `${role}|${lookupKey(artist ?? "", title)}`;

/** What MusicBrainz says of one song, put with what is already there. `seen` is what that is. */
function addLinks(relations: readonly any[], song: { artist: string; title: string }, samples: SampleRef[], seen: Set<string>): void {
  for (const rel of relations) {
    if (!rel.type) continue;
    const role = classifyRel(rel.type, rel.direction ?? "forward");
    if (!role) continue;
    const target = rel.recording ?? rel.work;
    if (!target?.title) continue;
    const artist = creditName(rel.recording?.["artist-credit"] ?? rel.work?.["artist-credit"]);
    const attrs: string[] = Array.isArray(rel.attributes) ? rel.attributes : [];
    // The same connection turns up under several recordings, and under names
    // written differently ("The Honeydrippers", "The Honey Drippers"): once each.
    const key = keyOf(role, artist, target.title);
    if (seen.has(key)) continue;
    seen.add(key);
    const named = { artist: artist ?? "", title: target.title as string };
    const same = role === "samples" || role === "covers" ? sameRecord : role === "sampledBy" ? sameTaker : null;
    if (same && samples.some((s) => s.role === role && same({ artist: s.artist ?? "", title: s.title }, named))) continue;
    samples.push({
      role,
      title: target.title,
      artist,
      year: (rel.recording?.["first-release-date"] || rel.begin || "")?.slice(0, 4) || null,
      partial: attrs.some((a) => /partial/i.test(a)),
      timing:
        role === "samples"
          ? lookupTiming(song.artist, song.title, artist ?? "", target.title)
          : role === "sampledBy"
            ? lookupTiming(artist ?? "", target.title, song.artist, song.title)
            : null,
      description: describe(role, target.title, artist),
      // Its cover is looked up by recording: a work's id would find nothing.
      mbid: rel.recording?.id ?? null,
    });
  }
}

/** A song's connections. `whole` is false when MusicBrainz wouldn't answer all of it. */
export interface Links {
  samples: SampleRef[];
  whole: boolean;
}

const RELS = "inc=recording-rels+work-rels+artist-credits&fmt=json";

/** Every recording of these songs on an official record: the bootlegs of a famous one would fill the answer by themselves. */
export const songsQuery = (songs: readonly { artist: string; title: string }[]): string =>
  `(${songs.map((s) => `(artist:${quoted(s.artist)} AND recording:${quoted(s.title)})`).join(" OR ")}) AND status:official`;

/**
 * What several songs sample, by `until` (a time), in the order they came.
 *
 * The book goes first: MusicBrainz misses a great many famous samples, and the
 * book says what was taken. Then a song is in MusicBrainz as many recordings
 * (album cut, single edit, remaster), and what it samples is written beside one
 * of them, often only one, so up to `each` of them are asked about.
 *
 * Six songs asked for one by one want thirty-six questions, and there is time
 * for ten: none of them was ever answered whole. Together they share a search,
 * and then take turns, the likeliest recording of each before anybody's second.
 * One that is in the book is answered from it, unless `all` is wanted.
 */
export async function sampleLinksOf(songs: readonly { artist: string; title: string }[], until: number, { each = 2, all = false } = {}): Promise<Links[]> {
  const out = songs.map(({ artist, title }): Links => ({ samples: knownSamples(artist, title), whole: true }));
  const rest = songs.map((song, i) => ({ song, to: out[i] })).filter(({ to }) => all || !to.samples.length);
  if (!rest.length) return out;
  let recordings: any[];
  try {
    const query = encodeURIComponent(songsQuery(rest.map((r) => r.song)));
    recordings = (await musicbrainz<any>(`recording/?query=${query}&fmt=json&limit=100`, until)).recordings ?? [];
  } catch {
    for (const { to } of rest) to.whole = false;
    return out;
  }
  // The search's own order is no use: it goes by the words, and they all have
  // the same words. By its first five, "Never Let Me Down" samples nothing. The
  // recording on the most releases is the one people have written about. It has
  // to BE the song, all the same: a remix is built from something else.
  const turns = rest.map((r) => ({
    ...r,
    ids: recordings
      .filter((x) => sameSong(x.title ?? "", r.song.title) && titleFit(r.song.title, x.title ?? "") !== VERSION && sameArtist(creditName(x["artist-credit"]) ?? "", r.song.artist))
      .sort((a, b) => (b.releases?.length ?? 0) - (a.releases?.length ?? 0))
      .slice(0, each)
      .map((x) => x.id as string),
    seen: new Set(r.to.samples.map((k) => keyOf(k.role, k.artist, k.title))),
  }));
  await Promise.all(
    Array.from({ length: each }).flatMap((_, n) =>
      turns
        .filter((t) => t.ids[n])
        .map(({ song, to, ids, seen }) =>
          musicbrainz<any>(`recording/${ids[n]}?${RELS}`, until).then(
            (d) => addLinks(d.relations ?? [], song, to.samples, seen),
            () => void (to.whole = false)
          )
        )
    )
  );
  for (const { to } of rest) to.samples.sort((a, b) => ORDER[a.role] - ORDER[b.role]);
  return out;
}

/** One song, as fully as there is time for. */
export const sampleLinks = async (artist: string, title: string): Promise<Links> => (await sampleLinksOf([{ artist, title }], Date.now() + 8_000, { each: 5, all: true }))[0];

export interface TrackLinks {
  title: string;
  samples: SampleRef[];
}

/**
 * The same for a whole album, in three questions.
 *
 * A song costs up to six, and MusicBrainz takes one a second: an album of
 * seventeen wanted a hundred, most of them were refused, and a refused track
 * looked like one that samples nothing. A release comes with every recording
 * on it and what each is connected to, so the album is asked for instead: as
 * it first came out, and its longest edition, which has the songs added since.
 */
export async function albumLinks(artist: string, album: string): Promise<{ tracks: TrackLinks[]; whole: boolean }> {
  const until = Date.now() + 12_000;
  let releases: any[];
  try {
    const query = encodeURIComponent(`artist:${quoted(artist)} AND release:${quoted(album)} AND status:official`);
    releases = (await musicbrainz<any>(`release/?query=${query}&fmt=json&limit=40`, until)).releases ?? [];
  } catch {
    return { tracks: [], whole: false };
  }
  const own = releases.filter((r) => (r.score ?? 0) >= 70 && titleFit(album, r.title ?? "") >= CLOSE && sameArtist(creditName(r["artist-credit"]) ?? "", artist));
  if (!own.length) return { tracks: [], whole: true };

  const songs = (r: any): number => r["track-count"] ?? 0;
  const first = own.reduce((a, b) => ((b.date || "9999") < (a.date || "9999") ? b : a));
  const longest = own.reduce((a, b) => (songs(b) > songs(a) ? b : a));
  const ids = [...new Set<string>([first.id, ...(songs(longest) > songs(first) ? [longest.id] : [])])];

  let whole = true;
  const editions = await Promise.all(
    ids.map((id) =>
      musicbrainz<any>(`release/${id}?inc=recordings+artist-credits+recording-level-rels+recording-rels+work-rels&fmt=json`, until).catch(() => {
        whole = false;
        return {};
      })
    )
  );

  const tracks = new Map<string, TrackLinks & { seen: Set<string> }>();
  for (const recording of editions.flatMap((e: any) => (e.media ?? []).flatMap((m: any) => (m.tracks ?? []).map((t: any) => t.recording)))) {
    if (!recording?.title) continue;
    const key = titleKey(recording.title);
    let track = tracks.get(key);
    if (!track) {
      // The book is about the songs, and not about the remixes at the end of a reissue.
      const known = isOther(recording.title) ? [] : knownSamples(artist, recording.title);
      track = { title: recording.title, samples: known, seen: new Set(known.map((h) => keyOf(h.role, h.artist, h.title))) };
      tracks.set(key, track);
    }
    addLinks(recording.relations ?? [], { artist, title: recording.title }, track.samples, track.seen);
  }
  return {
    tracks: [...tracks.values()].filter((t) => t.samples.length).map(({ title, samples }) => ({ title, samples: samples.sort((a, b) => ORDER[a.role] - ORDER[b.role]) })),
    whole,
  };
}
