/**
 * The pictures: thirteen ways to fill a sleeve with shapes, in the manner of
 * jackets printed in three inks because three was what the budget ran to.
 *
 * Each is drawn with a pen into a box 1000 wide and `h` tall. One pen writes
 * SVG, for the page; the other paints a canvas, where the same picture can
 * move: give it a time and it turns, slides or winds, and stands exactly where
 * the printed one does at time zero. A record's sleeve in the grid and the
 * full-screen one that plays in Clips are the same drawing.
 */
import type { Inks } from "./palettes";

export interface Pen {
  /** A filled path, in SVG's path language. */
  fill(d: string, colour: string): void;
  line(d: string, colour: string, width: number, round?: boolean): void;
  disc(x: number, y: number, r: number, colour: string): void;
  rect(x: number, y: number, w: number, h: number, colour: string): void;
  /** Draw inside: moved, turned (degrees) and scaled. */
  at(x: number, y: number, turn: number, scale: number | [number, number], inside: () => void): void;
  /** Inks that mix where they cross. */
  mixing(dark: boolean, inside: () => void): void;
  /** A slat shaded from one ink to another, top to bottom. */
  shade(x: number, y: number, w: number, h: number, from: string, to: string): void;
}

export interface Live {
  /** Seconds. */
  t: number;
  /** Loudness now, 0 to 1. Zero when it can't be heard, and the picture simply glides. */
  level: number;
  /** The spectrum in a few bands, 0 to 1, low to high; empty when there is none. */
  bands: readonly number[];
}
export const STILL: Live = { t: 0, level: 0, bands: [] };

export interface Brush {
  h: number;
  ink: Inks;
  /** 0 to 1, the next number in this record's own sequence. */
  rnd: () => number;
  /** Which edge is the sleeve's own, so a picture may run off it: 1 the bottom, -1 the top. The other has words past it. */
  open: 1 | -1;
  live: Live;
}

const n = (x: number) => String(Math.round(x * 10) / 10);
const pick = <T>(rnd: () => number, list: readonly T[]): T => list[Math.floor(rnd() * list.length) % list.length];
const between = (rnd: () => number, lo: number, hi: number) => lo + rnd() * (hi - lo);
const TAU = Math.PI * 2;
/** Pictures are composed for a square or a wide box; in a tall one they keep to a square's size. */
const across = (h: number) => Math.min(h, 1000);

