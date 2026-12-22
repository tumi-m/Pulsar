import { NextResponse, type NextRequest } from "next/server";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { fromTheShelf, pickNext } from "@/lib/station/pick";
import { readStation } from "@/lib/station/read";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST /api/station: what a station plays next, for a StationAsk. Always songs:
 * with no model, too many asks or a model that is down, they come off the shelf.
 */

/** A handful of previews is four minutes, so this is somebody skipping hard for an hour. */
const PER_HOUR = 40;
const LARGEST = 60_000;

export async function POST(req: NextRequest) {
  const raw = await req.text().catch(() => "");
  let body: unknown = null;
  try {
    if (raw.length <= LARGEST) body = JSON.parse(raw);
  } catch {
    /* nothing to start from */
  }
  const ask = readStation(body);
  if (!ask) return NextResponse.json({ error: "What does it start from?" }, { status: 400 });
  const headers = { "Cache-Control": "no-store" };
  if (!rateLimit(`station:${clientKey(req)}`, { limit: PER_HOUR, windowMs: 3_600_000 }).ok) {
    return NextResponse.json({ songs: fromTheShelf(ask), by: "shelf" }, { headers });
  }
  return NextResponse.json(await pickNext(ask, req.signal), { headers });
}
