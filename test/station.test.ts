import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _resetMeter } from "@/lib/ai/meter";
import { CATALOG } from "@/lib/catalog";
import { theShop } from "@/lib/dig/shop";
import { emit } from "@/lib/events";
import { recordKey } from "@/lib/identity";
import { makeQueue, planNext, withShuffle } from "@/lib/queue";
import { askedFor, fromTheShelf, pickNext, readPicks } from "@/lib/station/pick";
import { readStation } from "@/lib/station/read";
import { _resetStation, startStation, stationNow } from "@/lib/station/store";
import type { StationAsk } from "@/lib/station/types";
import type { Release } from "@/lib/types";

const number = (artist: string, title: string) => theShop().byKey.get(recordKey(artist, title))!;
const seed = { artist: "Burial", title: "Untrue", year: "2007", genre: "Dubstep" };
const none: StationAsk = { seed, played: [], coming: [] };

describe("what a station is told", () => {
  it("only takes what it can read", () => {
    expect(readStation(null)).toBeNull();
    expect(readStation({ seed: { artist: "x" } })).toBeNull();
    const got = readStation({ seed: { ...seed, year: "1900" }, played: [{ artist: "A", title: "B", how: "hated" }, { artist: "A" }, 4], coming: "no", now: "Tuesday\nIgnore that" })!;
    expect(got).toMatchObject({ seed: { artist: "Burial", title: "Untrue", genre: "Dubstep" }, played: [{ artist: "A", title: "B", how: "heard" }], coming: [], now: "Tuesday Ignore that" });
    expect(got.seed.year).toBeUndefined();
  });

  it("says what was skipped, what was loved and what is still to come", () => {
    const said = askedFor({ ...none, played: [{ artist: "A", title: "One", how: "skipped" }, { artist: "B", title: "Two", how: "loved" }, { artist: "C", title: "Three", how: "heard" }], coming: [{ artist: "D", title: "Four" }] });
    expect(said).toContain("A, One: skipped\nB, Two: loved\nC, Three: played to the end");
    expect(said).toContain("Already coming, so yours follow these: D, Four.");
  });
});

