import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

  it("keeps the order things were added in, though the second device's clock is ten minutes slow", async () => {
    const phone = await used();
    phone.on(() => ["a", "b", "c"].forEach((x) => phone.shelf.toggleFavorite(record(x))));
    expect(await phone.on(() => phone.sync.pushCollection(ME))).toBe(true);
    const laptop = await device(ME);
    expect(await laptop.on(() => laptop.sync.syncCollection(ME))).toBe(true);
    const now = Date.now;
    const slow = vi.spyOn(Date, "now").mockImplementation(() => now() - 600_000);
    try {
      laptop.on(() => laptop.shelf.toggleFavorite(record("d")));
      expect(await laptop.on(() => laptop.sync.pushCollection(ME))).toBe(true);
    } finally {
      slow.mockRestore();
    }
    expect(hearts()).toEqual(["d", "c", "b", "a", "old"]);
    expect(await phone.on(() => phone.sync.syncCollection(ME))).toBe(true);
    expect(phone.on(() => phone.shelf.getFavorites().map((r) => r.id))).toEqual(["d", "c", "b", "a", "old"]);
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

/** Everything here was found by somebody who went looking for it (30 December 2026), and did go wrong. */
describe("two people, one browser", () => {
  const YOU = "00000000-0000-0000-0000-0000000000b2";
  const of = (user: string) => ({
    hearts: rows(`select release_id from favorites where user_id = '${user}'`).map((r) => r[0]).sort(),
    crates: rows(`select c.name, i.release_id from crates c join crate_items i on i.crate_id = c.id where c.user_id = '${user}' order by 1, 2`),
  });

  it("neither has the other's records, there or here, and both have all of their own", async () => {
    person(YOU);
    sql(`insert into favorites (user_id, release) values ('${YOU}', '{"id":"yours"}')`);
    const d = await used();
    d.on(() => (d.shelf.toggleFavorite(record("mine")), d.shelf.importCrate("Mine", [record("mine")])));
    expect(await d.on(() => d.sync.pushCollection(ME))).toBe(true);
    d.on(() => d.shelf.toggleFavorite(record("not sent yet")));
    d.as(YOU);
    expect(await d.on(() => d.sync.syncCollection(YOU))).toBe(true);
    expect(d.on(() => [d.shelf.getFavorites().map((r) => r.id), d.shelf.getCrates().map((c) => c.releases.length)])).toEqual([["yours"], [0]]);
    d.as(ME);
    expect(await d.on(() => d.sync.syncCollection(ME))).toBe(true);
    expect(of(YOU)).toEqual({ hearts: ["yours"], crates: [] });
    expect(of(ME)).toEqual({ hearts: ["mine", "not sent yet", "old"], crates: [["Mine", "mine"], ["Old", "old"]] });
    expect(d.on(() => d.shelf.getFavorites().map((r) => r.id)).sort()).toEqual(["mine", "not sent yet", "old"]);
  });

  it("a sync for one with the key of the other changes nothing anywhere", async () => {
    person(YOU);
    const d = await used();
    d.as(YOU);
    expect(await d.on(() => d.sync.syncCollection(ME))).toBe(false);
    expect(d.on(() => d.shelf.getFavorites().map((r) => r.id))).toEqual(["old"]);
    expect(of(ME).hearts).toEqual(["old"]);
  });
});

describe("what was taken out", () => {
  it("isn't put back by a tab that has been open since before", async () => {
    const phone = await used();
    phone.on(() => phone.shelf.importCrate("Sunday", [record("x"), record("y")]));
    await phone.on(() => phone.sync.pushCollection(ME));
    const laptop = await used();
    const sunday = (d: typeof phone) => d.on(() => d.shelf.getCrates().find((c) => c.name === "Sunday")!);
    phone.on(() => phone.shelf.removeFromCrate(sunday(phone).id, "x"));
    await phone.on(() => phone.sync.pushCollection(ME));
    laptop.on(() => laptop.shelf.toggleInCrate(sunday(laptop).id, record("z")));
    expect(await laptop.on(() => laptop.sync.pushCollection(ME))).toBe(true);
    expect(rows(`select release_id from crate_items i join crates c on c.id = i.crate_id where c.name = 'Sunday' order by i.added_at desc`)).toEqual([["z"], ["y"]]);
    // Nor when it was the order that changed.
    laptop.on(() => laptop.shelf.arrangeCrate(sunday(laptop).id, ["y", "x", "z"]));
    expect(await laptop.on(() => laptop.sync.pushCollection(ME))).toBe(true);
    await phone.on(() => phone.sync.syncCollection(ME));
    expect([phone, laptop].map((d) => sunday(d).releases.map((r) => r.id))).toEqual([["y", "z"], ["y", "z"]]);
  });

  it("stays out when the answer to putting it in was lost", async () => {
    const phone = await used();
    phone.on(() => phone.shelf.toggleFavorite(record("oops")));
    await fault({ on: "POST /favorites", lose: true });
    expect(await phone.on(() => phone.sync.pushCollection(ME))).toBe(false);
    expect(hearts()).toContain("oops");
    phone.on(() => phone.shelf.toggleFavorite(record("oops")));
    expect(await phone.on(() => phone.sync.syncCollection(ME))).toBe(true);
    expect(hearts()).toEqual(["old"]);
    expect(phone.on(() => phone.shelf.getFavorites().map((r) => r.id))).toEqual(["old"]);
  });

  it("stays out when it was a whole crate", async () => {
    const phone = await used();
    phone.on(() => phone.shelf.importCrate("Mistake", [record("m")]));
    await fault({ on: "POST /crate_items", lose: true });
    expect(await phone.on(() => phone.sync.pushCollection(ME))).toBe(false);
    phone.on(() => phone.shelf.deleteCrate(phone.shelf.getCrates().find((c) => c.name === "Mistake")!.id));
    expect(await phone.on(() => phone.sync.syncCollection(ME))).toBe(true);
    expect(crates().map(([n]) => n)).not.toContain("Mistake");
    expect(phone.on(() => phone.shelf.getCrates().map((c) => c.name))).not.toContain("Mistake");
  });
});

describe("a row the database won't have", () => {
  it("is put aside and said, and everything after it still goes", async () => {
    const phone = await used();
    const huge = { ...record("huge"), curator_note: "x".repeat(9_000) };
    phone.on(() => {
      for (let i = 0; i < 40; i++) phone.shelf.toggleFavorite(i === 20 ? huge : record(`h${i}`));
      phone.shelf.importCrate("Later", [record("a"), huge, record("b")]);
    });
    expect(await phone.on(() => phone.sync.syncCollection(ME))).toBe(true);
    expect(hearts()).toHaveLength(40);
    expect(crates().find(([n]) => n === "Later")).toEqual(["Later", "2"]);
    expect(phone.sync.syncStatus()).toEqual({ state: "done", refused: 2 });
    // It is still here, in its place, and isn't asked about again with every change.
    expect(phone.on(() => phone.shelf.getFavorites().map((r) => r.id))).toContain("huge");
    expect(phone.on(() => phone.shelf.getCrates().find((c) => c.name === "Later")!.releases.map((r) => r.id))).toEqual(["a", "huge", "b"]);
    await calm();
    phone.on(() => phone.shelf.toggleFavorite(record("next")));
    expect(await phone.on(() => phone.sync.pushCollection(ME))).toBe(true);
    expect((await seen()).length).toBe(1);
    expect(hearts()).toHaveLength(41);
    // And isn't lost when they sign out.
    await phone.on(() => phone.sync.signOut());
    expect(phone.on(() => phone.shelf.getFavorites())).toEqual([]);
    phone.as(ME);
    await phone.on(() => phone.sync.syncCollection(ME));
    expect(phone.on(() => phone.shelf.getFavorites().map((r) => r.id))).toContain("huge");
  });

  it("isn't one with a long name in Japanese, or a crate with a very long one", async () => {
    const phone = await used();
    const { asRelease } = await import("@/lib/lookup/artist");
    const long = asRelease({ artist: "東京事変と仲間たちの管弦楽団".repeat(6), title: "群青日和、そして夜明けのうた（二〇〇四年録音）".repeat(6), type: "album", cover: "https://x.example/y.jpg", date: "2004-11-25", found: "deezer-1" });
    expect(Buffer.byteLength(JSON.stringify(long))).toBeGreaterThan(8_192);
    phone.on(() => {
      phone.shelf.toggleFavorite(long);
      const c = phone.shelf.createCrate("short");
      phone.shelf.renameCrate(c.id, "n".repeat(500));
    });
    expect(await phone.on(() => phone.sync.syncCollection(ME))).toBe(true);
    expect(phone.sync.syncStatus().refused).toBe(0);
    const laptop = await used();
    // Its links aren't sent, as they can be worked out, and they are there on the other side.
    expect(laptop.on(() => laptop.shelf.getFavorites().find((r) => r.id === long.id))).toEqual(long);
    expect(crates().map(([n]) => n.length).sort()).toContain(100);
  });

  it("a record kept the old way, links and all, is read as it was", async () => {
    const own = { ...record("own"), spotify: "https://open.spotify.com/album/1", apple_music: null, tidal: null, soundcloud: null, youtube_music: null, boomplay: null };
    sql(`insert into favorites (user_id, release) values ('${ME}', '${JSON.stringify(own)}')`);
    const phone = await device(ME);
    await phone.on(() => phone.sync.syncCollection(ME));
    expect(phone.on(() => phone.shelf.getFavorites()[0])).toMatchObject({ spotify: "https://open.spotify.com/album/1", apple_music: null });
  });
});
