/**
 * Pulsar — Open-model curation via Ollama
 *
 * Adds the "editorial" layer to releases already fetched from the live
 * feed: a one-sentence curator note + a mood tag. This is pure text
 * generation — no tools, no browsing — which open models handle well and
 * which carries zero risk of hallucinated links (links come from the feed).
 *
 * Works with:
 *   • Local Ollama       OLLAMA_BASE_URL=http://localhost:11434  (default)
 *   • Self-hosted Ollama OLLAMA_BASE_URL=http://ollama:11434 (any host, no key)
 *   • Ollama Cloud/Turbo OLLAMA_BASE_URL=https://ollama.com  + OLLAMA_API_KEY
 *
 * If Ollama is unreachable, enrichment is skipped gracefully and releases
 * are saved without notes — the ingest never fails because of the model.
 *
 * Model and key come from lib/ai/config.ts like every AI feature. This job
 * adds two things: the local default, since it runs on a developer's machine
 * as often as in CI, and that any base URL is enough without a key — the
 * routes need a key for anything but localhost, this job never did.
 */

import type { Release, MoodTag } from "../lib/types";
import { aiConfig, type AiConfig } from "../lib/ai/config";
import { chatJSON, jsonObject } from "../lib/ai/ollama";

const MOODS: MoodTag[] = [
  "euphoric",
  "melancholic",
  "energetic",
  "ambient",
  "raw",
  "cinematic",
  "hypnotic",
  "tender",
];

const LOCAL_OLLAMA = "http://localhost:11434";

/** aiConfig(), but an unset base URL means a local Ollama rather than none. */
function llmConfig(): AiConfig {
  const cfg = aiConfig();
  return { ...cfg, baseUrl: cfg.baseUrl || LOCAL_OLLAMA };
}

const ENRICH_LIMIT = parseInt(process.env.ENRICH_LIMIT ?? "30", 10);
const CONCURRENCY = parseInt(process.env.ENRICH_CONCURRENCY ?? "3", 10);

const SYSTEM_PROMPT = `You are Pulsar — a world-class music curator with the taste of a veteran critic who has heard everything and is still capable of genuine awe.

For the release you are given, return STRICT JSON (no markdown, no prose) with exactly these fields:
{
  "curator_note": "One vivid sentence. Specific and evocative. Never use clichés like 'boundary-pushing', 'genre-defying', 'sonic journey', or 'must-listen'. Make the reader feel the music before they press play.",
  "mood": "one of: euphoric | melancholic | energetic | ambient | raw | cinematic | hypnotic | tender",
  "sonics": ["4-7 short lowercase phrases describing how this record ACTUALLY SOUNDS and where it fits"]
}

The "sonics" list is the important one — it is what people search against, so
describe the listening experience, not the paperwork. Cover, where you can:
  • pace — "slow", "mid-tempo", "frantic", "steady four-to-the-floor"
  • texture — "warm analog synths", "distorted guitars", "sparse piano", "lush strings"
  • energy — "understated", "explosive", "builds slowly", "relentless"
  • setting — "late night", "rainy day", "driving", "the gym", "sunday morning"
Use ordinary words a listener would actually type. Do NOT restate the genre or
the artist name — those are already known. If you do not genuinely know how this
record sounds, return fewer phrases rather than guessing: a wrong descriptor is
worse than a missing one, because it will surface the record for the wrong
request.`;

interface Enrichment {
  curator_note: string;
  /** null when the model didn't return a usable one — see parseEnrichment. */
  mood: MoodTag | null;
  sonics: string[];
}

/** True when Ollama is configured/reachable enough to attempt enrichment. */
export function isLLMConfigured(): boolean {
  // Any base URL is "configured" (the local default included): a keyless
  // Ollama can live on any host. A probe in enrichReleases decides whether
  // it's actually reachable.
  return Boolean(llmConfig().baseUrl);
}

