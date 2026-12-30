/**
 * Pulsar — quests: checking a draft before anyone sees it.
 *
 * The quest master submits a QuestDraft through its `submit_quest` tool. A
 * draft is model output, so nothing in it is trusted: every record it names
 * must be one a tool returned in this run (the Evidence), every counted step
 * must be finishable from Pulsar's own catalogue, and every line of text is
 * cleaned and length-checked. What comes out is a complete Quest, with the
 * release snapshots taken from the evidence rather than from whatever the
 * model typed.
 *
 * The errors go back to the model for one more try, so each one says which
 * step, what is wrong and what would fix it. Lengths are refused rather than
 * cut — a title chopped mid-word reads worse than a second attempt — except
 * the optional hint, which may be trimmed.
 *
 * Template quests run through here too (lib/quests/templates.ts), so the
 * fallback and the agent can never disagree about what a valid quest is.
 *
 * Server-only.
 */

import { z } from "zod";
import { holds } from "../identity";
import { sendBack, unprintable } from "../ai/printable";
import { fold, normaliseArtist, normaliseTitle } from "../match";
import type { MoodTag, Release } from "../types";
import { NAME_MAX, type Evidence } from "./evidence";
import { matchable, releaseMatchesFilter, songKey } from "./match";
import {
  MAX_STEP_COUNT,
  MAX_STEPS,
  MIN_STEPS,
  QUEST_ACCENTS,
  QUEST_SCHEMA_VERSION,
  TEXT_LIMITS,
  type Quest,
  type QuestAccent,
  type QuestFilter,
  type QuestStep,
  type QuestStepKind,
  type SongRef,
} from "./types";

/* ── the draft: exactly what submit_quest takes ─────────────────── */

export interface DraftStep {
  kind: QuestStepKind;
  label: string;
  hint?: string;
  /** listen / crate / favorite / open_samples: the record or song. */
  artist?: string;
  title?: string;
  /** listen_matching / crate_matching. */
  filter?: QuestFilter;
  count?: number;
}

export interface QuestDraft {
  title: string;
  blurb: string;
  badge: { name: string; accent: string };
  steps: DraftStep[];
}

/* Records<K, true> rather than arrays so adding a kind or a mood to the
   contract fails to compile here until the validator knows about it. */
const KINDS: Record<QuestStepKind, true> = {
  listen: true,
  listen_matching: true,
  crate: true,
  crate_matching: true,
  favorite: true,
  open_samples: true,
  export: true,
};
const MOODS: Record<MoodTag, true> = {
  euphoric: true,
  melancholic: true,
  energetic: true,
  ambient: true,
  raw: true,
  cinematic: true,
  hypnotic: true,
  tender: true,
};
export const QUEST_STEP_KINDS = Object.keys(KINDS) as QuestStepKind[];
export const QUEST_MOODS = Object.keys(MOODS) as MoodTag[];

/** Longest genre / artist / label a filter may name. */
export const FILTER_TEXT_MAX = 60;
const EARLIEST_DECADE = 1900;

/** Steps that name one record and carry its snapshot. */
const RECORD_KINDS = new Set<QuestStepKind>(["listen", "crate", "favorite"]);
/** Steps that take an artist + title: one record, or one song. */
const NAMED_KINDS = new Set<QuestStepKind>([...RECORD_KINDS, "open_samples"]);
const MATCHING_KINDS = new Set<QuestStepKind>(["listen_matching", "crate_matching"]);
/** Steps that make a quest about listening; favourite/export alone don't. */
const DIGGING_KINDS = new Set<QuestStepKind>(["listen", "listen_matching", "crate", "crate_matching", "open_samples"]);

/**
 * JSON Schema for submit_quest's parameters. The descriptions are the
 * model's documentation for each field, so they say what a good value looks
 * like as well as what a legal one is.
 */
