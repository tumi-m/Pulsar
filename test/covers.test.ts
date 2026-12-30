import { afterEach, describe, expect, it, vi } from "vitest";
import { bestCover, coversFor } from "@/lib/covers";

const hit = (artist: string, names: string[], url = names[0]) => ({ artist, names, url });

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
  it("takes no cover of a remix or a live take: it is another sleeve", () => {
    expect(bestCover([hit("Adele", ["Hello (Live at the BBC)"]), hit("Adele", ["Hello (Remixes) - EP"])], "Adele", "Hello")).toBeNull();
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
  it("doesn't hold a wall of covers up behind the slowest catalogue", async () => {
    // Everything answers at once and has nothing; MusicBrainz takes one a second.
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ results: [], data: [], "release-groups": [] })));
    const { _resetMusicbrainz } = await import("@/lib/musicbrainz");
    _resetMusicbrainz();
    const t0 = Date.now();
    const sure = await Promise.all(
      Array.from({ length: 14 }, async (_, i) => {
        const covers = coversFor("Nobody Real", `Made Up ${i}`);
        for (;;) {
          const next = await covers.next();
          if (next.done) return next.value.sure;
        }
      })
    );
    expect(Date.now() - t0).toBeLessThan(3_500);
    // The ones that didn't get a turn don't say there is no cover.
    expect(sure.filter(Boolean).length).toBeGreaterThanOrEqual(4);
    expect(sure.filter((x) => !x).length).toBeGreaterThanOrEqual(5);
    _resetMusicbrainz();
  });
  it("doesn't wait out a catalogue that has hung before it asks the next", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      if (url.includes("deezer.com/search/album")) return Promise.resolve(Response.json({ data: [{ title: "Lungu Boy", artist: { name: "Asake" }, cover_xl: "dz" }] }));
      if (!url.includes("itunes")) return Promise.resolve(Response.json({ data: [], "release-groups": [] }));
      return new Promise<Response>((_, no) => init?.signal?.addEventListener("abort", () => no(new Error("too long"))));
    }));
    const t0 = Date.now();
    expect((await coversFor("Asake", "Lungu Boy").next()).value).toBe("dz");
    expect(Date.now() - t0).toBeLessThan(3_200);
  });
  it("stops at the first catalogue that has it", async () => {
    const f = vi.fn(async (_url: string) => Response.json({ results: [{ artistName: "Sade", collectionName: "Diamond Life", artworkUrl100: "https://x/100x100bb.jpg" }] }));
    vi.stubGlobal("fetch", f);
    const first = await coversFor("Sade", "Diamond Life").next();
    expect(first.value).toBe("https://x/1200x1200bb.jpg");
    // An album of theirs with the very name: its songs needn't be asked about.
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("asks for a song when no album is called that, and does without when that is refused", async () => {
    const row = (name: string, song?: string) => ({ artistName: "Sade", collectionName: name, trackName: song, artworkUrl100: `https://x/${encodeURIComponent(name)}/100x100bb.jpg` });
    let songs = true;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (!url.includes("entity=song")) return Response.json({ results: [row("Diamond Life (Remastered)")] });
      return songs ? Response.json({ results: [row("Diamond Life", "Smooth Operator")] }) : new Response("", { status: 403 });
    }));
    expect((await coversFor("Sade", "Smooth Operator").next()).value).toContain("/Diamond%20Life/");
    songs = false;
    expect((await coversFor("Sade", "Diamond Life").next()).value).toContain("Remastered");
  });
});
