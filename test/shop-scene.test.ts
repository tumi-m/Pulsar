import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Moment } from "@/lib/beat/ear";
import type { Drifter } from "@/lib/orbit/things";
import { Shop, type Frame } from "@/lib/shop";
import { CRATE, FLOOR, HOVER, slot } from "@/lib/shop/places";

/**
 * The crate in 3D, worked by hand and by clock with nothing drawing it: where
 * everything is, not what it looks like. (What it looks like is looked at.)
 */

/** Enough of a 2D context to print a sleeve on. */
const paper = () =>
  new Proxy({} as Record<string, unknown>, {
    get: (t, k: string) => {
      if (k in t) return t[k];
      if (k === "measureText") return (s: string) => ({ width: s.length * 9, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
      if (/ImageData$/.test(k)) return (...a: number[]) => { const [w, h] = a.slice(-2); return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; };
      if (/^create/.test(k)) return () => ({ addColorStop: () => {} });
      return () => {};
    },
    set: (t, k: string, v) => ((t[k] = v), true),
  });

const sky = { top: "#151233", mid: "#4b2c72", low: "#ff8f9d", sun: "#ffc2a1", cool: "#5b6cff", cloud: "#8b5aa8" } as never;
const who = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, title: `Record ${i}`, artist: `Artist ${i}`, genre: "Soul" }) as unknown as Drifter);
const desk: Frame = { w: 1280, h: 760, foot: 90, head: 57, keep: [{ x: 0, y: 0, w: 1280, h: 64 }, { x: 44, y: 640, w: 400, h: 120 }] };
const phone: Frame = { w: 390, h: 760, foot: 260, head: 57, keep: [{ x: 0, y: 500, w: 390, h: 260 }] };
/** Its lowest slats keep the rest of it this far off the ground. */
const STANDS = 0.052;
const quiet = { level: 0, kick: 0, running: false } as unknown as Moment;

let made: Shop[] = [];
const open = (n: number, frame = desk, still = false) => {
  const shop = new Shop(who(n), "Sunday morning", sky, { light: frame === phone, still });
  const camera = new THREE.PerspectiveCamera();
  shop.fit(camera, frame);
  made.push(shop);
  /** Lets time go by, at a phone's worst. */
  const wait = (s: number, m: Moment = quiet, dt = 1 / 30) => {
    for (let t = 0; t < s; t += dt) shop.step(dt, m);
    // Whatever draws it does this before it does.
    shop.scene.updateMatrixWorld();
  };
  /** Where one is on the window, -1 to 1, from the middle of what is clear. */
  const seen = (p: THREE.Vector3) => p.clone().project(camera);
  return { shop, camera, wait, seen };
};
const modes = (s: Shop) => s.loose.reduce<Record<string, number>>((o, x) => ((o[x.mode] = (o[x.mode] ?? 0) + 1), o), {});
/** How far one is from where it stands in the crate. */
const astray = (s: Shop, i: number) => {
  const p = s.crate.worldToLocal(s.loose[i].p.clone());
  return Math.max(Math.abs(p.x), Math.abs(p.z - slot(i, s.loose.length)) - 0.2, Math.abs(p.y - 0.5) - 0.1);
};