export const hexToRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export function mix(x: string, y: string, t: number): string {
  const [p, q] = [hexToRgb(x), hexToRgb(y)];
  return "#" + p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

function arcPath(cx: number, cy: number, r: number, from: number, to: number): string {
  const p = (t: number) => `${n(cx + r * Math.cos(t))} ${n(cy + r * Math.sin(t))}`;
  return `M${p(from)}A${n(r)} ${n(r)} 0 ${Math.abs(to - from) > Math.PI ? 1 : 0} 1 ${p(to)}`;
}

/** Swiss arcs: rings that gain weight as they leave a centre, each cut short. */
function arcs(pen: Pen, { h, ink, rnd, open, live }: Brush) {
  const cx = pick(rnd, [260, 500, 740]);
  // The outermost ring just clears the words, and runs off the other three edges.
  const reach = 640;
  const tall = h > 1000;
  const cy = tall ? h * 0.46 : open === 1 ? reach * 0.86 : h - reach * 0.86;
  const spin = open === 1 ? Math.PI * between(rnd, 0.9, 1.3) : Math.PI * between(rnd, -0.1, 0.3);
  let r = 40;
  let w = 20;
  const colours = [ink.a, ink.b, ink.a, ink.c, ink.a, ink.b, ink.c, ink.a];
  for (let i = 0; i < (tall ? 8 : 6); i++) {
    const dir = i % 2 ? 1 : -1;
    const from = spin + dir * between(rnd, 0.15, 0.9) + live.t * dir * (0.5 - i * 0.045);
    pen.line(arcPath(cx, cy, r + w / 2, from, from + between(rnd, 2.1, 3.9)), colours[i], w * (1 + live.level * 0.12));
    r += w + w * 0.5;
    w *= 1.42;
  }
  pen.disc(cx, cy, 22 * (1 + live.level * 0.8), ink.b);
}

/** Supergraphic: stripes that come in from one side and turn out of the other. */
function ribbon(pen: Pen, { h, ink, rnd, live }: Brush) {
  const w = between(rnd, 62, 84);
  const R = w * 4 + between(rnd, 60, 150);
  const cx = between(rnd, 240, 380) + Math.sin(live.t * 0.5) * 46;
  const cy = h * (h > 1000 ? 0.2 : 0.14) + R + Math.sin(live.t * 0.37) * 26;
  const x2 = cx + R + between(rnd, 40, 90);
  const flip = rnd() >= 0.5;
  // It climbs as often as it falls, and any of the inks can lead.
  const climbs = rnd() < 0.5;
  const [first, then, last] = pick(rnd, [[ink.a, ink.c, ink.b], [ink.b, ink.a, ink.c], [ink.c, ink.b, ink.a]] as const);
  const order = [first, then, last, mix(first, last, 0.5)];
  // Every stripe turns out on the same level, so they keep their width round the bend.
  const widest = x2 - (cx + R - w * 3.5);
  const y2 = Math.max(cy + 20, h - widest - w * (h > 1000 ? 6 : 0.9) + (Math.sin(live.t * 0.6 + 1) - Math.sin(1)) * 24);
  pen.at(flip ? 1000 : 0, climbs ? h : 0, 0, [flip ? -1 : 1, climbs ? -1 : 1], () => {
    order.forEach((c, i) => {
      const r = R - w * (i + 0.5);
      const r2 = x2 - (cx + r);
      pen.line(`M-60 ${n(cy - r)}H${n(cx)}A${n(r)} ${n(r)} 0 0 1 ${n(cx + r)} ${n(cy)}V${n(y2)}A${n(r2)} ${n(r2)} 0 0 0 ${n(x2)} ${n(y2 + r2)}H1060`, c, w + 1.5);
    });
  });
}

/** Slats that turn from one ink to another, every other one the wrong way round. */
function blinds(pen: Pen, { h, ink, rnd, live }: Brush) {
  const count = pick(rnd, [6, 8, 10]);
  const w = 1000 / count;
  const [x, y] = pick(rnd, [[ink.a, ink.b], [ink.c, ink.a], [ink.b, ink.c]] as const);
  for (let i = 0; i < count; i++) {
    // Each slat turns a beat after the one before it.
    const k = 0.5 - 0.5 * Math.cos(Math.max(0, live.t * 0.9 - i * 0.22));
    const [top, foot] = i % 2 ? [x, y] : [y, x];
    pen.shade(i * w, 0, w + 1, h, mix(top, foot, k), mix(foot, top, k));
  }
  const r = across(h) * between(rnd, 0.2, 0.28);
  if (rnd() < 0.6) pen.disc(pick(rnd, [w * 2, 500, 1000 - w * 2]), h * between(rnd, 0.4, 0.6) + Math.sin(live.t * 0.45) * h * 0.06, r * (1 + live.level * 0.16), ink.stock);
}

/** A wave passing through a sheet of dots. */
function halftone(pen: Pen, { h, ink, rnd, live }: Brush) {
  const step = 1000 / 13;
  const fx = between(rnd, 0.004, 0.009);
  const fy = between(rnd, 0.004, 0.009);
  const p = rnd() * 6 - live.t * 1.1;
  const levels = new Map<number, string>();
  const fine = live.t > 0 ? 14 : 7;
  for (let y = step / 2; y < h; y += step)
    for (let x = step / 2; x < 1000; x += step) {
      const v = Math.min(1, 0.5 + 0.5 * Math.sin(x * fx + Math.sin(y * fy + live.t * 0.35) * 2.2 + p) + live.level * 0.2);
      const k = Math.round((1 / 7 + (v * 6) / 7) * fine);
      levels.set(k, (levels.get(k) ?? "") + `M${n(x)} ${n(y)}h0`);
    }
  for (const [k, d] of levels) {
    const v = k / fine;
    pen.line(d, v > 0.78 ? ink.a : v > 0.42 ? mix(ink.a, ink.b, 0.35) : ink.b, (0.12 + v * 0.86) * step, true);
  }
}

/** Quarter-circle tiles, laid by a tiler with four colours and no plan. */
function tiles(pen: Pen, { h, ink, rnd, live }: Brush) {
  const cols = pick(rnd, [3, 3, 6]);
  const s = 1000 / cols;
  const colours = [ink.a, ink.b, ink.c, ink.stock];
  let last = "";
  const q = (r: number) => `M0 0H${n(r)}A${n(r)} ${n(r)} 0 0 1 0 ${n(r)}z`;
  let i = 0;
  for (let y = 0; y < h - 1; y += s)
    for (let x = 0; x < 1000 - 1; x += s, i++) {
      const back = pick(rnd, colours.filter((c) => c !== last));
      const front = pick(rnd, colours.filter((c) => c !== back));
      const inner = pick(rnd, colours.filter((c) => c !== front));
      last = back;
      const turn = Math.floor(rnd() * 4) * 90;
      const both = rnd() < 0.55;
      // Now and then one of them turns a quarter, and stays there a while.
      const beat = live.t * 0.55 + ((i * 7) % 11) / 11;
      const whole = Math.floor(beat);
      const part = Math.min(1, (beat - whole) * 4);
      const more = live.t > 0 ? (whole + part * part * (3 - 2 * part)) * 90 : 0;
      pen.rect(x, y, s + 1, s + 1, back);
      pen.at(x + s / 2, y + s / 2, turn + more, 1, () =>
        pen.at(-s / 2, -s / 2, 0, 1, () => {
          pen.fill(q(s), front);
          if (both) pen.fill(q(s / 2), inner);
        })
      );
    }
}

/** A disc cut across and slid apart. */
function slices(pen: Pen, { h, ink, rnd, live }: Brush) {
  const R = across(h) * 0.43;
  const cy = h / 2;
  const count = pick(rnd, [4, 5, 7]);
  const colours = [ink.a, ink.a, ink.b, ink.c];
  let dir = rnd() < 0.5 ? 1 : -1;
  for (let i = 0; i < count; i++) {
    const y1 = -R + (2 * R * i) / count + (i ? 3 : 0);
    const y2 = -R + (2 * R * (i + 1)) / count - (i < count - 1 ? 3 : 0);
    const x1 = Math.sqrt(Math.max(0, R * R - y1 * y1));
    const x2 = Math.sqrt(Math.max(0, R * R - y2 * y2));
    const slid = dir * between(rnd, 20, 170);
    const dx = 500 + slid * Math.cos(live.t * (0.55 + i * 0.05)) * (1 + live.level * 0.5);
    dir = -dir;
    pen.fill(
      `M${n(dx - x1)} ${n(cy + y1)}A${n(R)} ${n(R)} 0 0 0 ${n(dx - x2)} ${n(cy + y2)}H${n(dx + x2)}A${n(R)} ${n(R)} 0 0 0 ${n(dx + x1)} ${n(cy + y1)}z`,
      pick(rnd, colours)
    );
  }
}

/** Big transparent inks, printed one over another. */
function overprint(pen: Pen, { h, ink, rnd, live }: Brush) {
  const dark = hexToRgb(ink.stock).reduce((x, y) => x + y) < 380;
  const m = across(h);
  const r = m * between(rnd, 0.3, 0.33) * (1 + live.level * 0.14) * (h > 1000 ? 1.25 : 1);
  const spin = rnd() * Math.PI + live.t * 0.32;
  const d = r * between(rnd, 0.42, 0.5) * (1 + 0.22 * Math.sin(live.t * 0.5));
  pen.mixing(dark, () => {
    [ink.a, ink.c, ink.b].forEach((c, i) => {
      const a = spin + (i * TAU) / 3;
      pen.disc(500 + Math.cos(a) * d * 1.5, h / 2 + Math.sin(a) * d * (h > 1000 ? 1.4 : 0.82), r, dark ? mix(c, "#000000", 0.12) : c);
    });
  });
}

/** The sound itself, as bars either side of a line. */
function waveform(pen: Pen, { h, ink, rnd, live }: Brush) {
  const count = pick(rnd, [15, 19, 23]);
  const pitch = 880 / count;
  const peak = between(rnd, 0.35, 0.65);
  let main = "";
  let lit = "";
  const from = Math.floor(rnd() * count * 0.6);
  const run = Math.floor(from + live.t * 5) % count;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const env = Math.exp(-((t - peak) ** 2) / 0.09);
    let k = 0.12 + 0.88 * env * between(rnd, 0.45, 1);
    if (live.bands.length) k = 0.08 + 0.92 * (live.bands[Math.floor(Math.abs(t - 0.5) * 2 * (live.bands.length - 1))] ?? 0) * (0.75 + 0.25 * env);
    else if (live.t > 0) k *= 1 + 0.2 * (Math.sin(live.t * 2.1 + i * 0.7) - Math.sin(i * 0.7));
    const amp = across(h) * 0.4 * k;
    const seg = `M${n(60 + pitch * (i + 0.5))} ${n(h / 2 - amp)}v${n(amp * 2)}`;
    if ((i - run + count) % count < 4) lit += seg;
    else main += seg;
  }
  pen.line(main, ink.a, pitch * 0.62, true);
  pen.line(lit, ink.b, pitch * 0.62, true);
}

