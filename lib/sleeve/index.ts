/**
 * A sleeve for a record that has none.
 *
 * Every record Pulsar couldn't find a cover for used to be the same cream
 * cassette card, so a page of them looked like a page of errors. Each gets a
 * sleeve of its own now: one of a dozen pictures, in one of sixteen sets of
 * inks, with its title set in one of three ways. The same record always gets
 * the same one, on every page and every visit.
 */
import { INKS, inksFor, type Inks, type InkName } from "./palettes";
import { canvasPen, PICTURES, PICTURE_NAMES, STILL, svgPen, type Live, type Picture } from "./art";

export type Setting = "wide" | "narrow" | "swiss" | "poster";

export interface Sleeve {
  seed: number;
  name: InkName;
  ink: Inks;
  picture: Picture | null;
  /** Where the words go; the picture has the rest. */
  words: "top" | "bottom";
  setting: Setting;
  /** Title size, in hundredths of the sleeve's width. */
  size: number;
  /** How many times a poster prints its title. */
  prints: number;
  /** SVG markup for a 1000 × 1000 viewBox. */
  art: string;
}

/** FNV-1a: small, and spreads neighbours like "Vol. 1" and "Vol. 2" apart. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}
/** mulberry32: a repeatable sequence from one number. */
export function sequence(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Share of the sleeve kept for the words. Tiles only fill the rest in whole rows at a third. */
const wordsFor = (p: Picture) => (p === "tiles" ? 1 / 3 : 0.32);

/** Roughly how wide a line of Archivo sets, in ems at normal width. Close enough to size a title by. */
function ems(text: string): number {
  let w = 0;
  for (const c of text) w += /[ijl.,'’!|:;]/.test(c) ? 0.3 : /[frt()\-]/.test(c) ? 0.38 : c === " " ? 0.24 : /[mwMW@]/.test(c) ? 0.92 : /[A-Z&]/.test(c) ? 0.69 : 0.58;
  return w;
}
const STRETCH: Record<Setting, number> = { wide: 1.17, narrow: 0.76, swiss: 1, poster: 0.86 };
const LARGEST: Record<Setting, number> = { wide: 12.5, narrow: 18.5, swiss: 6.6, poster: 46 };

/** The largest a title can be set, in % of the sleeve, before its longest word or its lines run out of room. */
function fit(title: string, setting: Setting): number {
  const k = STRETCH[setting];
  const words = title.split(/\s+/).filter(Boolean);
  const room = setting === "swiss" ? 43 : 87;
  const longest = setting === "poster" ? ems(title) : Math.max(0.3, ...words.map(ems));
  let size = Math.min(LARGEST[setting], (setting === "poster" ? 89 : room) / (longest * k));
  if (setting === "poster") return Math.round(size * 10) / 10;
  const lines = () => {
    let count = 1;
    let at = 0;
    for (const w of words) {
      const len = ems(w) * k * size;
      const gap = at ? 0.24 * k * size : 0;
      if (at && at + gap + len > room) {
        count++;
        at = len;
      } else at += gap + len;
    }
    return count;
  };
  while (size > 4.4 && lines() * size * (setting === "swiss" ? 1.04 : 0.95) > 17.4) size -= 0.25;
  return Math.round(size * 10) / 10;
}

const cache = new Map<string, Sleeve>();

export function sleeveFor(artist: string, title: string, genre?: string | null): Sleeve {
  const names = inksFor(genre);
  const record = `${artist}|${title}`.toLowerCase();
  // Kept by what decides it, so it never depends on who asked first.
  const key = `${record}|${names.join()}`;
  const had = cache.get(key);
  if (had) return had;
  const seed = hash(record);
  const rnd = sequence(seed);
  const name = names[Math.floor(rnd() * names.length)];
  const ink = INKS[name];
  // Short titles can be the picture.
  const poster = title.length <= 9 && !/\s/.test(title.trim()) ? rnd() < 0.45 : title.length <= 14 && rnd() < 0.16;
  const picture = poster ? null : PICTURE_NAMES[Math.floor(rnd() * PICTURE_NAMES.length)];
  const words = rnd() < 0.62 ? "top" : "bottom";
  const setting: Setting = poster ? "poster" : (["wide", "wide", "narrow", "swiss"] as const)[Math.floor(rnd() * 4)];
  let art = "";
  if (picture) {
    const h = Math.round(1000 * (1 - wordsFor(picture)));
    const y = words === "top" ? 1000 - h : 0;
    const { pen, markup } = svgPen(`sl${seed.toString(36)}`);
    PICTURES[picture](pen, { h, ink, rnd: sequence(seed + 1), open: words === "top" ? 1 : -1, live: STILL });
    // A nested <svg> clips to its own box.
    art = `<svg y="${y}" width="1000" height="${h}" viewBox="0 0 1000 ${h}">${markup()}</svg>`;
  }
  const size = fit(title, setting);
  const prints = Math.min(6, Math.max(2, Math.floor(89 / (size * 0.76))));
  const sleeve: Sleeve = { seed, name, ink, picture, words, setting, size, prints, art };
  // A long session scrolls past thousands of records.
  if (cache.size > 400) cache.delete(cache.keys().next().value!);
  cache.set(key, sleeve);
  return sleeve;
}

/** The sleeve without its words, as a standalone picture for a canvas or a texture. */
export function sleeveImage(s: Sleeve): string {
  const h = s.picture ? Math.round(1000 * (1 - wordsFor(s.picture))) : 1000;
  const y = s.words === "top" ? 1000 - h : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="700" viewBox="${(1000 - h) / 2} ${y} ${h} ${h}"><path fill="${s.ink.stock}" d="M0 0h1000v1000H0z"/>${s.art}</svg>`;
}

/**
 * The same sleeve, moving, painted over a whole canvas of any shape. Poster
 * sleeves, whose picture is their title, get a picture for the occasion.
 */
export function paintSleeve(ctx: CanvasRenderingContext2D, s: Sleeve, width: number, height: number, live: Live) {
  const picture = s.picture ?? PICTURE_NAMES[s.seed % PICTURE_NAMES.length];
  const k = width / 1000;
  ctx.save();
  ctx.scale(k, k);
  ctx.fillStyle = s.ink.stock;
  ctx.fillRect(0, 0, 1000, height / k + 1);
  PICTURES[picture](canvasPen(ctx), { h: height / k, ink: s.ink, rnd: sequence(s.seed + 1), open: s.words === "top" ? 1 : -1, live });
  ctx.restore();
}
export type { Live } from "./art";
