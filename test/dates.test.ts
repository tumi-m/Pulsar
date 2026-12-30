import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cameOut, isGuess } from "@/agent/dates";
import { _resetDeezer } from "@/lib/deezer";
import { bothBy, daysBy, firstOut, properTitle } from "@/lib/lookup/dates";
import { _resetMusicbrainz } from "@/lib/musicbrainz";

const cover = (c: string) => `https://cdn/images/cover/${c.repeat(32)}/1000x1000-000000-80-0-0.jpg`;
const record = { artist: "Weezer", title: "Weezer", artwork_url: cover("b") };
const later = () => Date.now() + 10_000;
const says = (data: unknown[], dates: Record<number, string>) =>
  vi.stubGlobal("fetch", async (url: string) => Response.json(url.includes("/search/") ? { data } : { release_date: dates[Number(/album\/(\d+)/.exec(url)![1])] }));

beforeEach(() => _resetDeezer());
afterEach(() => vi.unstubAllGlobals());

describe("the day a record really came out", () => {
  it("doubts a date that is the day it was found, or after, from when that was a guess", () => {
    const found = "2026-09-06T14:00:00+00:00";
    expect(isGuess({ release_date: "2026-09-06", created_at: found })).toBe(true);
    expect(isGuess({ release_date: "2026-12-22", created_at: found })).toBe(true);
    expect(isGuess({ release_date: "1983-10-14", created_at: found })).toBe(false);
    // Found since, when only what has a date is saved.
    expect(isGuess({ release_date: "2026-12-26", created_at: "2026-12-26T15:00:00+00:00" })).toBe(false);
  });

  it("tells two of the same name apart by the sleeve", async () => {
    const all = [
      { id: 1, title: "Weezer", cover_xl: cover("a"), artist: { name: "Weezer" } },
      { id: 2, title: "Weezer", cover_xl: cover("b"), artist: { name: "Weezer" } },
    ];
    says(all, { 1: "1994-05-10", 2: "2001-05-15" });
    expect(await cameOut(record, later())).toBe("2001-05-15");
  });

  it("takes nobody else's, and no date that isn't one", async () => {
    says([{ id: 1, title: "Weezer", artist: { name: "Weezer Tribute" } }, { id: 2, title: "Weezer (Live)x", artist: { name: "Weezer" } }], { 1: "1999-01-01", 2: "1999-01-01" });
    expect(await cameOut(record, later())).toBeNull();
    says([{ id: 3, title: "Weezer", artist: { name: "Weezer" } }], { 3: "0000-00-00" });
    expect(await cameOut(record, later())).toBeNull();
  });
});

describe("a name with what is on it after it", () => {
  it.each([
    ["Bob Marley & The Wailers", "Legend – The Best Of Bob Marley & The Wailers", "Legend"],
    ["Bob Marley & The Wailers", "Legend: The Best of Bob Marley and the Wailers", "Legend"],
    ["Bob Marley", "Legend (The Very Best of Bob Marley & The Wailers)", "Legend"],
    // Somebody else's best, no name before it, or something else after it.
    ["Various Artists", "Legend – The Best Of Bob Marley", "Legend – The Best Of Bob Marley"],
    ["Bob Marley", "The Best of Bob Marley", "The Best of Bob Marley"],
    ["Bob Marley & The Wailers", "Natural Mystic: The Legend Lives On", "Natural Mystic: The Legend Lives On"],
    ["Sting", "Fields of Gold: The Best of Both Worlds", "Fields of Gold: The Best of Both Worlds"],
  ])("%s, %s", (artist, title, is) => expect(properTitle({ artist, title })).toBe(is));

  const shop = (...rows: [string, string][]) =>
    vi.stubGlobal("fetch", async () => Response.json({ results: rows.map(([collectionName, releaseDate]) => ({ artistName: "The Act", collectionName, releaseDate: `${releaseDate}T07:00:00Z` })) }));
  it("has the day of the record it is", async () => {
    shop(["Legend – The Best of The Act", "1984-05-08"]);
    expect((await firstOut({ artist: "The Act", title: "Legend" })).date).toBe("1984-05-08");
  });
  it("comes after the one that is called just that", async () => {
    shop(["Legend – The Best of The Act", "1999-05-08"], ["Legend", "1971-01-02"]);
    expect((await firstOut({ artist: "The Act", title: "Legend" })).date).toBe("1971-01-02");
  });
});

