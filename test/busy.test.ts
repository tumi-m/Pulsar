import { StrictMode, createElement, useContext } from "react";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MotionConfigContext } from "motion/react";
import { SCROLL_IDLE_MS, startBusyFlags } from "@/lib/busy";
import { MotionRoot } from "@/components/MotionRoot";

/**
 * Busy flags (docs/redesign.md §4.1): scroll and visibility reach CSS as
 * attributes on <html>, so nothing has to re-render to pause a loop or turn a
 * press effect off. A `scrolling` boolean in React state used to cost 720 tile
 * renders per 5 s phone scroll; this module's whole point is that a gesture
 * costs two attribute writes and zero renders.
 */

const root = document.documentElement;
const FRAME = 16;

let stops: Array<() => void> = [];
const start = () => {
  const stop = startBusyFlags();
  stops.push(stop);
  return stop;
};

let hidden = false;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance", "Date"],
  });
  hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
});

afterEach(() => {
  for (const s of stops) s();
  stops = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
  root.removeAttribute("data-scroll-locked");
  // Every test leaves <html> as it found it.
  expect(root.hasAttribute("data-scrolling")).toBe(false);
  expect(root.hasAttribute("data-hidden")).toBe(false);
});

const scroll = () => window.dispatchEvent(new Event("scroll"));
const scrolling = () => root.hasAttribute("data-scrolling");

/** Live listeners of `type` on `target`, counted from add/remove calls. */
function countListeners(target: EventTarget, type: string) {
  const add = vi.spyOn(target, "addEventListener");
  const remove = vi.spyOn(target, "removeEventListener");
  return () =>
    add.mock.calls.filter((c) => c[0] === type).length - remove.mock.calls.filter((c) => c[0] === type).length;
}

describe("data-scrolling", () => {
  it("is set on the first frame after a scroll, not inside the event", () => {
    start();
    scroll();
    expect(scrolling()).toBe(false);
    vi.advanceTimersByTime(FRAME);
    expect(scrolling()).toBe(true);
  });

  it("clears 150 ms after the LAST scroll event, however long the gesture", () => {
    expect(SCROLL_IDLE_MS).toBe(150);
    start();
    // A 600 ms gesture: an event every 40 ms.
    for (let t = 0; t < 600; t += 40) {
      scroll();
      vi.advanceTimersByTime(40);
      expect(scrolling(), `at ${t} ms`).toBe(true);
    }
    scroll(); // the last event
    vi.advanceTimersByTime(SCROLL_IDLE_MS - 1);
    expect(scrolling()).toBe(true);
    vi.advanceTimersByTime(2);
    expect(scrolling()).toBe(false);
  });

  it("is rAF-throttled: a burst of events in one frame asks for one frame", () => {
    start();
    const raf = vi.spyOn(window, "requestAnimationFrame");
    for (let i = 0; i < 10; i++) scroll();
    expect(raf).toHaveBeenCalledTimes(1);
  });

  it("writes the attribute twice per gesture (on, off), not once per frame", () => {
    start();
    const set = vi.spyOn(root, "setAttribute");
    const remove = vi.spyOn(root, "removeAttribute");
    for (let i = 0; i < 30; i++) {
      scroll();
      vi.advanceTimersByTime(FRAME);
    }
    vi.advanceTimersByTime(SCROLL_IDLE_MS + FRAME);
    expect(set.mock.calls.filter((c) => c[0] === "data-scrolling")).toHaveLength(1);
    expect(remove.mock.calls.filter((c) => c[0] === "data-scrolling")).toHaveLength(1);
  });

  it("listens passively, on one listener however many callers start it", () => {
    const live = countListeners(window, "scroll");
    const add = vi.spyOn(window, "addEventListener");
    start();
    start();
    start();
    expect(live()).toBe(1);
    const call = add.mock.calls.find((c) => c[0] === "scroll");
    expect(call?.[2]).toMatchObject({ passive: true });
  });

  it("is never set while data-scroll-locked is present", () => {
    start();
    root.setAttribute("data-scroll-locked", "");
    // useScrollLock pins the body and restores the scroll position: that
    // scroll is the lock's, not the visitor's.
    scroll();
    vi.advanceTimersByTime(FRAME * 3);
    expect(scrolling()).toBe(false);
  });

  it("drops a scroll whose frame arrives after a lock was taken", () => {
    start();
    scroll();
    root.setAttribute("data-scroll-locked", "");
    vi.advanceTimersByTime(FRAME);
    expect(scrolling()).toBe(false);
  });

  it("works again once the lock is gone", () => {
    start();
    root.setAttribute("data-scroll-locked", "");
    scroll();
    vi.advanceTimersByTime(FRAME);
    root.removeAttribute("data-scroll-locked");
    scroll();
    vi.advanceTimersByTime(FRAME);
    expect(scrolling()).toBe(true);
    vi.advanceTimersByTime(SCROLL_IDLE_MS + FRAME);
    expect(scrolling()).toBe(false);
  });
});

describe("data-hidden", () => {
  it("follows visibilitychange", () => {
    start();
    expect(root.hasAttribute("data-hidden")).toBe(false);
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(root.hasAttribute("data-hidden")).toBe(true);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(root.hasAttribute("data-hidden")).toBe(false);
  });

  it("is right from the start when the page starts hidden (a background tab)", () => {
    hidden = true;
    start();
    expect(root.hasAttribute("data-hidden")).toBe(true);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(root.hasAttribute("data-hidden")).toBe(false);
  });
});

describe("startBusyFlags lifecycle", () => {
  it("keeps running until the last caller stops; a second stop is harmless", () => {
    const liveScroll = countListeners(window, "scroll");
    const liveVis = countListeners(document, "visibilitychange");
    const a = start();
    const b = start();
    a();
    a(); // twice: must not stop b's flags
    expect(liveScroll()).toBe(1);
    scroll();
    vi.advanceTimersByTime(FRAME);
    expect(scrolling()).toBe(true);
    b();
    expect(liveScroll()).toBe(0);
    expect(liveVis()).toBe(0);
    // Stopping mid-gesture leaves no flag behind and no timer to fire.
    expect(scrolling()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels a pending frame on stop", () => {
    const stop = start();
    const cancel = vi.spyOn(window, "cancelAnimationFrame");
    scroll();
    stop();
    expect(cancel).toHaveBeenCalled();
    vi.advanceTimersByTime(FRAME * 2);
    expect(scrolling()).toBe(false);
  });

  it("can start again after everything stopped", () => {
    start()();
    start();
    scroll();
    vi.advanceTimersByTime(FRAME);
    expect(scrolling()).toBe(true);
  });
});

describe("MotionRoot", () => {
  it("is MotionConfig reducedMotion='user' around its children", () => {
    let seen: string | undefined;
    function Probe() {
      seen = useContext(MotionConfigContext).reducedMotion;
      return null;
    }
    const { unmount } = render(createElement(MotionRoot, null, createElement(Probe)));
    expect(seen).toBe("user");
    unmount();
  });

  it("starts the busy flags once, under StrictMode's double mount, and stops them on unmount", () => {
    const liveScroll = countListeners(window, "scroll");
    const { unmount, getByText } = render(
      createElement(StrictMode, null, createElement(MotionRoot, null, createElement("p", null, "child"))),
    );
    expect(getByText("child")).toBeInTheDocument();
    expect(liveScroll()).toBe(1);
    scroll();
    vi.advanceTimersByTime(FRAME);
    expect(scrolling()).toBe(true);
    unmount();
    expect(liveScroll()).toBe(0);
    expect(scrolling()).toBe(false);
  });
});
