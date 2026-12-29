import { beforeEach, describe, expect, it } from "vitest";
import { arranged, moved } from "@/lib/arrange";
import { arrangeCrate, getCrates, newCrate, removeFromCrate } from "@/lib/collection";
import type { Release } from "@/lib/types";

const r = (id: string, artist: string, date = "1990-01-01"): Release => ({ id, artist, title: `Title ${id}`, type: "album", release_date: date, tags: [] }) as unknown as Release;
const ids = (list: readonly Release[]) => list.map((x) => x.id).join("");
const crate = (id: string) => getCrates().find((c) => c.id === id)!;

describe("orders to be had in one press", () => {
  const list = [r("a", "The Beatles", "1969-09-26"), r("b", "Zebra", "1970-01-01"), r("c", "Björk", "1900-01-01"), r("d", "Air", "1998-01-16"), r("e", "The Beatles", "1966-08-05")];

  it("by artist files The Beatles under B, oldest first within one name", () => {
    expect(ids(arranged(list, "artist"))).toBe("deacb");
  });
  it("oldest first puts a record with no date last", () => {
    expect(ids(arranged(list, "oldest"))).toBe("eabdc");
  });
  it("mixed keeps every record, and two by one artist apart where it can", () => {
    const many = [..."abcdef"].map((x, i) => r(x, i < 3 ? "One" : `Other ${x}`));
    for (let seed = 0; seed < 40; seed++) {
      let n = seed;
      const out = arranged(many, "mixed", () => ((n = (n * 9301 + 49297) % 233280) / 233280));
      expect([...ids(out)].sort().join("")).toBe("abcdef");
      expect(out.some((x, i) => i > 0 && x.artist === out[i - 1].artist)).toBe(false);
    }
    expect(arranged([r("a", "One"), r("b", "One"), r("c", "Two")], "mixed").map((x) => x.artist)).toEqual(["One", "Two", "One"]);
    // Nobody to put between them: all of them, all the same.
    expect(arranged([r("a", "One"), r("b", "One"), r("c", "One")], "mixed")).toHaveLength(3);
  });
  it("leaves the list it was given alone", () => {
    arranged(list, "mixed");
    expect(ids(list)).toBe("abcde");
  });
});

describe("moved", () => {
  it("goes up, down, and no further than the ends", () => {
    expect(moved([1, 2, 3, 4], 0, 2)).toEqual([2, 3, 1, 4]);
    expect(moved([1, 2, 3, 4], 3, 0)).toEqual([4, 1, 2, 3]);
    expect(moved([1, 2, 3, 4], 1, 99)).toEqual([1, 3, 4, 2]);
    expect(moved([1, 2, 3, 4], 1, -4)).toEqual([2, 1, 3, 4]);
  });
});

describe("arrangeCrate", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the order, and can be undone", () => {
    const c = newCrate("Mine", [r("a", "A"), r("b", "B"), r("c", "C")]);
    const undo = arrangeCrate(c.id, ["c", "a", "b"]);
    expect(ids(crate(c.id).releases)).toBe("cab");
    undo();
    expect(ids(crate(c.id).releases)).toBe("abc");
  });
  it("puts what it wasn't told about last, and an undo doesn't bring back what has gone since", () => {
    const c = newCrate("Mine", [r("a", "A"), r("b", "B"), r("c", "C"), r("d", "D")]);
    const undo = arrangeCrate(c.id, ["d", "b"]);
    expect(ids(crate(c.id).releases)).toBe("dbac");
    removeFromCrate(c.id, "b");
    undo();
    expect(ids(crate(c.id).releases)).toBe("acd");
  });
  it("is quiet about a crate that isn't there, or is in that order already", () => {
    const c = newCrate("Mine", [r("a", "A"), r("b", "B")]);
    let told = 0;
    const on = () => told++;
    window.addEventListener("pulsar-collection-change", on);
    arrangeCrate(c.id, ["a", "b"])();
    arrangeCrate("nope", ["a"])();
    window.removeEventListener("pulsar-collection-change", on);
    expect(told).toBe(0);
  });
});