function parseEnrichment(data: unknown): Enrichment | null {
  const obj = jsonObject(data);
  if (!obj) return null;
  try {
    const note = typeof obj.curator_note === "string" ? obj.curator_note.trim() : "";
    const mood = MOODS.includes(obj.mood as MoodTag) ? (obj.mood as MoodTag) : null;
    if (!note) return null;
    // Descriptors: short, lowercase, de-duplicated, and capped so one verbose
    // answer can't dominate a record's tag set.
    const rawSonics: unknown[] = Array.isArray(obj.sonics) ? obj.sonics : [];
    const sonics: string[] = Array.from(
      new Set(
        rawSonics
          .filter((t): t is string => typeof t === "string")
          .map((t) => t.trim().toLowerCase())
          .filter((t) => t.length > 1 && t.length <= 40)
      )
    ).slice(0, 8);
    // Deliberately NOT defaulting to "cinematic". That default was applied
    // whenever the model omitted or mangled the field, which quietly labelled
    // a chunk of the catalogue with a mood nobody had asserted — and a wrong
    // mood actively surfaces a record for the wrong request. Null leaves
    // whatever the genre inferred, which is at least honest about its origin.
    return { curator_note: note, mood, sonics };
  } catch {
    return null;
  }
}

/**
 * One release through the model: the enriched copy, or the release untouched
 * plus why. The reachability probe logs the why, because "not reachable"
 * sends an operator to check the network when the server answered 401.
 */
async function curate(r: Release): Promise<{ release: Release; miss?: string }> {
  const prompt = `Artist: ${r.artist}
Title: ${r.title}
Type: ${r.type}
Genre: ${r.genre ?? "unknown"}

Write the curator_note and mood for this release.`;
  const out = await chatJSON({
    system: SYSTEM_PROMPT,
    user: prompt,
    format: "json",
    temperature: 0.85,
    timeoutMs: 30_000,
    config: llmConfig(),
    requireKey: false,
  });
  if (!out.ok) {
    const miss =
      out.reason === "http"
        ? `answered HTTP ${out.status}`
        : out.reason === "parse"
          ? "gave no usable note"
          : out.reason === "unconfigured"
            ? "is not configured"
            : "unreachable";
    return { release: r, miss };
  }
  const enrichment = parseEnrichment(out.data);
  if (!enrichment) return { release: r, miss: "gave no usable note" };
  // Sonic descriptors join the existing tags rather than replacing them: the
  // genre tag is still worth keeping, and the Selector now scores query words
  // against this field, so this is what makes "for a rainy day" or "late-night
  // drive" match on something other than coincidence.
  const tags = Array.from(new Set([...(r.tags ?? []), ...enrichment.sonics]));
  return {
    release: {
      ...r,
      curator_note: enrichment.curator_note,
      mood: enrichment.mood ?? r.mood,
      tags,
    },
  };
}

const enrichOne = async (r: Release): Promise<Release> => (await curate(r)).release;

/** Run `fn` over `items` with a fixed concurrency pool. */
async function mapPool<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return out;
}

/**
 * Enrich the newest `ENRICH_LIMIT` releases with curator notes + moods.
 * Releases beyond the limit (and any the model can't handle) pass through
 * unchanged. Returns the full list in the original order.
 */
export async function enrichReleases(releases: Release[]): Promise<{
  releases: Release[];
  enriched: number;
  reachable: boolean;
}> {
  if (releases.length === 0) return { releases, enriched: 0, reachable: false };

  // Probe reachability once with the first release.
  const probe = await curate(releases[0]);
  const { baseUrl, model } = llmConfig();
  if (probe.miss) {
    const what =
      probe.miss === "unreachable" ? `not reachable at ${baseUrl}` : `at ${baseUrl} ${probe.miss}`;
    console.log(`ℹ️  Ollama ${what} (model: ${model}) — saving without curator notes.`);
    return { releases, enriched: 0, reachable: false };
  }

  const head = releases.slice(0, ENRICH_LIMIT);
  const tail = releases.slice(ENRICH_LIMIT);
  const enrichedHead = [probe.release, ...(await mapPool(head.slice(1), CONCURRENCY, enrichOne))];
  const enriched = enrichedHead.filter((r) => r.curator_note).length;

  console.log(`   ✍️  Enriched ${enriched}/${head.length} releases via ${model}.`);
  return { releases: [...enrichedHead, ...tail], enriched, reachable: true };
}
