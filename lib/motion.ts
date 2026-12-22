"use client";

import { useEffect, useState } from "react";
import type { Variants } from "motion/react";
import { useReducedMotion as useReducedMotionAtMount } from "motion/react";

const REDUCE_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * The app's reduced-motion hook. Use this one, not Motion's.
 *
 * Motion's `useReducedMotion` reads the setting once, when the component
 * mounts (its source has a TODO about updating). That's fine for a sheet that
 * opens and closes. It's wrong for anything mounted for the whole visit: the
 * dock, the Visualizer and the Rive deck in the player bar. Someone who turns
 * on Reduce Motion partway through a visit saw them keep moving until a reload.
 *
 * So this starts from Motion's reading, which keeps the first render and the
 * hydration exactly as before, and then follows the media query live.
 *
 * Note it returns `boolean | null` — null when there is no reading yet (on
 * the server) — so every helper below takes `Reduced` rather than `boolean`.
 */
export function useReducedMotion(): boolean | null {
  const atMount = useReducedMotionAtMount();
  const [live, setLive] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = typeof window === "undefined" ? undefined : window.matchMedia?.(REDUCE_QUERY);
    if (!mq) return;
    const sync = () => setLive(mq.matches);
    // A flip between the first render and this effect would otherwise be missed.
    if (atMount !== null && mq.matches !== atMount) sync();
    // Safari < 14 only has the deprecated listener API.
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", sync);
      return () => mq.removeEventListener("change", sync);
    }
    mq.addListener(sync);
    return () => mq.removeListener(sync);
    // atMount is a useState snapshot inside Motion's hook: it never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return live ?? atMount;
}

/** framer's hook is null until it has measured; treat that as "allow motion". */
export type Reduced = boolean | null | undefined;

/**
 * Pulsar — motion system.
 *
 * Every component was inventing its own springs and durations, so nothing felt
 * like it came from the same product: one sheet used `stiffness: 480`, another
 * `520`, a third a 0.4s tween. These are the canonical values. Use them.
 *
 * The other half of the job is honesty about motion preference. A page that
 * ignores `prefers-reduced-motion` is not merely unfashionable — for someone
 * with vestibular sensitivity it is actively unpleasant. Everything exported
 * here collapses to an instant, non-moving state when the visitor has asked
 * for that, so a component gets it right by using the system rather than by
 * remembering to check.
 */

/* ── easings ─────────────────────────────────────────────────────
   Named for what they're for, not for their curve. */
export const EASE = {
  /** Default for anything entering the screen. Decisive, settles quickly. */
  out: [0.22, 1, 0.36, 1] as const,
  /** Leaving. Slightly faster than entering — exits shouldn't be admired. */
  in: [0.4, 0, 1, 1] as const,
  /** Moving between two on-screen states. */
  inOut: [0.65, 0, 0.35, 1] as const,
  /** A little overshoot, for something that should feel physical. */
  overshoot: [0.34, 1.56, 0.64, 1] as const,
} as const;

/* ── durations (seconds) ─────────────────────────────────────────
   Anything above `slow` reads as sluggish on a phone. */
export const DUR = {
  instant: 0.12,
  fast: 0.18,
  base: 0.28,
  slow: 0.44,
  /** Ambient/background loops only — never blocks an interaction. */
  ambient: 8,
} as const;

/**
 * SPRING's curve with Motion's own rest thresholds, for unitless values
 * (opacity, scale). Motion picks "granular" thresholds (0.005 / 0.01 per s)
 * for any animation whose travel is under 5, but only when neither threshold
 * is given: an explicit `restDelta: 0.5` on a scale of 0.97 → 1 (a travel of
 * 0.03) is "at rest" on its first frame, so the dialog snaps, and an opacity
 * 0 → 1 stops at about 0.49 and jumps. SPRING and SPRING_SOFT route those
 * channels here, so a caller never has to know.
 */
