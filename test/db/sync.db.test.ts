import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { device, person, record } from "./device";
import { calm, fault, rows, seen, sql } from "./stand";

const ME = "00000000-0000-0000-0000-0000000000a1";
const crates = () => rows(`select c.name, count(i.id) from crates c left join crate_items i on i.crate_id = c.id where c.user_id = '${ME}' group by c.id, c.name order by c.name`);
const hearts = () => rows(`select release_id from favorites where user_id = '${ME}' order by added_at desc`).map((r) => r[0]);

beforeEach(async () => {
  await calm();
  sql("truncate crates, crate_items, favorites, listen_history, quest_progress cascade");
  person(ME);
});
afterEach(calm);

/** A device somebody has used: hearts and crates both written down, and in step with the server. */
async function used() {
  const d = await device(ME);
  d.on(() => (d.shelf.toggleFavorite(record("old")), d.shelf.importCrate("Old", [record("old")])));
  expect(await d.on(() => d.sync.syncCollection(ME))).toBe(true);
  return d;
}

describe("a collection on two devices", () => {
  it("ends up the same on both", async () => {
    const phone = await device(ME);
    phone.on(() => ["a", "b", "c"].forEach((x) => phone.shelf.toggleFavorite(record(x))));
    expect(await phone.on(() => phone.sync.syncCollection(ME))).toBe(true);
    const laptop = await device(ME);
    laptop.on(() => (laptop.shelf.toggleFavorite(record("d")), laptop.shelf.importCrate("Sunday", [record("a"), record("e")])));
    expect(await laptop.on(() => laptop.sync.syncCollection(ME))).toBe(true);
    expect(await phone.on(() => phone.sync.syncCollection(ME))).toBe(true);
    const ids = (d: typeof phone) => d.on(() => ({ f: d.shelf.getFavorites().map((r) => r.id), c: d.shelf.getCrates().map((c) => [c.name, c.releases.map((r) => r.id)]) }));
    expect(ids(phone).f.sort()).toEqual(["a", "b", "c", "d"]);
    expect(ids(laptop).f.sort()).toEqual(["a", "b", "c", "d"]);
    expect(ids(phone).c).toEqual(ids(laptop).c);
  });

  it("makes one crate when the answer to making it is lost", async () => {
    const phone = await used();
    phone.on(() => phone.shelf.importCrate("Sunday", [record("a")]));
    await fault({ on: "POST /crates", lose: true });
    expect(await phone.on(() => phone.sync.pushCollection(ME))).toBe(false);
    expect(await phone.on(() => phone.sync.pushCollection(ME))).toBe(true);
    expect(crates().filter(([n]) => n === "Sunday")).toEqual([["Sunday", "1"]]);
  });

  it("loses no hearts when the answer to saving them is lost", async () => {
    const phone = await used();
    phone.on(() => ["a", "b"].forEach((x) => phone.shelf.toggleFavorite(record(x))));
    await fault({ on: "POST /favorites", lose: true });
    expect(await phone.on(() => phone.sync.pushCollection(ME))).toBe(false);
    expect(await phone.on(() => phone.sync.pushCollection(ME))).toBe(true);
    expect(hearts().sort()).toEqual(["a", "b", "old"]);
  });

  it("isn't held up for good by a server that says nothing", async () => {
    const phone = await used();
    phone.on(() => phone.shelf.toggleFavorite(record("a")));
    await fault({ on: "POST /favorites", status: 0 });
    const first = phone.on(() => phone.sync.pushCollection(ME));
    const second = phone.on(() => phone.sync.pushCollection(ME));
    expect(await Promise.race([first, new Promise((r) => setTimeout(r, 5_000, "still waiting"))])).toBe(false);
    expect(await second).toBe(true);
    expect(hearts()).toEqual(["a", "old"]);
  });

  it("takes both when they send at the same moment", async () => {
    const [phone, laptop] = [await used(), await used()];
    phone.on(() => phone.shelf.importCrate("Sunday", [record("a")]));
    await phone.on(() => phone.sync.pushCollection(ME));
    laptop.on(() => laptop.shelf.importCrate("Sunday", [record("b")]));
    await laptop.on(() => laptop.sync.pushCollection(ME));
    await phone.on(() => phone.sync.syncCollection(ME));
    await laptop.on(() => laptop.sync.syncCollection(ME));
    await phone.on(() => phone.sync.syncCollection(ME));
    const got = (d: typeof phone) => d.on(() => d.shelf.getCrates().filter((c) => c.name === "Sunday").map((c) => c.releases.map((r) => r.id).sort()));
    expect(got(phone)).toEqual([["a", "b"]]);
    expect(got(laptop)).toEqual([["a", "b"]]);
    expect(crates().filter(([n]) => n === "Sunday")).toEqual([["Sunday", "2"]]);
  });

  it("keeps a crate that was filled while it was being sent", async () => {
    const phone = await used();
    phone.on(() => phone.shelf.importCrate("Sunday", [record("a")]));
    await fault({ on: "POST /crate_items", ms: 300 });
    const going = phone.on(() => phone.sync.pushCollection(ME));
    await new Promise((r) => setTimeout(r, 100));
    phone.on(() => phone.shelf.importCrate("Sunday", [record("b")]));
    await going;
    await phone.on(() => phone.sync.pushCollection(ME));
    expect(crates().find(([n]) => n === "Sunday")).toEqual(["Sunday", "2"]);
  });

  it("does nothing twice: a second push with nothing new asks for nothing", async () => {
    const phone = await used();
    await calm();
    await phone.on(() => phone.sync.pushCollection(ME));
    expect(await seen()).toEqual([]);
  });
});
