import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { nameKey, recordKey } from "@/lib/match";
import { personSlug } from "@/lib/credits";
import { _resetMusicbrainz, creditName, musicbrainz, quoted, Unanswered } from "@/lib/musicbrainz";

/** The routes that ask a catalogue about a name, against catalogues that misbehave. */

const get = (path: string) => new NextRequest(`https://pulsar.example${path}`);
const answers = (reply: (url: URL) => unknown | Response) => {
  const asked: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    asked.push(decodeURIComponent(url.href));
    const r = reply(url);
    return r instanceof Response ? r : Response.json(r);
  });
  return asked;
};
const seconds = (r: Response) => Number(/max-age=(\d+)/.exec(r.headers.get("cache-control") ?? "")?.[1] ?? 0);

beforeEach(() => {
  vi.resetModules();
  _resetMusicbrainz();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("names as keys", () => {
  it("keep every script apart", () => {
    expect(recordKey("宇多田ヒカル", "初恋")).not.toBe(recordKey("宇多田ヒカル", "First Love"));
    expect(recordKey("藤井風", "帰ろう")).not.toBe(recordKey("藤井風", "旅路"));
    expect(recordKey("Ed Sheeran", "÷")).not.toBe(recordKey("Ed Sheeran", "×"));
    expect(personSlug("久石譲")).not.toBe(personSlug("坂本龍一"));
    expect(nameKey("( )")).toBe("()");
  });
  it("put one record's editions together", () => {
    const one = recordKey("The Beatles", "Abbey Road");
    expect(recordKey("Beatles", "Abbey Road (Remastered)")).toBe(one);
    expect(recordKey("The Beatles", "Abbey Road - Remastered 2009")).toBe(one);
    expect(recordKey("Beyoncé", "Halo - Single")).toBe(recordKey("BEYONCE", "Halo"));
    expect(recordKey("The Beatles", "Abbey Road 2")).not.toBe(one);
  });
});

describe("/api/artist", () => {
  const ask = async (name: string) => (await import("@/app/api/artist/route")).GET(get(`/api/artist?name=${encodeURIComponent(name)}`));
  const album = (title: string) => ({ id: 1, title, cover_xl: `https://cdn/${title}.jpg`, release_date: "2020-01-01", record_type: "album" });

  it("is the artist asked for, not whoever the search puts first", async () => {
    const asked = answers((u) =>
      u.pathname.includes("/search/")
        ? { data: [{ id: 1, name: "Queen Naija", nb_fan: 9 }, { id: 2, name: "Queen", nb_fan: 5 }, { id: 3, name: "Queen", nb_fan: 90 }] }
        : { data: [album("Jazz")] }
    );
    const { releases } = await (await ask("Queen")).json();
    expect(asked[1]).toContain("/artist/3/albums");
    expect(releases[0]).toMatchObject({ artist: "Queen", title: "Jazz", mood: null });
    answers(() => ({ data: [{ id: 1, name: "Queen Naija" }] }));
    expect((await (await ask("Queen")).json()).releases).toEqual([]);
  });

  it("answers a shared credit with the one named first, under their own name", async () => {
    answers((u) => (u.pathname.includes("/search/") ? { data: [{ id: 7, name: "DJ Maphorisa" }, { id: 8, name: "Kabza De Small" }] } : { data: [album("Scorpion Kings")] }));
    expect((await (await ask("Kabza De Small & DJ Maphorisa")).json()).releases[0].artist).toBe("Kabza De Small");
  });

  it("has every record of an artist whose titles aren't in English letters", async () => {
    answers((u) => (u.pathname.includes("/search/") ? { data: [{ id: 1, name: "藤井風" }] } : { data: [album("帰ろう"), album("旅路"), album("満ちてゆく")] }));
    expect((await (await ask("藤井風")).json()).releases).toHaveLength(3);
  });

  it("doesn't keep a failure as an artist with no records", async () => {
    answers((u) => (u.pathname.includes("/search/") ? { data: [{ id: 1, name: "Air" }] } : { error: { code: 4 } }));
    const res = await ask("Air");
    expect(res.status).toBe(502);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("/api/parent", () => {
  const ask = async (artist: string, title: string) =>
    (await (await import("@/app/api/parent/route")).GET(get(`/api/parent?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`))).json();
  it("prefers their own album to a compilation with the song on it", async () => {
    answers(() => ({
      results: [
        { artistName: "Air", trackName: "Sexy Boy", collectionName: "Now 40", collectionArtistName: "Various Artists", trackCount: 40 },
        { artistName: "Air", trackName: "Sexy Boy", collectionName: "Moon Safari", trackCount: 10 },
      ],
    }));
    expect((await ask("Air", "Sexy Boy")).album.title).toBe("Moon Safari");
  });
  it("finds an album whose name has no English letters", async () => {
    answers(() => ({ results: [{ artistName: "藤井風", trackName: "帰ろう", collectionName: "何なんw", trackCount: 11 }] }));
    expect((await ask("藤井風", "帰ろう")).album.title).toBe("何なんw");
  });
});

describe("asking MusicBrainz", () => {
  it("goes at its pace: a few at once, then one a second", async () => {
    vi.useFakeTimers();
    const at: number[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => (at.push(Date.now()), Response.json({ ok: 1 })));
    const from = Date.now();
    const all = Promise.all(Array.from({ length: 7 }, () => musicbrainz("x", from + 20_000)));
    await vi.advanceTimersByTimeAsync(10_000);
    await all;
    expect(at.map((t) => t - from)).toEqual([0, 0, 0, 0, 1000, 2000, 3000]);
  });

  it("says it had no answer rather than wait past the time given", async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({}));
    const until = Date.now() + 1500;
    const all = Promise.allSettled(Array.from({ length: 8 }, () => musicbrainz("x", until)));
    await vi.advanceTimersByTimeAsync(5000);
    const out = await all;
    expect(out.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    expect((out[7] as PromiseRejectedResult).reason).toBeInstanceOf(Unanswered);
  });

  it("asks once more when it was too fast, and not again after that", async () => {
    vi.useFakeTimers();
    const replies = [503, 200, 503, 503];
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}", { status: replies.shift() }));
    const until = Date.now() + 20_000;
    const one = musicbrainz("x", until);
    await vi.advanceTimersByTimeAsync(3000);
    await expect(one).resolves.toEqual({});
    const two = expect(musicbrainz("x", until)).rejects.toBeInstanceOf(Unanswered);
    await vi.advanceTimersByTimeAsync(5000);
    await two;
    expect(replies).toHaveLength(0);
  });

  it("quotes a title that has quotes of its own", () => {
    expect(quoted('"Heroes"')).toBe('"Heroes"');
    expect(quoted('Say "yes" \\ no')).toBe('"Say yes no"');
    expect(creditName([{ name: "Jay-Z", joinphrase: " & " }, { artist: { name: "Kanye West" } }])).toBe("Jay-Z & Kanye West");
  });
});

describe("/api/samples", () => {
  const ask = async (artist: string, title: string) => (await import("@/app/api/samples/route")).GET(get(`/api/samples?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`));
  const recording = (id: string) => ({ id, score: 100, title: "Made Up Song", "artist-credit": [{ name: "Nobody Real" }] });
  const sampled = { type: "samples material", direction: "forward", recording: { id: "old", title: "Older Song", "artist-credit": [{ name: "Someone" }] } };

  it("keeps a whole answer for a week and half of one for a minute", async () => {
    let busy = false;
    answers((u) => {
      if (u.searchParams.get("query")) return { recordings: [recording("a"), recording("b")] };
      return busy && u.pathname.endsWith("/b") ? new Response("", { status: 500 }) : { relations: [sampled] };
    });
    const whole = await ask("Nobody Real", "Made Up Song");
    expect(seconds(whole)).toBe(604_800);
    expect((await whole.json()).samples).toHaveLength(1);
    busy = true;
    const half = await ask("Nobody Real", "Made Up Song");
    expect(seconds(half)).toBe(60);
    expect((await half.json()).samples).toHaveLength(1);
  });

  it("still has what was checked by hand when MusicBrainz is down", async () => {
    answers(() => new Response("", { status: 500 }));
    const res = await ask("Kanye West", "Stronger");
    expect(seconds(res)).toBe(60);
    expect((await res.json()).samples.length).toBeGreaterThan(0);
  });
});