export const SPRING_UNITLESS = { type: "spring", stiffness: 480, damping: 42 } as const;
/** SPRING_SOFT's curve with Motion's own rest thresholds. See SPRING_UNITLESS. */
export const SPRING_SOFT_UNITLESS = { type: "spring", stiffness: 260, damping: 30 } as const;

/**
 * The one spring. Used by every sheet, panel and popover.
 *
 * `restDelta` / `restSpeed` are in the animated value's own units: px for a
 * `y`, `x` or drag, and Motion's 0–100 progress for a whole-`transform`
 * string such as "translateX(100%)". Motion's defaults let a spring keep
 * writing sub-pixel transforms for a long tail after it looks settled — a
 * panel "creeping" the last half pixel, every frame a style write. Half a
 * pixel at under 8 px/s is invisible, so it stops there.
 *
 * Those thresholds would snap a unitless value (see SPRING_UNITLESS), so the
 * unitless channels carry per-value transitions — Motion reads
 * `transition[key]` before the base — with the same curve and Motion's
 * granular thresholds. They are complete transitions, not overrides: spreading
 * `{ ...SPRING, delay }` delays the px channels only, so a delayed caller sets
 * the delay on those keys too.
 */
export const SPRING = {
  type: "spring",
  stiffness: 480,
  damping: 42,
  restDelta: 0.5,
  restSpeed: 8,
  opacity: SPRING_UNITLESS,
  scale: SPRING_UNITLESS,
  scaleX: SPRING_UNITLESS,
  scaleY: SPRING_UNITLESS,
  pathLength: SPRING_UNITLESS,
} as const;
/** Softer spring for things that should feel weighty (large panels). */
export const SPRING_SOFT = {
  type: "spring",
  stiffness: 260,
  damping: 30,
  restDelta: 0.5,
  restSpeed: 8,
  opacity: SPRING_SOFT_UNITLESS,
  scale: SPRING_SOFT_UNITLESS,
  scaleX: SPRING_SOFT_UNITLESS,
  scaleY: SPRING_SOFT_UNITLESS,
  pathLength: SPRING_SOFT_UNITLESS,
} as const;

/* ── springs as CSS ──────────────────────────────────────────────
   CSS-driven motion (the grid's album push, `.hero-inner`, WAAPI FLIP) has to
   move on the same curve as Motion's panels, or a panel and the grid it pushes
   visibly disagree. CSS has no spring, but `linear()` can carry any curve as
   sampled points, so the spring is simulated once here and handed to CSS as
   `--spring` / `--spring-ms` (app/globals.css; a test keeps them equal). */

export interface SpringConfig {
  stiffness: number;
  damping: number;
  /** Defaults to 1, as in Motion. */
  mass?: number;
  /** Initial velocity in progress-units per second. Defaults to 0. */
  velocity?: number;
}

export interface SpringCurve {
  /** Time until the spring is at rest, in whole milliseconds. */
  ms: number;
  /** A CSS `linear(…)` easing that traces the spring over `ms`. */
  easing: string;
}

/** Positions more precise than this are below a pixel on any screen. */
const round4 = (n: number) => {
  const r = Math.round(n * 10000) / 10000;
  return Object.is(r, -0) ? "0" : String(r);
};

/**
 * Simulate a damped spring from 0 to 1 and return it as a CSS easing.
 *
 * Pure and deterministic: RK4 at 1 ms steps (the curves here have ω·dt ≈ 0.02,
 * far inside RK4's accurate range), stopping when |x−1| < 0.001 and
 * |v| < 0.01 /s — Motion's own "granular" rest thresholds for a 0–1 value. The
 * curve is then resampled at `samples` equal time steps, so the result has
 * `samples + 1` points, starting at exactly 0 and ending at exactly 1.
 * Overshoot, if the spring has any, is preserved: `linear()` accepts values
 * outside 0–1.
 */
