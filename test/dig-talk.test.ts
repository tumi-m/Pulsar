import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "@/lib/catalog";
import { createCrate, getCrates, newCrate } from "@/lib/collection";
import { byKeyword, carry, finder, whoIsAsking } from "@/lib/dig/context";
import { keepTalk, keptTalk } from "@/lib/dig/keep";
import { setShelf } from "@/lib/dig/shelf";
import { SILENCE_MS, Talk, eventsOf, hear, history, type Exchange, type TalkOptions } from "@/lib/dig/talk";
import type { DigAsk, DigEvent } from "@/lib/dig/types";

/** The page's side of a conversation with the Selector. */

const [a, b, c] = CATALOG;
const body = (events: (DigEvent | string)[], cut = 11) => {
  const bytes = new TextEncoder().encode(events.map((e) => (typeof e === "string" ? e : JSON.stringify(e))).join("\n") + "\n");
  return new ReadableStream<Uint8Array>({
    start(s) {
      for (let i = 0; i < bytes.length; i += cut) s.enqueue(bytes.slice(i, i + cut));
      s.close();
    },
  });
};
const answers = (...events: DigEvent[]) => vi.fn<typeof fetch>(async () => new Response(body(events)));
const talkTo = (fetcher: typeof fetch, over: Partial<TalkOptions> = {}) => {
  const act = vi.fn(() => undefined as string | undefined);
  const fallback = vi.fn(async () => ({ reply: "From the shelf.", sets: [{ picks: [{ release: c }] }] }));
  const talk = new Talk({ context: () => ({ now: "noon" }), find: ({ release }) => release ?? null, act, fallback, fetch: fetcher, ...over });
  return { talk, act, fallback, last: () => talk.exchanges.at(-1)! };
};
const sentTo = (f: ReturnType<typeof answers>, i = 0) => JSON.parse(String(f.mock.calls[i][1]?.body)) as DigAsk;

beforeEach(() => {
  localStorage.clear();
  setShelf([]);
});

describe("asking again", () => {
  it("puts the new answer in place of one that was cut off, picture and all", async () => {
    let go = 0;
    const f = vi.fn<typeof fetch>(async () => new Response(body(go++ ? [{ t: "text", d: "All of it." }, { t: "end", how: "answered" }] : [{ t: "text", d: "Half of" }])));
    const { talk, last } = talkTo(f);
    await talk.ask("before");
    await talk.ask("one");
    expect(talk.exchanges).toHaveLength(2);
    go = 0;
    await talk.again();
    expect(last()).toMatchObject({ text: "one", reply: "Half of", how: "cut", again: true });
    await talk.again();
    expect(talk.exchanges).toHaveLength(2);
    expect(last()).toMatchObject({ text: "one", reply: "All of it.", how: "answered" });
    expect(last().again).toBeFalsy();
    // The half answer isn't part of what the model is told was said.
    expect(sentTo(f as ReturnType<typeof answers>, 3).messages.filter((m) => m.content === "Half of")).toHaveLength(1);
  });

  it("is offered when nobody came, and not where there is nobody to ask", async () => {
    const failed = talkTo(answers({ t: "end", how: "failed" }));
    await failed.talk.ask("one");
    expect(failed.last()).toMatchObject({ how: "shelf", again: true });
    const off = talkTo(answers({ t: "end", how: "off" }));
    await off.talk.ask("one");
    expect(off.last()).toMatchObject({ how: "shelf", again: false });
  });
});

