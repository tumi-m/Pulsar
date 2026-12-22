/**
 * What plays next in Clips, and why.
 *
 * Three kinds of clip share one feed: a record with its story, a sample heard
 * against the record it came from, and a record to name by ear. Records are
 * ranked by what the listener keeps, then stirred, so a feed leans their way
 * without becoming a list of what they already have.
 */
import { sequence, hash } from "@/lib/sleeve";
import { scoreRelease, type TasteProfile } from "@/lib/taste";
import type { Release } from "@/lib/types";
import { genreBucket } from "@/lib/utils";

/** A sample, as the page sends it: the names, and the moments if somebody has marked them. */
export interface FlipSeed {
  artist: string;
  title: string;
  year: string;
  sourceArtist: string;
  sourceTitle: string;
  sourceYear: string;
  note?: string;
  at?: [inSong: number, inSource: number];
}

export type Clip =
  | { kind: "record"; key: string; release: Release }
  | { kind: "flip"; key: string; release: Release; source: Release; note?: string; at?: [number, number] }
  | { kind: "guess"; key: string; release: Release; options: Release[] };

export type Channel = "all" | "flips" | "guess";

const slug = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

/** A record known only by name: enough to play, find a cover for and keep. */
export function namedRecord(artist: string, title: string, year?: string | null): Release {
  return {
    id: `sample:${slug(artist)}:${slug(title)}`,
    artist,
    title,
    type: "single",
    artwork_url: `/api/artwork?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`,
    release_date: year && /^\d{4}$/.test(year) ? `${year}-01-01` : "1900-01-01",
    genre: null, tags: [], mood: null,
    spotify: null, apple_music: null, tidal: null, soundcloud: null, youtube_music: null, boomplay: null,
    created_at: new Date(0).toISOString(),
    curator_note: null,
  };
}

const flipKey = (f: FlipSeed) => `flip:${slug(f.artist)}:${slug(f.title)}:${slug(f.sourceTitle)}`;
export const flipClip = (f: FlipSeed): Clip => ({
  kind: "flip",
  key: flipKey(f),
  release: namedRecord(f.artist, f.title, f.year),
  source: namedRecord(f.sourceArtist, f.sourceTitle, f.sourceYear),
  note: f.note,
  at: f.at,
});
export const recordClip = (release: Release): Clip => ({ kind: "record", key: `r:${release.id}`, release });

/** Three wrong answers that could be right: the same kind of music, from around then. */
export function guessClip(release: Release, pool: readonly Release[], rnd: () => number): Clip | null {
  const bucket = genreBucket(release.genre);
  const year = Number(release.release_date.slice(0, 4));
  const others = pool
    .filter((r) => r.id !== release.id && r.artist !== release.artist)
    .map((r) => ({
      r,
      far: (genreBucket(r.genre) === bucket ? 0 : 40) + Math.abs(Number(r.release_date.slice(0, 4)) - year) + rnd() * 14,
    }))
    .sort((a, b) => a.far - b.far);
  const wrong: Release[] = [];
  for (const { r } of others) {
    if (wrong.some((w) => w.artist === r.artist)) continue;
    wrong.push(r);
    if (wrong.length === 3) break;
  }
  if (wrong.length < 3) return null;
  const options = [...wrong];
  options.splice(Math.floor(rnd() * 4), 0, release);
  return { kind: "guess", key: `g:${release.id}`, release, options };
}

/** Sorted by taste, with enough chance in it that every visit differs. */
export function stir(pool: readonly Release[], profile: TasteProfile | null, rnd: () => number): Release[] {
  const scored = pool.map((r) => ({ r, s: (profile ? Math.min(6, scoreRelease(r, profile)) : 0) + rnd() * 7 }));
  scored.sort((a, b) => b.s - a.s);
  // Never the same artist twice running.
  const out: Release[] = [];
  const rest = scored.map((x) => x.r);
  while (rest.length) {
    const last = out[out.length - 1]?.artist;
    const i = Math.max(0, rest.findIndex((r) => r.artist !== last));
    out.push(...rest.splice(i, 1));
  }
  return out;
}

export interface FeedInput {
  pool: readonly Release[];
  flips: readonly FlipSeed[];
  profile: TasteProfile | null;
  seed: string;
  channel: Channel;
}

/** The whole feed, in order. Everything in it is a few names, so there's no need for pages. */
export function buildFeed({ pool, flips, profile, seed, channel }: FeedInput): Clip[] {
  const rnd = sequence(hash(`${seed}|${channel}`));
  const records = stir(pool, profile, rnd);
  const f = [...flips].map((x) => ({ x, k: rnd() - (x.at ? 0.35 : 0) })).sort((a, b) => a.k - b.k).map((o) => flipClip(o.x));
  const guesses = () => records.filter((r) => r.artist !== "Various Artists");
  if (channel === "flips") return f;
  if (channel === "guess") return guesses().map((r) => guessClip(r, pool, rnd)).filter((c): c is Clip => c !== null);

  // Two records, a flip, a record, a guess, and round again.
  const out: Clip[] = [];
  const quiz = guesses().slice(Math.floor(records.length / 2));
  const quizzed = new Set<string>();
  let fi = 0;
  let qi = 0;
  const pattern = ["record", "record", "flip", "record", "guess", "record", "flip"] as const;
  let step = 0;
  const queue = [...records];
  while (queue.length) {
    const kind = pattern[step++ % pattern.length];
    if (kind === "flip" && fi < f.length) out.push(f[fi++]);
    else if (kind === "guess" && qi < quiz.length) {
      const c = guessClip(quiz[qi], pool, rnd);
      quizzed.add(quiz[qi++].id);
      if (c) out.push(c);
    } else {
      // Not the answer to a question just asked.
      const next = queue.shift()!;
      if (!quizzed.has(next.id)) out.push(recordClip(next));
    }
  }
  return out;
}

/** Records like this one: its music, its mood, its time. */
export function similar(release: Release, pool: readonly Release[], count = 3): Release[] {
  const bucket = genreBucket(release.genre);
  const tags = new Set(release.tags.map((t) => t.toLowerCase()));
  const year = Number(release.release_date.slice(0, 4));
  const seen = new Set([release.artist.toLowerCase()]);
  return pool
    .filter((r) => r.id !== release.id)
    .map((r) => ({
      r,
      s:
        (r.genre && r.genre === release.genre ? 4 : 0) +
        (bucket && genreBucket(r.genre) === bucket ? 3 : 0) +
        (release.mood && r.mood === release.mood ? 2 : 0) +
        r.tags.filter((t) => tags.has(t.toLowerCase())).length * 1.5 -
        Math.min(3, Math.abs(Number(r.release_date.slice(0, 4)) - year) / 10),
    }))
    .sort((a, b) => b.s - a.s)
    .filter(({ r }) => !seen.has(r.artist.toLowerCase()) && seen.add(r.artist.toLowerCase()))
    .slice(0, count)
    .map((x) => x.r);
}
