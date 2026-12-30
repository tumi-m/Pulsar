import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  mergeQuestProgress,
  mergeQuestStates,
  pullQuests,
  pushQuests,
  rowsToQuestState,
  syncQuestsOnSignIn,
  _resetQuestSync,
} from "@/lib/quests/sync";
import {
  MAX_ACTIVE_QUESTS,
  _resetQuestStore,
  abandonQuest,
  addQuest,
  ensureDailyQuest,
  getQuestState,
  recordQuestEvent,
  type QuestState,
} from "@/lib/quests/store";
import { startProgress } from "@/lib/quests/progress";
import type { EarnedBadge, Quest, QuestProgress } from "@/lib/quests/types";
import type { Release } from "@/lib/types";

/* ── a recording stand-in for the Supabase client ───────────────── */

interface Call {
  table: string;
  op: "select" | "upsert" | "update" | "delete" | "";
  args: unknown[];
  filters: unknown[][];
}

const db = vi.hoisted(() => ({
  calls: [] as Call[],
  rows: [] as unknown[],
  readError: null as unknown,
  writeError: null as unknown,
  throwOn: null as string | null,
  /** Who is signed in, in this browser. */
  who: "u1",
  /** When set, a real table: upserts and deletes change it, selects read it. */
  live: null as Map<string, Record<string, unknown>> | null,
  /** Holds back the ANSWER to the next select (the read itself happens at once), like a slow phone network. */
  hold: null as Promise<void> | null,
}));

vi.mock("@/lib/supabase", () => {
  const from = (table: string) => {
    if (db.throwOn === "from") throw new Error("network down");
    const call: Call = { table, op: "", args: [], filters: [] };
    db.calls.push(call);
    const apply = () => {
      const live = db.live!;
      if (call.op === "select") return { data: [...live.values()].map((r) => structuredClone(r)), error: null };
      const hit = [...live.values()].filter((r) =>
        call.filters.every(([how, col, v]) => {
          const at = (r as Record<string, unknown>)[col as string];
          // Nobody else's rows are in here, and rows put in by hand don't say whose they are.
          if (col === "user_id") return true;
          return how === "in" ? (v as unknown[]).includes(at) : how === "is" ? (at ?? null) === v : at === v;
        })
      );
      const done: Record<string, unknown>[] = [];
      if (call.op === "upsert") {
        for (const row of call.args[0] as Record<string, unknown>[]) {
          if (live.has(row.quest_id as string) && (call.args[1] as { ignoreDuplicates?: boolean }).ignoreDuplicates) continue;
          live.set(row.quest_id as string, structuredClone(row));
          done.push(row);
        }
      }
      if (call.op === "update") for (const r of hit) done.push(Object.assign(r, structuredClone(call.args[0])));
      if (call.op === "delete") for (const r of hit) live.delete(r.quest_id as string);
      return { data: done, error: null };
    };
    const result = () =>
      db.live
        ? apply()
        : call.op === "select"
          ? { data: db.readError ? null : db.rows, error: db.readError }
          : { data: db.writeError ? null : [call.args[0]].flat(), error: db.writeError };
    const run = async () => {
      const res = result();
      const gate = call.op === "select" ? db.hold : null;
      if (gate) {
        db.hold = null;
        await gate;
      }
      return res;
    };
    const b: Record<string, unknown> = {
      // After a write it only says what to answer with.
      select: (...a: unknown[]) => (call.op || ((call.op = "select"), (call.args = a)), b),
      update: (...a: unknown[]) => ((call.op = "update"), (call.args = a), b),
      is: (...a: unknown[]) => (call.filters.push(["is", ...a]), b),
      order: () => b,
      limit: () => b,
      upsert: (...a: unknown[]) => ((call.op = "upsert"), (call.args = a), b),
      delete: () => ((call.op = "delete"), b),
      eq: (...a: unknown[]) => (call.filters.push(["eq", ...a]), b),
      in: (...a: unknown[]) => (call.filters.push(["in", ...a]), b),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => run().then(ok, bad),
    };
    return b;
  };
  return { supabase: { from, auth: { getSession: async () => ({ data: { session: { user: { id: db.who } } } }) } } };
});

