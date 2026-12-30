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
 */

/** Short, as somebody may be waiting for a refresh they don't need. If it fails, the old answer stands and the next visitor's request tries again. */
export const LONGEST_MS = 4_000;

export function bounded(fetch: typeof globalThis.fetch, ms = LONGEST_MS): typeof globalThis.fetch {
  return (input, init) => {
    if (init?.signal) return fetch(input, init);
    const limit = AbortSignal.timeout(ms);
    // A Request has a signal of its own, whether or not anybody gave it one.
    const signal = input instanceof Request ? AbortSignal.any([input.signal, limit]) : limit;
    return fetch(input, { ...init, signal });
  };
}