/** Hills behind hills. */
function dunes(pen: Pen, { h, ink, rnd, live }: Brush) {
  pen.rect(0, 0, 1000, h, mix(ink.stock, ink.c, 0.85));
  const m = across(h);
  pen.disc(between(rnd, 220, 780), h * between(rnd, 0.26, 0.4) - Math.sin(live.t * 0.12) * h * 0.03, m * between(rnd, 0.13, 0.2) * (1 + live.level * 0.1), ink.a);
  const layers = 5;
  for (let i = 0; i < layers; i++) {
    const base = h * (0.42 + i * 0.125);
    const amp = m * between(rnd, 0.05, 0.12);
    const p = rnd() * 6.28 + live.t * (0.16 + i * 0.09);
    const f = between(rnd, 0.8, 1.7);
    let d = `M0 ${n(h)}V${n(base + Math.sin(p) * amp)}`;
    // Cubic pieces through a sine, tangent to it.
    const steps = 5;
    const at = (j: number) => {
      const x = (j / steps) * 1000;
      const a = p + (j / steps) * TAU * f;
      return [x, base + Math.sin(a) * amp, (Math.cos(a) * amp * TAU * f) / 1000] as const;
    };
    for (let k = 1; k <= steps; k++) {
      const [x0, y0, s0] = at(k - 1);
      const [x1, y1, s1] = at(k);
      const t = (x1 - x0) / 3;
      d += `C${n(x0 + t)} ${n(y0 + s0 * t)} ${n(x1 - t)} ${n(y1 - s1 * t)} ${n(x1)} ${n(y1)}`;
    }
    pen.fill(`${d}V${n(h)}z`, mix(ink.a, ink.b, (i + 0.6) / layers));
  }
}