/* ── fixtures ───────────────────────────────────────────────────── */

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
      { id: "s2", kind: "listen_matching", label: "Play 3 from the 90s", filter: { decade: 1990 }, count: 3 },
      { id: "s3", kind: "crate", label: "Crate Mezzanine", release: mezzanine },
    ],
    ...extra,
  };
}

const T0 = new Date("2026-12-15T10:00:00.000Z");
const T1 = new Date("2026-12-15T11:00:00.000Z");
const NOW = new Date("2026-12-16T12:00:00.000Z");

const state = (s: Partial<QuestState>): QuestState => ({ version: 1, active: [], progress: {}, badges: [], ...s });
const badge = (questId: string, completedAt: string): EarnedBadge => ({
  questId,
  title: `Quest ${questId}`,
  badge: { name: "Tester", accent: "tps" },
  completedAt,
});

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object") {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/* ── merge ──────────────────────────────────────────────────────── */

describe("mergeQuestProgress", () => {
  const q = quest("p-1");
  const p = (startedAt: Date, steps: QuestProgress["steps"], extra: Partial<QuestProgress> = {}): QuestProgress => ({
    ...startProgress(q, startedAt),
    steps: { ...startProgress(q, startedAt).steps, ...steps },
    ...extra,
  });

  it("merges step-wise: max count, done OR, seen unioned, earliest start and doneAt", () => {
    const a = p(T1, {
      s1: { count: 1, done: true, seen: ["burial::untrue"], doneAt: T1.toISOString() },
      s2: { count: 1, done: false, seen: ["portishead::dummy"] },
    });
    const b = p(T0, {
      s1: { count: 1, done: true, seen: ["burial::untrue"], doneAt: T0.toISOString() },
      s2: { count: 1, done: false, seen: ["tricky::maxinquaye"] },
      s3: { count: 1, done: true, seen: ["massiveattack::mezzanine"], doneAt: T1.toISOString() },
    });
    const m = mergeQuestProgress(q, deepFreeze(a), deepFreeze(b))!;
    expect(m.questId).toBe("p-1");
    expect(m.startedAt).toBe(T0.toISOString());
    expect(m.steps.s1).toEqual({ count: 1, done: true, seen: ["burial::untrue"], doneAt: T0.toISOString() });
    // Each device counted a different record: two distinct records in all.
    expect(m.steps.s2).toEqual({ count: 2, done: false, seen: ["portishead::dummy", "tricky::maxinquaye"] });
    expect(m.steps.s3.done).toBe(true);
    expect(m.completedAt).toBeUndefined();
  });

  it("a counted step whose union reaches its goal is done", () => {
    const a = p(T0, { s2: { count: 2, done: false, seen: ["a::1", "b::2"] } });
    const b = p(T0, { s2: { count: 1, done: false, seen: ["c::3"] } });
    expect(mergeQuestProgress(q, a, b)!.steps.s2).toMatchObject({ count: 3, done: true });
  });

  it("keeps completedAt from either side, and passes a lone side through", () => {
    const a = p(T0, {}, { completedAt: T1.toISOString() });
    const b = p(T0, {});
    expect(mergeQuestProgress(q, a, b)!.completedAt).toBe(T1.toISOString());
    expect(mergeQuestProgress(q, b, a)!.completedAt).toBe(T1.toISOString());
    expect(mergeQuestProgress(q, a, undefined)).toBe(a);
    expect(mergeQuestProgress(q, undefined, b)).toBe(b);
  });

  it("survives damaged steps", () => {
    const a = { questId: "p-1", startedAt: T0.toISOString(), steps: { s1: { count: "x", seen: "y" } } } as never;
    const b = p(T0, {});
    const m = mergeQuestProgress(q, a, b)!;
    expect(m.steps.s1).toEqual({ count: 0, done: false, seen: [] });
  });
});