describe("a conversation kept for the tab", () => {
  it("is there after a reload, without its pictures, and goes on", async () => {
    const f = answers({ t: "text", d: "These." }, { t: "records", records: [{ release: a, why: "Rain" }] }, { t: "end", how: "answered" });
    const { talk } = talkTo(f);
    await talk.ask("one");
    await talk.ask("", { picture: "data:image/jpeg;base64,AAAA" });
    keepTalk(talk.exchanges);
    expect(sessionStorage.getItem("pulsar_selector_talk")).not.toContain("AAAA");
    const after = new Talk(talk.options, keptTalk());
    expect(after.exchanges.map((x) => [x.text, x.reply, x.sets[0].picks[0].release.id])).toEqual([["one", "These.", a.id], ["A picture of mine", "These.", a.id]]);
    // Its own numbers: a new question never lands on an old answer.
    await after.ask("two");
    expect(new Set(after.exchanges.map((x) => x.id)).size).toBe(3);
    keepTalk([]);
    expect(keptTalk()).toEqual([]);
  });

  it("leaves behind what it can't read", () => {
    sessionStorage.setItem("pulsar_selector_talk", "{nope");
    expect(keptTalk()).toEqual([]);
    sessionStorage.setItem("pulsar_selector_talk", JSON.stringify([{ text: "x" }, { text: "x", reply: "y", how: "answered", steps: [], next: [], deeds: [], sets: [{ picks: [{}] }] }, null]));
    expect(keptTalk()).toEqual([]);
  });
});

describe("Talk", () => {
  it("puts an answer together from its lines", async () => {
    const f = answers(
      { t: "thinking" },
      { t: "text", d: "Let me look." },
      { t: "aside" },
      { t: "step", id: "1.0", text: "Looking for X", state: "on" },
      { t: "step", id: "1.0", text: "Looking for X", state: "done" },
      { t: "text", d: "Try " },
      { t: "text", d: "these." },
      { t: "records", title: "Late", records: [{ release: a, why: "Rain" }, { release: a, why: "Again" }, { release: b }], next: ["Older"] },
      { t: "end", how: "answered", lookups: 1, ms: 900 }
    );
    const { talk, last } = talkTo(f);
    await talk.ask("  something late ");
    expect(last()).toMatchObject({ text: "something late", reply: "Try these.", how: "answered", lookups: 1, next: ["Older"], steps: [{ state: "done" }] });
    expect(last().sets[0].picks.map((p) => p.release.id)).toEqual([a.id, b.id]);
    expect(talk.busy).toBe(false);
    expect(sentTo(f)).toMatchObject({ now: "noon", messages: [{ role: "user", content: "something late" }] });
  });

  it("remembers what was shown, so the next question can mean it", async () => {
    const f = vi.fn<typeof fetch>(async () => new Response(body([{ t: "text", d: "These." }, { t: "records", records: [{ release: a }, { release: b }] }, { t: "end", how: "answered" }])));
    const { talk } = talkTo(f);
    await talk.ask("one");
    await talk.ask("play the second");
    const { messages } = sentTo(f, 1);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(messages[1].records!.map((r) => r.title)).toEqual([a.title, b.title]);
  });

  it("does a thing once, as it is heard, and never for records nobody has", async () => {
    const { talk, act, last } = talkTo(
      answers({ t: "text", d: "On it." }, { t: "do", act: { kind: "play", records: [{ release: a }] } }, { t: "do", act: { kind: "play", records: [{ id: "gone" }] } }, { t: "text", d: " Enjoy." }, { t: "end", how: "answered" })
    );
    await talk.ask("play it");
    expect(act).toHaveBeenCalledTimes(1);
    expect(last().deeds).toHaveLength(1);
  });

  it("keeps the crate it made, so it can be taken back", async () => {
    const { talk, last } = talkTo(answers({ t: "text", d: "Made." }, { t: "do", act: { kind: "crate", name: "Bus", records: [{ release: a }] } }, { t: "end", how: "answered" }), { act: () => "crate-9" });
    await talk.ask("make a tape");
    expect(last().deeds[0].act).toMatchObject({ kind: "crate", crateId: "crate-9" });
    talk.undo(last().id, last().deeds[0]);
    expect(last().deeds).toEqual([]);
  });

  it("answers from the shelf when nobody does: down, off, busy or offline", async () => {
    for (const [f, how] of [
      [answers({ t: "end", how: "busy" }), "busy"],
      [answers({ t: "end", how: "off" }), "off"],
      [vi.fn<typeof fetch>(async () => Promise.reject(new TypeError("offline"))), "failed"],
      [vi.fn<typeof fetch>(async () => new Response("<h1>502</h1>", { status: 502 })), "failed"],
    ] as const) {
      const { talk, last, fallback } = talkTo(f);
      await talk.ask("house");
      expect(last()).toMatchObject({ how: "shelf", reply: "From the shelf." });
      expect(fallback).toHaveBeenCalledWith("house", [], { how, picture: false });
    }
  });

  it("keeps what there was when an answer is cut off", async () => {
    const { talk, last, fallback } = talkTo(answers({ t: "text", d: "It starts" }));
    await talk.ask("x");
    expect(last()).toMatchObject({ how: "cut", reply: "It starts" });
    expect(fallback).not.toHaveBeenCalled();
  });

  it("stops when told to, and one question at a time", async () => {
    let end = () => {};
    const f = vi.fn<typeof fetch>(async (_u, init) => new Response(new ReadableStream({ start(s) {
      s.enqueue(new TextEncoder().encode('{"t":"text","d":"Well"}\n'));
      end = () => s.error(new DOMException("x", "AbortError"));
      init!.signal!.addEventListener("abort", end);
    } })));
    const { talk, last, fallback } = talkTo(f);
    const going = talk.ask("x");
    await vi.waitFor(() => expect(last().reply).toBe("Well"));
    await talk.ask("another");
    expect(talk.exchanges).toHaveLength(1);
    talk.stop();
    await going;
    expect(last()).toMatchObject({ how: "stopped", reply: "Well" });
    expect(fallback).not.toHaveBeenCalled();
    expect(talk.busy).toBe(false);
  });

  it("takes an answer the page had itself", () => {
    const f = answers();
    const { talk, last } = talkTo(f);
    talk.put("What’s the story?", { reply: "It came out in 1987.", sets: [] });
    expect(last()).toMatchObject({ how: "shelf", reply: "It came out in 1987." });
    expect(f).not.toHaveBeenCalled();
    expect(history(talk.exchanges)).toEqual([{ role: "user", content: "What’s the story?" }, { role: "assistant", content: "It came out in 1987." }]);
  });
});

