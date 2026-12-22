import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MIXTAPES, mixtape } from "@/lib/mixtapes";
import { SAMPLE_CATALOG } from "@/lib/samples-catalog";

const ROOT = join(__dirname, "..");
const key = (artist: string, title: string) => `${artist}::${title}`.toLowerCase().replace(/[^a-z0-9:]/g, "");

describe("the mixtapes", () => {
  it("are twelve, of twelve songs, with nothing on two tapes", () => {
    expect(MIXTAPES).toHaveLength(12);
    expect(new Set(MIXTAPES.map((t) => t.slug)).size).toBe(12);
    const all = MIXTAPES.flatMap((t) => t.songs);
    for (const t of MIXTAPES) expect(t.songs, t.title).toHaveLength(12);
    const twice = all.map((s) => s.id).filter((id, i, ids) => ids.indexOf(id) !== i);
    expect(twice).toEqual([]);
  });

  it("give every song a name, an artist and a plausible year", () => {
    for (const s of MIXTAPES.flatMap((t) => t.songs)) {
      expect(s.title.length, s.id).toBeGreaterThan(1);
      expect(s.artist.length, s.id).toBeGreaterThan(1);
      const year = Number(s.release_date.slice(0, 4));
      expect(year, s.title).toBeGreaterThan(1955);
      expect(year, s.title).toBeLessThan(2027);
      if (s.note) expect(s.note, s.title).toMatch(/\.$/);
    }
  });

  it("agree with the sample catalogue on the year of any song in both", () => {
    const years = new Map<string, string>();
    for (const s of SAMPLE_CATALOG) {
      years.set(key(s.artist, s.title), s.year);
      years.set(key(s.sourceArtist, s.sourceTitle), s.sourceYear);
    }
    let both = 0;
    for (const s of MIXTAPES.flatMap((t) => t.songs)) {
      const y = years.get(key(s.artist, s.title));
      if (!y) continue;
      both++;
      expect(`${s.title} ${s.release_date.slice(0, 4)}`).toBe(`${s.title} ${y}`);
    }
    expect(both).toBeGreaterThan(5);
  });

  it("have a photograph and a label each, small enough for a phone", () => {
    for (const { slug } of MIXTAPES) {
      for (const f of [`${slug}.avif`, `${slug}-label.webp`]) {
        const p = join(ROOT, "public/tapes", f);
        expect(existsSync(p), `${f}: run node scripts/motion/render-tapes.mjs`).toBe(true);
        expect(statSync(p).size, f).toBeLessThan(40_000);
      }
    }
  });

  it("are found by their address", () => {
    expect(mixtape("heads-down")?.title).toBe("Heads down");
    expect(mixtape("nope")).toBeNull();
  });
});