export const QUEST_DRAFT_JSON_SCHEMA = {
  type: "object",
  required: ["title", "blurb", "badge", "steps"],
  properties: {
    title: {
      type: "string",
      maxLength: TEXT_LIMITS.title,
      description: `Short, concrete quest title in a record-digger's voice, e.g. "Bristol, 1994" or "Under the Funky Drummer". No hype words. At most ${TEXT_LIMITS.title} characters.`,
    },
    blurb: {
      type: "string",
      maxLength: TEXT_LIMITS.blurb,
      description: `One or two plain sentences on what ties these records together. At most ${TEXT_LIMITS.blurb} characters.`,
    },
    badge: {
      type: "object",
      // Said again up here because Ollama's tool struct keeps only type,
      // description, enum and items for a top-level property: the nested
      // `properties` below may never reach the model.
      description: `The badge earned on completion: {"name": up to ${TEXT_LIMITS.badgeName} characters, e.g. "Trip-Hop Cartographer", "accent": one of ${QUEST_ACCENTS.join(", ")}}.`,
      required: ["name", "accent"],
      properties: {
        name: {
          type: "string",
          maxLength: TEXT_LIMITS.badgeName,
          description: `The badge earned on completion, e.g. "Trip-Hop Cartographer". At most ${TEXT_LIMITS.badgeName} characters.`,
        },
        accent: {
          type: "string",
          enum: [...QUEST_ACCENTS],
          description: "Badge colour: sony (orange), tps (blue), sport (yellow), lcd (green), vu (red).",
        },
      },
    },
    steps: {
      type: "array",
      minItems: MIN_STEPS,
      maxItems: MAX_STEPS,
      description: `${MIN_STEPS} to ${MAX_STEPS} steps, done in any order. At least one must be listen, listen_matching, crate, crate_matching or open_samples. Every record or song named must have come back from a tool in this conversation.`,
      items: {
        type: "object",
        required: ["kind", "label"],
        properties: {
          kind: {
            type: "string",
            enum: [...QUEST_STEP_KINDS],
            description:
              "listen: play one record (artist + title). listen_matching: play `count` different records matching `filter`. crate: add one record to a crate (artist + title). crate_matching: crate `count` different records matching `filter`. favorite: favorite one record (artist + title). open_samples: open one song's sample breakdown (artist + title of a song from the sample graph). export: export any crate; at most one per quest.",
          },
          label: {
            type: "string",
            maxLength: TEXT_LIMITS.stepLabel,
            description: `What the listener sees, e.g. "Play Untrue by Burial". At most ${TEXT_LIMITS.stepLabel} characters.`,
          },
          hint: {
            type: "string",
            maxLength: TEXT_LIMITS.stepHint,
            description: `Optional nudge shown on request: where to look or what to listen for. At most ${TEXT_LIMITS.stepHint} characters.`,
          },
          artist: {
            type: "string",
            maxLength: NAME_MAX,
            description: "listen, crate, favorite, open_samples: the artist exactly as a tool returned it.",
          },
          title: {
            type: "string",
            maxLength: NAME_MAX,
            description: "listen, crate, favorite: the record title exactly as a tool returned it. open_samples: the song title.",
          },
          filter: {
            type: "object",
            additionalProperties: false,
            description:
              "listen_matching and crate_matching only. Set at least one field; a record counts when every field set matches.",
            properties: {
              genre: {
                type: "string",
                maxLength: FILTER_TEXT_MAX,
                description: 'Matches the record\'s genre or any tag, ignoring case and punctuation, e.g. "trip-hop" or "jazz".',
              },
              mood: { type: "string", enum: [...QUEST_MOODS] },
              decade: {
                type: "integer",
                minimum: EARLIEST_DECADE,
                multipleOf: 10,
                description: `First year of the decade, e.g. 1990 for 1990–1999. From ${EARLIEST_DECADE} to the current decade.`,
              },
              artist: {
                type: "string",
                maxLength: FILTER_TEXT_MAX,
                description: "The artist exactly as a tool returned it. Their own records count, alone or billed with others.",
              },
              label: { type: "string", maxLength: FILTER_TEXT_MAX, description: 'Record label, e.g. "Warp".' },
            },
          },
          count: {
            type: "integer",
            minimum: 1,
            maximum: MAX_STEP_COUNT,
            description: `listen_matching and crate_matching only: how many different matching records, 1 to ${MAX_STEP_COUNT}, and no more than the catalogue holds.`,
          },
        },
      },
    },
  },
} as const;

/* ── zod: the shape ─────────────────────────────────────────────── */

/**
 * Generous outer cap on text that is checked again after cleaning. Refusing
 * here, before the cleaner runs, keeps a runaway string cheap; the message
 * still names the real limit, or the model has nothing to aim for.
 */
const RAW_MAX = 1000;

/**
 * Unset, however the model wrote it. Models that fill in every property of
 * a schema send "" (or null) for the fields a step doesn't use; refusing
 * those spends the one retry on errors about fields that never mattered.
 */
