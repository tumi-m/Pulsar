import { describe, it, expect } from "vitest";
import {
  AUTO_SKIP_DELAY_MS,
  HISTORY_MAX,
  MAX_AUTO_SKIPS,
  RESTART_AFTER_S,
  advanceOnEnd,
  askNext,
  baseId,
  carry,
  drop,
  isBounded,
  loopAudio,
  makeQueue,
  moveTo,
  permutation,
  planNext,
  planPrevious,
  pushCapped,
  queueInfo,
  recordFor,
  rejoin,
  restoreQueue,
  shouldAutoSkip,
  upcoming,
  waiting,
  withShuffle,
  type Entry,
  type Queue,
  type QueueInit,
  reshuffle,
} from "@/lib/queue";
import type { Release } from "@/lib/types";

const r = (id: string, title = `Title ${id}`): Release =>
  ({
    id,
    artist: `Artist ${id}`,
    title,
    type: "album",
    artwork_url: "",
    release_date: "2026-01-01",
    genre: null,
    tags: [],
    mood: null,
    spotify: null,
    apple_music: null,
    tidal: null,
    soundcloud: null,
    youtube_music: null,
    boomplay: null,
    created_at: "2026-01-01T00:00:00Z",
    curator_note: null,
  }) as Release;

const list = (n: number, prefix = "r") => Array.from({ length: n }, (_, i) => r(`${prefix}${i}`));

/** A seeded RNG (mulberry32), so a permutation is reproducible. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const noShuffle = { shuffle: false, forward: 0, pool: false };
const entry = (rel: Release): Entry => ({ release: rel, url: null, record: rel });

/** Walk ⏭ until it stops, returning the ids played (current first). */
function walk(q: Queue, ctx = noShuffle, max = 100): string[] {
  const ids = [q.items[q.index].id];
  let cur: Queue = q;
  for (let n = 0; n < max; n++) {
    const p = planNext(cur, ctx);
    if (!p || p.kind === "forward" || p.kind === "pool") break;
    cur = p.queue;
    ids.push(cur.items[cur.index].id);
  }
  return ids;
}

describe("list next and previous", () => {
  const init: QueueInit = { source: "crate", label: "CRATE", items: list(4) };

  it("next walks the list and stops at its end", () => {
    const q = makeQueue(init, 1, false);
    expect(walk(q)).toEqual(["r1", "r2", "r3"]);
    expect(planNext(makeQueue(init, 3, false), noShuffle)).toBeNull();
  });

  it("previous goes back one, and at the head restarts", () => {
    const q = makeQueue(init, 2, false);
    const p = planPrevious(q, { currentTime: 1, shuffle: false, history: 0 });
    expect(p.kind).toBe("list");
    if (p.kind === "list") expect(p.queue.index).toBe(1);
    expect(planPrevious(makeQueue(init, 0, false), { currentTime: 1, shuffle: false, history: 0 })).toEqual({
      kind: "restart",
    });
  });

  it("a single-item queue has no next, and previous restarts", () => {
    const q = makeQueue({ source: "single", label: "PREVIEW", items: [r("a")] }, 0, false);
    expect(planNext(q, noShuffle)).toBeNull();
    expect(planPrevious(q, { currentTime: 0, shuffle: false, history: 0 })).toEqual({ kind: "restart" });
  });

  it("clamps an out-of-range start index", () => {
    expect(makeQueue(init, 99, false).index).toBe(3);
    expect(makeQueue(init, -5, false).index).toBe(0);
  });
});

describe("album URLs", () => {
  const tracks = [r("a#1"), r("a#2"), r("a#3"), r("a#4")];
  const album: QueueInit = {
    source: "album",
    label: "Mezzanine",
    items: tracks,
    urls: ["u1", null, "u3", null],
  };

  it("next skips tracks whose URL is null", () => {
    expect(walk(makeQueue(album, 0, false))).toEqual(["a#1", "a#3"]);
  });

  it("previous skips them too", () => {
    const p = planPrevious(makeQueue(album, 2, false), { currentTime: 0, shuffle: false, history: 0 });
    expect(p.kind === "list" && p.queue.index).toBe(0);
  });

  it("a known URL is read from the queue; an unknown one is a lookup", async () => {
    const { urlAt } = await import("@/lib/queue");
    const q = makeQueue(album, 0, false);
    expect(urlAt(q, 0)).toBe("u1");
    expect(urlAt(q, 1)).toBeNull();
    expect(urlAt(makeQueue({ source: "crate", label: "C", items: list(2) }, 0, false), 1)).toBeUndefined();
  });
});

