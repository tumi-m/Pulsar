import { afterEach, describe, expect, it, vi } from "vitest";
import { bestCover, coversFor, titleScore } from "@/lib/covers";

const hit = (artist: string, names: string[], url = names[0]) => ({ artist, names, url });

describe("titleScore", () => {
  it("knows an edition from another record", () => {
    expect(titleScore("SOS", "SOS")).toBe(3);
    expect(titleScore("GNX - Single", "GNX")).toBeGreaterThanOrEqual(2);
    expect(titleScore("Brat (Deluxe)", "Brat")).toBeGreaterThanOrEqual(2);
    expect(titleScore("Fight the Power", "Power")).toBe(0);
    expect(titleScore("Power Trip", "Power")).toBe(0);
    expect(titleScore("The Miseducation of Lauryn Hill Unplugged", "The Miseducation of Lauryn Hill")).toBe(1);
  });
  it("compares titles that aren't in Latin letters", () => {
    expect(titleScore("深海", "深海")).toBe(3);
    expect(titleScore("深海", "空洞です")).toBe(0);
  });
});

describe("bestCover", () => {
  it("never takes another artist's record of the same name", () => {
    expect(bestCover([hit("Some Band", ["SOS"])], "SZA", "SOS")).toBeNull();
  });
  it("prefers the album of that name to a compilation with the song on it", () => {
    const hits = [hit("Marvin Gaye", ["Number 1's", "What's Going On"], "comp"), hit("Marvin Gaye", ["What's Going On", "What's Going On"], "album")];
    expect(bestCover(hits, "Marvin Gaye", "What's Going On")).toBe("album");
  });
  it("finds a song by its own name", () => {
    expect(bestCover([hit("Bill Withers", ["Still Bill", "Lean on Me"], "still")], "Bill Withers", "Lean on Me")).toBe("still");
  });
  it("matches a compilation on its title alone, and exactly", () => {
    expect(bestCover([hit("Nobody", ["Chill Drives, Vol. 2"])], "Various Artists", "Chill Drives")).toBeNull();
    expect(bestCover([hit("Nobody", ["Chill Drives"])], "Various Artists", "Chill Drives")).toBe("Chill Drives");
  });
});

describe("coversFor", () => {
  afterEach(() => vi.unstubAllGlobals());
  const drain = async (artist: string, title: string) => {
    const it = coversFor(artist, title);
    const urls: string[] = [];
    for (;;) {
      const n = await it.next();
      if (n.done) return { urls, ...n.value };
      urls.push(n.value);
    }
  };
  it("asks Deezer when iTunes refuses, and says the answer isn't final", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("itunes")) return new Response("", { status: 403 });
      if (url.includes("deezer.com/search/album")) return Response.json({ data: [{ title: "Lungu Boy", artist: { name: "Asake" }, cover_xl: "dz" }] });
      return Response.json({ data: [], "release-groups": [] });
    }));
    expect(await drain("Asake", "Lungu Boy")).toEqual({ urls: ["dz"], sure: false });
  });
  it("is sure there is none only when every catalogue answered", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ results: [], data: [], "release-groups": [] })));
    expect(await drain("Nobody", "Nothing")).toEqual({ urls: [], sure: true });
  });
  it("stops at the first catalogue that has it", async () => {
    const f = vi.fn(async (_url: string) => Response.json({ results: [{ artistName: "Sade", collectionName: "Diamond Life", artworkUrl100: "https://x/100x100bb.jpg" }] }));
    vi.stubGlobal("fetch", f);
    const first = await coversFor("Sade", "Diamond Life").next();
    expect(first.value).toBe("https://x/1200x1200bb.jpg");
    expect(f).toHaveBeenCalledTimes(2);
  });
});
