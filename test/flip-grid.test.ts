import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createVisibleTracker, invert, invertTransform, measure, play, springTiming } from "@/lib/flipGrid";
import { SPRING_CSS } from "@/lib/motion";

/** The spring tokens exactly as app/globals.css declares them on :root. */
const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
const token = (name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(css)![1].trim();
const SPRING_TOKENS = { "--spring": token("--spring"), "--spring-ms": token("--spring-ms") };

/**
 * lib/flipGrid in jsdom, which has no layout: each tile's rect comes from a
 * table the test edits between "first" and "last", and window.scrollBy moves
 * every rect the way a real scroll would.
 */

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  ({ left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON() {} }) as DOMRect;

/** id → the tile's current box in viewport coordinates. */
let boxes: Map<string, { left: number; top: number; width: number; height: number }>;
let grid: HTMLDivElement;
let animate: ReturnType<typeof vi.fn>;
let scrollBy: ReturnType<typeof vi.fn>;

interface FakeAnimation {
  cancel: ReturnType<typeof vi.fn>;
  addEventListener: (type: string, fn: () => void) => void;
  fire: (type: string) => void;
}

function fakeAnimation(): FakeAnimation {
  const listeners = new Map<string, (() => void)[]>();
  return {
    cancel: vi.fn(),
    addEventListener: (type, fn) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    fire: (type) => listeners.get(type)?.forEach((fn) => fn()),
  };
}

function tile(id: string, box: { left: number; top: number; width: number; height: number }) {
  const el = document.createElement("div");
  el.setAttribute("data-release-id", id);
  boxes.set(id, box);
  el.getBoundingClientRect = () => {
    const b = boxes.get(id)!;
    return rect(b.left, b.top, b.width, b.height);
  };
  grid.appendChild(el);
  return el;
}

const el = (id: string) => grid.querySelector<HTMLElement>(`[data-release-id="${id}"]`)!;

beforeEach(() => {
  // jsdom doesn't load globals.css: put its spring tokens on :root.
  for (const [k, v] of Object.entries(SPRING_TOKENS)) document.documentElement.style.setProperty(k, v);
  boxes = new Map();
  grid = document.createElement("div");
  document.body.appendChild(grid);
  Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 800 });
  animate = vi.fn(() => fakeAnimation());
  (Element.prototype as unknown as { animate: unknown }).animate = animate;
  scrollBy = vi.fn((o: ScrollToOptions) => {
    const dy = o.top ?? 0;
    for (const b of boxes.values()) b.top -= dy;
  });
  window.scrollBy = scrollBy as unknown as typeof window.scrollBy;
});

afterEach(() => {
  for (const k of Object.keys(SPRING_TOKENS)) document.documentElement.style.removeProperty(k);
  grid.remove();
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
});

describe("invert — the transform that puts the new box back on the old one", () => {
  it("translates by the top-left delta and scales by the size ratio (transform-origin 0 0)", () => {
    const first = rect(10, 20, 300, 300);
    const last = rect(110, 420, 150, 100);
    const inv = invert(first, last)!;
    expect(inv).toEqual({ dx: -100, dy: -400, sx: 2, sy: 3 });
    // With origin 0 0, the last box's corners map onto the first box's.
    const map = (x: number, y: number) => [last.left + inv.dx + (x - last.left) * inv.sx, last.top + inv.dy + (y - last.top) * inv.sy];
    expect(map(last.left, last.top)).toEqual([first.left, first.top]);
    expect(map(last.right, last.bottom)).toEqual([first.right, first.bottom]);
    expect(invertTransform(inv)).toBe("translate(-100px, -400px) scale(2, 3)");
  });

  it("is null when the box hasn't moved (under half a pixel, a thousandth of scale)", () => {
    expect(invert(rect(10, 10, 100, 100), rect(10.3, 9.8, 100, 100.05))).toBeNull();
    expect(invert(rect(10, 10, 100, 100), rect(10, 11, 100, 100))).not.toBeNull();
  });

  it("never divides by zero", () => {
    expect(invert(rect(0, 0, 100, 100), rect(5, 5, 0, 0))).toEqual({ dx: -5, dy: -5, sx: 1, sy: 1 });
  });
});