beforeEach(() => {
  vi.stubGlobal("Path2D", class { moveTo() {} lineTo() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => paper()) as never);
});
afterEach(() => {
  made.forEach((s) => s.dispose());
  made = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the crate, with its gravity on and off", () => {
  it("lets go of as many as there is sky for, comes up off the ground, and keeps the rest", () => {
    const { shop, wait } = open(24);
    wait(1);
    expect(modes(shop)).toEqual({ crate: 24 });
    expect(shop.crate.position.y).toBeCloseTo(STANDS, 2);
    shop.setGravity(false);
    wait(14);
    const { crate, adrift } = modes(shop);
    expect(adrift).toBeGreaterThanOrEqual(8);
    expect(crate! + adrift!).toBe(24);
    expect(Math.abs(shop.crate.position.y - HOVER)).toBeLessThan(0.15);
    // Nobody through the record (past its edge there is only cloud), or gone over the horizon.
    for (const s of shop.loose) {
      if (Math.hypot(s.p.x, s.p.z) < FLOOR.r) expect(s.p.y).toBeGreaterThan(0);
      expect(s.p.length()).toBeLessThan(14);
    }
  });

  it("has every one of them back where it stood when it comes on again, and says it landed", () => {
    const { shop, wait } = open(24);
    shop.setGravity(false);
    wait(14);
    shop.thud = 0;
    shop.setGravity(true);
    let loudest = 0;
    for (let i = 0; i < 9 * 30; i++) {
      shop.step(1 / 30, quiet);
      loudest = Math.max(loudest, shop.thud);
    }
    expect(modes(shop)).toEqual({ crate: 24 });
    expect(loudest).toBeGreaterThan(0.3);
    expect(shop.crate.position.y).toBeCloseTo(STANDS, 2);
    shop.loose.forEach((_, i) => expect(astray(shop, i), `${i}`).toBeLessThan(0.05));
  });

  it("can change its mind half way, as often as it likes", () => {
    const { shop, wait } = open(16);
    for (const s of [0.4, 1.1, 0.2, 2.3, 0.7]) {
      shop.setGravity(!shop.gravity);
      wait(s);
    }
    shop.setGravity(true);
    wait(9);
    expect(modes(shop)).toEqual({ crate: 16 });
  });

  it("isn't thrown by loud music, late frames, or both", () => {
    const { shop, wait } = open(16);
    shop.setGravity(false);
    wait(20, { level: 1, kick: 1, running: true } as unknown as Moment, 0.05);
    for (const s of shop.loose) {
      for (const v of [...s.p.toArray(), ...s.q.toArray()]) expect(Number.isFinite(v)).toBe(true);
      expect(s.p.length()).toBeLessThan(16);
    }
  });
});

