import { describe, it, expect } from "vitest";
import {
  applyQuestEvent,
  isQuestComplete,
  startProgress,
  stepProgressText,
} from "@/lib/quests/progress";
import type { Quest, QuestEvent, QuestProgress } from "@/lib/quests/types";
import type { Release } from "@/lib/types";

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

const untrue = rel("Burial", "Untrue", { release_date: "2007-11-05", genre: "Electronic" });
const dummy = rel("Massive Attack", "Mezzanine", { release_date: "1998-04-20", genre: "Trip-Hop" });
const nineties = [
  rel("Portishead", "Dummy", { release_date: "1994-08-22" }),
  dummy,
  rel("Tricky", "Maxinquaye", { release_date: "1995-02-20" }),
];

const quest: Quest = {
  version: 1,
  id: "q-test",
  kind: "personal",
  source: "template",
  title: "Bristol, 1994",
  blurb: "A test quest.",
  badge: { name: "Tester", accent: "tps" },
  createdAt: "2026-12-15T00:00:00.000Z",
  steps: [
    { id: "s1", kind: "listen", label: "Play Untrue", release: untrue },
    { id: "s2", kind: "listen_matching", label: "Play 3 from the 90s", filter: { decade: 1990 }, count: 3 },
    { id: "s3", kind: "crate", label: "Crate Mezzanine", release: dummy },
    { id: "s4", kind: "crate_matching", label: "Crate 2 from the 90s", filter: { decade: 1990 }, count: 2 },
    { id: "s5", kind: "favorite", label: "Favorite Untrue", release: untrue },
    { id: "s6", kind: "open_samples", label: "Open the samples on Stronger", song: { artist: "Kanye West", title: "Stronger" } },
  ],
};

const T0 = new Date("2026-12-15T10:00:00.000Z");
const T1 = new Date("2026-12-15T11:00:00.000Z");

const listen = (release: Release): QuestEvent => ({ type: "listen", release });
const crate = (release: Release): QuestEvent => ({ type: "crate", release });

/** Freeze an object graph, so any mutation in the reducer throws. */
function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object") {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** Apply events in order and return the final result. */
function run(q: Quest, events: QuestEvent[], p = startProgress(q, T0)) {
  let res = { progress: p, changed: false, completedStepIds: [] as string[], questCompleted: false };
  const completions: string[] = [];
  let questCompletions = 0;
  for (const e of events) {
    res = applyQuestEvent(q, res.progress, e, T1);
    completions.push(...res.completedStepIds);
    if (res.questCompleted) questCompletions++;
  }
  return { ...res, completions, questCompletions };
}

describe("startProgress", () => {
  it("starts every step fresh", () => {
    const p = startProgress(quest, T0);
    expect(p.questId).toBe("q-test");
    expect(p.startedAt).toBe(T0.toISOString());
    expect(p.completedAt).toBeUndefined();
    expect(Object.keys(p.steps)).toEqual(["s1", "s2", "s3", "s4", "s5", "s6"]);
    for (const sp of Object.values(p.steps)) expect(sp).toEqual({ count: 0, done: false, seen: [] });
  });
});

describe("applyQuestEvent — single-target steps", () => {
  it("listen ticks on that record (any edition), with doneAt", () => {
    const res = applyQuestEvent(quest, startProgress(quest, T0), listen(rel("burial", "Untrue (Remastered)")), T1);
    expect(res.changed).toBe(true);
    expect(res.completedStepIds).toEqual(["s1"]);
    expect(res.progress.steps.s1).toEqual({ count: 1, done: true, seen: ["burial::untrue"], doneAt: T1.toISOString() });
    expect(res.questCompleted).toBe(false);
  });

  it("listen ignores other records and other event types", () => {
    const p = startProgress(quest, T0);
    expect(applyQuestEvent(quest, p, listen(rel("Burial", "Kindred")), T1).changed).toBe(false);
    const crated = applyQuestEvent(quest, p, crate(untrue), T1);
    expect(crated.progress.steps.s1.done).toBe(false);
  });

  it("crate, favorite and open_samples tick on their own events", () => {
    const { progress } = run(quest, [
      crate(dummy),
      { type: "favorite", release: untrue },
      { type: "samples", song: { artist: "kanye west", title: "Stronger" } },
    ]);
    expect(progress.steps.s3.done).toBe(true);
    expect(progress.steps.s5.done).toBe(true);
    expect(progress.steps.s6.done).toBe(true);
    expect(progress.steps.s1.done).toBe(false); // a favourite is not a listen
  });

  it("open_samples needs the same song", () => {
    const res = applyQuestEvent(quest, startProgress(quest, T0), { type: "samples", song: { artist: "Kanye West", title: "Power" } }, T1);
    expect(res.changed).toBe(false);
  });

  it("export ticks on any export", () => {
    const q: Quest = { ...quest, steps: [...quest.steps, { id: "s7", kind: "export", label: "Export a crate" }] };
    const res = applyQuestEvent(q, startProgress(q, T0), { type: "export", provider: "csv" }, T1);
    expect(res.completedStepIds).toEqual(["s7"]);
    expect(res.progress.steps.s7).toMatchObject({ count: 1, done: true, seen: [] });
  });
});

