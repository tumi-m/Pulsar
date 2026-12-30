/**
 * Pulsar — quests: what the quest master can look up.
 *
 * The agent researches Pulsar's own catalogue and the curated sample graph
 * through these tools, then hands in a quest through `submit_quest`. All of
 * them are read-only, and all but find_records are a filter over data already
 * in memory, so DeepSeek-V4.1-Flash-1214's parallel tool calls cost nothing
 * extra to run side by side. find_records asks Deezer for records Pulsar
 * doesn't stock.
 *
 * Two rules hold for every tool:
 *
 *  • The arguments are model output. Each tool parses them with zod first,
 *    and a refusal goes back to the model in words it can act on.
 *  • Whatever a tool returns is recorded in the run's Evidence. A quest may
 *    only name records that came back from a tool, so the evidence is the
 *    model's whole world: a record it "remembers" but never looked up fails
 *    validation however well it is spelled.
 *
 * Results are compact JSON with lists capped at LIST_CAP. They go back into
 * the model's context every round, so every field must earn its place.
 *
 * Listener data (listener_taste) is the one thing returned that is NOT
 * evidence: it is what the client said about itself, and a record named
 * there proves nothing about the catalogue.
 *
 * Server-only: reads the catalogue and the sample graph.
 */

import { z } from "zod";
import type { JSONSchema, ToolParse, ToolSpec } from "../ai/ollama";
import { pick } from "../identity";
import { fold, normaliseArtist } from "../match";
import { namedOutside, wordsOutside } from "../lookup/records";
import { mostSampledSources } from "../samples-catalog";
import { artistProfile, relatedSongs, traceChains } from "../samples-graph";
import type { MoodTag, Release } from "../types";
import { GENRE_BUCKETS, genreBucket, type GenreBucket } from "../utils";
import { Evidence } from "./evidence";
import { songKey } from "./match";
import type { QuestFilter, SongRef, TasteSummary } from "./types";
import {
  FILTER_TEXT_MAX,
  QUEST_DRAFT_JSON_SCHEMA,
  QUEST_MOODS,
  cleanQuestText,
  countMatching,
  MAX_OUTSIDE_STEPS,
  validateQuestDraft,
  type ValidateContext,
} from "./validate";

// docs/quests.md lists Evidence beside the tools; it lives in ./evidence.
export { Evidence };

export const QUEST_TOOL_NAMES = [
  "search_catalog",
  "trace_sample_chain",
  "most_sampled",
  "artist_connections",
  "related_songs",
  "find_records",
  "listener_taste",
  "submit_quest",
] as const;
export type QuestToolName = (typeof QUEST_TOOL_NAMES)[number];

/** Longest list any lookup returns. */
export const LIST_CAP = 12;

/** Each tool has its own argument type; runToolLoop only passes parse's output to run. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type QuestTool = ToolSpec<any>;

export interface QuestToolsInput {
  /** This run's evidence: every tool records what it returned here. */
  evidence: Evidence;
  /** The catalogue to search (CATALOG in production). */
  catalog: readonly Release[];
  /** The listener's summary, for personal quests. Sanitised again here. */
  taste?: TasteSummary;
  /** How submit_quest checks a draft, minus the evidence it adds itself. */
  validateCtx: Omit<ValidateContext, "evidence">;
}

/* ── argument parsing ───────────────────────────────────────────── */

/** Infers T from parse, so run gets a typed value. */
const tool = <T>(spec: ToolSpec<T>): ToolSpec<T> => spec;

/** A refusal as one line the model can act on: which argument, what is wrong. */
function refusal(name: string, err: z.ZodError): string {
  const parts = err.issues.slice(0, 4).map((i) => {
    const where = i.path.length ? i.path.join(".") : "arguments";
    return `${where}: ${i.message}`;
  });
  return `${name}: ${parts.join("; ")}`;
}

function parser<S extends z.ZodType>(name: string, schema: S): (args: unknown) => ToolParse<z.output<S>> {
  return (args) => {
    const r = schema.safeParse(args ?? {});
    return r.success ? { ok: true, value: r.data } : { ok: false, error: refusal(name, r.error) };
  };
}