/** A tape seen from much too close. */
function reels(pen: Pen, { h, ink, rnd, live }: Brush) {
  const tall = h > 1000;
  const r = tall ? 520 : h * 0.44;
  const full = between(rnd, 0.62, 0.98);
  const one = (x: number, y: number, wound: number) => {
    const spin = rnd() * 60 - (live.t * 62) / Math.max(0.5, wound);
    pen.at(x, y, 0, 1, () => {
      pen.disc(0, 0, r * wound, ink.b);
      pen.disc(0, 0, r * wound * 0.86, mix(ink.b, ink.a, 0.16));
      pen.disc(0, 0, r * 0.46, ink.a);
      pen.disc(0, 0, r * 0.33, ink.stock);
      pen.disc(0, 0, r * 0.31, ink.b);
      for (let i = 0; i < 6; i++) pen.at(0, 0, spin + i * 60, 1, () => pen.rect(-17, -r * 0.33, 34, r * 0.13, ink.stock));
    });
  };
  if (tall) {
    // Stood on end, one above the other.
    pen.rect(500 - r * 0.055, 0, r * 0.11, h, ink.c);
    one(between(rnd, 440, 560), h * 0.24, full);
    one(between(rnd, 440, 560), h * 0.72, 1.6 - full);
    return;
  }
  pen.rect(0, h * 0.5 - r * 0.055, 1000, r * 0.11, ink.c);
  one(between(rnd, 200, 250), h * 0.5, full);
  one(between(rnd, 750, 800), h * 0.5, 1.6 - full);
}

