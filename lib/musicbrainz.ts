/**
 * MusicBrainz, asked no faster than it allows: one question a second, after a
 * short burst. Past that it refuses everything from the address asking, and a
 * refusal used to read as "this song samples nothing", kept for a week.
 *
 * A question that can't be answered in time throws `Unanswered`, which is not
 * the same as an answer of "nothing": a route that catches one must say what it
 * has and not keep it for long.
 */

const BASE = "https://musicbrainz.org/ws/2/";
/** Who is asking, as MusicBrainz requires. */
const UA = "Pulsar/1.0 ( https://pulsar-ten-sigma.vercel.app )";
const WEEK = 604_800;
/** What it says when there is no turn in time. */
export const BUSY = "MusicBrainz is busy";
/** How many may be asked at once, before it is one a second. */
const BURST = 4;
const EACH = 1000;
/** How often one question is put again when it was refused for coming too fast, each time after a longer wait. */
const AGAIN = 3;

export class Unanswered extends Error {}

/**
 * One for the whole server, whichever bundle asks: Next gives the start-up file
 * a copy of this module to itself.
 */
interface Line {
  /** When the next question may go. Kept a little in the past, which is the burst. */
  next: number;
  /** By when a question has to have gone, by the signal it was sent with. */
  due: WeakMap<AbortSignal, number>;
  /** `paced` is under Next's cache (instrumentation.ts), so nobody needs to put it round. */
  under?: boolean;
}
const line = ((globalThis as { [k: symbol]: unknown })[Symbol.for("pulsar.musicbrainz")] ??= { next: 0, due: new WeakMap() }) as Line;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait for a turn, or say at once that there isn't one before `until`. */
async function turn(until: number): Promise<void> {
  const now = Date.now();
  const at = Math.max(line.next, now - (BURST - 1) * EACH);
  if (at - now > 0 && at >= until) throw new Unanswered(BUSY);
  line.next = at + EACH;
  if (at > now) await wait(at - now);
}

/**
 * Turns are taken here, where a question really leaves, and not where it is
 * asked: Next keeps the answers, and one that was kept used to stand in line
 * behind strangers for up to eight seconds, and use up a turn as well. What
 * comes with no time to go by is a refresh behind an old answer. It goes if
 * nobody is waiting, and otherwise the old one will do.
 */
export function paced(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    if (String(input instanceof Request ? input.url : input).startsWith(BASE)) await turn((init?.signal && line.due.get(init.signal)) || Date.now());
    return fetch(input, init);
  };
}
/** Once, as the server starts. */
export function paceUnderCache(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  line.under = true;
  return paced(fetch);
}

/** Words for a search, inside quotes: its own quotes and slashes would end them early ("Heroes"). */
export const quoted = (s: string): string => `"${s.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim()}"`;

/**
 * Ask for `path`, by `until` (a time). It counts what comes from one address,
 * and a server's address is shared with strangers: being refused says nothing
 * about us, so there is no giving up on the second refusal with time in hand.
 */
export async function musicbrainz<T = Record<string, unknown>>(path: string, until: number, keep = WEEK): Promise<T> {
  for (let tries = 0; ; tries++) {
    const left = until - Date.now();
    if (left <= 0) throw new Unanswered("MusicBrainz took too long");
    const signal = AbortSignal.timeout(left);
    line.due.set(signal, until);
    const res = await (line.under ? fetch : paced(fetch))(`${BASE}${path}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal,
      next: { revalidate: keep },
    }).catch((why: Error) => {
      if (why.message === BUSY) throw new Unanswered(BUSY);
      return null;
    });
    if (res?.ok) return (await res.json().catch(() => Promise.reject(new Unanswered("MusicBrainz sent half an answer")))) as T;
    // It has nothing under that id: an answer.
    if (res?.status === 404) return {} as T;
    // On a bad day it drops every other connection. Once more, if that wasn't our own time running out.
    if (!res && !tries && !signal.aborted) continue;
    if (tries >= AGAIN || !res || (res.status !== 503 && res.status !== 429)) throw new Unanswered(`MusicBrainz ${res?.status ?? "did not answer"}`);
    const told = Number(res.headers.get("retry-after")) * 1000;
    line.next = Math.max(line.next, Date.now() + Math.max(EACH * (tries + 1), told || 0));
  }
}

/** An artist credit as it is printed: "Jay-Z & Kanye West". */
export function creditName(credit: unknown): string | null {
  if (!Array.isArray(credit)) return null;
  return credit.map((c) => `${c.name ?? c.artist?.name ?? ""}${c.joinphrase ?? ""}`).join("").trim() || null;
}

/** Tests only. */
export function _resetMusicbrainz(): void {
  line.next = 0;
  line.under = false;
}
