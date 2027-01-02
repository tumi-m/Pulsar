import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render } from "@testing-library/react";
import { StrictMode } from "react";

// Each test re-imports the hook on a fresh module so the module-level lock
// counter is isolated (a leaked mount in one test can't affect another).
async function loadHook() {
  vi.resetModules();
  return (await import("@/lib/useScrollLock")).useScrollLock;
}

type Mq = (query: string) => MediaQueryList;
function setMobile() {
  (window as unknown as { matchMedia: Mq }).matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as Mq;
}
function setDesktop() {
  (window as unknown as { matchMedia: Mq }).matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as Mq;
}

beforeEach(() => {
  document.body.style.position = "";
  document.body.style.top = "";
  document.body.style.left = "";
  document.body.style.right = "";
  document.body.style.width = "";
  document.documentElement.removeAttribute("data-scroll-locked");
  document.documentElement.removeAttribute("data-scrolling");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * A hand-cranked animation frame, so a test can say exactly what happens in
 * "the next frame". `frame()` models a browser frame's order: pending scroll
 * events are dispatched first (the "run the scroll steps" stage), then the
 * rAF callbacks in the order they were requested.
 */
function manualFrames() {
  let seq = 0;
  let queue: { id: number; cb: FrameRequestCallback }[] = [];
  let pendingScroll = false;
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn((cb: FrameRequestCallback) => {
      seq += 1;
      queue.push({ id: seq, cb });
      return seq;
    })
  );
  vi.stubGlobal(
    "cancelAnimationFrame",
    vi.fn((id: number) => {
      queue = queue.filter((q) => q.id !== id);
    })
  );
  return {
    /** What `window.scrollTo` does: the scroll event comes next frame. */
    queueScroll: () => {
      pendingScroll = true;
    },
    frame: () => {
      if (pendingScroll) {
        pendingScroll = false;
        window.dispatchEvent(new Event("scroll"));
      }
      const run = queue;
      queue = [];
      run.forEach((q) => q.cb(performance.now()));
    },
    pending: () => queue.length,
  };
}

const locked = () => document.documentElement.hasAttribute("data-scroll-locked");

function Lock({ on = true, use }: { on?: boolean; use: (a: boolean) => void }) {
  use(on);
  return null;
}

describe("useScrollLock", () => {
  it("locks the page while active on mobile", async () => {
    setMobile();
    const useScrollLock = await loadHook();
    function Comp() {
      useScrollLock(true);
      return null;
    }
    const { unmount } = render(<Comp />);
    expect(document.body.style.position).toBe("fixed");
    unmount();
    expect(document.body.style.position).toBe("");
  });

  it("does not lock when inactive", async () => {
    setMobile();
    const useScrollLock = await loadHook();
    function Comp() {
      useScrollLock(false);
      return null;
    }
    const { unmount } = render(<Comp />);
    expect(document.body.style.position).not.toBe("fixed");
    unmount();
  });

  it("ref-counts stacked overlays — unlocks only when the last closes", async () => {
    setMobile();
    const useScrollLock = await loadHook();
    function Comp() {
      useScrollLock(true);
      return null;
    }
    const { unmount: u1 } = render(<Comp />);
    const { unmount: u2 } = render(<Comp />);
    expect(document.body.style.position).toBe("fixed");
    u1();
    expect(document.body.style.position).toBe("fixed"); // still locked by the second
    u2();
    expect(document.body.style.position).toBe(""); // released
  });

  it("does not lock on desktop (≥1024px side panels keep scrolling)", async () => {
    setDesktop();
    const useScrollLock = await loadHook();
    function Comp() {
      useScrollLock(true);
      return null;
    }
    const { unmount } = render(<Comp />);
    expect(document.body.style.position).not.toBe("fixed");
    unmount();
  });

  it("restores the saved offset instantly, not as a smooth animation", async () => {
    // The app sets `scroll-behavior: smooth` globally. Inheriting it turned the
    // restore into a ~500ms animation that other work could interrupt: closing
    // a sheet from 840px landed the feed at 209px. This pins the correction as
    // instant by checking the property is neutralised for the call itself —
    // asserting only the final offset would pass even while animating.
    setMobile();
    document.documentElement.style.scrollBehavior = "smooth";
    const useScrollLock = await loadHook();
    Object.defineProperty(window, "scrollY", { value: 840, configurable: true });
    let behaviourDuringScroll: string | null = null;
    const scrollTo = vi.fn(() => {
      behaviourDuringScroll = document.documentElement.style.scrollBehavior;
    });
    Object.defineProperty(window, "scrollTo", { value: scrollTo, configurable: true });

    function Comp() {
      useScrollLock(true);
      return null;
    }
    const { unmount } = render(<Comp />);
    expect(document.body.style.top).toBe("-840px");
    unmount();

    expect(scrollTo).toHaveBeenCalledWith(0, 840);
    expect(behaviourDuringScroll).toBe("auto");
    // …and the page's own preference is handed back afterwards.
    expect(document.documentElement.style.scrollBehavior).toBe("smooth");
  });
});

/**
 * `html[data-scroll-locked]` (docs/redesign.md §6, §7.1 W1-3). Pinning the
 * body and restoring the offset both move the page without the visitor
 * scrolling; the busy flags and the navbar read this attribute to ignore that.
 * So it must be on before the body is pinned, and stay on through the frame
 * whose scroll event reports the restore.
 */
describe("useScrollLock marks <html> while it holds the page", () => {
  it("sets data-scroll-locked before it pins the body", async () => {
    setMobile();
    const useScrollLock = await loadHook();
    const html = document.documentElement;
    const observer = new MutationObserver(() => {});
    observer.observe(html, {
      attributes: true,
      subtree: true,
      attributeFilter: ["data-scroll-locked", "style"],
    });

    render(<Lock use={useScrollLock} />);
    const records = observer.takeRecords();
    observer.disconnect();

    const marked = records.findIndex(
      (r) => r.target === html && r.attributeName === "data-scroll-locked"
    );
    const pinned = records.findIndex((r) => r.target === document.body && r.attributeName === "style");
    expect(marked).toBeGreaterThanOrEqual(0);
    expect(pinned).toBeGreaterThanOrEqual(0);
    expect(marked).toBeLessThan(pinned);
    expect(document.body.style.position).toBe("fixed");
    expect(locked()).toBe(true);
  });

  it("keeps the mark through the restore and drops it one frame later", async () => {
    setMobile();
    const frames = manualFrames();
    const useScrollLock = await loadHook();
    let lockedDuringRestore: boolean | null = null;
    Object.defineProperty(window, "scrollTo", {
      configurable: true,
      value: vi.fn(() => {
        lockedDuringRestore = locked();
      }),
    });

    const { unmount } = render(<Lock use={useScrollLock} />);
    unmount();

    expect(document.body.style.position).toBe(""); // released…
    expect(lockedDuringRestore).toBe(true); // …restored under the mark…
    expect(locked()).toBe(true); // …which outlives the restore call
    expect(frames.pending()).toBe(1);

    frames.frame();
    expect(locked()).toBe(false);
  });

  it("a lock taken before that frame keeps the mark", async () => {
    setMobile();
    const frames = manualFrames();
    const useScrollLock = await loadHook();
    Object.defineProperty(window, "scrollTo", { configurable: true, value: vi.fn() });

    const first = render(<Lock use={useScrollLock} />);
    first.unmount();
    const second = render(<Lock use={useScrollLock} />);
    frames.frame();
    expect(locked()).toBe(true);
    expect(document.body.style.position).toBe("fixed");

    second.unmount();
    expect(locked()).toBe(true);
    frames.frame();
    expect(locked()).toBe(false);
  });

  it("ref-counts the mark with the lock", async () => {
    setMobile();
    const frames = manualFrames();
    const useScrollLock = await loadHook();
    Object.defineProperty(window, "scrollTo", { configurable: true, value: vi.fn() });

    const a = render(<Lock use={useScrollLock} />);
    const b = render(<Lock use={useScrollLock} />);
    a.unmount();
    frames.frame();
    expect(locked()).toBe(true);
    b.unmount();
    frames.frame();
    expect(locked()).toBe(false);
  });

  it("toggling active off releases the mark like an unmount", async () => {
    setMobile();
    const frames = manualFrames();
    const useScrollLock = await loadHook();
    Object.defineProperty(window, "scrollTo", { configurable: true, value: vi.fn() });

    const { rerender, unmount } = render(<Lock use={useScrollLock} on />);
    expect(locked()).toBe(true);
    rerender(<Lock use={useScrollLock} on={false} />);
    frames.frame();
    expect(locked()).toBe(false);
    expect(document.body.style.position).toBe("");
    unmount();
  });

  it("survives StrictMode's mount → unmount → mount with one lock", async () => {
    setMobile();
    const frames = manualFrames();
    const useScrollLock = await loadHook();
    Object.defineProperty(window, "scrollTo", { configurable: true, value: vi.fn() });

    const { unmount } = render(
      <StrictMode>
        <Lock use={useScrollLock} />
      </StrictMode>
    );
    frames.frame();
    expect(locked()).toBe(true);
    expect(document.body.style.position).toBe("fixed");

    unmount();
    frames.frame();
    expect(locked()).toBe(false);
    expect(document.body.style.position).toBe("");
  });

  it("never marks on desktop, where nothing is locked", async () => {
    setDesktop();
    const useScrollLock = await loadHook();
    const { unmount } = render(<Lock use={useScrollLock} />);
    expect(locked()).toBe(false);
    unmount();
    expect(locked()).toBe(false);
  });

  it("the pin and the restore never count as the visitor scrolling (lib/busy)", async () => {
    setMobile();
    const frames = manualFrames();
    const useScrollLock = await loadHook();
    const { startBusyFlags } = await import("@/lib/busy");
    const scrolling = () => document.documentElement.hasAttribute("data-scrolling");
    // In a browser, scrollTo's scroll event arrives in the next frame, before
    // that frame's rAF callbacks.
    Object.defineProperty(window, "scrollTo", { configurable: true, value: vi.fn(frames.queueScroll) });
    const stop = startBusyFlags();

    const { unmount } = render(<Lock use={useScrollLock} />);
    // Pinning the body resets the scroll position: a scroll event next frame.
    frames.queueScroll();
    frames.frame();
    frames.frame();
    expect(scrolling()).toBe(false);

    unmount(); // restore → scroll event next frame, un-mark in the same frame
    frames.frame();
    frames.frame();
    expect(locked()).toBe(false);
    expect(scrolling()).toBe(false);

    // The harness does flag a real scroll once the lock is gone.
    window.dispatchEvent(new Event("scroll"));
    frames.frame();
    expect(scrolling()).toBe(true);
    stop();
  });
});

/**
 * On a phone. Pinning the page has the browser lay it out and draw all of it
 * again, which used to happen inside the tap that opened the sheet. So it is
 * held by hand until the sheet has arrived, and has to be held as firmly.
 */
describe("a phone's page is held by hand first, and pinned when the overlay has arrived", () => {
  const setPhone = () => {
    (window as unknown as { matchMedia: Mq }).matchMedia = ((query: string) =>
      ({ matches: query.includes("coarse"), media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList) as Mq;
  };
  const pinned = () => document.body.style.position === "fixed";
  const touch = (type: string, el: Element, ...at: [number, number][]) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, "touches", { value: at.map(([clientX, clientY]) => ({ clientX, clientY })) });
    el.dispatchEvent(e);
    return e;
  };
  /** Was a drag of this far stopped from reaching the page? */
  const refused = (el: Element, dx: number, dy: number) => {
    touch("touchstart", el, [100, 300]);
    const { defaultPrevented } = touch("touchmove", el, [100 + dx, 300 + dy]);
    touch("touchend", el);
    return defaultPrevented;
  };
  const list = (style: string, tall: number, at = 0) => {
    const el = document.createElement("div");
    el.style.cssText = style;
    Object.defineProperties(el, { scrollHeight: { value: tall }, clientHeight: { value: 200 }, scrollWidth: { value: tall }, clientWidth: { value: 200 } });
    el.scrollTop = at;
    el.scrollLeft = at;
    const row = el.appendChild(document.createElement("button"));
    document.body.append(el);
    return row;
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    setPhone();
    Object.defineProperty(window, "scrollTo", { configurable: true, value: vi.fn() });
    Object.defineProperty(window, "scrollY", { configurable: true, value: 840 });
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("touches nothing in the press, and pins once it has settled", async () => {
    const useScrollLock = await loadHook();
    const { unmount } = render(<Lock use={useScrollLock} />);
    expect(locked()).toBe(true);
    expect(pinned()).toBe(false);
    vi.advanceTimersByTime(700);
    expect(pinned()).toBe(false);
    vi.advanceTimersByTime(300);
    expect(pinned()).toBe(true);
    expect(document.body.style.top).toBe("-840px");
    unmount();
    expect(pinned()).toBe(false);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 840);
  });

  it("shut before then, it has nothing to put back", async () => {
    const useScrollLock = await loadHook();
    const { unmount } = render(<Lock use={useScrollLock} />);
    vi.advanceTimersByTime(300);
    unmount();
    vi.advanceTimersByTime(5000);
    expect(pinned()).toBe(false);
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(refused(document.body, 0, -60)).toBe(false);
  });

  it("refuses a drag that would reach the page, and no other", async () => {
    const useScrollLock = await loadHook();
    const scrim = document.body.appendChild(document.createElement("button"));
    const long = list("overflow-y:auto", 900, 300);
    const short = list("overflow-y:auto", 200);
    const top = list("overflow-y:auto", 900, 0);
    const kept = list("overflow-y:auto;overscroll-behavior-y:contain", 900, 0);
    const row = list("overflow-x:auto", 900, 300);
    render(<Lock use={useScrollLock} />);
    expect(refused(scrim, 0, -60)).toBe(true);
    expect(refused(long, 0, -60)).toBe(false);
    expect(refused(long, 0, 60)).toBe(false);
    expect(refused(short, 0, -60)).toBe(true);
    // At its top already: pulled down it would take the page with it, unless it says it keeps to itself.
    expect(refused(top, 0, 60)).toBe(true);
    expect(refused(top, 0, -60)).toBe(false);
    expect(refused(kept, 0, 60)).toBe(false);
    expect(refused(row, 60, 4)).toBe(false);
    expect(refused(row, 4, 60)).toBe(true);
  });

  it("lets a slider slide", async () => {
    const useScrollLock = await loadHook();
    const seek = document.body.appendChild(document.createElement("input"));
    seek.type = "range";
    render(<Lock use={useScrollLock} />);
    expect(refused(seek, 60, 4)).toBe(false);
    expect(refused(seek, 4, 60)).toBe(true);
  });

  it("waits for a finger to lift, and for the flick after it", async () => {
    const useScrollLock = await loadHook();
    const row = list("overflow-y:auto", 900, 300);
    render(<Lock use={useScrollLock} />);
    vi.advanceTimersByTime(600);
    touch("touchstart", row, [100, 300]);
    vi.advanceTimersByTime(2000);
    expect(pinned()).toBe(false);
    touch("touchend", row);
    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(200);
      row.parentElement!.dispatchEvent(new Event("scroll"));
    }
    expect(pinned()).toBe(false);
    vi.advanceTimersByTime(600);
    expect(pinned()).toBe(true);
  });

  it.each([
    ["a wheel", () => document.body.dispatchEvent(new Event("wheel", { bubbles: true }))],
    ["a key that scrolls", () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }))],
    ["a second finger", () => touch("touchstart", document.body, [1, 1], [200, 200])],
    ["somewhere to type", () => document.body.appendChild(document.createElement("input")).focus()],
  ])("%s pins it there and then", async (_, act) => {
    const useScrollLock = await loadHook();
    render(<Lock use={useScrollLock} />);
    expect(pinned()).toBe(false);
    act();
    expect(pinned()).toBe(true);
  });

  it("Escape doesn't: it is about to shut", async () => {
    const useScrollLock = await loadHook();
    render(<Lock use={useScrollLock} />);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(pinned()).toBe(false);
  });

  it("one over another is still one hold, pinned once", async () => {
    const useScrollLock = await loadHook();
    const a = render(<Lock use={useScrollLock} />);
    const b = render(<Lock use={useScrollLock} />);
    vi.advanceTimersByTime(1000);
    expect(pinned()).toBe(true);
    b.unmount();
    expect(pinned()).toBe(true);
    a.unmount();
    expect(pinned()).toBe(false);
  });
});