/** One fat line that can't decide. */
function noodle(pen: Pen, { h, ink, rnd, live }: Brush) {
  const rows = pick(rnd, [2, 3, 3, 4]) + (h > 1000 ? 1 : 0);
  const w = (h / rows) * between(rnd, 0.42, 0.62);
  const gap = (h - w * 0.4) / rows;
  const left = between(rnd, 130, 330);
  const right = between(rnd, 690, 870);
  const r = gap / 2;
  let y = gap * 0.5 + w * 0.2;
  let d = `M-120 ${n(y)}`;
  for (let i = 0; i < rows; i++) {
    const even = i % 2 === 0;
    const end = i === rows - 1;
    const sway = (Math.sin(live.t * 0.8 + i * 1.9) - Math.sin(i * 1.9)) * 62;
    d += `H${n(end ? (even ? 1120 : -120) : (even ? right - r * 0.4 : left + r * 0.4) + sway)}`;
    if (end) break;
    d += `a${n(r)} ${n(r)} 0 0 ${even ? 1 : 0} 0 ${n(gap)}`;
    y += gap;
  }
  const inks = pick(rnd, [[ink.b, ink.a, ink.c], [ink.a, ink.c, ink.b], [ink.c, ink.b, ink.a]] as const);
  const flip = rnd() >= 0.5;
  pen.at(flip ? 1000 : 0, 0, 0, [flip ? -1 : 1, 1], () => {
    pen.line(d, inks[0], w);
    pen.line(d, inks[1], w * (0.62 + live.level * 0.12));
    pen.line(d, inks[2], w * (0.2 + live.level * 0.12));
  });
}

/** A checkerboard with something pushing up from behind it. */
function checker(pen: Pen, { h, ink, rnd, live }: Brush) {
  const cells = 12;
  const s = 1000 / cells;
  const m = across(h);
  const cx = between(rnd, 380, 620) + Math.sin(live.t * 0.6) * 170;
  const cy = h * between(rnd, 0.42, 0.58) + Math.sin(live.t * 0.43) * h * 0.16;
  const R = m * between(rnd, 0.42, 0.5) * (1 + live.level * 0.16);
  const push = (x: number, y: number) => {
    const dx = x - cx;
    const dy = y - cy;
    const d = Math.hypot(dx, dy) / R;
    if (d >= 1 || d === 0) return `${n(x)} ${n(y)}`;
    const k = Math.sin((d * Math.PI) / 2) / d;
    return `${n(cx + dx * k)} ${n(cy + dy * k)}`;
  };
  let dark = "";
  const lit = new Map<number, string>();
  for (let j = 0; j * s < h; j++)
    for (let i = 0; i < cells; i++) {
      if ((i + j) % 2) continue;
      const [x, y] = [i * s, j * s];
      // Lit where it is pushed out furthest, in steps so nothing pops as it moves.
      const near = 1 - Math.hypot(x + s / 2 - cx, y + s / 2 - cy) / R;
      const k = live.t > 0 ? Math.round(Math.min(1, Math.max(0, (near - 0.3) * 6)) * 6) : near > 0.38 ? 6 : 0;
      const edge = [0, 0.5].map((t) => push(x + s * t, y)).concat([0, 0.5].map((t) => push(x + s, y + s * t)), [1, 0.5].map((t) => push(x + s * t, y + s)), [1, 0.5].map((t) => push(x, y + s * t)));
      const d = `M${edge.join("L")}z`;
      if (k) lit.set(k, (lit.get(k) ?? "") + d);
      else dark += d;
    }
  pen.rect(0, 0, 1000, h, ink.c);
  pen.fill(dark, ink.b);
  for (const [k, d] of lit) pen.fill(d, k === 6 ? ink.a : mix(ink.b, ink.a, k / 6));
}

