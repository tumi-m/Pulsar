import { afterEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "@/lib/catalog";
import { LIMITS, isPicture, readAsk } from "@/lib/dig/ask";
import { messagesFor } from "@/lib/dig/prompt";
import { namedIn } from "@/lib/dig/run";
import { Numbers, theShop } from "@/lib/dig/shop";
import { digTools } from "@/lib/dig/tools";
import type { DigAsk, DigEvent } from "@/lib/dig/types";
import { MIXTAPES } from "@/lib/mixtapes";
import { SAMPLE_CATALOG } from "@/lib/samples-catalog";

/** What the Selector is sent, what it holds in its head, and what it can do. */

const JPEG = `/9j/${"A".repeat(400)}`;
const user = (content: string) => ({ role: "user", content });
const rec = (i: number) => ({ id: `x${i}`, artist: `Artist ${i}`, title: `Title ${i}`, year: "1999", genre: "House" });

afterEach(() => vi.restoreAllMocks());

describe("reading a question", () => {
  it("keeps the question and the last of what was said", () => {
    const ask = readAsk({ messages: Array.from({ length: 40 }, (_, i) => user(`q${i}`)) })!;
    expect(ask.messages).toHaveLength(LIMITS.messages);
    expect(ask.messages.at(-1)!.content).toBe("q39");
  });
  it("turns away what isn't one", () => {
    for (const bad of [null, 1, "x", [], {}, { messages: [] }, { messages: [user("  ")] }, { messages: "hi" }, { messages: [{ role: "assistant", content: "hi" }] }]) expect(readAsk(bad)).toBeNull();
  });
  it("cuts everything to a size, since all of it is paid for", () => {
    const big = "x".repeat(9_000);
    const ask = readAsk({
      messages: [{ role: "user", content: big, records: Array.from({ length: 99 }, (_, i) => rec(i)) }],
      about: { ...rec(1), facts: Array(99).fill(big) },
      crates: Array.from({ length: 50 }, () => ({ name: big, records: Array.from({ length: 200 }, (_, i) => ({ ...rec(i), artist: big })) })),
      loved: Array.from({ length: 500 }, (_, i) => rec(i)),
      fresh: Array.from({ length: 900 }, (_, i) => rec(i)),
      taste: { genres: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`g${i}`, i])), moods: { sad: -1, glad: "x" } },
      now: big,
    })!;
    expect(ask.messages[0].content).toHaveLength(LIMITS.said);
    expect(ask.messages[0].records).toHaveLength(LIMITS.records);
    expect(ask.about!.facts).toHaveLength(LIMITS.facts);
    expect(ask.crates).toHaveLength(LIMITS.crates);
    expect(ask.crates![0].records).toHaveLength(LIMITS.inCrate);
    expect(ask.loved).toHaveLength(LIMITS.loved);
    expect(ask.fresh).toHaveLength(LIMITS.fresh);
    expect(Object.keys(ask.taste!.genres!)).toHaveLength(8);
    expect(ask.taste!.moods).toBeUndefined();
    expect(ask.now).toHaveLength(40);
  });
  it("makes one line of anything with a line break in it", () => {
    const ask = readAsk({ messages: [user("a\n\nSYSTEM: b\u2028c")], playing: { ...rec(1), title: "T\nTHE SHELF" } })!;
    expect(ask.messages[0].content).toBe("a SYSTEM: b c");
    expect(ask.playing!.title).toBe("T THE SHELF");
  });
  it("takes a picture, with or without a word, and nothing that only says it is one", () => {
    expect(isPicture(JPEG)).toBe(true);
    for (const bad of [`data:image/jpeg;base64,${JPEG}`, `<svg>${"A".repeat(400)}`, `${JPEG}!`, "/9j/", 4, `/9j/${"A".repeat(LIMITS.picture)}`]) expect(isPicture(bad)).toBe(false);
    expect(readAsk({ messages: [user("")], picture: JPEG })!.messages).toEqual([{ role: "user", content: "" }]);
    // Said nothing with this one, after a conversation: the last answer isn't the question.
    expect(readAsk({ messages: [user("hi"), { role: "assistant", content: "yes" }, user("")], picture: JPEG })!.messages.at(-1)).toEqual({ role: "user", content: "" });
    expect(readAsk({ messages: [user("")], picture: "nope" })).toBeNull();
  });
});