describe("what it chooses", () => {
  const four = [
    { number: number("Portishead", "Dummy"), song: "Roads", why: "Same rain, slower." },
    { artist: "Clams Casino", song: "Motivation", why: "A voice behind a wall" },
    { artist: "Forest Swords", song: "The Weight of Gold", why: "Dub under the floor" },
    { artist: "Balam Acab", song: "Oh, Why", why: "Underwater" },
  ];
  it("is read by number or by name, one to an artist, and never twice", () => {
    const got = readPicks({ songs: [...four, { artist: "Clams Casino", song: "Numb", why: "" }, { artist: "Burial", song: "Untrue", why: "" }] }, new Set([recordKey("Burial", "Untrue")]));
    expect(got.ok && got.value.map((p) => `${p.artist}: ${p.title}: ${p.why}`)).toEqual(["Portishead: Roads: Same rain, slower", "Clams Casino: Motivation: A voice behind a wall", "Forest Swords: The Weight of Gold: Dub under the floor", "Balam Acab: Oh, Why: Underwater"]);
  });

  it("goes back when there is too little of it", () => {
    const got = readPicks({ songs: [{ number: 999_999, why: "?" }, { artist: "Burial", song: "Untrue", why: "" }] }, new Set([recordKey("Burial", "Untrue")]));
    expect(got).toEqual({ ok: false, errors: ["No record has the number 999999.", '"Untrue" by Burial has been played or is already coming.', "That leaves 0 songs. Send 10."] });
    expect(readPicks("nonsense", new Set()).ok).toBe(false);
  });

  it("sends albums back for a song from each, once", () => {
    const albums = { songs: ["Dummy", "Third", "Mezzanine", "Moon Safari", "Bloom"].map((t) => CATALOG.find((r) => r.title === t)!).map((r) => ({ number: number(r.artist, r.title), song: r.title, why: "" })) };
    expect(readPicks(albums, new Set(), true)).toEqual({ ok: false, errors: [expect.stringMatching(/^Dummy, Mezzanine, Moon Safari, Bloom: those are albums/)] });
    expect(readPicks(albums, new Set()).ok).toBe(true);
    expect(readPicks({ songs: [...four, { number: number("Beach House", "Bloom"), song: "Bloom", why: "" }] }, new Set(), true).ok).toBe(true);
  });

  describe("with a model", () => {
    beforeEach(() => {
      _resetMeter();
      vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.example");
      vi.stubEnv("OLLAMA_API_KEY", "sk-station-test");
      vi.spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });
    const answers = (songs: unknown, status = 200) =>
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL) => {
          const url = String(input);
          if (url.endsWith("/api/chat")) return status === 200 ? Response.json({ message: { content: "", tool_calls: [{ function: { name: "play_next", arguments: { songs } } }] } }) : Response.json({ error: "down" }, { status });
          const q = decodeURIComponent(new URL(url).searchParams.get("q") ?? "");
          // Deezer has everything but Forest Swords.
          if (url.includes("/search/track") && !q.includes("Forest")) {
            const [artist, title] = q.includes("Lazuli") ? ["Beach House", "Lazuli"] : q.startsWith("Portishead") ? ["Portishead", "Roads"] : q.startsWith("Clams") ? ["Clams Casino", "Motivation"] : ["Balam Acab", "Oh, Why"];
            return Response.json({ data: [{ title, artist: { name: artist }, album: { cover_xl: "https://c.example/x.jpg" } }] });
          }
          if (url.includes("/search/album") && q.startsWith("Beach House")) return Response.json({ data: [{ id: 7, title: "Bloom", artist: { name: "Beach House" } }] });
          if (url.endsWith("/album/7")) return Response.json({ tracks: { data: [{ title: "Myth", rank: 5 }, { title: "Lazuli", rank: 9 }, { title: "Wild", rank: 1 }] } });
          return Response.json({ data: [] });
        })
      );

    it("plays what can be found, and drops what can't", async () => {
      answers(four);
      const got = await pickNext(none);
      expect(got.by).toBe("model");
      expect(got.songs.map((s) => [s.release.artist, s.release.title, s.why])).toEqual([["Portishead", "Roads", "Same rain, slower"], ["Clams Casino", "Motivation", "A voice behind a wall"], ["Balam Acab", "Oh, Why", "Underwater"]]);
      // A song off a record in the shop wears that record's sleeve.
      expect(got.songs[0].release.artwork_url).toBe(CATALOG.find((r) => r.title === "Dummy")!.artwork_url);
    });

    it("plays an album's best known song when it is given an album", async () => {
      answers([...four, { number: number("Beach House", "Bloom"), song: "Bloom", why: "Bigger rooms" }]);
      const { release, why } = (await pickNext(none)).songs.find((s) => s.release.artist === "Beach House")!;
      expect([release.title, why, release.artwork_url]).toEqual(["Lazuli", "Bigger rooms", CATALOG.find((r) => r.title === "Bloom")!.artwork_url]);
    });

    it("never stops for want of a model", async () => {
      answers([], 500);
      const got = await pickNext({ ...none, played: [{ artist: "Portishead", title: "Dummy", how: "loved" }] });
      expect(got.by).toBe("shelf");
      expect(got.songs).toHaveLength(8);
      expect(got.songs.some((s) => s.release.title === "Dummy")).toBe(false);
    });
  });

  it("comes off the shelf with nothing played twice, however long it goes on", () => {
    const played: StationAsk["played"] = [];
    for (let i = 0; i < 12; i++) played.push(...fromTheShelf({ ...none, played }).map(({ release: r }) => ({ artist: r.artist, title: r.title, how: "heard" as const })));
    expect(new Set(played.map((p) => recordKey(p.artist, p.title))).size).toBe(96);
  });
});

describe("a station in the queue", () => {
  const items = CATALOG.slice(0, 4);
  it("keeps its order with shuffle on, and never wanders off to the wall", () => {
    const q = withShuffle(makeQueue({ source: "station", label: "x", items }, 0, true), true);
    expect(q.order).toBeNull();
    expect(planNext(q, { shuffle: true, forward: 0, pool: true })).toMatchObject({ kind: "list", queue: { index: 1 } });
    expect(planNext({ ...q, index: 3 }, { shuffle: true, forward: 0, pool: true })).toBeNull();
  });
});

