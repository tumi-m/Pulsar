import { describe, expect, it } from "vitest";
import { ACTS, isAct } from "@/lib/room/words";
import { ROUND } from "@/lib/room/kit";
import { breath, heartbeat } from "@/lib/room/quiet";
import fs from "node:fs";

describe("the listening room", () => {
  it("has a photograph of every scene, wide and tall, for machines that can't draw it", () => {
    for (const a of ACTS) for (const shape of ["wide", "tall"]) expect(fs.existsSync(`public/room/${a.id}-${shape}.webp`)).toBe(true);
  });
  it("only takes a scene it has from the address bar", () => {
    expect(isAct("groove")).toBe(true);
    expect(isAct("constructor")).toBe(false);
    expect(isAct(null)).toBe(false);
  });
  it("plays a quiet score that comes round without a seam", () => {
    for (const s of [heartbeat(), breath()]) {
      expect(s.duration).toBeCloseTo(ROUND);
      // Coming round is no bigger a step than any other it takes.
      const step = (i: number) => Math.abs(s.level[(i + 1) % s.frames] - s.level[i]);
      const most = Math.max(...Array.from({ length: s.frames - 1 }, (_, i) => step(i)));
      expect(step(s.frames - 1)).toBeLessThanOrEqual(most * 1.05);
    }
  });
});
