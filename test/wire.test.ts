import { describe, expect, it } from "vitest";
import { CATALOG } from "@/lib/catalog";
import type { Release } from "@/lib/types";
import { pack, unpack } from "@/lib/wire";

const sent = (r: Release) => unpack(JSON.parse(JSON.stringify(pack(r))));
/** Null and not there are one thing to everybody who reads a record. */
const said = (r: Release) => Object.fromEntries(Object.entries(r).filter(([, v]) => v != null));

const LIVE: Release = {
  id: "0622",
  artist: "Simon & Garfunkel",
  title: "50/50? #1",
  type: "album",
  release_date: "2026-12-18",
  genre: null,
  tags: [],
  mood: "raw",
  artwork_url: "https://is1-ssl.mzstatic.com/a/1000x1000bb.jpg",
  spotify: "https://open.spotify.com/album/abc",
  apple_music: null,
  tidal: null,
  soundcloud: null,
  youtube_music: null,
  boomplay: null,
  created_at: "2026-12-28T16:00:00+00:00",
  curator_note: null,
};

describe("records on their way to the browser", () => {
  it("arrive as they left, all of the shop's own", () => {
    expect(CATALOG.length).toBeGreaterThan(300);
    for (const r of CATALOG) expect(said(sent(r)), r.title).toEqual(said(r));
  });
  it("arrive as they left from the archive and the charts, with a link of their own or none", () => {
    for (const r of [LIVE, { ...LIVE, popularity: 0, label: "", artwork_url: "", tags: ["x"], clean_title: "50/50?", created_at: "" }, { ...LIVE, apple_music: "https://music.apple.com/us/album/1" }]) {
      expect(said(sent(r))).toEqual(said(r));
    }
    expect(sent(LIVE)).toMatchObject({ genre: null, curator_note: null, tidal: null, boomplay: null, tags: [] });
  });
  it("don't bring what can be worked out", () => {
    const all = CATALOG.slice(0, 200);
    expect(JSON.stringify(all.map(pack)).length).toBeLessThan(JSON.stringify(all).length * 0.6);
    expect(pack(CATALOG.at(-1)!)).not.toHaveProperty("spotify");
  });
  it("can be handed a whole record", () => {
    expect(said(unpack(CATALOG[0]))).toEqual(said(CATALOG[0]));
  });
});
