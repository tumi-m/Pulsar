import { describe, expect, it } from "vitest";
import { findRecords, searchLocal, searchNear, searchTerms } from "@/lib/search";
import type { Release } from "@/lib/types";

const rel = (artist: string, title: string, genre = "", label = ""): Release =>
  ({ id: `${artist}/${title}`, artist, title, genre, label, type: "album", release_date: "2020-01-01", tags: [] }) as unknown as Release;

const SHELF = [
  rel("Fairuz", "Maarifti Feek", "Arabic"),
  rel("Burial", "Untrue", "Electronic", "Hyperdub"),
  rel("Burial", "Kindred EP", "Electronic", "Hyperdub"),
  rel("Air", "Moon Safari", "Downtempo"),
  rel("Beyoncé", "Don't Hurt Yourself", "R&B"),
  rel("Björk", "Homogenic", "Electronic"),
  rel("Radiohead", "Airbag", "Rock"),
  rel("宇多田ヒカル", "初恋", "J-Pop"),
  rel("Ed Sheeran", "÷", "Pop"),
  rel("The Notorious B.I.G.", "Ready to Die", "Hip-Hop"),
];
const titles = (q: string) => searchLocal(SHELF, q).map((r) => r.title);

describe("finding a record by typing", () => {
  it("takes the artist and the title together, in either order", () => {
    expect(titles("burial untrue")).toEqual(["Untrue"]);
    expect(titles("Untrue Burial")).toEqual(["Untrue"]);
    expect(titles("electronic burial")).toEqual(["Untrue", "Kindred EP"]);
  });
  it("doesn't mind accents, case or which apostrophe", () => {
    expect(titles("bjork")).toEqual(["Homogenic"]);
    expect(titles("BEYONCE")).toEqual(["Don't Hurt Yourself"]);
    for (const q of ["don't hurt", "don’t hurt", "dont hurt"]) expect(titles(q), q).toEqual(["Don't Hurt Yourself"]);
    expect(titles("notorious big")).toEqual(["Ready to Die"]);
  });
  it("puts the record that is called that first, and letters inside a word last", () => {
    expect(titles("air")).toEqual(["Moon Safari", "Airbag", "Maarifti Feek"]);
  });
  it("finds any script, and names that are only signs", () => {
    expect(titles("初恋")).toEqual(["初恋"]);
    expect(titles("÷")).toEqual(["÷"]);
  });
  it("takes names run together, and dollars for letters", () => {
    const shelf = [rel("Wu-Tang Clan", "Enter the Wu-Tang"), rel("Jay-Z", "The Blueprint"), rel("A$AP Rocky", "Long.Live.A$AP"), rel("P!nk", "Try This")];
    const by = (q: string) => searchLocal(shelf, q).map((r) => r.artist);
    expect(by("wutang")).toEqual(["Wu-Tang Clan"]);
    expect(by("jayz")).toEqual(["Jay-Z"]);
    for (const q of ["asap rocky", "a$ap"]) expect(by(q), q).toEqual(["A$AP Rocky"]);
    expect(by("pink")).toEqual(["P!nk"]);
  });
  it("takes a year or a decade, after anything called that", () => {
    const at = (title: string, release_date: string, genre = "Rock") => ({ ...rel("Somebody", title, genre), release_date });
    const shelf = [at("One", "1989-05-01"), at("1989", "2014-10-27"), at("Two", "1994-01-01", "Hip-Hop"), at("Three", "1900-01-01")];
    const called = (q: string) => searchLocal(shelf, q).map((r) => r.title);
    expect(called("1989")).toEqual(["1989", "One"]);
    expect(called("90s hip hop")).toEqual(["Two"]);
    expect(called("’80s")).toEqual(["One"]);
    expect(called("1900s")).toEqual([]);
    // Half a year isn't one.
    expect(called("198")).toEqual(["1989"]);
  });
  it("forgives a slip in a longer word, and only there", () => {
    const shelf = [rel("Kendrick Lamar", "DAMN."), rel("Pink Floyd", "Animals"), rel("Fleetwood Mac", "Rumours"), rel("Jade", "Jade to the Max"), rel("Wu-Tang Clan", "Iron Flag")];
    const close = (q: string) => searchNear(shelf, q).map((r) => r.artist);
    expect(close("kendrik lamar")).toEqual(["Kendrick Lamar"]);
    expect(close("pink floid")).toEqual(["Pink Floyd"]);
    expect(close("fleetwod mac rumors")).toEqual(["Fleetwood Mac"]);
    expect(close("lamra")).toEqual(["Kendrick Lamar"]);
    expect(close("wutnag")).toEqual([]);
    // A short word is only forgiven beside one that is right.
    expect(close("lamar dman")).toEqual(["Kendrick Lamar"]);
    expect(close("dman")).toEqual([]);
    for (const q of ["sade", "pinc", "÷", ""]) expect(close(q), q).toEqual([]);
  });
  it("says when what it found is only close, and shows a record once", () => {
    const shelf = [rel("Kendrick Lamar", "DAMN.")];
    const others = [{ ...rel("Kendrick Lamar", "DAMN. (Collectors Edition)"), id: "x" }, { ...rel("Kendrick Lamar", "GNX"), id: "y" }];
    expect(findRecords(shelf, others, "kendrick")).toMatchObject({ close: false, found: [{ title: "DAMN." }, { title: "GNX" }] });
    expect(findRecords(shelf, others, "kendrik")).toMatchObject({ close: true, found: [{ title: "DAMN." }, { title: "GNX" }] });
    // Somebody elsewhere has exactly that: the near ones here aren't it.
    expect(findRecords([rel("Portished", "Dumy")], [rel("Portishead", "Dummy")], "portishead")).toMatchObject({ close: false, found: [{ artist: "Portishead" }] });
    expect(findRecords(shelf, [], "zxqvw")).toEqual({ close: false, found: [] });
  });
  it("finds nothing for words that aren't all there", () => {
    expect(titles("burial homogenic")).toEqual([]);
  });
  it("is quick enough for every key pressed", () => {
    const shelf = Array.from({ length: 4000 }, (_, i) => rel(`Artist ${i}`, `Title número ${i % 97}`));
    searchLocal(shelf, "a");
    const from = performance.now();
    for (const q of ["ar", "art", "artist 3", "artist 39 num"]) searchLocal(shelf, q);
    expect((performance.now() - from) / 4).toBeLessThan(25);
  });
});

describe("the archive's terms", () => {
  it("are the words, with nothing left that its filter would act on", () => {
    expect(searchTerms("burial untrue")).toEqual(["burial", "untrue"]);
    expect(searchTerms('a),title.eq.pwned,(b"\\%*:')).toEqual(["a", "title.eq.pwned", "b"]);
    for (const w of searchTerms('x,y(z)"%_\\')) expect(w).toMatch(/^[^%\\,()"*:]+$/);
  });
  it("let one apostrophe find the other", () => {
    expect(searchTerms("don’t stop")).toEqual(["don_t", "stop"]);
    expect(searchTerms("'round midnight'")).toEqual(["round", "midnight"]);
  });
  it("are none for signs, and not without end", () => {
    expect(searchTerms("%_,()")).toEqual([]);
    expect(searchTerms("a b c d e f g h")).toHaveLength(6);
  });
});
