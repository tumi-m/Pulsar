import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { albumAt, findAlbums } from "@/lib/lookup/albums";
import { foundAt, releaseHref, stableId } from "@/lib/release-id";
import { shareRecord } from "@/lib/share";
import type { Release } from "@/lib/types";

const apple = (artistName: string, collectionName: string, more: object = {}) => ({ collectionId: 7, artistName, collectionName, artworkUrl100: "https://is1/a.jpg/100x100bb.jpg", releaseDate: "1970-12-01T08:00:00Z", primaryGenreName: "Folk", trackCount: 14, collectionViewUrl: "https://music.apple.com/us/album/7", ...more });
const deezer = (artist: string, title: string, more: object = {}) => ({ id: 9, title, artist: { name: artist }, cover_xl: "https://dz/9.jpg", record_type: "album", ...more });
const asked: string[] = [];
const answers = (reply: (u: URL) => unknown | Response) =>
  vi.stubGlobal("fetch", async (input: string) => {
    const u = new URL(input);
    asked.push(`${u.host}${u.pathname}?${u.searchParams.get("entity") ?? ""}`);
    const r = reply(u);
    return r instanceof Response ? r : Response.json(r);
  });
beforeEach(() => void (asked.length = 0));
afterEach(() => vi.unstubAllGlobals());

describe("any record by a few words", () => {
  it("is Apple's, as Pulsar holds one, without what doesn't have the words in it", async () => {
    answers(() => ({ results: [apple("Vashti Bunyan", "Just Another Diamond Day"), apple("Neil Diamond", "Hot August Night"), apple("Vashti Bunyan", "Train Song - Single", { collectionId: 8, trackCount: 2 })] }));
    const got = (await findAlbums("vashti diamond"))!;
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ artist: "Vashti Bunyan", title: "Just Another Diamond Day", type: "album", genre: "Folk", release_date: "1970-12-01", found: "apple-7", apple_music: "https://music.apple.com/us/album/7" });
    expect(got[0].artwork_url).toContain("1000x1000bb");
    expect((await findAlbums("vashti train"))![0]).toMatchObject({ title: "Train Song", type: "single" });
  });

  it("shows a record once, and nobody pretending to be somebody", async () => {
    answers(() => ({ results: [apple("Air", "Moon Safari"), apple("Air", "Moon Safari (Deluxe)", { collectionId: 2 }), apple("Lullaby Players", "Lullaby versions of Air", { collectionId: 3 })] }));
    expect((await findAlbums("air"))!.map((r) => r.title)).toEqual(["Moon Safari"]);
    // Unless they asked.
    answers(() => ({ results: [apple("The Cure", "Lullaby")] }));
    expect(await findAlbums("lullaby")).toHaveLength(1);
  });

  it("goes to Deezer when Apple has nothing or is out", async () => {
    answers((u) => (u.host.includes("apple") ? new Response("", { status: 403 }) : { data: [deezer("Air", "Moon Safari")] }));
    expect((await findAlbums("moon safari"))![0]).toMatchObject({ found: "deezer-9", release_date: "1900-01-01" });
  });

  it("finds the record a song is on, when no record is called that", async () => {
    answers((u) => (u.searchParams.get("entity") === "song" ? { results: [apple("New Order", "Substance", { trackName: "Blue Monday" })] } : { results: [], data: [] }));
    expect((await findAlbums("blue monday"))!.map((r) => r.title)).toEqual(["Substance"]);
    expect(asked).toEqual(["itunes.apple.com/search?album", "api.deezer.com/search/album?", "itunes.apple.com/search?song"]);
  });

  it("tells nothing found from nobody answering", async () => {
    answers(() => ({ results: [], data: [] }));
    expect(await findAlbums("zxqv")).toEqual([]);
    answers(() => new Response("", { status: 503 }));
    expect(await findAlbums("zxqv")).toBeNull();
  });
});

describe("a record's own page", () => {
  const rec = (over: Partial<Release>) => ({ id: "x", artist: "A", title: "B", ...over }) as Release;

  it("goes by where it was found, when its id is only ours", () => {
    expect(releaseHref(rec({ id: stableId("A", "B"), found: "deezer-9" }))).toBe("/release/deezer-9");
    expect(releaseHref(rec({ id: "exp-1", found: "deezer-9" }))).toBe("/release/exp-1");
    expect(releaseHref(rec({ id: "feed-1" }))).toBe("/release/feed-1");
    expect(foundAt("apple-1440857781")).toEqual({ by: "apple", id: "1440857781" });
    for (const id of ["apple-", "deezer-1x", "spotify-1", "apple-1/../2", "feed-9"]) expect(foundAt(id)).toBeNull();
  });

  it("is asked for there again", async () => {
    const reissue = deezer("Air", "Moon Safari", { release_date: "2015-04-13", label: "Source", genres: { data: [{ name: "Electro" }] } });
    answers((u) => (u.host.includes("apple") ? { results: [apple("Air", "Moon Safari", { releaseDate: "1998-01-16T08:00:00Z" })] } : reissue));
    expect(await albumAt("apple", "7")).toMatchObject({ title: "Moon Safari", id: stableId("Air", "Moon Safari") });
    // Deezer has the day of the edition, and Apple the record's own.
    expect(await albumAt("deezer", "9")).toMatchObject({ release_date: "1998-01-16", label: "Source", genre: "Electro", id: stableId("Air", "Moon Safari") });
    answers((u) => (u.host.includes("apple") ? { results: [] } : u.host.includes("musicbrainz") ? { "release-groups": [{ title: "Moon Safari", "first-release-date": "1998", "primary-type": "Album", "artist-credit": [{ name: "Air" }] }] } : reissue));
    expect((await albumAt("deezer", "9"))!.release_date).toBe("1998-01-01");
    // Nobody else has it, so its word is taken; nobody could be asked, so it isn't.
    answers((u) => (u.host.includes("apple") ? { results: [] } : reissue));
    expect((await albumAt("deezer", "9"))!.release_date).toBe("2015-04-13");
    answers((u) => (u.host.includes("deezer") ? reissue : new Response("", { status: 500 })));
    expect((await albumAt("deezer", "9"))!.release_date).toBe("1900-01-01");
    answers((u) => (u.host.includes("apple") ? { results: [] } : { error: { code: 800 } }));
    expect(await albumAt("apple", "7")).toBeNull();
    expect(await albumAt("deezer", "9")).toBeNull();
  });

  it("is what gets shared, not the page they are on", async () => {
    const share = vi.fn(async () => {});
    vi.stubGlobal("navigator", { share });
    const r = rec({ id: "feed-1", found: "deezer-9", artist: "Air", title: "Moon Safari" });
    expect(await shareRecord(r)).toBe("shared");
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ title: "Moon Safari by Air", url: `${window.location.origin}/release/deezer-9` }));
    share.mockRejectedValueOnce(new DOMException("", "AbortError"));
    expect(await shareRecord(r)).toBe("no");
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await shareRecord(r)).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/release/deezer-9`);
  });
});