const blank = (v: unknown) => (v === null || (typeof v === "string" && !v.trim()) ? undefined : v);

/** Models send numbers as strings often enough ("3", "1990s") that refusing them wastes a retry. */
const numberish = (v: unknown) => {
  const b = blank(v);
  if (typeof b === "string") {
    const m = /^\s*(-?\d+(?:\.\d+)?)s?\s*$/i.exec(b);
    if (m) return Number(m[1]);
  }
  return b;
};
/** Enum values arrive as "Listen" or " vu " too. */
const lower = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : v);

/** Text whose real limit is checked after cleaning. */
const textOf = (limit: number) => z.string().max(RAW_MAX, `is far too long; the limit is ${limit} characters`);
const optional = <T extends z.ZodType>(schema: T) => schema.nullish().transform((v) => v ?? undefined);

const filterSchema = z.strictObject({
  genre: optional(textOf(FILTER_TEXT_MAX)),
  mood: z.preprocess((v) => blank(lower(v)), z.enum(QUEST_MOODS as [MoodTag, ...MoodTag[]]).optional()),
  // 0 is how a model that fills every field writes "no decade".
  decade: z.preprocess(
    (v) => {
      const n = numberish(v);
      return n === 0 ? undefined : n;
    },
    z.number({ error: "must be the first year of a decade, e.g. 1990" }).optional()
  ),
  artist: optional(textOf(FILTER_TEXT_MAX)),
  label: optional(textOf(FILTER_TEXT_MAX)),
});

/**
 * A step with only the fields its kind takes. A listen step's filter or an
 * export step's artist is never used, so whatever the model put there must
 * not fail the draft — least of all with an error about a field the step
 * doesn't have.
 */
function ownFields(v: unknown): unknown {
  if (!v || typeof v !== "object" || Array.isArray(v)) return v;
  const step: Record<string, unknown> = { ...(v as Record<string, unknown>) };
  const kind = lower(step.kind);
  if (typeof kind !== "string" || !QUEST_STEP_KINDS.includes(kind as QuestStepKind)) return v;
  if (!MATCHING_KINDS.has(kind as QuestStepKind)) {
    delete step.filter;
    delete step.count;
  }
  if (!NAMED_KINDS.has(kind as QuestStepKind)) {
    delete step.artist;
    delete step.title;
  }
  return step;
}

const nameText = z.string().max(NAME_MAX, "is far too long for a record or song name; give it exactly as a tool returned it");

const stepSchema = z.preprocess(
  ownFields,
  z.object({
    kind: z.preprocess(lower, z.enum(QUEST_STEP_KINDS as [QuestStepKind, ...QuestStepKind[]])),
    label: textOf(TEXT_LIMITS.stepLabel),
    // Uncapped: a hint is trimmed to fit, never refused (see the header).
    hint: optional(z.string()),
    artist: optional(nameText),
    title: optional(nameText),
    filter: z.preprocess(blank, filterSchema.optional()),
    count: z.preprocess(numberish, z.number({ error: "must be a whole number" }).optional()),
  })
);

/** The submit_quest arguments, shape only. validateQuestDraft does the rest. */
export const questDraftSchema: z.ZodType<QuestDraft> = z.object({
  title: textOf(TEXT_LIMITS.title),
  blurb: textOf(TEXT_LIMITS.blurb),
  badge: z.object({
    name: textOf(TEXT_LIMITS.badgeName),
    accent: z.string().max(RAW_MAX, `must be one of ${QUEST_ACCENTS.join(", ")}`),
  }),
  steps: z.array(stepSchema).max(24, "has far too many steps"),
});

/* ── text ───────────────────────────────────────────────────────── */

/* C0/C1 controls become spaces (a newline in a label is a line break the UI
   never asked for). Bidi marks, embeddings, overrides and isolates, the
   zero-width space and the BOM are removed outright: they are invisible, and
   an override would reorder the rest of the line wherever the quest is
   shown — a step could read as a different record than the one it checks. */
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;
const INVISIBLE = /[\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** Plain, single-line, trimmed text. */
export function cleanQuestText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(INVISIBLE, "").replace(CONTROLS, " ").replace(/\s+/g, " ").trim();
}

/**
 * Cut to `max` UTF-16 units on an ellipsis, never splitting a surrogate pair.
 * UTF-16 units because that is what every length limit here counts.
 */
