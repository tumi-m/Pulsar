import { describe, expect, it } from "vitest";
import { buildFeed, guessClip, similar, type FlipSeed } from "@/lib/clips/feed";
import { lineAt, linesOf } from "@/lib/clips/lines";
import { sequence } from "@/lib/sleeve";
import { CATALOG } from "@/lib/catalog";
import { SAMPLE_CATALOG } from "@/lib/samples-catalog";

const pool = CATALOG.filter((r) => r.curator_note).slice(0, 80);
const flips: FlipSeed[] = SAMPLE_CATALOG.slice(0, 30).map((s, i) => ({ ...s, at: i % 2 ? [1, 2] : undefined }));
const feed = (channel: "all" | "flips" | "guess", seed = "a") => buildFeed({ pool, flips, profile: null, seed, channel });

describe("linesOf", () => {
  it("keeps every word, in order", () => {
    for (const r of pool) {
      const all = linesOf(r.curator_note, 99).join(" ");
      expect(all).toBe(r.curator_note!.replace(/\s+/g, " ").trim());
    }
  });
  it("never runs long, and never strands a word", () => {
    for (const r of pool) {
      const lines = linesOf(r.curator_note, 99);
      expect(Math.max(...lines.map((l) => l.length)), lines.join(" / ")).toBeLessThanOrEqual(42);
    }
  });
  it("has nothing to say about nothing", () => {
    expect(linesOf(null)).toEqual([]);
    expect(lineAt([], 0.5).index).toBe(-1);
  });
});

describe("lineAt", () => {
  it("goes through every line once, forwards, and holds the last", () => {
    const lines = ["One", "Two lines of it", "Three"];
    const seen = Array.from({ length: 101 }, (_, i) => lineAt(lines, i / 100).index);
    expect([...new Set(seen)]).toEqual([0, 1, 2]);
    expect(seen).toEqual([...seen].sort());
    expect(lineAt(lines, 1).index).toBe(2);
  });
});

describe("buildFeed", () => {
  it("mixes the three kinds, and repeats nothing", () => {
    const f = feed("all");
    expect(new Set(f.map((c) => c.kind))).toEqual(new Set(["record", "flip", "guess"]));
    expect(new Set(f.map((c) => c.key)).size).toBe(f.length);
  });
  it("is the same feed for the same seed and another for another", () => {
    expect(feed("all")).toEqual(feed("all"));
    expect(feed("all").map((c) => c.key)).not.toEqual(feed("all", "b").map((c) => c.key));
  });
  it("shows no record right after asking for it by ear", () => {
    const f = feed("all");
    f.forEach((c, i) => c.kind === "guess" && expect(f.slice(i).some((x) => x.kind === "record" && x.release.id === c.release.id)).toBe(false));
  });
  it("keeps a channel to its kind", () => {
    expect(feed("flips").every((c) => c.kind === "flip")).toBe(true);
    expect(feed("guess").every((c) => c.kind === "guess")).toBe(true);
  });
});

describe("guessClip", () => {
  it("offers four artists, one of them right", () => {
    for (const r of pool.slice(0, 30)) {
      const c = guessClip(r, pool, sequence(5));
      if (c?.kind !== "guess") throw new Error("no clip");
      expect(new Set(c.options.map((o) => o.artist)).size).toBe(4);
      expect(c.options.filter((o) => o.id === r.id)).toHaveLength(1);
    }
  });
});

describe("similar", () => {
  it("suggests other artists' records", () => {
    const s = similar(pool[0], pool);
    expect(s).toHaveLength(3);
    expect(s.every((r) => r.artist !== pool[0].artist)).toBe(true);
  });
});