describe("applyQuestEvent — counted steps", () => {
  it("counts distinct matching records", () => {
    const { progress } = run(quest, [listen(nineties[0]), listen(nineties[2])]);
    expect(progress.steps.s2).toEqual({
      count: 2,
      done: false,
      seen: ["portishead::dummy", "tricky::maxinquaye"],
    });
    expect(stepProgressText(quest.steps[1], progress.steps.s2)).toBe("2/3");
  });

  it("ignores a repeat of a record already counted", () => {
    const first = applyQuestEvent(quest, startProgress(quest, T0), listen(nineties[0]), T1);
    const again = applyQuestEvent(quest, first.progress, listen(rel("PORTISHEAD", "Dummy (Deluxe Edition)", { release_date: "1994-08-22" })), T1);
    expect(again.changed).toBe(false);
    expect(again.progress).toBe(first.progress);
    expect(again.progress.steps.s2.count).toBe(1);
  });

  it("ignores records that don't match the filter", () => {
    const res = applyQuestEvent(quest, startProgress(quest, T0), listen(untrue), T1);
    expect(res.progress.steps.s2.count).toBe(0);
  });

  it("finishes at count and then ignores further matches", () => {
    const { progress, completions } = run(quest, [
      ...nineties.map(listen),
      listen(rel("DJ Shadow", "Endtroducing.....", { release_date: "1996-09-16" })),
    ]);
    expect(progress.steps.s2).toMatchObject({ count: 3, done: true, doneAt: T1.toISOString() });
    expect(progress.steps.s2.seen).toHaveLength(3);
    expect(completions.filter((id) => id === "s2")).toHaveLength(1);
  });

  it("crate_matching counts crate events only", () => {
    const { progress } = run(quest, [listen(nineties[0]), crate(nineties[0]), crate(nineties[1])]);
    expect(progress.steps.s4).toMatchObject({ count: 2, done: true });
    // The second crate was also the Mezzanine crate step.
    expect(progress.steps.s3.done).toBe(true);
  });
});

describe("applyQuestEvent — the whole quest", () => {
  const all: QuestEvent[] = [
    listen(untrue),
    ...nineties.map(listen),
    crate(dummy),
    crate(nineties[0]),
    { type: "favorite", release: untrue },
    { type: "samples", song: { artist: "Kanye West", title: "Stronger" } },
  ];

  it("completes once, stamping completedAt on the last step", () => {
    const res = run(quest, all);
    expect(isQuestComplete(quest, res.progress)).toBe(true);
    expect(res.progress.completedAt).toBe(T1.toISOString());
    expect(res.questCompletions).toBe(1);
    expect(new Set(res.completions)).toEqual(new Set(["s1", "s2", "s3", "s4", "s5", "s6"]));
  });

  it("steps can be finished in any order", () => {
    const res = run(quest, [...all].reverse());
    expect(res.progress.completedAt).toBe(T1.toISOString());
    expect(res.questCompletions).toBe(1);
  });

  it("only the event that finishes the last step reports questCompleted", () => {
    let p = startProgress(quest, T0);
    const flags: boolean[] = [];
    for (const e of all) {
      const r = applyQuestEvent(quest, p, e, T1);
      flags.push(r.questCompleted);
      p = r.progress;
    }
    expect(flags.filter(Boolean)).toHaveLength(1);
    expect(flags[flags.length - 1]).toBe(true);
  });

  it("ignores everything after completion", () => {
    const done = run(quest, all).progress;
    for (const e of [listen(rel("New", "Record", { release_date: "1993-01-01" })), crate(untrue), { type: "export", provider: "spotify" } as QuestEvent]) {
      const r = applyQuestEvent(quest, done, e, new Date("2027-01-01T00:00:00Z"));
      expect(r.changed).toBe(false);
      expect(r.progress).toBe(done);
      expect(r.questCompleted).toBe(false);
    }
  });

  it("one event can finish several steps", () => {
    const q: Quest = {
      ...quest,
      steps: [
        { id: "s1", kind: "listen", label: "Play Mezzanine", release: dummy },
        { id: "s2", kind: "listen_matching", label: "Play 1 trip-hop record", filter: { genre: "trip-hop" }, count: 1 },
        { id: "s3", kind: "export", label: "Export" },
      ],
    };
    const r = applyQuestEvent(q, startProgress(q, T0), listen(dummy), T1);
    expect(r.completedStepIds).toEqual(["s1", "s2"]);
  });
});

