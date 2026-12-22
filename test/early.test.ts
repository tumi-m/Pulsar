import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { answered, EARLY_MS, EARLY_SCRIPT } from "@/lib/early";

const heard = vi.fn();
const el = (id: string) => document.getElementById(id) as HTMLButtonElement;
const press = (id: string) => el(id).querySelector("span")!.click();
/** What React taking a button on does: its presses are noted, and handled. */
const live = (id: string) =>
  el(id).addEventListener("click", () => {
    answered();
    heard(id);
  });

beforeAll(() => {
  new Function(EARLY_SCRIPT)();
});
beforeEach(() => {
  vi.useFakeTimers();
  heard.mockReset();
  document.body.innerHTML = `<nav><button id="menu"><span>Menu</span></button></nav><main><button id="play"><span>Play</span></button><button id="crate"><span>Crate</span></button><form><button id="send"><span>Send</span></button></form></main><button id="outside"><span>Outside</span></button>`;
});
afterEach(() => {
  vi.advanceTimersByTime(EARLY_MS * 2);
  vi.useRealTimers();
});

describe("a press before the page is live", () => {
  it.each(["play", "menu"])("on %s counts once it is, and only once", (id) => {
    press(id);
    vi.advanceTimersByTime(900);
    live(id);
    vi.advanceTimersByTime(5000);
    expect(heard.mock.calls).toEqual([[id]]);
  });

  it("is only the last of several", () => {
    press("play");
    vi.advanceTimersByTime(200);
    press("crate");
    live("play");
    live("crate");
    vi.advanceTimersByTime(1000);
    expect(heard.mock.calls).toEqual([["crate"]]);
  });

  it("is not made again when it was answered", () => {
    live("play");
    press("play");
    vi.advanceTimersByTime(1000);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("is dropped when something live is pressed instead", () => {
    press("play");
    vi.advanceTimersByTime(200);
    live("crate");
    press("crate");
    live("play");
    vi.advanceTimersByTime(1000);
    expect(heard.mock.calls).toEqual([["crate"]]);
  });

  it("never sends a form, and leaves what is outside the page alone", () => {
    const sent = vi.fn((e: Event) => e.preventDefault());
    el("send").addEventListener("click", sent);
    const out = vi.fn();
    el("outside").addEventListener("click", out);
    press("send");
    vi.advanceTimersByTime(1000);
    press("outside");
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(out).toHaveBeenCalledTimes(1);
  });

  it("is given up when it is too old, or its button has gone or gone out", () => {
    press("play");
    vi.advanceTimersByTime(EARLY_MS + 500);
    live("play");
    vi.advanceTimersByTime(1000);
    press("crate");
    const crate = el("crate");
    crate.remove();
    crate.addEventListener("click", () => heard("gone"));
    vi.advanceTimersByTime(1000);
    press("menu");
    live("menu");
    el("menu").disabled = true;
    vi.advanceTimersByTime(1000);
    expect(heard).not.toHaveBeenCalled();
  });
});