/* What the two of them really said on 30 December 2026, of records people have. */
type Shop = [title: string, day: string][];
type Book = [title: string, first: string, kind: string, credit?: string, artist?: string][];
function catalogues(who: string, shop: Shop | null, book: Book | null, count?: number) {
  const asked: string[] = [];
  _resetMusicbrainz();
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(String(input));
    asked.push(url.searchParams.get("query") ?? url.searchParams.get("term") ?? "");
    if (url.host === "itunes.apple.com") return shop ? Response.json({ results: shop.map(([collectionName, d]) => ({ artistName: who, collectionName, releaseDate: `${d}T08:00:00Z` })) }) : new Response(null, { status: 500 });
    if (!book) return new Response(null, { status: 500 });
    return Response.json({ count: count ?? book.length, "release-groups": book.map(([title, first, kind, credit = who, artist = credit]) => ({ title, "first-release-date": first, "primary-type": kind, "artist-credit": [{ name: credit, artist: { name: artist } }] })) });
  });
  return asked;
}

describe("when a shop has the day it was put up again", () => {
  const day = async (artist: string, title: string) => (await firstOut({ artist, title })).date;
  const both = async (artist: string, title: string) => [await day(artist, title), (await daysBy(artist)).day({ artist, title })];

  it.each<[string, string, Shop, Book, string]>([
    ["Burial", "Rival Dealer", [["Rival Dealer - EP", "2014-07-01"]], [["Rival Dealer", "2013-12-11", "EP"]], "2013-12-11"],
    ["Black Coffee", "Pieces of Me", [["Pieces of Me", "2016-08-26"]], [["Pieces of Me", "2015-09-04", "Album"]], "2015-09-04"],
    ["Burial", "Truant", [["Truant - EP", "2014-07-01"]], [["Truant / Rough Sleeper", "2012-12-14", "Single"]], "2012-12-14"],
    // Two albums on one CD are neither of them.
    ["Fela Kuti", "Gentleman", [["Gentleman", "2013-03-04"]], [["Confusion / Gentleman", "2000-03-21", "Album"]], "2013-03-04"],
    // A month, or a year, isn't a day: it is as often when it was announced.
    ["Massive Attack", "100th Window", [["100th Window", "2003-01-01"]], [["100th Window", "2002-12", "Album"]], "2003-01-01"],
    // In the same year the shop's is the record's, and the book's is the pre-order's.
    ["DIIV", "Oshin", [["Oshin", "2012-06-26"]], [["Oshin", "2012-01-30", "Album"]], "2012-06-26"],
    // Nobody could have put anything in a shop that wasn't open.
    ["Underworld", "Dubnobasswithmyheadman", [["Dubnobasswithmyheadman", "1994-01-24"]], [["Dubnobasswithmyheadman", "1993-09-20", "Album"]], "1994-01-24"],
    ["Fela Kuti", "Original Sufferhead", [["Original Sufferhead", "1981-01-01"]], [["Original Sufferhead", "1991", "Album"]], "1981-01-01"],
    // Later in the book is a reissue.
    ["Four Tet", "Pink Remixes", [["Pink Remixes", "2006-09-26"]], [["Pink Remixes", "2014-02-25", "EP"]], "2006-09-26"],
  ])("%s, %s", async (artist, title, shop, book, is) => {
    catalogues(artist, shop, book);
    expect(await both(artist, title)).toEqual([is, is]);
  });

  it("asks no more than it has to", async () => {
    const asked = catalogues("Portishead", [["Dummy", "1994-08-22"]], []);
    await day("Portishead", "Dummy");
    expect(asked).toHaveLength(1);
  });

  it("takes the shop's word when the book won't answer, and doesn't call it unsure", async () => {
    catalogues("Burial", [["Rival Dealer - EP", "2014-07-01"]], null);
    expect(await firstOut({ artist: "Burial", title: "Rival Dealer" })).toEqual({ date: "2014-07-01", sure: true });
  });
});

