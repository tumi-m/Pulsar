/**
 * Waiting, with an end to it.
 *
 * A request that fails says so. One that never answers says nothing, and a
 * browser will hold it open for minutes: a train in a tunnel, a phone between
 * two masts, a service that has hung. Every spinner in Pulsar waits on one of
 * these limits, so it always turns into something.
 */
export const WAIT = {
  /** Something small, that the page can do without. */
  quick: 12_000,
  /** A preview, a track list, lyrics: the server asks one or two places for it. */
  lookup: 22_000,
  /** MusicBrainz takes one question a second, and a song needs several. */
  samples: 45_000,
  /** A model, or a whole family tree of samples. */
  long: 70_000,
} as const;

/**
 * A signal that gives up after `ms`, or as soon as `also` does. By hand rather
 * than AbortSignal.timeout and .any, which Safari only gained in 16 and 17.4.
 */
export function within(ms: number, also?: AbortSignal | null): AbortSignal {
  const ctl = new AbortController();
  if (also?.aborted) {
    ctl.abort(also.reason);
    return ctl.signal;
  }
  const t = setTimeout(() => ctl.abort(new DOMException("It took too long.", "TimeoutError")), ms);
  also?.addEventListener(
    "abort",
    () => {
      clearTimeout(t);
      ctl.abort(also.reason);
    },
    { once: true }
  );
  return ctl.signal;
}

/** The browser is sure there is no connection. It is never sure that there is one. */
export const isOffline = (): boolean => typeof navigator !== "undefined" && navigator.onLine === false;

/** Did this fail because of the connection? Browsers each have their own words for it, and none of them are for people. */
export const isLost = (e: unknown): boolean =>
  (e instanceof DOMException && e.name === "TimeoutError") || (e instanceof TypeError && /failed to fetch|networkerror|load failed|network connection/i.test(e.message));

/** Did a part of the page that is fetched when it is first wanted never come? */
export const notArrived = (e: unknown): boolean =>
  isLost(e) || (e instanceof Error && (e.name === "ChunkLoadError" || /dynamically imported module|importing a module script/i.test(e.message)));
