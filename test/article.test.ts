import { afterEach, describe, expect, it, vi } from "vitest";
import { articleOn, isAbout, worthReading } from "@/lib/lookup/article";

const page = (title: string, extract: string, more = {}) => ({ pageid: 1, title, extract, ...more });

describe("whose article it is", () => {
  it("tells apart records that share a name", () => {
    const green = { artist: "Weezer", title: "Weezer (Green Album)" };
    const says = (colour: string, year: number) => page(`Weezer (${colour} Album)`, `Weezer, also known as the ${colour} Album, is a studio album by the American rock band Weezer, released on May 10, ${year}.`);
    expect(isAbout(says("Green", 2001), green)).toBe(true);
    expect(isAbout(says("Blue", 1994), green)).toBe(false);
    // Only called Weezer, and the year says which.
    expect(isAbout(says("Blue", 1994), { artist: "Weezer", title: "Weezer", year: "1994" })).toBe(true);
    expect(isAbout(says("Green", 2001), { artist: "Weezer", title: "Weezer", year: "1994" })).toBe(false);
    const swift = page("1989 (Taylor Swift album)", "1989 is the fifth studio album by the American singer-songwriter Taylor Swift.");
    expect(isAbout(swift, { artist: "Taylor Swift", title: "1989" })).toBe(true);
    expect(isAbout(swift, { artist: "Taylor Swift", title: "1989 (Taylor's Version)" })).toBe(false);
  });

  const slowdive = { artist: "Slowdive", title: "Slowdive" };
  it("tells a record from the band it is named after, and a song from an album", () => {
    expect(isAbout(page("Slowdive", "Slowdive are an English rock band that formed in Reading in 1989. Their first album was Just for a Day."), slowdive)).toBe(false);
    expect(isAbout(page("Slowdive (album)", "Slowdive is the fourth studio album by English rock band Slowdive."), slowdive)).toBe(true);
    const thriller = { artist: "Michael Jackson", title: "Thriller" };
    const song = page("Thriller (song)", "\"Thriller\" is a song by the American singer Michael Jackson, from the album of the same name.");
    expect(isAbout(song, thriller)).toBe(false);
    expect(isAbout(song, { ...thriller, song: true })).toBe(true);
  });
  it("wants the artist in so many words, and never a list of things by that name", () => {
    expect(isAbout(page("Bloom (album)", "Bloom is the debut album by a chairmaker from Leeds."), { artist: "Air", title: "Bloom" })).toBe(false);
    expect(isAbout(page("Moanin' (Art Blakey and the Jazz Messengers album)", "Moanin' is a studio album by Art Blakey and the Jazz Messengers."), { artist: "Art Blakey & The Jazz Messengers", title: "Moanin'" })).toBe(true);
    expect(isAbout(page("Blue", "Blue is an album by Joni Mitchell.", { pageprops: { disambiguation: "" } }), { artist: "Joni Mitchell", title: "Blue" })).toBe(false);
  });
});

it("leaves out the lists and stops at the end of a sentence", () => {
  const text = "It is an album.\n\n== Recording ==\nMade in a barn.\n\n== Charts ==\n\n=== Weekly charts ===\nNo. 1\n\n== Legacy ==\n\n=== Accolades ===\nBest barn.\n\n=== Influence ===\nMany barns.";
  expect(worthReading(text)).toBe("It is an album.\n\nRecording:\nMade in a barn.\n\nInfluence:\nMany barns.");
  const long = worthReading(`${"A sentence about it. ".repeat(1_000)}`);
  expect(long.length).toBeLessThanOrEqual(15_000);
  expect(long.endsWith("it.")).toBe(true);
});

describe("asking", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("finds it, then reads it, and says so when nobody answers", async () => {
    const asked: URL[] = [];
    const whole = "Bloom is the fourth studio album by American duo Beach House. ".repeat(6);
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      asked.push(new URL(u));
      return Response.json({ query: { pages: asked.length === 1 ? [page("Bloom", "Bloom may refer to"), { ...page("Bloom (Beach House album)", "Bloom is the fourth studio album by American duo Beach House."), pageid: 7 }] : [{ pageid: 7, title: "Bloom (Beach House album)", extract: whole, fullurl: "https://en.wikipedia.org/wiki/Bloom_(Beach_House_album)" }] } });
    }));
    expect(await articleOn({ artist: "Beach House", title: "Bloom (Deluxe)" })).toEqual({ title: "Bloom (Beach House album)", url: "https://en.wikipedia.org/wiki/Bloom_(Beach_House_album)", text: whole.trim() });
    expect(asked[0].searchParams.get("gsrsearch")).toBe('"Bloom" Beach House album');
    expect(asked[1].searchParams.get("pageids")).toBe("7");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no line"); }));
    await expect(articleOn({ artist: "Beach House", title: "Bloom" })).rejects.toThrow(/no answer/);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "ratelimited" } })));
    await expect(articleOn({ artist: "Beach House", title: "Bloom" })).rejects.toThrow();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ batchcomplete: true })));
    expect(await articleOn({ artist: "Beach House", title: "Bloom" })).toBeNull();
  });
});
