import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup, within, waitFor } from "@testing-library/react";
import type { Release } from "@/lib/types";
import type { PlayerState, QueueInfo } from "@/components/player/PlayerProvider";

/**
 * The transport keys and the title block (docs/redesign.md §5.4, §5.7, §5.10).
 *
 * The player is mocked so each state can be set directly; the provider's own
 * next/previous rules are covered by test/queue.test.ts and
 * test/player-retry.test.tsx, and the whole thing end to end by
 * test/e2e/transport.spec.ts.
 */

const rel = (id: string): Release =>
  ({
    id,
    artist: `Artist ${id}`,
    title: `Title ${id}`,
    type: "album",
    artwork_url: "",
    release_date: "2026-01-01",
    genre: null,
  }) as unknown as Release;

const info = (o: Partial<QueueInfo> = {}): QueueInfo => ({
  source: "grid",
  label: "LATEST",
  pos: 3,
  len: 12,
  canNext: true,
  canPrev: true,
  upNext: rel("b"),
  ...o,
});

const base: PlayerState = {
  current: rel("a"),
  playing: true,
  loading: false,
  hasAudio: true,
  shuffle: false,
  error: null,
  mode: "cont",
  queue: info(),
  lastMove: "jump",
  moveSeq: 1,
  skipNote: null,
    service: null,
};

let state: PlayerState = base;
const actions = {
  play: vi.fn(),
  playDirect: vi.fn(),
  playFrom: vi.fn(),
  next: vi.fn(),
  previous: vi.fn(),
  toggle: vi.fn(),
  stop: vi.fn(),
  seek: vi.fn(),
  toggleShuffle: vi.fn(),
  setMode: vi.fn(),
  playNext: vi.fn(() => "next" as const),
  coming: vi.fn(() => ({ list: [{ release: rel("b"), queue: null, forward: 1, asked: false }], more: 0, pick: false })),
  skipTo: vi.fn(),
  dropNext: vi.fn(),
  setContextProvider: vi.fn(),
  setShufflePool: vi.fn(),
  setNextProvider: vi.fn(),
  ensureGraph: vi.fn(() => null),
  getAnalyser: vi.fn(() => null),
  getSound: vi.fn(() => ({ url: null, at: 0, running: false, lag: 0 })),
};

vi.mock("@/components/player/PlayerProvider", () => ({
  usePlayerState: () => state,
  usePlayerActions: () => actions,
  usePlayer: () => ({ ...actions, ...state }),
  useTransport: () => ({ progress: 0.4, elapsed: 12, duration: 30 }),
}));
// The bar's heavy neighbours: the visualiser panel and the lazy Rive glass.
vi.mock("@/components/Visualizer", () => ({
  Visualizer: ({ release }: { release: Release | null }) =>
    release ? <div data-testid="visualizer">{release.title}</div> : null,
}));
vi.mock("@/components/RiveDeck", () => ({ RiveDeck: () => null }));
// The level meter draws on a canvas: just say where it went and how wide.
vi.mock("@/components/player/LevelMeter", () => ({
  LevelMeter: ({ bars }: { bars?: number }) => <i data-testid="meter" data-bars={bars} />,
}));
vi.mock("@/lib/sfx", () => ({ playSfx: vi.fn() }));
// The real Visualizer's canvas: just say which record and mode it was handed.
vi.mock("@/components/VisualCanvas", () => ({
  VISUAL_MODES: [
    { id: "video", label: "Video" },
    { id: "bars", label: "Bars" },
  ],
  VisualCanvas: ({ release, mode }: { release: Release | null; mode: string }) => (
    <div data-testid="canvas">
      {release?.title}|{mode}
    </div>
  ),
}));

import { TransportKeys, type TransportVariant } from "@/components/player/TransportKeys";
import { heard } from "@/lib/heard";
import { NowPlayingTitle, announcementFor, swapDirFor } from "@/components/player/NowPlayingTitle";
import { NowPlayingBar } from "@/components/player/NowPlayingBar";
import { MiniPlayer } from "@/components/player/MiniPlayer";

const VARIANTS: TransportVariant[] = ["bar", "barPhone", "mini"];

