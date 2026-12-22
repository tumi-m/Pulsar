import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import {
  MAX_ACTIVE_QUESTS,
  QUESTS_KEY,
  _resetQuestStore,
  abandonQuest,
  addQuest,
  dailyIdDay,
  ensureDailyQuest,
  getQuestState,
  recordQuestEvent,
  startQuestTracking,
  subscribeQuests,
  useQuests,
  utcDay,
} from "@/lib/quests/store";
import { QuestEngine } from "@/components/quests/QuestEngine";
import { emit, on } from "@/lib/events";
import { playSfx } from "@/lib/sfx";
import type { Quest } from "@/lib/quests/types";
import type { Release } from "@/lib/types";

// Sounds are opt-in decoration; here we only check the store asks for one.
vi.mock("@/lib/sfx", () => ({ playSfx: vi.fn() }));

function rel(artist: string, title: string, extra: Partial<Release> = {}): Release {
  return {
    id: `t-${artist}-${title}`,
    artist,
    title,
    type: "album",
    artwork_url: "",
    release_date: "2007-11-05",
    genre: null,
    tags: [],
    mood: null,
    spotify: null,
    apple_music: null,
    tidal: null,
    soundcloud: null,
    youtube_music: null,
    boomplay: null,
    created_at: "2007-11-05T00:00:00Z",
    curator_note: null,
    ...extra,
  };
}

const untrue = rel("Burial", "Untrue");
const mezzanine = rel("Massive Attack", "Mezzanine", { release_date: "1998-04-20" });
const dummy = rel("Portishead", "Dummy", { release_date: "1994-08-22" });
const maxinquaye = rel("Tricky", "Maxinquaye", { release_date: "1995-02-20" });

function quest(id: string, extra: Partial<Quest> = {}): Quest {
  return {
    version: 1,
    id,
    kind: "personal",
    source: "template",
    title: `Quest ${id}`,
    blurb: "A test quest.",
    badge: { name: "Tester", accent: "tps" },
    createdAt: "2026-12-15T00:00:00.000Z",
    steps: [
      { id: "s1", kind: "listen", label: "Play Untrue", release: untrue },
      { id: "s2", kind: "listen_matching", label: "Play 2 from the 90s", filter: { decade: 1990 }, count: 2 },
      { id: "s3", kind: "crate", label: "Crate Mezzanine", release: mezzanine },
    ],
    ...extra,
  };
}

const daily = (day: string) => quest(`daily-${day}`, { kind: "daily", day, title: `Daily ${day}` });

const NOW = new Date("2026-12-16T12:00:00.000Z");
const stored = () => JSON.parse(localStorage.getItem(QUESTS_KEY) ?? "null");

