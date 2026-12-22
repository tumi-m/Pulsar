/**
 * Pulsar — quests: the template fallback.
 *
 * When no model is configured, or the agent fails twice, the listener still
 * gets a quest. These recipes build one from the catalogue and the curated
 * sample graph alone — no network, no model.
 *
 * Deterministic: the same inputs give the same quest, down to the last
 * field. A seeded PRNG (from kind, day, id and the taste summary) stands in
 * for Math.random, so every server that renders today's daily fallback
 * renders the same one, and a test can pin a quest exactly.
 *
 * Each recipe builds a QuestDraft plus the Evidence for what it used, and
 * runs it through validateQuestDraft — the same gate the agent's drafts go
 * through — so a template can never produce a quest the validator would
 * refuse, or one the app can't finish.
 *
 * Server-only: pulls in the sample graph.
 */

import { normaliseArtist } from "../match";
import { mostSampledArtists, traceChains, type GraphNode } from "../samples-graph";
import { catalogSamplers, mostSampledSources } from "../samples-catalog";
import type { MoodTag, Release } from "../types";
import { genreBucket, type GenreBucket } from "../utils";
import { Evidence } from "./evidence";
import { matchable, releaseMatchesFilter, songKey } from "./match";
import { MAX_STEPS, TEXT_LIMITS, type Quest, type QuestAccent, type SongRef, type TasteSummary } from "./types";
import {
  QUEST_MOODS,
  clipQuestText,
  validateQuestDraft,
  type DraftStep,
  type QuestDraft,
  type ValidateContext,
} from "./validate";

export interface TemplateInput {
  kind: "daily" | "personal";
  /** Daily quests: the UTC day, "YYYY-MM-DD". Defaults to `now`'s UTC day. */
  day?: string;
  taste?: TasteSummary;
  catalog: readonly Release[];
  now: Date;
  id: string;
}

export const TEMPLATE_RECIPES = ["chain", "decade", "mood", "lane", "label"] as const;
export type TemplateRecipe = (typeof TEMPLATE_RECIPES)[number];

export interface TemplateDraft {
  draft: QuestDraft;
  evidence: Evidence;
}

/* ── seeded randomness ──────────────────────────────────────────── */

/** FNV-1a: a string to a 32-bit seed. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: small, fast, and identical on every JS engine. */
function prng(seed: string): () => number {
  let a = hash(seed);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = () => number;

const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.floor(rng() * items.length)];

