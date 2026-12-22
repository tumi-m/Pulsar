import { describe, it, expect } from "vitest";
import {
  SAMPLE_CATALOG,
  lookupCatalog,
  mostSampledSources,
  catalogSamplers,
} from "@/lib/samples-catalog";
import { TIMED_SAMPLES } from "@/lib/sample100";
import { lookupKey, sameArtist, sameSong } from "@/lib/samples-match";
import {
  connectionKey,
  formatTimecode,
  lookupTiming,
  parseTimecode,
  timedConnectionCount,
} from "@/lib/samples-media";

describe("lookupCatalog", () => {
  it("finds what a track samples", () => {
    const hits = lookupCatalog("Kanye West", "Stronger");
    expect(hits.some((h) => h.role === "samples" && /daft punk/i.test(h.artist))).toBe(true);
  });

  it("finds what sampled a track (reverse direction)", () => {
    const hits = lookupCatalog("Daft Punk", "Harder, Better, Faster, Stronger");
    expect(hits.some((h) => h.role === "sampledBy" && /kanye/i.test(h.artist))).toBe(true);
  });

  it("matches loosely across shorthand and punctuation", () => {
    const hits = lookupCatalog("The Notorious B.I.G.", "Big Poppa");
    expect(hits.some((h) => /between the sheets/i.test(h.title))).toBe(true);
  });

  it("returns [] for a track with no documented samples", () => {
    expect(lookupCatalog("Nobody Real", "A Song That Does Not Sample")).toEqual([]);
  });

  it("flags interpolations as partial", () => {
    const hits = lookupCatalog("Kanye West", "All Falls Down");
    const hit = hits.find((h) => /mystery of iniquity/i.test(h.title));
    expect(hit?.partial).toBe(true);
  });

  it("includes the new golden-age additions", () => {
    expect(
      lookupCatalog("Mobb Deep", "Shook Ones, Pt. II").some((h) => /jessica/i.test(h.title))
    ).toBe(true);
    expect(
      lookupCatalog("Mariah Carey", "Fantasy").some((h) => /genius of love/i.test(h.title))
    ).toBe(true);
  });
});

describe("SAMPLE_CATALOG integrity", () => {
  it("every entry has a real source artist and title (no empty placeholders)", () => {
    for (const e of SAMPLE_CATALOG) {
      expect(e.artist.trim().length).toBeGreaterThan(0);
      expect(e.title.trim().length).toBeGreaterThan(0);
      expect(e.sourceArtist.trim().length).toBeGreaterThan(0);
      expect(e.sourceTitle.trim().length).toBeGreaterThan(0);
    }
  });

  it("has no duplicate connections (same song → same source)", () => {
    const seen = new Set<string>();
    for (const e of SAMPLE_CATALOG) {
      const k = connectionKey(e.artist, e.title, e.sourceArtist, e.sourceTitle);
      expect(seen.has(k), `duplicate: ${e.artist}, ${e.title} → ${e.sourceTitle}`).toBe(false);
      seen.add(k);
    }
  });

  it("a song never samples the future", () => {
    for (const e of SAMPLE_CATALOG) {
      expect(e.year, `${e.artist}, ${e.title}`).toMatch(/^(19|20)\d\d$/);
      expect(e.sourceYear, `${e.sourceArtist}, ${e.sourceTitle}`).toMatch(/^(19|20)\d\d$/);
      expect(Number(e.sourceYear), `${e.title} (${e.year}) ← ${e.sourceTitle} (${e.sourceYear})`)
        .toBeLessThanOrEqual(Number(e.year));
    }
  });

  it("gives one record one year, one spelling, wherever it appears", () => {
    const year = new Map<string, string>();
    const name = new Map<string, string>();
    for (const e of SAMPLE_CATALOG) {
      for (const [a, t, y] of [
        [e.artist, e.title, e.year],
        [e.sourceArtist, e.sourceTitle, e.sourceYear],
      ]) {
        const k = lookupKey(a, t);
        expect(year.get(k) ?? y, `${a}, ${t}`).toBe(y);
        expect(name.get(k) ?? `${a}, ${t}`).toBe(`${a}, ${t}`);
        year.set(k, y);
        name.set(k, `${a}, ${t}`);
      }
    }
  });

  it("no longer lists songs that only sound alike", () => {
    const samples = (a: string, t: string) =>
      lookupCatalog(a, t).filter((h) => h.role === "samples").map((h) => h.title);
    expect(samples("Doja Cat", "Say So")).toEqual([]);
    expect(samples("Kendrick Lamar", "Alright")).toEqual([]);
    expect(samples("Kid Cudi", "Day 'n' Nite")).toEqual([]);
    expect(samples("Amy Winehouse", "Rehab")).toEqual([]);
    expect(samples("Beastie Boys", "Sabotage")).toEqual([]);
    expect(samples("Grandmaster Flash & the Furious Five", "The Message")).toEqual([]);
  });
});

