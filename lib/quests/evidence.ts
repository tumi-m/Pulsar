/**
 * Pulsar — quests: what the agent actually saw.
 *
 * One Evidence per agent run. Every catalogue release and sample-graph song a
 * tool returns is recorded here, and a submitted quest may only name records
 * in it. That is the whole defence against a model that "remembers" a record
 * Pulsar doesn't have: it can write any name it likes, but a step only
 * survives validation if a tool put that record in front of it.
 *
 * Keyed by songKey (lib/match normalisation), so "Untrue" and "Untrue
 * (Remastered)" are one record, with a lib/match fallback for the spellings a
 * model drifts into ("Notorious B.I.G." for "The Notorious B.I.G.").
 */

import { normaliseArtist, normaliseTitle, pickBestMatch } from "../match";
import type { Release } from "../types";
import { songKey } from "./match";
import type { SongRef } from "./types";

/**
 * Longest artist or title a lookup will consider. Real names stop well short
 * of it (the longest album title on record is about 450 characters); the
 * names it keeps out are model output, and normaliseTitle's bracket pass is
 * quadratic on a run of "(", so an unbounded one is CPU the server spends
 * blocking its event loop.
 */
export const NAME_MAX = 500;

const fits = (artist: string, title: string) =>
  typeof artist === "string" && typeof title === "string" && artist.length <= NAME_MAX && title.length <= NAME_MAX;

/**
 * The loose lookup, with the wanted names normalised once. pickBestMatch
 * normalises `want` again for every candidate, which is most of the cost on a
 * long name; both normalisers are idempotent, so handing it their output
 * changes the cost and nothing else.
 */
function loose<T extends SongRef>(candidates: T[], artist: string, title: string): T | undefined {
  const want = { artist: normaliseArtist(artist), title: normaliseTitle(title) };
  if (!want.artist || !want.title) return undefined; // lib/match never matches an empty name
  return pickBestMatch(candidates, want, (c) => c) ?? undefined;
}

export class Evidence {
  private readonly byRelease = new Map<string, Release>();
  private readonly bySong = new Map<string, SongRef>();
  private readonly outside = new Set<string>();

  /** Record a release a tool returned. The first snapshot seen is kept. */
  addRelease(r: Release): void {
    if (!r || typeof r.artist !== "string" || typeof r.title !== "string") return;
    const key = songKey(r.artist, r.title);
    if (!this.byRelease.has(key)) this.byRelease.set(key, r);
  }

  /** Record a release that isn't one of Pulsar's own, found by a live look-up. */
  addOutside(r: Release): void {
    if (this.getRelease(r.artist, r.title)) return; // it is stocked after all
    this.addRelease(r);
    this.outside.add(songKey(r.artist, r.title));
  }

  /** Did this one come from outside the catalogue? */
  isOutside(s: SongRef): boolean {
    return this.outside.has(songKey(s.artist, s.title));
  }

  /** Record a song a tool returned (sample-graph songs aren't releases). */
  addSong(s: SongRef): void {
    if (!s || typeof s.artist !== "string" || typeof s.title !== "string") return;
    const key = songKey(s.artist, s.title);
    if (!this.bySong.has(key)) this.bySong.set(key, { artist: s.artist, title: s.title });
  }

  /** The release a tool returned for this artist + title, if any. */
  getRelease(artist: string, title: string): Release | undefined {
    if (!fits(artist, title)) return undefined;
    const exact = this.byRelease.get(songKey(artist, title));
    if (exact) return exact;
    return loose([...this.byRelease.values()], artist, title);
  }

  /**
   * The song as a tool spelled it, if any tool returned it — as a sample-graph
   * song or as a release (a release's title track is a song too).
   */
  getSong(artist: string, title: string): SongRef | undefined {
    if (!fits(artist, title)) return undefined;
    const key = songKey(artist, title);
    const exact = this.bySong.get(key) ?? this.byRelease.get(key);
    if (exact) return { artist: exact.artist, title: exact.title };
    const all: SongRef[] = [...this.bySong.values(), ...this.byRelease.values()];
    const found = loose(all, artist, title);
    return found ? { artist: found.artist, title: found.title } : undefined;
  }

  /** Did any tool return this song, or a release by this name? */
  hasSong(artist: string, title: string): boolean {
    return this.getSong(artist, title) !== undefined;
  }

  releases(): Release[] {
    return [...this.byRelease.values()];
  }

  songs(): SongRef[] {
    return [...this.bySong.values()];
  }

  get songCount(): number {
    return this.bySong.size;
  }

  get releaseCount(): number {
    return this.byRelease.size;
  }
}