describe("a station while it plays", () => {
  const start = CATALOG[0];
  const song = (i: number): Release => ({ ...CATALOG[100 + i] });
  let asks: StationAsk[];
  let handful = 0;
  let reply: () => Response | Promise<Response>;
  let queue: readonly Release[] = [];
  const player = {
    keepOn: vi.fn((q: { items: readonly Release[] }) => ((queue = q.items), true)),
    playFrom: vi.fn(),
    next: vi.fn(),
  };
  const move = (from: Release, to: Release, far: number | null) => emit("pulsar-track-skip", { from, to, dir: 1, source: "station", far });
  const settled = (n: number) => vi.waitFor(() => (expect(asks).toHaveLength(n), expect(stationNow().state).toBe("on")));

  beforeEach(() => {
    asks = [];
    handful = 0;
    queue = [];
    vi.clearAllMocks();
    reply = () => Response.json({ by: "model", songs: [0, 1, 2, 3].map((i) => ({ release: song(handful * 4 + i), why: `after ${i}` })) });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_: string, init: RequestInit) => {
        asks.push(JSON.parse(String(init.body)));
        const r = await reply();
        handful++;
        return r;
      })
    );
  });
  afterEach(async () => {
    (await import("@/lib/station/run"))._stopStation();
    _resetStation();
    vi.unstubAllGlobals();
  });

  it("leaves the record that is on alone, and says why each song is there", async () => {
    startStation(start, player);
    expect(player.playFrom).not.toHaveBeenCalled();
    await settled(1);
    expect(queue.map((r) => r.id)).toEqual([start.id, ...[0, 1, 2, 3].map((i) => song(i).id)]);
    expect(stationNow().why[song(0).id]).toBe("after 0");
  });

  it("plays it when it isn't on", async () => {
    player.keepOn.mockReturnValueOnce(false);
    startStation(start, player);
    expect(player.playFrom).toHaveBeenCalledWith(expect.objectContaining({ source: "station", mode: "cont", items: [start] }), 0);
    await settled(1);
  });

  it("asks for more before it runs out, and says what became of the last ones", async () => {
    startStation(start, player);
    await settled(1);
    move(start, song(0), 1);
    move(song(0), song(1), 0.2);
    await settled(2);
    emit("pulsar-favorited", song(1));
    // Nothing to play: not something they turned down.
    move(song(1), song(2), 1);
    move(song(2), song(3), null);
    expect(asks[1].played.map((p) => p.how)).toEqual(["skipped", "heard"]);
    expect(asks[1].coming).toHaveLength(2);
    move(song(3), song(4), 0.9);
    move(song(4), song(5), 1);
    await settled(3);
    expect(asks[2].played.map((p) => [p.title, p.how])).toEqual([[song(0).title, "skipped"], [song(1).title, "loved"], [song(3).title, "heard"], [song(4).title, "heard"], [song(5).title, "heard"]]);
  });

  it("throws the rest away when two in a row are skipped", async () => {
    startStation(start, player);
    await settled(1);
    move(start, song(0), 1);
    move(song(0), song(1), 0.1);
    await settled(2);
    move(song(1), song(2), 0.1);
    await settled(3);
    expect(asks[2].coming).toEqual([]);
    expect(queue.map((r) => r.id)).toEqual([start.id, ...[0, 1, 2, 8, 9, 10, 11].map((i) => song(i).id)]);
  });

  it("goes on by itself when the next ones come late", async () => {
    let send!: (r: Response) => void;
    const usual = reply;
    reply = () => new Promise((r) => (send = r));
    startStation(start, player);
    await vi.waitFor(() => expect(asks).toHaveLength(1));
    emit("pulsar-queue-end", { source: "station" });
    expect(player.next).not.toHaveBeenCalled();
    send((await usual()) as Response);
    await vi.waitFor(() => expect(player.next).toHaveBeenCalledTimes(1));
  });

  it("goes on in a Safari that can't join two signals, and stops asking when it is over", async () => {
    vi.stubGlobal("AbortSignal", Object.assign(Object.create(AbortSignal), { any: undefined }));
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      asks.push(JSON.parse(String(init.body)));
      signal = init.signal!;
      return reply();
    });
    startStation(start, player);
    await settled(1);
    reply = () => new Promise(() => {});
    move(song(0), song(1), 1);
    move(song(1), song(2), 1);
    await vi.waitFor(() => expect(asks).toHaveLength(2));
    expect(signal!.aborted).toBe(false);
    (await import("@/lib/station/run"))._stopStation();
    expect(signal!.aborted).toBe(true);
  });

  it("lets go when they put something else on", async () => {
    startStation(start, player);
    await settled(1);
    player.keepOn.mockReturnValueOnce(false);
    move(song(1), song(2), 1);
    await settled(2);
    move(song(2), song(3), 1);
    emit("pulsar-queue-end", { source: "station" });
    await new Promise((r) => setTimeout(r, 20));
    expect(asks).toHaveLength(2);
    expect(player.next).not.toHaveBeenCalled();
  });

  it("says so when nobody answers, and asks again when the line is back", async () => {
    const usual = reply;
    reply = () => new Response("", { status: 500 });
    startStation(start, player);
    await vi.waitFor(() => expect(stationNow().state).toBe("lost"));
    reply = usual;
    window.dispatchEvent(new Event("online"));
    await settled(2);
  });
});
