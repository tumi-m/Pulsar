import { describe, expect, it } from "vitest";
import { CATALOG } from "@/lib/catalog";
import { shelfFor } from "@/lib/shelf-near";
import { genreBucket } from "@/lib/utils";

describe("where a record is filed", () => {
  it.each([
    ["Jazz / Spiritual", "Jazz"],
    ["Gospel / Spirituals", "Gospel"],
    ["Reggaeton / Latin Pop", "Latin"],
    ["Reggae / Roots Reggae", "Reggae"],
    ["Electronic / Dubstep", "Electronic"],
    ["Dub / Reggae", "Reggae"],
    ["K-Pop / New Jack Swing", "Pop"],
    ["Pop / Flamenco Fusion", "Latin"],
    ["Hard Rock / Blues Rock", "Rock"],
    ["Blues / Delta Blues", "Blues"],
    ["Indie / Chamber Rock", "Rock"],
    ["Baroque Pop / Psychedelic", "Rock"],
    ["Trip-Hop / Downtempo", "Electronic"],
    ["Trip-Hop / Alternative", "Rock"],
    ["Drum & Bass / Jungle", "Electronic"],
    ["Corridos Tumbados / Regional Mexican", "Latin"],
  ])("%s is %s", (genre, bucket) => expect(genreBucket(genre)).toBe(bucket));

  it("leaves nothing in the shop out, and nothing without neighbours", () => {
    expect(CATALOG.filter((r) => r.genre && !genreBucket(r.genre)).map((r) => r.genre)).toEqual([]);
    expect(CATALOG.filter((r) => shelfFor(r, 6).length < 6).map((r) => `${r.title}: ${r.genre}`)).toEqual([]);
  });
});