describe("mergeQuestStates", () => {
  it("unions quests by id, this device's version and order first", () => {
    const local = state({ active: [quest("a"), quest("b", { title: "Local B" })] });
    const remote = state({ active: [quest("b", { title: "Remote B" }), quest("c")] });
    const m = mergeQuestStates(deepFreeze(local), deepFreeze(remote));
    expect(m.active.map((q) => q.id)).toEqual(["a", "b", "c"]);
    expect(m.active[1].title).toBe("Local B");
  });

  it("merges each quest's progress", () => {
    const q = quest("a");
    const lp = startProgress(q, T1);
    const rp = startProgress(q, T0);
    lp.steps.s1 = { count: 1, done: true, seen: ["burial::untrue"], doneAt: T1.toISOString() };
    rp.steps.s3 = { count: 1, done: true, seen: ["massiveattack::mezzanine"], doneAt: T1.toISOString() };
    const m = mergeQuestStates(
      state({ active: [q], progress: { a: lp } }),
      state({ active: [q], progress: { a: rp } })
    );
    expect(m.progress.a.steps.s1.done).toBe(true);
    expect(m.progress.a.steps.s3.done).toBe(true);
    expect(m.progress.a.startedAt).toBe(T0.toISOString());
  });

  it("unions badges by quest id, newest first", () => {
    const m = mergeQuestStates(
      state({ badges: [badge("x", "2026-12-10T00:00:00Z"), badge("y", "2026-12-01T00:00:00Z")] }),
      state({ badges: [badge("y", "2026-12-02T00:00:00Z"), badge("z", "2026-12-12T00:00:00Z")] })
    );
    expect(m.badges.map((b) => b.questId)).toEqual(["z", "x", "y"]);
    expect(m.badges.find((b) => b.questId === "y")!.completedAt).toBe("2026-12-01T00:00:00Z");
  });

  it("a quest finished on one device is finished on both", () => {
    const m = mergeQuestStates(
      state({ active: [quest("a")], progress: { a: startProgress(quest("a"), T0) } }),
      state({ badges: [badge("a", "2026-12-15T12:00:00Z")] })
    );
    expect(m.active).toEqual([]);
    expect(m.progress.a).toBeUndefined();
    expect(m.badges.map((b) => b.questId)).toEqual(["a"]);
  });

  it("steps finished between two devices complete the quest", () => {
    const q = quest("a", {
      steps: [
        { id: "s1", kind: "listen", label: "l", release: untrue },
        { id: "s3", kind: "crate", label: "c", release: mezzanine },
      ],
    });
    const lp = startProgress(q, T0);
    const rp = startProgress(q, T0);
    lp.steps.s1 = { count: 1, done: true, seen: ["k"], doneAt: "2026-12-15T10:30:00.000Z" };
    rp.steps.s3 = { count: 1, done: true, seen: ["m"], doneAt: "2026-12-15T11:30:00.000Z" };
    const m = mergeQuestStates(state({ active: [q], progress: { a: lp } }), state({ active: [q], progress: { a: rp } }));
    expect(m.active).toEqual([]);
    expect(m.badges).toEqual([
      { questId: "a", title: "Quest a", badge: q.badge, completedAt: "2026-12-15T11:30:00.000Z" },
    ]);
  });

  it("keeps the later daily day", () => {
    expect(mergeQuestStates(state({ dailyDay: "2026-12-15" }), state({ dailyDay: "2026-12-16" })).dailyDay).toBe(
      "2026-12-16"
    );
    expect(mergeQuestStates(state({ dailyDay: "2026-12-16" }), state({})).dailyDay).toBe("2026-12-16");
    expect(mergeQuestStates(state({}), state({})).dailyDay).toBeUndefined();
  });
});