beforeEach(() => {
  localStorage.clear();
  _resetQuestStore();
  vi.mocked(playSfx).mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("addQuest", () => {
  it("adds a quest with fresh progress and persists it", () => {
    expect(addQuest(quest("p-1"), NOW)).toBe(true);
    const s = getQuestState();
    expect(s.active.map((q) => q.id)).toEqual(["p-1"]);
    expect(s.progress["p-1"]).toMatchObject({ questId: "p-1", startedAt: NOW.toISOString() });
    expect(Object.keys(s.progress["p-1"].steps)).toEqual(["s1", "s2", "s3"]);
    expect(stored().active[0].id).toBe("p-1");
    expect(stored().version).toBe(1);
  });

  it("dedupes by id, and never re-adds a quest already earned", () => {
    addQuest(quest("p-1"), NOW);
    expect(addQuest(quest("p-1", { title: "Again" }), NOW)).toBe(false);
    expect(getQuestState().active).toHaveLength(1);
    expect(getQuestState().active[0].title).toBe("Quest p-1");

    // Earn it, then try again.
    const short = quest("p-2", { steps: [{ id: "s1", kind: "export", label: "Export a crate" }] });
    addQuest(short, NOW);
    recordQuestEvent({ type: "export", provider: "csv" }, NOW);
    expect(getQuestState().badges.map((b) => b.questId)).toEqual(["p-2"]);
    expect(addQuest(short, NOW)).toBe(false);
  });

  it("keeps one daily: a newer day's replaces the old one, an older one never does", () => {
    addQuest(daily("2026-12-15"), NOW);
    addQuest(quest("p-1"), NOW);
    expect(addQuest(daily("2026-12-16"), NOW)).toBe(true);
    let s = getQuestState();
    expect(s.active.map((q) => q.id)).toEqual(["p-1", "daily-2026-12-16"]);
    expect(s.progress["daily-2026-12-15"]).toBeUndefined();
    expect(s.dailyDay).toBe("2026-12-16");

    expect(addQuest(daily("2026-12-14"), NOW)).toBe(false);
    s = getQuestState();
    expect(s.active.map((q) => q.id)).toEqual(["p-1", "daily-2026-12-16"]);
  });

  it("refuses an expired quest and retires running ones past their date", () => {
    expect(addQuest(quest("old", { expiresAt: "2026-12-16T00:00:00.000Z" }), NOW)).toBe(false);
    addQuest(quest("soon", { expiresAt: "2026-12-16T18:00:00.000Z" }), NOW);
    const later = new Date("2026-12-17T00:00:00.000Z");
    addQuest(quest("p-2"), later);
    expect(getQuestState().active.map((q) => q.id)).toEqual(["p-2"]);
    expect(getQuestState().progress.soon).toBeUndefined();
  });

  it(`holds at most ${MAX_ACTIVE_QUESTS} and refuses the next rather than dropping one`, () => {
    for (let i = 0; i < MAX_ACTIVE_QUESTS; i++) expect(addQuest(quest(`p-${i}`), NOW)).toBe(true);
    expect(addQuest(quest("p-extra"), NOW)).toBe(false);
    expect(getQuestState().active).toHaveLength(MAX_ACTIVE_QUESTS);
  });

  it("refuses malformed quests (a step without its record would crash the reducer)", () => {
    const broken = quest("p-bad", { steps: [{ id: "s1", kind: "crate", label: "x" } as never] });
    expect(addQuest(broken, NOW)).toBe(false);
    expect(addQuest({ ...quest("p-v2"), version: 2 } as never, NOW)).toBe(false);
    expect(addQuest(null as never, NOW)).toBe(false);
    expect(getQuestState().active).toEqual([]);
  });

  it("refuses a counted step whose filter the matcher can't read", () => {
    const counted = (filter: unknown, count: unknown = 2) =>
      quest("p-f", { steps: [{ id: "s1", kind: "crate_matching", label: "x", filter, count } as never] });
    for (const filter of [{ genre: 5 }, { artist: ["Burial"] }, { label: {} }, { mood: 1 }, { decade: "1990" }, { decade: Infinity }]) {
      expect(addQuest(counted(filter), NOW)).toBe(false);
    }
    expect(addQuest(counted({ decade: 1990 }, Number.NaN), NOW)).toBe(false);
    expect(getQuestState().active).toEqual([]);
    // Null is "not set", as the matcher reads it.
    expect(addQuest(counted({ genre: "trip-hop", mood: null, decade: null }), NOW)).toBe(true);
  });

  it("abandonQuest drops the quest and its progress, not badges", () => {
    addQuest(quest("p-1"), NOW);
    addQuest(quest("p-2"), NOW);
    abandonQuest("p-1");
    const s = getQuestState();
    expect(s.active.map((q) => q.id)).toEqual(["p-2"]);
    expect(s.progress["p-1"]).toBeUndefined();
    abandonQuest("nope"); // no-op
    expect(getQuestState().active).toHaveLength(1);
  });
});

describe("recordQuestEvent", () => {
  it("ticks the matching step of every running quest", () => {
    addQuest(quest("p-1"), NOW);
    addQuest(quest("p-2"), NOW);
    recordQuestEvent({ type: "listen", release: untrue }, NOW);
    const s = getQuestState();
    expect(s.progress["p-1"].steps.s1.done).toBe(true);
    expect(s.progress["p-2"].steps.s1.done).toBe(true);
    expect(s.progress["p-1"].steps.s3.done).toBe(false);
  });

  it("counts distinct records only", () => {
    addQuest(quest("p-1"), NOW);
    recordQuestEvent({ type: "listen", release: dummy }, NOW);
    recordQuestEvent({ type: "listen", release: dummy }, NOW);
    expect(getQuestState().progress["p-1"].steps.s2).toMatchObject({ count: 1, done: false });
    recordQuestEvent({ type: "listen", release: maxinquaye }, NOW);
    expect(getQuestState().progress["p-1"].steps.s2).toMatchObject({ count: 2, done: true });
  });

  it("an event that touches nothing writes nothing", () => {
    addQuest(quest("p-1"), NOW);
    const before = localStorage.getItem(QUESTS_KEY);
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    expect(recordQuestEvent({ type: "favorite", release: untrue }, NOW)).toEqual([]);
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.getItem(QUESTS_KEY)).toBe(before);
  });

  it("completing a quest moves it to the badge shelf, announces it once and plays the chime", () => {
    const heard = vi.fn();
    const off = on("pulsar-quest-complete", heard);
    addQuest(quest("p-1"), NOW);
    addQuest(quest("p-2", { steps: [{ id: "s1", kind: "export", label: "Export" }] }), NOW);

    recordQuestEvent({ type: "listen", release: untrue }, NOW);
    recordQuestEvent({ type: "listen", release: dummy }, NOW);
    recordQuestEvent({ type: "listen", release: maxinquaye }, NOW);
    expect(heard).not.toHaveBeenCalled();
    const later = new Date("2026-12-16T13:00:00.000Z");
    expect(recordQuestEvent({ type: "crate", release: mezzanine }, later)).toEqual(["p-1"]);

    const s = getQuestState();
    expect(s.active.map((q) => q.id)).toEqual(["p-2"]);
    expect(s.progress["p-1"]).toBeUndefined();
    expect(s.badges).toEqual([
      { questId: "p-1", title: "Quest p-1", badge: { name: "Tester", accent: "tps" }, completedAt: later.toISOString() },
    ]);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith({ questId: "p-1", title: "Quest p-1" });
    expect(playSfx).toHaveBeenCalledTimes(1);
    expect(playSfx).toHaveBeenCalledWith("success");

    // The next completion goes on top: newest first.
    recordQuestEvent({ type: "export", provider: "csv" }, new Date("2026-12-16T14:00:00.000Z"));
    expect(getQuestState().badges.map((b) => b.questId)).toEqual(["p-2", "p-1"]);
    // Nothing left to complete: more events do nothing.
    recordQuestEvent({ type: "export", provider: "csv" }, NOW);
    expect(heard).toHaveBeenCalledTimes(2);
    off();
  });

  it("a quest the reducer chokes on doesn't stop the event reaching the others", () => {
    const genre = quest("p-genre", {
      steps: [{ id: "s1", kind: "crate_matching", label: "Crate 2 trip-hop", filter: { genre: "trip-hop" }, count: 2 }],
    });
    addQuest(genre, NOW);
    addQuest(quest("p-1"), NOW);
    // A record whose tags aren't all text: the genre matcher folds each one, and throws.
    const odd = { ...mezzanine, tags: [5] } as unknown as Release;
    expect(() => recordQuestEvent({ type: "crate", release: odd }, NOW)).not.toThrow();
    const s = getQuestState();
    expect(s.progress["p-1"].steps.s3.done).toBe(true);
    expect(s.progress["p-genre"].steps.s1.count).toBe(0);
    expect(s.active.map((q) => q.id)).toEqual(["p-genre", "p-1"]);
  });

  it("an expired quest is retired, not advanced", () => {
    addQuest(quest("p-1", { expiresAt: "2026-12-16T18:00:00.000Z" }), NOW);
    recordQuestEvent({ type: "listen", release: untrue }, new Date("2026-12-17T00:00:00.000Z"));
    expect(getQuestState().active).toEqual([]);
    expect(getQuestState().badges).toEqual([]);
  });
});

describe("persistence", () => {
  it("survives a reload", () => {
    addQuest(quest("p-1"), NOW);
    addQuest(daily("2026-12-16"), NOW);
    recordQuestEvent({ type: "listen", release: dummy }, NOW);
    const before = getQuestState();
    _resetQuestStore(); // what a fresh page load sees: only localStorage
    expect(getQuestState()).toEqual(before);
    expect(getQuestState().progress["p-1"].steps.s2.seen).toHaveLength(1);
  });

  it("starts empty on corrupt JSON, and the next write repairs it", () => {
    localStorage.setItem(QUESTS_KEY, "{not json");
    expect(getQuestState().active).toEqual([]);
    expect(addQuest(quest("p-1"), NOW)).toBe(true);
    expect(stored().active[0].id).toBe("p-1");
  });

  it("starts over on another schema version", () => {
    localStorage.setItem(QUESTS_KEY, JSON.stringify({ version: 99, active: [quest("p-1")], progress: {}, badges: [] }));
    expect(getQuestState().active).toEqual([]);
  });

  it("drops damaged entries and restarts progress that doesn't belong to its quest", () => {
    localStorage.setItem(
      QUESTS_KEY,
      JSON.stringify({
        version: 1,
        active: [quest("p-1"), { id: "junk" }, "nope", quest("p-2")],
        progress: { "p-1": { questId: "someone-else", steps: {}, startedAt: "x" }, "p-2": "broken" },
        badges: [{ questId: "b" }, { questId: "b1", title: "T", badge: { name: "n", accent: "vu" }, completedAt: "2026-01-01" }],
      })
    );
    const s = getQuestState();
    expect(s.active.map((q) => q.id)).toEqual(["p-1", "p-2"]);
    expect(s.progress["p-1"].questId).toBe("p-1");
    expect(s.progress["p-2"].questId).toBe("p-2");
    expect(s.badges.map((b) => b.questId)).toEqual(["b1"]);
    // And events apply to the restarted progress.
    recordQuestEvent({ type: "listen", release: untrue }, NOW);
    expect(getQuestState().progress["p-1"].steps.s1.done).toBe(true);
  });

  it("drops a stored quest whose filter would throw, so it can't freeze the others", () => {
    const bad = quest("p-bad", {
      steps: [{ id: "s1", kind: "crate_matching", label: "x", filter: { genre: 5 }, count: 2 } as never],
    });
    localStorage.setItem(QUESTS_KEY, JSON.stringify({ version: 1, active: [quest("p-1"), bad], progress: {}, badges: [] }));
    expect(getQuestState().active.map((q) => q.id)).toEqual(["p-1"]);
    const stop = startQuestTracking();
    emit("pulsar-crate-added", mezzanine);
    stop();
    expect(getQuestState().progress["p-1"].steps.s3.done).toBe(true);
  });

  it("knows the newest daily it was given, however it arrived", () => {
    const write = (s: object) => {
      _resetQuestStore();
      localStorage.setItem(QUESTS_KEY, JSON.stringify({ version: 1, active: [], progress: {}, badges: [], ...s }));
    };
    // On the board, with no mark (it came in by sync, not through addQuest).
    write({ active: [daily("2026-12-16")] });
    expect(getQuestState().dailyDay).toBe("2026-12-16");
    // Earned: the badge's id says which day's it was.
    write({ badges: [{ questId: "daily-2026-12-15", title: "T", badge: { name: "n", accent: "vu" }, completedAt: "2026-12-15T10:00:00Z" }] });
    expect(getQuestState().dailyDay).toBe("2026-12-15");
    // The newest of all of them; a stored mark that isn't a day is ignored.
    write({ dailyDay: "2026-12-14", active: [daily("2026-12-16")] });
    expect(getQuestState().dailyDay).toBe("2026-12-16");
    write({ dailyDay: "zzz" });
    expect(getQuestState().dailyDay).toBeUndefined();
    // The quest master's content-hashed ids date a badge just the same.
    write({ badges: [{ questId: "daily-2026-12-17-3951f0a57e", title: "T", badge: { name: "n", accent: "vu" }, completedAt: "2026-12-17T10:00:00Z" }] });
    expect(getQuestState().dailyDay).toBe("2026-12-17");
  });

  it("dailyIdDay reads the day from either daily id shape, and nothing else", () => {
    expect(dailyIdDay("daily-2026-12-16")).toBe("2026-12-16");
    expect(dailyIdDay("daily-2026-12-16-3951f0a57e")).toBe("2026-12-16");
    for (const id of ["p-3951f0a57e", "daily-2026-12-160", "xdaily-2026-12-16", "daily-26-12-16", ""]) {
      expect(dailyIdDay(id)).toBeNull();
    }
  });

  it("keeps working in memory when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(addQuest(quest("p-1"), NOW)).toBe(true);
    recordQuestEvent({ type: "listen", release: untrue }, NOW);
    expect(getQuestState().progress["p-1"].steps.s1.done).toBe(true);
    const { result } = renderHook(() => useQuests());
    expect(result.current.ready).toBe(true);
    expect(result.current.active.map((q) => q.id)).toEqual(["p-1"]);
  });

  it("stays in memory after a write fails (quota), rather than reading the stale copy back", () => {
    addQuest(quest("p-1"), NOW);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    recordQuestEvent({ type: "listen", release: untrue }, NOW);
    expect(getQuestState().progress["p-1"].steps.s1.done).toBe(true);
  });
});

