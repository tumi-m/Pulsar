import { describe, it, expect } from "vitest";
import { normaliseTitle, normaliseArtist } from "@/lib/match";

describe("normaliseTitle", () => {
  it("lowercases and strips bracketed asides", () => {
    expect(normaliseTitle("Donda (Deluxe Edition)")).toBe("donda");
  });
  it("strips remaster/deluxe/edition tails after a dash", () => {
    expect(normaliseTitle("Donda - Remastered")).toBe("donda");
    expect(normaliseTitle("Album – Expanded Edition")).toBe("album");
  });
  it("converts & to 'and' and collapses punctuation to spaces", () => {
    expect(normaliseTitle("Me & You")).toBe("me and you");
  });
  it("handles null/undefined", () => {
    expect(normaliseTitle(null as unknown as string)).toBe("");
  });
});

describe("normaliseArtist", () => {
  it("lowercases and removes all non-alphanumerics", () => {
    expect(normaliseArtist("Burna Boy")).toBe("burnaboy");
    expect(normaliseArtist("A & B")).toBe("aandb");
  });
});

describe("matching works beyond a–z", () => {
  it("keeps other scripts instead of normalising them to nothing", () => {
    expect(normaliseTitle("夜に駆ける")).not.toBe("");
  });
  it("folds accents rather than dropping the letter", () => {
    expect(normaliseArtist("Beyoncé")).toBe("beyonce");
  });
});
