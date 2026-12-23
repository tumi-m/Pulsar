import { creditName, musicbrainz, quoted } from "../musicbrainz";
import type { RelationRole, SampleRef } from "../sample-ref";
import { knownSamples } from "../samples-known";
import { titleMatches } from "../match";
import { lookupKey, sameArtist, sameSong } from "../samples-match";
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

export async function sampleLinks(artist: string, title: string): Promise<Links> {
  const samples: SampleRef[] = [];
  const seen = new Set<string>();

  // Seed with hand-checked connections first: MusicBrainz's sample graph misses
  // a great many famous, exhaustively-documented samples, and these entries are
  // richer (they say what was actually taken).
  for (const hit of knownSamples(artist, title)) {
    seen.add(keyOf(hit.role, hit.artist, hit.title));
    samples.push(hit);
  }

  try {
    // 1) Find matching recordings. A song exists in MusicBrainz as MANY
    //    recordings (album cut, single edit, remaster, compilation appearance),
    //    and relationships are attached per-recording — often to only one.
    //    Checking just the top hit was the main reason coverage looked thin;
    //    we now merge relationships across several.
    const until = Date.now() + 8000;
    const query = encodeURIComponent(`artist:${quoted(artist)} AND recording:${quoted(title)}`);
    const searchData = await musicbrainz<any>(`recording/?query=${query}&fmt=json&limit=12`, until);
    // The search score only says the words are similar. Taking the top hit when
    // nothing scored well is how a song came back with another song's samples,
    // so a recording has to BE the one asked for, or it is not used.
    const targets: any[] = (searchData.recordings ?? [])
      .filter(
        (r: any) =>
          (r.score ?? 0) >= 80 &&
          sameSong(r.title ?? "", title) &&
          sameArtist(creditName(r["artist-credit"]) ?? "", artist)
      )
      .slice(0, 5);
    if (!targets.length) return { samples, whole: true }; // curated hits still stand

    // 2) Pull sample/cover/remix relationships from each. One it wouldn't
    //    answer about isn't one with none.
    let whole = true;
    const relLists = await Promise.all(
      targets.map((rec: any) =>
        musicbrainz<any>(`recording/${rec.id}?${RELS}`, until).then(
          (d) => (d.relations ?? []) as any[],
          () => {
            whole = false;
            return [];
          }
        )
      )
    );

    addLinks(relLists.flat(), { artist, title }, samples, seen);
    samples.sort((a, b) => ORDER[a.role] - ORDER[b.role]);

    return { samples, whole };
  } catch {
    // MusicBrainz wouldn't say: the curated hits still stand.
    return { samples, whole: false };
  }
}

const RELS = "inc=recording-rels+work-rels+artist-credits&fmt=json";

/**
 * The same for several songs, by `until` (a time), in the order they came.
 *
 * Six songs asked for one by one want thirty-six questions, and there is time
 * for ten: none of them was ever answered whole. Together they share a search,
 * and then take turns, the likeliest recording of each before anybody's second.
 * One that is in the book already is answered from it.
 */
export async function sampleLinksOf(songs: readonly { artist: string; title: string }[], until: number): Promise<Links[]> {
  const out = songs.map(({ artist, title }): Links => ({ samples: knownSamples(artist, title), whole: true }));
  const rest = songs.map((song, i) => ({ song, to: out[i] })).filter(({ to }) => !to.samples.length);
  if (!rest.length) return out;
  let recordings: any[];
  try {
    const query = encodeURIComponent(rest.map(({ song: s }) => `(artist:${quoted(s.artist)} AND recording:${quoted(s.title)})`).join(" OR "));
    recordings = (await musicbrainz<any>(`recording/?query=${query}&fmt=json&limit=100`, until)).recordings ?? [];
  } catch {
    for (const { to } of rest) to.whole = false;
    return out;
  }
  // The scores are no use here: they are out of the best match for any of the
  // songs. The one on the most releases is the one people have written about.
  const turns = rest.map((r) => ({
    ...r,
    ids: recordings
      .filter((x) => sameSong(x.title ?? "", r.song.title) && sameArtist(creditName(x["artist-credit"]) ?? "", r.song.artist))
      .sort((a, b) => (b.releases?.length ?? 0) - (a.releases?.length ?? 0))
      .slice(0, 2)
      .map((x) => x.id as string),
    seen: new Set<string>(),
  }));
  await Promise.all(
    [0, 1].flatMap((n) =>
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
  const own = releases.filter((r) => (r.score ?? 0) >= 70 && titleMatches(album, r.title ?? "") && sameArtist(creditName(r["artist-credit"]) ?? "", artist));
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
    const key = lookupKey(artist, recording.title);
    let track = tracks.get(key);
    if (!track) {
      const known = knownSamples(artist, recording.title);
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