describe("applyQuestEvent — robustness and immutability", () => {
  it("never mutates the quest, the progress or the event", () => {
    const q = deepFreeze(structuredClone(quest));
    const p = deepFreeze(startProgress(q, T0));
    const e = deepFreeze(listen(nineties[0]));
    const before = structuredClone(p);
    const r = applyQuestEvent(q, p, e, T1);
    expect(r.changed).toBe(true);
    expect(p).toEqual(before);
    expect(r.progress).not.toBe(p);
    // Untouched steps are shared, touched ones are new.
    expect(r.progress.steps.s1).toBe(p.steps.s1);
    expect(r.progress.steps.s2).not.toBe(p.steps.s2);
  });

  it("treats a step missing from stored progress as fresh", () => {
    const p = startProgress(quest, T0);
    const { s2: _dropped, ...rest } = p.steps;
    const partial: QuestProgress = { ...p, steps: rest };
    const r = applyQuestEvent(quest, partial, listen(nineties[0]), T1);
    expect(r.progress.steps.s2).toEqual({ count: 1, done: false, seen: ["portishead::dummy"] });
  });

  it("survives damaged stored step progress", () => {
    const p = startProgress(quest, T0);
    const damaged = { ...p, steps: { ...p.steps, s2: { count: "x", done: "yes", seen: null } as never } };
    const r = applyQuestEvent(quest, damaged, listen(nineties[0]), T1);
    expect(r.progress.steps.s2).toEqual({ count: 1, done: false, seen: ["portishead::dummy"] });
  });

  it("ignores progress that belongs to another quest", () => {
    const p = { ...startProgress(quest, T0), questId: "other" };
    expect(applyQuestEvent(quest, p, listen(untrue), T1).changed).toBe(false);
  });

  it("ignores malformed events", () => {
    const p = startProgress(quest, T0);
    expect(applyQuestEvent(quest, p, { type: "listen" } as never, T1).changed).toBe(false);
    expect(applyQuestEvent(quest, p, { type: "samples" } as never, T1).changed).toBe(false);
    expect(applyQuestEvent(quest, p, { type: "nope" } as never, T1).changed).toBe(false);
  });
});

describe("isQuestComplete", () => {
  it("is false until every step is done", () => {
    const p = startProgress(quest, T0);
    expect(isQuestComplete(quest, p)).toBe(false);
    const allDone = Object.fromEntries(quest.steps.map((s) => [s.id, { count: 1, done: true, seen: [] }]));
    expect(isQuestComplete(quest, { ...p, steps: allDone })).toBe(true);
  });
  it("trusts a completedAt stamp", () => {
    expect(isQuestComplete(quest, { ...startProgress(quest, T0), completedAt: T1.toISOString() })).toBe(true);
  });
  it("an empty quest is never complete", () => {
    const empty = { ...quest, steps: [] };
    expect(isQuestComplete(empty, startProgress(empty, T0))).toBe(false);
  });
});

describe("stepProgressText", () => {
  it("reads like the tracker", () => {
    expect(stepProgressText(quest.steps[1], { count: 0, done: false, seen: [] })).toBe("0/3");
    expect(stepProgressText(quest.steps[1], { count: 2, done: false, seen: [] })).toBe("2/3");
    expect(stepProgressText(quest.steps[1], { count: 3, done: true, seen: [] })).toBe("done");
    expect(stepProgressText(quest.steps[0], { count: 0, done: false, seen: [] })).toBe("0/1");
    expect(stepProgressText(quest.steps[0], undefined)).toBe("0/1");
    expect(stepProgressText(quest.steps[3], undefined)).toBe("0/2");
  });
  it("never shows more than the goal", () => {
    expect(stepProgressText(quest.steps[3], { count: 9, done: false, seen: [] })).toBe("2/2");
  });
});
