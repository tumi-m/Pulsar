import { bounded } from "./lib/bounded";
import { paceUnderCache } from "./lib/musicbrainz";

/** Runs once as a server starts, before Next puts its own cache around fetch. */
export function register(): void {
  const g = globalThis as { [k: symbol]: unknown };
  // From the outside it would see the limit that is there to begin with, and not that it is taken off.
  if (g[Symbol.for("next-patch")]) console.error("[start] fetch was wrapped before Pulsar got to it: a refresh in the background has no time limit, and MusicBrainz isn't paced");
  globalThis.fetch = bounded(paceUnderCache(globalThis.fetch));
}
