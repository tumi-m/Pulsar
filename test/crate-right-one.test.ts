import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCrate, getCrates, getFavorites, importCrate, isFavorite, newCrate, openCrate, removeFromPlaylist, takeBackCrate, toggleFavorite, toggleInCrate, togglePlaylist } from "@/lib/collection";
import { releaseDate } from "@/lib/utils";
import type { Release } from "@/lib/types";

const rec = (id: string) => ({ id, artist: "A", title: id, type: "album", artwork_url: "", release_date: "2020-01-01" }) as unknown as Release;
const inside = () => Object.fromEntries(getCrates().map((c) => [c.name, c.releases.map((r) => r.id)]));

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("one tap on a key that is lit for any crate", () => {
  it("takes the record out of the one it is in, and doesn't add it to another", () => {
    const late = createCrate("Late");
    toggleInCrate(late.id, rec("x"));
    expect(togglePlaylist(rec("x"))).toBe(false);
    expect(inside()).toEqual({ "My Crate": [], Late: [] });
  });
  it("can be undone, in every crate it was in and at its place", () => {
    importCrate("One", [rec("a"), rec("x"), rec("b")]);
    importCrate("Two", [rec("x"), rec("c")]);
    const undo = removeFromPlaylist("x");
    expect(inside()).toMatchObject({ One: ["a", "b"], Two: ["c"] });
    undo();
    expect(inside()).toMatchObject({ One: ["a", "x", "b"], Two: ["x", "c"] });
  });
  it("puts it in the crate they are filling", () => {
    const late = createCrate("Late");
    toggleInCrate(late.id, rec("a"));
    togglePlaylist(rec("b"));
    expect(inside()).toEqual({ "My Crate": [], Late: ["b", "a"] });
  });
  it("finds a crate when there is none", () => {
    localStorage.setItem("pulsar_crates_v2", "[]");
    expect(toggleInCrate(openCrate().id, rec("a"))).toBe(true);
    expect(inside()).toEqual({ "My Crate": ["a"] });
  });
});

describe("taking back a crate that was made for them", () => {
  it("leaves what they have put in it since", () => {
    const { id } = newCrate("Rain", [rec("a"), rec("b")]);
    toggleInCrate(id, rec("mine"));
    expect(takeBackCrate(id, [rec("a"), rec("b")])).toBe(1);
    expect(inside()).toEqual({ "My Crate": [], Rain: ["mine"] });
  });
  it("leaves nothing when it is as it was made", () => {
    const { id } = newCrate("Rain", [rec("a")]);
    expect(takeBackCrate(id, [rec("a")])).toBe(0);
    expect(inside()).toEqual({ "My Crate": [] });
  });
});

describe("another tab", () => {
  it("is heard, whichever of the two lists it changed", () => {
    const heard = vi.fn();
    window.addEventListener("pulsar-collection-change", heard);
    window.dispatchEvent(new StorageEvent("storage", { key: "pulsar_favorites_v1" }));
    window.dispatchEvent(new StorageEvent("storage", { key: "pulsar_crates_v2" }));
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    window.dispatchEvent(new StorageEvent("storage", { key: "pulsar_theme" }));
    window.removeEventListener("pulsar-collection-change", heard);
    expect(heard.mock.calls.map(([e]) => (e as CustomEvent).detail)).toEqual(["elsewhere", "elsewhere", "elsewhere"]);
  });
});

describe("a browser with no room left", () => {
  it("is told of, and nothing says it was kept", () => {
    toggleFavorite(rec("old"));
    const { id } = createCrate("Late");
    const said: unknown[] = [];
    const added = vi.fn();
    const hear = (e: Event) => said.push((e as CustomEvent).detail);
    window.addEventListener("pulsar-toast", hear);
    window.addEventListener("pulsar-crate-added", added);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(toggleInCrate(id, rec("x"))).toBe(false);
    expect(toggleFavorite(rec("x"))).toBe(false);
    // Still a favourite, since it couldn't be taken out either.
    expect(toggleFavorite(rec("old"))).toBe(true);
    expect(importCrate("Tape", [rec("x")]).added).toBeNull();
    window.removeEventListener("pulsar-toast", hear);
    window.removeEventListener("pulsar-crate-added", added);
    expect(said).toHaveLength(4);
    expect(String(said[0])).toMatch(/couldn’t be kept/);
    expect(added).not.toHaveBeenCalled();
    expect(getFavorites().map((r) => r.id)).toEqual(["old"]);
    expect(isFavorite("x")).toBe(false);
  });
});

describe("when a record came out", () => {
  it.each([
    ["1997-09-22", "Sep 22, 1997"],
    ["1997-09-22T00:00:00Z", "Sep 22, 1997"],
    // A year is all that is known of a mixtape's songs.
    ["1998-01-01", "1998"],
    ["1900-01-01", ""],
    ["", ""],
    [null, ""],
    ["0000-00-00", ""],
  ])("%s is said as “%s”", (date, said) => expect(releaseDate(date)).toBe(said));
});
