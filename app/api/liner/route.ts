import { unstable_cache } from "next/cache";
import type { NextRequest } from "next/server";
import { aiConfigured } from "@/lib/ai/config";
import { line } from "@/lib/dig/ask";
import type { LinerEvent, LinerNotes } from "@/lib/liner/types";
import { printed } from "@/lib/liner/book";
import { plainBack } from "@/lib/liner/plain";
import { NotWritten, theRecord, writeLiner } from "@/lib/liner/write";
import { recordKey } from "@/lib/identity";
import { clientKey, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 200;

/**
 * GET /api/liner?artist=&title=: the back of a record's sleeve, one LinerEvent
 * a line. The shop's own are printed already (lib/liner/book.ts). Any other is
 * written the first time it is asked for, which takes most of a minute, and
 * kept for everybody after, for as long as the host keeps things. When it can't
 * be, there is a plain one with what is certain on it.
 */

/** New ones an hour, from one visitor. Those already written don't count. */
const PER_HOUR = 12;
/** Plain ones cost nothing but questions to other people's catalogues. */
const PLAIN_PER_HOUR = 60;
const PULSE_MS = 8_000;
/** Goes up when the writing changes enough to be done again. */
const EDITION = "7";
const KEEP_S = 180 * 86_400;
/** One written while somebody who should have been asked wasn't answering: long enough to be read twice. */
const FOR_NOW_MS = 20 * 60_000;
const MOST_FOR_NOW = 200;
const forNow = new Map<string, { notes: LinerNotes; until: number }>();
/** Thrown past the cache, which keeps whatever it is given. */
class ForNow extends Error {
  constructor(readonly notes: LinerNotes) {
    super("for now");
  }
}

type Writing = { done: Promise<LinerNotes | null>; heard: Set<(text: string) => void>; last: string };
/** Being written now, by record: whoever asks second listens in. */
const writing = new Map<string, Writing>();

/** A plain one, if the record can be found and there is anything to put on it. */
async function plainFor(artist: string, title: string, who: string): Promise<LinerNotes | null> {
  if (!rateLimit(`liner-plain:${who}`, { limit: PLAIN_PER_HOUR, windowMs: 3_600_000 }).ok) return null;
  const record = await theRecord(artist, title).catch(() => null);
  return record && plainBack(record).catch(() => null);
}

/** The notes, kept or new. `may` is asked only when they have to be written. */
function notesFor(artist: string, title: string, may: () => boolean, tell: (text: string) => void): Promise<LinerNotes | null> {
  const key = recordKey(artist, title);
  const now = writing.get(key);
  if (now) {
    if (now.last) tell(now.last);
    now.heard.add(tell);
    return now.done;
  }
  const had = forNow.get(key);
  if (had && had.until > Date.now()) return Promise.resolve(had.notes);
  const w: Writing = { done: Promise.resolve(null), heard: new Set([tell]), last: "" };
  const say = (text: string) => {
    w.last = text;
    w.heard.forEach((fn) => fn(text));
  };
  w.done = unstable_cache(
    async () => {
      if (!may()) throw new NotWritten("busy");
      const record = await theRecord(artist, title);
      if (!record) throw new NotWritten("unknown");
      // Not given up when the reader leaves: it is paid for, and the next one gets it.
      const notes = await writeLiner(record, say);
      if (notes?.partial) throw new ForNow(notes);
      return notes;
    },
    ["liner", EDITION, key],
    { revalidate: KEEP_S }
  )()
    .catch((err: unknown) => {
      if (!(err instanceof ForNow)) throw err;
      forNow.delete(key);
      forNow.set(key, { notes: err.notes, until: Date.now() + FOR_NOW_MS });
      if (forNow.size > MOST_FOR_NOW) forNow.delete(forNow.keys().next().value!);
      return err.notes;
    })
    .finally(() => writing.delete(key));
  writing.set(key, w);
  return w.done;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = line(searchParams.get("artist"), 160);
  const title = line(searchParams.get("title"), 200);
  const text = new TextEncoder();
  const off = !aiConfigured();
  // Read here: nothing inside what is kept may look at who is asking.
  const who = clientKey(req);
  let open = true;
  return new Response(
    new ReadableStream<Uint8Array>({
      async start(out) {
        const put = (s: string) => {
          if (open) out.enqueue(text.encode(s));
        };
        const tell = (e: LinerEvent) => put(`${JSON.stringify(e)}\n`);
        put("\n");
        const beat = setInterval(() => put("\n"), PULSE_MS);
        const end = async (how: "off" | "busy" | "bare" | "failed") => {
          const notes = await plainFor(artist, title, who);
          if (notes) tell({ t: "notes", notes });
          tell({ t: "end", how });
        };
        const ready = artist && title ? await printed(artist, title).catch(() => null) : null;
        if (!artist || !title) tell({ t: "end", how: "unknown" });
        else if (ready) {
          tell({ t: "notes", notes: ready });
          tell({ t: "end", how: "done" });
        } else if (off) await end("off");
        else
          try {
            const may = () => rateLimit(`liner:${who}`, { limit: PER_HOUR, windowMs: 3_600_000 }).ok;
            const notes = await notesFor(artist, title, may, (t) => tell({ t: "step", text: t }));
            if (notes) {
              tell({ t: "notes", notes });
              tell({ t: "end", how: "done" });
            } else await end("bare");
          } catch (err) {
            if (!(err instanceof NotWritten)) console.error("[liner]", err instanceof Error ? err.message : err);
            const how = err instanceof NotWritten ? err.how : "failed";
            if (how === "unknown") tell({ t: "end", how });
            else await end(how);
          }
        clearInterval(beat);
        if (open) out.close();
        open = false;
      },
      cancel: () => void (open = false),
    }),
    { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } }
  );
}