/** Unset, however the model wrote it: models that fill every property send "" or null. */
const blank = (v: unknown) => (v === null || (typeof v === "string" && !v.trim()) ? undefined : v);

/** "3", "1990s" and 1990.0 all arrive; refusing them wastes a round. */
const numberish = (v: unknown) => {
  const b = blank(v);
  if (typeof b === "string") {
    const m = /^\s*(-?\d+(?:\.\d+)?)s?\s*$/i.exec(b);
    if (m) return Number(m[1]);
  }
  return b;
};

/**
 * Optional text, cleaned and cut to `max`. The raw cap refuses a runaway
 * string before lib/match's normalisers (quadratic on a run of brackets)
 * ever see it.
 */
const optionalText = (max: number) =>
  z.preprocess(
    blank,
    z
      .string()
      .max(500, "is far too long")
      .transform((s) => cleanQuestText(s).slice(0, max))
      .optional()
  );

const requiredText = (max: number, what: string) =>
  z
    .string({ error: (i) => (i.input === undefined ? `${what} is required` : `${what} must be a string`) })
    .max(500, "is far too long")
    .transform((s) => cleanQuestText(s).slice(0, max))
    .refine((s) => s.length > 0, `${what} is required`);

/** A whole number clamped into range: asking for 20 results gets 12, not an error. */
const clampedInt = (min: number, max: number) =>
  z.preprocess(
    numberish,
    z
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .transform((n) => Math.min(max, Math.max(min, n)))
      .optional()
  );

const moodArg = z.preprocess(
  (v) => blank(typeof v === "string" ? v.trim().toLowerCase() : v),
  z.enum(QUEST_MOODS as [MoodTag, ...MoodTag[]], {
    error: `must be one of ${QUEST_MOODS.join(", ")}`,
  }).optional()
);

/** Any year reads as its decade: 1994 means the 1990s. */
const decadeArg = z.preprocess(
  numberish,
  z
    .number({ error: "must be the first year of a decade, e.g. 1990" })
    .int("must be a year, e.g. 1990")
    .min(1900, "must be 1900 or later")
    .max(2100, "must be a year, e.g. 1990")
    .transform((y) => Math.floor(y / 10) * 10)
    .optional()
);

/* ── the catalogue, indexed once ────────────────────────────────── */

interface Indexed {
  release: Release;
  key: string;
  /** normaliseArtist(artist), for the loose song → release lookup. */
  artist: string;
  year: number | null;
  /** Folded artist, title, genre, tags, label and year: what a query searches. */
  haystack: string;
  foldedArtist: string;
  foldedTitle: string;
}

interface CatalogIndex {
  entries: Indexed[];
  byKey: Map<string, Release>;
  /** Records the app files under each genre bucket (lib/utils genreBucket). */
  bucketCounts: Map<GenreBucket, number>;
}

const indexes = new WeakMap<readonly Release[], CatalogIndex>();

const yearOf = (r: Release): number | null => {
  const y = Number.parseInt((r.release_date ?? "").slice(0, 4), 10);
  return Number.isFinite(y) ? y : null;
};

/**
 * Built once per catalogue array and kept while it lives: the catalogue is
 * a module constant and every lookup in every run reads it.
 */
function indexCatalog(catalog: readonly Release[]): CatalogIndex {
  const cached = indexes.get(catalog);
  if (cached) return cached;
  const entries: Indexed[] = [];
  const byKey = new Map<string, Release>();
  const bucketCounts = new Map<GenreBucket, number>();
  for (const r of catalog) {
    if (!r || typeof r.artist !== "string" || typeof r.title !== "string") continue;
    const key = songKey(r.artist, r.title);
    if (!byKey.has(key)) byKey.set(key, r);
    const year = yearOf(r);
    const tags = Array.isArray(r.tags) ? r.tags : [];
    entries.push({
      release: r,
      key,
      artist: normaliseArtist(r.artist),
      year,
      haystack: fold([r.artist, r.title, r.genre ?? "", ...tags, r.label ?? "", year ?? ""].join(" ")),
      foldedArtist: fold(r.artist),
      foldedTitle: fold(r.title),
    });
    const bucket = genreBucket(r.genre);
    if (bucket) bucketCounts.set(bucket, (bucketCounts.get(bucket) ?? 0) + 1);
  }
  const index = { entries, byKey, bucketCounts };
  indexes.set(catalog, index);
  return index;
}

