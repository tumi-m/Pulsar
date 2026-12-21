import type { Release } from "./types";

/** How far down the newest-first list the pick reaches. */
const POOL = 90;
const DAY_MS = 86_400_000;

/**
 * The record loaded in the machine today: one a day, the same for everyone,
 * drawn from the recent end of the shelf. Records with a curator's note come
 * first, since the faceplate has room to say why it is worth hearing. The very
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
