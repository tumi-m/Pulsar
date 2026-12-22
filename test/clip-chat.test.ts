import { beforeEach, describe, expect, it, vi } from "vitest";
import { answer, sampleFacts, topicOf, topicsFor } from "@/lib/clips/answers";
import { flipClip, recordClip, type FlipSeed } from "@/lib/clips/feed";
import { CATALOG } from "@/lib/catalog";
import { SAMPLE_CATALOG } from "@/lib/samples-catalog";

/**
 * The chat on a clip. Its own chips are answered from what Pulsar holds, so
 * they have to be true and read like sentences for every record and every pair.
 * Anything typed goes to the Selector (test/dig-*.test.ts).
 */
const flips: FlipSeed[] = SAMPLE_CATALOG.map((s, i) => ({ ...s, at: i % 2 ? [8, 38] : undefined }));

describe("the answers Pulsar has itself", () => {
  it("reads as sentences for every pair and every topic", () => {
    for (const f of flips.slice(0, 120)) {
      const clip = flipClip(f);
      for (const { id } of topicsFor(clip)) {
        const { text } = answer(id, clip, CATALOG, flips);
        expect(text, `${f.title} ${id}`).toMatch(/[.!?”"]$/);
        expect(text, `${f.title} ${id}`).not.toMatch(/undefined|null|NaN|\s{2}|[a-z] It’s/);
      }
    }
  });
  it("reads as sentences for every record", () => {
    for (const r of CATALOG.slice(0, 150)) {
      const clip = recordClip(r);
      for (const { id } of topicsFor(clip)) {
        const { text } = answer(id, clip, CATALOG, flips);
        expect(text.length, r.title).toBeGreaterThan(10);
        expect(text, `${r.title} ${id}`).not.toMatch(/undefined|null|NaN|1900/);
      }
    }
  });
  it("gives a pair's two times, and only when both are known", () => {
    const [untimed, timed] = flips;
    expect(answer("about", flipClip(timed), CATALOG, flips).text).toContain("0:38");
    expect(answer("about", flipClip(timed), CATALOG, flips).text).toContain("0:08");
    expect(answer("about", flipClip(untimed), CATALOG, flips).text).not.toMatch(/\d:\d\d/);
  });
  it("offers more pairs like this pair, by other people, and never the same song", () => {
    for (const f of flips.slice(0, 60)) {
      const { records } = answer("like", flipClip(f), CATALOG, flips);
      expect(records.length).toBeGreaterThan(0);
      expect(records.map((r) => r.title)).not.toContain(f.title);
      expect(new Set(records.map((r) => r.artist.toLowerCase())).size).toBe(records.length);
    }
  });
  it("finds a record on either side of a sample", () => {
    const f = flips[0];
    expect(sampleFacts({ artist: f.artist, title: f.title }, flips).from.length).toBeGreaterThan(0);
    expect(sampleFacts({ artist: f.sourceArtist, title: f.sourceTitle }, flips).into.length).toBeGreaterThan(0);
  });
  it("hears what a question is after", () => {
    expect(topicOf("What did they sample?")).toBe("samples");
    expect(topicOf("anything similar?")).toBe("like");
    expect(topicOf("who made it")).toBe("about");
    expect(topicOf("hmm")).toBeNull();
  });
});

describe("how many in a row by ear", () => {
  beforeEach(() => vi.resetModules());
  it("counts a run, drops it on a miss and keeps the best", async () => {
    localStorage.clear();
    const { answered } = await import("@/components/clips/streak");
    answered(true);
    answered(true);
    expect(localStorage.getItem("pulsar_ear_best")).toBe("2");
    answered(false);
    answered(true);
    expect(localStorage.getItem("pulsar_ear_best")).toBe("2");
  });
});
