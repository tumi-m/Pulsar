import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _resetDeezer, deezer, deezerCount } from "@/lib/deezer";
import { getLiveFeed } from "@/lib/feed";
import { GRAMMY_ARTISTS_UNIQUE } from "@/lib/grammy-artists";

/**
 * Deezer as it is: fifty questions in five seconds, and past that a 200 that
 * says it is too busy. The nightly job read that as "no records", for every
 * artist on its lists, every night.
 */
const DAY = 86_400_000;
let at: number[] = [];
let turnedAway = 0;
const strict = (answer: (path: string) => unknown) =>
  vi.stubGlobal("fetch", async (url: string) => {
    const u = new URL(String(url));
    if (!u.hostname.includes("deezer")) return Response.json({});
    const now = Date.now();
    at.push(now);
    if (at.filter((t) => t > now - 5_000).length > 50) return turnedAway++, Response.json({ error: { type: "Exception", message: "Quota limit exceeded", code: 4 } });
    return Response.json(answer(u.pathname + u.search) ?? { data: [] });
  });

async function timed<T>(go: () => Promise<T>, most: number): Promise<{ got: T; ms: number }> {
  const from = Date.now();
  let ms = -1;
  const all = go().then((got) => ((ms = Date.now() - from), got));
  for (let t = 0; t < most && ms < 0; t += 1_000) await vi.advanceTimersByTimeAsync(1_000);
  return { got: await all, ms };
}

