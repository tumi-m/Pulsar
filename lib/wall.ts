import type { Release } from "./types";

/** Room kept for what people are playing: "Most Streamed" has nothing else to go by. */
const CHARTED = 150;

/**
 * Which of `all` go up on the home page's wall, when it can't hold them. The
 * shop's own records always do, then the most played, and what is left is for
 * the newest. In the order they came.
 *
 * It used to be the first so many, with the shop last in line. That held while
 * the feed brought in four hundred; the week it began to bring in everything it
 * should, the shop was off its own wall.
 */
export function forTheWall(all: Release[], ours: (r: Release) => boolean, most: number): Release[] {
  if (all.length <= most) return all;
  const up = new Set(all.filter(ours).slice(0, most));
  const played = all.filter((r) => !up.has(r) && (r.popularity ?? 0) > 0).sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
  for (const r of [...played.slice(0, CHARTED), ...all]) {
    if (up.size >= most) break;
    up.add(r);
  }
  return all.filter((r) => up.has(r));
}
