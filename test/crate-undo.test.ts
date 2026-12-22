import { beforeEach, describe, expect, it } from "vitest";
import {
  createCrate,
  deleteCrate,
  getCrates,
  getFavorites,
  importCrate,
  removeFavorite,
  removeFromCrate,
  renameCrate,
  toggleFavorite,
  toggleInCrate,
} from "@/lib/collection";
import type { Release } from "@/lib/types";

const rec = (id: string) => ({ id, artist: "A", title: id, type: "single", artwork_url: "", release_date: "2020-01-01" }) as unknown as Release;
const names = () => getCrates().map((c) => c.name);
const ids = (crate: string) => getCrates().find((c) => c.id === crate)!.releases.map((r) => r.id);

beforeEach(() => localStorage.clear());

describe("crate names", () => {
  // An export finds the playlist it made last time by the crate's name.
  it("never gives two crates one name", () => {
    createCrate();
    const third = createCrate();
    expect(names()).toEqual(["My Crate", "Crate 2", "Crate 3"]);
    deleteCrate(getCrates()[1].id);
    createCrate(); // the panel used to make a second "Crate 3" here
    expect(names()).toEqual(["My Crate", "Crate 3", "Crate 4"]);
    createCrate("my crate");
    expect(names().at(-1)).toBe("my crate 2");
    renameCrate(third.id, "Crate 4");
    expect(names()).toEqual(["My Crate", "Crate 4 2", "Crate 4", "my crate 2"]);
  });

  it("lets a crate keep its own name, or change its capitals", () => {
    const c = createCrate("Late night");
    renameCrate(c.id, "Late night");
    renameCrate(c.id, "LATE NIGHT");
    expect(names()).toEqual(["My Crate", "LATE NIGHT"]);
  });
});

describe("undo", () => {
  it("puts a record back in its place, once", () => {
    const { crate } = importCrate("Dig", [rec("a"), rec("b"), rec("c")]);
    const undo = removeFromCrate(crate.id, "b");
    expect(ids(crate.id)).toEqual(["a", "c"]);
    toggleInCrate(crate.id, rec("new"));
    undo();
    undo();
    expect(ids(crate.id)).toEqual(["new", "b", "a", "c"]);
  });

  it("puts a favorite back", () => {
    ["a", "b", "c"].forEach((id) => toggleFavorite(rec(id)));
    const undo = removeFavorite("b");
    expect(getFavorites().map((r) => r.id)).toEqual(["c", "a"]);
    undo();
    expect(getFavorites().map((r) => r.id)).toEqual(["c", "b", "a"]);
  });

  it("puts a deleted crate back with everything in it", () => {
    const { crate } = importCrate("Dig", [rec("a"), rec("b")]);
    createCrate("After");
    const undo = deleteCrate(crate.id);
    expect(names()).toEqual(["My Crate", "After"]);
    undo();
    undo();
    expect(names()).toEqual(["My Crate", "Dig", "After"]);
    expect(ids(crate.id)).toEqual(["a", "b"]);
  });

  it("brings back the last crate without its empty stand-in", () => {
    const { crate } = importCrate("Dig", [rec("a")]);
    deleteCrate("default");
    const undo = deleteCrate(crate.id);
    expect(names()).toEqual(["My Crate"]);
    undo();
    expect(names()).toEqual(["Dig"]);
  });
});
