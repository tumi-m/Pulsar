import type { Release } from "./types";

/** How far down the newest-first list the pick reaches. */
const POOL = 90;
const DAY_MS = 86_400_000;

/**
 * The record in the middle of the sky today: one a day, the same for everyone,
 * drawn from the recent end of the shelf. Records with a curator's note come
 * first, since somebody has already said why they are worth hearing. The very
 * newest is left out: it already leads the shelf right below.
 */
export function todaysRecord(releases: readonly Release[], now: Date = new Date()): Release | null {
  const recent = releases.slice(1, POOL);
  const noted = recent.filter((r) => r.curator_note);
  const pool = noted.length >= 7 ? noted : recent;
  if (!pool.length) return releases[0] ?? null;
  const day = Math.floor(now.getTime() / DAY_MS);
  // A stride co-prime with most pool sizes, so neighbouring days don't walk
  // down the shelf one by one.
  return pool[(day * 37) % pool.length];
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
