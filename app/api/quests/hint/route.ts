import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { questHint } from "@/lib/quests/agent";
import { MAX_STEP_COUNT, MAX_STEPS, type QuestHintResponse, type QuestStepKind } from "@/lib/quests/types";
import { QUEST_MOODS, QUEST_STEP_KINDS } from "@/lib/quests/validate";
import type { MoodTag } from "@/lib/types";
import { guard } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/quests/hint  { quest, stepId }
 *
 * A nudge for one step. The quest comes from the client — its own copy, from
 * localStorage — so it is read only as far as finding the step: kind, the
 * record or song it names, its filter. Nothing in it is trusted, every field
 * is capped, and the hint that comes back is plain text either way.
 *
 * Without a model the hint is the static how-to for the step's kind; with
 * one, the model may rephrase it with a detail about the record. One model
 * call per request, metered per client.
 */

/** Six steps with full release snapshots fit well inside this. */
const MAX_BODY_BYTES = 64_000;
const LIMIT = { limit: 30, windowMs: 3_600_000 };

const text = (max: number) => z.string().max(max);
const ref = z.object({ artist: text(500), title: text(500) });

const stepSchema = z.object({
  id: text(16),
  kind: z.enum(QUEST_STEP_KINDS as [QuestStepKind, ...QuestStepKind[]]),
  label: text(400).optional(),
  // Only the names are read; a release snapshot's other fields are dropped.
  release: ref.optional(),
  song: ref.optional(),
  filter: z
    .object({
      genre: text(60).optional(),
      mood: z.enum(QUEST_MOODS as [MoodTag, ...MoodTag[]]).optional(),
      decade: z.number().int().min(1900).max(2100).optional(),
      artist: text(60).optional(),
      label: text(60).optional(),
    })
    .optional(),
  count: z.number().int().min(1).max(MAX_STEP_COUNT).optional(),
});

const bodySchema = z.object({
  quest: z.object({
    title: text(200).optional(),
    steps: z.array(stepSchema).min(1).max(MAX_STEPS),
  }),
  stepId: z.string().min(1).max(16),
});

const noStore = { "Cache-Control": "no-store" };

function bad(error: string, status = 400) {
  return NextResponse.json({ error }, { status, headers: noStore });
}

export async function POST(req: NextRequest) {
  // The declared length turns a huge body away before it is read; the
  // measured one catches a chunked body that declared nothing.
  if (Number(req.headers.get("content-length")) > MAX_BODY_BYTES) return bad("Request body too large", 413);
  const raw = await req.text().catch(() => "");
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return bad("Request body too large", 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return bad("Body must be JSON");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return bad(`Invalid ${issue?.path.join(".") || "body"}: ${issue?.message ?? "malformed"}`);
  }
  const { quest, stepId } = parsed.data;
  if (!quest.steps.some((s) => s.id === stepId)) return bad("Unknown stepId");

  const limited = guard(req, "quests-hint", LIMIT);
  if (limited) {
    limited.headers.set("Cache-Control", "no-store");
    return limited;
  }

  const res: QuestHintResponse = await questHint({ quest, stepId, signal: req.signal });
  return NextResponse.json(res, { headers: noStore });
}
