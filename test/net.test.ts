import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isLost, isOffline, notArrived, within } from "@/lib/net";
import { either } from "@/lib/lookup/either";

const net = (on: boolean) => Object.defineProperty(navigator, "onLine", { value: on, configurable: true });
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  net(true);
});

describe("within: a wait with an end to it", () => {
  it("gives up when the time is up, and not before", () => {
    const s = within(1000);
    vi.advanceTimersByTime(999);
    expect(s.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(s.aborted).toBe(true);
    expect(s.reason.name).toBe("TimeoutError");
  });

  it("stops as soon as whoever asked does, before or after it began", () => {
    const ctl = new AbortController();
    const s = within(1000, ctl.signal);
    ctl.abort();
    expect(s.aborted).toBe(true);
    expect(s.reason.name).toBe("AbortError");
    expect(within(1000, ctl.signal).aborted).toBe(true);
  });

  it("running out of time does not look like the caller's own cancel", () => {
    const ctl = new AbortController();
    const s = within(10, ctl.signal);
    vi.advanceTimersByTime(10);
    expect(s.aborted).toBe(true);
    expect(ctl.signal.aborted).toBe(false);
  });

  it("knows when the browser is sure there is no connection", () => {
    expect(isOffline()).toBe(false);
    net(false);
    expect(isOffline()).toBe(true);
  });
});

describe("isLost: whose fault it was", () => {
  it("knows each browser's way of saying the connection went", () => {
    for (const m of ["Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed"]) expect(isLost(new TypeError(m))).toBe(true);
    expect(isLost(new DOMException("It took too long.", "TimeoutError"))).toBe(true);
  });
  it("doesn't blame it for anything else", () => {
    expect(isLost(new TypeError("x is not a function"))).toBe(false);
    expect(isLost(new Error("Spotify said no"))).toBe(false);
    expect(isLost(new DOMException("cancelled", "AbortError"))).toBe(false);
  });
});

describe("either: two places to ask, the better one first", () => {
  const after = <T,>(ms: number, v: T) => vi.fn(() => new Promise<T>((r) => setTimeout(() => r(v), ms)));
  const never = () => vi.fn(() => new Promise<null>(() => {}));

  it("asks only the first when it answers in time", async () => {
    const b = after(0, "deezer");
    const p = either(after(100, "itunes"), b);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await p).toBe("itunes");
    expect(b).not.toHaveBeenCalled();
  });

  it("asks the second at once when the first has nothing, or breaks", async () => {
    const p = either(after(50, null), after(50, "deezer"));
    await vi.advanceTimersByTimeAsync(100);
    expect(await p).toBe("deezer");
    const q = either(() => Promise.reject(new Error("down")), after(50, "deezer"));
    await vi.advanceTimersByTimeAsync(50);
    expect(await q).toBe("deezer");
  });

  it("doesn't wait for a first that has hung", async () => {
    const p = either(never(), after(200, "deezer"), 2500);
    await vi.advanceTimersByTimeAsync(2700);
    expect(await p).toBe("deezer");
  });

  it("takes a slow first that gets there before the second", async () => {
    const p = either(after(3000, "itunes"), after(9000, "deezer"), 2500);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await p).toBe("itunes");
  });

  it("is null only when neither has it", async () => {
    const p = either(after(3000, null), after(1000, null), 2500);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await p).toBeNull();
  });
});

describe("notArrived: a part of the page that never came", () => {
  it("is known by each browser's own words for it", () => {
    for (const m of ["Failed to fetch dynamically imported module: https://x.example/a.js", "error loading dynamically imported module", "Importing a module script failed."]) expect(notArrived(new TypeError(m))).toBe(true);
    expect(notArrived(Object.assign(new Error("Loading chunk 12 failed."), { name: "ChunkLoadError" }))).toBe(true);
    expect(notArrived(new Error("No encoder for this size"))).toBe(false);
  });
});
