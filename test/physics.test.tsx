import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CrateFlip, stand } from "@/components/crate/CrateFlip";
import { shelfFor } from "@/lib/shelf-near";
import { CATALOG } from "@/lib/catalog";
import { ring, throwPath } from "@/lib/physics";

vi.mock("@/components/player/PlayerProvider", () => ({ usePlayerActions: () => ({ toggle: vi.fn(), playFrom: vi.fn() }) }));

describe("what is thrown falls", () => {
  const { points, ms } = throwPath(420, 300, 80);
  it("leaves from here and lands there", () => {
    expect(points[0].x).toBe(0);
    expect(points[0].y).toBeCloseTo(0);
    expect(points.at(-1)!.x).toBeCloseTo(420);
    expect(points.at(-1)!.y).toBeCloseTo(300);
  });
  it("rises as far as it was lifted, then only falls", () => {
    const ys = points.map((p) => p.y);
    const top = Math.min(...ys);
    expect(top).toBeGreaterThan(-81);
    expect(top).toBeLessThan(-76);
    const at = ys.indexOf(top);
    for (let i = 1; i < ys.length; i++) expect(Math.sign(ys[i] - ys[i - 1])).toBe(i <= at ? -1 : 1);
  });
  it("gains the same speed every moment of the way: that is gravity", () => {
    const ys = points.map((p) => p.y);
    const pulls = ys.slice(2).map((y, i) => y - 2 * ys[i + 1] + ys[i]);
    for (const p of pulls) expect(p).toBeCloseTo(pulls[0], 6);
  });
  it("tossed up to something near the top of the screen, stops climbing as it gets there", () => {
    const up = throwPath(300, -500, 1).points;
    expect(Math.min(...up.map((p) => p.y))).toBeGreaterThan(-502);
    expect(Math.abs(up.at(-1)!.y - up.at(-2)!.y)).toBeLessThan(Math.abs(up[1].y - up[0].y) / 10);
  });
  it("hurries only a long throw", () => {
    expect(ms).toBeLessThanOrEqual(820);
    expect(throwPath(900, 2400, 200).ms).toBeLessThanOrEqual(821);
    expect(throwPath(40, 40, 10).ms).toBeLessThan(ms);
  });
});

describe("what is hit rings, and stops", () => {
  it("starts and ends at rest, and swings both ways", () => {
    const { points } = ring(4.4, 0.24);
    expect(points[0]).toBe(0);
    expect(points.at(-1)).toBe(0);
    expect(Math.max(...points)).toBeGreaterThan(0.4);
    expect(Math.min(...points)).toBeLessThan(-0.05);
    expect(Math.abs(points.at(-2)!)).toBeLessThan(0.05);
  });
});

describe("the crate", () => {
  it("leans the pile back and drops a flipped record forward, with no jump between", () => {
    expect(stand(0).lean).toBeCloseTo(7);
    expect(stand(-1).lean).toBeLessThan(-70);
    expect(stand(3).z).toBeLessThan(stand(1).z);
    for (let d = -1; d < 6; d += 0.05) expect(Math.abs(stand(d + 0.05).lean - stand(d).lean)).toBeLessThan(8);
  });
  it("says which record is up when a hand has pulled it there", async () => {
    const items = CATALOG.slice(0, 5);
    render(<CrateFlip items={items} queue={{ source: "crate", label: "x", items }} onOpen={() => {}} />);
    const view = screen.getByRole("slider", { name: "Flip through the crate" });
    Object.assign(view, { setPointerCapture() {}, hasPointerCapture: () => true });
    expect(view).toHaveAttribute("aria-valuetext", `${items[0].title}, ${items[0].artist}`);
    fireEvent.pointerDown(view, { pointerId: 1, button: 0, clientX: 300 });
    for (let x = 290; x >= 130; x -= 10) fireEvent.pointerMove(view, { pointerId: 1, clientX: x });
    await vi.waitFor(() => expect(view).toHaveAttribute("aria-valuenow", "3"));
    expect(screen.getByText("3 of 5")).toBeInTheDocument();
    fireEvent.keyDown(view, { key: "Home" });
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 130 });
  });
});

describe("one step is one step", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  for (const frame of [8, 16, 33, 40, 90]) {
    it(`at ${frame} ms a frame`, () => {
      const due: FrameRequestCallback[] = [];
      vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => due.push(f));
      vi.stubGlobal("cancelAnimationFrame", () => {});
      let now = 0;
      const settle = () => {
        for (let i = 0; i < 400 && due.length; i++) act(() => due.splice(0).forEach((f) => f((now += frame))));
      };
      const items = CATALOG.slice(0, 9);
      render(<CrateFlip whole items={items} queue={{ source: "crate", label: "x", items }} onOpen={() => {}} />);
      const view = screen.getByRole("slider", { name: "Flip through the crate" });
      for (const at of [2, 3, 4]) {
        fireEvent.wheel(view, { deltaY: 100 });
        settle();
        expect(view).toHaveAttribute("aria-valuenow", String(at));
      }
      // Two before the first has landed are two.
      fireEvent.keyDown(view, { key: "ArrowRight" });
      fireEvent.keyDown(view, { key: "ArrowRight" });
      settle();
      expect(view).toHaveAttribute("aria-valuenow", "6");
    });
  }
});

describe("filed next to it", () => {
  it("finds company for every record in the catalogue, and never the record itself", () => {
    let bare = 0;
    for (const r of CATALOG) {
      const shelf = shelfFor(r);
      expect(shelf.some((s) => s.id === r.id)).toBe(false);
      expect(new Set(shelf.map((s) => s.id)).size).toBe(shelf.length);
      if (shelf.length < 3) bare++;
    }
    expect(bare / CATALOG.length).toBeLessThan(0.05);
  });
});
