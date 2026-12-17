import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from "vitest";
import { render, fireEvent, act, cleanup, waitFor, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { StrictMode, useState } from "react";
import {
  SidePanel,
  BottomSheet,
  ResponsivePanel,
  PanelViews,
  PanelBackHost,
  sidePanelVariants,
  bottomSheetVariants,
  panelViewVariants,
  scrimVariants,
  shouldDismiss,
} from "@/components/ui/Sheet";
import { useMediaQuery, useIsDesktop, LG_QUERY, __resetMediaQueries } from "@/lib/useMediaQuery";
import { DUR, SPRING } from "@/lib/motion";
import { useDialog } from "@/lib/useDialog";

/**
 * The panel primitives (docs/redesign.md §4.5, §6, §7.1 W1-4): Escape and
 * Back close a panel, focus goes back to what opened it, the reduced forms
 * are opacity-only, and inside a panel Back pops a pushed view before it
 * closes anything.
 */

/* ── a live matchMedia: the lg breakpoint and reduced motion, flippable ── */

const media = { desktop: false, reduce: false };
type Fake = { query: string; listeners: Set<(e: { matches: boolean }) => void>; mql: MediaQueryList };
let lists: Fake[] = [];

function evaluate(query: string): boolean {
  if (query.includes("min-width: 1024px")) return media.desktop;
  if (query.includes("prefers-reduced-motion")) return media.reduce;
  return false;
}

function installMatchMedia() {
  lists = [];
  window.matchMedia = vi.fn((query: string) => {
    const listeners = new Set<(e: { matches: boolean }) => void>();
    const mql = {
      get matches() {
        return evaluate(query);
      },
      media: query,
      onchange: null,
      addListener: (fn: (e: { matches: boolean }) => void) => listeners.add(fn),
      removeListener: (fn: (e: { matches: boolean }) => void) => listeners.delete(fn),
      addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.delete(fn),
      dispatchEvent: () => false,
    } as unknown as MediaQueryList;
    lists.push({ query, listeners, mql });
    return mql;
  }) as unknown as typeof window.matchMedia;
}

function flip(key: keyof typeof media, value: boolean) {
  media[key] = value;
  act(() => {
    lists.forEach((l) => l.listeners.forEach((fn) => fn({ matches: l.mql.matches })));
  });
}

const original = window.matchMedia;
const originalScrollTo = window.scrollTo;

/** jsdom gives every element a zero box; useDialog skips invisible controls. */
const originalRect = HTMLElement.prototype.getBoundingClientRect;

beforeAll(() => {
  // Before anything renders: Motion reads its reduced-motion global once.
  installMatchMedia();
  // useScrollLock restores the offset; jsdom doesn't implement scrolling.
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ width: 40, height: 40, top: 0, left: 0, right: 40, bottom: 40, x: 0, y: 0 }),
  });
});

afterAll(() => {
  window.matchMedia = original;
  window.scrollTo = originalScrollTo;
  Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
    configurable: true,
    value: originalRect,
  });
});

beforeEach(() => {
  flip("desktop", false);
  flip("reduce", false);
  __resetMediaQueries();
});

/** A history traversal (ours or a cleanup's) is asynchronous in jsdom too. */
const settle = () => new Promise((r) => setTimeout(r, 30));
/** useDialog focuses on the next frame. */
const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

afterEach(async () => {
  cleanup();
  // Let the history.back() a closing panel issues land before the next test.
  await settle();
  document.documentElement.removeAttribute("data-scroll-locked");
});

const overlayState = () =>
  (window.history.state as { pulsarOverlay?: number } | null)?.pulsarOverlay ?? null;

/** dialog → its slide (Motion's transform) → its layer (z rung, `.ride-bar`). */
function shellOf(dialog: HTMLElement) {
  const slide = dialog.parentElement as HTMLElement;
  const layer = slide.parentElement as HTMLElement;
  expect(slide.hasAttribute("data-panel-slide")).toBe(true);
  expect(layer.hasAttribute("data-panel-layer")).toBe(true);
  return { slide, layer };
}

/* ── variants ─────────────────────────────────────────────────── */

