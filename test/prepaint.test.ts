import { afterEach, describe, expect, it, vi } from "vitest";
import { PREPAINT_SCRIPT, buildPrepaintScript } from "@/lib/prepaint";
import { ZOOM_KEY, colsForWidth, computeCols, gridGrouping, isCompact, parseZoom, prepaintAttrs } from "@/lib/grid";
import { TASTED_KEYS } from "@/lib/taste";

/**
 * The pre-paint script is a string generated from lib/grid's constants. It
 * runs before React and must land on exactly the columns and grouping the
 * grid computes after hydration, or the page shifts. So run the real string,
 * in jsdom, for every width and zoom, and compare with the TypeScript.
 */

const root = () => document.documentElement;

function reset() {
  root().style.removeProperty("--cols");
  root().removeAttribute("data-cols");
  root().removeAttribute("data-group");
  root().removeAttribute("data-compact");
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: w });
}

function run() {
  // Indirect eval: global scope, as a classic <script> runs.
  (0, eval)(PREPAINT_SCRIPT);
  return {
    cols: Number(root().style.getPropertyValue("--cols")),
    dataCols: root().getAttribute("data-cols"),
    group: root().getAttribute("data-group"),
    compact: root().hasAttribute("data-compact"),
  };
}

const originalWidth = window.innerWidth;
afterEach(() => {
  reset();
  localStorage.removeItem(ZOOM_KEY);
  setWidth(originalWidth);
  vi.restoreAllMocks();
});

describe("PREPAINT_SCRIPT", () => {
  it("marks a visitor who answered the survey or said not now", () => {
    const run = () => {
      root().removeAttribute("data-tasted");
      new Function(PREPAINT_SCRIPT)();
      return root().hasAttribute("data-tasted");
    };
    expect(run()).toBe(false);
    for (const key of TASTED_KEYS) {
      localStorage.setItem(key, "1");
      expect(run()).toBe(true);
      localStorage.removeItem(key);
    }
    expect(run()).toBe(false);
  });

  it("is one minified IIFE with no line breaks, built from lib/grid's constants", () => {
    expect(PREPAINT_SCRIPT).toBe(buildPrepaintScript());
    expect(PREPAINT_SCRIPT.startsWith("(function(){")).toBe(true);
    expect(PREPAINT_SCRIPT.endsWith("})()")).toBe(true);
    expect(PREPAINT_SCRIPT).not.toMatch(/\n/);
    expect(PREPAINT_SCRIPT).toContain(JSON.stringify(ZOOM_KEY));
    expect(PREPAINT_SCRIPT.length).toBeLessThan(820);
  });

  it("equals the TypeScript for widths 320–2560 (step 16) × zoom −6..+6", () => {
    let checked = 0;
    const mismatches: string[] = [];
    for (let w = 320; w <= 2560; w += 16) {
      for (let z = -6; z <= 6; z++) {
        reset();
        setWidth(w);
        localStorage.setItem(ZOOM_KEY, String(z));
        const got = run();
        const want = prepaintAttrs(w, z);
        // The same values the grid writes after hydration (Latest, no search).
        const cols = computeCols(colsForWidth(w), parseZoom(String(z)));
        const group = gridGrouping({ cols, view: "latest", searching: false });
        const ok =
          got.cols === want.cols &&
          got.dataCols === String(want.cols) &&
          got.group === want.group &&
          got.compact === want.compact &&
          want.cols === cols &&
          want.group === group &&
          want.compact === isCompact(cols, w);
        if (!ok) mismatches.push(`w=${w} z=${z}: ${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
        checked++;
      }
    }
    expect(mismatches).toEqual([]);
    expect(checked).toBe(141 * 13);
  });

  it("covers every breakpoint edge exactly", () => {
    for (const w of [639, 640, 767, 768, 1023, 1024, 1279, 1280]) {
      reset();
      setWidth(w);
      expect(run().cols).toBe(colsForWidth(w));
    }
  });

  it("reads the stored zoom the way parseZoom does, garbage included", () => {
    setWidth(390);
    for (const raw of ["", "abc", "2.6", "-0.5", "1e3", "Infinity", "-Infinity", " 3 ", "0x2"]) {
      reset();
      localStorage.setItem(ZOOM_KEY, raw);
      expect([raw, run().cols]).toEqual([raw, prepaintAttrs(390, parseZoom(raw)).cols]);
    }
    reset();
    localStorage.removeItem(ZOOM_KEY);
    expect(run()).toMatchObject({ cols: 2, group: "none", compact: false });
  });

  it("never throws: storage that throws reads as no zoom", () => {
    setWidth(1280);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    expect(() => run()).not.toThrow();
    expect(run()).toMatchObject({ cols: 6, group: "month", compact: false });
  });

  it("removes a stale data-compact when the columns drop below 5, or they have the room", () => {
    root().setAttribute("data-compact", "");
    setWidth(390);
    expect(run().compact).toBe(false);
    root().setAttribute("data-compact", "");
    setWidth(1440);
    expect(run()).toMatchObject({ cols: 6, compact: false });
  });
});