describe("one held up", () => {
  for (const [name, frame] of [["desktop", desk], ["phone", phone]] as const) {
    it(`faces you, whole, clear of the words (${name})`, () => {
      const { shop, wait, seen, camera } = open(12, frame);
      wait(1);
      shop.pick(5);
      wait(5);
      const s = shop.loose[5];
      expect(s.mode).toBe("held");
      expect(s.q.angleTo(camera.quaternion)).toBeLessThan(0.1);
      const floor = 1 - ((frame.h - frame.foot) / frame.h) * 2;
      for (const [x, y] of [[-0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [0.5, -0.5]]) {
        const at = seen(new THREE.Vector3(x, y, 0).applyQuaternion(s.q).add(s.p));
        expect(Math.abs(at.x)).toBeLessThan(1);
        expect(at.y).toBeLessThan(1);
        expect(at.y).toBeGreaterThan(floor);
      }
      // The next one up sends it home.
      shop.pick(6);
      wait(5);
      expect([shop.loose[5].mode, shop.loose[6].mode]).toEqual(["crate", "held"]);
      shop.pick(null);
      wait(5);
      expect(modes(shop)).toEqual({ crate: 12 });
      expect(astray(shop, 6)).toBeLessThan(0.05);
    });
  }

  it("is nobody, for a number that isn't in it", () => {
    const { shop } = open(4);
    shop.pick(9);
    expect(shop.held).toBeNull();
  });
});

describe("a hand on it", () => {
  it("finds the tops of them in order, front to back, and opens a gap at the one it is on", () => {
    const { shop, wait, seen } = open(20);
    wait(1);
    const on = [1, 8, 15].map((i) => {
      const top = seen(new THREE.Vector3(0, STANDS + 0.99, slot(i, 20) - 0.13));
      const hit = shop.under(top.x, top.y);
      expect(hit?.crated).toBe(true);
      expect(Math.abs(hit!.i - i)).toBeLessThanOrEqual(1);
      return hit!.i;
    });
    expect(on[0]).toBeLessThan(on[1]);
    expect(on[1]).toBeLessThan(on[2]);
    const lean = (i: number) => new THREE.Vector3(0, 1, 0).applyQuaternion(shop.loose[i].q).z;
    const before = lean(4);
    shop.touch(9);
    wait(1);
    expect(shop.touched).toBe(9);
    expect(lean(4)).toBeGreaterThan(before + 0.1);
    shop.touch(null);
    wait(2);
    expect(lean(4)).toBeCloseTo(before, 1);
    expect(shop.under(0.98, 0.9)).toBeNull();
  });

  it("can take hold of one that floats, throw it, and it comes back", () => {
    const { shop, wait, seen } = open(12);
    shop.setGravity(false);
    wait(14);
    // The nearest, so nothing is in the way of it.
    const i = shop.loose.map((s, k) => ({ k, z: seen(s.p).z, m: s.mode })).filter((x) => x.m === "adrift").sort((a, b) => a.z - b.z)[0].k;
    const s = shop.loose[i];
    const at = seen(s.p);
    expect(shop.under(at.x, at.y)).toEqual({ i, crated: false });
    const from = s.p.clone();
    shop.grab(i, at.x, at.y);
    expect(shop.grabbed).toBe(true);
    shop.drag(at.x * 0.2, at.y);
    wait(1);
    expect(s.p.distanceTo(from)).toBeGreaterThan(0.4);
    shop.letGo();
    wait(12);
    expect(s.p.distanceTo(from)).toBeLessThan(0.8);
  });

  it("can get at the ones still in the crate while it hovers", () => {
    const { shop, wait, seen } = open(24);
    shop.setGravity(false);
    wait(14);
    const found = new Set<number>();
    const mid = seen(shop.crate.position.clone().setY(shop.crate.position.y + 0.8));
    for (let y = -0.25; y < 0.35; y += 0.02) {
      const hit = shop.under(mid.x, mid.y + y);
      if (hit?.crated) found.add(hit.i);
    }
    expect(found.size).toBeGreaterThan(0);
    for (const i of found) expect(shop.loose[i].mode).toBe("crate");
  });
});

describe("for somebody who asked for no motion", () => {
  it("opens let go, with the camera where it should be, and nothing moves by itself", () => {
    const { shop, camera, wait, seen } = open(24, desk, true);
    expect(shop.gravity).toBe(false);
    expect(modes(shop).adrift).toBeGreaterThanOrEqual(8);
    // It opened once looking at the bottom of the crate from the middle of it.
    expect(camera.position.length()).toBeGreaterThan(4);
    const label = seen(new THREE.Vector3(0, 0, 0));
    expect(Math.abs(label.x)).toBeLessThan(0.6);
    expect(Math.abs(label.y)).toBeLessThan(1);
    const was = shop.loose.map((s) => s.p.toArray());
    wait(3, { level: 1, kick: 1, running: true } as unknown as Moment);
    expect(shop.loose.map((s) => s.p.toArray())).toEqual(was);
  });

  it("does what it is told at once, and says there is something to draw", () => {
    const { shop } = open(12, phone, true);
    const drawn = vi.fn();
    shop.onChange(drawn);
    shop.setGravity(true);
    expect(modes(shop)).toEqual({ crate: 12 });
    expect(shop.crate.position.y).toBe(STANDS);
    expect(drawn).toHaveBeenCalled();
    shop.pick(3);
    expect(shop.loose[3].mode).toBe("held");
    shop.pick(null);
    expect(shop.loose[3].mode).toBe("crate");
  });
});

it("is a crate that fits on the label it stands on, with its name on the front", () => {
  const { shop } = open(3);
  const box = new THREE.Box3().setFromObject(shop.crate).getSize(new THREE.Vector3());
  expect(box.x).toBeGreaterThan(CRATE.w - 0.01);
  expect(Math.hypot(CRATE.w, CRATE.d) / 2).toBeLessThan(FLOOR.r * FLOOR.label + 0.1);
});
