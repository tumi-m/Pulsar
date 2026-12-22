import type { SampleRef } from "./sample-ref";
import { lookupCatalog } from "./samples-catalog";
import { lookupKey } from "./samples-match";

/**
 * The hand-checked connections of one song, as the breakdown shows them. No
 * network: the page has these the moment a song is asked for, and the server
 * starts its fuller answer from the same list.
 */
export function knownSamples(artist: string, title: string): SampleRef[] {
  const seen = new Set<string>();
  const out: SampleRef[] = [];
  for (const hit of lookupCatalog(artist, title)) {
    const key = `${hit.role}|${lookupKey(hit.artist, hit.title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const by = hit.artist ? ` by ${hit.artist}` : "";
    out.push({
      role: hit.role,
      title: hit.title,
      artist: hit.artist,
      year: hit.year,
      partial: hit.partial,
      timing: hit.timing,
      description: hit.note ?? `${hit.role === "samples" ? "Samples" : "Sampled in"} \u201C${hit.title}\u201D${by}`,
    });
  }
  return out;
}
