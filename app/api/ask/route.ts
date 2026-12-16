import { NextRequest, NextResponse } from "next/server";
import { guard } from "@/lib/rate-limit";
import { aiConfig, aiConfigured } from "@/lib/ai/config";
import { chatJSON, jsonObject } from "@/lib/ai/ollama";

export const runtime = "nodejs";

/**
 * POST /api/ask
 *
 * The agentic Selector: turns a free-form vibe prompt ("dreamy chillwave for a
 * late-night drive") into structured signals the recommender can filter on —
 * moods, genres, decades — using the configured Ollama model. Falls through to
 * the caller's keyword matcher when Ollama is unreachable, so the feature
 * never breaks.
 *
 * The model is asked for STRICT JSON only; we parse defensively and clamp to
 * the values the rest of the app understands. Which model, and where, comes
 * from lib/ai/config.ts like every other AI feature.
 */

const MOODS = [
  "euphoric", "melancholic", "energetic", "ambient",
  "raw", "cinematic", "hypnotic", "tender",
] as const;

const SYSTEM = `You are Pulsar's music Selector. From the user's free-form request, extract the listening signals as STRICT JSON (no markdown, no prose):
{"moods": string[], "genres": string[], "decades": string[], "freeText": string}
- moods: only from ${JSON.stringify(MOODS)}
- genres: short genre names (e.g. "hip-hop", "afrobeats", "house", "ambient", "rock", "soul")
- decades: 4-digit decade strings like "1990", "2000", "2020" (empty if none)
- freeText: any remaining descriptive keywords not captured above
If a field has nothing, return an empty array. Never invent fields.`;

export async function POST(req: NextRequest) {
  // Each hit here is a paid Ollama cloud call — keep a hard ceiling per IP.
  const limited = guard(req, "ask", { limit: 10, windowMs: 3_600_000 });
  if (limited) return limited;

  // The body is the caller's: `null` or a non-string prompt is an empty
  // request, answered like one, not a 500.
  const body = ((await req.json().catch(() => null)) ?? {}) as { prompt?: unknown };
  const text = (typeof body.prompt === "string" ? body.prompt : "").trim().slice(0, 500);
  const empty = { moods: [], genres: [], decades: [], freeText: "" };
  if (!text) return NextResponse.json({ ...empty, source: "fallback" }, { headers: { "Cache-Control": "no-store" } });
  const cfg = aiConfig();
  if (!aiConfigured(cfg)) {
    // No model configured — caller falls back to keyword parsing.
    return NextResponse.json({ ...empty, freeText: text, source: "fallback" }, { headers: { "Cache-Control": "no-store" } });
  }

  try {
    // chatJSON never throws and parses fences/prose away; any failure is the
    // same keyword fallback the client already handles.
    const out = await chatJSON({ system: SYSTEM, user: text, format: "json", temperature: 0.4, timeoutMs: 20_000, config: cfg });
    const obj = out.ok ? jsonObject(out.data) : null;
    if (!obj)
      return NextResponse.json({ ...empty, freeText: text, source: "fallback" }, { headers: { "Cache-Control": "no-store" } });
    const moods = (Array.isArray(obj.moods) ? obj.moods : []).filter((m: unknown) =>
      MOODS.includes(m as (typeof MOODS)[number])
    );
    return NextResponse.json(
      {
        moods,
        genres: Array.isArray(obj.genres) ? obj.genres.slice(0, 8) : [],
        decades: (Array.isArray(obj.decades) ? obj.decades : []).filter((d: unknown) => /^\d{4}$/.test(String(d))),
        freeText: typeof obj.freeText === "string" ? obj.freeText : text,
        source: "llm",
        model: cfg.model,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ ...empty, freeText: text, source: "fallback" }, { headers: { "Cache-Control": "no-store" } });
  }
}