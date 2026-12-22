/**
 * Where everything goes in the crate you can switch the gravity off in
 * (/experience). Only sums: no three.js, so all of it can be tested.
 *
 * A unit is the width of a record sleeve. y is up; the record the crate stands
 * on is at nought.
 */
import { sequence } from "@/lib/sleeve";
import type { Release } from "@/lib/types";

export type V3 = [number, number, number];

/** The crate, inside. Records stand across it, facing the front. */
export const CRATE = { w: 1.12, d: 1.66, h: 0.66, wall: 0.05 } as const;
/** The record it stands on. Its label is as wide as the crate is corner to corner. */
export const FLOOR = { r: 3.15, label: 0.36 } as const;
/** From one sleeve to the next, and how thick one is. */
export const GAP = 0.07;
export const CARD = 0.024;
/** How far off the ground the crate hangs with the gravity off. */
export const HOVER = 0.78;
/** What pulls them back down. A real one would be over before you saw it. */
export const G = 13;

const DEG = Math.PI / 180;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** How far back in the crate sleeve `i` of `n` stands: the first is at the front. */
export const slot = (i: number, n: number): number => {
  const front = CRATE.d / 2 - 0.13;
  // A few of them stand together near the front; a crateful is shared out.
  const gap = Math.min(GAP, (CRATE.d - 0.34) / Math.max(1, n - 1));
  return front - i * gap;
};

/**
 * How far sleeve `i` leans, in radians: back is less than nothing. `at` is the
 * one a finger is on (it can be between two), or null; `open` is how far the
 * gap has opened there, 0 to 1. Those in front of the finger go over towards
 * you until the front of the crate stops them, and no further.
 */
export function lean(i: number, n: number, at: number | null, open: number): number {
  const back = -(7 + (i / Math.max(1, n)) * 3) * DEG;
  if (at === null || open <= 0) return back;
  const ahead = clamp(at - i, 0, 1);
  // Each is held up by the ones in front of it: against the rim they lie a card apart.
  const rim = CRATE.d / 2 - 0.02 - CARD * (i + 1);
  const most = Math.atan2(rim - slot(i, n), CRATE.h);
  const over = Math.min(30 * DEG, most);
  const behind = clamp(i - at, 0, 1) * 2 * DEG;
  return back + (over - back) * ahead * open - behind * open;
}

/** A sleeve's middle, standing on its lower edge at `z` and leaning. */
export const standing = (z: number, a: number, up = 0): V3 => [0, Math.cos(a) * 0.5 + up, z + Math.sin(a) * 0.5];

/** Going from `from` to `to` and landing after `t` seconds, `at` seconds in, with gravity `g`. */
export function thrown(from: V3, to: V3, t: number, at: number, g = G): V3 {
  const k = clamp(at / t, 0, 1);
  // Over the crate before it is down in it: it goes in from above, not through the side.
  const over = clamp(k / 0.74, 0, 1);
  const across = over * (2 - over);
  const s = clamp(at, 0, t);
  const rise = (to[1] - from[1] + 0.5 * g * t * t) / t;
  return [from[0] + (to[0] - from[0]) * across, from[1] + rise * s - 0.5 * g * s * s, from[2] + (to[2] - from[2]) * across];
}
/** How long that takes: long enough to clear the rim, and longer from further off. */
export function flight(from: V3, to: V3): number {
  const far = Math.hypot(to[0] - from[0], to[2] - from[2]);
  const over = CRATE.h + 0.62;
  // Up to a point above the rim, and down.
  const top = Math.max(from[1], over) + 0.28 + far * 0.09;
  return Math.sqrt((2 * (top - from[1])) / G) + Math.sqrt((2 * (top - to[1])) / G);
}

