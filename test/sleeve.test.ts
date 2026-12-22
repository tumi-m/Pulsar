import { describe, expect, it } from "vitest";
import { INKS, inksFor } from "@/lib/sleeve/palettes";
import { PICTURES, PICTURE_NAMES, STILL, svgPen } from "@/lib/sleeve/art";
import { sequence, sleeveFor, sleeveImage } from "@/lib/sleeve";

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe("sleeve inks", () => {
  it.each(Object.entries(INKS))("%s: type reads on the stock", (_, ink) => {
    expect(contrast(ink.type, ink.stock)).toBeGreaterThanOrEqual(4.5);
  });
  it("offers several for every genre, and all of them for none", () => {
    for (const g of ["Jazz", "Hip-Hop", "Amapiano", "Rock", "Soul / R&B", "Pop"]) expect(inksFor(g).length).toBeGreaterThanOrEqual(5);
    expect(inksFor(null).length).toBe(Object.keys(INKS).length);
  });
});

describe("sleeveFor", () => {
  it("prints the same sleeve for the same record, whatever the case", () => {
    expect(sleeveFor("Burial", "Untrue")).toEqual(sleeveFor("BURIAL", "untrue"));
  });
  it("prints different ones along a shelf", () => {
    const shelf = Array.from({ length: 60 }, (_, i) => sleeveFor("Someone", `Record number ${i}`));
    expect(new Set(shelf.map((s) => `${s.name}/${s.picture}`)).size).toBeGreaterThan(40);
    expect(new Set(shelf.map((s) => s.picture)).size).toBeGreaterThan(9);
  });
  it("shrinks a title until its longest word fits", () => {
    for (const t of ["Supercalifragilisticexpialidocious", "I", "Selected Ambient Works Volume Two (Expanded Edition)", "爆発", ""]) {
      const s = sleeveFor("X", t);
      expect(s.size).toBeGreaterThan(2);
      expect(s.size).toBeLessThanOrEqual(46);
    }
  });
});

describe("the pictures", () => {
  const draw = (name: (typeof PICTURE_NAMES)[number], seed: number, h: number, live = STILL) => {
    const { pen, markup } = svgPen("t");
    PICTURES[name](pen, { h, ink: INKS.coral, rnd: sequence(seed), open: seed % 2 ? 1 : -1, live });
    return markup();
  };
  it.each(PICTURE_NAMES)("%s draws only finite numbers, square or full screen, still or moving", (name) => {
    for (let seed = 1; seed < 12; seed++)
      for (const h of [680, 2164])
        for (const t of [0, 0.4, 97]) {
          const art = draw(name, seed, h, { t, level: t ? 0.7 : 0, bands: t > 1 ? [1, 0.5, 0] : [] });
          expect(art).not.toMatch(/NaN|Infinity|undefined/);
          expect(art.length).toBeLessThan(120_000);
        }
  });
  it.each(PICTURE_NAMES)("%s moves, and starts from the printed one", (name) => {
    expect(draw(name, 5, 680, { t: 3, level: 0, bands: [] })).not.toBe(draw(name, 5, 680));
    // A hundredth of a second in, it is still all but where it was printed.
    const nums = (s: string) => (s.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    const a = nums(draw(name, 5, 680));
    const b = nums(draw(name, 5, 680, { t: 0.0001, level: 0, bands: [] }));
    if (a.length === b.length) expect(Math.max(...a.map((x, i) => Math.abs(x - b[i])))).toBeLessThan(name === "halftone" || name === "checker" ? 400 : 2);
  });
  it("makes a standalone image of a sleeve, for a canvas", () => {
    const svg = sleeveImage(sleeveFor("Miles Davis", "Kind of Blue", "Jazz"));
    expect(svg).toMatch(/^<svg xmlns=/);
    expect(new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror")).toBeNull();
  });
});
