import { BUSY } from "./musicbrainz";

/**
 * No request leaves this server without an end.
 *
 * Every look-up brings its own time limit, and Next takes it off again: when an
 * answer it kept has gone old it serves that and asks again behind it, leaving
 * the signal out on purpose (patch-fetch.js, "don't pass through signal when
 * revalidating"). It also means the visitor not to wait for that, and makes them
 * (its app-route template gives sendResponse the promise it has just handed on).
 * So when a catalogue took a request and never answered, every answer kept from
 * it was held back for minutes, though it was here all along. Underneath Next's
 * fetch there is this one (instrumentation.ts), for whatever comes without a limit.
 * One of those that fails is a 504 and a line in the log, not an exception: Next
 * would print it in full, with nobody to catch it.
 */

/** A host that took a refresh and didn't answer isn't sent another for this long: each one would hold up a visitor. */
const LEAVE_MS = 60_000;
const failed = new Map<string, number>();
const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : "somebody");
const NOTHING = () => new Response(null, { status: 504 });

/** Short, as somebody may be waiting for a refresh they don't need. If it fails, the old answer stands and the next visitor's request tries again. */
export const LONGEST_MS = 4_000;

export function bounded(fetch: typeof globalThis.fetch, ms = LONGEST_MS): typeof globalThis.fetch {
  return async (input, init) => {
    if (init?.signal) return fetch(input, init);
    const limit = AbortSignal.timeout(ms);
    // A Request has a signal of its own, whether or not anybody gave it one.
    if (input instanceof Request) return fetch(input, { ...init, signal: AbortSignal.any([input.signal, limit]) });
    // Only a 200 is kept, so whatever else comes of it leaves the old answer where it is.
    const host = hostOf(String(input));
    if (Date.now() - (failed.get(host) ?? -Infinity) < LEAVE_MS) return NOTHING();
    try {
      return await fetch(input, { ...init, signal: limit });
    } catch (why) {
      // Having no turn to spare is our doing, not theirs.
      if (!(why instanceof Error && why.message === BUSY)) {
        if (!failed.has(host) || Date.now() - failed.get(host)! >= LEAVE_MS) console.error(`[refresh] ${host} wouldn't say (${why instanceof Error ? why.message : why}): what was kept will do`);
        failed.set(host, Date.now());
      }
      return NOTHING();
    }
  };
}

/** Tests only. */
export const _forgetFailed = (): void => failed.clear();