function shuffle<T>(rng: Rng, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Weighted pick; weights must be positive. */
function pickWeighted<T>(rng: Rng, items: readonly { item: T; weight: number }[]): T {
  const total = items.reduce((s, x) => s + x.weight, 0);
  let r = rng() * total;
  for (const x of items) {
    r -= x.weight;
    if (r < 0) return x.item;
  }
  return items[items.length - 1].item;
}

/** JSON with sorted keys, so the same taste always seeds the same quest. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/* ── text ───────────────────────────────────────────────────────── */

/** The first option that fits, else the last one clipped. */
function fit(max: number, ...options: string[]): string {
  for (const o of options) if (o.length <= max) return o;
  return clipQuestText(options[options.length - 1], max);
}

const shown = (r: Release) => r.clean_title || r.title;
const year = (r: Release) => (r.release_date ?? "").slice(0, 4);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Play Untrue by Burial", shortened until it fits a step label. */
function recordLabel(verb: string, r: SongRef, tail = ""): string {
  return fit(
    TEXT_LIMITS.stepLabel,
    `${verb} ${r.title} by ${r.artist}${tail}`,
    `${verb} ${r.title} by ${r.artist}`,
    `${verb} ${r.title}`
  );
}

/* ── catalogue helpers ──────────────────────────────────────────── */

/** Distinct records (by songKey) in catalogue order. */
function distinct(records: readonly Release[]): Release[] {
  const seen = new Set<string>();
  const out: Release[] = [];
  for (const r of records) {
    const k = songKey(r.artist, r.title);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

/** Records the listener already played or crated: a quest should send them somewhere new. */
function knownKeys(taste: TasteSummary | undefined): Set<string> {
  const keys = new Set<string>();
  for (const s of [...(taste?.recent ?? []), ...(taste?.crated ?? [])]) {
    if (s && typeof s.artist === "string" && typeof s.title === "string") keys.add(songKey(s.artist, s.title));
  }
  return keys;
}

/**
 * A record they don't know yet when there is one — and always one a play can
 * be recognised as (lib/quests/match matchable), or the step naming it could
 * never tick. Null when the list has none of those.
 */
function pickFresh(rng: Rng, records: readonly Release[], known: Set<string>): Release | null {
  const playable = records.filter((r) => matchable(r));
  if (!playable.length) return null;
  const unknown = playable.filter((r) => !known.has(songKey(r.artist, r.title)));
  return pick(rng, unknown.length ? unknown : playable);
}

const weightOf = (w: Record<string, number> | undefined, key: string): number => {
  const v = w?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
};

/**
 * The genre filter each taste bucket (lib/utils GENRE_BUCKETS) digs with: a
 * word catalogue genres and tags actually use. Typed as a full Record so a
 * new bucket fails to compile until it has one.
 *
 * A filter holds one word and a bucket is a whole keyword list ("Soul / R&B"
 * is soul, r&b, funk, motown…), so the word never covers its bucket: SZA's
 * "R&B / Alternative R&B" is Soul / R&B to the app and not "soul" to the
 * filter. The lane quest therefore says the WORD wherever it asks for
 * something ("Play 3 soul records"); the bucket appears only where it speaks
 * of the listener's taste, which is measured in buckets.
 */
const LANE_GENRE: Record<GenreBucket, string> = {
  "Hip-Hop": "hip-hop",
  Afrobeats: "afrobeat",
  Amapiano: "amapiano",
  House: "house",
  Electronic: "electronic",
  Reggae: "reggae",
  "Soul / R&B": "soul",
  Gospel: "gospel",
  Pop: "pop",
  Rock: "rock",
  Metal: "metal",
  Jazz: "jazz",
  Blues: "blues",
  Latin: "latin",
  Classical: "classical",
  "Folk / Country": "folk",
};

const LANE_BUCKETS = Object.keys(LANE_GENRE) as GenreBucket[];

/**
 * The catalogue grouped the ways the recipes dig through it. Built once per
 * catalogue array and kept while the array lives: the catalogue is a module
 * constant, and re-grouping (and genre-matching) the same few hundred records
 * for every recipe a run tries is most of a template's cost. Callers pass the
 * catalogue as a readonly array; nothing here mutates it or the lists it builds.
 */
interface CatalogIndex {
  byArtist: Map<string, Release[]>;
  byDecade: Map<number, Release[]>;
  byMood: Map<MoodTag, Release[]>;
  byLabel: Map<string, { name: string; records: Release[] }>;
  /** Records the lane's genre word matches: what its counted steps accept. */
  byLane: Map<GenreBucket, Release[]>;
  /**
   * Of those, the ones the app itself files under the bucket (lib/utils
   * genreBucket): the only fair "way in". The word alone also matches records
   * from other lanes — "soul" finds The College Dropout's "Chipmunk Soul" — and
   * an anchor from the listener's own lane defeats the quest.
   */
  laneAnchors: Map<GenreBucket, Release[]>;
}

const indexes = new WeakMap<readonly Release[], CatalogIndex>();

function indexCatalog(catalog: readonly Release[]): CatalogIndex {
  const cached = indexes.get(catalog);
  if (cached) return cached;
  const add = <K>(m: Map<K, Release[]>, k: K, r: Release) => {
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  };
  const index: CatalogIndex = {
    byArtist: new Map(),
    byDecade: new Map(),
    byMood: new Map(),
    byLabel: new Map(),
    byLane: new Map(),
    laneAnchors: new Map(),
  };
  for (const r of distinct(catalog)) {
    // The chain recipe's record to play: only one a play can be recognised as.
    if (matchable(r)) add(index.byArtist, normaliseArtist(r.artist), r);
    const y = Number.parseInt(year(r), 10);
    if (Number.isFinite(y) && y >= 1900) add(index.byDecade, Math.floor(y / 10) * 10, r);
    if (r.mood && QUEST_MOODS.includes(r.mood)) add(index.byMood, r.mood, r);
    const name = typeof r.label === "string" ? r.label.trim() : "";
    if (name) {
      const k = name.toLowerCase();
      const entry = index.byLabel.get(k) ?? { name, records: [] };
      entry.records.push(r);
      index.byLabel.set(k, entry);
    }
    const own = genreBucket(r.genre);
    for (const bucket of LANE_BUCKETS) {
      if (!releaseMatchesFilter(r, { genre: LANE_GENRE[bucket] })) continue;
      add(index.byLane, bucket, r);
      if (own === bucket) add(index.laneAnchors, bucket, r);
    }
  }
  indexes.set(catalog, index);
  return index;
}

/* ── recipes ────────────────────────────────────────────────────── */

interface RecipeInput {
  kind: "daily" | "personal";
  taste?: TasteSummary;
  index: CatalogIndex;
  rng: Rng;
  known: Set<string>;
  /** The latest decade a filter may name (the validator refuses later ones). */
  latestDecade: number;
}

type Recipe = (input: RecipeInput) => TemplateDraft | null;

/** Follow a traced ancestry straight up: song, what it samples, what that samples. */
function straightChain(nodes: GraphNode[]): GraphNode[] {
  if (!nodes.length) return [];
  const chain = [nodes[0]];
  for (;;) {
    const parent = chain[chain.length - 1];
    const next = nodes.find((n) => n.parentId === parent.id);
    if (!next) return chain;
    chain.push(next);
  }
}

interface ChainShape {
  shape: "chain" | "crossroads";
  songs: SongRef[];
  /** Whose catalogue record to put on, best first. */
  recordFrom: SongRef[];
  /** Touches one of the most-sampled artists. */
  canon: boolean;
}

let shapes: ChainShape[] | null = null;

/**
 * Every usable path through the sample graph. The graph is static, so this
 * is worked out once per process rather than per quest — tracing every
 * sampler's ancestry is the expensive part of a template.
 */
function chainShapes(): ChainShape[] {
  if (shapes) return shapes;
  const canon = new Set(mostSampledArtists(12).map((a) => normaliseArtist(a.artist)));
  const touchesCanon = (songs: SongRef[]) => songs.some((s) => canon.has(normaliseArtist(s.artist)));
  const out: ChainShape[] = [];
  for (const root of catalogSamplers(1000)) {
    const traced: SongRef[] = straightChain(traceChains(root.artist, root.title, 2).nodes).map((n) => ({
      artist: n.artist,
      title: n.title,
    }));
    // Stop before a song a breakdown can't be recognised as: its step would
    // stay open forever.
    const cut = traced.findIndex((s) => !matchable(s));
    const chain = cut === -1 ? traced : traced.slice(0, cut);
    if (chain.length < 2) continue;
    // The oldest record on the chain is the one worth putting on.
    out.push({ shape: "chain", songs: chain, recordFrom: [...chain].reverse(), canon: touchesCanon(chain) });
  }
  for (const src of mostSampledSources(1000)) {
    const source = { artist: src.artist, title: src.title };
    if (src.count < 2 || !matchable(source)) continue;
    const songs: SongRef[] = [];
    for (const s of [source, ...src.takers]) {
      const k = songKey(s.artist, s.title);
      if (songs.length < 3 && matchable(s) && !songs.some((x) => songKey(x.artist, x.title) === k)) songs.push(s);
    }
    if (songs.length >= 2) out.push({ shape: "crossroads", songs, recordFrom: songs, canon: touchesCanon(songs) });
  }
  // The seeded pick walks this list in order, so its order must not depend on
  // the server's locale: mostSampledSources breaks its (many) ties with
  // localeCompare. Code-unit order of each path's song keys is the same
  // everywhere.
  const key = (c: ChainShape) => `${c.shape}|${c.songs.map((s) => songKey(s.artist, s.title)).join(">")}`;
  out.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  shapes = out;
  return out;
}

/**
 * Dig the chain: open sample breakdowns along a real path in the graph, then
 * put on a catalogue record by someone on it. Two shapes: a chain (a song,
 * what it lifts, what THAT lifts) and a crossroads (a much-sampled record and
 * the songs that took from it).
 */
const chainRecipe: Recipe = ({ index, rng, taste, known }) => {
  const favourites = new Set((taste?.topArtists ?? []).filter((a) => typeof a === "string").map(normaliseArtist));

  const candidates: { item: ChainShape & { records: Release[] }; weight: number }[] = [];
  for (const shape of chainShapes()) {
    // Exact artist identity here, not lib/match's loose containment: "Annie"
    // (the cast recording) is not Annie Lennox.
    const records = shape.recordFrom.map((s) => index.byArtist.get(normaliseArtist(s.artist))).find((rs) => rs?.length) ?? [];
    // Three songs, or two plus a record to play: anything less isn't a quest.
    if (shape.songs.length < 3 && !records.length) continue;
    let weight = 1;
    if (shape.songs.length >= 3) weight += 1;
    if (records.length) weight += 2;
    if (shape.canon) weight += 1;
    if (shape.songs.some((s) => favourites.has(normaliseArtist(s.artist)))) weight += 4;
    candidates.push({ item: { ...shape, records }, weight });
  }
  if (!candidates.length) return null;

  const picked = pickWeighted(rng, candidates);
  const c = { ...picked, record: picked.records.length ? pickFresh(rng, picked.records, known) : null };
  const evidence = new Evidence();
  const steps: DraftStep[] = [];
  const [first, second, third] = c.songs;

  c.songs.forEach((s, i) => {
    evidence.addSong(s);
    const label =
      c.shape === "chain"
        ? i === 0
          ? recordLabel("Open the samples on", s)
          : recordLabel("Go back one: open", s)
        : i === 0
          ? recordLabel("Open the samples on", s)
          : recordLabel("Open", s, ", which lifts from it");
    steps.push({ kind: "open_samples", artist: s.artist, title: s.title, label });
  });
  if (c.record) {
    evidence.addRelease(c.record);
    const r = { artist: c.record.artist, title: shown(c.record) };
    steps.push({
      kind: "listen",
      artist: c.record.artist,
      title: c.record.title,
      label: recordLabel("Play", r),
      hint: fit(TEXT_LIMITS.stepHint, `${c.record.artist} is one link in this chain; this is their record in the catalogue.`, "One link in this chain, on a record in the catalogue."),
    });
    if (steps.length < MAX_STEPS && rng() < 0.6) {
      steps.push({ kind: "crate", artist: c.record.artist, title: c.record.title, label: recordLabel("Crate", r) });
    }
  }

  const title =
    c.shape === "chain"
      ? fit(TEXT_LIMITS.title, `Under ${first.title}`, "Dig the chain")
      : fit(TEXT_LIMITS.title, `Who took ${first.title}`, "Dig the chain");
  const then = c.record ? ` Then put on ${c.record.artist}.` : "";
  // "Title by Artist", never "Artist's Title": a possessive built from a name
  // reads wrong for half the graph ("The Winstons's", "Beastie Boys's").
  const by = (s: SongRef) => `${s.title} by ${s.artist}`;
  // Two takers by one artist are named by title, or it reads "Nas and Nas".
  const takers = !third
    ? `${second.artist} lifted`
    : normaliseArtist(second.artist) === normaliseArtist(third.artist)
      ? `${second.title} and ${third.title} both lift`
      : `${second.artist} and ${third.artist} both lifted`;
  const blurb =
    c.shape === "chain"
      ? fit(
          TEXT_LIMITS.blurb,
          `${by(first)} lifts from ${by(second)}${third ? `, which lifts from ${by(third)}` : ""}. Follow the samples back.${then}`,
          `${first.title} lifts from ${second.title}${third ? `, which lifts from ${third.title}` : ""}. Follow the samples back.${then}`,
          `Follow ${first.title} back through its samples.${then}`
        )
      : fit(
          TEXT_LIMITS.blurb,
          `${takers} from ${by(first)}. Open the source, then the ${third ? "songs" : "song"} that took from it.${then}`,
          `Open ${first.title}, then the ${third ? "songs" : "song"} that took from it.${then}`
        );
  return {
    draft: { title, blurb, badge: { name: "Chain Digger", accent: "sony" }, steps },
    evidence,
  };
};

/** Decade dive: one record to start, then dig sideways through its decade. */
const decadeRecipe: Recipe = ({ index, rng, known, latestDecade }) => {
  const { byDecade } = index;
  // Enough that "3 records" leaves real choice, not a forced list. A
  // mistyped future release date must not make a decade the validator refuses.
  const decades = [...byDecade.entries()]
    .filter(([d, rs]) => rs.length >= 6 && d <= latestDecade)
    .map(([d]) => d)
    .sort((a, b) => a - b);
  if (!decades.length) return null;
  const decade = pick(rng, decades);
  const records = byDecade.get(decade)!;
  const anchor = pickFresh(rng, records, known);
  if (!anchor) return null;
  const evidence = new Evidence();
  evidence.addRelease(anchor);

  const steps: DraftStep[] = [
    {
      kind: "listen",
      artist: anchor.artist,
      title: anchor.title,
      label: recordLabel("Start with", { artist: anchor.artist, title: shown(anchor) }, ` (${year(anchor)})`),
    },
    { kind: "listen_matching", filter: { decade }, count: 3, label: `Play 3 records from the ${decade}s` },
    {
      kind: "crate_matching",
      filter: { decade },
      count: 2,
      label: `Crate 2 records from the ${decade}s`,
      hint: "Crate the ones you'd still play next week.",
    },
  ];
  if (rng() < 0.5) steps.push({ kind: "export", label: "Export the crate" });

  return {
    draft: {
      title: `Decade dive: the ${decade}s`,
      blurb: fit(
        TEXT_LIMITS.blurb,
        `The catalogue holds ${records.length} records from the ${decade}s. Start with ${shown(anchor)}, then dig sideways and crate what holds up.`,
        `Start with ${shown(anchor)}, then dig sideways through the ${decade}s and crate what holds up.`
      ),
      badge: { name: `${decade}s Diver`, accent: "tps" },
      steps,
    },
    evidence,
  };
};

/** The Walkman colour each mood already wears in the grid (lib/utils MOOD_COLORS). */
const MOOD_ACCENT: Record<MoodTag, QuestAccent> = {
  euphoric: "sport",
  melancholic: "tps",
  energetic: "vu",
  ambient: "sony",
  raw: "vu",
  cinematic: "sony",
  hypnotic: "lcd",
  tender: "tps",
};

/** Mood ring: let a mood pick the records instead of a genre. */
const moodRecipe: Recipe = ({ index, rng, taste, known }) => {
  const { byMood } = index;
  const moods = QUEST_MOODS.filter((m) => (byMood.get(m)?.length ?? 0) >= 4);
  if (!moods.length) return null;
  // A personal quest leans into the moods they already reach for; it is the
  // lane quest's job to push them out of it.
  const liked = moods
    .filter((m) => weightOf(taste?.moods, m) > 0)
    .sort((a, b) => weightOf(taste?.moods, b) - weightOf(taste?.moods, a));
  const mood = pick(rng, liked.length ? liked.slice(0, 3) : moods);
  const records = byMood.get(mood)!;
  const keeper = pickFresh(rng, records, known);
  if (!keeper) return null;
  const evidence = new Evidence();
  evidence.addRelease(keeper);

  const steps: DraftStep[] = [
    { kind: "listen_matching", filter: { mood }, count: 3, label: `Play 3 ${mood} records` },
    {
      kind: "favorite",
      artist: keeper.artist,
      title: keeper.title,
      label: recordLabel("Favorite", { artist: keeper.artist, title: shown(keeper) }),
    },
  ];
  if (rng() < 0.5) {
    steps.push({ kind: "crate_matching", filter: { mood }, count: 2, label: `Crate 2 ${mood} records` });
  }
  steps.push({ kind: "export", label: "Export a crate", hint: "Any crate counts: a playlist, a CSV or a share card." });

  return {
    draft: {
      title: `Mood ring: ${cap(mood)}`,
      blurb: fit(
        TEXT_LIMITS.blurb,
        `Three ${mood} records from anywhere in the catalogue, one keeper, then a crate out the door. Let the mood do the picking, not the genre.`
      ),
      badge: { name: `${cap(mood)} Ring`, accent: MOOD_ACCENT[mood] },
      steps,
    },
    evidence,
  };
};

/**
 * Out of your lane: the lane their taste weights lowest, or not at all. The
 * lane is a taste bucket; what the steps ask for is its genre word (see
 * LANE_GENRE), so every line that asks for something says the word.
 */
const laneRecipe: Recipe = ({ kind, index, rng, taste, known }) => {
  const lanes = LANE_BUCKETS.map((bucket) => ({
    bucket,
    genre: LANE_GENRE[bucket],
    weight: weightOf(taste?.genres, bucket),
    records: index.byLane.get(bucket) ?? [],
    anchors: (index.laneAnchors.get(bucket) ?? []).filter((r) => matchable(r)),
  })).filter((l) => l.records.length >= 3 && l.anchors.length > 0);
  if (!lanes.length) return null;
  const lowest = Math.min(...lanes.map((l) => l.weight));
  const lane = pick(rng, lanes.filter((l) => l.weight === lowest));
  const { genre, records } = lane;
  const anchor = pickFresh(rng, lane.anchors, known);
  if (!anchor) return null;
  const listenCount = Math.min(3, records.length);
  const evidence = new Evidence();
  evidence.addRelease(anchor);

  const personal = kind === "personal" && Boolean(taste?.genres && Object.keys(taste.genres).length);
  const listenLabel = `Play ${plural(listenCount, `${genre} record`, `${genre} records`)}`;
  const steps: DraftStep[] = [
    {
      kind: "listen",
      artist: anchor.artist,
      title: anchor.title,
      label: recordLabel("Play", { artist: anchor.artist, title: shown(anchor) }),
      // True by construction: every anchor matches the lane's filter.
      hint: fit(TEXT_LIMITS.stepHint, `It counts toward "${listenLabel}" too.`),
    },
    {
      kind: "listen_matching",
      filter: { genre },
      count: listenCount,
      label: listenLabel,
      hint: fit(TEXT_LIMITS.stepHint, `Any record with ${genre} in its genre or tags counts.`),
    },
    {
      kind: "crate_matching",
      filter: { genre },
      count: 1,
      label: `Crate one ${genre} record you'd keep`,
    },
  ];

  return {
    draft: {
      title: personal ? `Out of your lane: ${cap(genre)}` : `Change lanes: ${cap(genre)}`,
      blurb: fit(
        TEXT_LIMITS.blurb,
        // The bucket only here: taste is measured in buckets, so this is the
        // one claim it is true of.
        personal
          ? `${lane.bucket} barely shows up in what you play. ${shown(anchor)} by ${anchor.artist} is a way into ${genre}; keep going from there.`
          : `A day in ${genre}. ${shown(anchor)} by ${anchor.artist} is a way in; keep going from there.`,
        `A way into ${genre}: start with ${shown(anchor)} and keep going.`
      ),
      badge: { name: "Lane Changer", accent: "lcd" },
      steps,
    },
    evidence,
  };
};

/** Label run: play through one label's run in the catalogue. */
const labelRecipe: Recipe = ({ index, rng, known }) => {
  const labels = [...index.byLabel.values()]
    .filter((l) => l.records.length >= 3 && l.name.length <= 40)
    // Code-unit order, not localeCompare: the order must not depend on the
    // server's locale, or two servers would pick different labels for one day.
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (!labels.length) return null;
  const { name, records } = pick(rng, labels);
  const anchor = pickFresh(rng, records, known);
  if (!anchor) return null;
  const evidence = new Evidence();
  evidence.addRelease(anchor);

  return {
    draft: {
      title: fit(TEXT_LIMITS.title, `Label run: ${name}`, "Label run"),
      blurb: fit(
        TEXT_LIMITS.blurb,
        `${records.length} records in the catalogue came out on ${name}. Play through the run and crate the ones that hold up.`
      ),
      badge: { name: fit(TEXT_LIMITS.badgeName, `${name} Runner`, "Label Runner"), accent: "sport" },
      steps: [
        {
          kind: "listen",
          artist: anchor.artist,
          title: anchor.title,
          label: recordLabel("Play", { artist: anchor.artist, title: shown(anchor) }),
        },
        { kind: "listen_matching", filter: { label: name }, count: 3, label: fit(TEXT_LIMITS.stepLabel, `Play 3 ${name} records`) },
        { kind: "crate_matching", filter: { label: name }, count: 2, label: fit(TEXT_LIMITS.stepLabel, `Crate 2 ${name} records`) },
      ],
    },
    evidence,
  };
};

const RECIPES: Record<TemplateRecipe, Recipe> = {
  chain: chainRecipe,
  decade: decadeRecipe,
  mood: moodRecipe,
  lane: laneRecipe,
  label: labelRecipe,
};

/* ── entry points ───────────────────────────────────────────────── */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function resolved(input: TemplateInput) {
  const today = input.now.toISOString().slice(0, 10);
  const day = input.kind === "daily" && input.day && DAY.test(input.day) ? input.day : today;
  const seed = [input.kind, day, input.id, input.taste ? stable(input.taste) : ""].join("|");
  return { day, seed };
}

/**
 * One recipe's draft and the evidence it used, or null when the catalogue
 * can't support that recipe. Exposed so tests can check every recipe, not
 * just the one a given seed lands on.
 */
export function templateDraft(recipe: TemplateRecipe, input: TemplateInput): TemplateDraft | null {
  const { seed } = resolved(input);
  return RECIPES[recipe]({
    kind: input.kind,
    taste: input.taste,
    index: indexCatalog(input.catalog),
    rng: prng(`${seed}|${recipe}`),
    known: knownKeys(input.taste),
    // From `now`, the same instant templateContext stamps as createdAt, which
    // is what the validator measures "the current decade" from.
    latestDecade: Math.floor(input.now.getUTCFullYear() / 10) * 10,
  });
}

/** The validation context a template quest is checked under. */
export function templateContext(input: TemplateInput, evidence: Evidence): ValidateContext {
  const { day } = resolved(input);
  const daily = input.kind === "daily";
  return {
    evidence,
    catalog: input.catalog,
    kind: input.kind,
    id: input.id,
    createdAt: input.now.toISOString(),
    source: "template",
    ...(daily ? { day, expiresAt: `${day}T23:59:59.999Z` } : {}),
  };
}

const titleKey = (s: string) => s.trim().toLowerCase();

/**
 * A deterministic quest from the catalogue and the sample graph. Recipes are
 * tried in a seeded order; one whose title the listener saw recently
 * (taste.avoidTitles) is passed over while another fits.
 */
export function templateQuest(input: TemplateInput): Quest {
  const { seed } = resolved(input);
  const avoid = new Set(
    (input.taste?.avoidTitles ?? []).filter((t) => typeof t === "string").map(titleKey)
  );
  let repeat: Quest | null = null;

  for (const recipe of shuffle(prng(`${seed}|order`), TEMPLATE_RECIPES)) {
    const built = templateDraft(recipe, input);
    if (!built) continue;
    const result = validateQuestDraft(built.draft, templateContext(input, built.evidence));
    if (!result.ok) {
      // A recipe the validator refuses is a bug in the recipe, not bad luck.
      // Say so in the server log and fall through to the next one.
      console.warn(`[quests] template "${recipe}" failed validation:`, result.errors);
      continue;
    }
    if (avoid.has(titleKey(result.quest.title))) {
      repeat ??= result.quest;
      continue;
    }
    return result.quest;
  }
  if (repeat) return repeat;
  // Unreachable with the shipped sample graph: the chain recipe needs no
  // catalogue at all.
  throw new Error("templateQuest: no recipe fits this catalogue");
}