/** A patch of the window, from -1 to 1 each way, up positive. */
export interface Patch {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Place {
  /** Where on the window, and how far away. */
  x: number;
  y: number;
  far: number;
  /** Its turn about each axis, away from facing you. */
  turn: V3;
}

/**
 * Places for `n` sleeves adrift, spread over the window: apart from each other,
 * off the words, and not in front of the crate. Near ones to the edges, far ones
 * wherever there is sky. The same every time for the same window.
 */
export function adrift(n: number, view: { aspect: number; half: number; near: number; far: number; keep: readonly Patch[]; clear?: (p: Place) => boolean }): Place[] {
  const rnd = sequence(17);
  const out: (Place & { s: number })[] = [];
  const { aspect, half, near, far, keep } = view;
  for (let i = 0; i < n; i++) {
    let best: (Place & { s: number }) | null = null;
    let top = -Infinity;
    // Every third is close, so there is always something big to look at.
    const depth = i % 3 === 0 ? 0 : i % 3 === 1 ? 0.45 : 0.9;
    // It looks at the depth it wants first, then further either side of it.
    for (let k = 0; k < 420; k++) {
      const z = near + (far - near) * clamp(depth + (rnd() - 0.5) * (0.3 + k / 300), 0, 1);
      // Half a sleeve, as a share of half the window's height.
      const s = 0.5 / (z * half);
      const x = (rnd() * 2 - 1) * (1 - (s / aspect) * 0.72);
      const y = (rnd() * 2 - 1) * (1 - s * 0.8);
      const p = { x, y, far: z, turn: [0, 0, 0] as V3, s };
      let room = Infinity;
      let through = false;
      for (const o of out) {
        room = Math.min(room, Math.hypot((o.x - x) * aspect, o.y - y) - (o.s + s) * 1.12);
        // One in front of another is fine. One through another is not.
        through ||= Math.abs(o.far - z) < 0.6 && Math.hypot((o.x * o.far - x * z) * half * aspect, (o.y * o.far - y * z) * half) < 1.3;
      }
      for (const c of keep) {
        const dx = Math.max(0, Math.abs(x - c.x) - c.w - (s / aspect) * 0.9);
        const dy = Math.max(0, Math.abs(y - c.y) - c.h - s * 0.9);
        room = Math.min(room, dx || dy ? Math.hypot(dx * aspect, dy) : -2);
      }
      if (view.clear && !view.clear(p)) room -= 4;
      if (through) room -= 3;
      if (room > top) {
        top = room;
        best = p;
      }
      // Good enough gets easier to please.
      if (top > 0.16 - k * 0.0006) break;
    }
    const p = best!;
    // Turned a little in towards the middle, and nobody hung them straight.
    p.turn = [-p.y * 0.16 + (rnd() - 0.5) * 0.3, -p.x * 0.42 + (rnd() - 0.5) * 0.34, (rnd() - 0.5) * 0.66];
    out.push(p);
  }
  return out.map(({ x, y, far: z, turn }) => ({ x, y, far: z, turn }));
}

// ── What is in it ────────────────────────────────────────────

export interface Pile {
  /** What it is called. */
  name: string;
  items: Release[];
  /** Whether they are the visitor's. */
  own: boolean;
}

/**
 * Whose records are in the crate: the one asked for, or everything they have
 * kept, or ours if that is nothing.
 */
export function pileOf(kept: { crates: readonly { id: string; name: string; releases: readonly Release[] }[]; favorites: readonly Release[] }, asked: string | null, ours: readonly Release[], most: number): Pile {
  const once = (list: readonly Release[]) => {
    const seen = new Set<string>();
    return list.filter((r) => !seen.has(r.id) && seen.add(r.id)).slice(0, most);
  };
  if (asked === "favorites" && kept.favorites.length) return { name: "Your favorites", items: once(kept.favorites), own: true };
  const one = kept.crates.find((c) => c.id === asked && c.releases.length);
  if (one) return { name: one.name, items: once(one.releases), own: true };
  const full = kept.crates.filter((c) => c.releases.length);
  const all = once([...full.flatMap((c) => c.releases), ...kept.favorites]);
  if (all.length) return { name: full.length === 1 ? full[0].name : "Your records", items: all, own: true };
  return { name: "The shop's crate", items: once(ours), own: false };
}