const TRAVEL_KEYS = ["transform", "x", "y", "scale", "translateX", "translateY"];

function resolve(v: unknown, custom: unknown): Record<string, unknown> {
  return (typeof v === "function" ? (v as (c: unknown) => Record<string, unknown>)(custom) : v) as Record<
    string,
    unknown
  >;
}

describe("variants", () => {
  it("SidePanel slides the whole transform string on SPRING, from its own side", () => {
    const right = sidePanelVariants(false, "right");
    expect(right.hidden).toEqual({ transform: "translateX(100%)" });
    expect(right.show).toEqual({ transform: "translateX(0%)", transition: SPRING });
    expect(right.exit).toEqual({ transform: "translateX(100%)", transition: SPRING });
    const left = sidePanelVariants(false, "left");
    expect(left.hidden).toEqual({ transform: "translateX(-100%)" });
    expect(left.exit).toEqual({ transform: "translateX(-100%)", transition: SPRING });
  });

  it("BottomSheet rises as one transform string on SPRING", () => {
    const v = bottomSheetVariants(false);
    expect(v.hidden).toEqual({ transform: "translateY(100%)" });
    expect(v.show).toEqual({ transform: "translateY(0%)", transition: SPRING });
    expect(v.exit).toEqual({ transform: "translateY(100%)", transition: SPRING });
  });

  it("PanelViews pushes ±24 px with opacity, and the leaving view takes the latest direction", () => {
    const v = panelViewVariants(false, 1);
    expect(resolve(v.hidden, 1)).toMatchObject({ opacity: 0, transform: "translateX(24px)" });
    expect(resolve(v.exit, 1)).toMatchObject({ opacity: 0, transform: "translateX(-24px)" });
    expect(resolve(v.hidden, -1)).toMatchObject({ opacity: 0, transform: "translateX(-24px)" });
    expect(resolve(v.exit, -1)).toMatchObject({ opacity: 0, transform: "translateX(24px)" });
    // A jump crossfades in place.
    expect(resolve(v.hidden, 0)).toMatchObject({ transform: "translateX(0px)" });
    expect(resolve(v.exit, 0)).toMatchObject({ transform: "translateX(0px)" });
    expect(v.show).toMatchObject({ opacity: 1, transform: "translateX(0px)" });
  });

  it.each([
    ["SidePanel right", sidePanelVariants(true, "right")],
    ["SidePanel left", sidePanelVariants(true, "left")],
    ["BottomSheet", bottomSheetVariants(true)],
    ["PanelViews push", panelViewVariants(true, 1)],
    ["PanelViews pop", panelViewVariants(true, -1)],
    ["scrim", scrimVariants(true)],
  ])("under reduce, %s is opacity-only at DUR.instant", (_name, v) => {
    for (const state of ["hidden", "show", "exit"] as const) {
      for (const custom of [1, -1, 0]) {
        const target = resolve(v[state], custom);
        expect(target).toBeDefined();
        const keys = Object.keys(target).filter((k) => k !== "transition");
        expect(keys).toEqual(["opacity"]);
        for (const k of TRAVEL_KEYS) expect(target).not.toHaveProperty(k);
      }
    }
    expect(resolve(v.show, 1).transition).toEqual({ duration: DUR.instant });
    expect(resolve(v.exit, 1).transition).toEqual({ duration: DUR.instant });
  });
});

/* ── drag to dismiss ──────────────────────────────────────────── */

describe("shouldDismiss: offset + v·0.25 s past 35% of the height", () => {
  it("commits just past the line, not on it", () => {
    expect(shouldDismiss(210, 0, 600)).toBe(false); // exactly 35%
    expect(shouldDismiss(211, 0, 600)).toBe(true);
  });
  it("a short fast flick commits", () => {
    expect(shouldDismiss(40, 800, 600)).toBe(true); // 40 + 200 = 240 > 210
  });
  it("a long drag that is pulled back up springs back", () => {
    expect(shouldDismiss(200, -200, 600)).toBe(false); // 200 − 50 = 150
  });
  it("never commits upward, at rest, or without a measured height", () => {
    expect(shouldDismiss(-50, 2000, 600)).toBe(false);
    expect(shouldDismiss(0, 0, 600)).toBe(false);
    expect(shouldDismiss(300, 0, 0)).toBe(false);
  });
});