/**
 * The catalogue record a sample-graph song names, if Pulsar has one. Exact
 * identity first; then lib/identity's rules (artist AND title), tried only on
 * records whose artist could match, which is nearly none.
 */
function catalogRecordFor(index: CatalogIndex, song: SongRef): Release | undefined {
  const exact = index.byKey.get(songKey(song.artist, song.title));
  if (exact) return exact;
  const want = normaliseArtist(song.artist);
  if (!want) return undefined;
  const near = index.entries.filter((e) => e.artist && (e.artist.includes(want) || want.includes(e.artist)));
  if (!near.length) return undefined;
  return pick(near, song, (e) => e.release)?.release;
}

/** Code-unit order: the same on every server, whatever its locale. */
const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** One record as the model reads it: no ids, links or artwork, nulls left out. */
function compact(r: Release) {
  const year = yearOf(r);
  const tags = Array.isArray(r.tags) ? r.tags.filter((t) => typeof t === "string").slice(0, 4) : [];
  return {
    artist: r.artist,
    title: r.title,
    ...(year !== null ? { year } : {}),
    ...(r.genre ? { genre: r.genre } : {}),
    ...(tags.length ? { tags } : {}),
    ...(r.mood ? { mood: r.mood } : {}),
    ...(r.label ? { label: r.label } : {}),
    type: r.type,
  };
}

const songName = (s: SongRef) => `${s.artist} — ${s.title}`;
const clipNote = (s: string | undefined) => (s ? cleanQuestText(s).slice(0, 100) : undefined);

/* ── listener taste ─────────────────────────────────────────────── */

/** Weights are 0..1; anything else is clamped, not refused. */
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

const WEIGHT_KEY_MAX = 40;
const NAME_TEXT_MAX = 120;

/**
 * A weight map: junk values (strings, objects) are refused, too many keys is
 * junk, and what survives keeps its heaviest entries.
 */
const weightsSchema = (keep: number, allowed?: readonly string[]) =>
  z
    .record(z.string().max(200), z.number({ error: "weights must be numbers" }))
    .refine((o) => Object.keys(o).length <= 64, "has too many entries")
    .transform((o) => {
      const rows = Object.entries(o)
        .map(([k, v]) => {
          const key = cleanQuestText(k).slice(0, WEIGHT_KEY_MAX);
          // Mood keys are an enum; "Melancholic" is still melancholic.
          return [allowed ? key.toLowerCase() : key, clamp01(v)] as const;
        })
        .filter(([k]) => k && (!allowed || allowed.includes(k)))
        .sort((a, b) => b[1] - a[1] || byCode(a[0], b[0]))
        .slice(0, keep);
      return Object.fromEntries(rows);
    });

const nameSchema = z.string().max(500).transform((s) => cleanQuestText(s).slice(0, NAME_TEXT_MAX));

const songRefSchema = z
  .object({ artist: nameSchema, title: nameSchema })
  .transform((s) => (s.artist && s.title ? s : null));

/** Up to `hardMax` entries is a request; more is junk. Keeps the first `keep`. */
const songList = (keep: number, hardMax: number) =>
  z
    .array(songRefSchema)
    .max(hardMax, `has more than ${hardMax} entries`)
    .transform((a) => a.filter((s): s is SongRef => s !== null).slice(0, keep));

const nameList = (keep: number, hardMax: number) =>
  z
    .array(nameSchema)
    .max(hardMax, `has more than ${hardMax} entries`)
    .transform((a) => a.filter(Boolean).slice(0, keep));

const optionalField = <T extends z.ZodType>(schema: T) => schema.nullish().transform((v) => v ?? undefined);

/**
 * The TasteSummary a client may send (lib/quests/types documents the sizes).
 * Wrong types are refused — the API answers 400 — while sizes within reason
 * are clamped: a client a release behind may send 12 top artists, and that
 * is not an attack. Every string is cleaned to plain single-line text.
 */
