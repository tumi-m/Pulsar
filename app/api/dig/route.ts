import { NextResponse, type NextRequest } from "next/server";
import { modelCan } from "@/lib/ai/can";
import { aiConfigured } from "@/lib/ai/config";
import { LIMITS, readAsk } from "@/lib/dig/ask";
import { dig } from "@/lib/dig/run";
import type { DigCan, DigEvent } from "@/lib/dig/types";
import { clientKey, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * POST /api/dig: a question to the Selector (lib/dig). The body is a DigAsk;
 * the answer is one DigEvent a line, sent as they happen.
 *
 * It always ends with `end`, which says how it went. No model, too many
 * questions and a model that is down are all answers here, not errors: the
 * page then answers from the shelf by itself.
 */

const PER_HOUR = 60;
/** The picture, and room for the rest. */
const LARGEST = LIMITS.picture + 400_000;

/** How often a quiet line is sent while the model thinks, so the page can tell thinking from a dead connection. */
const PULSE_MS = 8_000;

const lines = (body: BodyInit, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
const only = (e: DigEvent, status?: number) => lines(`${JSON.stringify(e)}\n`, status);

/** GET /api/dig: whether anybody is behind the counter, and what they can do. */
export async function GET() {
  const can = await modelCan();
  const body: DigCan = can ? { on: true, ...can } : { on: false };
  return NextResponse.json(body, { headers: { "Cache-Control": "public, max-age=60" } });
}

export async function POST(req: NextRequest) {
  const raw = await req.text().catch(() => "");
  if (raw.length > LARGEST) return only({ t: "end", how: "failed" }, 413);
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    /* no question in it */
  }
  const ask = readAsk(body);
  if (!ask) return only({ t: "end", how: "failed" }, 400);
  if (!aiConfigured()) return only({ t: "end", how: "off" });
  if (!rateLimit(`dig:${clientKey(req)}`, { limit: PER_HOUR, windowMs: 3_600_000 }).ok) return only({ t: "end", how: "busy" });

  const left = new AbortController();
  const gone = () => left.abort();
  req.signal.addEventListener("abort", gone, { once: true });
  const text = new TextEncoder();
  return lines(
    new ReadableStream<Uint8Array>({
      async start(out) {
        const tell = (e: DigEvent) => {
          if (!left.signal.aborted) out.enqueue(text.encode(`${JSON.stringify(e)}\n`));
        };
        const pulse = () => {
          if (!left.signal.aborted) out.enqueue(text.encode("\n"));
        };
        pulse();
        const beat = setInterval(pulse, PULSE_MS);
        try {
          await dig(ask, tell, left.signal);
        } catch (err) {
          console.error("[dig]", err instanceof Error ? err.message : err);
          tell({ t: "end", how: "failed" });
        }
        clearInterval(beat);
        req.signal.removeEventListener("abort", gone);
        try {
          out.close();
        } catch {
          /* they left */
        }
      },
      // They closed the page: the model needn't finish.
      cancel: gone,
    })
  );
}