/* ── open / close wiring ──────────────────────────────────────── */

type Kind = "side" | "sheet" | "responsive";

function Opener({ kind, onClose }: { kind: Kind; onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  const close = () => {
    onClose?.();
    setOpen(false);
  };
  const body = (
    <>
      <button>first control</button>
      <button>second control</button>
    </>
  );
  return (
    <>
      <button onClick={() => setOpen(true)}>open panel</button>
      {kind === "side" && (
        <SidePanel open={open} onClose={close} label="Crate" side="right" width="50vw">
          {body}
        </SidePanel>
      )}
      {kind === "sheet" && (
        <BottomSheet open={open} onClose={close} label="Crate">
          {body}
        </BottomSheet>
      )}
      {kind === "responsive" && (
        <ResponsivePanel open={open} onClose={close} label="Crate">
          {body}
        </ResponsivePanel>
      )}
    </>
  );
}

async function openFrom(kind: Kind) {
  const onClose = vi.fn();
  render(<Opener kind={kind} onClose={onClose} />);
  const opener = screen.getByText("open panel");
  opener.focus();
  fireEvent.click(opener);
  await frame();
  return { onClose, opener, dialog: screen.getByRole("dialog", { name: "Crate" }) };
}

describe.each<[Kind, boolean]>([
  ["side", true],
  ["sheet", false],
  ["responsive", true],
  ["responsive", false],
])("%s (desktop: %s)", (kind, desktop) => {
  beforeEach(() => flip("desktop", desktop));

  it("moves focus in, and Escape closes it and gives focus back", async () => {
    const { onClose, opener, dialog } = await openFrom(kind);
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 2000 });
  });

  it("Back closes it, and leaves no history entry behind", async () => {
    const before = overlayState();
    const { onClose, opener } = await openFrom(kind);
    expect(overlayState()).not.toBe(before);
    act(() => window.history.back());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(document.activeElement).toBe(opener);
    await settle();
    expect(overlayState()).toBe(before);
  });

  it("is a labelled dialog with no blur, on the z ladder, ending at the bar's top", async () => {
    const { dialog } = await openFrom(kind);
    const html = document.body.innerHTML;
    expect(html).not.toMatch(/blur/);
    const { slide, layer } = shellOf(dialog);
    expect(layer.className).toMatch(/\bz-panel\b/);
    // `.ride-bar`'s transform would be wiped by Motion's on an animated element.
    for (const el of [slide, dialog]) expect(el.className).not.toMatch(/\bride-bar\b/);
    const shell = dialog.getAttribute("data-panel");
    if (shell === "side") {
      expect(dialog.getAttribute("aria-modal")).toBe("false");
      // A column from under the navbar to the bar's top. The top never moves,
      // so the column doesn't ride; a skirt below the bar fills under it.
      expect(slide.style.bottom).toBe("var(--player-h, 0px)");
      expect(slide.style.top).toBe("3.5rem");
      expect(layer.className).not.toMatch(/\bride-bar\b/);
      const skirt = document.querySelector<HTMLElement>("[data-panel-skirt]");
      expect(skirt?.className).toMatch(/\bz-chrome\b/);
      expect(skirt?.className).toMatch(/\bbottom-0\b/);
      expect(skirt?.style.height).toBe("var(--player-h, 0px)");
      expect(document.documentElement.hasAttribute("data-scroll-locked")).toBe(false);
      expect(document.querySelector("[data-panel-scrim]")).toBeNull();
    } else {
      // The sheet sits on its layer's bottom and the layer rides the bar, so
      // when the bar arrives under an open sheet the sheet glides up with it.
      expect(layer.className).toMatch(/\bride-bar\b/);
      // On the bar's own curve (SPRING, §5.7), not DUR.base EASE.out, which leads it.
      expect(layer.className).toMatch(/\bduration-spring\b/);
      expect(layer.className).toMatch(/\bease-spring\b/);
      // Its bottom edge is the bar's top: the sheet rises from behind the bar, never over it.
      expect(layer.className).toMatch(/\boverflow-clip\b/);
      expect(slide.className).toMatch(/\bbottom-0\b/);
      expect(slide.style.bottom).toBe("");
      expect(dialog.getAttribute("aria-modal")).toBe("true");
      expect(document.documentElement.hasAttribute("data-scroll-locked")).toBe(true);
      expect(document.querySelector("[data-panel-skirt]")).toBeNull();
      const scrim = document.querySelector<HTMLElement>("[data-panel-scrim]")!;
      expect(scrim.className).toMatch(/bg-deck\/60/);
      expect(scrim.className).toMatch(/\bz-panel\b/);
      // The scrim's edge rides the bar too; Motion writes only its opacity.
      expect(scrim.className).toMatch(/\bride-bar\b/);
      expect(scrim.className).toMatch(/\bease-spring\b/);
      await waitFor(() => expect(scrim.style.opacity).toBe("1"), { timeout: 2000 });
      expect(scrim.style.transform).toBe("");
    }
  });

  it("clips without being a scroll container, so focusing in mid-entrance can't scroll the slide to rest", async () => {
    // Measured in Chromium with `overflow-hidden` here: useDialog's focus one
    // frame in scrolled the layer by the slide's remaining travel (467 px on
    // a phone, 539 px at 1280), so the panel jumped to rest and the
    // compositor's frames overshot past it over bare page.
    const { dialog } = await openFrom(kind);
    const { layer } = shellOf(dialog);
    expect(layer.className).toMatch(/\boverflow-clip\b/);
    expect(layer.className).not.toMatch(/\boverflow-(hidden|auto|scroll)\b/);
  });

  it("leaves nothing in <body> once it has closed", async () => {
    await openFrom(kind);
    expect(document.querySelector("[data-panel-layer]")).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(document.querySelector("[data-panel-layer]")).toBeNull(), { timeout: 2000 });
    await waitFor(() => expect(document.querySelector("[data-panel-scrim], [data-panel-skirt]")).toBeNull(), {
      timeout: 2000,
    });
  });
});

