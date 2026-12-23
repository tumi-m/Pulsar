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
/** How many may be asked at once, before it is one a second. */
const BURST = 4;
const EACH = 1000;
/** How often one question is put again when it was refused for coming too fast, each time after a longer wait. */
const AGAIN = 3;

export class Unanswered extends Error {}

/** When the next question may go. Kept a little in the past, which is the burst. */
let next = 0;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait for a turn, or say at once that there isn't one before `until`. */
async function turn(until: number): Promise<void> {
  const now = Date.now();
  const at = Math.max(next, now - (BURST - 1) * EACH);
  if (at - now > 0 && at >= until) throw new Unanswered("MusicBrainz is busy");
  next = at + EACH;
  if (at > now) await wait(at - now);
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
    await turn(until);
    const left = until - Date.now();
    if (left <= 0) throw new Unanswered("MusicBrainz took too long");
    const res = await fetch(`${BASE}${path}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(left),
      next: { revalidate: keep },
    }).catch(() => null);
    if (res?.ok) return (await res.json().catch(() => Promise.reject(new Unanswered("MusicBrainz sent half an answer")))) as T;
    // It has nothing under that id: an answer.
    if (res?.status === 404) return {} as T;
    if (tries >= AGAIN || !res || (res.status !== 503 && res.status !== 429)) throw new Unanswered(`MusicBrainz ${res?.status ?? "did not answer"}`);
    const told = Number(res.headers.get("retry-after")) * 1000;
    next = Math.max(next, Date.now() + Math.max(EACH * (tries + 1), told || 0));
  }
}

/** An artist credit as it is printed: "Jay-Z & Kanye West". */
export function creditName(credit: unknown): string | null {
  if (!Array.isArray(credit)) return null;
  return credit.map((c) => `${c.name ?? c.artist?.name ?? ""}${c.joinphrase ?? ""}`).join("").trim() || null;
}

/** Tests only. */
export function _resetMusicbrainz(): void {
  next = 0;
}