describe("parent fall-through", () => {
  const grid = list(5, "g");
  const album: QueueInit = {
    source: "album",
    label: "Album g2",
    items: [r("g2#1"), r("g2#2")],
    urls: ["u1", "u2"],
    parent: { source: "grid", label: "LATEST", items: grid, index: 2 },
  };

  it("album → grid: after the last track, the grid's record after the album plays, and the grid becomes the queue", () => {
    const q = makeQueue(album, 1, false);
    const p = planNext(q, noShuffle);
    expect(p?.kind).toBe("parent");
    if (p && p.kind === "parent") {
      expect(p.queue.source).toBe("grid");
      expect(p.queue.label).toBe("LATEST");
      expect(p.queue.items).toBe(grid);
      expect(p.queue.items[p.queue.index].id).toBe("g3");
      expect(p.queue.parent).toBeUndefined();
    }
    expect(walk(makeQueue(album, 0, false))).toEqual(["g2#1", "g2#2", "g3", "g4"]);
  });

  it("no parent item after the album: nothing next", () => {
    const last = { ...album, parent: { ...album.parent!, index: 4 } };
    expect(planNext(makeQueue(last, 1, false), noShuffle)).toBeNull();
  });
});

describe("shuffle", () => {
  it("the permutation holds every index once, current first, and a seed reproduces it", () => {
    const a = permutation(10, 4, seeded(7));
    expect(a[0]).toBe(4);
    expect([...a].sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(permutation(10, 4, seeded(7))).toEqual(a);
    expect(permutation(10, 4, seeded(8))).not.toEqual(a);
  });

  it("a bounded source walks its fixed permutation from the current item, once, then ends", () => {
    const init: QueueInit = { source: "crate", label: "CRATE", items: list(6) };
    const q = makeQueue(init, 3, true, seeded(1));
    expect(q.order).not.toBeNull();
    const played = walk(q, { shuffle: true, forward: 0, pool: false });
    expect(played[0]).toBe("r3");
    expect(played).toHaveLength(6);
    expect(new Set(played).size).toBe(6);
    expect(played).toEqual(q.order!.map((i) => `r${i}`));
  });

  it("an exhausted permutation continues into the parent rather than repeating", () => {
    const init: QueueInit = {
      source: "album",
      label: "A",
      items: [r("g1#1"), r("g1#2")],
      parent: { source: "grid", label: "LATEST", items: list(3, "g"), index: 1 },
    };
    const q = makeQueue(init, 0, true, seeded(3));
    const ids = walk(q, { shuffle: true, forward: 0, pool: false }, 3);
    expect(ids.slice(0, 2).sort()).toEqual(["g1#1", "g1#2"]);
    expect(ids[2]).toBe("g2");
  });

  it("an unbounded source asks the taste pool", () => {
    for (const source of ["grid", "search", "single"] as const) {
      const q = makeQueue({ source, label: "X", items: source === "single" ? [r("s")] : list(3) }, 0, true);
      expect(isBounded(source)).toBe(false);
      expect(q.order).toBeNull();
      expect(planNext(q, { shuffle: true, forward: 0, pool: true })).toEqual({ kind: "pool" });
      // No pool registered (the grid unmounted): the list order, as without shuffle.
      expect(planNext(q, { shuffle: true, forward: 0, pool: false })?.kind).toBe(source === "single" ? undefined : "list");
    }
  });

  it("toggled off mid-list, it resumes the list at the cursor", () => {
    const init: QueueInit = { source: "crate", label: "C", items: list(6) };
    const on = makeQueue(init, 0, true, seeded(5));
    const p = planNext(on, { shuffle: true, forward: 0, pool: false });
    if (!p || p.kind !== "order") throw new Error("expected an order step");
    const off = withShuffle(p.queue, false);
    expect(off.order).toBeNull();
    const n = planNext(off, noShuffle);
    expect(n?.kind === "list" && n.queue.index).toBe(p.queue.index + 1);
  });

  it("toggled on mid-list, the new permutation starts at the cursor", () => {
    const q = withShuffle(makeQueue({ source: "crate", label: "C", items: list(5) }, 2, false), true, seeded(2));
    expect(q.order![0]).toBe(2);
    expect(q.orderPos).toBe(0);
  });

  it.each([true, false])("switched %s, what was asked for next is still next", (on) => {
    const q = askNext(askNext(makeQueue({ source: "crate", label: "C", items: list(12) }, 3, !on, seeded(4)), r("first")), r("second"));
    const next = reshuffle(q, on, seeded(11));
    const ids = walk(next, { shuffle: on, forward: 0, pool: false });
    expect(ids.slice(1, 3)).toEqual(["first", "second"]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("moving the cursor keeps the permutation position in step", () => {
    const q = makeQueue({ source: "crate", label: "C", items: list(5) }, 0, true, seeded(9));
    const target = q.order![3];
    expect(moveTo(q, target).orderPos).toBe(3);
  });
});

describe("history and the forward stack", () => {
  it("next pops the forward stack first, whatever the mode", () => {
    const q = makeQueue({ source: "crate", label: "C", items: list(3) }, 0, false);
    expect(planNext(q, { shuffle: false, forward: 1, pool: false })).toEqual({ kind: "forward" });
    expect(planNext(q, { shuffle: true, forward: 2, pool: true })).toEqual({ kind: "forward" });
  });

  it("previous in shuffle with history pops history; without shuffle it walks the list", () => {
    const q = makeQueue({ source: "crate", label: "C", items: list(3) }, 2, false);
    expect(planPrevious(q, { currentTime: 1, shuffle: true, history: 4 })).toEqual({ kind: "history" });
    expect(planPrevious(q, { currentTime: 1, shuffle: false, history: 4 }).kind).toBe("list");
  });

  it("history keeps the last 50", () => {
    let h: Entry[] = [];
    for (let i = 0; i < 60; i++) h = pushCapped(h, entry(r(`h${i}`)));
    expect(h).toHaveLength(HISTORY_MAX);
    expect(h[0].release.id).toBe("h10");
    expect(h[h.length - 1].release.id).toBe("h59");
  });

  it("pushCapped never mutates the stack it is given", () => {
    const h = Object.freeze([entry(r("a"))]) as readonly Entry[];
    const out = pushCapped(h, entry(r("b")));
    expect(h).toHaveLength(1);
    expect(out.map((e) => e.release.id)).toEqual(["a", "b"]);
  });
});

describe("going back (or forward again) restores the queue an entry played in", () => {
  const jazz = list(6, "j");
  const jazzQ = makeQueue({ source: "grid", label: "JAZZ", items: jazz }, 2, false);
  // Where a taste-pool pick from outside the filtered grid left the player.
  const pick = makeQueue({ source: "single", label: "PREVIEW", items: [r("x1")] }, 0, true);
  const info = (q: Queue) => queueInfo(q, { shuffle: false, forward: [], pool: false })!;

  it("a record from another list brings that list back, cursor on it, whatever is current", () => {
    const q = restoreQueue({ ...entry(jazz[2]), queue: jazzQ }, pick, true);
    expect(q).toBe(jazzQ);
    // …so with shuffle off afterwards the list resumes at its cursor (§5.9).
    expect(info(q)).toMatchObject({ source: "grid", label: "JAZZ", pos: 3, len: 6, upNext: jazz[3] });
  });

  it("a bounded queue keeps its permutation while shuffle is on, and drops it when shuffle went off", () => {
    const crateQ = makeQueue({ source: "crate", label: "SUMMER", items: list(5, "c") }, 3, true, seeded(4));
    const e = { ...entry(crateQ.items[3]), queue: crateQ };
    expect(restoreQueue(e, pick, true)).toBe(crateQ);
    const off = restoreQueue(e, pick, false);
    expect(off.order).toBeNull();
    expect(off.index).toBe(3);
  });

  it("a bounded queue saved with shuffle off gets a permutation from the entry when shuffle is on now", () => {
    const crateQ = makeQueue({ source: "crate", label: "SUMMER", items: list(5, "c") }, 1, false);
    const q = restoreQueue({ ...entry(crateQ.items[1]), queue: crateQ }, pick, true);
    expect(q.order?.[0]).toBe(1);
    expect(q.orderPos).toBe(0);
    expect(q.label).toBe("SUMMER");
  });

  it("an entry saved without a queue moves the current queue's cursor onto it, else plays as a single", () => {
    expect(restoreQueue(entry(jazz[4]), jazzQ, false)).toMatchObject({ label: "JAZZ", index: 4 });
    expect(restoreQueue(entry(r("lone")), jazzQ, false)).toMatchObject({ source: "single", index: 0 });
    // A saved queue whose cursor isn't on the entry is not trusted.
    expect(restoreQueue({ ...entry(jazz[5]), queue: jazzQ }, jazzQ, false).index).toBe(5);
  });
});

describe("the restart boundary", () => {
  const q = makeQueue({ source: "crate", label: "C", items: list(3) }, 1, false);
  it("at 3.0 s previous still goes back; at 3.01 s it restarts", () => {
    expect(RESTART_AFTER_S).toBe(3);
    expect(planPrevious(q, { currentTime: 3.0, shuffle: false, history: 0 }).kind).toBe("list");
    expect(planPrevious(q, { currentTime: 3.01, shuffle: false, history: 0 })).toEqual({ kind: "restart" });
  });
  it("restart wins over history in shuffle", () => {
    expect(planPrevious(q, { currentTime: 10, shuffle: true, history: 5 })).toEqual({ kind: "restart" });
  });
});

describe("canNext, canPrev and upNext", () => {
  const items = list(3);
  const init: QueueInit = { source: "crate", label: "SUMMER CRATE", items };
  const info = (q: Queue, c: Partial<{ shuffle: boolean; forward: Entry[]; pool: boolean }> = {}) =>
    queueInfo(q, { shuffle: false, forward: [], pool: false, ...c })!;

  it("mid-list: both lit, upNext is the next record, pos/len for the LCD", () => {
    const i = info(makeQueue(init, 1, false));
    expect(i).toEqual({ source: "crate", label: "SUMMER CRATE", pos: 2, len: 3, canNext: true, canPrev: true, upNext: items[2] });
  });

  it("at the end of a bounded list ⏭ is unlit; ⏮ stays lit", () => {
    const i = info(makeQueue(init, 2, false));
    expect(i.canNext).toBe(false);
    expect(i.upNext).toBeNull();
    expect(i.canPrev).toBe(true);
  });

  it("the forward stack's top is up next", () => {
    const f = [entry(r("x")), entry(r("y"))];
    expect(info(makeQueue(init, 2, false), { forward: f }).upNext?.id).toBe("y");
  });

  it("a taste-pool shuffle is lit but has no known up-next", () => {
    const q = makeQueue({ source: "grid", label: "LATEST", items }, 2, true);
    expect(info(q, { shuffle: true, pool: true })).toMatchObject({ canNext: true, upNext: null });
    expect(info(q, { shuffle: true, pool: false }).canNext).toBe(false);
  });

  it("no queue, no info", () => {
    expect(queueInfo(null, { shuffle: false, forward: [], pool: false })).toBeNull();
  });
});

describe("missing previews", () => {
  it("next, previous and auto-advance skip on, at most 3 times in a row", () => {
    expect(MAX_AUTO_SKIPS).toBe(3);
    expect(AUTO_SKIP_DELAY_MS).toBe(400);
    for (const m of ["next", "prev", "auto"] as const) {
      expect(shouldAutoSkip(m, 0)).toBe(true);
      expect(shouldAutoSkip(m, 2)).toBe(true);
      expect(shouldAutoSkip(m, 3)).toBe(false);
    }
  });
  it("taps never auto-skip", () => {
    expect(shouldAutoSkip("jump", 0)).toBe(false);
    expect(shouldAutoSkip("restart", 0)).toBe(false);
    expect(shouldAutoSkip(null, 0)).toBe(false);
  });
});

describe("what the end of one brings", () => {
  it("goes on to the next, unless this one is on repeat", () => {
    expect(advanceOnEnd("cont")).toBe(true);
    expect(advanceOnEnd("loop")).toBe(false);
  });
  it("only on repeat does the browser take it round", () => {
    expect(loopAudio("loop")).toBe(true);
    expect(loopAudio("cont")).toBe(false);
  });
});

describe("snapshots", () => {
  it("a queue references the caller's items and never mutates or copies them", () => {
    const items = Object.freeze(list(5)) as readonly Release[];
    const urls = Object.freeze(["a", null, "c", "d", "e"]);
    const init: QueueInit = { source: "album", label: "A", items, urls };
    const q = makeQueue(init, 0, true, seeded(4));
    expect(q.items).toBe(items);
    expect(q.urls).toBe(urls);
    // Every operation works on frozen input (a mutation would throw in strict mode).
    let cur: Queue = q;
    for (let n = 0; n < 10; n++) {
      const p = planNext(cur, { shuffle: true, forward: 0, pool: false });
      if (!p || p.kind === "forward" || p.kind === "pool") break;
      cur = p.queue;
    }
    planPrevious(cur, { currentTime: 0, shuffle: false, history: 0 });
    withShuffle(cur, false);
    expect(items.map((x) => x.id)).toEqual(["r0", "r1", "r2", "r3", "r4"]);
  });

  it("a later edit to the source list (a filter, a crate edit) doesn't reach the queue", () => {
    let source = list(3);
    const q = makeQueue({ source: "crate", label: "C", items: source }, 0, false);
    source = source.filter((x) => x.id !== "r1"); // React-style: a new array, the snapshot is untouched
    expect(q.items.map((x) => x.id)).toEqual(["r0", "r1", "r2"]);
    expect(source).toHaveLength(2);
  });
});

describe("the record a display counts for", () => {
  const album = r("a", "Mezzanine");
  const track = { ...album, id: "a#3", title: "Teardrop" };

  it("a plain release is its own record", () => {
    expect(recordFor(album, null)).toBe(album);
  });
  it("a track in an album queue is its album, rebuilt from the display and the label", () => {
    const q = makeQueue({ source: "album", label: "Mezzanine", items: [track] }, 0, false);
    expect(recordFor(track, q)).toEqual(album);
  });
  it("…or the parent's row for that album, when there is one", () => {
    const grid = [r("z"), album];
    const q = makeQueue(
      { source: "album", label: "x", items: [track], parent: { source: "grid", label: "LATEST", items: grid, index: 1 } },
      0,
      false
    );
    expect(recordFor(track, q)).toBe(album);
  });
  it("a track with nothing known about its album counts for no record", () => {
    expect(recordFor(track, makeQueue({ source: "single", label: "PREVIEW", items: [track] }, 0, false))).toBeNull();
  });
  it("baseId strips the track number", () => {
    expect(baseId("a#3")).toBe("a");
    expect(baseId("a")).toBe("a");
  });
});

describe("asking for a record next", () => {
  const ctx = { shuffle: false, forward: [] as Entry[], pool: false };
  const ids = (q: Queue, c: Partial<typeof ctx> = {}, most?: number) => upcoming(q, { ...ctx, ...c }, most).list.map((u) => u.release.id);
  const crate = (n: number, at = 0, over: Partial<QueueInit> = {}) => makeQueue({ source: "crate", label: "C", items: list(n), ...over }, at, false);

  it("puts it after what is on, and after what was asked for before it", () => {
    const q = askNext(askNext(crate(4, 1), r("x")), r("y"));
    expect(ids(q)).toEqual(["x", "y", "r2", "r3"]);
    expect(waiting(q).map((x) => x.id)).toEqual(["x", "y"]);
    // Reached, it is a place in the list like any other.
    const on = planNext(q, { shuffle: false, forward: 0, pool: false });
    expect(on?.kind).toBe("list");
    expect(ids((on as { queue: Queue }).queue)).toEqual(["y", "r2", "r3"]);
  });

  it("moves up what was coming anyway, and doesn't play it twice", () => {
    expect(ids(askNext(crate(5), r("r3")))).toEqual(["r3", "r1", "r2", "r4"]);
    const twice = askNext(askNext(crate(3), r("x")), r("x"));
    expect(ids(twice)).toEqual(["x", "r1", "r2"]);
  });

  it("keeps an album's known previews with their songs", () => {
    const q = askNext(crate(3, 0, { urls: ["a", "b", null] }), r("x"));
    expect(q.urls).toEqual(["a", undefined, "b", null]);
    expect(ids(q)).toEqual(["x", "r1"]);
  });

  it("goes before a shuffle, a taste pick and what Previous left", () => {
    const shuffled = withShuffle(crate(6, 2), true, seeded(3));
    const rest = ids(shuffled, { shuffle: true });
    expect(ids(askNext(shuffled, r("x")), { shuffle: true })).toEqual(["x", ...rest]);
    const wall = askNext(makeQueue({ source: "grid", label: "LATEST", items: list(5) }, 1, true), r("x"));
    expect(upcoming(wall, { shuffle: true, forward: [], pool: true })).toMatchObject({ list: [{ release: { id: "x" }, asked: true }], pick: true });
    const forward: Entry[] = [{ release: r("f"), url: null, record: null }];
    expect(ids(askNext(crate(2), r("x")), { shuffle: true, forward })[0]).toBe("x");
  });

  it("outlives the list it was asked for in", () => {
    const from = askNext(crate(3), r("x"));
    const to = makeQueue({ source: "album", label: "A", items: list(3, "t") }, 0, false);
    expect(ids(carry(from, to))).toEqual(["x", "t1", "t2"]);
    expect(carry(from, makeQueue({ source: "single", label: "P", items: [r("x")] }, 0, false)).items).toHaveLength(1);
    expect(carry(null, to)).toBe(to);
  });

  it("lists what comes, into the list this one came from, and says how much more", () => {
    const parent = { source: "grid" as const, label: "LATEST", items: list(9, "g"), index: 6 };
    const q = crate(3, 0, { source: "album", parent });
    expect(ids(q)).toEqual(["r1", "r2", "g7", "g8"]);
    expect(upcoming(q, ctx, 1)).toMatchObject({ list: [{ release: { id: "r1" } }], more: 3, pick: false });
    // Going to one of them is what the player would have been, had it got there.
    expect(upcoming(q, ctx).list[2].queue).toMatchObject({ source: "grid", index: 7 });
  });

  it("takes one out, wherever it was coming from", () => {
    const parent = { source: "grid" as const, label: "LATEST", items: list(4, "g"), index: 1 };
    const q = crate(4, 0, { source: "album", parent });
    const at = (n: number, from: Queue, c = ctx) => upcoming(from, c).list[n];
    expect(ids(drop(q, at(1, q)))).toEqual(["r1", "r3", "g2", "g3"]);
    expect(ids(drop(q, at(3, q)))).toEqual(["r1", "r2", "r3", "g3"]);
    const mixed = withShuffle(crate(6, 2), true, seeded(3));
    const c = { ...ctx, shuffle: true };
    const all = ids(mixed, c);
    const less = drop(mixed, at(2, mixed, c));
    expect(ids(less, c)).toEqual(all.filter((_, i) => i !== 2));
    expect(less.edits).toBe(1);
  });

  it("stands in the middle of a station, which goes on after it", () => {
    const station = (items: Release[], at: number) => makeQueue({ source: "station", label: "S", items }, at, false);
    const init = (items: Release[]) => ({ source: "station" as const, label: "S", items });
    const [a, b, c, d, e] = list(5);
    let q = askNext(station([a, b, c], 0), r("x"));
    // More songs come while it waits, and while it plays.
    q = rejoin(q, init([a, b, c, d]), a, false)!;
    expect(ids(q)).toEqual(["x", "r1", "r2", "r3"]);
    q = (planNext(q, { shuffle: false, forward: 0, pool: false }) as { queue: Queue }).queue;
    q = rejoin(q, init([a, b, c, d, e]), q.items[q.index], false)!;
    expect(ids(q)).toEqual(["r1", "r2", "r3", "r4"]);
    // One thrown out stays out.
    q = drop(q, upcoming(q, ctx).list[1]);
    q = rejoin(q, init([a, b, c, d, e]), q.items[q.index], false)!;
    expect(ids(q)).toEqual(["r1", "r3", "r4"]);
    // Something nobody asked for has nothing to do with it.
    expect(rejoin(q, init([a, b]), r("z"), false)).toBeNull();
  });
});
