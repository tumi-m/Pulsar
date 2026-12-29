import { describe, expect, it } from "vitest";
import { driftingBy, mostPlayed, todaysRecord } from "@/lib/todaysRecord";
import type { Release } from "@/lib/types";

const rec = (n: number, more: Partial<Release> = {}) => ({ id: `r${n}`, artist: `Artist ${n}`, title: `Title ${n}`, curator_note: null, popularity: null, ...more }) as Release;
const pile = Array.from({ length: 120 }, (_, i) => rec(i));
const days = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 11, 1 + i, 12)));

describe("today's record", () => {
  it("is the same all day, another the next, and never the one that leads the wall", () => {
    const got = days.map((d) => todaysRecord(pile, d)!.id);
    expect(todaysRecord(pile, new Date(Date.UTC(2026, 11, 1, 0, 1)))!.id).toBe(got[0]);
    expect(new Set(got).size).toBe(30);
    expect(got).not.toContain("r0");
  });

  it("is one people are playing, wherever it stands in the pile, and one with a note before that", () => {
    const played = pile.map((r, i) => (i % 12 === 5 ? { ...r, popularity: 200 - i } : r));
    for (const d of days) expect(todaysRecord(played, d)!.popularity).toBeGreaterThan(0);
    const noted = pile.map((r, i) => (i % 5 === 2 ? { ...r, popularity: 9, curator_note: i % 10 === 2 ? "Why" : null } : r));
    for (const d of days) expect(todaysRecord(noted, d)).toMatchObject({ popularity: 9, curator_note: "Why" });
  });

  it("falls back to a note, and then to anything new, when the charts say little", () => {
    const few = pile.map((r, i) => (i < 6 ? { ...r, popularity: 9 } : i > 60 ? { ...r, curator_note: "Why" } : r));
    for (const d of days) expect(todaysRecord(few, d)!.curator_note).toBe("Why");
    expect(todaysRecord([rec(1)])!.id).toBe("r1");
    expect(todaysRecord([])).toBeNull();
  });
});

describe("what most people are playing", () => {
  it("goes by the chart, with one record to each of them", () => {
    const got = mostPlayed([rec(1), rec(2, { popularity: 190 }), rec(3, { popularity: 200 }), rec(4, { artist: "ARTIST 3", popularity: 199 }), rec(5, { popularity: 0 })]);
    expect(got.map((r) => r.id)).toEqual(["r3", "r2"]);
    expect(mostPlayed(pile.map((r) => ({ ...r, popularity: 5 })), 14)).toHaveLength(14);
  });
});

it("nobody drifts past twice", () => {
  const got = driftingBy([...pile, ...pile], pile[3], 10, days[0]);
  expect(new Set(got.map((r) => r.artist)).size).toBe(10);
  expect(got).not.toContain(pile[3]);
});