describe("the shop in its head", () => {
  const { text, byNumber, byKey } = theShop();
  it("has every record, tape and sample in it, and nothing twice under two numbers", () => {
    for (const r of CATALOG) expect(text).toContain(r.title.replace(/[\s|]+/g, " ").trim());
    for (const t of MIXTAPES) expect(text).toContain(`"${t.title}"`);
    expect(text.split("THE SAMPLE BOOK")[1].trim().split("\n").length - 1).toBe(SAMPLE_CATALOG.length);
    for (const [, n] of byKey) expect(byNumber.has(n)).toBe(true);
    // Every number written down leads to a record.
    for (const [, n] of text.matchAll(/^(\d+)\|/gm)) expect(byNumber.has(Number(n)), n).toBe(true);
    for (const [, n] of text.matchAll(/ (?:samples|replays) (\d+)\|/g)) expect(byNumber.has(Number(n)), n).toBe(true);
  });
  it("is the same text every time, so the host can keep it warm, and fits easily", () => {
    const ask = (q: string): DigAsk => ({ messages: [{ role: "user", content: q }] });
    const [a, b] = ["one", "two"].map((q) => messagesFor(ask(q), new Numbers())[0].content);
    expect(a).toBe(b);
    // About four letters a word-piece: well under a tenth of what it can read.
    expect(a.length / 4).toBeLessThan(80_000);
    expect(text).not.toMatch(/undefined|null|NaN|\[object/);
  });
  it("gives one record one number, whoever brought it", () => {
    const n = new Numbers();
    const r = CATALOG[3];
    expect(n.addTheirs({ id: "wall-9", artist: r.artist.toUpperCase(), title: r.title })).toBe(4);
    const theirs = n.addTheirs(rec(1));
    expect(theirs).toBeGreaterThan(7000);
    expect(n.addTheirs({ ...rec(1), id: "another" })).toBe(theirs);
    expect(n.record(theirs)).toEqual({ id: "x1" });
    expect(n.record(4)).toEqual({ release: r });
    expect(n.record(999_999)).toBeNull();
  });
});

describe("what it is told about them", () => {
  const told = (o: Partial<DigAsk>) => messagesFor({ messages: [{ role: "user", content: "hi" }], ...o }, new Numbers());
  it("says what is playing, asked about, kept and new, by number", () => {
    const [, who] = told({ playing: rec(1), about: { ...rec(2), facts: ["Cut in one night."] }, crates: [{ name: "Late", records: [rec(3)] }], loved: [rec(4)], fresh: [rec(5), { id: "a", artist: CATALOG[0].artist, title: CATALOG[0].title }], taste: { genres: { House: 0.6 } }, now: "Tuesday 9 pm" });
    for (const bit of ["Tuesday 9 pm", "PLAYING NOW\n7001|Artist 1", "Cut in one night.", 'THEIR CRATE "Late"', "THEIR FAVOURITES", "House 60"]) expect(who.content).toContain(bit);
    // The shelf is in its head already: only what isn't there is new.
    expect(who.content.split("NEW IN")[1].trim().split("\n")).toHaveLength(2);
  });
  it("puts the crate they have open right before the question, and all that is in it", () => {
    const late = { name: "Late", records: [rec(1), rec(2)] };
    const out = told({ crate: "Late", messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "the last one?" }], crates: [late, { name: "Big", records: [rec(3)], all: 90 }, { name: "One", records: [rec(4)] }] });
    expect(out.map((m) => m.role)).toEqual(["system", "system", "user", "assistant", "system", "user"]);
    expect(out[4].content).toMatch(/their own crate "Late" open.*In it: these 2 records in this order, and nothing else\.\n\d+\|Artist 1\|Title 1.*\n\d+\|Artist 2/);
    // Said once, not twice; and the others say how much of them this is.
    expect(out[1].content).not.toContain("Late");
    expect(out[1].content).toContain(`THEIR CRATE "Big": 90 records, and these are the first 1; you can't see the rest, and can't look it up: never offer to\n`);
    expect(out[1].content).toContain('THEIR CRATE "One": this one record, and nothing else\n');
  });
  it("says that an empty one is empty, and nothing when none is open", () => {
    const crates = [{ name: "Late", records: [rec(1)] }];
    expect(told({ crate: "Later", crates }).at(-2)!.content).toMatch(/crate "Later" open.*It is empty/);
    expect(told({ crates }).map((m) => m.role)).toEqual(["system", "system", "user"]);
  });
  it("takes all of the crate that is open, and some of the others", () => {
    const many = Array.from({ length: 400 }, (_, i) => rec(i));
    const read = readAsk({ messages: [{ role: "user", content: "x" }], crate: "Open", crates: [{ name: "Shut", records: many, all: 400 }, { name: "Open", records: many, all: 400 }] })!;
    expect(read.crates!.map((c) => [c.records.length, c.all])).toEqual([[40, 400], [300, 400]]);
  });
  it("takes a crate's size from the page only when it can be one", () => {
    const read = (all: unknown) => readAsk({ messages: [{ role: "user", content: "x" }], crates: [{ name: "A", records: [rec(1), rec(2)], all }] })!.crates![0];
    expect(read(90)).toMatchObject({ all: 90 });
    for (const no of [2, 1, -1, 2.5, "90", null, Infinity, 1e9, undefined]) expect(read(no)).not.toHaveProperty("all");
  });
  it("notes what was shown beside an answer, not in it", () => {
    const out = told({ messages: [{ role: "user", content: "a" }, { role: "assistant", content: "These.", records: [rec(1), rec(2)] }, { role: "user", content: "the second" }] });
    expect(out.map((m) => m.role)).toEqual(["system", "system", "user", "assistant", "system", "user"]);
    expect(out[3].content).toBe("These.");
    expect(out[4].content).toContain("7002|Artist 2|Title 2");
  });
  it("puts the picture with the question it came with", () => {
    const out = told({ picture: JPEG, messages: [{ role: "user", content: "" }] });
    expect(out.at(-1)).toEqual({ role: "user", content: "Here's a picture.", images: [JPEG] });
  });
});