export function clipQuestText(s: string, max: number): string {
  if (s.length <= max) return s;
  let end = Math.max(0, max - 1);
  const code = s.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return `${s.slice(0, end).trimEnd()}…`;
}

/** As many whole sentences as fit, or null when that leaves too little to stand by itself. */
function wholeSentences(s: string, max: number): string | null {
  const end = [...s.slice(0, max).matchAll(/[.!?][”’"']?(?=\s)/g)].at(-1);
  const kept = end ? s.slice(0, end.index + end[0].length) : "";
  return kept.length >= max / 3 ? kept : null;
}

/** Model text quoted back in an error, kept short so one error can't flood the retry. */
const quote = (s: string) => JSON.stringify(clipQuestText(cleanQuestText(s), 80));

/* ── validation ─────────────────────────────────────────────────── */

export interface ValidateContext {
  /** What the tools returned in this run. */
  evidence: Evidence;
  /** The whole catalogue, to check counted steps can be finished. */
  catalog: readonly Release[];
  kind: "daily" | "personal";
  id: string;
  createdAt: string;
  day?: string;
  expiresAt?: string;
  source: "ai" | "template";
  model?: string;
}

export type ValidateResult = { ok: true; quest: Quest } | { ok: false; errors: string[] };

/** Steps on records Pulsar doesn't stock: a way out of the shop, not a different shop. */
export const MAX_OUTSIDE_STEPS = 2;

/** More than this and the retry prompt is mostly errors; the first ones are enough to act on. */
const MAX_ERRORS = 20;

/* The reducer matches plays by lib/match, which never matches a name that
   normalises to nothing — so such a step could never be ticked. */
const UNMATCHABLE = "can't be recognised when it's played: its name has no letters or digits to match on;";

/** "step 3 filter.decade: …" — steps numbered from 1, the way the model counts them. */
function issueText(issue: z.core.$ZodIssue): string {
  const path = issue.path;
  let where = path.length ? path.join(".") : "quest";
  if (path[0] === "steps" && typeof path[1] === "number") {
    const rest = path.slice(2).join(".");
    where = `step ${path[1] + 1}${rest ? ` ${rest}` : ""}`;
  }
  if (issue.code === "invalid_type" && "input" in issue && issue.input === undefined) return `${where}: required`;
  if (issue.code === "unrecognized_keys" && path[path.length - 1] === "filter") {
    return `${where}: ${issue.message}. A filter takes only genre, mood, decade, artist and label.`;
  }
  return `${where}: ${issue.message}`;
}

function describeFilter(f: QuestFilter): string {
  const parts: string[] = [];
  if (f.genre) parts.push(`genre ${JSON.stringify(f.genre)}`);
  if (f.mood) parts.push(`mood ${JSON.stringify(f.mood)}`);
  if (f.decade !== undefined) parts.push(`decade ${f.decade}`);
  if (f.artist) parts.push(`artist ${JSON.stringify(f.artist)}`);
  if (f.label) parts.push(`label ${JSON.stringify(f.label)}`);
  return parts.join(" + ");
}

/**
 * Identity of a filter for duplicate detection: same meaning, same key. Each
 * field is normalised exactly as lib/quests/match compares it, so "Trip Hop"
 * and "trip-hop" are one filter but "Sub Pop" and "SubPop" (a label must be
 * equal, not merely alike) are not.
 */
function filterKey(f: QuestFilter): string {
  const genre = f.genre ? fold(f.genre).replace(/&/g, "and").replace(/[^\p{L}\p{N}]+/gu, "") : "";
  const label = f.label ? fold(f.label).replace(/\s+/g, " ").trim() : "";
  return [genre, f.mood ?? "", f.decade ?? "", f.artist ? normaliseArtist(f.artist) : "", label].join("|");
}

/** "Celia Cruz & Johnny Pacheco", "A feat. B", "Tyler, The Creator": where one billed name ends. */
const BILLING = /\s*[,&+/]\s*|\s+(?:and|with|x|vs\.?|feat\.?|ft\.?|featuring)\s+/i;
/** A name as billed, without a leading "The": "The Notorious B.I.G." is "Notorious B.I.G.". */
const billedName = (s: string) => normaliseArtist(s.replace(/^\s*the\s+/i, ""));

/** Is `want` this credit, or one of the names billed on it? Equality, never containment. */
function billedAs(credit: string, want: string): boolean {
  const w = billedName(want);
  if (!w) return false;
  return billedName(credit) === w || credit.split(BILLING).some((part) => billedName(part) === w);
}

/**
 * Distinct catalogue records a filter accepts — the most a counted step may
 * ask for.
 *
 * An artist is counted by name, not by lib/match's containment: that rule
 * reads "Can" into Boards of Canada and "Nas" into Donna Summer, which is
 * generous when a play is checked but would let "Play 3 Can records" through
 * a catalogue that holds one. Only the artist's own records — alone or billed
 * with others — count here. Each of them still has to pass
 * releaseMatchesFilter, so what this counts the reducer always accepts.
 */
export function countMatching(catalog: readonly Release[], filter: QuestFilter): number {
  const keys = new Set<string>();
  for (const r of catalog) {
    if (!releaseMatchesFilter(r, filter)) continue;
    if (filter.artist != null && !billedAs(r.artist, filter.artist)) continue;
    keys.add(songKey(r.artist, r.title));
  }
  return keys.size;
}

const COUNTED = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** Does the label give a number, and not the step's own? "Play 5 jazz records" on a step that wants three. */
export function miscounts(label: string, count: number): boolean {
  const said = fold(label)
    .split(/\s+/)
    .map((w) => w.replace(/^[("'“‘]+|[)"'”’.,:;!?]+$/g, ""))
    // "The one you'd keep" isn't a count; "Play one" is.
    .flatMap((w, i) => (/^\d{1,2}$/.test(w) ? [Number(w)] : w === "one" && i !== 1 ? [] : COUNTED.indexOf(w) > 0 ? [COUNTED.indexOf(w)] : []));
  return said.length > 0 && !said.includes(count);
}

/** Does the label say which record it means: its title, or somebody billed on it? */
export function namesIt(label: string, song: { artist: string; title: string }): boolean {
  return [normaliseTitle(song.title), song.title, song.artist, ...song.artist.split(BILLING)].some((name) => holds(label, name));
}

const DOING: Partial<Record<QuestStepKind, string>> = { listen: "Play", crate: "Crate", favorite: "Favorite", open_samples: "Open the samples on" };

/** The label as written, or a plain one when it doesn't name the record the step is for: "Go back one", or another record altogether. */
function said(kind: QuestStepKind, label: string, song: { artist: string; title: string }): string {
  if (!label || namesIt(label, song)) return label;
  const whole = `${DOING[kind]} ${song.title} by ${song.artist}`;
  return whole.length <= TEXT_LIMITS.stepLabel ? whole : clipQuestText(`${DOING[kind]} ${song.title}`, TEXT_LIMITS.stepLabel);
}

function currentDecade(createdAt: string): number {
  const t = Date.parse(createdAt);
  const year = Number.isFinite(t) ? new Date(t).getUTCFullYear() : new Date().getUTCFullYear();
  return Math.floor(year / 10) * 10;
}

/**
 * Check a submitted draft against the evidence and the catalogue. Returns a
 * complete Quest, or every problem found (capped) in words the model can act
 * on.
 */
export function validateQuestDraft(draft: unknown, ctx: ValidateContext): ValidateResult {
  // Tool arguments usually arrive as an object, sometimes as a JSON string.
  let input = draft;
  if (typeof input === "string") {
    try {
      input = JSON.parse(input);
    } catch {
      return { ok: false, errors: ["quest: the submit_quest arguments are not valid JSON; send a JSON object."] };
    }
  }

  const parsed = questDraftSchema.safeParse(input, { reportInput: true });
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.slice(0, MAX_ERRORS).map(issueText) };
  }
  const d = parsed.data;
  const errors: string[] = [];

  const text = (where: string, value: string, max: number): string => {
    const clean = cleanQuestText(value);
    if (!clean) errors.push(`${where}: empty; write one.`);
    else if (clean.length > max) {
      errors.push(`${where}: ${clean.length} characters, the limit is ${max}. Shorten it.`);
    }
    const selling = unprintable(clean);
    if (selling) errors.push(`${where}: ${sendBack(selling)}`);
    return clean;
  };

  const title = text("title", d.title, TEXT_LIMITS.title);
  // A sentence too many isn't worth a turn, or a quest: it goes without.
  const wrote = cleanQuestText(d.blurb);
  const blurb = text("blurb", (wrote.length > TEXT_LIMITS.blurb && wholeSentences(wrote, TEXT_LIMITS.blurb)) || wrote, TEXT_LIMITS.blurb);
  const badgeName = text("badge.name", d.badge.name, TEXT_LIMITS.badgeName);
  const accent = d.badge.accent.trim().toLowerCase() as QuestAccent;
  if (!QUEST_ACCENTS.includes(accent)) {
    errors.push(`badge.accent: ${quote(d.badge.accent)} is not one of ${QUEST_ACCENTS.join(", ")}.`);
  }

  if (d.steps.length < MIN_STEPS || d.steps.length > MAX_STEPS) {
    errors.push(`steps: a quest needs ${MIN_STEPS} to ${MAX_STEPS} steps; this one has ${d.steps.length}.`);
  }
  if (d.steps.length && !d.steps.some((s) => DIGGING_KINDS.has(s.kind))) {
    errors.push(
      "steps: add at least one listen, listen_matching, crate, crate_matching or open_samples step; favorite and export alone don't make a quest."
    );
  }

  const decadeNow = currentDecade(ctx.createdAt);
  const steps: QuestStep[] = [];
  const seenTargets = new Map<string, number>();
  let exportAt = 0;
  let outside = 0;

  d.steps.forEach((s, i) => {
    const n = i + 1;
    const where = `step ${n} (${s.kind})`;
    const id = `s${n}`;
    const label = text(`${where} label`, s.label, TEXT_LIMITS.stepLabel);
    const hintText = cleanQuestText(s.hint);
    const hint = hintText && !unprintable(hintText) ? clipQuestText(hintText, TEXT_LIMITS.stepHint) : undefined;
    const base = { id, label, ...(hint ? { hint } : {}) };

    /** Second step asking for the same thing → error; returns whether it is new. */
    const fresh = (key: string): boolean => {
      const first = seenTargets.get(key);
      if (first !== undefined) {
        errors.push(`${where}: asks for the same thing as step ${first}; make every step ask for something different.`);
        return false;
      }
      seenTargets.set(key, n);
      return true;
    };

    const artist = cleanQuestText(s.artist);
    const songTitle = cleanQuestText(s.title);

    if (RECORD_KINDS.has(s.kind)) {
      if (!artist || !songTitle) {
        errors.push(`${where}: give the record's "artist" and "title" exactly as a tool returned them.`);
        return;
      }
      const release = ctx.evidence.getRelease(artist, songTitle);
      if (!release) {
        errors.push(
          `${where}: ${quote(`${artist} — ${songTitle}`)} did not come back from any tool in this run. Look it up first, or pick a record the tools returned.`
        );
        return;
      }
      if (!matchable(release)) {
        errors.push(`${where}: ${quote(`${release.artist} — ${release.title}`)} ${UNMATCHABLE} pick another record.`);
        return;
      }
      if (!fresh(`${s.kind}:${songKey(release.artist, release.title)}`)) return;
      if (ctx.evidence.isOutside(release) && ++outside > MAX_OUTSIDE_STEPS) {
        errors.push(`${where}: at most ${MAX_OUTSIDE_STEPS} steps can be on records from find_records; use one from the catalogue here.`);
        return;
      }
      steps.push({ ...base, label: said(s.kind, label, release), kind: s.kind as "listen" | "crate" | "favorite", release: { ...release } });
      return;
    }

    if (s.kind === "open_samples") {
      if (!artist || !songTitle) {
        errors.push(`${where}: give the song's "artist" and "title" exactly as a tool returned them.`);
        return;
      }
      const song = ctx.evidence.getSong(artist, songTitle);
      if (!song || ctx.evidence.isOutside(song)) {
        // Told only that it was wrong, the model tried another from memory, and
        // another, until it had no turns left. So: what there is by them, and
        // then by the others in this quest.
        const who = (name: string | undefined) => songKey(cleanQuestText(name), "");
        const others = new Set(d.steps.map((x) => who(x.artist)));
        const near = (x: SongRef) => (who(x.artist) === who(artist) ? 0 : 1);
        const can = ctx.evidence
          .songs()
          .filter((x) => others.has(who(x.artist)) && matchable(x) && !seenTargets.has(`open_samples:${songKey(x.artist, x.title)}`))
          .sort((a, b) => near(a) - near(b))
          .slice(0, 5);
        errors.push(
          `${where}: no tool returned the song ${quote(`${artist} — ${songTitle}`)}, and only songs they returned have a breakdown to open. ${
            can.length ? `By the artists in this quest there is ${can.map((x) => quote(`${x.artist} — ${x.title}`)).join("; ")}.` : "There is none by anybody in this quest: make this step a different kind."
          }`
        );
        return;
      }
      if (!matchable(song)) {
        errors.push(`${where}: ${quote(`${song.artist} — ${song.title}`)} ${UNMATCHABLE} pick another song.`);
        return;
      }
      if (!fresh(`open_samples:${songKey(song.artist, song.title)}`)) return;
      steps.push({ ...base, label: said(s.kind, label, song), kind: "open_samples", song });
      return;
    }

    if (MATCHING_KINDS.has(s.kind)) {
      const filter = checkFilter(s.filter, where, decadeNow, errors);
      const count = s.count;
      const countOk = count !== undefined && Number.isInteger(count) && count >= 1 && count <= MAX_STEP_COUNT;
      if (!countOk) {
        errors.push(
          `${where}: "count" must be a whole number from 1 to ${MAX_STEP_COUNT}${count === undefined ? "" : ` (got ${count})`}.`
        );
      }
      if (!filter) return;
      const available = countMatching(ctx.catalog, filter);
      if (available === 0) {
        errors.push(
          `${where}: no catalogue record matches ${describeFilter(filter)}. ${filter.artist ? "Name the artist exactly as a tool returned it, or widen the filter." : "Widen the filter."}`
        );
        return;
      }
      if (countOk && count > available) {
        errors.push(
          `${where}: only ${available} catalogue record${available === 1 ? "" : "s"} match${available === 1 ? "es" : ""} ${describeFilter(filter)}; ask for ${available} or fewer, or widen the filter.`
        );
        return;
      }
      if (!countOk || !fresh(`${s.kind}:${filterKey(filter)}`)) return;
      if (miscounts(label, count)) {
        errors.push(`${where} label: gives a different number from "count", which is ${count}. Make them agree.`);
        return;
      }
      steps.push({ ...base, kind: s.kind as "listen_matching" | "crate_matching", filter, count });
      return;
    }

    // export
    if (exportAt) {
      errors.push(`${where}: a quest can have only one export step (step ${exportAt} is one already).`);
      return;
    }
    exportAt = n;
    steps.push({ ...base, kind: "export" });
  });

  if (errors.length) return { ok: false, errors: errors.slice(0, MAX_ERRORS) };

  const quest: Quest = {
    version: QUEST_SCHEMA_VERSION,
    id: ctx.id,
    kind: ctx.kind,
    source: ctx.source,
    ...(ctx.source === "ai" && ctx.model ? { model: ctx.model } : {}),
    title,
    blurb,
    badge: { name: badgeName, accent },
    steps,
    createdAt: ctx.createdAt,
    ...(ctx.day ? { day: ctx.day } : {}),
    ...(ctx.expiresAt ? { expiresAt: ctx.expiresAt } : {}),
  };
  return { ok: true, quest };
}

/** A clean QuestFilter, or null (with errors pushed) when it can't be used. */
function checkFilter(
  raw: QuestFilter | undefined,
  where: string,
  decadeNow: number,
  errors: string[]
): QuestFilter | null {
  const need = `${where}: needs a "filter" with at least one of genre, mood, decade, artist, label.`;
  if (!raw) {
    errors.push(need);
    return null;
  }
  const out: QuestFilter = {};
  let ok = true;

  for (const field of ["genre", "artist", "label"] as const) {
    const value = cleanQuestText(raw[field]);
    if (!value) continue; // "" means unset, not "match nothing"
    if (value.length > FILTER_TEXT_MAX) {
      errors.push(`${where}: filter.${field} is ${value.length} characters; keep it to ${FILTER_TEXT_MAX}.`);
      ok = false;
      continue;
    }
    out[field] = value;
  }
  if (raw.mood !== undefined) out.mood = raw.mood;
  if (raw.decade !== undefined) {
    const dec = raw.decade;
    if (!Number.isInteger(dec) || dec % 10 !== 0 || dec < EARLIEST_DECADE || dec > decadeNow) {
      errors.push(
        `${where}: filter.decade must be the first year of a decade from ${EARLIEST_DECADE} to ${decadeNow}, e.g. 1990 for the 1990s (got ${dec}).`
      );
      ok = false;
    } else {
      out.decade = dec;
    }
  }
  if (!ok) return null;
  if (!Object.keys(out).length) {
    errors.push(need);
    return null;
  }
  return out;
}