export const tasteSummarySchema: z.ZodType<TasteSummary> = z
  .object({
    genres: optionalField(weightsSchema(24)),
    moods: optionalField(weightsSchema(QUEST_MOODS.length, QUEST_MOODS)),
    topArtists: optionalField(nameList(10, 100)),
    recent: optionalField(songList(20, 200)),
    crated: optionalField(songList(30, 300)),
    avoidTitles: optionalField(nameList(10, 100)),
  })
  .transform((t) => {
    const out: TasteSummary = {};
    if (t.genres && Object.keys(t.genres).length) out.genres = t.genres;
    if (t.moods && Object.keys(t.moods).length) out.moods = t.moods;
    if (t.topArtists?.length) out.topArtists = t.topArtists;
    if (t.recent?.length) out.recent = t.recent;
    if (t.crated?.length) out.crated = t.crated;
    if (t.avoidTitles?.length) out.avoidTitles = t.avoidTitles;
    return out;
  });

/** The summary cleaned, or undefined when it is junk or says nothing. */
export function sanitiseTaste(taste: unknown): TasteSummary | undefined {
  if (taste === undefined || taste === null) return undefined;
  const r = tasteSummarySchema.safeParse(taste);
  if (!r.success || !Object.keys(r.data).length) return undefined;
  return r.data;
}

/**
 * The word a search or a quest filter digs a taste bucket with. A bucket is a
 * keyword list ("Soul / R&B" is soul, r&b, funk…) and a filter holds one
 * word, so "Soul / R&B" itself would match nothing. Mirrors LANE_GENRE in
 * ./templates; typed as a full Record so a new bucket fails to compile here.
 */