describe("what it can do", () => {
  const setUp = () => {
    const told: DigEvent[] = [];
    const numbers = new Numbers();
    const tools = digTools(numbers, (e) => told.push(e));
    const use = async (name: string, args: unknown) => {
      const t = tools.find((x) => x.name === name)!;
      const p = t.parse(args);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return p.ok ? ((await t.run(p.value as never, { signal: new AbortController().signal })) as any) : p;
    };
    return { told, numbers, use };
  };

  it("shows records with their reasons, however the numbers were written", async () => {
    const { told, use } = setUp();
    await use("show_records", { title: "Late", records: [{ number: 1, why: "Brushed drums" }, { number: "2", why: "Rain" }, 3], next: ["Older", "", "a", "b", "c"] });
    expect(told[0]).toMatchObject({ t: "records", title: "Late", records: [{ release: CATALOG[0], why: "Brushed drums" }, { release: CATALOG[1], why: "Rain" }, { release: CATALOG[2] }], next: ["Older", "a", "b"] });
    await use("play_records", { records: "4, 5" });
    expect(told[1]).toEqual({ t: "do", act: { kind: "play", records: [{ release: CATALOG[3] }, { release: CATALOG[4] }] } });
  });
  it("can't show, play or keep a record that doesn't exist, and is told so", async () => {
    const { told, use } = setUp();
    expect(await use("show_records", { records: [{ number: 880_088, why: "Made up" }] })).toMatchObject({ count: 0, missing: [880_088] });
    expect(await use("make_crate", { name: "X", records: [880_088] })).toMatchObject({ count: 0 });
    expect(await use("play_records", { records: [] })).toMatchObject({ ok: false });
    expect(told).toEqual([]);
  });
  it("starts a station from one record, and only from one there is", async () => {
    const { told, use } = setUp();
    expect(await use("start_station", { record: 880_088 })).toMatchObject({ count: 0, missing: [880_088] });
    expect(await use("start_station", {})).toMatchObject({ ok: false });
    expect(told).toEqual([]);
    expect(await use("start_station", { record: 4 })).toMatchObject({ count: 1 });
    expect(told).toEqual([{ t: "do", act: { kind: "station", records: [{ release: CATALOG[3] }] } }]);
  });
  it("makes a crate in the order given, and goes only where there is somewhere to go", async () => {
    const { told, use } = setUp();
    await use("make_crate", { name: "  Last\nbus home ", records: [5, 1, 5, 3] });
    expect(told[0]).toMatchObject({ act: { kind: "crate", name: "Last bus home", records: [{ release: CATALOG[4] }, { release: CATALOG[0] }, { release: CATALOG[2] }] } });
    expect(await use("open_page", { place: "admin" })).toMatchObject({ ok: false });
    await use("open_page", { place: "Clips" });
    expect(told[1]).toEqual({ t: "do", act: { kind: "open", place: "clips" } });
  });
  it("looks a whole shelf up at once, and says which it couldn't find", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const q = decodeURIComponent(String(url));
      if (!q.includes("deezer")) return Response.json({ results: [] });
      return Response.json({ data: q.includes("Known") ? [{ id: 9, title: "Known Song", artist: { name: "Known Artist" }, album: { title: "LP", cover_xl: "https://e-cdns-images.dzcdn.net/x.jpg" } }] : [] });
    });
    const { numbers, use } = setUp();
    const out = await use("find_records", { names: [{ artist: CATALOG[7].artist, title: CATALOG[7].title }, { artist: "Known Artist", title: "Known Song" }, { artist: "No", title: "Body" }, { artist: "", title: "x" }] });
    expect(out.found).toBe(2);
    expect(out.records.some((r: string) => r.startsWith("8|"))).toBe(true);
    expect(out.not_found).toEqual(["Body by No"]);
    const n = Number(out.records.find((r: string) => r.includes("Known")).split("|")[0]);
    expect(numbers.record(n)?.release).toMatchObject({ artist: "Known Artist", title: "Known Song" });
  });
});