beforeEach(() => {
  at = [];
  turnedAway = 0;
  _resetDeezer();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-23T12:00:00Z"));
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("asking Deezer a great deal", () => {
  it("stays inside what it allows, and is never told it is too busy", async () => {
    strict(() => ({ ok: 1 }));
    const { got } = await timed(() => Promise.all(Array.from({ length: 200 }, (_, i) => deezer(`artist/${i}`, Date.now() + 60_000))), 60_000);
    expect(got.every(Boolean)).toBe(true);
    expect(turnedAway).toBe(0);
  });

  it("waits and asks again when it is too busy, which is not the same as having nothing", async () => {
    const replies = [{ error: { code: 4 } }, { data: [{ id: 1 }] }, { error: { code: 800 } }];
    vi.stubGlobal("fetch", async () => Response.json(replies.shift()));
    expect(await timed(() => deezer("artist/1", Date.now() + 20_000), 20_000)).toMatchObject({ got: { data: [{ id: 1 }] }, ms: 5_000 });
    // Nobody by that id: an answer, and the end of it.
    expect((await timed(() => deezer("artist/2", Date.now() + 20_000), 20_000)).got).toBeNull();
    expect(deezerCount()).toEqual({ asked: 3, refused: 1, late: 0, lost: 0 });
  });

  it("asks again after a dropped connection or a broken server, and says so when nobody ever answers", async () => {
    const replies: (() => Response)[] = [
      () => {
        throw new TypeError("fetch failed");
      },
      () => new Response("", { status: 503 }),
      () => Response.json({ data: [{ id: 1 }] }),
    ];
    vi.stubGlobal("fetch", async () => (replies.shift() ?? (() => new Response("", { status: 502 })))());
    expect(await timed(() => deezer("artist/1", Date.now() + 20_000), 20_000)).toMatchObject({ got: { data: [{ id: 1 }] }, ms: 2_000 });
    expect((await timed(() => deezer("artist/2", Date.now() + 20_000), 20_000)).got).toBeNull();
    expect(deezerCount()).toMatchObject({ asked: 7, lost: 1 });
    // Not there is an answer, and isn't argued with.
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    expect((await timed(() => deezer("artist/3", Date.now() + 20_000), 20_000)).got).toBeNull();
    expect(deezerCount()).toMatchObject({ asked: 1, lost: 0 });
  });

  it("says at once when there is no time left", async () => {
    strict(() => ({ ok: 1 }));
    const { got, ms } = await timed(() => Promise.all(Array.from({ length: 40 }, () => deezer("x", Date.now() + 1_000))), 5_000);
    expect(got.filter(Boolean).length).toBeLessThan(20);
    expect(ms).toBeLessThanOrEqual(1_000);
  });
});

describe("the feed", () => {
  const day = (ago: number) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10);
  const album = (id: number, ago: number, by?: string) => ({ id, title: `Record ${id}`, ...(by ? { artist: { name: by } } : {}), cover_xl: "https://ex/a.jpg", release_date: day(ago) });
  const world = (path: string) => {
    if (path.startsWith("/genre")) return { data: [{ id: 0, name: "All" }, { id: 7, name: "Jazz" }] };
    const name = path.startsWith("/search/artist") && new URLSearchParams(path.split("?")[1]).get("q");
    if (name) return { data: [{ id: 1_000 + GRAMMY_ARTISTS_UNIQUE.indexOf(name), name }] };
    if (path.startsWith("/chart/7/artists")) return { data: [{ id: 5, name: "Charted Trio" }] };
    const id = Number(/^\/artist\/(\d+)\/albums/.exec(path)?.[1]);
    // One new, and one from long ago. Whose they are it doesn't say.
    if (id) return { data: [album(id * 10, 12), album(id * 10 + 1, 4_000)] };
    // Words, wherever they are. It knows nothing of fields.
    const words = path.startsWith("/search/album") && new URLSearchParams(path.split("?")[1]).get("q");
    if (words) {
      const who = words.replace(/artist:|"/g, "");
      return { data: [...(words.includes("artist") ? [album(1, 1, "Chadd The Artist")] : []), album(900_000 + words.length * 1_000 + who.charCodeAt(0), 30, who), album(2, 30, `${who} Tribute Band`)] };
    }
    return null;
  };

  it("hears about every artist on the long lists when it has the minutes, and brings back what is new", async () => {
    strict(world);
    const { got, ms } = await timed(() => getLiveFeed({ minutes: 9 }), 15 * 60_000);
    const artists = new Set(got.map((r) => r.artist));
    expect(GRAMMY_ARTISTS_UNIQUE.filter((n) => !artists.has(n))).toEqual([]);
    expect(artists.has("Charted Trio")).toBe(true);
    const dates = (n: string) => got.filter((r) => r.artist === n).map((r) => r.release_date);
    expect(dates("The Beatles")).toEqual([day(12)]);
    // The African and gospel lists bring everything, each with its own date.
    expect(dates("Burna Boy")).toEqual([day(12), day(4_000)]);
    expect(turnedAway).toBe(0);
    expect(ms).toBeLessThan(9 * 60_000);
  });

  it("files a record under whoever made it, once, and keeps out the ones made in somebody's name", async () => {
    const [a, b, c, mill] = GRAMMY_ARTISTS_UNIQUE;
    const by = (n: string) => 1_000 + GRAMMY_ARTISTS_UNIQUE.indexOf(n);
    const lists: Record<number, unknown[]> = {
      // On three people's lists: a compilation. On two: theirs, together.
      [by(a)]: [album(71, 5), album(72, 5), album(73, 5)],
      [by(b)]: [album(71, 5), album(72, 5)],
      [by(c)]: [album(71, 5)],
      [by(mill)]: Array.from({ length: 40 }, (_, i) => album(800 + i, i)),
    };
    strict((path) => {
      if (path.startsWith("/editorial/0/releases")) return { data: [album(73, 5, "Who Made It")] };
      const id = Number(/^\/artist\/(\d+)\/albums/.exec(path)?.[1]);
      return id ? { data: lists[id] ?? [] } : world(path);
    });
    const { got } = await timed(() => getLiveFeed({ minutes: 9 }), 15 * 60_000);
    const whose = (id: number) => got.filter((r) => r.title === `Record ${id}`).map((r) => r.artist);
    expect(whose(71)).toEqual([]);
    expect(whose(72)).toHaveLength(1);
    expect([a, b]).toContain(whose(72)[0]);
    expect(whose(73)).toEqual(["Who Made It"]);
    expect(got.some((r) => r.artist === mill)).toBe(false);
  });

  it("gives an archive nothing it has only guessed the date of", async () => {
    strict((path) => (path.startsWith("/chart/0/albums") ? { data: [{ ...album(5, 0, "Lucky Dube"), release_date: undefined }] } : null));
    const kept = async (dated: boolean) => (await timed(() => getLiveFeed({ dated }), 60_000)).got.length;
    expect(await kept(false)).toBe(1);
    expect(await kept(true)).toBe(0);
  });

  it("is over in seconds for a page, and leaves the long lists alone", async () => {
    strict(world);
    const asked: string[] = [];
    const was = globalThis.fetch;
    vi.stubGlobal("fetch", (u: string) => (asked.push(String(u)), was(u)));
    const { got, ms } = await timed(() => getLiveFeed(), 60_000);
    expect(ms).toBeLessThanOrEqual(10_000);
    expect(asked.some((u) => u.includes("search/artist"))).toBe(false);
    // The African and gospel lists by name, and nobody who only has a word in common.
    expect(got.length).toBeGreaterThan(3);
    expect(got.filter((r) => /artist|tribute/i.test(r.artist))).toEqual([]);
    expect(turnedAway).toBe(0);
  });
});
