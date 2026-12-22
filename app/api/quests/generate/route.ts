import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { generateQuest } from "@/lib/quests/agent";
import { tasteSummarySchema } from "@/lib/quests/tools";
import type { GenerateQuestResponse } from "@/lib/quests/types";
import { guard } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/quests/generate  { taste?: TasteSummary }
 *
 * A personal quest, written for one listener by the quest master (or, with
 * no model, a template seeded by their taste). The taste summary is the
 * client's account of itself, so it is validated and clamped before anything
 * reads it: wrong types are a 400, oversized lists are cut to the sizes
 * lib/quests/types documents.
 *
 * Each call can be several paid model requests, so it is metered twice per
 * client: a short burst limit against a double-tap or a loop, and a daily
 * ceiling. Rejected bodies don't count against either.
 */

/** A taste summary at its documented maximum is a few KB; anything near this is not one. */
const MAX_BODY_BYTES = 32_000;
/** Generation gets a little less than the function's lifetime. */
const BUDGET_MS = 50_000;

const BURST = { limit: 2, windowMs: 60_000 };
const DAILY = { limit: 6, windowMs: 24 * 3_600_000 };

const bodySchema = z.object({ taste: tasteSummarySchema.nullish() });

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

  let body: unknown = {};
  if (raw.trim()) {
    try {
      body = JSON.parse(raw);
    } catch {
      return bad("Body must be JSON");
    }
  }
  // `null` is an empty request, like ask/rerank treat it; any other non-object is junk.
  const parsed = bodySchema.safeParse(body ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return bad(`Invalid ${issue?.path.join(".") || "body"}: ${issue?.message ?? "malformed"}`);
  }

  // Burst first: a request refused for bursting must not spend the day's allowance.
  const limited = guard(req, "quests-generate-burst", BURST) ?? guard(req, "quests-generate", DAILY);
  if (limited) {
    limited.headers.set("Cache-Control", "no-store");
    return limited;
  }

  const { quest, path, diagnostics } = await generateQuest({
    kind: "personal",
    taste: parsed.data.taste ?? undefined,
    now: new Date(),
    id: `p-${randomBytes(8).toString("hex")}`,
    // A listener who closes the panel stops paying for model rounds.
    signal: req.signal,
    budgetMs: BUDGET_MS,
  });
  if (path !== "agent") console.info(`[quests] personal quest by ${path}`, diagnostics);

  const res: GenerateQuestResponse = { quest };
  return NextResponse.json(res, { headers: noStore });
}