export function springLinear(cfg: SpringConfig, samples = 40): SpringCurve {
  const k = cfg.stiffness;
  const c = cfg.damping;
  const m = cfg.mass ?? 1;
  const steps = Math.max(1, Math.floor(samples));
  const dt = 1 / 1000;
  const MAX_MS = 10_000; // a spring that hasn't rested in 10 s is a bug, not a curve
  const acc = (x: number, v: number) => (-k * (x - 1) - c * v) / m;

  let x = 0;
  let v = cfg.velocity ?? 0;
  const xs: number[] = [0];
  let t = 0;
  while (t < MAX_MS) {
    const k1x = v;
    const k1v = acc(x, v);
    const k2x = v + (k1v * dt) / 2;
    const k2v = acc(x + (k1x * dt) / 2, v + (k1v * dt) / 2);
    const k3x = v + (k2v * dt) / 2;
    const k3v = acc(x + (k2x * dt) / 2, v + (k2v * dt) / 2);
    const k4x = v + k3v * dt;
    const k4v = acc(x + k3x * dt, v + k3v * dt);
    x += (dt / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
    v += (dt / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
    t += 1;
    xs.push(x);
    if (Math.abs(x - 1) < 0.001 && Math.abs(v) < 0.01) break;
  }

  const points: string[] = [];
  for (let i = 0; i <= steps; i++) {
    if (i === 0) {
      points.push("0");
      continue;
    }
    if (i === steps) {
      points.push("1");
      continue;
    }
    // Resample the 1 ms trajectory at an exact fraction of the duration.
    const at = (i / steps) * t;
    const lo = Math.floor(at);
    const hi = Math.min(lo + 1, xs.length - 1);
    const f = at - lo;
    points.push(round4(xs[lo] + (xs[hi] - xs[lo]) * f));
  }
  return { ms: t, easing: `linear(${points.join(", ")})` };
}

/* `@__PURE__` lets the minifier drop a curve (and springLinear with it) from
   any bundle that never reads it: a top-level call otherwise always ships,
   because the minifier can't prove it has no side effects. The home page
   pays nothing for these until something on it uses them. */

/** SPRING as CSS: about 400 ms and no visible overshoot. `--spring` / `--spring-ms`. */
export const SPRING_CSS: SpringCurve = /* @__PURE__ */ springLinear(SPRING);
/** SPRING_SOFT as CSS, for CSS-driven motion that should match a soft panel. */
export const SPRING_SOFT_CSS: SpringCurve = /* @__PURE__ */ springLinear(SPRING_SOFT);

/** A light thing let go of: it passes its place once, comes back, and stops. `--spring-pop` / `--spring-pop-ms`. */
export const SPRING_POP_CSS: SpringCurve = /* @__PURE__ */ springLinear({ stiffness: 260, damping: 14.5 }, 44);

/* ── variants ────────────────────────────────────────────────────
   Each factory takes `reduced` and returns variants that simply don't move
   when motion is unwelcome — the element still appears, it just arrives
   rather than travels. */

/** Rise and fade. The default entrance for content. */
export function fadeUp(reduced: Reduced, distance = 12): Variants {
  if (reduced) {
    return {
      hidden: { opacity: 0 },
      show: { opacity: 1, transition: { duration: DUR.instant } },
      exit: { opacity: 0, transition: { duration: DUR.instant } },
    };
  }
  return {
    hidden: { opacity: 0, y: distance },
    show: { opacity: 1, y: 0, transition: { duration: DUR.base, ease: EASE.out } },
    exit: { opacity: 0, y: distance * 0.5, transition: { duration: DUR.fast, ease: EASE.in } },
  };
}

/** Scale in from slightly small. For badges, chips, confirmations. */
export function pop(reduced: Reduced): Variants {
  if (reduced) {
    return {
      hidden: { opacity: 0 },
      show: { opacity: 1, transition: { duration: DUR.instant } },
    };
  }
  return {
    hidden: { opacity: 0, scale: 0.85 },
    show: { opacity: 1, scale: 1, transition: { duration: DUR.base, ease: EASE.overshoot } },
  };
}

/**
 * Container that reveals its children one after another.
 *
 * `cap` matters: a 40-item list staggered at 40ms would take 1.6s to finish
 * appearing, which reads as the app being slow rather than as craft. The delay
 * per child shrinks as the list grows so the whole reveal stays under ~400ms.
 */
export function staggerParent(reduced: Reduced, count: number, cap = 0.4): Variants {
  if (reduced) {
    return { hidden: {}, show: {} };
  }
  const per = count > 0 ? Math.min(0.045, cap / count) : 0;
  return {
    hidden: {},
    show: { transition: { staggerChildren: per, delayChildren: 0.02 } },
  };
}

/** Bottom sheet on mobile, centred dialog above it. */
export function sheet(reduced: Reduced, isMobile: boolean) {
  if (reduced) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: DUR.instant },
    };
  }
  return isMobile
    ? {
        initial: { y: "100%" },
        animate: { y: 0 },
        exit: { y: "100%" },
        transition: SPRING,
      }
    : {
        initial: { opacity: 0, y: 16, scale: 0.97 },
        animate: { opacity: 1, y: 0, scale: 1 },
        exit: { opacity: 0, y: 12, scale: 0.97 },
        transition: SPRING,
      };
}

