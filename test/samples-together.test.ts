import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { digTools } from "@/lib/dig/tools";
import { Numbers } from "@/lib/dig/shop";
import { sampleLinks, sampleLinksOf } from "@/lib/lookup/samples";
import { _resetMusicbrainz } from "@/lib/musicbrainz";

/**
 * MusicBrainz takes one question a second. Six songs asked for one at a time
 * wanted thirty-six, so none was answered whole and the Selector asked again:
 * half a minute before its first word.
 */

const recording = (id: string, artist: string, title: string, releases = 1, score = 40) => ({ id, title, score, "artist-credit": [{ name: artist }], releases: Array.from({ length: releases }, (_, i) => ({ id: `${id}-${i}` })) });
const samples = (title: string, artist: string) => ({ relations: [{ type: "samples material", direction: "forward", recording: { id: `r-${title}`, title, "artist-credit": [{ name: artist }] } }] });

let asked: string[] = [];
const world = (found: unknown[], about: Record<string, unknown> = {}) =>
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(decodeURIComponent(String(url)));
    if (String(url).includes("recording/?query=")) return Response.json({ recordings: found });
    return Response.json(about[String(url).match(/recording\/([^?]+)/)![1]] ?? { relations: [] });
  });

/** Runs it with the clock pulled along, and says how long it would have taken. */
async function timed<T>(go: () => Promise<T>): Promise<{ got: T; ms: number }> {
  const from = Date.now();
  let ms = 0;
  const all = go().then((got) => ((ms = Date.now() - from), got));
  await vi.advanceTimersByTimeAsync(30_000);
  return { got: await all, ms };
}

beforeEach(() => {
  asked = [];
  _resetMusicbrainz();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const SIX = ["One", "Two", "Three", "Four", "Five", "Six"].map((title) => ({ artist: "Nobody Known", title: `Song ${title}` }));

describe("songs traced together", () => {
  it("shares one search, and asks about the recording on the most releases first", async () => {
    world([recording("a-odd", "Nobody Known", "Song One", 1, 100), recording("a", "Nobody Known", "Song One", 9), recording("b", "Nobody Known", "Song Two", 3), recording("x", "Somebody Else", "Song Two", 50)], { a: samples("Old Hymn", "A Choir"), b: samples("Older Hymn", "A Choir") });
    const { got } = await timed(() => sampleLinksOf(SIX.slice(0, 2), Date.now() + 7_000));
    expect(asked[0]).toContain('(artist:"Nobody Known" AND recording:"Song One") OR (artist:"Nobody Known" AND recording:"Song Two")');
    expect(asked.slice(1).map((u) => u.match(/recording\/([^?]+)/)![1])).toEqual(["a", "b", "a-odd"]);
    expect(got.map((l) => [l.whole, l.samples.map((s) => s.title)])).toEqual([[true, ["Old Hymn"]], [true, ["Older Hymn"]]]);
  });

  it("answers from the book at once, without asking anybody", async () => {
    world([]);
    const { got, ms } = await timed(() => sampleLinksOf([{ artist: "Mary J. Blige", title: "Real Love" }], Date.now() + 7_000));
    expect(got[0].samples.length).toBeGreaterThan(0);
    expect([asked.length, ms]).toEqual([0, 0]);
  });

  it("gets to every song before it is out of time, and says which it couldn't finish", async () => {
    world(SIX.flatMap((s, i) => [recording(`${i}-first`, s.artist, s.title, 9), recording(`${i}-second`, s.artist, s.title, 2)]), Object.fromEntries(SIX.map((_, i) => [`${i}-first`, samples(`Hymn ${i}`, "A Choir")])));
    const { got, ms } = await timed(() => sampleLinksOf(SIX, Date.now() + 7_000));
    expect(got.map((l) => l.samples[0]?.title)).toEqual(SIX.map((_, i) => `Hymn ${i}`));
    expect(got.some((l) => !l.whole)).toBe(true);
    expect(ms).toBeLessThanOrEqual(7_000);
  });

  it("says so when MusicBrainz won't answer", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 500 }));
    const { got } = await timed(() => sampleLinksOf(SIX.slice(0, 2), Date.now() + 7_000));
    expect(got).toEqual([{ samples: [], whole: false }, { samples: [], whole: false }]);
  });
});

describe("one song", () => {
  const takes = [...Array.from({ length: 6 }, (_, i) => recording(`live${i}`, "Nobody Known", "Song One", 1, 100)), recording("album", "Nobody Known", "Song One", 14, 70)];

  it("is asked about by its best known recording first, wherever the search put it", async () => {
    world(takes, { album: samples("Old Hymn", "A Choir") });
    const { got } = await timed(() => sampleLinks("Nobody Known", "Song One"));
    expect(got).toMatchObject({ whole: true, samples: [{ title: "Old Hymn", role: "samples" }] });
    expect(asked[1]).toContain("recording/album?");
    expect(asked).toHaveLength(6);
  });

  it("has what the book says first, once, and what MusicBrainz adds to it", async () => {
    world([recording("rl", "Mary J. Blige", "Real Love", 30)], { rl: { relations: [...samples("Top Billin'", "Audio Two").relations, ...samples("Something Else", "Somebody").relations] } });
    const { got } = await timed(() => sampleLinks("Mary J. Blige", "Real Love"));
    expect(got.samples.map((s) => s.title)).toEqual(["Top Billin'", "Clean Up Woman", "Something Else"]);
  });
});

describe("the Selector's tracing", () => {
  const tracing = (deep = false) => {
    const t = digTools(new Numbers(), () => {}, deep).find((x) => x.name === "find_samples")!;
    return (song: { artist: string; title: string }) => t.run(song as never, {} as never) as Promise<{ found: number; links: string[]; note?: string }>;
  };
  const found = SIX.flatMap((s, i) => [recording(`${i}-first`, s.artist, s.title, 9), recording(`${i}-second`, s.artist, s.title, 2)]);

  it("looks up a turn's songs together, and gives each its own answer", async () => {
    world(found, { "0-first": samples("Old Hymn", "A Choir"), "1-first": samples("Older Hymn", "A Choir") });
    const trace = tracing();
    const { got } = await timed(() => Promise.all(SIX.slice(0, 3).map(trace)));
    expect(asked.filter((u) => u.includes("?query="))).toHaveLength(1);
    expect(got.map((g) => g.links.join())).toEqual([expect.stringContaining("Old Hymn"), expect.stringContaining("Older Hymn"), ""]);
  });

  it("puts every turn of an answer inside one clock", async () => {
    world(found);
    const trace = tracing();
    const { got, ms } = await timed(async () => {
      for (let turn = 0; turn < 3; turn++) await Promise.all(SIX.map((s) => trace({ ...s, artist: "Nobody Known" })));
      return trace({ artist: "Nobody Known", title: "Song Seven" });
    });
    expect(ms).toBeLessThanOrEqual(11_500);
    expect(got.note).toContain("asking again won't help");
  });
});
