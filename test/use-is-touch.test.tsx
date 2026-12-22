import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, act, cleanup } from "@testing-library/react";
import { renderToString } from "react-dom/server";

/**
 * useIsTouch is one shared `(hover: none)` store (docs/redesign.md §7.1 W1-3).
 * Every grid tile asks it, and each used to make its own MediaQueryList,
 * `change` listener and state — 60 of each on a phone's first screen.
 */
type FakeMql = MediaQueryList & {
  listeners: Set<() => void>;
  set(matches: boolean): void;
};

let created: FakeMql[] = [];
let matches = false;

function installMatchMedia(opts: { legacyOnly?: boolean } = {}) {
  created = [];
  window.matchMedia = vi.fn((query: string) => {
    const listeners = new Set<() => void>();
    const mql = {
      get matches() {
        return matches;
      },
      media: query,
      onchange: null,
      listeners,
      set(next: boolean) {
        matches = next;
        listeners.forEach((fn) => fn());
      },
      addListener: (fn: () => void) => listeners.add(fn),
      removeListener: (fn: () => void) => listeners.delete(fn),
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
      dispatchEvent: () => false,
    } as unknown as FakeMql;
    if (opts.legacyOnly) {
      (mql as unknown as Record<string, unknown>).addEventListener = undefined;
      (mql as unknown as Record<string, unknown>).removeEventListener = undefined;
    }
    created.push(mql);
    return mql;
  }) as unknown as typeof window.matchMedia;
}

async function loadHook() {
  vi.resetModules();
  return (await import("@/lib/useIsTouch")).useIsTouch;
}

const original = window.matchMedia;

beforeEach(() => {
  matches = false;
  installMatchMedia();
});

afterEach(() => {
  cleanup();
  window.matchMedia = original;
});

function mountMany(useIsTouch: () => boolean, n: number) {
  const seen: boolean[] = new Array(n).fill(false);
  let renders = 0;
  function Probe({ i }: { i: number }) {
    seen[i] = useIsTouch();
    renders += 1;
    return <span data-testid={`p${i}`}>{seen[i] ? "touch" : "mouse"}</span>;
  }
  const utils = render(
    <div>
      {Array.from({ length: n }, (_, i) => (
        <Probe key={i} i={i} />
      ))}
    </div>
  );
  return { ...utils, seen, renders: () => renders };
}

const liveListeners = () => created.reduce((sum, m) => sum + m.listeners.size, 0);

describe("useIsTouch is one shared store", () => {
  it("N hooks make one MediaQueryList and one listener", async () => {
    const useIsTouch = await loadHook();
    mountMany(useIsTouch, 40);
    expect(window.matchMedia).toHaveBeenCalledTimes(1);
    expect(window.matchMedia).toHaveBeenCalledWith("(hover: none)");
    expect(liveListeners()).toBe(1);
  });

  it("a change reaches every hook", async () => {
    const useIsTouch = await loadHook();
    const m = mountMany(useIsTouch, 12);
    expect(m.seen.every((v) => v === false)).toBe(true);
    act(() => created[0].set(true));
    expect(m.seen.every((v) => v === true)).toBe(true);
    expect(m.getByTestId("p11").textContent).toBe("touch");
  });

  it("the listener goes when the last hook unmounts, and comes back with the next", async () => {
    const useIsTouch = await loadHook();
    const a = mountMany(useIsTouch, 5);
    const b = mountMany(useIsTouch, 5);
    expect(liveListeners()).toBe(1);
    a.unmount();
    expect(liveListeners()).toBe(1);
    b.unmount();
    expect(liveListeners()).toBe(0);

    matches = true;
    const c = mountMany(useIsTouch, 3);
    expect(liveListeners()).toBe(1);
    expect(c.seen).toEqual([true, true, true]);
  });

  it("a hook mounted on a touch device reads true on its first render", async () => {
    matches = true;
    const useIsTouch = await loadHook();
    const first: boolean[] = [];
    function Once() {
      first.push(useIsTouch());
      return null;
    }
    render(<Once />);
    expect(first[0]).toBe(true);
    expect(first).toHaveLength(1);
  });

  it("the server snapshot is false, so SSR and hydration agree", async () => {
    matches = true;
    const useIsTouch = await loadHook();
    function Ssr() {
      return <b>{useIsTouch() ? "touch" : "mouse"}</b>;
    }
    expect(renderToString(<Ssr />)).toContain("mouse");
  });

  it("falls back to addListener where MediaQueryList has no addEventListener", async () => {
    installMatchMedia({ legacyOnly: true });
    const useIsTouch = await loadHook();
    const m = mountMany(useIsTouch, 4);
    expect(liveListeners()).toBe(1);
    act(() => created[0].set(true));
    expect(m.seen).toEqual([true, true, true, true]);
    m.unmount();
    expect(liveListeners()).toBe(0);
  });
});