/** Which way a swap travels: 1 = next, -1 = previous, 0 = a jump (in place). */
export type SwapDir = -1 | 0 | 1;

const isSwapDir = (d: unknown): d is SwapDir => d === -1 || d === 0 || d === 1;

/** How far a swapped title travels. Enough to read as direction, not as a slide. */
const SWAP_SHIFT = 12;

/**
 * The now-playing title swap (`AnimatePresence mode="popLayout"`, keyed by the
 * track). Next: the old title leaves to the left (−12 px) as the new one
 * arrives from the right (+12 px); previous mirrors it; a jump or an
 * auto-advance (`dir` 0) crossfades in place. Leaving uses DUR.fast / EASE.in,
 * arriving DUR.base / EASE.out. Reduced: an opacity change at DUR.instant.
 *
 * `hidden` and `exit` are resolvers that prefer Motion's `custom` value when it
 * is a direction. Pass the live direction as `custom` on AnimatePresence (and
 * the child): an exiting element keeps the variants it was last rendered with,
 * so without `custom` a title that arrived on a "next" would leave the wrong
 * way when the following press is "previous". Without `custom`, `dir` is used.
 */
export function swap(reduced: Reduced, dir: SwapDir): Variants {
  if (reduced) {
    return {
      hidden: { opacity: 0 },
      show: { opacity: 1, transition: { duration: DUR.instant } },
      exit: { opacity: 0, transition: { duration: DUR.instant } },
    };
  }
  const pick = (custom: unknown): SwapDir => (isSwapDir(custom) ? custom : dir);
  // `+ 0` folds −0 into 0, so a jump reads as x: 0 rather than x: -0.
  const offset = (d: SwapDir) => d * SWAP_SHIFT + 0;
  return {
    hidden: (custom: unknown) => ({ opacity: 0, x: offset(pick(custom)) }),
    show: { opacity: 1, x: 0, transition: { duration: DUR.base, ease: EASE.out } },
    exit: (custom: unknown) => ({
      opacity: 0,
      x: offset(-pick(custom) as SwapDir),
      transition: { duration: DUR.fast, ease: EASE.in },
    }),
  };
}

/**
 * Duration in ms for imperative (Web Animations API) work, which doesn't take
 * framer's seconds. Returns 0 when motion is unwelcome so callers can skip.
 */
export const ms = (seconds: number, reduced: Reduced = false): number =>
  reduced ? 0 : Math.round(seconds * 1000);