const BUCKET_WORD: Record<GenreBucket, string> = {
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

const isBucket = (k: string): k is GenreBucket => (GENRE_BUCKETS as readonly string[]).includes(k);
const searchWord = (k: string) => (isBucket(k) ? BUCKET_WORD[k] : k.toLowerCase());

export interface TasteHints {
  topGenres: { genre: string; weight: number; searchWith: string }[];
  topMoods: { mood: string; weight: number }[];
  /** Buckets the catalogue can support that the listener weights least. */
  leastExplored: { genre: string; weight: number; searchWith: string; catalogRecords: number }[];
}

/**
 * What a quest could build on, and where it could push. Exposed for the
 * agent's no-tools fallback, which gathers the same context itself.
 */
export function tasteHints(taste: TasteSummary | undefined, catalog: readonly Release[]): TasteHints {
  const genres = Object.entries(taste?.genres ?? {}).sort((a, b) => b[1] - a[1] || byCode(a[0], b[0]));
  const moods = Object.entries(taste?.moods ?? {}).sort((a, b) => b[1] - a[1] || byCode(a[0], b[0]));
  const { bucketCounts } = indexCatalog(catalog);
  const weight = (b: GenreBucket) => clamp01(taste?.genres?.[b] ?? 0);
  const leastExplored = GENRE_BUCKETS.filter((b) => (bucketCounts.get(b) ?? 0) >= 3)
    .map((b) => ({ genre: b, weight: weight(b), searchWith: BUCKET_WORD[b], catalogRecords: bucketCounts.get(b) ?? 0 }))
    .sort((a, b) => a.weight - b.weight || b.catalogRecords - a.catalogRecords || byCode(a.genre, b.genre))
    .slice(0, 3);
  return {
    topGenres: genres
      .filter(([, w]) => w > 0)
      .slice(0, 3)
      .map(([genre, w]) => ({ genre, weight: w, searchWith: searchWord(genre) })),
    topMoods: moods
      .filter(([, w]) => w > 0)
      .slice(0, 3)
      .map(([mood, w]) => ({ mood, weight: w })),
    leastExplored,
  };
}

/* ── the tools ──────────────────────────────────────────────────── */

const searchArgs = z
  .object({
    query: optionalText(120),
    genre: optionalText(FILTER_TEXT_MAX),
    mood: moodArg,
    decade: decadeArg,
    artist: optionalText(FILTER_TEXT_MAX),
    label: optionalText(FILTER_TEXT_MAX),
    limit: clampedInt(1, LIST_CAP),
    offset: clampedInt(0, 1000),
  })
  .refine(
    (a) => a.query || a.genre || a.mood || a.decade !== undefined || a.artist || a.label,
    "give at least one of query, genre, mood, decade, artist, label"
  );

const songArgs = z.object({
  artist: requiredText(NAME_TEXT_MAX * 2, "artist"),
  title: requiredText(NAME_TEXT_MAX * 2, "title"),
});

const traceArgs = songArgs.extend({ depth: clampedInt(1, 4) });

/* Parsers built here rather than inline in each tool: called inside tool()'s
   argument, TypeScript infers their schema from the contextual type instead
   of the schema passed, and every run's argument types collapse to unknown. */
const parseSearch = parser("search_catalog", searchArgs);
const parseTrace = parser("trace_sample_chain", traceArgs);
const parseMostSampled = parser("most_sampled", z.object({ limit: clampedInt(1, 10) }));
const parseArtist = parser("artist_connections", z.object({ artist: requiredText(NAME_TEXT_MAX, "artist") }));
const parseRelated = parser("related_songs", songArgs);
const parseFind = parser(
  "find_records",
  z
    .object({
      records: z.preprocess(
        blank,
        z.array(z.object({ artist: requiredText(NAME_TEXT_MAX, "artist"), title: requiredText(NAME_TEXT_MAX, "title") })).max(4, "at most 4 records at a time").optional()
      ),
      search: optionalText(80),
    })
    .refine((a) => a.records?.length || a.search, "give records, a search, or both")
);
const parseTaste = parser("listener_taste", z.looseObject({}));
const parseSubmit = parser(
  "submit_quest",
  z.record(z.string(), z.unknown(), { error: "send the quest as one JSON object with title, blurb, badge and steps" })
);

/**
 * The quest master's tools, bound to one run's evidence. Build a fresh set
 * (and a fresh Evidence) per run: the evidence is what makes a submitted
 * quest checkable, and one run must never vouch for another's records.
 */
export function makeQuestTools(input: QuestToolsInput): QuestTool[] {
  const { evidence, catalog } = input;
  const index = indexCatalog(catalog);
  const taste = sanitiseTaste(input.taste);

  /**
   * Record a sample-graph song, and the catalogue record of the same name
   * when Pulsar has one — which is what lets a chain song become a listen or
   * crate step. Returns the marker the model sees.
   */
  const noteSong = (s: SongRef) => {
    evidence.addSong({ artist: s.artist, title: s.title });
    const r = catalogRecordFor(index, s);
    if (!r) return {};
    evidence.addRelease(r);
    const year = yearOf(r);
    return { catalogRecord: { artist: r.artist, title: r.title, ...(year !== null ? { year } : {}) } };
  };

  const search_catalog = tool({
    name: "search_catalog",
    description:
      "Search Pulsar's record catalogue — the only records a quest can ask someone to play, crate or favorite. Combine criteria; a record must match all of them. Returns up to 12 records (artist, title, year, genre, tags, mood, label, type) in a fixed order, and `total`. When you search by filter fields only (no query), `filterCount` is how many different records a listen_matching or crate_matching step with exactly that filter can count.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: 'Free text: every word must appear in the artist, title, genre, tags or label. E.g. "burial", "bristol", "blue note".',
        },
        genre: {
          type: "string",
          description: 'One genre word, matched against each record\'s genre and tags ignoring case and punctuation, e.g. "trip-hop", "jazz", "house", "soul". Quest filters match genre the same way.',
        },
        mood: { type: "string", enum: [...QUEST_MOODS], description: `One of ${QUEST_MOODS.join(", ")}.` },
        decade: { type: "integer", description: "First year of a decade, e.g. 1990 for 1990–1999." },
        artist: { type: "string", description: "An artist: their own records, alone or billed with others." },
        label: { type: "string", description: 'A record label exactly as the catalogue spells it, e.g. "Warp", "Blue Note", "Def Jam".' },
        limit: { type: "integer", minimum: 1, maximum: LIST_CAP, description: `How many records to return, 1 to ${LIST_CAP}. Default 8.` },
        offset: { type: "integer", minimum: 0, description: "Skip this many results, to page through a long list. Default 0." },
      },
    },
    parse: parseSearch,
    run: (a) => {
      const filter: QuestFilter = {
        ...(a.genre ? { genre: a.genre } : {}),
        ...(a.mood ? { mood: a.mood } : {}),
        ...(a.decade !== undefined ? { decade: a.decade } : {}),
        ...(a.artist ? { artist: a.artist } : {}),
        ...(a.label ? { label: a.label } : {}),
      };
      const hasFilter = Object.keys(filter).length > 0;
      const tokens = a.query ? fold(a.query).split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 8) : [];
      const wantArtist = a.query ? normaliseArtist(a.query) : "";
      // A query of punctuation alone has nothing to search for, and with no
      // filter beside it would otherwise list the whole catalogue.
      if (!hasFilter && !tokens.length) {
        return { total: 0, releases: [], note: "The query has no letters or digits to search for." };
      }

      // countMatching over one record is exactly the validator's test for a
      // counted step (artist by billing, not containment), so a record
      // listed here is always one a step with this filter will accept.
      const seen = new Set<string>();
      const hits: Indexed[] = [];
      for (const e of index.entries) {
        if (seen.has(e.key)) continue;
        if (hasFilter && countMatching([e.release], filter) !== 1) continue;
        if (tokens.length && !tokens.every((t) => e.haystack.includes(t))) continue;
        seen.add(e.key);
        hits.push(e);
      }
      // Best name match first, then oldest first: a fixed order, so the same
      // search always shows the same records and paging is stable.
      const rank = (e: Indexed) => {
        if (!tokens.length) return 0;
        if (wantArtist && e.artist === wantArtist) return 0;
        if (tokens.every((t) => e.foldedArtist.includes(t))) return 1;
        if (tokens.every((t) => e.foldedTitle.includes(t))) return 2;
        return 3;
      };
      hits.sort((x, y) => rank(x) - rank(y) || (x.year ?? 9999) - (y.year ?? 9999) || byCode(x.key, y.key));

      const offset = a.offset ?? 0;
      const page = hits.slice(offset, offset + (a.limit ?? 8));
      for (const e of page) evidence.addRelease(e.release);
      const after = hits.length - offset - page.length;
      return {
        criteria: { ...(a.query ? { query: a.query } : {}), ...filter },
        total: hits.length,
        // With no query, the hits are exactly what countMatching counts for
        // this filter: the most a counted step with it can ask for.
        ...(hasFilter && !tokens.length ? { filterCount: hits.length } : {}),
        ...(offset ? { offset } : {}),
        releases: page.map((e) => compact(e.release)),
        ...(after > 0 ? { more: `${after} more; pass offset ${offset + page.length} for the next page.` } : {}),
        ...(hits.length === 0
          ? { note: "Nothing matched. Drop a criterion, or try a broader genre word (\"electronic\" rather than \"idm\")." }
          : {}),
      };
    },
  });

  const trace_sample_chain = tool({
    name: "trace_sample_chain",
    description:
      "Trace what a song samples, and what those records sample in turn, through Pulsar's curated sample graph. Returns the songs on the chain (depth 0 is the song you asked about) and who samples whom. Songs here can be open_samples steps; a song marked catalogRecord can also be a listen, crate or favorite step under that record's artist and title.",
    parameters: {
      type: "object",
      required: ["artist", "title"],
      properties: {
        artist: { type: "string", description: "The song's artist, e.g. \"Kanye West\"." },
        title: { type: "string", description: "The song title, e.g. \"Stronger\"." },
        depth: { type: "integer", minimum: 1, maximum: 4, description: "How many sample hops back to follow, 1 to 4. Default 3." },
      },
    },
    parse: parseTrace,
    run: ({ artist, title, depth }) => {
      const traced = traceChains(artist, title, depth ?? 3);
      if (!traced.nodes.length) {
        return {
          found: false,
          note: "That song isn't in the sample graph. most_sampled and artist_connections list songs it holds.",
        };
      }
      const nodes = traced.nodes.slice(0, LIST_CAP);
      const kept = new Map(nodes.map((n) => [n.id, n]));
      const songs = nodes.map((n) => ({
        artist: n.artist,
        title: n.title,
        ...(n.year ? { year: n.year } : {}),
        depth: n.level,
        ...noteSong(n),
      }));
      const links = traced.edges
        .filter((e) => kept.has(e.from) && kept.has(e.to))
        .map((e) => {
          const to = kept.get(e.to)!;
          const note = to.parentId === e.from ? clipNote(to.note) : undefined;
          return {
            song: songName(kept.get(e.from)!),
            samples: songName(to),
            ...(e.partial ? { interpolated: true } : {}),
            ...(note ? { note } : {}),
          };
        });
      return {
        found: true,
        songs,
        links,
        ...(traced.nodes.length > nodes.length ? { more: `${traced.nodes.length - nodes.length} more songs further back.` } : {}),
      };
    },
  });

  const most_sampled = tool({
    name: "most_sampled",
    description:
      "The records Pulsar's sample graph shows being lifted from most, with the songs that took from each. A good way into a sample-chain quest.",
    parameters: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 10, description: "How many source records, 1 to 10. Default 6." },
      },
    },
    parse: parseMostSampled,
    run: ({ limit }) => ({
      sources: mostSampledSources(limit ?? 6).map((row) => ({
        artist: row.artist,
        title: row.title,
        ...(row.year ? { year: row.year } : {}),
        timesSampled: row.count,
        ...noteSong(row),
        sampledBy: row.takers.slice(0, 4).map((t) => ({ artist: t.artist, title: t.title, ...noteSong(t) })),
      })),
    }),
  });

  const artist_connections = tool({
    name: "artist_connections",
    description:
      "Everything the sample graph knows about one artist: their songs in it, what those songs lift from, who lifted from them, and the artist's records in Pulsar's catalogue.",
    parameters: {
      type: "object",
      required: ["artist"],
      properties: { artist: { type: "string", description: 'The artist, e.g. "James Brown".' } },
    },
    parse: parseArtist,
    run: ({ artist }) => {
      const p = artistProfile(artist);
      const distinct = <T extends SongRef>(rows: T[]) => {
        const keys = new Set<string>();
        return rows.filter((r) => {
          const k = songKey(r.artist, r.title);
          if (keys.has(k)) return false;
          keys.add(k);
          return true;
        });
      };
      // Their own records only — billed alone or with others — the same
      // reading the validator gives an artist filter.
      const records = distinct(index.entries.filter((e) => countMatching([e.release], { artist }) === 1).map((e) => e.release))
        .sort((x, y) => (yearOf(x) ?? 9999) - (yearOf(y) ?? 9999) || byCode(songKey(x.artist, x.title), songKey(y.artist, y.title)))
        .slice(0, 6);
      for (const r of records) evidence.addRelease(r);
      if (!p.songs.length && !records.length) {
        return { found: false, note: "Neither the sample graph nor the catalogue has that artist. Check the spelling with search_catalog." };
      }
      const edge = (e: (typeof p.samples)[number]) => ({
        artist: e.artist,
        title: e.title,
        ...(e.year ? { year: e.year } : {}),
        ...(e.partial ? { interpolated: true } : {}),
        ...noteSong(e),
      });
      return {
        found: true,
        artist,
        timesSampled: p.sampledCount,
        timesSampling: p.samplingCount,
        songs: distinct(p.songs).slice(0, 8).map((s) => ({ artist: s.artist, title: s.title, ...noteSong(s) })),
        liftsFrom: distinct(p.samples).slice(0, 8).map(edge),
        sampledBy: distinct(p.sampledBy).slice(0, 8).map(edge),
        catalogRecords: records.map(compact),
      };
    },
  });

  const related_songs = tool({
    name: "related_songs",
    description:
      "Songs that share sample DNA with one song: they lift from the same records, or sit one sample hop away. `shares` names the records they have in common.",
    parameters: {
      type: "object",
      required: ["artist", "title"],
      properties: {
        artist: { type: "string", description: "The song's artist." },
        title: { type: "string", description: "The song title." },
      },
    },
    parse: parseRelated,
    run: ({ artist, title }) => {
      const related = relatedSongs(artist, title, 8);
      if (!related.length) {
        return { found: false, note: "No related songs: it isn't in the sample graph, or shares no samples with anything there." };
      }
      return {
        found: true,
        related: related.map((r) => {
          for (const s of r.sharedSources) evidence.addSong(s);
          return {
            artist: r.artist,
            title: r.title,
            direct: r.direct,
            ...(r.sharedSources.length ? { shares: r.sharedSources.slice(0, 3).map(songName) } : {}),
            ...noteSong(r),
          };
        }),
      };
    },
  });

  const find_records = tool({
    name: "find_records",
    description: `Real records Pulsar doesn't stock, looked up outside by name or by a few words. What it returns can be a listen, crate or favorite step like any other record, at most ${MAX_OUTSIDE_STEPS} in a quest. Use it when the perfect next record isn't in the catalogue. It is slower than the others: ask for everything you want in one call.`,
    parameters: {
      type: "object",
      properties: {
        records: {
          type: "array",
          maxItems: 4,
          description: "Records you know by name, up to 4.",
          items: { type: "object", required: ["artist", "title"], properties: { artist: { type: "string" }, title: { type: "string" } } },
        },
        search: { type: "string", description: 'Or a few words to search with, e.g. "japanese ambient 1980s".' },
      },
    },
    parse: parseFind,
    run: async ({ records, search }) => {
      const [byName, byWords] = await Promise.all([
        Promise.all((records ?? []).map((r) => namedOutside(r.artist, r.title, true).catch(() => undefined))),
        search ? wordsOutside(search, 8).catch(() => null) : [],
      ]);
      const found = [...byName, ...(byWords ?? [])].filter((r): r is Release => Boolean(r?.artwork_url));
      const named = (which: null | undefined) => (records ?? []).filter((_, i) => byName[i] === which).map((r) => `${r.artist} — ${r.title}`);
      const missing = named(null);
      const unasked = named(undefined);
      return {
        records: found.slice(0, LIST_CAP).map((r) => {
          evidence.addOutside(r);
          return compact(r);
        }),
        ...(missing.length ? { notFound: missing } : {}),
        ...(unasked.length ? { couldNotLookUp: unasked } : {}),
        ...(byWords === null ? { note: "The search didn't answer; use records from the catalogue." } : {}),
      };
    },
  });

  const listener_taste = tool({
    name: "listener_taste",
    description:
      "What this listener plays and crates: genre and mood weights (0 to 1), top artists, recent listens, crated records, recent quest titles to avoid, plus hints — their strongest genres and moods, and the genres they explore least. For personal quests.",
    parameters: { type: "object", properties: {} },
    parse: parseTaste,
    run: () => {
      if (!taste) return { available: false, note: "No listener data: write a quest anyone could enjoy." };
      // Deliberately not evidence: the client wrote this, and a record named
      // here says nothing about what the catalogue holds.
      // The long lists go last: a result over the loop's size cap is cut at
      // the end, and the hints are what the model most needs to see.
      const { recent, crated, ...rest } = taste;
      return {
        available: true,
        hints: tasteHints(taste, catalog),
        note: "Build from this, but send them somewhere new: no step on a record they already played or crated, and no title from avoidTitles. Look records up before using them.",
        ...rest,
        ...(recent ? { recent } : {}),
        ...(crated ? { crated } : {}),
      };
    },
  });

  const submit_quest = tool({
    name: "submit_quest",
    description:
      "Hand in the finished quest. The server checks every step against what your lookups returned and against the catalogue. If it answers accepted:false, fix exactly the listed errors and submit again. One submission per turn.",
    parameters: QUEST_DRAFT_JSON_SCHEMA as unknown as JSONSchema,
    terminal: true,
    parse: parseSubmit,
    run: (draft) => {
      const result = validateQuestDraft(draft, { ...input.validateCtx, evidence });
      return result.ok ? { accepted: true, result: result.quest } : { accepted: false, errors: result.errors };
    },
  });

  return [search_catalog, trace_sample_chain, most_sampled, artist_connections, related_songs, find_records, listener_taste, submit_quest];
}
