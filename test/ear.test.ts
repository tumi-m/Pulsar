import { beforeEach, describe, expect, it, vi } from "vitest";
import { Spring } from "@/lib/beat/spring";
import { BANDS, STEP, type Score } from "@/lib/beat/analyse";

const N = 1000;
const flat = (v: number) => new Float32Array(N).fill(v);
/** Two beats a second, a kick on each, for eleven and a half seconds. */
const score: Score = {
  duration: N * STEP, frames: N, level: flat(0.5), bass: flat(0.4), mid: flat(0.3), high: flat(0.2),
  bands: new Uint8Array(N * BANDS).fill(100),
  kicks: Array.from({ length: 22 }, (_, i) => ({ t: 0.25 + i / 2, strength: 0.8 })),
  snaps: [], beats: Array.from({ length: 23 }, (_, i) => 0.25 + i / 2), one: 0, bpm: 120, sure: 1,
};
const scoreOf = vi.fn((url: string | null): Score | null => (url ? score : null));
vi.mock("@/lib/beat/score", () => ({ scoreOf: (url: string | null) => scoreOf(url) }));
const { Ear } = await import("@/lib/beat/ear");

const DT = 1 / 60;
/** Play from `from` for `secs`, noting when kicks and beats are called. */
function play(ear: InstanceType<typeof Ear>, from: number, secs: number, clock = (t: number) => t, more: object = {}) {
  const kicks: number[] = [];
  const beats: [number, number][] = [];
  for (let t = 0; t < secs; t += DT) {
    const m = ear.read({ url: "a.m4a", at: clock(from + t), running: true, lag: 0, ...more }, DT);
    if (m.kick) kicks.push(from + t);
    if (m.beat >= 0) beats.push([from + t, m.beat]);
  }
  return { kicks, beats };
}

describe("moving to the music", () => {
  beforeEach(() => scoreOf.mockClear());

  it("calls each kick once, as it lands", () => {
    const { kicks } = play(new Ear(0), 0, 5);
    expect(kicks).toHaveLength(10);
    kicks.forEach((t, i) => expect(Math.abs(t - (0.25 + i / 2))).toBeLessThan(0.02));
  });

  it("calls them early by its lead, and late by the speakers' lag", () => {
    const early = play(new Ear(0.06), 0, 3).kicks;
    expect(early[1]).toBeCloseTo(0.75 - 0.06, 1);
    const late = play(new Ear(0), 0, 3, (t) => t, { lag: 0.2 }).kicks;
    expect(Math.abs(late[1] - 0.95)).toBeLessThan(0.02);
  });

  it("counts the bar", () => {
    expect(play(new Ear(0), 0, 4.2).beats.map(([, b]) => b)).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);
  });

  it("keeps its own time under a clock that moves in quarter seconds", () => {
    // Every one is called, once, near when it falls.
    const { kicks } = play(new Ear(0), 0, 5, (t) => Math.floor(t * 12) / 12);
    expect(kicks).toHaveLength(10);
    kicks.forEach((t, i) => expect(Math.abs(t - (0.25 + i / 2))).toBeLessThan(0.09));
  });

  it("starts afresh when the needle is moved, without calling what was skipped", () => {
    const ear = new Ear(0);
    play(ear, 0, 1);
    const { kicks } = play(ear, 6, 1);
    expect(kicks).toHaveLength(2);
    // Round to the start again, as a preview does.
    expect(play(ear, 0, 1).kicks).toHaveLength(2);
  });

  it("dies away when it stops, and says it isn't running", () => {
    const ear = new Ear(0);
    play(ear, 0, 1);
    let m = ear.now;
    for (let i = 0; i < 60; i++) m = ear.read({ url: "a.m4a", at: 1, running: false, lag: 0 }, DT);
    expect(m.running).toBe(false);
    expect(m.level).toBeLessThan(0.01);
    expect(m.kick).toBe(0);
  });

  it("invents nothing for a service that won't say what it is playing", () => {
    const ear = new Ear(0);
    let hits = 0;
    for (let t = 0; t < 4; t += DT) {
      const m = ear.read({ url: null, at: t, running: true, lag: 0 }, DT);
      hits += m.kick + (m.beat >= 0 ? 1 : 0) + m.level;
    }
    expect(hits).toBe(0);
    expect(ear.now.known).toBe(false);
  });
});

describe("a weight on a spring", () => {
  it("does the same at any frame rate", () => {
    const at = (dt: number) => {
      const s = new Spring(2, 0.25);
      s.hit(1);
      for (let t = 0; t < 0.6 - 1e-9; t += dt) s.step(dt);
      return s.x;
    };
    expect(at(1 / 120)).toBeCloseTo(at(1 / 30), 6);
    expect(at(0.1)).toBeCloseTo(at(1 / 60), 6);
  });
  it("swings, comes back and stops", () => {
    const s = new Spring(2, 0.25);
    s.hit(1);
    let top = 0;
    let low = 0;
    for (let i = 0; i < 600; i++) {
      s.step(DT);
      top = Math.max(top, s.x);
      low = Math.min(low, s.x);
    }
    expect(top).toBeGreaterThan(0.5);
    expect(top).toBeLessThan(1);
    expect(low).toBeLessThan(0);
    expect(Math.abs(s.x)).toBeLessThan(0.001);
  });
  it("settles where it is pulled", () => {
    const s = new Spring(3, 0.8);
    for (let i = 0; i < 300; i++) s.step(DT, 2);
    expect(s.x).toBeCloseTo(2, 3);
  });
});