describe("a panel open on its first render (a deep link)", () => {
  it.each([true, false])("still takes focus and traps Tab (desktop: %s)", async (desktop) => {
    flip("desktop", desktop);
    (document.activeElement as HTMLElement | null)?.blur();
    render(
      <ResponsivePanel open onClose={() => {}} label="Samples">
        <button>first control</button>
        <button>last control</button>
      </ResponsivePanel>
    );
    await frame();
    await frame();
    expect(document.activeElement).toBe(screen.getByText("first control"));
    if (!desktop) {
      screen.getByText("last control").focus();
      fireEvent.keyDown(document, { key: "Tab" });
      expect(document.activeElement).toBe(screen.getByText("first control"));
    }
  });
});

describe("BottomSheet options", () => {
  it("coverBar sits on the screen's bottom at z-modal; stack layers at z-modal above the bar", () => {
    render(
      <>
        <BottomSheet open onClose={() => {}} label="Selector" coverBar>
          <p>s</p>
        </BottomSheet>
        <BottomSheet open onClose={() => {}} label="Export" stack>
          <p>e</p>
        </BottomSheet>
      </>
    );
    // Over the bar: on the screen's bottom, and neither it nor its scrim rides.
    const cover = shellOf(screen.getByRole("dialog", { name: "Selector" }));
    expect(cover.layer.className).toMatch(/\bz-modal\b/);
    expect(cover.layer.className).not.toMatch(/\bride-bar\b/);
    expect(cover.slide.className).toMatch(/\bbottom-0\b/);
    const coverScrim = screen.getByLabelText("Close Selector");
    expect(coverScrim.className).toMatch(/\bz-modal\b/);
    expect(coverScrim.className).not.toMatch(/\bride-bar\b/);
    // Stacked over another panel, still above the bar: z-modal, riding it.
    const stacked = shellOf(screen.getByRole("dialog", { name: "Export" }));
    expect(stacked.layer.className).toMatch(/\bz-modal\b/);
    expect(stacked.layer.className).toMatch(/\bride-bar\b/);
    expect(screen.getByLabelText("Close Export").className).toMatch(/\bride-bar\b/);
  });

  it("has a grab handle only with drag-to-dismiss", () => {
    const { rerender } = render(
      <BottomSheet open onClose={() => {}} label="Crate">
        <p>c</p>
      </BottomSheet>
    );
    expect(screen.getByRole("dialog").querySelector("[data-sheet-drag]")).not.toBeNull();
    rerender(
      <BottomSheet open onClose={() => {}} label="Crate" dragToDismiss={false}>
        <p>c</p>
      </BottomSheet>
    );
    expect(screen.getByRole("dialog").querySelector("[data-sheet-drag]")).toBeNull();
  });

  it("the scrim closes it", () => {
    const onClose = vi.fn();
    render(
      <BottomSheet open onClose={onClose} label="Crate">
        <p>c</p>
      </BottomSheet>
    );
    fireEvent.click(screen.getByLabelText("Close Crate"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("reduced motion, rendered", () => {
  it("a panel arrives by opacity alone: no transform is ever written", async () => {
    flip("reduce", true);
    flip("desktop", true);
    render(
      <SidePanel open onClose={() => {}} label="Album">
        <p>a</p>
      </SidePanel>
    );
    const dialog = screen.getByRole("dialog");
    const { slide } = shellOf(dialog);
    expect(slide.style.transform).toBe("");
    expect(slide.style.opacity).toBe("0");
    await waitFor(() => expect(slide.style.opacity).toBe("1"), { timeout: 2000 });
    expect(slide.style.transform).toBe("");
    // The dialog itself only ever holds the (resting) drag `y`.
    expect(dialog.style.transform).toMatch(/^(none)?$/);
  });

  it("without reduce, the panel starts off its edge as a whole transform", () => {
    flip("desktop", true);
    render(
      <SidePanel open onClose={() => {}} label="Album">
        <p>a</p>
      </SidePanel>
    );
    expect(shellOf(screen.getByRole("dialog")).slide.style.transform).toBe("translateX(100%)");
  });

  it("a sheet under reduce writes no transform on its slide element", () => {
    flip("reduce", true);
    render(
      <BottomSheet open onClose={() => {}} label="Crate">
        <p>c</p>
      </BottomSheet>
    );
    const slide = screen.getByRole("dialog").parentElement as HTMLElement;
    expect(slide.style.transform).toBe("");
    expect(slide.style.opacity).toBe("0");
  });
});

/* ── ResponsivePanel ──────────────────────────────────────────── */

describe("ResponsivePanel", () => {
  it("is a side panel at lg and a bottom sheet below, and swaps live without closing", async () => {
    flip("desktop", true);
    const onClose = vi.fn();
    render(
      <ResponsivePanel open onClose={onClose} label="Samples" width="44vw">
        <p>body</p>
      </ResponsivePanel>
    );
    expect(screen.getByRole("dialog").getAttribute("data-panel")).toBe("side");
    // (jsdom's style parser drops min(); the real lg Samples width is min(44vw,560px))
    expect(shellOf(screen.getByRole("dialog")).slide.style.width).toBe("44vw");
    const entries = window.history.length;
    flip("desktop", false);
    expect(screen.getByRole("dialog").getAttribute("data-panel")).toBe("sheet");
    flip("desktop", true);
    expect(screen.getByRole("dialog").getAttribute("data-panel")).toBe("side");
    expect(onClose).not.toHaveBeenCalled();
    expect(window.history.length).toBe(entries);
  });
});

/* ── ResponsivePanel across the breakpoint, open ──────────────────
   A tablet rotating (820 → 1180) or a window resized across 1024 px. */

function Counter() {
  const [n, setN] = useState(0);
  return <button onClick={() => setN(n + 1)}>count {n}</button>;
}

function Album({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>open album</button>
      <ResponsivePanel
        open={open}
        onClose={() => {
          onClose?.();
          setOpen(false);
        }}
        label="Album"
      >
        <Counter />
        <input aria-label="draft" defaultValue="" />
        <ul data-testid="tracks">
          <li>one</li>
        </ul>
      </ResponsivePanel>
    </>
  );
}

async function openAlbum() {
  render(<Album />);
  const opener = screen.getByText("open album");
  opener.focus();
  fireEvent.click(opener);
  await frame();
  await frame();
  return { opener, dialog: screen.getByRole("dialog", { name: "Album" }) };
}

/** Every transform the slide is given while `run` happens and for a few frames after. */
async function transformsDuring(slide: HTMLElement, run: () => void) {
  const seen: string[] = [slide.style.transform];
  const mo = new MutationObserver(() => {
    if (seen.at(-1) !== slide.style.transform) seen.push(slide.style.transform);
  });
  mo.observe(slide, { attributes: true, attributeFilter: ["style"] });
  run();
  for (let i = 0; i < 6; i++) await frame();
  mo.disconnect();
  return seen;
}

describe.each<[string, boolean]>([
  ["side → sheet", true],
  ["sheet → side", false],
])("ResponsivePanel crossing lg while open (%s)", (_name, startDesktop) => {
  beforeEach(() => flip("desktop", startDesktop));
  const to = startDesktop ? "sheet" : "side";

  it("keeps the children: the same dialog, their state, an input's draft and focus", async () => {
    const { dialog } = await openAlbum();
    fireEvent.click(screen.getByText("count 0"));
    fireEvent.click(screen.getByText("count 1"));
    const draft = screen.getByLabelText("draft") as HTMLInputElement;
    draft.value = "half-typed";
    draft.focus();
    const list = screen.getByTestId("tracks");

    flip("desktop", !startDesktop);

    const now = screen.getByRole("dialog", { name: "Album" });
    expect(now.getAttribute("data-panel")).toBe(to);
    expect(now).toBe(dialog);
    expect(screen.getByText("count 2")).toBeTruthy();
    expect(screen.getByLabelText("draft")).toBe(draft);
    expect(draft.value).toBe("half-typed");
    // The same list element, so its scroll position is kept with it.
    expect(screen.getByTestId("tracks")).toBe(list);
    await frame();
    expect(document.activeElement).toBe(draft);
  });

  it("takes the new shell in place: the entrance doesn't play again", async () => {
    const { dialog } = await openAlbum();
    const { slide } = shellOf(dialog);
    await waitFor(() => expect(slide.style.transform).toBe(startDesktop ? "translateX(0%)" : "translateY(0%)"), {
      timeout: 2000,
    });

    const seen = await transformsDuring(slide, () => flip("desktop", !startDesktop));

    expect(shellOf(dialog).slide).toBe(slide);
    expect(seen.at(-1)).toBe(to === "sheet" ? "translateY(0%)" : "translateX(0%)");
    // Never off its edge, and nothing in between: one step to the new rest.
    expect(seen.filter((t) => /100%/.test(t))).toEqual([]);
    expect(seen.length).toBeLessThanOrEqual(2);
    // A scrim the new shell adds is just there; it doesn't fade in.
    if (to === "sheet") expect(screen.getByLabelText("Close Album").style.opacity).toBe("1");
  });

  it("gives focus back to the opener when it closes after the change", async () => {
    const { opener } = await openAlbum();
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    flip("desktop", !startDesktop);
    await frame();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.activeElement).toBe(opener);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 2000 });
    expect(document.activeElement).toBe(opener);
  });

  it("enters as usual the next time it opens", async () => {
    await openAlbum();
    flip("desktop", !startDesktop);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 2000 });
    fireEvent.click(screen.getByText("open album"));
    const { slide } = shellOf(screen.getByRole("dialog"));
    expect(slide.style.transform).toBe(to === "sheet" ? "translateY(100%)" : "translateX(100%)");
  });
});

/* ── PanelViews ───────────────────────────────────────────────── */

function Views({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(true);
  const [view, setView] = useState<"list" | "detail">("list");
  const [dir, setDir] = useState<1 | -1>(1);
  return (
    <>
      <button onClick={() => setOpen(false)}>outside close</button>
      <ResponsivePanel
        open={open}
        onClose={() => {
          onClose();
          setOpen(false);
        }}
        label="Samples"
      >
        <PanelViews
          viewKey={view}
          dir={dir}
          onBack={
            view === "detail"
              ? () => {
                  setDir(-1);
                  setView("list");
                }
              : undefined
          }
        >
          {view === "list" ? (
            <button
              onClick={() => {
                setDir(1);
                setView("detail");
              }}
            >
              Open breakdown
            </button>
          ) : (
            <p>Breakdown</p>
          )}
        </PanelViews>
      </ResponsivePanel>
    </>
  );
}

const visibleView = () =>
  [...document.querySelectorAll<HTMLElement>("[data-view]")].filter((el) => !el.hasAttribute("inert"));

describe.each([true, false])("PanelViews (desktop: %s)", (desktop) => {
  beforeEach(() => flip("desktop", desktop));

  it("Escape pops the view before it closes the panel", async () => {
    const onClose = vi.fn();
    render(<Views onClose={onClose} />);
    await frame();
    const push = screen.getByText("Open breakdown");
    push.focus();
    fireEvent.click(push);
    expect(screen.getByText("Breakdown")).toBeTruthy();
    // Focus followed the push into the new view.
    expect((document.activeElement as HTMLElement).dataset.view).toBe("detail");
    // The views' cell clips the arriving view's 24 px but can't be scrolled by focus.
    const cell = document.querySelector("[data-view]")!.parentElement as HTMLElement;
    expect(cell.className).toMatch(/\boverflow-clip\b/);
    expect(cell.className).not.toMatch(/\boverflow-hidden\b/);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(visibleView().map((el) => el.dataset.view)).toEqual(["list"]);
    expect(screen.getByRole("dialog", { name: "Samples" })).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Back pops the view, re-arms the panel's entry, and the next Back closes it", async () => {
    const before = overlayState();
    const onClose = vi.fn();
    render(<Views onClose={onClose} />);
    await frame();
    fireEvent.click(screen.getByText("Open breakdown"));

    act(() => window.history.back());
    await waitFor(() => expect(visibleView().map((el) => el.dataset.view)).toEqual(["list"]));
    expect(onClose).not.toHaveBeenCalled();
    // The Back used the panel's entry up; it holds a fresh one.
    await settle();
    expect(overlayState()).not.toBe(before);

    act(() => window.history.back());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    await settle();
    expect(overlayState()).toBe(before);
  });

  it("closing the panel with a view pushed leaves no stale history entry", async () => {
    const before = overlayState();
    const onClose = vi.fn();
    render(<Views onClose={onClose} />);
    await frame();
    fireEvent.click(screen.getByText("Open breakdown"));
    fireEvent.click(screen.getByText("outside close"));
    await settle();
    expect(overlayState()).toBe(before);
  });
});

describe("PanelViews under StrictMode", () => {
  // StrictMode's extra effect cycle has useBackClose push, take back
  // (history.back(), counted as its own) and push again; in jsdom that
  // counted popstate can go undelivered, leaving the module's count raised
  // so the next test's real Back would be swallowed. With every overlay gone
  // the stack is empty, so a synthetic popstate only spends that count.
  afterEach(async () => {
    cleanup();
    await settle();
    for (let i = 0; i < 4; i++) window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  });

  it("doesn't read the second mount effect as a navigation, and still pops before closing", async () => {
    const onClose = vi.fn();
    (document.activeElement as HTMLElement | null)?.blur();
    render(
      <StrictMode>
        <Views onClose={onClose} />
      </StrictMode>
    );
    // Focus went to the panel's first control (useDialog), not to the view container.
    await frame();
    await frame();
    expect(document.activeElement).toBe(screen.getByText("Open breakdown"));
    fireEvent.click(screen.getByText("Open breakdown"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(visibleView().map((el) => el.dataset.view)).toEqual(["list"]);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("PanelViews under reduce", () => {
  it("swaps views by opacity alone", () => {
    flip("reduce", true);
    render(<Views onClose={() => {}} />);
    fireEvent.click(screen.getByText("Open breakdown"));
    const arriving = visibleView()[0];
    expect(arriving.dataset.view).toBe("detail");
    expect(arriving.style.transform).toBe("");
    expect(arriving.style.opacity).toBe("0");
  });
});

/* ── PanelBackHost: PanelViews in a modal that isn't a panel ──────
   The Selector's desktop modal (§4.8): `sheet()` variants, its own
   useDialog, and a chooser → chat push. */

function SelectorModal({ onClose }: { onClose: () => void }) {
  const ref = useDialog<HTMLDivElement>(true, { modal: true });
  const [view, setView] = useState<"chooser" | "chat">("chooser");
  return (
    <PanelBackHost onClose={onClose}>
      <div role="dialog" aria-label="Selector" ref={ref}>
        <button onClick={onClose}>close selector</button>
        <PanelViews
          viewKey={view}
          dir={view === "chat" ? 1 : -1}
          onBack={view === "chat" ? () => setView("chooser") : undefined}
        >
          {view === "chooser" ? <button onClick={() => setView("chat")}>Start chat</button> : <p>chat</p>}
        </PanelViews>
      </div>
    </PanelBackHost>
  );
}

function SelectorHost({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>open selector</button>
      {open && (
        <SelectorModal
          onClose={() => {
            onClose();
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

describe("PanelBackHost", () => {
  async function openChat(onClose = vi.fn()) {
    render(<SelectorHost onClose={onClose} />);
    fireEvent.click(screen.getByText("open selector"));
    await settle();
    fireEvent.click(screen.getByText("Start chat"));
    await settle();
    return onClose;
  }

  it("closing the modal with a view pushed leaves history as it was before it opened", async () => {
    const before = overlayState();
    await openChat();
    // One entry for the modal and its views together.
    expect(overlayState()).not.toBe(before);
    fireEvent.click(screen.getByText("close selector"));
    await settle();
    await settle();
    expect(overlayState()).toBe(before);
  });

  it("Escape pops the view, then closes the modal", async () => {
    const onClose = await openChat();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(visibleView().map((el) => el.dataset.view)).toEqual(["chooser"]);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Back pops the view, re-arms, and the next Back closes it with nothing left behind", async () => {
    const before = overlayState();
    const onClose = await openChat();
    act(() => window.history.back());
    await waitFor(() => expect(visibleView().map((el) => el.dataset.view)).toEqual(["chooser"]));
    expect(onClose).not.toHaveBeenCalled();
    await settle();
    expect(overlayState()).not.toBe(before);
    act(() => window.history.back());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    await settle();
    expect(overlayState()).toBe(before);
  });
});

/* ── useMediaQuery ────────────────────────────────────────────── */

describe("useMediaQuery", () => {
  it("shares one MediaQueryList and one listener between every hook on a query", () => {
    __resetMediaQueries();
    const calls = () => (window.matchMedia as unknown as ReturnType<typeof vi.fn>).mock.calls;
    const startCalls = calls().length;
    function Probe() {
      return <span>{useIsDesktop() ? "desk" : "phone"}</span>;
    }
    render(
      <div>
        {Array.from({ length: 30 }, (_, i) => (
          <Probe key={i} />
        ))}
      </div>
    );
    const made = calls().slice(startCalls).filter(([q]) => q === LG_QUERY);
    expect(made).toHaveLength(1);
    const list = lists.filter((l) => l.query === LG_QUERY).at(-1)!;
    expect(list.listeners.size).toBe(1);
    expect(screen.getAllByText("phone")).toHaveLength(30);

    flip("desktop", true);
    expect(screen.getAllByText("desk")).toHaveLength(30);

    cleanup();
    expect(list.listeners.size).toBe(0);
  });

  it("is false on the server, whatever the viewport", () => {
    media.desktop = true;
    function Probe() {
      return <span>{useMediaQuery(LG_QUERY) ? "desk" : "phone"}</span>;
    }
    expect(renderToString(<Probe />)).toContain("phone");
  });
});
