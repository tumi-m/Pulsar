import { beforeEach, describe, expect, it } from "vitest";
import { mono, RATE } from "@/lib/beat/analyse";
import { EVERY, Pace, steps, THIRTY } from "@/lib/orbit/pace";
import { sayBarHeight } from "@/lib/barHeight";

/** `n` chances to draw, `every` ms apart. What came of them. */
function run(pace: Pace, n: number, every: number, gap: number, from = 1000) {
  let drawn = 0;
  const said: string[] = [];
  for (let i = 0; i < n; i++) {
    if (!pace.due(from + i * every, gap)) continue;
    drawn++;
    const v = pace.verdict();
    if (v !== "fine") said.push(v);
  }
  return { drawn, said };
}

describe("how often a live scene is drawn", () => {
  it("starts as fine as it may and steps down through what is left", () => {
    expect(steps(2, 0.75)).toEqual([2, 1.5, 1.25, 1, 0.75]);
    expect(steps(1.75, 1)).toEqual([1.75, 1.5, 1.25, 1]);
    expect(steps(1, 1)).toEqual([1]);
  });

  it("thirty a second on any screen", () => {
    expect(run(new Pace([1]), 120, 1000 / 60, THIRTY).drawn).toBe(60);
    expect(run(new Pace([1]), 240, 1000 / 120, THIRTY).drawn).toBe(60);
    expect(run(new Pace([1]), 120, 1000 / 60, EVERY).drawn).toBe(120);
  });

  it("leaves a phone that keeps up alone", () => {
    const pace = new Pace(steps(1.5, 1));
    expect(run(pace, 600, 1000 / 60, THIRTY).said).toEqual([]);
    expect(run(pace, 600, 1000 / 60, EVERY, 60_000).said.length).toBeLessThanOrEqual(0);
    expect(pace.dpr).toBe(1.5);
  });

  it("one that can't gets fewer pixels, a step at a time, and only then gives up", () => {
    const pace = new Pace(steps(1.5, 1));
    const { said } = run(pace, 200, 90, THIRTY);
    expect(said.slice(0, 3)).toEqual(["fewer", "fewer", "beaten"]);
    expect(pace.dpr).toBe(1);
  });

  it("never goes back up: that is the stutter it is there to stop", () => {
    const pace = new Pace(steps(1.5, 1));
    run(pace, 31, 90, THIRTY);
    expect(pace.dpr).toBe(1.25);
    run(pace, 2000, 1000 / 60, THIRTY, 100_000);
    expect(pace.dpr).toBe(1.25);
  });

  it("doesn't take a rest for slowness", () => {
    const pace = new Pace(steps(1.5, 1));
    let at = 0;
    for (let round = 0; round < 40; round++) {
      pace.rest();
      for (let i = 0; i < 4; i++) pace.due((at += 1000 / 60), EVERY);
      at += 5000;
    }
    expect(pace.verdict()).toBe("fine");
    expect(pace.dpr).toBe(1.5);
  });
});

describe("the height of the player", () => {
  beforeEach(() => sayBarHeight(0));
  const sheet = () => document.getElementById("bar-height");

  it("is told to what stands on it and never handed down from <html>", () => {
    sayBarHeight(76);
    expect(sheet()!.textContent).toContain(".on-bar,.page-foot{--bar-h:76px}");
    expect(sheet()!.textContent).toContain("+ 90px");
    expect(document.documentElement.getAttribute("style") ?? "").not.toContain("--bar-h");
    sayBarHeight(0);
    expect(sheet()!.textContent).toBe("");
  });

  it("says it once, and again if somebody has cleared the head", () => {
    sayBarHeight(76);
    sayBarHeight(80);
    expect(document.querySelectorAll("#bar-height")).toHaveLength(1);
    sheet()!.remove();
    sayBarHeight(76);
    expect(sheet()!.textContent).toContain("76px");
  });
});

describe("one channel for the beat to be found in", () => {
  it("is the middle of them all", () => {
    expect([...mono([Float32Array.of(1, 0, 0.5), Float32Array.of(0, 1, 0.5)], RATE)]).toEqual([0.5, 0.5, 0.5]);
  });
  it("comes down to the rate the finder listens at", () => {
    const two = Float32Array.from({ length: 2000 }, (_, i) => i);
    const out = mono([two], RATE * 2);
    expect(out).toHaveLength(1000);
    expect(out[10]).toBe(20);
  });
  it("is silence for a file with nothing in it", () => {
    expect(mono([], RATE)).toHaveLength(0);
  });
});