describe("useQuests", () => {
  it("renders the empty, not-ready view on the server", () => {
    addQuest(quest("p-1"), NOW);
    function Probe() {
      const q = useQuests();
      return createElement("i", null, `${q.ready}:${q.active.length}`);
    }
    expect(renderToString(createElement(Probe))).toContain("false:0");
  });

  it("returns the same snapshot until something changes", () => {
    addQuest(quest("p-1"), NOW);
    const { result, rerender } = renderHook(() => useQuests());
    const first = result.current;
    expect(first.ready).toBe(true);
    rerender();
    expect(result.current).toBe(first);

    act(() => void recordQuestEvent({ type: "favorite", release: untrue }, NOW)); // touches nothing
    expect(result.current).toBe(first);

    act(() => void recordQuestEvent({ type: "listen", release: untrue }, NOW));
    expect(result.current).not.toBe(first);
    expect(result.current.progress["p-1"].steps.s1.done).toBe(true);
    const second = result.current;
    rerender();
    expect(result.current).toBe(second);
  });

  it("follows another tab's writes", () => {
    const { result } = renderHook(() => useQuests());
    expect(result.current.active).toEqual([]);
    const other = { version: 1, active: [quest("p-tab")], progress: {}, badges: [] };
    act(() => {
      localStorage.setItem(QUESTS_KEY, JSON.stringify(other));
      window.dispatchEvent(new StorageEvent("storage", { key: QUESTS_KEY }));
    });
    expect(result.current.active.map((q) => q.id)).toEqual(["p-tab"]);
  });

  it("subscribeQuests hears every committed change", () => {
    const fn = vi.fn();
    const off = subscribeQuests(fn);
    addQuest(quest("p-1"), NOW);
    recordQuestEvent({ type: "listen", release: untrue }, NOW);
    expect(fn).toHaveBeenCalledTimes(2);
    off();
    abandonQuest("p-1");
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe("startQuestTracking", () => {
  it("turns every bus fact into a quest event", () => {
    const stop = startQuestTracking();
    addQuest(
      quest("p-all", {
        steps: [
          { id: "a", kind: "listen", label: "l", release: untrue },
          { id: "b", kind: "crate", label: "c", release: mezzanine },
          { id: "c", kind: "favorite", label: "f", release: dummy },
          { id: "d", kind: "open_samples", label: "s", song: { artist: "Kanye West", title: "Stronger" } },
          { id: "e", kind: "export", label: "e" },
          { id: "f", kind: "listen", label: "never", release: maxinquaye },
        ],
      }),
      NOW
    );
    emit("pulsar-listen-counted", untrue);
    emit("pulsar-crate-added", mezzanine);
    emit("pulsar-favorited", dummy);
    emit("pulsar-samples-viewed", { artist: "Kanye West", title: "Stronger" });
    emit("pulsar-export-done", { provider: "csv", count: 3 });
    const steps = getQuestState().progress["p-all"].steps;
    expect(["a", "b", "c", "d", "e"].every((id) => steps[id].done)).toBe(true);
    expect(steps.f.done).toBe(false);
    stop();
  });

  it("is idempotent: two callers share one set of listeners, released by the last", () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const a = startQuestTracking();
    const b = startQuestTracking();
    const count = (spy: typeof add, name: string) => spy.mock.calls.filter((c) => c[0] === name).length;
    expect(count(add, "pulsar-crate-added")).toBe(1);

    addQuest(quest("p-1"), NOW);
    a();
    a(); // a second call from the same caller is ignored
    expect(count(remove, "pulsar-crate-added")).toBe(0);
    emit("pulsar-crate-added", mezzanine);
    expect(getQuestState().progress["p-1"].steps.s3.done).toBe(true);

    b();
    expect(count(remove, "pulsar-crate-added")).toBe(1);
    emit("pulsar-listen-counted", untrue);
    expect(getQuestState().progress["p-1"].steps.s1.done).toBe(false);
  });

  it("ignores malformed payloads instead of throwing", () => {
    const stop = startQuestTracking();
    addQuest(quest("p-1"), NOW);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    window.dispatchEvent(new CustomEvent("pulsar-listen-counted", { detail: { id: "x" } }));
    window.dispatchEvent(new CustomEvent("pulsar-crate-added"));
    window.dispatchEvent(new CustomEvent("pulsar-samples-viewed", { detail: null }));
    expect(errors).not.toHaveBeenCalled();
    expect(getQuestState().progress["p-1"].steps.s1.done).toBe(false);
    stop();
  });
});

describe("ensureDailyQuest", () => {
  const respond = (body: unknown, status = 200) =>
    vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
    );

  it("fetches today's daily once per day per tab and adds it", async () => {
    const fetchMock = respond({ quest: daily("2026-12-16") });
    vi.stubGlobal("fetch", fetchMock);
    expect(await ensureDailyQuest(NOW)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/quests/daily");
    expect(getQuestState().active.map((q) => q.id)).toEqual(["daily-2026-12-16"]);

    expect(await ensureDailyQuest(NOW)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("doesn't ask again once today's daily was taken on, even abandoned", async () => {
    addQuest(daily("2026-12-16"), NOW);
    abandonQuest("daily-2026-12-16");
    const fetchMock = respond({ quest: daily("2026-12-16") });
    vi.stubGlobal("fetch", fetchMock);
    expect(await ensureDailyQuest(NOW)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getQuestState().active).toEqual([]);
  });

  it("asks again on a new UTC day, and the new daily replaces yesterday's", async () => {
    addQuest(daily("2026-12-15"), new Date("2026-12-15T09:00:00.000Z"));
    vi.stubGlobal("fetch", respond({ quest: daily("2026-12-16") }));
    expect(await ensureDailyQuest(NOW)).toBe(true);
    expect(getQuestState().active.map((q) => q.id)).toEqual(["daily-2026-12-16"]);
  });

  it("a daily already on the board (merged in by sync) settles the day, even abandoned", async () => {
    // Arrived without addQuest's mark, the way the sign-in merge brings one.
    localStorage.setItem(
      QUESTS_KEY,
      JSON.stringify({ version: 1, active: [daily("2026-12-16")], progress: {}, badges: [] })
    );
    abandonQuest("daily-2026-12-16");
    _resetQuestStore(); // a reload
    const fetchMock = respond({ quest: daily("2026-12-16") });
    vi.stubGlobal("fetch", fetchMock);
    expect(await ensureDailyQuest(NOW)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getQuestState().active).toEqual([]);
  });

  it("refusing a daily already earned still records its day", () => {
    // An id the badge can't be dated by: only the quest itself says its day.
    const d = { ...daily("2026-12-16"), id: "daily-special" };
    localStorage.setItem(
      QUESTS_KEY,
      JSON.stringify({
        version: 1,
        active: [],
        progress: {},
        badges: [{ questId: d.id, title: d.title, badge: d.badge, completedAt: NOW.toISOString() }],
      })
    );
    expect(getQuestState().dailyDay).toBeUndefined();
    expect(addQuest(d, NOW)).toBe(false);
    expect(getQuestState().dailyDay).toBe("2026-12-16");
    expect(stored().dailyDay).toBe("2026-12-16");
  });

  it("yesterday's quest from the CDN doesn't use up the day: it asks again after the backoff", async () => {
    const midnight = new Date("2026-12-17T00:03:00.000Z");
    const stale = respond({ quest: { ...daily("2026-12-16"), expiresAt: "2026-12-16T23:59:59.999Z" } });
    vi.stubGlobal("fetch", stale);
    expect(await ensureDailyQuest(midnight)).toBe(false);
    expect(stale).toHaveBeenCalledTimes(1);

    const fresh = respond({ quest: daily("2026-12-17") });
    vi.stubGlobal("fetch", fresh);
    // Not straight away: the CDN would only say the same again.
    expect(await ensureDailyQuest(new Date("2026-12-17T00:05:00.000Z"))).toBe(false);
    expect(fresh).not.toHaveBeenCalled();
    expect(await ensureDailyQuest(new Date("2026-12-17T00:14:00.000Z"))).toBe(true);
    expect(getQuestState().active.map((q) => q.id)).toEqual(["daily-2026-12-17"]);
    // Settled now: no more asks today.
    expect(await ensureDailyQuest(new Date("2026-12-17T09:00:00.000Z"))).toBe(false);
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it("a failed ask is retried after the backoff, and two at once are one ask", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    expect(await ensureDailyQuest(NOW)).toBe(false);

    const later = new Date(NOW.getTime() + 11 * 60_000);
    const fetchMock = respond({ quest: daily("2026-12-16") });
    vi.stubGlobal("fetch", fetchMock);
    const [a, b] = await Promise.all([ensureDailyQuest(later), ensureDailyQuest(later)]);
    expect([a, b].sort()).toEqual([false, true]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("doesn't re-add a daily already completed", async () => {
    const d = { ...daily("2026-12-16"), steps: [{ id: "s1", kind: "export" as const, label: "Export" }] };
    // Earned on another day's tab state, with dailyDay lost (an older store).
    localStorage.setItem(
      QUESTS_KEY,
      JSON.stringify({
        version: 1,
        active: [],
        progress: {},
        badges: [{ questId: d.id, title: d.title, badge: d.badge, completedAt: NOW.toISOString() }],
      })
    );
    vi.stubGlobal("fetch", respond({ quest: d }));
    expect(await ensureDailyQuest(NOW)).toBe(false);
    expect(getQuestState().active).toEqual([]);
  });

  it("ignores every failure: network, status, body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    await expect(ensureDailyQuest(NOW)).resolves.toBe(false);

    _resetQuestStore();
    vi.stubGlobal("fetch", respond({ error: "nope" }, 503));
    await expect(ensureDailyQuest(NOW)).resolves.toBe(false);

    _resetQuestStore();
    vi.stubGlobal("fetch", respond({ quest: { id: "daily-x", steps: "no" } }));
    await expect(ensureDailyQuest(NOW)).resolves.toBe(false);

    _resetQuestStore();
    vi.stubGlobal("fetch", respond({ quest: quest("p-not-daily") }));
    await expect(ensureDailyQuest(NOW)).resolves.toBe(false);
    expect(getQuestState().active).toEqual([]);
  });

  it("gives up on a server that never answers", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          (_url: string, init?: RequestInit) =>
            new Promise((_, reject) => {
              init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
            })
        )
      );
      const pending = ensureDailyQuest(NOW);
      let settled = false;
      void pending.then(() => (settled = true));
      // A cold day generates on the request path, up to the route's 60s: keep waiting…
      await vi.advanceTimersByTimeAsync(60_000);
      expect(settled).toBe(false);
      // …but not for ever.
      await vi.advanceTimersByTimeAsync(6_000);
      await expect(pending).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("QuestEngine", () => {
  /** The route's answer: the daily of whatever UTC day it is when asked. */
  const route = () =>
    vi.fn(async () => {
      const day = utcDay(new Date());
      const body = { quest: { ...daily(day), expiresAt: `${day}T23:59:59.999Z` } };
      return new Response(JSON.stringify(body), { status: 200 });
    });
  const activeIds = () => getQuestState().active.map((q) => q.id);

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    // Back to jsdom's own getter, if a test pinned it.
    delete (document as unknown as Record<string, unknown>).visibilityState;
  });

  it("a tab left open past UTC midnight picks up the new day's daily without a reload", async () => {
    vi.setSystemTime(new Date("2026-12-16T23:50:00.000Z"));
    const fetchMock = route();
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(QuestEngine));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(activeIds()).toEqual(["daily-2026-12-16"]);

    // Overnight, the layout still mounted (client-side navigation never remounts it).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 3600_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(activeIds()).toEqual(["daily-2026-12-17"]);
  });

  it("checks again when the tab comes back into view", async () => {
    vi.setSystemTime(new Date("2026-12-16T22:00:00.000Z"));
    const fetchMock = route();
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(QuestEngine));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // A laptop asleep overnight: its timers didn't run, the clock moved on.
    vi.setSystemTime(new Date("2026-12-17T08:00:00.000Z"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(activeIds()).toEqual(["daily-2026-12-17"]);
  });
});