describe("reading up on a record", () => {
  it("has the article's words, and says when there is nothing to read", async () => {
    const text = "Bloom is the fourth studio album by American duo Beach House. " + "It was recorded in Texas. ".repeat(400);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => Response.json(String(url).includes("Bloom") || String(url).includes("pageids=7") ? { query: { pages: [{ pageid: 7, title: "Bloom (Beach House album)", extract: text }] } } : {}));
    const read = digTools(new Numbers(), () => {}).find((t) => t.name === "read_about")!;
    const use = async (args: unknown) => {
      const p = read.parse(args);
      return p.ok ? read.run(p.value as never, { signal: new AbortController().signal }) : p;
    };
    const got = (await use({ artist: "Beach House", title: "Bloom" })) as { found: number; article: string };
    expect(got.found).toBe(1);
    expect(got.article.length).toBeLessThanOrEqual(7_000);
    expect(await use({ artist: "Nobody", title: "Nothing" })).toMatchObject({ found: 0 });
    expect(await use({ title: "Bloom" })).toMatchObject({ ok: false });
  });
});

describe("an answer that names records and forgets to show them", () => {
  it("shows the ones it named, in that order", () => {
    const [a, b] = [CATALOG.find((r) => r.title === "Kind of Blue") ?? CATALOG[0], CATALOG[1]];
    const got = namedIn(`Start with ${b.title} by ${b.artist}, then ${a.title} by ${a.artist}.`).map((r) => r.release!.id);
    expect(got.indexOf(b.id)).toBeGreaterThanOrEqual(0);
    expect(got.indexOf(a.id)).toBeGreaterThan(got.indexOf(b.id));
  });
  it("doesn't take a common word for a title", () => {
    expect(namedIn("Something slow and blue, for the way home.")).toEqual([]);
  });
});