describe("rowsToQuestState", () => {
  it("reads running rows as quests and finished rows as badges, skipping junk", () => {
    const q = quest("a");
    const s = rowsToQuestState([
      { quest_id: "a", quest: q, progress: startProgress(q, T0), completed_at: null },
      { quest_id: "b", quest: { id: "b", title: "Done", badge: { name: "n", accent: "vu" } }, progress: {}, completed_at: "2026-12-14T00:00:00Z" },
      { quest_id: "c", quest: { id: "c" }, progress: null, completed_at: null },
      { quest_id: "d", quest: quest("other"), progress: null, completed_at: null },
      null as never,
    ]);
    expect(s.active.map((x) => x.id)).toEqual(["a"]);
    expect(s.progress.a.questId).toBe("a");
    expect(s.badges).toEqual([{ questId: "b", title: "Done", badge: { name: "n", accent: "vu" }, completedAt: "2026-12-14T00:00:00Z" }]);
  });
});

/* ── Supabase ───────────────────────────────────────────────────── */

describe("pull / push", () => {
  beforeEach(() => {
    localStorage.clear();
    _resetQuestStore();
    _resetQuestSync();
    db.calls = [];
    db.rows = [];
    db.readError = null;
    db.writeError = null;
    db.throwOn = null;
    db.live = null;
    db.hold = null;
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("does nothing at all without Supabase", async () => {
    vi.unstubAllEnvs();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    addQuest(quest("a"), NOW);
    expect(await pullQuests("u1")).toBeNull();
    await pushQuests("u1");
    expect(db.calls).toEqual([]);
  });

  it("pull reads the user's rows from quest_progress", async () => {
    const q = quest("a");
    db.rows = [{ quest_id: "a", quest: q, progress: startProgress(q, T0), completed_at: null }];
    const s = await pullQuests("u1");
    expect(s!.active.map((x) => x.id)).toEqual(["a"]);
    expect(db.calls[0]).toMatchObject({ table: "quest_progress", op: "select" });
    expect(db.calls[0].filters).toContainEqual(["eq", "user_id", "u1"]);
  });

  it("pull tells nothing stored from a missing table or no network", async () => {
    expect(await pullQuests("u1")).toMatchObject({ active: [], badges: [] });
    db.readError = { message: 'relation "public.quest_progress" does not exist' };
    expect(await pullQuests("u1")).toBeNull();
    db.throwOn = "from";
    expect(await pullQuests("u1")).toBeNull();
  });

  it("push upserts running quests and badges on (user_id, quest_id)", async () => {
    addQuest(quest("a"), NOW);
    addQuest(quest("b", { steps: [{ id: "s1", kind: "export", label: "Export" }] }), NOW);
    recordQuestEvent({ type: "export", provider: "csv" }, NOW);
    await pushQuests("u1");

    const upsert = db.calls.find((c) => c.op === "upsert")!;
    expect(upsert.table).toBe("quest_progress");
    expect(upsert.args[1]).toEqual({ onConflict: "user_id,quest_id", ignoreDuplicates: true });
    const rows = upsert.args[0] as Record<string, unknown>[];
    expect(rows.map((r) => [r.quest_id, r.completed_at])).toEqual([
      ["a", null],
      ["b", NOW.toISOString()],
    ]);
    expect(rows.every((r) => r.user_id === "u1" && r.quest && r.progress)).toBe(true);
    expect(rows[0].quest).toMatchObject({ id: "a", steps: expect.any(Array) });
    // A badge row is enough for another device to put it on its shelf.
    expect(rowsToQuestState(rows as never).badges.map((b) => b.questId)).toEqual(["b"]);
  });

  it("push never rolls back what another device did", async () => {
    const q = quest("a");
    addQuest(q, T0);
    const theirs = startProgress(q, T1); // this device began it first, so there is something to say
    theirs.steps.s3 = { count: 1, done: true, seen: ["massiveattack::mezzanine"], doneAt: T1.toISOString() };
    db.rows = [
      { quest_id: "a", progress: theirs, completed_at: null },
      // Finished on another device: stays finished, and this device's running
      // copy isn't written over it.
      { quest_id: "z", progress: {}, completed_at: "2026-12-14T00:00:00Z" },
    ];
    addQuest(quest("z"), NOW);
    await pushQuests("u1");
    const writes = db.calls.filter((c) => c.op === "upsert" || c.op === "update");
    expect(writes).toHaveLength(1);
    expect(writes[0].filters).toContainEqual(["eq", "quest_id", "a"]);
    // Over what was read, and nothing written since.
    expect(writes[0].filters).toContainEqual(["is", "completed_at", null]);
    expect((writes[0].args[0] as { progress: QuestProgress }).progress.steps.s3.done).toBe(true);
    expect(db.calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("push deletes the running row of a quest abandoned here, and nothing else", async () => {
    addQuest(quest("a"), NOW);
    addQuest(quest("gone"), NOW);
    await pushQuests("u1"); // both reach the server from this device
    abandonQuest("gone");
    db.calls = [];
    db.rows = [
      { quest_id: "a", progress: null, completed_at: null },
      { quest_id: "gone", progress: null, completed_at: null },
      { quest_id: "earned-elsewhere", progress: null, completed_at: "2026-12-01T00:00:00Z" },
      // Started on another device since this one last merged: not this device's to delete.
      { quest_id: "theirs", progress: null, completed_at: null },
    ];
    await pushQuests("u1");
    const del = db.calls.filter((c) => c.op === "delete");
    expect(del).toHaveLength(1);
    expect(del[0].filters).toContainEqual(["eq", "user_id", "u1"]);
    expect(del[0].filters).toContainEqual(["in", "quest_id", ["gone"]]);
  });

  it("a push before the sign-in merge deletes nothing, so another device's quest survives", async () => {
    const phone = quest("from-phone");
    db.rows = [{ quest_id: "from-phone", quest: phone, progress: startProgress(phone, T0), completed_at: null }];
    // A new day: the daily lands, and its change is pushed, before the pull has run.
    addQuest(quest("daily-2026-12-16", { kind: "daily", day: "2026-12-16" }), NOW);
    await pushQuests("u1");
    expect(db.calls.some((c) => c.op === "delete")).toBe(false);

    await syncQuestsOnSignIn("u1");
    expect(getQuestState().active.map((q) => q.id)).toEqual(["daily-2026-12-16", "from-phone"]);
    expect(db.calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("a quest merged in at sign-in and then abandoned here is deleted", async () => {
    const phone = quest("from-phone");
    db.rows = [{ quest_id: "from-phone", quest: phone, progress: startProgress(phone, T0), completed_at: null }];
    await syncQuestsOnSignIn("u1");
    abandonQuest("from-phone");
    db.calls = [];
    await pushQuests("u1");
    const del = db.calls.find((c) => c.op === "delete")!;
    expect(del.filters).toContainEqual(["in", "quest_id", ["from-phone"]]);
  });

  it("a quest the merge couldn't fit (this board full) stays on the server", async () => {
    for (let i = 0; i < MAX_ACTIVE_QUESTS; i++) addQuest(quest(`local-${i}`), NOW);
    const phone = quest("from-phone");
    db.rows = [{ quest_id: "from-phone", quest: phone, progress: startProgress(phone, T0), completed_at: null }];
    await syncQuestsOnSignIn("u1");
    expect(getQuestState().active.map((q) => q.id)).not.toContain("from-phone");
    expect(db.calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("what one account held says nothing about another's rows", async () => {
    addQuest(quest("a"), NOW);
    await pushQuests("u1");
    abandonQuest("a");
    db.calls = [];
    db.rows = [{ quest_id: "a", progress: null, completed_at: null }];
    await pushQuests("u2");
    expect(db.calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("push is quiet about a missing table or a dead network", async () => {
    addQuest(quest("a"), NOW);
    db.readError = { message: 'relation "public.quest_progress" does not exist' };
    await expect(pushQuests("u1")).resolves.toBeUndefined();
    expect(db.calls.some((c) => c.op === "upsert")).toBe(false);
    db.readError = null;
    db.writeError = { message: "permission denied" };
    await expect(pushQuests("u1")).resolves.toBeUndefined();
    db.throwOn = "from";
    await expect(pushQuests("u1")).resolves.toBeUndefined();
  });

  it("sign-in merges the server's quests into this device's, then pushes the union", async () => {
    addQuest(quest("local"), NOW);
    const remote = quest("remote");
    db.rows = [
      { quest_id: "remote", quest: remote, progress: startProgress(remote, T0), completed_at: null },
      { quest_id: "old", quest: { id: "old", title: "Old", badge: { name: "n", accent: "lcd" } }, progress: {}, completed_at: "2026-12-01T00:00:00Z" },
    ];
    await syncQuestsOnSignIn("u1");
    const s = getQuestState();
    expect(s.active.map((q) => q.id)).toEqual(["local", "remote"]);
    expect(s.badges.map((b) => b.questId)).toEqual(["old"]);
    const rows = db.calls.find((c) => c.op === "upsert")!.args[0] as Record<string, unknown>[];
    expect(rows.map((r) => r.quest_id)).toEqual(["local"]); // the server has the others, just so
  });

  /* ── dead dailies ── */

  // Ids as the quest master stamps them: the day plus a content hash.
  const dailyQ = (day: string) =>
    quest(`daily-${day}-c0ffee${day.slice(-2)}`, {
      kind: "daily",
      day,
      title: `Daily ${day}`,
      expiresAt: `${day}T23:59:59.999Z`,
    });
  const running = () => [...db.live!.values()].filter((r) => !r.completed_at).map((r) => r.quest_id);

  it("a daily past its day is deleted from the server, though this page never held it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      db.live = new Map();
      vi.setSystemTime(new Date("2026-12-15T09:00:00.000Z"));
      addQuest(dailyQ("2026-12-15"));
      await pushQuests("u1");
      // Each new day, a fresh page: the daily lands and is pushed before the
      // sign-in pull, so yesterday's is replaced here before it was ever held.
      for (const day of ["2026-12-16", "2026-12-17", "2026-12-18"]) {
        vi.setSystemTime(new Date(`${day}T09:00:00.000Z`));
        _resetQuestSync();
        addQuest(dailyQ(day));
        await pushQuests("u1");
        await syncQuestsOnSignIn("u1");
        await pushQuests("u1");
      }
      expect(running()).toEqual(["daily-2026-12-18-c0ffee18"]);
      expect(getQuestState().active.map((q) => q.id)).toEqual(["daily-2026-12-18-c0ffee18"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("only a daily older than this device's day is dead: a later one, a finished one and other quests stay", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(NOW); // 2026-12-16
      addQuest(quest("p-1"), NOW);
      db.rows = [
        { quest_id: "daily-2026-12-14", progress: null, completed_at: null },
        { quest_id: "daily-2026-12-15-3951f0a57e", progress: null, completed_at: null },
        // Today's, though another device's (one day can have two): not dead, not this page's.
        { quest_id: "daily-2026-12-16-aa11bb22cc", progress: null, completed_at: null },
        { quest_id: "daily-2026-12-17", progress: null, completed_at: null }, // a device already past midnight
        { quest_id: "daily-2026-12-10", progress: null, completed_at: "2026-12-10T12:00:00Z" },
        { quest_id: "theirs", progress: null, completed_at: null },
      ];
      await pushQuests("u1");
      const del = db.calls.filter((c) => c.op === "delete");
      expect(del).toHaveLength(1);
      expect(del[0].filters).toContainEqual(["in", "quest_id", ["daily-2026-12-14", "daily-2026-12-15-3951f0a57e"]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("yesterday's daily, still on a board left open past midnight, isn't written back up as running", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-16T23:50:00.000Z"));
      addQuest(dailyQ("2026-12-16"));
      addQuest(quest("p-1"));
      vi.setSystemTime(new Date("2026-12-17T00:10:00.000Z")); // no event has retired it yet
      await pushQuests("u1");
      const rows = db.calls.find((c) => c.op === "upsert")!.args[0] as Record<string, unknown>[];
      expect(rows.map((r) => r.quest_id)).toEqual(["p-1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  /* ── one sync at a time ── */

  /** Start a push whose server read answers only when the returned `release` is called. */
  async function slowPush() {
    let release!: () => void;
    db.hold = new Promise<void>((r) => (release = r));
    const selects = db.calls.filter((c) => c.op === "select").length;
    const push = pushQuests("u1");
    // Under way: it has read the store and asked the server.
    await vi.waitFor(() => expect(db.calls.filter((c) => c.op === "select").length).toBe(selects + 1));
    return { push, release };
  }
  /** Long enough for an unqueued push to run start to finish. */
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it("a push that started before a quest was finished can't land over the badge", async () => {
    db.live = new Map();
    const q = quest("p-1", {
      steps: [
        { id: "s1", kind: "listen", label: "Play Untrue", release: untrue },
        { id: "s2", kind: "export", label: "Export" },
      ],
    });
    addQuest(q, NOW);
    recordQuestEvent({ type: "listen", release: untrue }, NOW);
    await pushQuests("u1");

    const first = await slowPush();
    expect(recordQuestEvent({ type: "export", provider: "csv" }, NOW)).toEqual(["p-1"]);
    const second = pushQuests("u1"); // SyncBridge's push of the completion
    await settle();
    first.release();
    await Promise.all([first.push, second]);

    expect(db.live.get("p-1")!.completed_at).toBe(NOW.toISOString());
    const elsewhere = await pullQuests("u1");
    expect(elsewhere!.badges.map((b) => b.questId)).toEqual(["p-1"]);
    expect(elsewhere!.active).toEqual([]);
  });

  it("a push that started before a quest was abandoned can't put its row back", async () => {
    db.live = new Map();
    addQuest(quest("p-1"), NOW);
    await pushQuests("u1");

    const first = await slowPush();
    abandonQuest("p-1");
    const second = pushQuests("u1");
    await settle();
    first.release();
    await Promise.all([first.push, second]);
    expect(db.live.has("p-1")).toBe(false);
  });

  it("the sign-in merge waits for a push in flight, so a row it deletes isn't merged back", async () => {
    db.live = new Map();
    addQuest(quest("gone"), NOW);
    await pushQuests("u1");
    abandonQuest("gone");

    const first = await slowPush(); // will delete "gone"
    const signIn = syncQuestsOnSignIn("u1");
    await settle();
    first.release();
    await Promise.all([first.push, signIn]);
    expect(getQuestState().active.map((q) => q.id)).toEqual([]);
    expect(db.live.has("gone")).toBe(false);
  });

  it("pushes asked for while one waits its turn are that one push", async () => {
    addQuest(quest("p-1"), NOW);
    const a = pushQuests("u1");
    const b = pushQuests("u1");
    expect(b).toBe(a);
    await a;
    expect(db.calls.filter((c) => c.op === "upsert")).toHaveLength(1);
    expect(pushQuests("u1")).not.toBe(a); // a later change gets a push of its own
  });

  it("a push that never answers stops holding up the rest after a while", async () => {
    vi.useFakeTimers();
    try {
      addQuest(quest("p-1"), NOW);
      db.hold = new Promise<void>(() => {}); // the network dropped it
      void pushQuests("u1");
      await vi.advanceTimersByTimeAsync(0); // under way, so the next is a push of its own
      expect(db.calls.filter((c) => c.op === "select")).toHaveLength(1);
      const next = pushQuests("u1").then(() => "done");
      await vi.advanceTimersByTimeAsync(29_000);
      expect(db.calls.filter((c) => c.op === "upsert")).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(2_000);
      await expect(next).resolves.toBe("done");
      expect(db.calls.filter((c) => c.op === "upsert")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  /* ── a daily that arrived by sync ── */

  it("a daily merged in at sign-in and abandoned here isn't fetched back on the next load", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(NOW);
      const d = dailyQ("2026-12-16");
      db.rows = [{ quest_id: d.id, quest: d, progress: startProgress(d, T0), completed_at: null }];
      await syncQuestsOnSignIn("u1");
      expect(getQuestState().active.map((q) => q.id)).toEqual([d.id]);
      expect(getQuestState().dailyDay).toBe("2026-12-16");
      abandonQuest(d.id);

      _resetQuestStore(); // reload
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ quest: d }), { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      expect(await ensureDailyQuest(NOW)).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(getQuestState().active).toEqual([]);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
