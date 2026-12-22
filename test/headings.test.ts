import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchHeading } from "@/lib/headings";

let see: (els: [string, boolean][]) => void;
let margin = "";
const el = (id: string) => document.getElementById(id)!;
const past = () => [...document.querySelectorAll("[data-past]")].map((e) => e.id);

beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(cb: (e: unknown[]) => void, o: { rootMargin: string }) {
        margin = o.rootMargin;
        see = (els) => cb(els.map(([id, isIntersecting]) => ({ target: el(id), isIntersecting })));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  document.body.innerHTML = `<div id="a" style="top:116px"></div><div id="b" style="top:116px"></div><div id="c" style="top:116px"></div>`;
});
afterEach(() => vi.unstubAllGlobals());

describe("the wall's date headings", () => {
  it("shows the last one to reach the line, and brings the one before back", () => {
    const off = ["a", "b", "c"].map((id) => watchHeading(el(id)));
    expect(margin.startsWith("-116px 0px -")).toBe(true);
    see([["a", true]]);
    expect(past()).toEqual([]);
    see([["b", true]]);
    expect(past()).toEqual(["a"]);
    see([["c", true]]);
    expect(past()).toEqual(["a", "b"]);
    see([["c", false]]);
    expect(past()).toEqual(["a"]);
    see([["b", false]]);
    expect(past()).toEqual([]);
    off.forEach((f) => f());
  });
});
