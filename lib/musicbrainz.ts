/**
 * MusicBrainz, asked no faster than it allows: one question a second, after a
 * short burst. Past that it refuses everything from the address asking, and a
 * refusal used to read as "this song samples nothing", kept for a week.
 *
 * A question that can't be answered in time throws `Unanswered`, which is not
 * the same as an answer of "nothing": a route that catches one must say what it
 * has and not keep it for long.
 */

import { CROWDED, Crowded, Line, shared, visitor } from "./turns";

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

const book = shared("musicbrainz", () => ({
  line: new Line(BURST, EACH),
  /** By when a question has to have gone, by the signal it was sent with. */
  due: new WeakMap<AbortSignal, number>(),
  /** `paced` is under Next's cache (instrumentation.ts), so nobody needs to put it round. */
  under: false,
}));

/**
 * The other two count what comes from one address as well. Deezer says fifty in
 * five seconds, and past that answers nobody. Apple doesn't say, and turns
 * everybody away for a while: then it is left alone, and whoever asks next goes
 * straight on to the next catalogue.
 */
const DEEZER = "api.deezer.com";
const shops = shared("shops", () => new Map([[DEEZER, { line: new Line(15, 150), closed: 0, rest: 5_000 }], ["itunes.apple.com", { line: new Line(20, 250), closed: 0, rest: 20_000 }]]));
const SHOP_WAIT = 2_500;
/** What nobody asked for by hand can wait longer: the feed is sixty questions, once in five minutes, and is kept as it comes out. */
const NOBODY_WAIT = 8_000;
const CLOSED = () => new Response(null, { status: 503 });

/**
 * Deezer says no with a 200, and a note in it. Next keeps any 200, so one busy
 * second used to be the answer about that artist until the next day. Here it is
 * made what it is, before anybody keeps it. That there is no such thing (800)
 * is an answer.
 */
async function saidNo(res: Response): Promise<Response> {
  const text = await res.text();
  const no = /^\s*\{\s*"error"/.test(text) && !/"code"\s*:\s*800\b/.test(text);
  return new Response(text, { status: no ? 429 : res.status, headers: { "Content-Type": res.headers.get("content-type") ?? "application/json" } });
}

/**
 * Turns are taken here, where a question really leaves, and not where it is
 * asked: Next keeps the answers, and one that was kept used to stand in line
 * behind strangers for up to eight seconds, and use up a turn as well. What
 * comes to MusicBrainz with no time to go by is a refresh behind an old answer.
 * It goes if nobody is waiting, and otherwise the old one will do.
 */
export function paced(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith(BASE)) await book.line.turn((init?.signal && book.due.get(init.signal)) || Date.now(), init?.signal);
    const shop = shops.get(URL.canParse(url) ? new URL(url).host : "");
    if (!shop) return fetch(input, init);
    if (Date.now() < shop.closed) return CLOSED();
    try {
      await shop.line.turn(Date.now() + (visitor() ? SHOP_WAIT : NOBODY_WAIT), init?.signal);
    } catch (why) {
      if (why instanceof Crowded) return CLOSED();
      throw why;
    }
    let res = await fetch(input, init);
    if (res.ok && url.includes(DEEZER)) res = await saidNo(res);
    if (res.status === 403 || res.status === 429) shop.closed = Date.now() + shop.rest;
    return res;
  };
}
/** Once, as the server starts. */
export function paceUnderCache(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  book.under = true;
  return paced(fetch);
}

/** Words for a search, inside quotes: its own quotes and slashes would end them early ("Heroes"). */
export const quoted = (s: string): string => `"${s.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim()}"`;

/** By whoever it is, however the sleeve has them: Fela Kuti made records as Fela Ransome Kuti, and as Fela Anikulapo Kuti. */
export const madeBy = (artist: string): string => `(artist:${quoted(artist)} OR artistname:${quoted(artist)})`;

/**
 * Ask for `path`, by `until` (a time). It counts what comes from one address,
 * and a server's address is shared with strangers: being refused says nothing
 * about us, so there is no giving up on the second refusal with time in hand.
 *
 * `heard` is by when the answer has to be in, if that is later (lib/lookup/later):
 * the question still has to have gone by `until`, and isn't put again after it.
 */
export async function musicbrainz<T = Record<string, unknown>>(path: string, until: number, keep = WEEK, heard = until): Promise<T> {
  for (let tries = 0; ; tries++) {
    if (Date.now() >= until) throw new Unanswered("MusicBrainz took too long");
    const signal = AbortSignal.timeout(Math.max(until, heard) - Date.now());
    book.due.set(signal, until);
    const res = await (book.under ? fetch : paced(fetch))(`${BASE}${path}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal,
      next: { revalidate: keep },
    }).catch((why: Error) => {
      if (why.message === CROWDED) throw new Unanswered("MusicBrainz is busy");
      return null;
    });
    if (res?.ok) return (await res.json().catch(() => Promise.reject(new Unanswered("MusicBrainz sent half an answer")))) as T;
    // It has nothing under that id: an answer.
    if (res?.status === 404) return {} as T;
    // On a bad day it drops every other connection. Once more, if that wasn't our own time running out.
    if (!res && !tries && !signal.aborted) continue;
    if (tries >= AGAIN || !res || (res.status !== 503 && res.status !== 429)) throw new Unanswered(`MusicBrainz ${res?.status ?? "did not answer"}`);
    const told = Number(res.headers.get("retry-after")) * 1000;
    book.line.hold(Math.max(EACH * (tries + 1), told || 0));
  }
}

/** An artist credit as it is printed: "Jay-Z & Kanye West". */
export function creditName(credit: unknown): string | null {
  if (!Array.isArray(credit)) return null;
  return credit.map((c) => `${c.name ?? c.artist?.name ?? ""}${c.joinphrase ?? ""}`).join("").trim() || null;
}

/** The same by their own names: "Fela Kuti" where the sleeve says "Fela Ransome Kuti". */
export function properName(credit: unknown): string | null {
  return Array.isArray(credit) ? creditName(credit.map((c) => ({ ...c, name: c.artist?.name ?? c.name }))) : null;
}

/** Tests only. */
export function _resetMusicbrainz(): void {
  book.line = new Line(BURST, EACH);
  book.under = false;
  for (const shop of shops.values()) shop.closed = 0;
}