describe("an EP", () => {
  const day = async (title: string, shop: Shop, book: Book, artist = "Burial") => (catalogues(artist, shop, book), [(await firstOut({ artist, title })).date, (await daysBy(artist)).day({ artist, title })]);
  it("is the one the book has under its name without the letters", async () => {
    expect(await day("Kindred EP", [["Kindred EP", "2014-07-01"]], [["Kindred", "2012-02-12", "EP"]])).toEqual(["2012-02-12", "2012-02-12"]);
    expect(await day("Cheetah EP", [["Cheetah - EP", "2016-07-08"]], [])).toEqual(["2016-07-08", "2016-07-08"]);
    expect(await day("glider ep", [], [["Glider", "1990-04-23", "EP"]], "my bloody valentine")).toEqual(["1990-04-23", "1990-04-23"]);
  });
  it("isn't the album of the same name", async () => {
    expect(await day("Slowdive EP", [["Slowdive", "2017-05-05"]], [["Slowdive", "2017-05-05", "Album"]], "Slowdive")).toEqual([null, null]);
    expect(await day("Slowdive EP", [["Slowdive", "2017-05-05"]], [["Slowdive", "2017-05-05", "Album"], ["Slowdive", "1990-11-05", "EP"]], "Slowdive")).toEqual(["1990-11-05", "1990-11-05"]);
    expect(await day("Slowdive", [["Slowdive", "2017-05-05"]], [["Slowdive", "2017-05-05", "Album"], ["Slowdive", "1990-11-05", "EP"]], "Slowdive")).toEqual(["2017-05-05", "2017-05-05"]);
  });
  it("is looked for in the book without the letters, and may be called just that", async () => {
    const asked = catalogues("Burial", [], []);
    await firstOut({ artist: "Burial", title: "Kindred EP" });
    expect(asked.at(-1)).toContain('releasegroup:"Kindred"');
    await firstOut({ artist: "Burial", title: "The EP" });
    expect(asked.at(-1)).toContain('releasegroup:"The EP"');
  });
});

describe("somebody credited by another name", () => {
  it("is found by their own", async () => {
    const asked = catalogues("Fela Kuti", [], [
      ["Expensive Shit / He Miss Road", "1999", "Album", "Fela Kuti"],
      ["Expensive Shit", "1975", "Album", "Fela Ransome Kuti", "Fela Kuti"],
    ]);
    expect((await firstOut({ artist: "Fela Kuti", title: "Expensive Shit" })).date).toBe("1975-01-01");
    expect((await daysBy("Fela Kuti")).day({ artist: "Fela Kuti", title: "Expensive Shit" })).toBe("1975-01-01");
    expect(asked.filter((q) => q.includes("artistname:"))).toHaveLength(2);
  });
  it.each([
    ["At Town Hall", "Nina Simone at Town Hall", "1959"],
    ["Nina at the Village Gate", "Nina Simone at The Village Gate", "1962"],
    ["Nina with Strings", "Nina Simone With Strings", "1966"],
    ["Nina Simone at Newport", "At Newport", "1960"],
  ])("and %s is %s", async (title, written, year) => {
    catalogues("Nina Simone", [], [["At Newport, at The Village Gate, and Elsewhere…", "1998", "Album"], [written, year, "Album"]]);
    expect((await firstOut({ artist: "Nina Simone", title })).date).toBe(`${year}-01-01`);
    expect((await daysBy("Nina Simone")).day({ artist: "Nina Simone", title })).toBe(`${year}-01-01`);
  });
  it("but a record named after them is that record", async () => {
    catalogues("Led Zeppelin", [], [["Led Zeppelin II", "1969-10-22", "Album"], ["Led Zeppelin", "1969-01-12", "Album"]]);
    const by = await daysBy("Led Zeppelin");
    expect(["Led Zeppelin", "Led Zeppelin II", "Led Zeppelin III"].map((title) => by.day({ artist: "Led Zeppelin", title }))).toEqual(["1969-01-12", "1969-10-22", null]);
  });
  it("and somebody else isn't", async () => {
    catalogues("Fela Kuti", [], [["Expensive Shit", "1975", "Album", "Seun Kuti", "Seun Kuti"]]);
    expect((await firstOut({ artist: "Fela Kuti", title: "Expensive Shit" })).date).toBeNull();
  });
});

