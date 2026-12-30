import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Quest, QuestProgress } from "@/lib/quests/types";
import { device, person } from "./device";
import { calm, fault, rows, seen, sql } from "./stand";

const ME = "00000000-0000-0000-0000-0000000000a2";
const soon = new Date(Date.now() + 86_400_000).toISOString();
const quest = {
  version: 1,
  id: "p-0011223344556677",
  kind: "personal",
  title: "Two songs",
  brief: "Hear both.",
  difficulty: "easy",
  source: "template",
  badge: { name: "Both", tone: "gold" },
  createdAt: new Date().toISOString(),
  expiresAt: soon,
  steps: [
    { id: "s1", kind: "listen", label: "Hear one", release: { id: "r1", artist: "A", title: "One" } },
    { id: "s2", kind: "listen", label: "Hear two", release: { id: "r2", artist: "B", title: "Two" } },
    { id: "s3", kind: "listen", label: "Hear three", release: { id: "r3", artist: "C", title: "Three" } },
  ],
} as unknown as Quest;
const now = new Date().toISOString();
const did = (...ids: string[]): QuestProgress => ({ questId: quest.id, startedAt: now, steps: Object.fromEntries(ids.map((s) => [s, { count: 1, done: true, seen: [], doneAt: now }])) }) as unknown as QuestProgress;
const there = () => rows(`select progress->'steps'->'s1'->>'done', progress->'steps'->'s2'->>'done', completed_at is not null from quest_progress where user_id = '${ME}'`)[0];

beforeEach(async () => {
  await calm();
  sql("truncate quest_progress");
  person(ME);
});
afterEach(calm);

describe("a quest on two devices", () => {
  const holding = async (...ids: string[]) => {
    const d = await device(ME);
    d.on(() => d.quests.replaceQuestState({ version: 1, active: [quest], progress: { [quest.id]: did(...ids) }, badges: [] } as never));
    return d;
  };

  it("keeps what both did when they send at the same moment", async () => {
    const phone = await holding("s1");
    const laptop = await holding("s2");
    // The phone has read the server, and is slow to write to it.
    await fault({ on: "POST /quest_progress", ms: 500 });
    const slow = phone.on(() => phone.questSync.pushQuests(ME));
    await new Promise((r) => setTimeout(r, 200));
    await laptop.on(() => laptop.questSync.pushQuests(ME));
    await slow;
    expect(there()?.slice(0, 2)).toEqual(["true", "true"]);
  });

  it("never un-finishes a quest", async () => {
    const phone = await holding("s1");
    const laptop = await device(ME);
    laptop.on(() => laptop.quests.replaceQuestState({ version: 1, active: [], progress: {}, badges: [{ questId: quest.id, title: quest.title, badge: quest.badge, completedAt: now }] } as never));
    await fault({ on: "POST /quest_progress", ms: 500 });
    const slow = phone.on(() => phone.questSync.pushQuests(ME));
    await new Promise((r) => setTimeout(r, 200));
    await laptop.on(() => laptop.questSync.pushQuests(ME));
    await slow;
    expect(there()?.[2]).toBe("t");
  });

  it("doesn't take away a quest the other device has just finished", async () => {
    const phone = await holding("s1");
    await phone.on(() => phone.questSync.pushQuests(ME));
    const laptop = await device(ME);
    laptop.on(() => laptop.quests.replaceQuestState({ version: 1, active: [], progress: {}, badges: [{ questId: quest.id, title: quest.title, badge: quest.badge, completedAt: now }] } as never));
    // Given up on the phone, while the laptop finishes it.
    phone.on(() => phone.quests.abandonQuest(quest.id));
    await fault({ on: "DELETE /quest_progress", ms: 500 });
    const slow = phone.on(() => phone.questSync.pushQuests(ME));
    await new Promise((r) => setTimeout(r, 200));
    await laptop.on(() => laptop.questSync.pushQuests(ME));
    await slow;
    expect(there()?.[2]).toBe("t");
  });

  it("writes nothing when there is nothing new", async () => {
    const phone = await holding("s1");
    await phone.on(() => phone.questSync.pushQuests(ME));
    await calm();
    await phone.on(() => phone.questSync.pushQuests(ME));
    expect((await seen()).map((r) => r.method)).toEqual(["GET"]);
  });

  it("finds its way through more badges than the server gives at once", async () => {
    sql(`insert into quest_progress (user_id, quest_id, quest, progress, completed_at) select '${ME}', 'p-' || lpad(i::text, 6, '0'), '{"title":"t","badge":{}}', '{}', now() from generate_series(1, 1500) i`);
    const phone = await holding("s1");
    expect((await phone.on(() => phone.questSync.pullQuests(ME)))?.badges).toHaveLength(1500);
  });

  /** The page, loaded again: everything it only remembered is gone. */
  const reload = (d: Awaited<ReturnType<typeof device>>) => d.on(() => (d.quests._resetQuestStore(), d.questSync._resetQuestSync()));
  const board = (d: Awaited<ReturnType<typeof device>>) => d.on(() => d.quests.getQuestState().active.map((q) => q.id));

  it("stays given up, though the server didn't hear of it before the page was closed", async () => {
    const phone = await holding("s1");
    await phone.on(() => phone.questSync.pushQuests(ME));
    await fault({ on: "/quest_progress", status: 503, times: 9 });
    phone.on(() => phone.quests.abandonQuest(quest.id));
    await phone.on(() => phone.questSync.pushQuests(ME));
    expect(there()).toBeTruthy();
    await calm();
    reload(phone);
    await phone.on(() => phone.questSync.syncQuestsOnSignIn(ME));
    expect(board(phone)).toEqual([]);
    expect(there()).toBeUndefined();
  });

  it("goes from the other device too, and isn't sent back up by it", async () => {
    const phone = await holding("s1");
    const laptop = await device(ME);
    await phone.on(() => phone.questSync.pushQuests(ME));
    await laptop.on(() => laptop.questSync.syncQuestsOnSignIn(ME));
    expect(board(laptop)).toEqual([quest.id]);
    phone.on(() => phone.quests.abandonQuest(quest.id));
    await phone.on(() => phone.questSync.pushQuests(ME));
    reload(laptop);
    await laptop.on(() => laptop.questSync.pushQuests(ME));
    expect([board(laptop), there()]).toEqual([[], undefined]);
  });

  it("isn't given up because the server couldn't say, and belongs to one person", async () => {
    const phone = await holding("s1");
    await phone.on(() => phone.questSync.pushQuests(ME));
    await fault({ on: "/quest_progress", status: 503, times: 9 });
    await phone.on(() => phone.questSync.syncQuestsOnSignIn(ME));
    expect(board(phone)).toEqual([quest.id]);
    await calm();
    const YOU = "00000000-0000-0000-0000-0000000000b2";
    person(YOU);
    phone.as(YOU);
    await phone.on(() => phone.sync.syncCollection(YOU));
    await phone.on(() => phone.questSync.syncQuestsOnSignIn(YOU));
    expect(board(phone)).toEqual([]);
    expect(rows(`select count(*) from quest_progress where user_id = '${YOU}'`)).toEqual([["0"]]);
    phone.as(ME);
    await phone.on(() => phone.sync.syncCollection(ME));
    await phone.on(() => phone.questSync.syncQuestsOnSignIn(ME));
    expect(board(phone)).toEqual([quest.id]);
  });
});