/** A matchMedia whose width queries answer for `width`. */
function viewport(width: number) {
  window.matchMedia = ((query: string) => {
    const m = /min-width:\s*(\d+)px/.exec(query);
    const matches = m ? width >= Number(m[1]) : false;
    return {
      matches,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    };
  }) as typeof window.matchMedia;
}
const realMatchMedia = window.matchMedia;

beforeEach(() => {
  state = { ...base, queue: info() };
  Object.values(actions).forEach((fn) => fn.mockClear());
});

afterEach(async () => {
  cleanup();
  window.matchMedia = realMatchMedia;
  document.documentElement.removeAttribute("data-show-in-grid");
  const { __resetMediaQueries } = await import("@/lib/useMediaQuery");
  __resetMediaQueries();
});

/** Let Motion finish an exit (the menu's fadeUp) and its onExitComplete run. */
const settleExit = () => act(() => new Promise<void>((r) => setTimeout(r, 400)));

const keys = () => ({
  prev: screen.getByRole("button", { name: "Previous track" }),
  main: screen.getByRole("button", { name: /^(Play|Pause|Retry|Cancel)/ }),
  next: screen.getByRole("button", { name: "Next track" }),
});

describe("TransportKeys", () => {
  it.each(VARIANTS)("%s: all three keys are always rendered, whatever the state", (variant) => {
    const states: PlayerState[] = [
      base,
      { ...base, queue: info({ canNext: false, upNext: null }) },
      { ...base, current: null, queue: null, playing: false, hasAudio: false },
      { ...base, loading: true, hasAudio: false, playing: false },
      { ...base, error: "No preview", hasAudio: false, playing: false },
    ];
    for (const s of states) {
      state = s;
      const { unmount } = render(<TransportKeys variant={variant} />);
      const k = keys();
      expect(k.prev).toBeInTheDocument();
      expect(k.main).toBeInTheDocument();
      expect(k.next).toBeInTheDocument();
      unmount();
    }
  });

  it.each(VARIANTS)("%s: an unavailable key is aria-disabled, never disabled, and keeps focus", (variant) => {
    state = { ...base, queue: info({ pos: 12, canNext: false, upNext: null }) };
    render(<TransportKeys variant={variant} />);
    const { next, prev } = keys();
    expect(next).toHaveAttribute("aria-disabled", "true");
    expect(next).not.toHaveAttribute("disabled");
    expect(next).not.toBeDisabled();
    // ⏮ is lit whenever a track is loaded.
    expect(prev).not.toHaveAttribute("aria-disabled");
    next.focus();
    expect(document.activeElement).toBe(next);
    fireEvent.click(next);
    expect(actions.next).not.toHaveBeenCalled();
  });

  it("with nothing loaded, every key is unlit and inert", () => {
    state = { ...base, current: null, queue: null, playing: false, hasAudio: false };
    render(<TransportKeys />);
    const k = keys();
    for (const key of [k.prev, k.main, k.next]) {
      expect(key).toHaveAttribute("aria-disabled", "true");
      expect(key).not.toHaveAttribute("disabled");
      fireEvent.click(key);
    }
    expect(actions.previous).not.toHaveBeenCalled();
    expect(actions.toggle).not.toHaveBeenCalled();
    expect(actions.next).not.toHaveBeenCalled();
  });

  it("labels say Previous/Next track — never 'Play' nor 'skip' — and carry their shortcuts", () => {
    render(<TransportKeys variant="bar" />);
    const { prev, next } = keys();
    for (const key of [prev, next]) {
      const label = key.getAttribute("aria-label") ?? "";
      expect(label).not.toMatch(/play/i);
      expect(label).not.toMatch(/skip/i);
    }
    expect(prev).toHaveAttribute("aria-keyshortcuts", "Shift+P");
    expect(next).toHaveAttribute("aria-keyshortcuts", "Shift+N");
    // Desktop shows the shortcut on hover.
    expect(next).toHaveAttribute("title", "Next track (Shift+N)");
    expect(prev).toHaveAttribute("title", "Previous track (Shift+P)");
  });

  it("phone and mini keys have no hover title, but keep the shortcuts", () => {
    for (const variant of ["barPhone", "mini"] as const) {
      const { unmount } = render(<TransportKeys variant={variant} />);
      const { prev, next } = keys();
      expect(next).not.toHaveAttribute("title");
      expect(prev).not.toHaveAttribute("title");
      expect(next).toHaveAttribute("aria-keyshortcuts", "Shift+N");
      unmount();
    }
  });

  it("⏮ ▶ ⏭ call previous, toggle and next", () => {
    render(<TransportKeys />);
    const k = keys();
    fireEvent.click(k.prev);
    fireEvent.click(k.main);
    fireEvent.click(k.next);
    expect(actions.previous).toHaveBeenCalledTimes(1);
    expect(actions.toggle).toHaveBeenCalledTimes(1);
    expect(actions.next).toHaveBeenCalledTimes(1);
  });

  it("an error turns ▶ into Retry, which replays the current record; both skip keys stay lit", () => {
    state = { ...base, error: "No preview", hasAudio: false, playing: false };
    render(<TransportKeys />);
    const k = keys();
    expect(k.main).toHaveAccessibleName("Retry");
    fireEvent.click(k.main);
    expect(actions.play).toHaveBeenCalledWith(base.current);
    expect(actions.toggle).not.toHaveBeenCalled();
    expect(k.prev).not.toHaveAttribute("aria-disabled");
    expect(k.next).not.toHaveAttribute("aria-disabled");
  });

  it("while a preview is looked up, the main key says it can be called off, and does", () => {
    state = { ...base, loading: true, hasAudio: false, playing: false };
    render(<TransportKeys />);
    const { main } = keys();
    expect(main).toHaveAccessibleName("Cancel");
    expect(main).not.toHaveAttribute("aria-disabled");
    fireEvent.click(main);
    expect(actions.toggle).toHaveBeenCalledTimes(1);
  });

  it("a sound that has only run dry is still paused, not called off", () => {
    state = { ...base, loading: true, hasAudio: true, playing: true };
    render(<TransportKeys />);
    expect(keys().main).toHaveAccessibleName("Pause");
  });

  it("once called off, ▶ is lit and asks for the same record again", () => {
    state = { ...base, loading: false, hasAudio: false, playing: false };
    render(<TransportKeys />);
    const { main } = keys();
    expect(main).toHaveAccessibleName("Play");
    fireEvent.click(main);
    expect(actions.play).toHaveBeenCalledWith(base.current);
  });

  it("marks play as the main key and the two beside it as side keys, in every bank", () => {
    for (const variant of ["bar", "barPhone"] as const) {
      const { container, unmount } = render(<TransportKeys variant={variant} />);
      const bank = container.querySelector(`[data-transport=${variant}]`)!;
      expect([...bank.querySelectorAll(".tk-key")].map((k) => k.classList.contains("tk-key-main"))).toEqual([false, true, false]);
      expect(bank.querySelectorAll(".tk-key-side")).toHaveLength(2);
      unmount();
    }
  });
});

