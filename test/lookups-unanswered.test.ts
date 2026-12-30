import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as album } from "@/app/api/album/route";
import { GET as albums } from "@/app/api/albums/route";
import { GET as preview } from "@/app/api/preview/route";
import { GET as sampleCover } from "@/app/api/sample-cover/route";
import { GET as songs } from "@/app/api/songs/route";

/** "Nobody has it" and "nobody answered" are different sentences on the page, so they are different answers here. */
const ask = (get: (r: NextRequest) => Promise<Response>, path: string) => get(new NextRequest(`https://pulsar.example/api/${path}?artist=Beach%20House&title=Bloom`));
const world = (itunes: () => Response, deezer: () => Response) => vi.stubGlobal("fetch", async (url: string) => (String(url).includes("itunes.apple.com") ? itunes() : deezer()));
const nothing = () => Response.json({ results: [], data: [] });
const down = () => new Response("", { status: 503 });
const busy = () => Response.json({ error: { type: "Exception", message: "Quota limit exceeded", code: 4 } });
const gone = (): Response => {
  throw new TypeError("fetch failed");
};

afterEach(() => vi.unstubAllGlobals());

describe.each([
  ["a track list", album, "album"],
  ["a song to play", preview, "preview"],
] as const)("%s", (_, get, path) => {
  it("isn't there when everybody looked and found none", async () => {
    world(nothing, nothing);
    expect((await ask(get, path)).status).toBe(404);
  });

  it("couldn't be looked up when one of them wouldn't say, and that isn't kept", async () => {
    // The one that is down may be the one that has it.
    for (const [a, b] of [[down, down], [gone, gone], [down, busy], [gone, busy], [down, nothing], [nothing, gone], [nothing, busy]] as const) {
      world(a, b);
      const res = await ask(get, path);
      expect(res.status).toBe(502);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });
});

describe("the second place to look", () => {
  it("is asked when the first is down, and its songs are the answer", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (String(url).includes("itunes")) return down();
      if (String(url).includes("/search/album")) return Response.json({ data: [{ id: 5, title: "Bloom", artist: { name: "Beach House" } }] });
      return Response.json({ release_date: "2012-05-15", tracks: { data: [{ track_position: 1, title: "Myth", duration: 258 }] } });
    });
    const res = await ask(album, "album");
    expect(res.status).toBe(200);
    // Deezer's day is its edition's: with nobody to say when the record came out, there is no saying.
    expect(await res.json()).toMatchObject({ releaseDate: null, tracks: [{ number: 1, title: "Myth", durationMs: 258_000, previewUrl: null }] });
  });
});

describe("a sampled song's sleeve", () => {
  const recording = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
  const get = (n: number) => sampleCover(new NextRequest(`https://pulsar.example/api/sample-cover?mbid=${recording(n)}`));
  const groups = { "release-groups": [{ id: "live", "secondary-types": ["Live"] }, { id: "studio" }] };
  const both = (mb: () => Response, archive: () => Response) => vi.stubGlobal("fetch", async (url: string) => (String(url).includes("musicbrainz.org") ? mb() : archive()));

  it("is the studio record's, and is kept", async () => {
    both(() => Response.json(groups), () => new Response(null, { status: 200 }));
    const res = await get(1);
    expect(await res.json()).toEqual({ url: "https://coverartarchive.org/release-group/studio/front-250" });
    expect(res.headers.get("cache-control")).toContain("max-age=2592000");
  });

  it("isn't there when they say so, and couldn't be looked up when they don't", async () => {
    for (const [n, mb, archive, status] of [
      [2, () => Response.json({ "release-groups": [] }), down, 404],
      [3, () => Response.json(groups), () => new Response("", { status: 404 }), 404],
      [4, () => Response.json(groups), down, 502],
      [5, () => new Response("", { status: 500 }), down, 502],
    ] as const) {
      both(mb, archive);
      const res = await get(n);
      expect(res.status).toBe(status);
      if (status === 502) expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });
});

describe.each([
  ["records", albums, "albums", "releases"],
  ["songs", songs, "songs", "songs"],
] as const)("a search for %s", (_, get, path, list) => {
  const look = async () => {
    const res = await get(new NextRequest(`https://pulsar.example/api/${path}?q=bloom`));
    return { status: res.status, kept: /max-age=\d/.test(res.headers.get("cache-control") ?? ""), found: ((await res.json()) as Record<string, unknown[]>)[list].length };
  };

  it("finds nothing, and that is kept, only when everybody has looked", async () => {
    world(nothing, nothing);
    expect(await look()).toEqual({ status: 200, kept: true, found: 0 });
    // Deezer says it is over its limit with a 200: that was an empty list, kept for a day.
    for (const [a, b] of [[down, nothing], [nothing, busy], [gone, busy], [nothing, down]] as const) {
      world(a, b);
      expect(await look()).toEqual({ status: 502, kept: false, found: 0 });
    }
  });

  it("doesn't ask one that hung a second time", async () => {
    vi.useFakeTimers();
    let apple = 0;
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      if (!String(url).includes("itunes")) return Promise.resolve(nothing());
      apple++;
      return new Promise((_ok, no) => setTimeout(() => no(init?.signal?.reason ?? new Error("late")), 6_000));
    });
    const going = look();
    await vi.advanceTimersByTimeAsync(6_100);
    expect((await going).status).toBe(502);
    expect(apple).toBe(1);
    vi.useRealTimers();
  });
});