describe("measure — First", () => {
  it("returns the in-view items by id, in document order, at most `max`", () => {
    tile("above", { left: 0, top: -400, width: 100, height: 100 });
    for (let i = 0; i < 30; i++) tile(`t${i}`, { left: (i % 6) * 110, top: Math.floor(i / 6) * 110, width: 100, height: 100 });
    tile("below", { left: 0, top: 900, width: 100, height: 100 });
    const m = measure(grid);
    expect(m.size).toBe(24);
    expect([...m.keys()].slice(0, 3)).toEqual(["t0", "t1", "t2"]);
    expect(m.has("above")).toBe(false);
    expect(m.has("below")).toBe(false);
    expect(measure(grid, 5).size).toBe(5);
  });

  it("always includes the anchor, past the cap", () => {
    for (let i = 0; i < 30; i++) tile(`t${i}`, { left: 0, top: i * 20, width: 100, height: 100 });
    const m = measure(grid, 4, "t29");
    expect(m.size).toBe(5);
    expect(m.get("t29")?.top).toBe(580);
  });

  it("uses the container's IntersectionObserver set when it has one", () => {
    const observers: { cb: IntersectionObserverCallback; els: Element[] }[] = [];
    const RealIO = window.IntersectionObserver;
    window.IntersectionObserver = class {
      els: Element[] = [];
      constructor(cb: IntersectionObserverCallback) {
        observers.push({ cb, els: this.els });
      }
      observe(e: Element) {
        this.els.push(e);
      }
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    } as unknown as typeof IntersectionObserver;
    try {
      tile("a", { left: 0, top: 0, width: 100, height: 100 });
      tile("b", { left: 110, top: 0, width: 100, height: 100 });
      const tracker = createVisibleTracker(grid);
      expect(createVisibleTracker(grid)).toBe(tracker); // one per container
      expect(observers).toHaveLength(1);
      expect(observers[0].els).toHaveLength(2);
      // The observer reports only "b" as intersecting.
      observers[0].cb([{ target: el("b"), isIntersecting: true } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
      expect([...tracker.visible]).toEqual([el("b")]);
      expect([...measure(grid).keys()]).toEqual(["b"]);
      tracker.disconnect();
      // Without a tracker (or before its first report) every item's rect is checked.
      expect([...measure(grid).keys()]).toEqual(["a", "b"]);
    } finally {
      window.IntersectionObserver = RealIO;
    }
  });
});

describe("springTiming — the spring as CSS", () => {
  it("reads --spring and --spring-ms, which are SPRING_CSS (globals.css)", () => {
    expect(springTiming()).toEqual({ ms: SPRING_CSS.ms, easing: SPRING_CSS.easing });
  });
  it("reads seconds too, and falls back when the tokens are missing", () => {
    document.documentElement.style.setProperty("--spring-ms", "0.25s");
    expect(springTiming().ms).toBe(250);
    for (const k of Object.keys(SPRING_TOKENS)) document.documentElement.style.removeProperty(k);
    expect(springTiming().ms).toBe(SPRING_CSS.ms);
    expect(springTiming().easing).toMatch(/^cubic-bezier\(/);
  });
});

describe("play — Last, Invert, Play", () => {
  it("animates each measured tile from its old box with the spring as CSS, origin 0 0", () => {
    tile("a", { left: 0, top: 100, width: 200, height: 200 });
    tile("b", { left: 210, top: 100, width: 200, height: 200 });
    const first = measure(grid);
    // The columns change: the tiles shrink and move.
    boxes.set("a", { left: 0, top: 100, width: 100, height: 100 });
    boxes.set("b", { left: 0, top: 210, width: 100, height: 100 });
    const anims = play(first, grid);
    expect(anims).toHaveLength(2);
    expect(animate).toHaveBeenCalledTimes(2);
    const calls = animate.mock.calls as unknown as [Keyframe[], KeyframeAnimationOptions][];
    expect(calls[0][0]).toEqual([{ transform: "translate(0px, 0px) scale(2, 2)" }, { transform: "none" }]);
    expect(calls[1][0]).toEqual([{ transform: "translate(210px, -110px) scale(2, 2)" }, { transform: "none" }]);
    expect(calls[0][1]).toEqual({ duration: SPRING_CSS.ms, easing: SPRING_CSS.easing });
    expect(animate.mock.contexts[1]).toBe(el("b"));
    expect(el("a").style.transformOrigin).toBe("0 0");
  });

  it("keeps the anchor's viewport top with one instant scrollBy, then measures Last after it", () => {
    tile("anchor", { left: 400, top: 300, width: 200, height: 200 });
    tile("other", { left: 0, top: 300, width: 200, height: 200 });
    const first = measure(grid);
    // The layout change pushes the anchor 400 px down and left.
    boxes.set("anchor", { left: 100, top: 700, width: 150, height: 150 });
    boxes.set("other", { left: 0, top: 500, width: 150, height: 150 });
    play(first, grid, { anchorId: "anchor" });
    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(scrollBy).toHaveBeenCalledWith({ top: 400, behavior: "instant" });
    // After the scroll the anchor's top is back at 300, so its animation is
    // horizontal and scale only; the other tile's Last includes the scroll.
    expect(boxes.get("anchor")!.top).toBe(300);
    const byEl = new Map(animate.mock.contexts.map((ctx, i) => [ctx as Element, (animate.mock.calls[i] as unknown as [Keyframe[]])[0]]));
    expect(byEl.get(el("anchor"))![0].transform).toBe(`translate(300px, 0px) scale(${200 / 150}, ${200 / 150})`);
    expect(byEl.get(el("other"))![0].transform).toBe(`translate(0px, 200px) scale(${200 / 150}, ${200 / 150})`);
  });

  it("doesn't scroll when the anchor stays put", () => {
    tile("anchor", { left: 0, top: 300, width: 200, height: 200 });
    const first = measure(grid);
    boxes.set("anchor", { left: 0, top: 300.2, width: 100, height: 100 });
    play(first, grid, { anchorId: "anchor" });
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("is a no-op under reduced motion: no animation, no transform-origin (the anchor is still kept, instantly)", () => {
    tile("a", { left: 0, top: 300, width: 200, height: 200 });
    tile("b", { left: 210, top: 300, width: 200, height: 200 });
    const first = measure(grid);
    boxes.set("a", { left: 0, top: 500, width: 100, height: 100 });
    boxes.set("b", { left: 110, top: 500, width: 100, height: 100 });
    expect(play(first, grid, { reduced: true })).toEqual([]);
    expect(animate).not.toHaveBeenCalled();
    expect(scrollBy).not.toHaveBeenCalled();
    expect(el("a").style.transformOrigin).toBe("");
    // The reduced-motion tokens (--spring-ms: 0ms) mean the same, whatever `reduced` says.
    document.documentElement.style.setProperty("--spring-ms", "0ms");
    expect(play(first, grid)).toEqual([]);
    expect(animate).not.toHaveBeenCalled();
    // With an anchor: a position fix, not motion.
    play(first, grid, { anchorId: "a", reduced: true });
    expect(animate).not.toHaveBeenCalled();
    expect(scrollBy).toHaveBeenCalledWith({ top: 200, behavior: "instant" });
  });

  it("skips ids without a previous rect, ids whose tile is gone, and tiles that didn't move", () => {
    tile("measured", { left: 0, top: 100, width: 200, height: 200 });
    tile("still", { left: 210, top: 100, width: 200, height: 200 });
    const first = measure(grid);
    tile("new", { left: 420, top: 100, width: 200, height: 200 }); // appended after First
    first.set("gone", rect(0, 0, 10, 10)); // measured, then removed from the grid
    boxes.set("measured", { left: 0, top: 300, width: 200, height: 200 });
    boxes.set("new", { left: 0, top: 600, width: 200, height: 200 });
    const anims = play(first, grid);
    expect(anims).toHaveLength(1);
    expect(animate.mock.contexts).toEqual([el("measured")]);
  });

  it("does nothing for an empty First", () => {
    tile("a", { left: 0, top: 100, width: 200, height: 200 });
    expect(play(new Map(), grid, { anchorId: "a" })).toEqual([]);
    expect(animate).not.toHaveBeenCalled();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("a new step cancels the tile's running animation and clears its origin when done", () => {
    tile("a", { left: 0, top: 100, width: 200, height: 200 });
    const first = measure(grid);
    boxes.set("a", { left: 0, top: 300, width: 100, height: 100 });
    const [a1] = play(first, grid) as unknown as FakeAnimation[];
    const second = measure(grid);
    boxes.set("a", { left: 0, top: 500, width: 50, height: 50 });
    const [a2] = play(second, grid) as unknown as FakeAnimation[];
    expect(a1.cancel).toHaveBeenCalledTimes(1);
    // The first animation's late cancel event must not clear the second's origin.
    a1.fire("cancel");
    expect(el("a").style.transformOrigin).toBe("0 0");
    a2.fire("finish");
    expect(el("a").style.transformOrigin).toBe("");
  });
});