describe("matching", () => {
  it("a one-letter title is only itself", () => {
    // Kendrick Lamar's "i" used to match every title with an i in it.
    expect(lookupCatalog("Kendrick Lamar", "HUMBLE.")).toEqual([]);
    expect(lookupCatalog("Kendrick Lamar", "Swimming Pools (Drank)")).toEqual([]);
    expect(lookupCatalog("Kendrick Lamar", "i").map((h) => h.title)).toEqual(["That Lady, Pts. 1 & 2"]);
  });

  it("whole words, not substrings", () => {
    expect(sameArtist("Nas", "Dynasty")).toBe(false);
    expect(sameArtist("Jay-Z", "JAY-Z & Kanye West")).toBe(true);
    expect(sameArtist("The J.B.'s", "JBs")).toBe(true);
    expect(sameSong("Bound", "Bound 2")).toBe(false);
    expect(sameSong("Power", "Fight the Power")).toBe(false);
  });

  it("sees past editions, features and apostrophes", () => {
    expect(sameSong("Fallin'", "Fallin’")).toBe(true);
    expect(sameSong("No Diggity (feat. Dr. Dre)", "No Diggity")).toBe(true);
    expect(sameSong("The Message - 2010 Remaster", "The Message")).toBe(true);
    expect(sameSong("Stan (Radio Edit)", "Stan")).toBe(true);
    expect(sameSong("Scenario (Remix)", "Scenario (Young Nation Mix)")).toBe(false);
  });
});

describe("timings", () => {
  it("knows where the famous ones land, and where they came from", () => {
    const t = lookupTiming("LL Cool J", "Mama Said Knock You Out", "James Brown", "Funky Drummer")!;
    expect(formatTimecode(t.inSong)).toBe("0:11");
    expect(formatTimecode(t.inSource)).toBe("5:22");
    expect(t.source).toMatch(/Sample100/);
  });

  it("is the same from either end of the connection", () => {
    const fromFlip = lookupCatalog("Eminem", "Stan").find((h) => h.title === "Thank You")!.timing;
    const fromSource = lookupCatalog("Dido", "Thank You").find((h) => h.title === "Stan")!.timing;
    expect(fromFlip).not.toBeNull();
    expect(fromSource).toEqual(fromFlip);
  });

  it("says nothing where nothing has been published", () => {
    expect(lookupTiming("Kanye West", "Stronger", "Daft Punk", "Harder, Better, Faster, Stronger")).toBeNull();
    // Listed, but the two annotations disagree, so it carries no time.
    expect(lookupTiming("N.W.A", "Straight Outta Compton", "Funkadelic", "You'll Like It Too")).toBeNull();
  });

  it("every time is a plausible one, first occurrence first", () => {
    for (const t of TIMED_SAMPLES) {
      for (const [a, b] of t.moments) {
        expect(a).toBeGreaterThanOrEqual(0);
        expect(b).toBeGreaterThanOrEqual(0);
        expect(Math.max(a, b)).toBeLessThan(600);
      }
      const starts = t.moments.map((m) => m[0]);
      expect([...starts].sort((x, y) => x - y)).toEqual(starts);
    }
    expect(timedConnectionCount()).toBeGreaterThan(75);
  });

  it("reads a typed time, and refuses what isn't one", () => {
    expect(parseTimecode("1:15")).toBe(75);
    expect(parseTimecode(" 42 ")).toBe(42);
    expect(parseTimecode("1:02:03")).toBe(3723);
    for (const bad of ["", "abc", "1:75", "-1", "1:2:3:4"]) expect(parseTimecode(bad)).toBeNull();
  });
});

describe("mostSampledSources", () => {
  it("counts every taker per source record", () => {
    // A source that is known to be lifted from repeatedly.
    const rows = mostSampledSources(100);
    // Aggregate independently and compare — the function must agree with the
    // raw catalog, not just return something plausible.
    const counts = new Map<string, number>();
    for (const c of SAMPLE_CATALOG) {
      const k = `${c.sourceArtist}::${c.sourceTitle}`.toLowerCase();
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    for (const row of rows) {
      expect(row.count).toBe(counts.get(`${row.artist}::${row.title}`.toLowerCase()));
      expect(row.takers.length).toBe(row.count);
    }
  });

  it("sorts by count, descending", () => {
    const rows = mostSampledSources(10);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1].count).toBeGreaterThanOrEqual(rows[i].count);
    }
  });

  it("respects the limit", () => {
    expect(mostSampledSources(3)).toHaveLength(3);
  });

  it("carries the source year through", () => {
    const rows = mostSampledSources(100);
    // Almost every curated source has a year; at minimum the field exists.
    for (const r of rows) {
      expect(r.year === null || typeof r.year === "string").toBe(true);
    }
  });
});

describe("catalogSamplers", () => {
  it("counts distinct sources per song and sorts descending", () => {
    const rows = catalogSamplers(10);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1].sources).toBeGreaterThanOrEqual(rows[i].sources);
    }
    // Cross-check the top row against a hand-rolled aggregate.
    const counts = new Map<string, number>();
    for (const c of SAMPLE_CATALOG) {
      const k = `${c.artist}::${c.title}`.toLowerCase();
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const max = Math.max(...counts.values());
    expect(rows[0].sources).toBe(max);
  });

  it("respects the limit", () => {
    expect(catalogSamplers(2)).toHaveLength(2);
  });

  it("returns at least one sampler from the seeded catalog", () => {
    const rows = catalogSamplers(100);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].sources).toBeGreaterThan(0);
  });
});