describe("NowPlayingTitle", () => {
  it("swaps by direction: next +1, previous −1, anything else in place", () => {
    expect(swapDirFor("next")).toBe(1);
    expect(swapDirFor("prev")).toBe(-1);
    expect(swapDirFor("auto")).toBe(0);
    expect(swapDirFor("jump")).toBe(0);
    expect(swapDirFor("restart")).toBe(0);
    expect(swapDirFor(null)).toBe(0);
  });

  it("announces a next, previous or auto-advance — not a tap, a restart or a pause", () => {
    const current = rel("x");
    expect(announcementFor({ current, lastMove: "next" })).toBe("Now playing Title x by Artist x");
    expect(announcementFor({ current, lastMove: "prev" })).toBe("Now playing Title x by Artist x");
    expect(announcementFor({ current, lastMove: "auto" })).toBe("Now playing Title x by Artist x");
    expect(announcementFor({ current, lastMove: "jump" })).toBe("");
    expect(announcementFor({ current, lastMove: "restart" })).toBe("");
    expect(announcementFor({ current: null, lastMove: "next" })).toBe("");
  });

  it("the live region updates on a skip and holds still on pause", () => {
    state = { ...base, lastMove: "next", moveSeq: 2, current: rel("b") };
    const { rerender } = render(<NowPlayingTitle />);
    const live = screen.getByRole("status");
    expect(live).toHaveTextContent("Now playing Title b by Artist b");
    state = { ...state, playing: false };
    rerender(<NowPlayingTitle />);
    expect(screen.getByRole("status")).toHaveTextContent("Now playing Title b by Artist b");
  });

  it("status replaces the artist line rather than adding one", () => {
    state = { ...base, error: "Couldn’t load this preview", hasAudio: false, playing: false };
    render(<NowPlayingTitle />);
    expect(screen.getByText("Couldn’t load this preview")).toBeInTheDocument();
    expect(screen.queryByText("Artist a")).toBeNull();
  });

  it("says which song of a record is playing, first on a phone, and not when a service has the whole record", () => {
    heard("whole", { song: "Lunch", track: "Lunch" });
    const second = (marks: boolean, over: object = {}) => {
      state = { ...base, current: { ...rel("whole"), type: "album" }, ...over };
      const { container, unmount } = render(<NowPlayingTitle marks={marks} announce={false} />);
      const said = container.textContent;
      unmount();
      return said;
    };
    expect(second(false)).toContain("Artist whole, playing Lunch");
    expect(second(true)).toContain("Lunch, Artist whole");
    expect(second(false, { service: "spotify" })).not.toContain("Lunch");
    expect(second(false, { current: { ...rel("whole"), type: "single" } })).not.toContain("Lunch");
  });

  it("shows the skip note while next passes over records with no preview", () => {
    state = { ...base, skipNote: "No preview — skipped 2", loading: true };
    render(<NowPlayingTitle />);
    expect(screen.getByText("No preview — skipped 2")).toBeInTheDocument();
  });

  it("a phone marks shuffle before the artist, and says nothing about continuous play", () => {
    state = { ...base, shuffle: true };
    const { container, unmount } = render(<NowPlayingTitle marks />);
    expect(container.querySelector("[data-np-shuffle]")).not.toBeNull();
    unmount();
    state = { ...base, mode: "cont" };
    const after = render(<NowPlayingTitle marks />);
    expect(after.container.querySelector("[data-np-shuffle]")).toBeNull();
    expect(screen.queryByText("CONT")).toBeNull();
    expect(screen.getByText("Artist a")).toBeInTheDocument();
  });

  it("only the owner of the live region renders one", () => {
    render(<NowPlayingTitle announce={false} />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});

/** The bar, which comes a frame after the press that brings it (lib/afterPaint). */
async function mountBar() {
  const view = render(<NowPlayingBar />);
  await screen.findByRole("region", { name: "Player" });
  return view;
}

describe("NowPlayingBar", () => {
  it("lets what was pressed answer first, and tells it at once how tall the bar will be", async () => {
    viewport(390);
    render(<NowPlayingBar />);
    expect(screen.queryByRole("region", { name: "Player" })).toBeNull();
    expect(document.getElementById("bar-height")!.textContent).toContain("--bar-h:72px");
    expect(await screen.findByRole("region", { name: "Player" })).toBeInTheDocument();
    expect(document.getElementById("bar-height")!.textContent).toContain("--bar-h:72px");
  });

  it("keeps the title block out of the first load, and preloads it when idle", async () => {
    const { preloadTransport } = await import("@/components/player/NowPlayingBar");
    const idle = vi.fn((cb: () => void) => (cb(), 1));
    (window as unknown as { requestIdleCallback: typeof idle }).requestIdleCallback = idle;
    try {
      preloadTransport()();
      expect(idle).toHaveBeenCalledTimes(1);
    } finally {
      delete (window as unknown as { requestIdleCallback?: unknown }).requestIdleCallback;
    }
  });

  // Content first: the bar used to fetch its title and keys as a lazy chunk
  // with empty slots, so on a slow network it slid in as a blank panel with
  // no pause key. The keys now ship with it; the title has a stand-in.
  it.each([1280, 390])("%i: the title and the keys are there in the first frame — nothing waits on a chunk", async (width) => {
    viewport(width);
    await mountBar();
    const bar = screen.getByRole("region", { name: "Player" });
    // Synchronous queries: the first commit already holds them.
    expect(within(bar).getByRole("button", { name: "Previous track" })).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "Next track" })).toBeInTheDocument();
    expect(within(bar).getByText("Title a")).toBeInTheDocument();
    expect(within(bar).getByText("Artist a")).toBeInTheDocument();
    // …and the keys are live from that frame.
    fireEvent.click(within(bar).getByRole("button", { name: "Pause" }));
    expect(actions.toggle).toHaveBeenCalledTimes(1);
  });

  it("the title stand-in is the real block's slot and row, so the real one takes over without moving anything", async () => {
    const { TitleStandIn } = await import("@/components/player/NowPlayingBar");
    const stand = render(<TitleStandIn />);
    const real = render(<NowPlayingTitle announce={false} />);
    const row = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-np-title]")!;
    const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).sort().join(" ");
    const a = row(stand.container);
    const b = row(real.container);
    expect(a).toHaveAttribute("data-np-title", "a");
    expect(b).toHaveAttribute("data-np-title", "a");
    // The slot, the clip and the row…
    expect(classes(stand.container.firstElementChild)).toBe(classes(real.container.firstElementChild));
    expect(classes(a.parentElement)).toBe(classes(b.parentElement));
    expect(classes(a)).toBe(classes(b));
    // …the art well (its contents differ: a plain well against the artwork)…
    expect(classes(a.children[0])).toBe(classes(b.children[0]));
    // …and the whole text column, element by element, text included.
    type Shape = { tag: string; cls: string; text: string | null; kids: Shape[] };
    const shape = (el: Element): Shape => ({
      tag: el.tagName,
      cls: classes(el),
      text: el.children.length ? null : el.textContent,
      kids: [...el.children].map(shape),
    });
    expect(shape(a.children[1])).toEqual(shape(b.children[1]));
  });

  it("one level meter, on the sleeve, at every width", async () => {
    for (const width of [800, 1024, 390]) {
      viewport(width);
      const { container, unmount } = await mountBar();
      const meters = await screen.findAllByTestId("meter");
      expect(meters).toHaveLength(1);
      expect(meters[0]).toHaveAttribute("data-bars", "5");
      expect(container.querySelector(".np-cover")).toContainElement(meters[0]);
      unmount();
      const { __resetMediaQueries } = await import("@/lib/useMediaQuery");
      __resetMediaQueries();
    }
  });

  it("desktop: the song runs between two clocks; the place in the list and repeat are in the menu", async () => {
    viewport(1280);
    await mountBar();
    const bar = screen.getByRole("region", { name: "Player" });
    // The keys and the title block arrive lazily (off the home page's first load).
    await within(bar).findByRole("button", { name: "Next track" });
    expect(bar.querySelector("[data-clock=now]")).toHaveTextContent("0:12");
    expect(bar.querySelector("[data-clock=whole]")).toHaveTextContent("0:30");
    expect(within(bar).getAllByRole("slider", { name: "Seek" })).toHaveLength(1);
    expect(within(bar).queryByRole("button", { name: "Repeat this one" })).toBeNull();
    // Desktop keeps Close, Shuffle, Crate and Visualise on the bar.
    expect(within(bar).getByRole("button", { name: "Close player" })).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "Shuffle" })).toHaveAttribute("aria-pressed", "false");
    expect(within(bar).getByRole("button", { name: "Add to a crate" })).toHaveAttribute("data-crate-target", "4");
    expect(within(bar).getByRole("button", { name: "Next track" })).toBeInTheDocument();
    fireEvent.click(within(bar).getByRole("button", { name: /open options/ }));
    const menu = screen.getByLabelText("Track options");
    expect(menu).toHaveTextContent("Latest, 3 of 12");
    fireEvent.click(within(menu).getByRole("button", { name: /Repeat this one/ }));
    expect(actions.setMode).toHaveBeenCalledWith("loop");
  });

  it("desktop: the menu holds everything about the record", async () => {
    viewport(1280);
    // The grid is listening for "Show on the wall" (see the test below for when it isn't).
    document.documentElement.setAttribute("data-show-in-grid", "");
    await mountBar();
    const bar = screen.getByRole("region", { name: "Player" });
    fireEvent.click(within(bar).getByRole("button", { name: /open options/ }));
    expect(document.documentElement).toHaveAttribute("data-bar-menu");
    const menu = screen.getByLabelText("Track options");
    expect(menu).toHaveTextContent("Latest, 3 of 12");
    for (const name of [
      /See what is coming up. Next: Title b by Artist b/,
      /Add to crate/,
      /^Shuffle/,
      /Repeat this one/,
      /Visualise/,
      /Full album/,
      /discography/,
      /Show on the wall/,
      /Stop and put it away/,
    ]) {
      expect(within(menu).getByRole("button", { name })).toBeInTheDocument();
    }
    // Lamp rows toggle in place.
    fireEvent.click(within(menu).getByRole("button", { name: /^Shuffle/ }));
    expect(actions.toggleShuffle).toHaveBeenCalled();
    // Up next says what is coming, over the bar.
    fireEvent.click(within(menu).getByRole("button", { name: /what is coming/ }));
    expect(await screen.findByRole("group", { name: "Up next" })).toHaveTextContent("Title b");
    expect(document.documentElement).toHaveAttribute("data-bar-menu");
    expect(actions.next).not.toHaveBeenCalled();
  });

  it("phone: title and keys on the bar, and the title opens the whole screen", async () => {
    viewport(390);
    const { rerender } = await mountBar();
    const bar = screen.getByRole("region", { name: "Player" });
    expect(within(bar).queryByRole("button", { name: "Close player" })).toBeNull();
    expect(bar.querySelector("[data-clock]")).toBeNull();
    const track = within(bar).getByRole("button", { name: "Title a by Artist a — open the player" });
    expect(track).toHaveAttribute("data-crate-target", "4");
    fireEvent.click(track);
    const full = await screen.findByRole("dialog", { name: "Now playing: Title a by Artist a" });
    expect(full).toHaveTextContent("Latest, 3 of 12");
    fireEvent.click(await within(full).findByRole("button", { name: "Next track" }));
    expect(actions.next).toHaveBeenCalledTimes(1);
    fireEvent.click(within(full).getByRole("button", { name: "Shuffle" }));
    expect(actions.toggleShuffle).toHaveBeenCalledTimes(1);
    fireEvent.click(within(full).getByRole("button", { name: "Repeat this one" }));
    expect(actions.setMode).toHaveBeenCalledWith("loop");
    // It stays up when the record changes.
    state = { ...base, current: rel("b"), lastMove: "next", moveSeq: 2 };
    rerender(<NowPlayingBar />);
    expect(screen.getByRole("dialog", { name: "Now playing: Title b by Artist b" })).toBeInTheDocument();
  });

  it("Escape closes the menu, clears html[data-bar-menu] and hands focus back to the track", async () => {
    viewport(1280);
    await mountBar();
    const track = screen.getByRole("button", { name: /open options/ });
    fireEvent.click(track);
    expect(document.documentElement).toHaveAttribute("data-bar-menu");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.documentElement).not.toHaveAttribute("data-bar-menu");
    expect(document.activeElement).toBe(track);
  });

  it("a move to another record closes the menu, and coming back doesn't reopen it", async () => {
    viewport(1280);
    const { rerender } = await mountBar();
    fireEvent.click(screen.getByRole("button", { name: /open options/ }));
    expect(screen.getByLabelText("Track options")).toBeInTheDocument();
    // Shift+N from the keyboard, then Shift+P back.
    state = { ...base, current: rel("b"), lastMove: "next", moveSeq: 2 };
    rerender(<NowPlayingBar />);
    expect(document.documentElement).not.toHaveAttribute("data-bar-menu");
    state = { ...base, current: rel("a"), lastMove: "prev", moveSeq: 3 };
    rerender(<NowPlayingBar />);
    expect(document.documentElement).not.toHaveAttribute("data-bar-menu");
    expect(screen.getByRole("button", { name: /open options/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("Show on the wall is offered only while the grid listens for it (html[data-show-in-grid])", async () => {
    viewport(1280);
    await mountBar();
    const track = screen.getByRole("button", { name: /open options/ });
    fireEvent.click(track);
    // No listener (no grid on this route, or not yet shipped): a row that
    // would only close the menu is not offered.
    expect(within(screen.getByLabelText("Track options")).queryByRole("button", { name: /Show on the wall/ })).toBeNull();
    expect(within(screen.getByLabelText("Track options")).getByRole("button", { name: /Full album/ })).toBeInTheDocument();
  });

  it("Show on the wall emits pulsar-show-in-grid with the album's id", async () => {
    viewport(1280);
    document.documentElement.setAttribute("data-show-in-grid", "");
    state = { ...base, current: { ...rel("alb"), id: "alb#3", title: "Track 3" } };
    const seen: unknown[] = [];
    const on = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener("pulsar-show-in-grid", on);
    try {
      await mountBar();
      fireEvent.click(screen.getByRole("button", { name: /open options/ }));
      fireEvent.click(screen.getByRole("button", { name: /Show on the wall/ }));
      expect(seen).toEqual([{ id: "alb" }]);
    } finally {
      window.removeEventListener("pulsar-show-in-grid", on);
    }
  });

  it("an error lives on the artist line: one line, so the bar never changes height", async () => {
    viewport(1280);
    state = { ...base, error: "Network error loading the preview", hasAudio: false, playing: false };
    await mountBar();
    const bar = screen.getByRole("region", { name: "Player" });
    expect(await within(bar).findByText("Network error loading the preview")).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "Retry" })).toBeInTheDocument();
    // No separate status row under the keys any more.
    expect(within(bar).queryByText(/^Retry$/)).toBeNull();
  });

  it("a row that closes the menu hands keyboard focus back to the track button, not <body>", async () => {
    viewport(1280);
    await mountBar();
    const track = screen.getByRole("button", { name: /open options/ });
    for (const row of [/Add to crate/, /Visualise/]) {
      track.focus();
      // fireEvent.click is detail 0: Enter on the button, which focuses the first row.
      fireEvent.click(track);
      const menu = screen.getByLabelText("Track options");
      expect(menu).toContainElement(document.activeElement as HTMLElement);
      const target = within(menu).getByRole("button", { name: row });
      target.focus();
      fireEvent.click(target);
      expect(document.activeElement).toBe(track);
      await settleExit();
      expect(screen.queryByLabelText("Track options")).toBeNull();
    }
  });

  it("what is coming up can be jumped to, taken out and closed, with focus handed back", async () => {
    viewport(1280);
    await mountBar();
    const track = screen.getByRole("button", { name: /open options/ });
    fireEvent.click(track);
    fireEvent.click(within(screen.getByLabelText("Track options")).getByRole("button", { name: /what is coming/ }));
    const panel = await screen.findByRole("group", { name: "Up next" });
    fireEvent.click(within(panel).getByRole("button", { name: "Play Title b by Artist b now" }));
    expect(actions.skipTo).toHaveBeenCalledWith(expect.objectContaining({ release: expect.objectContaining({ id: "b" }) }));
    const out = within(panel).getByRole("button", { name: "Take Title b out" });
    out.focus();
    fireEvent.click(out);
    expect(actions.dropNext).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: "Escape" });
    await settleExit();
    expect(screen.queryByRole("group", { name: "Up next" })).toBeNull();
    expect(document.documentElement).not.toHaveAttribute("data-bar-menu");
    expect(document.activeElement).toBe(track);
  });

  it("Shift+N moving the track while a menu row has focus hands focus back to the track button", async () => {
    viewport(1280);
    const { rerender } = await mountBar();
    fireEvent.click(screen.getByRole("button", { name: /open options/ }));
    expect(screen.getByLabelText("Track options")).toContainElement(document.activeElement as HTMLElement);
    state = { ...base, current: rel("b"), lastMove: "next", moveSeq: 2 };
    rerender(<NowPlayingBar />);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Title b by Artist b — open options" }));
  });

  it("Visualise opens the panel once the menu has gone", async () => {
    viewport(1280);
    await mountBar();
    fireEvent.click(screen.getByRole("button", { name: /open options/ }));
    fireEvent.click(within(screen.getByLabelText("Track options")).getByRole("button", { name: /Visualise/ }));
    expect(await screen.findByTestId("visualizer")).toHaveTextContent("Title a");
  });

  it("a reopen of the menu before it has gone cancels Visualise: a later close opens nothing", async () => {
    viewport(1280);
    await mountBar();
    const track = screen.getByRole("button", { name: /open options/ });
    fireEvent.click(track);
    fireEvent.click(within(screen.getByLabelText("Track options")).getByRole("button", { name: /Visualise/ }));
    // Straight back to the menu, inside its exit (a double tap, a change of mind).
    fireEvent.click(track);
    expect(track).toHaveAttribute("aria-expanded", "true");
    await settleExit();
    expect(screen.queryByTestId("visualizer")).toBeNull();
    // An ordinary close later on must not pop the panel open.
    fireEvent.keyDown(document, { key: "Escape" });
    await settleExit();
    expect(screen.queryByLabelText("Track options")).toBeNull();
    expect(screen.queryByTestId("visualizer")).toBeNull();
  });

  it("the visualiser follows ⏭, and after a stop it stays on the last record it showed", async () => {
    viewport(1280);
    const { rerender } = await mountBar();
    fireEvent.click(screen.getByRole("button", { name: "Open visualiser" }));
    expect(await screen.findByTestId("visualizer")).toHaveTextContent("Title a");
    state = { ...base, current: rel("b"), lastMove: "next", moveSeq: 2 };
    rerender(<NowPlayingBar />);
    expect(screen.getByTestId("visualizer")).toHaveTextContent("Title b");
    // Stop & close player: the bar goes; the panel keeps "b", not the "a" it opened on.
    state = { ...base, current: null, queue: null, playing: false, hasAudio: false, lastMove: null };
    rerender(<NowPlayingBar />);
    expect(screen.getByTestId("visualizer")).toHaveTextContent("Title b");
  });
});

