import { beforeAll, describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import postcss from "postcss";
import tailwind from "tailwindcss";
import type { TargetAndTransition, Transition, Variant } from "motion/react";
import { calcGeneratorDuration, getValueTransition, spring } from "motion";
import config from "../tailwind.config";
import {
  EASE,
  DUR,
  SPRING,
  SPRING_SOFT,
  SPRING_CSS,
  SPRING_SOFT_CSS,
  fadeUp,
  pop,
  staggerParent,
  sheet,
  swap,
  springLinear,
  ms,
} from "@/lib/motion";

/**
 * The motion system exists so components stop inventing their own springs and,
 * more importantly, so `prefers-reduced-motion` is honoured by construction
 * rather than by each author remembering to check it.
 *
 * These pin the second part. A helper that quietly animates anyway when the
 * visitor asked it not to is the exact failure this system is meant to make
 * impossible, and it is invisible in review.
 */

/**
 * Does a variant move the element, as opposed to merely fading it?
 *
 * Typed against framer's own `Variant` rather than a loose record: the
 * factories return framer types, and widening them here would have hidden the
 * mismatch that broke `tsc --noEmit` while tests and build both stayed green.
 */
function moves(v: Variant | undefined): boolean {
  const t = target(v);
  return !!t && ["x", "y", "scale", "rotate"].some((k) => k in t);
}

/**
 * A framer `Variant` is either a target object or a resolver function. Only the
 * object form carries readable values, so narrow once here rather than casting
 * at each assertion.
 */
function target(v: Variant | undefined): TargetAndTransition | undefined {
  return !v || typeof v === "function" ? undefined : (v as TargetAndTransition);
}

describe("reduced motion is honoured by every helper", () => {
  it("fadeUp does not translate", () => {
    const r = fadeUp(true);
    expect(moves(r.hidden)).toBe(false);
    expect(moves(r.show)).toBe(false);
    // It must still become visible — reduced motion is not "hide the content".
    expect(target(r.hidden)?.opacity).toBe(0);
    expect(target(r.show)?.opacity).toBe(1);
  });

  it("pop does not scale", () => {
    const r = pop(true);
    expect(moves(r.hidden)).toBe(false);
    expect(target(r.show)?.opacity).toBe(1);
  });

  it("staggerParent emits no per-child delay", () => {
    const r = staggerParent(true, 20);
    expect(r.show).toEqual({});
  });

  it("sheet neither slides nor scales, on either form factor", () => {
    for (const mobile of [true, false]) {
      const s = sheet(true, mobile);
      expect(moves(s.initial as Variant), `mobile=${mobile}`).toBe(false);
      expect(moves(s.animate as Variant), `mobile=${mobile}`).toBe(false);
    }
  });

  it("ms() collapses to zero so imperative animations are skippable", () => {
    expect(ms(0.6, true)).toBe(0);
    expect(ms(0.6, false)).toBe(600);
  });

  it("treats framer's pre-measurement null as 'motion allowed'", () => {
    // useReducedMotion returns null before it has measured. Treating null as
    // "reduce" would make the first paint of every list static and then jump.
    expect(moves(fadeUp(null).hidden)).toBe(true);
    expect(moves(fadeUp(undefined).hidden)).toBe(true);
  });
});

describe("motion is allowed to move when nobody objected", () => {
  it("fadeUp translates and settles at rest", () => {
    const r = fadeUp(false, 12);
    expect(target(r.hidden)?.y).toBe(12);
    expect(target(r.show)?.y).toBe(0);
  });

  it("sheet slides up from the bottom on mobile, and scales on desktop", () => {
    expect(sheet(false, true).initial).toMatchObject({ y: "100%" });
    expect(sheet(false, false).initial).toMatchObject({ scale: 0.97 });
  });
});

describe("stagger stays quick as lists grow", () => {
  const delayFor = (count: number) => {
    const t = target(staggerParent(false, count).show)?.transition as
      | { staggerChildren: number }
      | undefined;
    return t?.staggerChildren ?? 0;
  };

  it("caps total reveal time rather than the per-item delay", () => {
    // 40 items at a flat 45ms would take 1.8s to finish appearing, which reads
    // as the app being slow rather than as craft.
    expect(delayFor(40) * 40).toBeLessThanOrEqual(0.4 + 1e-9);
    expect(delayFor(100) * 100).toBeLessThanOrEqual(0.4 + 1e-9);
  });

  it("uses the comfortable per-item delay for short lists", () => {
    expect(delayFor(4)).toBeCloseTo(0.045, 5);
  });

  it("never divides by zero on an empty list", () => {
    expect(delayFor(0)).toBe(0);
  });
});

describe("tokens", () => {
  it("exposes one spring, so panels agree with each other", () => {
    expect(SPRING).toMatchObject({ type: "spring", stiffness: 480, damping: 42 });
  });

  it("keeps interaction durations under the sluggish threshold", () => {
    for (const k of ["instant", "fast", "base", "slow"] as const) {
      expect(DUR[k], k).toBeLessThanOrEqual(0.5);
    }
  });

  it("easings are valid cubic-bezier control points", () => {
    for (const [name, e] of Object.entries(EASE)) {
      expect(e, name).toHaveLength(4);
      // x values must stay in [0,1] or the curve isn't a valid timing function.
      expect(e[0], name).toBeGreaterThanOrEqual(0);
      expect(e[0], name).toBeLessThanOrEqual(1);
      expect(e[2], name).toBeGreaterThanOrEqual(0);
      expect(e[2], name).toBeLessThanOrEqual(1);
    }
  });
});

/* ── W1-1: one scale shared by Motion and CSS (docs/redesign.md §4.1) ── */

const ROOT = join(__dirname, "..");
/** globals.css with its comments removed, so prose about a token can't match it. */
const globals = readFileSync(join(ROOT, "app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the first top-level `:root { … }` block: the tokens. */
function rootTokens(): string {
  const start = globals.indexOf(":root {");
  expect(start, "globals.css has a :root block").toBeGreaterThanOrEqual(0);
  return globals.slice(start, globals.indexOf("}", start));
}

/** The `:root` override inside `@media (prefers-reduced-motion: reduce)`. */
function reducedTokens(): string {
  const m = globals.match(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root\s*\{([^}]*)\}/);
  expect(m, "globals.css overrides the motion tokens under reduce").not.toBeNull();
  return m![1];
}

function cssVar(block: string, name: string): string | undefined {
  const m = block.match(new RegExp(`(?:^|[\\s;{])${name}\\s*:\\s*([^;]+);`));
  return m?.[1].trim();
}

const nums = (s: string) => (s.match(/-?\d*\.?\d+/g) ?? []).map(Number);

/** The sampled points of a CSS `linear(…)` easing. */
function points(easing: string): number[] {
  expect(easing.startsWith("linear(") && easing.endsWith(")"), easing).toBe(true);
  return easing.slice("linear(".length, -1).split(",").map((p) => Number(p.trim()));
}

/**
 * The closed-form under-damped spring from rest at 0 to 1 (mass 1): position
 * and velocity at `t` seconds. springLinear integrates numerically; this is the
 * independent answer it has to agree with.
 */
function exact(k: number, c: number, t: number) {
  const w0 = Math.sqrt(k);
  const zeta = c / (2 * w0);
  const a = zeta * w0;
  const wd = w0 * Math.sqrt(1 - zeta * zeta);
  const e = Math.exp(-a * t);
  return {
    x: 1 - e * (Math.cos(wd * t) + (a / wd) * Math.sin(wd * t)),
    v: e * Math.sin(wd * t) * ((w0 * w0) / wd),
  };
}

const atRest = (k: number, c: number, msAt: number) => {
  const { x, v } = exact(k, c, msAt / 1000);
  return Math.abs(x - 1) < 0.001 && Math.abs(v) < 0.01;
};

describe("springs settle instead of creeping", () => {
  it("SPRING and SPRING_SOFT stop at half a pixel and 8 px/s", () => {
    // Without these Motion keeps writing sub-pixel transforms for a long tail
    // after a panel looks settled: a style write every frame for nothing.
    for (const s of [SPRING, SPRING_SOFT]) {
      expect(s).toMatchObject({ type: "spring", restDelta: 0.5, restSpeed: 8 });
    }
    // The curve itself is unchanged: panels still agree with each other.
    expect(SPRING_SOFT).toMatchObject({ stiffness: 260, damping: 30 });
  });

  /**
   * Run the spring Motion would run for `key` and report how it ends.
   *
   * Resolved through Motion's own getValueTransition and spring generator, so
   * this is what a `transition={SPRING}` really does to that channel, not
   * what the config object says.
   */
  function run(transition: object, key: string, keyframes: [number, number]) {
    const t = getValueTransition(transition as Transition, key) as Record<string, unknown>;
    const gen = spring({ ...t, keyframes } as Parameters<typeof spring>[0]);
    const duration = calcGeneratorDuration(gen);
    // The last frame drawn before the spring declares itself at rest.
    let lastBeforeRest = keyframes[0];
    for (let at = 0; at < duration; at += 16) lastBeforeRest = gen.next(at).value as number;
    return { atRestOnFrame0: gen.next(0).done, duration, lastBeforeRest };
  }

  it("unitless channels (opacity, scale) ease to the end instead of snapping", () => {
    // A restDelta of half a unit on a 0.97 → 1 scale is "at rest" before it
    // starts: the desktop sheet (CratePicker) jumped to full size on frame 1,
    // and an opacity 0 → 1 stopped near 0.49 and jumped to 1.
    const cases: [string, [number, number]][] = [
      ["scale", [0.97, 1]],
      ["scale", [1, 0.97]],
      ["scaleX", [0.97, 1]],
      ["scaleY", [0.97, 1]],
      ["opacity", [0, 1]],
      ["opacity", [1, 0]],
      ["pathLength", [0, 1]],
    ];
    for (const s of [SPRING, SPRING_SOFT]) {
      for (const [key, kf] of cases) {
        const r = run(s, key, kf);
        const label = `k=${s.stiffness} ${key} ${kf.join("→")}`;
        expect(r.atRestOnFrame0, label).toBe(false);
        expect(r.duration, label).toBeGreaterThanOrEqual(250);
        // Settled, not cut short: the last drawn frame is within 1% of the travel.
        expect(Math.abs(r.lastBeforeRest - kf[1]), label).toBeLessThan(Math.abs(kf[1] - kf[0]) * 0.01 + 1e-9);
      }
    }
  });

  it("…on the same curve, while px channels keep the half-pixel stop", () => {
    for (const s of [SPRING, SPRING_SOFT]) {
      for (const key of ["opacity", "scale", "scaleX", "scaleY", "pathLength"]) {
        const t = getValueTransition(s as Transition, key) as Record<string, unknown>;
        expect(t, key).toMatchObject({ type: "spring", stiffness: s.stiffness, damping: s.damping });
        expect(t.restDelta, key).toBeUndefined();
        expect(t.restSpeed, key).toBeUndefined();
      }
      for (const key of ["y", "x", "transform"]) {
        expect(getValueTransition(s as Transition, key), key).toMatchObject({ restDelta: 0.5, restSpeed: 8 });
      }
      // A 16 px slide still eases (it isn't cut to nothing) and stops at the threshold.
      expect(run(s, "y", [16, 0]).duration).toBeGreaterThan(200);
    }
  });

  it("the desktop sheet's scale and opacity animate on SPRING, both ways", () => {
    const s = sheet(false, false);
    for (const key of ["scale", "opacity"]) {
      const kf: [number, number] = key === "scale" ? [0.97, 1] : [0, 1];
      for (const dir of [kf, [kf[1], kf[0]] as [number, number]]) {
        const r = run(s.transition, key, dir);
        expect(r.atRestOnFrame0, `${key} ${dir.join("→")}`).toBe(false);
        expect(r.duration, `${key} ${dir.join("→")}`).toBeGreaterThanOrEqual(250);
      }
    }
  });
});

describe("springLinear: the spring as a CSS easing", () => {
  it("traces the real spring, sampled at equal time steps", () => {
    for (const s of [SPRING, SPRING_SOFT]) {
      const curve = springLinear(s);
      const p = points(curve.easing);
      expect(p).toHaveLength(41); // 40 samples → 41 points, both ends included
      expect(p[0]).toBe(0);
      expect(p[40]).toBe(1);
      for (let i = 1; i < 40; i++) {
        const t = ((i / 40) * curve.ms) / 1000;
        expect(p[i], `point ${i} of k=${s.stiffness}`).toBeCloseTo(exact(s.stiffness, s.damping, t).x, 3);
      }
    }
  });

  it("runs until |x−1| < 0.001 and |v| < 0.01, and not a millisecond longer", () => {
    for (const s of [SPRING, SPRING_SOFT]) {
      const { ms: settle } = springLinear(s);
      expect(atRest(s.stiffness, s.damping, settle), `k=${s.stiffness} at ${settle} ms`).toBe(true);
      expect(atRest(s.stiffness, s.damping, settle - 1), `k=${s.stiffness} at ${settle - 1} ms`).toBe(false);
      expect(Number.isInteger(settle)).toBe(true);
    }
  });

  it("SPRING_CSS is a quick, overshoot-free curve: no visible bounce on a panel", () => {
    const p = points(SPRING_CSS.easing);
    for (let i = 1; i < p.length; i++) {
      expect(p[i], `point ${i}`).toBeGreaterThanOrEqual(p[i - 1]);
      expect(p[i], `point ${i}`).toBeLessThanOrEqual(1);
    }
    // Inside the interaction scale: no slower than a slow transition plus a beat.
    expect(SPRING_CSS.ms).toBeGreaterThan(DUR.base * 1000);
    expect(SPRING_CSS.ms).toBeLessThanOrEqual(500);
    expect(Math.max(...points(SPRING_SOFT_CSS.easing))).toBeLessThan(1.001);
  });

  it("keeps a bouncy spring's overshoot (linear() takes values past 1)", () => {
    const p = points(springLinear({ stiffness: 300, damping: 8 }).easing);
    expect(Math.max(...p)).toBeGreaterThan(1.2);
    expect(p[p.length - 1]).toBe(1);
  });

  it("is pure: same input, same string; samples sets the point count", () => {
    expect(springLinear(SPRING)).toEqual(SPRING_CSS);
    expect(springLinear(SPRING_SOFT)).toEqual(SPRING_SOFT_CSS);
    expect(points(springLinear(SPRING, 10).easing)).toHaveLength(11);
    // Never "-0" or an exponent in the CSS: every point is a plain decimal.
    expect(SPRING_CSS.easing).not.toMatch(/-0(?![.\d])|e-/);
  });
});

describe("the CSS custom properties are lib/motion's values", () => {
  it("--spring and --spring-ms are SPRING_CSS exactly", () => {
    const root = rootTokens();
    expect(cssVar(root, "--spring")).toBe(SPRING_CSS.easing);
    expect(cssVar(root, "--spring-ms")).toBe(`${SPRING_CSS.ms}ms`);
  });

  it("--dur-* are DUR, in ms", () => {
    const root = rootTokens();
    for (const k of ["instant", "fast", "base", "slow"] as const) {
      expect(cssVar(root, `--dur-${k}`), k).toBe(`${Math.round(DUR[k] * 1000)}ms`);
    }
  });

  it("--ease-out/in/inout are EASE's control points", () => {
    const root = rootTokens();
    const pairs = [
      ["--ease-out", EASE.out],
      ["--ease-in", EASE.in],
      ["--ease-inout", EASE.inOut],
    ] as const;
    for (const [name, e] of pairs) {
      const v = cssVar(root, name);
      expect(v, name).toMatch(/^cubic-bezier\(/);
      expect(nums(v!), name).toEqual([...e]);
    }
  });

  it("under reduce, travel durations and the spring collapse to 0 and instant stays", () => {
    const red = reducedTokens();
    for (const name of ["--dur-fast", "--dur-base", "--dur-slow", "--spring-ms"]) {
      expect(cssVar(red, name), name).toBe("0ms");
    }
    // DUR.instant is the opacity step the reduced forms themselves use.
    expect(cssVar(red, "--dur-instant")).toBeUndefined();
  });

  it("the z ladder in CSS is the Tailwind z-* scale", () => {
    const root = rootTokens();
    const z = (config.theme?.extend?.zIndex ?? {}) as Record<string, string>;
    expect(z).toEqual({
      content: "10",
      chrome: "40",
      player: "50",
      panel: "60",
      modal: "70",
      toast: "80",
      flight: "90",
    });
    for (const [name, value] of Object.entries(z)) {
      expect(cssVar(root, `--z-${name}`), name).toBe(value);
    }
  });
});

async function compile(content: string, input = "@tailwind utilities;"): Promise<string> {
  const result = await postcss([
    tailwind({ ...config, content: [{ raw: content, extension: "html" }] }),
  ]).process(input, { from: join(ROOT, "app/globals.css") });
  return result.css;
}

/** The declarations of the first rule for `selector` in compiled CSS. */
function rule(css: string, selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\:]/g, "\\$&");
  const m = css.match(new RegExp(`(?:^|\\n|\\})\\s*${esc}\\s*\\{([^}]*)\\}`));
  return m?.[1] ?? "";
}

describe("Tailwind tokens map to the CSS custom properties", () => {
  it("duration-* and ease-* read the vars; ease-out is EASE.out, not Tailwind's", async () => {
    const css = await compile(
      `<div class="duration-instant duration-fast duration-base duration-slow duration-spring ease-out ease-in ease-inout ease-spring ease-settle"></div>`,
    );
    expect(rule(css, ".duration-instant")).toContain("transition-duration: var(--dur-instant)");
    expect(rule(css, ".duration-fast")).toContain("transition-duration: var(--dur-fast)");
    expect(rule(css, ".duration-base")).toContain("transition-duration: var(--dur-base)");
    expect(rule(css, ".duration-slow")).toContain("transition-duration: var(--dur-slow)");
    expect(rule(css, ".duration-spring")).toContain("transition-duration: var(--spring-ms)");
    expect(rule(css, ".ease-out")).toContain("transition-timing-function: var(--ease-out)");
    expect(rule(css, ".ease-in")).toContain("transition-timing-function: var(--ease-in)");
    expect(rule(css, ".ease-inout")).toContain("transition-timing-function: var(--ease-inout)");
    expect(rule(css, ".ease-spring")).toContain("transition-timing-function: var(--spring)");
    // `settle` is kept for existing markup.
    expect(rule(css, ".ease-settle")).toContain("cubic-bezier(0.22, 1, 0.36, 1)");
  });

  it("z-content … z-flight emit", async () => {
    const css = await compile(
      `<div class="z-content z-chrome z-player z-panel z-modal z-toast z-flight"></div>`,
    );
    for (const [name, v] of Object.entries({ content: 10, chrome: 40, player: 50, panel: 60, modal: 70, toast: 80, flight: 90 })) {
      expect(rule(css, `.z-${name}`), name).toContain(`z-index: ${v}`);
    }
  });

  it("animate-pulse-glow is gone", async () => {
    const css = await compile(`<div class="animate-pulse-glow"></div>`);
    expect(css).not.toContain("pulse-glow");
    expect(JSON.stringify(config.theme?.extend?.animation ?? {})).not.toMatch(/pulse-?glow/i);
    expect(JSON.stringify(config.theme?.extend?.keyframes ?? {})).not.toMatch(/pulseGlow/);
  });
});

describe("press and ride: the shared CSS hooks", () => {
  let css = "";
  beforeAll(async () => {
    css = await compile(
      `<div class="press-key press-surface ride-bar"></div>`,
      readFileSync(join(ROOT, "app/globals.css"), "utf8"),
    );
  });

  it(".press-key goes 1 px down into its well with the keyed shadow, at instant", () => {
    const base = rule(css, ".press-key");
    expect(base).toContain("transition-duration: var(--dur-instant)");
    const down = css.match(/\.press-key:active\s*\{[^}]*\}/g)?.join("\n") ?? "";
    expect(down).toContain("translate: 0 1px");
    // @apply active:shadow-keyed resolves to the keyed (pressed) shadow.
    expect(down).toMatch(/inset 0 2px 5px/);
    // It must not write `transform`: that would wipe .ride-bar or Motion's.
    expect(down).not.toMatch(/(^|[\s;{])transform\s*:/);
  });

  it(".press-surface washes white at 6% while held, over 120 ms", () => {
    expect(rule(css, ".press-surface")).toContain("var(--dur-instant)");
    expect(rule(css, ".press-surface:active")).toMatch(/background-color: rgb\(255 255 255 \/ 0\.06\)/);
    expect(DUR.instant).toBe(0.12);
  });

  it(".ride-bar lifts by the player's height and glides at base, EASE.out", () => {
    const r = rule(css, ".ride-bar");
    expect(r).toContain("transform: translateY(calc(-1 * var(--player-h, 0px)))");
    expect(r).toContain("var(--dur-base)");
    expect(r).toContain("var(--ease-out)");
  });
});

describe("the calm stage left no loops behind", () => {
  it("the deleted keyframes and their classes are gone from globals.css", () => {
    for (const k of ["pulseGlow", "bubbleRise", "tileFloat", "rainbowPan", "artSheen", "auroraDrift"]) {
      expect(globals, k).not.toMatch(new RegExp(`@keyframes\\s+${k}\\b`));
      expect(globals, k).not.toMatch(new RegExp(`animation[^;]*\\b${k}\\b`));
    }
    for (const c of ["tile-float", "art-sheen", "aurora-blob", "pulsar-bubble"]) {
      expect(globals, c).not.toMatch(new RegExp(`\\.${c}\\b`));
    }
  });

  it("the search bezel holds the old pan's rest frame, not the whole six-stop band", () => {
    // Without the 300% size the ring shows grey, white, yellow, orange and
    // blue all at once: the rainbow an earlier pass removed. Parked at 0 it is
    // the brushed-metal third the pan used to rest on.
    const r = globals.match(/\.search-rainbow\s*\{([^}]*)\}/)?.[1];
    expect(r, ".search-rainbow").toBeDefined();
    expect(r).toMatch(/background-size:\s*300% 100%/);
    expect(r).toMatch(/background-position:\s*0%/);
    expect(r).not.toMatch(/(^|[\s;{])animation/);
  });

  it(".glass* is the opaque deck at 95%, with no backdrop filter", () => {
    for (const c of [".glass", ".glass-sm", ".glass-lg"]) {
      const m = globals.match(new RegExp(`${c.replace(".", "\\.")}\\s*[,{][^}]*\\}`));
      expect(m, c).not.toBeNull();
      expect(m![0], c).not.toMatch(/backdrop-filter/);
      expect(m![0], c).toContain("rgb(var(--deck-900-rgb) / 0.95)");
    }
  });
});

describe("swap: the now-playing title", () => {
  type Resolver = (custom: unknown, current: object, velocity: object) => TargetAndTransition;
  const at = (v: Variant | undefined, custom?: unknown): TargetAndTransition | undefined =>
    typeof v === "function" ? (v as unknown as Resolver)(custom, {}, {}) : (v as TargetAndTransition | undefined);

  it("next: out to −12, in from +12; previous mirrors it", () => {
    const next = swap(false, 1);
    expect(at(next.hidden)).toMatchObject({ opacity: 0, x: 12 });
    expect(at(next.show)).toMatchObject({ opacity: 1, x: 0 });
    expect(at(next.exit)).toMatchObject({ opacity: 0, x: -12 });

    const prev = swap(false, -1);
    expect(at(prev.hidden)).toMatchObject({ x: -12 });
    expect(at(prev.exit)).toMatchObject({ x: 12 });
  });

  it("a jump or auto-advance crossfades in place", () => {
    const jump = swap(false, 0);
    expect(Object.is(at(jump.hidden)?.x, 0)).toBe(true);
    expect(Object.is(at(jump.exit)?.x, 0)).toBe(true);
    expect(at(jump.hidden)?.opacity).toBe(0);
  });

  it("leaves at fast / EASE.in and arrives at base / EASE.out", () => {
    const s = swap(false, 1);
    expect(at(s.show)?.transition).toMatchObject({ duration: DUR.base, ease: EASE.out });
    expect(at(s.exit)?.transition).toMatchObject({ duration: DUR.fast, ease: EASE.in });
  });

  it("Motion's custom direction wins, so an exiting title leaves the right way", () => {
    // Rendered on a "next", then the following press is "previous".
    const s = swap(false, 1);
    expect(at(s.exit, -1)).toMatchObject({ x: 12 });
    expect(at(s.hidden, -1)).toMatchObject({ x: -12 });
    expect(at(s.hidden, 0)).toMatchObject({ x: 0 });
    // Anything that isn't a direction falls back to `dir`.
    expect(at(s.hidden, "nope")).toMatchObject({ x: 12 });
    expect(at(s.hidden, undefined)).toMatchObject({ x: 12 });
  });

  it("under reduce, an opacity change at DUR.instant whatever the direction", () => {
    for (const d of [-1, 0, 1] as const) {
      const r = swap(true, d);
      for (const k of ["hidden", "show", "exit"] as const) {
        expect(moves(r[k]), `${d} ${k}`).toBe(false);
        expect(typeof r[k], `${d} ${k}`).toBe("object");
      }
      expect(target(r.hidden)?.opacity).toBe(0);
      expect(target(r.show)).toMatchObject({ opacity: 1, transition: { duration: DUR.instant } });
      expect(target(r.exit)).toMatchObject({ opacity: 0, transition: { duration: DUR.instant } });
    }
  });
});
