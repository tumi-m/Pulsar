import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Crowded, Desk, Line, nowServing } from "@/lib/turns";

/**
 * Nobody takes everybody's turn. One visitor with twenty questions used to stand
 * twenty times in front of the next one.
 */

/** Something done for one visitor, as a request is: what it says of who is asking goes no further. */
const as = <T>(who: string, run: () => Promise<T>): Promise<T> => Promise.resolve().then(() => (nowServing(who), run()));
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("so many a second", () => {
  it("lets a burst go, then one at a time, and says at once when there is no turn in time", async () => {
    const line = new Line(3, 1000);
    const from = Date.now();
    const went: number[] = [];
    const ask = () => line.turn(from + 2_500).then(() => void went.push(Date.now() - from));
    const all = Promise.allSettled(Array.from({ length: 8 }, ask));
    await settle();
    expect(went).toEqual([0, 0, 0]);
    await expect(line.turn(from + 2_500)).rejects.toBeInstanceOf(Crowded);
    expect(Date.now()).toBe(from);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(went).toEqual([0, 0, 0, 1000, 2000]);
    expect((await all).filter((x) => x.status === "rejected")).toHaveLength(3);
  });

  it("puts one visitor's one question before another's twentieth", async () => {
    const line = new Line(1, 1000);
    const from = Date.now();
    const by = from + 60_000;
    const went: string[] = [];
    for (let i = 0; i < 20; i++) void as("busy", () => line.turn(by)).then(() => went.push("busy"));
    await settle();
    void as("one", () => line.turn(by)).then(() => went.push("one"));
    void as("two", () => line.turn(by)).then(() => went.push("two"));
    await vi.advanceTimersByTimeAsync(4_000);
    // One turn of theirs each, at the most, in front.
    expect(went.slice(0, 4).sort()).toEqual(["busy", "busy", "one", "two"]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(went.filter((x) => x === "busy")).toHaveLength(20);
  });

  // An album is three questions. When each went to the back of the line, on a busy day nobody ever got to the third.
  it("finishes the few questions of one thing before it begins the next, and not the many of a long one", async () => {
    const line = new Line(1, 100);
    const by = Date.now() + 60_000;
    const done: string[] = [];
    const thing = (who: string, questions: number) =>
      as(who, async () => {
        for (let i = 0; i < questions; i++) await line.turn(by);
        done.push(`${who} at ${Date.now() - from}`);
      });
    const from = Date.now();
    const all = [thing("tree", 40), ...Array.from({ length: 5 }, (_, i) => thing(`album ${i}`, 3))];
    await vi.advanceTimersByTimeAsync(2_000);
    // Three each, one after the other: eighteen turns for the five and the tree's first three.
    expect(done).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all(all);
    expect(done.at(-1)).toMatch(/^tree/);
  });

  it("lets nobody go by more than three times, for all they have begun", async () => {
    const line = new Line(1, 100);
    const by = Date.now() + 60_000;
    for (let i = 0; i < 30; i++)
      void as("busy", async () => {
        for (let k = 0; k < 3; k++) await line.turn(by);
      });
    // By now they have begun ten things or so, each with two turns to come.
    await vi.advanceTimersByTimeAsync(1_000);
    const from = Date.now();
    let waited = 0;
    void as("one", () => line.turn(by)).then(() => (waited = Date.now() - from));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(waited).toBeGreaterThan(0);
    expect(waited).toBeLessThanOrEqual(400);
  });

  it("nobody who comes later goes in front, however many of them come", async () => {
    const line = new Line(1, 1000);
    const from = Date.now();
    const by = from + 60_000;
    let first = 0;
    await as("first", () => line.turn(by));
    void as("first", () => line.turn(by)).then(() => (first = Date.now() - from));
    for (let i = 0; i < 30; i++) {
      await vi.advanceTimersByTimeAsync(100);
      void as(`later ${i}`, () => line.turn(by));
    }
    expect(first).toBe(1000);
  });

  it("doesn't stand still when the clock on the wall is put back", async () => {
    const line = new Line(1, 1000);
    await line.turn(Date.now() + 1);
    let went = false;
    void line.turn(Date.now() + 5_000).then(() => (went = true));
    vi.setSystemTime(Date.now() - 86_400_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(went).toBe(true);
    await expect(line.turn(Date.now() + 500)).rejects.toBeInstanceOf(Crowded);
    await vi.advanceTimersByTimeAsync(1_000);
    await line.turn(Date.now() + 500);
  });

  it("has nobody go while it is held, and lets those leave who can't wait", async () => {
    const line = new Line(2, 100);
    const from = Date.now();
    line.hold(5_000);
    await expect(line.turn(from + 3_000)).rejects.toBeInstanceOf(Crowded);
    const ctl = new AbortController();
    const gone = line.turn(from + 9_000, ctl.signal).catch((e: Error) => e.message);
    const stays = line.turn(from + 9_000).then(() => Date.now() - from);
    ctl.abort(new Error("closed the page"));
    expect(await gone).toBe("closed the page");
    await vi.advanceTimersByTimeAsync(9_000);
    expect(await stays).toBe(5_000);
  });
});

describe("so many at once", () => {
  const room = { atOnce: 3, each: 2, queue: 4, queueEach: 2, begin: 10_000, goOn: 20_000 };

  it("two of anybody's, three in all, and no more waiting than there is use in", async () => {
    const desk = new Desk(room);
    const going: string[] = [];
    const done: (() => void)[] = [];
    const ask = (who: string) =>
      as(who, () => desk.turn()).then(
        (over) => (going.push(who), done.push(over), "had"),
        (why: Error) => (why instanceof Crowded ? "crowded" : "?")
      );
    const theirs = Promise.all(Array.from({ length: 20 }, () => ask("busy")));
    await settle();
    expect(going).toEqual(["busy", "busy"]);
    // There is still a place for the next one, at once.
    expect(await ask("other")).toBe("had");
    void ask("third");
    await settle();
    expect(going).toEqual(["busy", "busy", "other"]);
    done[0]();
    done[0]();
    await settle();
    // One place came free, not two, and it went to whoever hadn't had one.
    expect(going).toEqual(["busy", "busy", "other", "third"]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await theirs).filter((x) => x === "crowded")).toHaveLength(18);
    done.forEach((over) => over());
  });

  it("finishes what has been begun before it begins something else", async () => {
    const desk = new Desk({ ...room, atOnce: 1 });
    const order: string[] = [];
    const work = (who: string, rounds: number) =>
      as(who, async () => {
        for (let i = 0; i < rounds; i++) {
          const over = await desk.turn();
          order.push(who);
          await new Promise((r) => setTimeout(r, 100));
          over();
        }
      });
    const all = [work("one", 3), work("two", 2)];
    await vi.advanceTimersByTimeAsync(150);
    // Both are under way, and whoever comes now waits until one of them is through.
    all.push(work("three", 1));
    await vi.advanceTimersByTimeAsync(2_000);
    await Promise.all(all);
    expect(order).toEqual(["one", "two", "one", "two", "one", "three"]);
  });

  it("gives the place back when whoever waited has gone", async () => {
    const desk = new Desk({ ...room, atOnce: 1 });
    const over = await as("a", () => desk.turn());
    const ctl = new AbortController();
    const gone = as("b", () => desk.turn(ctl.signal)).catch((e: Error) => e.message);
    const next = as("c", () => desk.turn());
    await settle();
    ctl.abort(new Error("left"));
    expect(await gone).toBe("left");
    over();
    (await next)();
    (await as("d", () => desk.turn()))();
  });
});