/** Petals, turned round a centre, twice. */
function petals(pen: Pen, { h, ink, rnd, live }: Brush) {
  const count = pick(rnd, [8, 10, 12]);
  const R = across(h) * 0.46;
  const ring = (r: number, w: number, fill: string, turn: number) => {
    const d = `M0 0C${n(w)} ${n(-r * 0.36)} ${n(w)} ${n(-r * 0.86)} 0 ${n(-r)}C${n(-w)} ${n(-r * 0.86)} ${n(-w)} ${n(-r * 0.36)} 0 0z`;
    for (let i = 0; i < count; i++) pen.at(0, 0, turn + (i * 360) / count, 1, () => pen.fill(d, fill));
  };
  const w = (R * 2.35) / count;
  const one = (x: number, y: number, dir: 1 | -1) =>
    pen.at(x, y, 0, 1, () => {
      ring(R * (1 + live.level * 0.06), w, ink.a, live.t * 9 * dir);
      ring(R * 0.68 * (1 + live.level * 0.12), w * 0.72, ink.c, 180 / count - live.t * 14 * dir);
      pen.disc(0, 0, R * 0.17 * (1 + live.level * 0.3), ink.b);
    });
  // One in the middle and its neighbours half off the sides, like a printed cloth.
  const rows = h > 1000 ? [h / 2 - R * 2.06, h / 2, h / 2 + R * 2.06] : [h / 2];
  for (const y of rows) {
    one(500, y, 1);
    one(500 - R * 2.06, y, -1);
    one(500 + R * 2.06, y, -1);
  }
}

export const PICTURES = { arcs, ribbon, blinds, halftone, tiles, slices, overprint, waveform, dunes, reels, noodle, checker, petals } as const;
export type Picture = keyof typeof PICTURES;
export const PICTURE_NAMES = Object.keys(PICTURES) as Picture[];

/** A pen that writes SVG. `id` keeps its gradients apart from another sleeve's. */
export function svgPen(id: string): { pen: Pen; markup: () => string } {
  let out = "";
  let shades = 0;
  const pen: Pen = {
    fill: (d, c) => void (out += `<path fill="${c}" d="${d}"/>`),
    line: (d, c, w, round) => void (out += `<path fill="none" stroke="${c}" stroke-width="${n(w)}"${round ? ` stroke-linecap="round"` : ""} d="${d}"/>`),
    disc: (x, y, r, c) => void (out += `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${c}"/>`),
    rect: (x, y, w, h, c) => void (out += `<path fill="${c}" d="M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z"/>`),
    at(x, y, turn, scale, inside) {
      const [sx, sy] = Array.isArray(scale) ? scale : [scale, scale];
      const parts = [x || y ? `translate(${n(x)} ${n(y)})` : "", turn ? `rotate(${n(turn)})` : "", sx !== 1 || sy !== 1 ? `scale(${sx} ${sy})` : ""].join("");
      out += parts ? `<g transform="${parts}">` : "<g>";
      inside();
      out += "</g>";
    },
    mixing(dark, inside) {
      const before = out;
      out = "";
      inside();
      out = before + out.replace(/<circle /g, `<circle style="mix-blend-mode:${dark ? "screen" : "multiply"}" `);
    },
    shade(x, y, w, h, from, to) {
      const k = `${id}${shades++}`;
      out += `<linearGradient id="${k}" x2="0" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;
      pen.rect(x, y, w, h, `url(#${k})`);
    },
  };
  return { pen, markup: () => out };
}

/** A pen that paints on a canvas already scaled so a unit is a unit. */
export function canvasPen(ctx: CanvasRenderingContext2D): Pen {
  const pen: Pen = {
    fill(d, c) {
      ctx.fillStyle = c;
      ctx.fill(new Path2D(d));
    },
    line(d, c, w, round) {
      ctx.strokeStyle = c;
      ctx.lineWidth = w;
      ctx.lineCap = round ? "round" : "butt";
      ctx.stroke(new Path2D(d));
    },
    disc(x, y, r, c) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0, r), 0, TAU);
      ctx.fill();
    },
    rect(x, y, w, h, c) {
      ctx.fillStyle = c;
      ctx.fillRect(x, y, w, h);
    },
    at(x, y, turn, scale, inside) {
      const [sx, sy] = Array.isArray(scale) ? scale : [scale, scale];
      ctx.save();
      ctx.translate(x, y);
      if (turn) ctx.rotate((turn * Math.PI) / 180);
      if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
      inside();
      ctx.restore();
    },
    mixing(dark, inside) {
      ctx.save();
      ctx.globalCompositeOperation = dark ? "screen" : "multiply";
      inside();
      ctx.restore();
    },
    shade(x, y, w, h, from, to) {
      const g = ctx.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, from);
      g.addColorStop(1, to);
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
    },
  };
  return pen;
}
