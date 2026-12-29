import type { Release } from "./types";

/** How far down the newest-first list the pick reaches. */
const POOL = 90;
const DAY_MS = 86_400_000;

/** Enough to choose from that a week doesn't repeat itself. */
const WEEK = 7;

/**
 * The record in the middle of the sky today: one a day, the same for everyone,
 * drawn from the recent end of the shelf. One people are playing comes first,
 * and one with a curator's note, since somebody has already said why it is
 * worth hearing: it is the first thing anybody is offered here, and out of the
 * whole pile it was usually a single nobody has a preview of. The very newest
 * is left out: it already leads the shelf right below.
 */
export function todaysRecord(releases: readonly Release[], now: Date = new Date()): Release | null {
  const recent = releases.slice(1, POOL);
  const played = releases.slice(1).filter((r) => (r.popularity ?? 0) > 0).slice(0, POOL);
  const noted = (l: readonly Release[]) => l.filter((r) => r.curator_note);
  const pool = [noted(played), played, noted(recent)].find((l) => l.length >= WEEK) ?? recent;
  if (!pool.length) return releases[0] ?? null;
  const day = Math.floor(now.getTime() / DAY_MS);
  // A stride co-prime with most pool sizes, so neighbouring days don't walk
  // down the shelf one by one.
  return pool[(day * 37) % pool.length];
}

/** What most people are playing, best first, a record to each of them. Which chart said so doesn't matter: Apple's and Deezer's both count from the top. */
export function mostPlayed(releases: readonly Release[], count = 14): Release[] {
  const seen = new Set<string>();
  return releases
    .filter((r) => (r.popularity ?? 0) > 0)
    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
    .filter((r) => !seen.has(r.artist.toLowerCase()) && seen.add(r.artist.toLowerCase()))
    .slice(0, count);
}

/** What drifts round it on the home page: ten more, all different people, a new set each day. */
export function driftingBy(releases: readonly Release[], featured: Release | null, count = 10, now: Date = new Date()): Release[] {
  const day = Math.floor(now.getTime() / DAY_MS);
  const pool = releases.slice(0, POOL);
  const seen = new Set(featured ? [featured.artist.toLowerCase()] : []);
  const out: Release[] = [];
  for (let i = 0; i < pool.length && out.length < count; i++) {
    const r = pool[(day * 11 + i * 7) % pool.length];
    const who = r.artist.toLowerCase();
    if (seen.has(who)) continue;
    seen.add(who);
    out.push(r);
  }
  return out;
}
