import { describe, expect, it } from "vitest";
import { forTheWall } from "@/lib/wall";
import type { Release } from "@/lib/types";

const some = (n: number, kind: string, more: (i: number) => Partial<Release> = () => ({})) => Array.from({ length: n }, (_, i) => ({ id: `${kind}-${i}`, artist: kind, title: `${i}`, ...more(i) }) as Release);
const ours = (r: Release) => r.id.startsWith("shop");
const count = (list: Release[], kind: string) => list.filter((r) => r.id.startsWith(kind)).length;

describe("the home page's wall", () => {
  it("keeps the shop up however much comes in, then the most played, then the newest", () => {
    const all = [...some(300, "new"), ...some(200, "hit", (i) => ({ popularity: 200 - i })), ...some(600, "more"), ...some(410, "shop")];
    const wall = forTheWall(all, ours, 700);
    expect(wall).toHaveLength(700);
    expect(count(wall, "shop")).toBe(410);
    expect(count(wall, "hit")).toBe(150);
    expect(wall.filter((r) => r.id.startsWith("hit")).at(-1)!.popularity).toBe(51);
    expect(count(wall, "new")).toBe(140);
    // In the order they came.
    expect(wall.map((r) => all.indexOf(r))).toEqual(wall.map((r) => all.indexOf(r)).sort((a, b) => a - b));
  });

  it("leaves a wall with room on it alone", () => {
    const all = [...some(20, "new"), ...some(410, "shop")];
    expect(forTheWall(all, ours, 700)).toBe(all);
  });

  it("gives an empty shop's room to the rest", () => {
    expect(count(forTheWall(some(900, "new"), ours, 700), "new")).toBe(700);
  });
});