describe("Visualizer", () => {
  // The bar's copy is mocked above; this is the real panel.
  const real = () => vi.importActual<typeof import("@/components/Visualizer")>("@/components/Visualizer");

  it("opens on Bars, and with `follow` it follows the player to the next record", async () => {
    const { Visualizer } = await real();
    const opened = rel("a");
    state = { ...base, current: opened };
    const { rerender } = render(<Visualizer release={opened} follow onClose={() => {}} />);
    expect(screen.getByTestId("canvas")).toHaveTextContent("Title a|bars");
    // ⏭: the player moves on; the panel goes with it.
    state = { ...base, current: rel("b"), lastMove: "next", moveSeq: 2 };
    rerender(<Visualizer release={opened} follow onClose={() => {}} />);
    expect(screen.getByTestId("canvas")).toHaveTextContent("Title b|bars");
    // Closed, then opened again: it starts from the record it is opened on.
    rerender(<Visualizer release={null} follow onClose={() => {}} />);
    await waitFor(() => expect(screen.queryByTestId("canvas")).toBeNull());
    rerender(<Visualizer release={rel("c")} follow onClose={() => {}} />);
    expect(screen.getByTestId("canvas")).toHaveTextContent("Title c|bars");
  });

  it("opened from the keyboard it takes focus, and hands it back on close", async () => {
    const { Visualizer } = await real();
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    try {
      opener.focus();
      const onClose = vi.fn();
      render(<Visualizer release={rel("a")} follow autoFocus onClose={onClose} />);
      const close = screen.getByRole("button", { name: "Close visualiser" });
      expect(document.activeElement).toBe(close);
      fireEvent.click(close);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(opener);
    } finally {
      opener.remove();
    }
  });

  it("opened by a pointer it leaves focus where it is", async () => {
    const { Visualizer } = await real();
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    try {
      opener.focus();
      render(<Visualizer release={rel("a")} follow onClose={() => {}} />);
      expect(document.activeElement).toBe(opener);
    } finally {
      opener.remove();
    }
  });

  it("without `follow` it stays on the record it was opened on", async () => {
    const { Visualizer } = await real();
    const opened = rel("a");
    state = { ...base, current: opened };
    const { rerender } = render(<Visualizer release={opened} onClose={() => {}} />);
    state = { ...base, current: rel("b"), lastMove: "next", moveSeq: 2 };
    rerender(<Visualizer release={opened} onClose={() => {}} />);
    expect(screen.getByTestId("canvas")).toHaveTextContent("Title a|bars");
  });
});

describe("MiniPlayer", () => {
  it("[art][title / time][⏮ ▶ ⏭], the keys the bar has, and no second live region", async () => {
    render(<MiniPlayer />);
    expect(await screen.findByText("Title a")).toBeInTheDocument();
    await screen.findByRole("button", { name: "Next track" });
    expect(screen.getByText(/0:12 \/ 0:30/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous track" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pause Title a" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next track" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next track" }));
    expect(actions.next).toHaveBeenCalled();
  });
});
