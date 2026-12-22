import { describe, expect, it } from "vitest";
import { searchLocal, searchTerms } from "@/lib/search";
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
