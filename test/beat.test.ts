import { describe, expect, it } from "vitest";
import { analyse, RATE } from "@/lib/beat/analyse";

/** A drum machine: kick on every beat, snare on two and four, hats between, chords over it. */
function song(bpm: number, seconds: number, o: { start?: number; chords?: number; noise?: number; swing?: number; kick?: (beat: number) => boolean } = {}) {
  const pcm = new Float32Array(Math.round(seconds * RATE));
  const beat = 60 / bpm;
  const start = o.start ?? 0.13;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const add = (t: number, len: number, f: (s: number) => number) => {
    const from = Math.round(t * RATE);
    for (let i = 0; i < len * RATE && from + i < pcm.length; i++) if (from + i >= 0) pcm[from + i] += f(i / RATE);
  };
  const beats: number[] = [];
  const kicks: number[] = [];
  for (let k = 0; start + k * beat < seconds - 0.05; k++) {
    const t = start + k * beat;
    beats.push(t);
    if (o.kick ? o.kick(k) : true) {
      kicks.push(t);
      add(t, 0.22, (s) => 0.8 * Math.exp(-s * 22) * Math.sin(2 * Math.PI * (48 * s + (70 / 30) * (1 - Math.exp(-s * 30)))));
    }
    if (k % 2) add(t, 0.14, (s) => 0.35 * Math.exp(-s * 30) * rnd());
    add(t + beat * (0.5 + (o.swing ?? 0)), 0.04, (s) => 0.16 * Math.exp(-s * 90) * rnd());
  }
  const c = o.chords ?? 0.12;
  if (c) for (let i = 0; i < pcm.length; i++) {
    const t = i / RATE;
    const root = [110, 130.8, 98, 146.8][Math.floor(t / (beat * 4)) % 4];
    pcm[i] += c * (Math.sin(2 * Math.PI * root * 2 * t) + 0.6 * Math.sin(2 * Math.PI * root * 3 * t) + 0.4 * Math.sin(2 * Math.PI * root * 5.04 * t));
  }
  if (o.noise) for (let i = 0; i < pcm.length; i++) pcm[i] += o.noise * rnd();
  return { pcm, beats, kicks };
}
/** How far each of `want` is from the nearest of `got`, middle of the pack. */
const miss = (want: number[], got: number[]) => {
  const d = want.map((w) => Math.min(...got.map((g) => Math.abs(g - w)))).sort((a, b) => a - b);
  return { median: d[d.length >> 1], most: d[Math.floor(d.length * 0.9)] };
};

describe("finding the beat", () => {
  for (const [bpm, start] of [[84, 0.31], [96, 0.02], [120, 0.13], [128, 0.4], [140, 0.21]] as const)
    it(`lands on a ${bpm} beat to within a frame of film`, async () => {
      const { pcm, beats } = song(bpm, 30, { start });
      const s = await analyse(pcm);
      expect(Math.abs(s.bpm - bpm) / bpm).toBeLessThan(0.01);
      expect(s.sure).toBeGreaterThan(0.5);
      const off = miss(beats.slice(2, -2), s.beats);
      expect(off.median).toBeLessThan(0.018);
      expect(off.most).toBeLessThan(0.035);
    });

  it("follows drum and bass at its own tempo or exactly half of it", async () => {
    const { pcm } = song(174, 30, { kick: (k) => k % 4 === 0 || k % 8 === 5 });
    const { bpm } = await analyse(pcm);
    expect(Math.min(Math.abs(bpm - 174) / 174, Math.abs(bpm - 87) / 87)).toBeLessThan(0.01);
  });

  it("holds on through hiss and swing", async () => {
    const { pcm, beats } = song(92, 30, { noise: 0.05, swing: 0.12 });
    const s = await analyse(pcm);
    expect(Math.abs(s.bpm - 92) / 92).toBeLessThan(0.015);
    expect(miss(beats.slice(2, -2), s.beats).median).toBeLessThan(0.02);
  });

  it("hears each kick when it is struck, and little else as one", async () => {
    const { pcm, kicks } = song(110, 30, { kick: (k) => k % 4 !== 3 });
    const s = await analyse(pcm);
    const at = s.kicks.map((k) => k.t);
    expect(miss(kicks.slice(1, -1), at).most).toBeLessThan(0.022);
    expect(at.length).toBeLessThan(kicks.length * 1.5);
  });

  it("claims no beat in a held chord, noise or silence", async () => {
    const chord = song(120, 20, { kick: () => false }).pcm.fill(0).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE));
    expect((await analyse(chord)).sure).toBeLessThan(0.3);
    let seed = 3;
    const hiss = Float32Array.from({ length: RATE * 20 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 0.4 - 0.2);
    expect((await analyse(hiss)).sure).toBeLessThan(0.3);
    const quiet = await analyse(new Float32Array(RATE * 10));
    expect(quiet.beats).toEqual([]);
    expect(quiet.level.every((v) => v === 0)).toBe(true);
  });

  it("copes with next to nothing", async () => {
    expect((await analyse(new Float32Array(300))).beats).toEqual([]);
  });
});
