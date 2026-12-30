import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Release } from "@/lib/types";

/* ── a small Supabase: tables, a row limit, and a line that can drop ── */

type Row = Record<string, unknown> & { id: string };
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  /** "table.op" that answers with an error, or "*". */
  fail: new Set<string>(),
  log: [] as string[],
  seq: 0,
  /** Who is signed in, in this browser. */
  who: "me",
  onRead: null as (() => void) | null,
}));

vi.mock("@/lib/supabase", () => {
  const rid = (r: Row) => (r.release as { id?: string } | undefined)?.id;
  const from = (name: string) => {
    let op = "select";
    let body: Record<string, unknown>[] = [];
    let conflict: string[] = [];
    let range: [number, number] = [0, 999];
    let single = false;
    const keep: ((r: Row) => boolean)[] = [];
    const value = (r: Row, col: string) => (col === "release_id" ? rid(r) : r[col]);
    const answer = () => {
      db.log.push(`${name}.${op}`);
      if (op === "select" && db.onRead) (db.onRead(), (db.onRead = null));
      if (db.fail.has("*") || db.fail.has(`${name}.${op}`)) return { data: null, error: { message: "network down" }, count: null };
      const rows = (db.tables[name] ??= []);
      const hit = rows.filter((r) => keep.every((k) => k(r)));
      if (op === "select") {
        if (name !== "crates") hit.sort((a, b) => String(b.added_at).localeCompare(String(a.added_at)));
        // Never more than a thousand rows, whatever is asked for.
        return { data: structuredClone(hit.slice(range[0], Math.min(range[1] + 1, range[0] + 1000))), error: null, count: hit.length };
      }
      if (op === "delete") {
        db.tables[name] = rows.filter((r) => !hit.includes(r));
        if (name === "crates")
          db.tables.crate_items = (db.tables.crate_items ?? []).filter((i) => !hit.some((c) => c.id === i.crate_id));
      }
      if (op === "update") for (const r of hit) Object.assign(r, body[0]);
      if (op === "insert" || op === "upsert") {
        const made: Row[] = [];
        for (const b of body) {
          if (name === "crate_items" && !(db.tables.crates ?? []).some((c) => c.id === b.crate_id))
            return { data: null, error: { message: "violates foreign key" }, count: null };
          const next = { id: `uuid-${++db.seq}`, ...structuredClone(b) } as Row;
          const old = op === "upsert" ? rows.find((r) => conflict.every((c) => value(r, c) === value(next, c))) : undefined;
          if (old) Object.assign(old, structuredClone(b));
          else rows.push(next);
          made.push(old ?? next);
        }
        return { data: single ? structuredClone(made[0]) : structuredClone(made), error: null, count: null };
      }
      return { data: null, error: null, count: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      insert: (b: Record<string, unknown> | Record<string, unknown>[]) => ((op = "insert"), (body = [b].flat()), q),
      upsert: (b: Record<string, unknown> | Record<string, unknown>[], o: { onConflict: string }) => (
        (op = "upsert"), (body = [b].flat()), (conflict = o.onConflict.split(",")), q
      ),
      update: (b: Record<string, unknown>) => ((op = "update"), (body = [b]), q),
      delete: () => ((op = "delete"), q),
      eq: (col: string, v: unknown) => (keep.push((r) => value(r, col) === v), q),
      in: (col: string, v: unknown[]) => (keep.push((r) => v.includes(value(r, col))), q),
      order: () => q,
      range: (a: number, b: number) => ((range = [a, b]), q),
      single: () => ((single = true), q),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(answer()).then(ok, bad),
    };
    return q;
  };
  const auth = {
    getSession: async () => ({ data: { session: db.who ? { user: { id: db.who } } : null } }),
    signOut: async () => ((db.who = ""), { error: null }),
  };
  return { supabase: { from, auth } };
});

import {
  createCrate,
  deleteCrate,
  getCrates,
  getFavorites,
  importCrate,
  renameCrate,
  toggleFavorite,
  toggleInCrate,
} from "@/lib/collection";
import { pushCollection, syncCollection } from "@/lib/sync";

const r = (id: string) => ({ id, artist: `Artist ${id}`, title: `Title ${id}`, type: "album", tags: [] }) as unknown as Release;

/* ── two devices, one browser storage swapped between them ── */

const devices: Record<string, Record<string, string>> = {};
let current = "";
function on(device: string) {
  if (current) devices[current] = { ...localStorage };
  localStorage.clear();
  for (const [k, v] of Object.entries(devices[device] ?? {})) localStorage.setItem(k, v);
  current = device;
}
const favs = () => getFavorites().map((x) => x.id);
const crates = () => Object.fromEntries(getCrates().map((c) => [c.name, c.releases.map((x) => x.id)]));
const crateId = (name: string) => getCrates().find((c) => c.name === name)!.id;
const serverFavs = () => (db.tables.favorites ?? []).map((x) => (x.release as Release).id).sort();

beforeEach(() => {
  localStorage.clear();
  for (const k of Object.keys(devices)) delete devices[k];
  current = "";
  db.tables = {};
  db.fail.clear();
  db.who = "me";
  db.log.length = 0;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** A laptop with a collection, synced, and a phone that has just signed in. */
async function pair() {
  on("laptop");
  toggleFavorite(r("f1"));
  toggleFavorite(r("f2"));
  const c = createCrate("Late night");
  for (const id of ["a", "b", "c"]) toggleInCrate(c.id, r(id));
  await syncCollection("me");
  on("phone");
  await syncCollection("me");
}

describe("a collection on two devices", () => {
  it("arrives whole and in order, without the empty crate a new device starts with twice over", async () => {
    await pair();
    expect(favs()).toEqual(["f2", "f1"]);
    expect(crates()["Late night"]).toEqual(["c", "b", "a"]);
    expect(getCrates().filter((c) => c.name === "My Crate")).toHaveLength(1);
  });

  it("sends back what is added on the second device to a crate that came from the first", async () => {
    await pair();
    toggleInCrate(crateId("Late night"), r("d"));
    await pushCollection("me");
    on("laptop");
    await syncCollection("me");
    expect(crates()["Late night"]).toEqual(["d", "c", "b", "a"]);
  });

  it.each([["stopped", 0], ["ten minutes slow", -600_000]])("puts what is added last on top, by a clock that is %s", async (_, off) => {
    const from = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(from);
    await pair();
    clock.mockReturnValue(from + off);
    toggleInCrate(crateId("Late night"), r("d"));
    toggleFavorite(r("f3"));
    await pushCollection("me");
    toggleInCrate(crateId("Late night"), r("e"));
    toggleFavorite(r("f4"));
    await pushCollection("me");
    on("laptop");
    await syncCollection("me");
    expect(crates()["Late night"]).toEqual(["e", "d", "c", "b", "a"]);
    expect(favs()).toEqual(["f4", "f3", "f2", "f1"]);
  });

  it("lets a removal stay removed on both", async () => {
    await pair();
    toggleFavorite(r("f1"));
    toggleInCrate(crateId("Late night"), r("b"));
    await pushCollection("me");
    expect(serverFavs()).toEqual(["f2"]);
    on("laptop");
    await syncCollection("me");
    expect(favs()).toEqual(["f2"]);
    expect(crates()["Late night"]).toEqual(["c", "a"]);
  });

  it("doesn't take away what the other device added in the meantime", async () => {
    await pair();
    toggleFavorite(r("phone-only"));
    await pushCollection("me");
    on("laptop"); // hasn't heard about it yet
    toggleFavorite(r("laptop-only"));
    await pushCollection("me");
    expect(serverFavs()).toEqual(["f1", "f2", "laptop-only", "phone-only"]);
    await syncCollection("me");
    expect(favs().sort()).toEqual(["f1", "f2", "laptop-only", "phone-only"]);
  });

  it("renames and deletes a crate everywhere, rather than leaving a copy", async () => {
    await pair();
    renameCrate(crateId("Late night"), "Later night");
    await pushCollection("me");
    on("laptop");
    await syncCollection("me");
    expect(Object.keys(crates()).sort()).toEqual(["Later night", "My Crate"]);
    deleteCrate(crateId("Later night"));
    await pushCollection("me");
    on("phone");
    await syncCollection("me");
    expect(Object.keys(crates())).toEqual(["My Crate"]);
    expect(db.tables.crate_items).toEqual([]);
  });

  it("keeps a deleted crate if the other device has added to it since", async () => {
    await pair();
    toggleInCrate(crateId("Late night"), r("new"));
    await pushCollection("me");
    on("laptop");
    deleteCrate(crateId("Late night"));
    await syncCollection("me");
    expect(crates()["Late night"]).toContain("new");
  });

  it("keeps a playlist in its own order", async () => {
    await pair();
    importCrate("Side A", ["3", "1", "2"].map(r));
    await pushCollection("me");
    on("laptop");
    await syncCollection("me");
    expect(crates()["Side A"]).toEqual(["3", "1", "2"]);
  });

  it("folds together a crate the server holds twice", async () => {
    db.tables.crates = [
      { id: "u1", user_id: "me", name: "Dusty" },
      { id: "u2", user_id: "me", name: "Dusty" },
    ];
    db.tables.crate_items = [
      { id: "i1", crate_id: "u1", release: r("a"), added_at: "2026-01-02" },
      { id: "i2", crate_id: "u2", release: r("b"), added_at: "2026-01-01" },
    ];
    await syncCollection("me");
    expect(crates().Dusty).toEqual(["a", "b"]);
    expect(db.tables.crates.filter((c) => c.name === "Dusty").map((c) => c.id)).toEqual(["u1"]);
    expect(db.tables.crate_items.map((i) => (i.release as Release).id).sort()).toEqual(["a", "b"]);
  });
});

describe("when something goes wrong", () => {
  it("sends nothing at all if the server couldn't be read", async () => {
    await pair();
    on("new phone");
    for (const part of ["favorites.select", "crates.select", "crate_items.select"]) {
      db.fail = new Set([part]);
      db.log.length = 0;
      expect(await syncCollection("me")).toBe(false);
      expect(await pushCollection("me")).toBe(false);
      expect(db.log.filter((l) => !l.endsWith(".select"))).toEqual([]);
    }
    db.fail.clear();
    expect(await syncCollection("me")).toBe(true);
    expect(crates()["Late night"]).toEqual(["c", "b", "a"]);
    expect(serverFavs()).toEqual(["f1", "f2"]);
  });

  it("tries a failed push again, and only what is left of it", async () => {
    await pair();
    toggleFavorite(r("f3"));
    toggleInCrate(crateId("Late night"), r("d"));
    db.fail.add("crate_items.upsert");
    expect(await pushCollection("me")).toBe(false);
    db.fail.clear();
    db.log.length = 0;
    expect(await pushCollection("me")).toBe(true);
    expect(db.log).toEqual(["crate_items.upsert"]);
    expect(await pushCollection("me")).toBe(true);
    expect(db.log).toHaveLength(1); // nothing left to say
  });

  it("doesn't read a wiped or broken list as everything deleted", async () => {
    await pair();
    localStorage.removeItem("pulsar_favorites_v1");
    localStorage.setItem("pulsar_crates_v2", "{oops");
    await pushCollection("me");
    expect(serverFavs()).toEqual(["f1", "f2"]);
    expect(favs()).toEqual(["f2", "f1"]);
    expect(crates()["Late night"]).toEqual(["c", "b", "a"]);
  });

  it("changes nothing when this browser has no room for the merged copy", async () => {
    await pair();
    on("full");
    getCrates();
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === "pulsar_favorites_v1") throw new DOMException("full", "QuotaExceededError");
      real.call(this, k, v);
    });
    expect(await syncCollection("me")).toBe(false);
    expect(serverFavs()).toEqual(["f1", "f2"]);
    expect(localStorage.getItem("pulsar_sync_base_v1")).toBeNull();
  });

  it("reads past the server's row limit", async () => {
    db.tables.favorites = Array.from({ length: 2300 }, (_, i) => ({
      id: `f${i}`,
      user_id: "me",
      release: r(`x${i}`),
      added_at: new Date(1e12 - i).toISOString(),
    }));
    await syncCollection("me");
    expect(favs()).toHaveLength(2300);
    await syncCollection("me");
    expect(favs()).toHaveLength(2300);
    expect(db.tables.favorites).toHaveLength(2300);
  });

  it("two syncs at once make one of each crate", async () => {
    const c = createCrate("Once");
    toggleInCrate(c.id, r("a"));
    await Promise.all([syncCollection("me"), syncCollection("me"), pushCollection("me")]);
    expect(db.tables.crates.filter((x) => x.name === "Once")).toHaveLength(1);
    expect(db.tables.crate_items).toHaveLength(1);
  });

  it("another listener on the same device gets a shelf of their own, and the first one's is there when they are back", async () => {
    await pair();
    toggleFavorite(r("mine"));
    db.who = "you";
    expect(await syncCollection("you")).toBe(true);
    expect(favs()).toEqual([]);
    toggleFavorite(r("yours"));
    expect(await pushCollection("you")).toBe(true);
    const of = (user: string) => db.tables.favorites.filter((x) => x.user_id === user).map((x) => (x.release as Release).id).sort();
    expect(of("you")).toEqual(["yours"]);
    expect(of("me")).toEqual(["f1", "f2"]);
    db.who = "me";
    expect(await syncCollection("me")).toBe(true);
    // Hearted before the other signed in, and never sent until now.
    expect(of("me")).toEqual(["f1", "f2", "mine"]);
    expect(favs().sort()).toEqual(["f1", "f2", "mine"]);
  });

  it("does nothing for somebody who isn't the one signed in", async () => {
    await pair();
    db.who = "you";
    db.log.length = 0;
    expect(await syncCollection("me")).toBe(false);
    expect(await pushCollection("me")).toBe(false);
    expect(db.log).toEqual([]);
    expect(favs().sort()).toEqual(["f1", "f2"]);
  });

  it("doesn't read a table asked with somebody else's key as everything deleted", async () => {
    await pair();
    db.log.length = 0;
    // The other tab, once this one is on its way: RLS shows them nothing.
    db.onRead = () => ((db.tables = {}), (db.who = "you"));
    expect(await syncCollection("me")).toBe(false);
    expect(favs().sort()).toEqual(["f1", "f2"]);
  });

  it("comes off the browser when they sign out, and nothing unsent is lost", async () => {
    const { signOut } = await import("@/lib/sync");
    await pair();
    toggleFavorite(r("late"));
    db.fail.add("*");
    localStorage.setItem("sb-x-auth-token", "{}");
    await signOut();
    expect(favs()).toEqual([]);
    expect(getCrates().map((c) => [c.name, c.releases.length])).toEqual([["My Crate", 0]]);
    db.fail.clear();
    // Somebody collects without an account, and then the first one is back.
    toggleFavorite(r("between"));
    db.who = "me";
    expect(await syncCollection("me")).toBe(true);
    expect(serverFavs()).toEqual(["between", "f1", "f2", "late"]);
  });

  it("takes their Spotify with it: the next person would hear it, and export into it", async () => {
    const { signOut } = await import("@/lib/sync");
    const { rememberPlaylist, saveToken, readSession, madePlaylist } = await import("@/lib/dsp/shared");
    const { listeningWith, setConnect } = await import("@/lib/connect/store");
    await pair();
    saveToken("spotify", "mine", 3600, { refresh_token: "r" });
    rememberPlaylist("spotify", "Night", "pl", "https://x");
    localStorage.setItem("music.ABCDE12345.media-user-token", "mine");
    localStorage.setItem("pulsar_theme_v1", "stays");
    setConnect({ service: "spotify", status: "on" });
    localStorage.setItem("sb-x-auth-token", "{}");
    await signOut();
    expect(readSession("spotify")).toBeNull();
    expect(madePlaylist("spotify", "Night")).toBeNull();
    expect(localStorage.getItem("music.ABCDE12345.media-user-token")).toBeNull();
    expect(listeningWith()).toBeNull();
    expect(localStorage.getItem("pulsar_theme_v1")).toBe("stays");
  });

  it("still takes what it can where a browser refuses one of the two places things are kept", async () => {
    const { claimShelf, putAway } = await import("@/lib/shelf");
    claimShelf("me");
    localStorage.setItem("pulsar_dsp_token_spotify", "mine");
    toggleFavorite(r("f1"));
    const refuses = vi.spyOn(globalThis, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    try {
      expect(() => putAway("me")).not.toThrow();
    } finally {
      refuses.mockRestore();
    }
    expect(localStorage.getItem("pulsar_dsp_token_spotify")).toBeNull();
    expect(getFavorites()).toEqual([]);
  });

  it("takes it too when they leave before their collection was ever sent", async () => {
    const { signOut } = await import("@/lib/sync");
    localStorage.setItem("sb-x-auth-token", "{}");
    localStorage.setItem("pulsar_dsp_token_spotify", "mine");
    db.fail.add("*");
    await signOut();
    db.fail.clear();
    expect(localStorage.getItem("pulsar_dsp_token_spotify")).toBeNull();
  });

  it("says how it went", async () => {
    const { onSyncStatus, syncStatus } = await import("@/lib/sync");
    const heard: string[] = [];
    const off = onSyncStatus(() => heard.push(syncStatus().state));
    await syncCollection("me");
    db.fail.add("*");
    toggleFavorite(r("f9"));
    await pushCollection("me");
    db.fail.clear();
    await pushCollection("me");
    off();
    expect(heard.slice(-2)).toEqual(["failed", "done"]);
  });
});