describe("a question that takes longer than anybody waits", () => {
  const slowly = (ms: number) => {
    const heard: string[] = [];
    _resetMusicbrainz();
    vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
      if (String(input).includes("apple")) return Response.json({ results: [] });
      await new Promise((ok, no) => {
        setTimeout(ok, ms);
        init.signal!.addEventListener("abort", () => no(init.signal!.reason));
      });
      heard.push("all of it");
      return Response.json({ count: 0, "release-groups": [] });
    });
    return heard;
  };
  it("is given up on in time, and goes on without them", async () => {
    const heard = slowly(200);
    const from = Date.now();
    expect((await bothBy("Fela Kuti", from + 50))[1]).toBeNull();
    expect(Date.now() - from).toBeLessThan(150);
    expect(heard).toEqual([]);
    await vi.waitFor(() => expect(heard).toEqual(["all of it"]));
  });
  it("isn't put a second time when it is refused after that", async () => {
    let asked = 0;
    _resetMusicbrainz();
    vi.stubGlobal("fetch", async (input: string) => {
      if (String(input).includes("apple")) return Response.json({ results: [] });
      asked++;
      await new Promise((r) => setTimeout(r, 80));
      return new Response(null, { status: 503 });
    });
    expect((await bothBy("Fela Kuti", Date.now() + 40))[1]).toBeNull();
    await new Promise((r) => setTimeout(r, 200));
    expect(asked).toBe(1);
  });
});

describe("the day of the edition on sale", () => {
  it("is nobody's word for a record that says it is an edition", async () => {
    catalogues("Nina Simone", [], []);
    for (const title of ["Emergency Ward (Expanded Edition)", "African Mailman (Remastered 2021)", "Baltimore - Deluxe"]) expect(await firstOut({ artist: "Nina Simone", title }), title).toEqual({ date: null, sure: false });
    for (const title of ["Little Girl Blue Remixed", "The Expanding Universe"]) expect(await firstOut({ artist: "Nina Simone", title }), title).toEqual({ date: null, sure: true });
  });
  it("nor on the page of whoever made it", async () => {
    const deezer = [["Emergency Ward (Expanded Edition)", "2012-04-24"], ["Little Girl Blue Remixed", "2016-05-13"]].map(([title, release_date], id) => ({ id, title, release_date, record_type: "album", cover_xl: cover("a") }));
    _resetMusicbrainz();
    vi.stubGlobal("fetch", async (input: string) => {
      const url = String(input);
      if (url.includes("/search/artist")) return Response.json({ data: [{ id: 1, name: "Nina Simone", nb_fan: 9 }] });
      if (url.includes("/albums")) return Response.json({ data: deezer });
      return Response.json({ results: [], count: 0, "release-groups": [] });
    });
    const { discography } = await import("@/lib/lookup/artist");
    const made = await discography("Nina Simone");
    expect(made!.releases.map((r) => r.release_date)).toEqual(["2016-05-13", "1900-01-01"]);
    // Nobody who could be asked knows: that is as good an answer as there will be today.
    expect(made!.sure).toBe(true);
  });
});

describe("a list with an end missing", () => {
  it("doesn't say that nobody has what isn't on it", async () => {
    catalogues("Prince", [], [["Dirty Mind", "1980-10-08", "Album"]], 3041);
    const days = await daysBy("Prince");
    expect(days).toMatchObject({ sure: true, whole: false });
    catalogues("Black Coffee", [], [["Pieces of Me", "2015-09-04", "Album"]]);
    expect(await daysBy("Black Coffee")).toMatchObject({ sure: true, whole: true });
  });
});
