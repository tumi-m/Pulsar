/**
 * Pulsar — quests: which record is which.
 *
 * Quest steps name records by artist + title, never by catalogue id: ids are
 * positional ("catalog-012") and shift whenever the catalogue changes, so a
 * quest saved last week would point at a different record today. Identity
 * goes through lib/identity instead — the same rules the lookup routes use, so
 * "Donda" never ticks a step that asked for "Donda 2".
 *
 * Client-safe and tiny: this ships with the quest tracker, so it must not
 * import the catalogue, the sample graph or anything server-only.
 */

import { alike, artistFit } from "../identity";
import { fold, nameKey, normaliseArtist, normaliseTitle } from "../match";
import type { Release } from "../types";
import type { QuestFilter, SongRef } from "./types";

/**
 * The normalised identity of a record: "burial::untrue". Used to count
 * DISTINCT matches, so playing the same record twice doesn't count twice.
 */
export function songKey(artist: string, title: string): string {
  // A name that is all signs ("÷") is known by them.
  return `${normaliseArtist(artist) || nameKey(artist)}::${normaliseTitle(title) || nameKey(title)}`;
}

/** Same record, in whatever version? Artist AND title must both match. */
export const sameSong: (a: SongRef, b: SongRef) => boolean = alike;

/** Can a play ever be recognised as this record? Not one with no name at all: a step for it could never tick. */
export function matchable(s: SongRef): boolean {
  return sameSong(s, s);
}

/**
 * Letters and digits only, any script, "&" read as "and". Genres are written
 * every way there is — "Hip-Hop/Rap", "hip hop", "Hip-Hop / East Coast" — and
 * this is what lets a "hip-hop" filter find all of them.
 */
const flat = (s: string | null | undefined) =>
  fold(s ?? "").replace(/&/g, "and").replace(/[^\p{L}\p{N}]+/gu, "");

/** Labels compare case- and accent-insensitively, spacing ignored. */
const labelOf = (s: string | null | undefined) => fold(s ?? "").replace(/\s+/g, " ").trim();

function genreMatches(release: Release, want: string): boolean {
  const w = flat(want);
  // An empty needle is "contained" in everything; it must match nothing.
  if (!w) return false;
  const fields = [release.genre, ...(Array.isArray(release.tags) ? release.tags : [])];
  return fields.some((f) => {
    const g = flat(f);
    return g !== "" && g.includes(w);
  });
}

function decadeMatches(release: Release, decade: number): boolean {
  if (!Number.isFinite(decade)) return false;
  const year = Number.parseInt((release.release_date ?? "").slice(0, 4), 10);
  if (!Number.isFinite(year)) return false;
  return year >= decade && year <= decade + 9;
}

/**
 * Does this release count for a `*_matching` step? Every set field must match
 * (see QuestFilter). A filter with nothing set matches NOTHING: "listen to 3
 * records" with no condition would be a step that ticks itself.
 */
export function releaseMatchesFilter(release: Release, filter: QuestFilter): boolean {
  if (!release || !filter) return false;
  let checked = 0;

  if (filter.genre != null) {
    checked++;
    if (!genreMatches(release, filter.genre)) return false;
  }
  if (filter.mood != null) {
    checked++;
    if (release.mood !== filter.mood) return false;
  }
  if (filter.decade != null) {
    checked++;
    if (!decadeMatches(release, filter.decade)) return false;
  }
  if (filter.artist != null) {
    checked++;
    if (!artistFit(filter.artist, release.artist)) return false;
  }
  if (filter.label != null) {
    checked++;
    const want = labelOf(filter.label);
    if (!want || labelOf(release.label) !== want) return false;
  }
  return checked > 0;
}
