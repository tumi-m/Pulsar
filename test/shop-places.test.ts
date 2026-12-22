import { describe, expect, it } from "vitest";
import { adrift, CARD, CRATE, flight, lean, pileOf, slot, standing, thrown, type V3 } from "@/lib/shop/places";
import type { Release } from "@/lib/types";

const rec = (id: string) => ({ id, title: id, artist: "a" }) as Release;

describe("in the crate", () => {
  it("stands every sleeve inside it, front to back, however many there are", () => {
    for (const n of [1, 2, 12, 24]) {
      for (let i = 0; i < n; i++) {
        expect(Math.abs(slot(i, n))).toBeLessThan(CRATE.d / 2 - 0.05);
        if (i) expect(slot(i, n)).toBeLessThan(slot(i - 1, n) - CARD);
      }
    }
  });

  it("leaves room between them however they lean, and never puts one through the front", () => {
    const n = 24;
    for (const at of [null, 0, 1, 5.5, 12, 23]) {
      for (const open of [0, 0.4, 1]) {
        for (let i = 0; i < n; i++) {
          const a = lean(i, n, at, open);
          // Where it is at the height of the rim.
          expect(slot(i, n) + Math.tan(a) * CRATE.h).toBeLessThan(CRATE.d / 2);
          if (!i) continue;
          const b = lean(i - 1, n, at, open);
          for (const y of [0, 0.3, 0.66, 0.95]) expect(slot(i - 1, n) + Math.tan(b) * y - slot(i, n) - Math.tan(a) * y, `${at} ${open} ${i} ${y}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it("opens in front of the finger: those before it lean over, it and the rest stay back", () => {
    expect(lean(3, 24, 8, 1)).toBeGreaterThan(0);
    expect(lean(8, 24, 8, 1)).toBeLessThan(0);
    expect(lean(12, 24, 8, 1)).toBeLessThan(0);
  });
});

describe("thrown back in", () => {
  const to = standing(slot(4, 20), -0.13);
  const from: V3[] = [[3, 2.4, -1], [-2.5, 0.2, 3], [0.3, 1.4, 0.2], [0, 5, 6]];

  it("starts where it was and lands where it lives", () => {
    for (const f of from) {
      const t = flight(f, to);
      expect(t).toBeGreaterThan(0.3);
      expect(t).toBeLessThan(2.4);
      thrown(f, to, t, 0).forEach((v, i) => expect(v).toBeCloseTo(f[i], 5));
      thrown(f, to, t, t).forEach((v, i) => expect(v).toBeCloseTo(to[i], 5));
    }
  });

  it("goes over the rim, not through the side", () => {
    for (const f of from) {
      const t = flight(f, to);
      for (let s = 0; s <= t; s += t / 60) {
        const [x, y, z] = thrown(f, to, t, s);
        const low = y - 0.5;
        if (low > CRATE.h || s < t * 0.3) continue;
        // By the time its lower edge is under the rim it is between the walls.
        expect(Math.abs(x), `${f} at ${s.toFixed(2)}`).toBeLessThan(0.07);
        expect(Math.abs(z - to[2])).toBeLessThan(0.1);
      }
    }
  });
});

describe("adrift", () => {
  const views = [
    { aspect: 1.6, half: 0.268, near: 6.8, far: 14, keep: [{ x: 0, y: -0.1, w: 0.12, h: 0.3 }, { x: -0.7, y: -0.8, w: 0.27, h: 0.2 }] },
    { aspect: 0.51, half: 0.325, near: 6.4, far: 12, keep: [{ x: 0, y: -0.7, w: 1, h: 0.3 }] },
  ];
  it("keeps them on the window and off the words", () => {
    views.forEach((v, k) => {
      const n = k ? 7 : 14;
      const out = adrift(n, v);
      expect(out).toHaveLength(n);
      for (const p of out) {
        expect(Math.abs(p.x)).toBeLessThan(1);
        expect(Math.abs(p.y)).toBeLessThan(1);
        for (const c of v.keep) expect(Math.abs(p.x - c.x) < c.w && Math.abs(p.y - c.y) < c.h).toBe(false);
      }
    });
  });
  it("hangs none of them through another", () => {
    views.forEach((v, k) => {
      const out = adrift(k ? 7 : 17, v);
      const at = out.map((p) => [p.x * p.far * v.half * v.aspect, p.y * p.far * v.half, p.far]);
      for (let i = 0; i < at.length; i++) for (let j = 0; j < i; j++) expect(Math.abs(at[i][2] - at[j][2]) >= 0.6 || Math.hypot(at[i][0] - at[j][0], at[i][1] - at[j][1]) >= 1.3, `${k}: ${j} and ${i}`).toBe(true);
    });
  });
  it("is the same twice: a window made a little wider and back again is the window it was", () => {
    expect(adrift(9, views[0])).toEqual(adrift(9, views[0]));
  });
});

describe("whose records", () => {
  const ours = [rec("o1"), rec("o2")];
  const crates = [
    { id: "a", name: "Late", releases: [rec("1"), rec("2")] },
    { id: "b", name: "Early", releases: [rec("2"), rec("3")] },
    { id: "c", name: "Bare", releases: [] },
  ];
  it("is the crate asked for", () => {
    expect(pileOf({ crates, favorites: [] }, "b", ours, 24)).toMatchObject({ name: "Early", own: true, items: [{ id: "2" }, { id: "3" }] });
    expect(pileOf({ crates, favorites: [rec("9")] }, "favorites", ours, 24)).toMatchObject({ name: "Your favorites", items: [{ id: "9" }] });
  });
  it("is everything kept, once each, when none was asked for or the one asked for is empty", () => {
    for (const asked of [null, "c", "gone"]) {
      const p = pileOf({ crates, favorites: [rec("3"), rec("9")] }, asked, ours, 24);
      expect(p.items.map((r) => r.id)).toEqual(["1", "2", "3", "9"]);
      expect(p.name).toBe("Your records");
    }
    expect(pileOf({ crates: [crates[0]], favorites: [] }, null, ours, 24).name).toBe("Late");
    expect(pileOf({ crates, favorites: [] }, null, ours, 2).items).toHaveLength(2);
  });
  it("is ours for somebody with nothing yet", () => {
    expect(pileOf({ crates: [crates[2]], favorites: [] }, null, ours, 24)).toMatchObject({ own: false, items: ours });
  });
});
