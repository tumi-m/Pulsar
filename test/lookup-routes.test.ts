import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { recordKey } from "@/lib/identity";
import { nameKey } from "@/lib/match";
import { personSlug } from "@/lib/credits";
import { _resetMusicbrainz, creditName, musicbrainz, quoted, Unanswered } from "@/lib/musicbrainz";

/** The routes that ask a catalogue about a name, against catalogues that misbehave. */

const get = (path: string) => new NextRequest(`https://pulsar.example${path}`);
const answers = (reply: (url: URL) => unknown | Response) => {
  const asked: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input), "https://pulsar.example");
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

  it("waits longer each time it is refused for asking too fast, and stops after four", async () => {
    vi.useFakeTimers();
    const replies = [503, 503, 429, 200, 503, 503, 503, 503, 200];
    const at: number[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => (at.push(Date.now()), new Response("{}", { status: replies.shift() })));
    const from = Date.now();
    const one = musicbrainz("x", from + 20_000);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(one).resolves.toEqual({});
    expect(at.map((t) => t - from)).toEqual([0, 1000, 3000, 6000]);
    const two = expect(musicbrainz("x", from + 30_000)).rejects.toBeInstanceOf(Unanswered);
    await vi.advanceTimersByTimeAsync(10_000);
    await two;
    expect(replies).toEqual([200]);
  });

  it("asks once more when the connection was dropped, and not when the time ran out", async () => {
    vi.useFakeTimers();
    let n = 0;
    const drops = (times: number) => vi.spyOn(globalThis, "fetch").mockImplementation(async () => { if (n++ < times) throw new TypeError("fetch failed"); return Response.json({ ok: 1 }); });
    drops(1);
    await expect(musicbrainz("x", Date.now() + 8_000)).resolves.toEqual({ ok: 1 });
    n = 0;
    drops(9);
    await expect(musicbrainz("x", Date.now() + 8_000)).rejects.toBeInstanceOf(Unanswered);
    expect(n).toBe(2);
  });

  it("waits as long as it is told to, or says at once that there isn't time", async () => {
    vi.useFakeTimers();
    let n = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => (n++ ? Response.json({ ok: 1 }) : new Response("", { status: 503, headers: { "retry-after": "5" } })));
    const from = Date.now();
    await expect(musicbrainz("x", from + 4000)).rejects.toBeInstanceOf(Unanswered);
    expect([n, Date.now() - from]).toEqual([1, 0]);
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

describe("/api/samples/album", () => {
  const ask = async (artist: string, title: string) =>
    (await import("@/app/api/samples/album/route")).GET(get(`/api/samples/album?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`));
  const credit = [{ name: "Nobody Real" }];
  const release = (id: string, date: string, n: number, title = "Made Up LP", who = credit) => ({ id, score: 100, title, date, "track-count": n, "artist-credit": who });
  const samples = (title: string) => ({ type: "samples material", direction: "forward", recording: { id: `r-${title}`, title, "artist-credit": [{ name: "Someone" }] } });
  const song = (title: string, ...relations: unknown[]) => ({ recording: { id: title, title, relations } });
  const lp = (...tracks: unknown[]) => ({ media: [{ tracks }] });

  it("asks about the album, not about every song on it", async () => {
    const asked = answers((u) =>
      u.searchParams.get("query")
        ? { releases: [release("later", "2004-01-01", 3), release("first", "1998-05-05", 3), release("deluxe", "2018", 5)] }
        : u.pathname.endsWith("/first")
          ? lp(song("One", samples("Old Song")), song("Two"), song("Three", samples("Another")))
          : lp(song("One", samples("Old Song"), samples("Older Still")), song("Four (Demo)", samples("B Side")))
    );
    const body = await (await ask("Nobody Real", "Made Up LP")).json();
    expect(asked).toHaveLength(3);
    expect(asked[1]).toContain("/release/first?inc=recordings+artist-credits+recording-level-rels+recording-rels");
    expect(asked[2]).toContain("/release/deluxe");
    expect(body.whole).toBe(true);
    // Both editions' answers, each connection once, and nothing for a song that has none.
    expect(body.tracks.map((t: { title: string; samples: { title: string }[] }) => [t.title, t.samples.map((s) => s.title)])).toEqual([
      ["One", ["Old Song", "Older Still"]],
      ["Three", ["Another"]],
      ["Four (Demo)", ["B Side"]],
    ]);
  });

  it("only takes the album asked for", async () => {
    const asked = answers(() => ({ releases: [release("x", "1998", 9, "Made Up LP 2"), release("y", "1998", 9, "Made Up LP", [{ name: "Someone Else" }])] }));
    expect(await (await ask("Nobody Real", "Made Up LP")).json()).toEqual({ tracks: [], whole: true });
    expect(asked).toHaveLength(1);
  });

  it("keeps half an answer for a minute, and what was checked by hand in any", async () => {
    answers((u) =>
      u.searchParams.get("query")
        ? { releases: [release("first", "2007", 2, "Graduation", [{ name: "Kanye West" }]), release("deluxe", "2008", 4, "Graduation", [{ name: "Kanye West" }])] }
        : u.pathname.endsWith("/first")
          ? lp(song("Stronger"))
          : new Response("", { status: 500 })
    );
    const res = await ask("Kanye West", "Graduation");
    expect(seconds(res)).toBe(60);
    const { tracks, whole } = await res.json();
    expect(whole).toBe(false);
    expect(tracks[0]).toMatchObject({ title: "Stronger", samples: [{ title: expect.stringMatching(/Harder, Better/) }] });
  });

  it("doesn't look up songs under \"Various Artists\"", async () => {
    const asked = answers(() => ({}));
    expect((await (await ask("Various Artists", "Hits")).json()).whole).toBe(true);
    expect(asked).toEqual([]);
  });
});

describe("an album's songs, on the page", () => {
  const found = { title: "Older Song", role: "samples", artist: "Someone", year: null, partial: false, timing: null, description: "" };
  const load = async () => (await import("@/lib/albumSamples")).albumSamples;
  const titles = ["Stronger", "Made Up (feat. Somebody)", "Quiet One"];

  it("has what was checked by hand at once, then the rest, by the page's own titles", async () => {
    answers(() => ({ tracks: [{ title: "Made Up", samples: [found] }], whole: true }));
    const heard: string[][] = [];
    await (await load())("Kanye West", "Graduation", titles, (s) => heard.push([...s.keys()]));
    expect(heard).toEqual([["Stronger"], ["Stronger", "Made Up (feat. Somebody)"]]);
  });

  it("keeps a whole answer for the visit, and asks again after half of one or none", async () => {
    let reply: unknown = new Response("", { status: 500 });
    const asked = answers(() => reply);
    const run = await load();
    const go = async () => {
      let last = 0;
      await run("Nobody Real", "Made Up LP", ["Made Up"], (s) => (last = s.size));
      return last;
    };
    expect(await go()).toBe(0);
    reply = { tracks: [{ title: "Made Up", samples: [found] }], whole: false };
    expect(await go()).toBe(1);
    reply = { tracks: [{ title: "Made Up", samples: [found] }], whole: true };
    expect(await go()).toBe(1);
    expect(await go()).toBe(1);
    expect(asked).toHaveLength(3);
  });
});