describe("nobody there", () => {
  /** A connection that stays open: `say` puts a line on it, and it breaks when it is told to stop. */
  const open = () => {
    let out!: ReadableStreamDefaultController<Uint8Array>;
    const fetcher = vi.fn<typeof fetch>(async (_, init) => {
      const lines = new ReadableStream<Uint8Array>({
        start(c) {
          out = c;
          init?.signal?.addEventListener("abort", () => c.error(new DOMException("stopped", "AbortError")));
        },
      });
      return new Response(lines);
    });
    return { fetcher, say: (line: string) => out.enqueue(new TextEncoder().encode(`${line}\n`)), end: () => out.close() };
  };

  it("answers from the shelf when the line goes quiet, and doesn't call that being stopped", async () => {
    vi.useFakeTimers();
    try {
      const { fetcher } = open();
      const { talk } = talkTo(fetcher);
      const asked = talk.ask("something slow");
      await vi.advanceTimersByTimeAsync(SILENCE_MS - 1000);
      expect(talk.busy).toBe(true);
      await vi.advanceTimersByTimeAsync(1000);
      await asked;
      expect(talk.busy).toBe(false);
      expect(talk.exchanges.at(-1)!.how).toBe("shelf");
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits as long as it takes for one that is only thinking", async () => {
    vi.useFakeTimers();
    try {
      const { fetcher, say, end } = open();
      const { talk } = talkTo(fetcher);
      const asked = talk.ask("something slow");
      for (let i = 0; i < 10; i++) {
        await vi.advanceTimersByTimeAsync(8000);
        say("");
      }
      expect(talk.busy).toBe(true);
      say(JSON.stringify({ t: "text", d: "Here." }));
      say(JSON.stringify({ t: "end", how: "answered" }));
      end();
      await vi.advanceTimersByTimeAsync(100);
      await asked;
      expect(talk.exchanges.at(-1)!.reply).toBe("Here.");
      expect(talk.exchanges.at(-1)!.how).toBe("answered");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("reading the lines", () => {
  it("survives a split letter, an empty line and one that isn't an event", async () => {
    const got: DigEvent[] = [];
    for await (const e of eventsOf(body([{ t: "text", d: "日本 🌙" }, "", "<html>", "7", { t: "end", how: "answered" }], 1))) got.push(e);
    expect(got).toEqual([{ t: "text", d: "日本 🌙" }, { t: "end", how: "answered" }]);
  });
  it("closes a look-up that was still going when it ended", () => {
    const x = { steps: [{ id: "1", text: "x", state: "on" }], thinking: true } as unknown as Exchange;
    expect(hear(x, { t: "end", how: "cut" }, () => null)).toMatchObject({ thinking: false, how: "cut", steps: [{ state: "none" }] });
  });
});

describe("who is asking", () => {
  it("says how many are in a crate too big to send", () => {
    newCrate("Everything", Array.from({ length: 41 }, (_, i) => ({ ...a, id: `r${i}`, title: `Record ${i}` })));
    const sent = (open?: string) => whoIsAsking(null, open).crates!.find((c) => c.name === "Everything")!;
    expect(sent()).toMatchObject({ all: 41 });
    expect(sent().records).toHaveLength(40);
    // The one that is open goes whole.
    expect(sent("Everything").records).toHaveLength(41);
    expect(sent("Everything")).not.toHaveProperty("all");
  });
  it("sends crates with records in them, the one asked about first", () => {
    newCrate("First", [a]);
    createCrate("Empty");
    newCrate("Second", [b]);
    setShelf([a, b, c]);
    const who = whoIsAsking(c, "Second");
    expect(who.crate).toBe("Second");
    expect(who.crates!.map((x) => x.name).slice(0, 2).sort()).toEqual(["First", "Second"]);
    expect(who.crates![0].name).toBe("Second");
    expect(who.crates!.some((x) => x.name === "Empty")).toBe(false);
    expect(who.crates![0]).not.toHaveProperty("all");
    expect(who.playing).toMatchObject({ id: c.id, title: c.title });
    expect(who.fresh).toHaveLength(3);
    expect(JSON.stringify(who)).not.toContain("undefined");
  });
  it("uses the page's own copy of a record, whose heart and crate go by its id", () => {
    const wall = { ...a, id: "from-the-archive" };
    setShelf([wall]);
    const find = finder(() => []);
    expect(find({ release: a })!.id).toBe("from-the-archive");
    expect(find({ id: "from-the-archive" })).toBe(wall);
    expect(find({ id: "nobody" })).toBeNull();
    expect(find({ release: b })).toBe(b);
  });
});

describe("with nobody behind the counter", () => {
  const why = { how: "off" as const, picture: false };
  it("matches by the words, and says what it heard", async () => {
    setShelf(CATALOG);
    const { reply, sets } = await byKeyword("dreamy house", [], why);
    expect(reply).toContain("hypnotic and house");
    expect(sets[0].picks.length).toBeGreaterThan(3);
  });
  it("keeps the last question in a follow-up", () => {
    expect(carry(["90s house", "older, sad"])).toMatchObject({ genres: ["House"], moods: ["melancholic"] });
    expect(carry(["sad house", "jazz"])).toMatchObject({ genres: ["Jazz"], moods: ["melancholic"] });
  });
  it("owns up to a picture it can't see and a search that found nothing", async () => {
    expect((await byKeyword("", [], { how: "off", picture: true })).reply).toMatch(/Tell me about it/);
    setShelf([a]);
    expect((await byKeyword("zzqx", [], { how: "failed", picture: false })).reply).toMatch(/can’t be reached.*Nothing on the shelf/);
  });
});

describe("newCrate", () => {
  it("keeps the order, and never two by one name", () => {
    const first = newCrate("Bus", [c, a, b, a]);
    const second = newCrate("Bus", [a]);
    expect(first.releases.map((r) => r.id)).toEqual([c.id, a.id, b.id]);
    expect(second.name).not.toBe("Bus");
    expect(getCrates().filter((x) => x.name.startsWith("Bus"))).toHaveLength(2);
  });
});
