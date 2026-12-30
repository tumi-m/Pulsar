import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as album } from "@/app/api/album/route";
import { GET as preview } from "@/app/api/preview/route";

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
  it("isn't there when somebody looked and found none", async () => {
    for (const [a, b] of [[nothing, nothing], [down, nothing], [nothing, gone]] as const) {
      world(a, b);
      expect((await ask(get, path)).status).toBe(404);
    }
  });

  it("couldn't be looked up when neither would say, and that isn't kept", async () => {
    for (const [a, b] of [[down, down], [gone, gone], [down, busy], [gone, busy]] as const) {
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
