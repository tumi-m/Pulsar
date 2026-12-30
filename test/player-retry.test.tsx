import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, cleanup } from "@testing-library/react";
import { useEffect } from "react";
import { PlayerProvider, usePlayer, usePlayerActions, type QueueInit } from "@/components/player/PlayerProvider";
import { _resetPreviewCache, cachePreview, getCachedPreview } from "@/lib/previewCache";
import { on } from "@/lib/events";
import type { Release } from "@/lib/types";

/**
 * Behavioural cover for the retry path — the "it says tap again and when I tap
 * it does nothing" failure.
 *
 * unlockAudio() primes the element with a silent clip so iOS will allow later
 * programmatic play() calls. It assigned that clip UNCONDITIONALLY, and three
 * paths called it with a real preview already loaded: play()'s pre-check (so
 * the Retry button), playDirect's rejection handler, and the document-wide tap
 * listener. Each one replaced the preview it was meant to rescue and then
 * "resumed" silence.
 *
 * jsdom has no media pipeline, so play() is stubbed to behave like a browser
 * that rejects the first programmatic call (Safari's autoplay policy) and
 * accepts later ones.
 */

const PREVIEW = "https://audio.example/preview.m4a";

const release = {
  id: "r1",
  artist: "Burial",
  title: "Archangel",
  type: "single",
  artwork_url: "",
  release_date: "2007-11-05",
  genre: null,
  tags: [],
  mood: null,
  spotify: null,
  apple_music: null,
  tidal: null,
  soundcloud: null,
  youtube_music: null,
  boomplay: null,
  created_at: "2026-01-01T00:00:00Z",
  curator_note: null,
} as unknown as Release;

let audio: HTMLAudioElement | null = null;
let plays = 0;
const RealAudio = window.Audio;

beforeEach(() => {
  plays = 0;
  audio = null;
  // Capture the provider's element as it's constructed.
  (window as unknown as { Audio: unknown }).Audio = function () {
    audio = document.createElement("audio");
    return audio;
  };
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    Object.defineProperty(this, "paused", { value: true, configurable: true });
    this.dispatchEvent(new Event("pause"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    plays += 1;
    if (plays === 1) {
      return Promise.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
    }
    Object.defineProperty(this, "paused", { value: false, configurable: true });
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
});

afterEach(() => {
  cleanup(); // unmount while the media stubs are still in place
  (window as unknown as { Audio: unknown }).Audio = RealAudio;
  vi.restoreAllMocks();
  vi.useRealTimers();
  _resetPreviewCache();
});

type Player = ReturnType<typeof usePlayer>;
function Capture({ into }: { into: { current: Player | null } }) {
  const p = usePlayer();
  useEffect(() => {
    into.current = p;
  });
  return null;
}

async function mount() {
  const ref: { current: Player | null } = { current: null };
  render(
    <PlayerProvider>
      <Capture into={ref} />
    </PlayerProvider>
  );
  await act(async () => {});
  return ref;
}

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("retrying a blocked preview keeps the preview", () => {
  it("playDirect's fallback does not replace the track with the silent clip", async () => {
    const player = await mount();
    await act(async () => player.current!.playDirect(release, PREVIEW));
    await flush();
    expect(audio!.getAttribute("src")).toBe(PREVIEW);
  });

  it("a tap anywhere on the page does not silence a loaded track", async () => {
    const player = await mount();
    await act(async () => player.current!.playDirect(release, PREVIEW));
    await flush();
    await act(async () => {
      document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });
    await flush();
    expect(audio!.getAttribute("src")).toBe(PREVIEW);
  });

  it("the Retry button re-plays the same preview and clears the error", async () => {
    // Every programmatic play fails until a real gesture: reject the first two.
    let n = 0;
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
      n += 1;
      if (n <= 2) return Promise.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
      Object.defineProperty(this, "paused", { value: false, configurable: true });
      this.dispatchEvent(new Event("play"));
      return Promise.resolve();
    });
    const player = await mount();
    await act(async () => player.current!.playDirect(release, PREVIEW));
    await flush();
    expect(player.current!.error).toBeTruthy();

    // Retry — what NowPlayingBar's button calls.
    await act(async () => player.current!.play(release));
    await flush();
    expect(audio!.getAttribute("src")).toBe(PREVIEW);
    expect(player.current!.error).toBeNull();
    expect(player.current!.playing).toBe(true);
  });
});

describe("stop() cancels a play still in flight", () => {
  it("a preview lookup that lands after Close does not start audio", async () => {
    let resolveFetch: (v: Response) => void = () => {};
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () => new Promise<Response>((r) => (resolveFetch = r))
    );
    const player = await mount();
    await act(async () => void player.current!.play({ ...release, id: "r2" }));
    // The user closes the player while the spinner is up…
    await act(async () => player.current!.stop());
    // …and the lookup arrives afterwards.
    await act(async () => {
      resolveFetch(new Response(JSON.stringify({ previewUrl: PREVIEW }), { status: 200 }));
    });
    await flush();
    expect(player.current!.current).toBeNull();
    expect(audio!.getAttribute("src")).not.toBe(PREVIEW);
  });
});

describe("playback progress doesn't re-render every usePlayer() consumer", () => {
  it("a tile-like consumer stays still while the transport ticks", async () => {
    const rendered = vi.fn();
    function Tile() {
      usePlayer();
      rendered();
      return null;
    }
    render(
      <PlayerProvider>
        <Tile />
      </PlayerProvider>
    );
    await act(async () => {});
    const before = rendered.mock.calls.length;
    Object.defineProperty(audio!, "duration", { value: 30, configurable: true });
    for (let t = 1; t <= 8; t++) {
      Object.defineProperty(audio!, "currentTime", { value: t, configurable: true });
      await act(async () => {
        audio!.dispatchEvent(new Event("timeupdate"));
      });
    }
    expect(rendered.mock.calls.length).toBe(before);
  });
});

/* ── next / previous (docs/redesign.md §5) ─────────────────────────── */

const mk = (id: string): Release => ({ ...release, id, artist: `Artist ${id}`, title: `T ${id}` });
const urlOf = (id: string) => `https://audio.example/${id}.m4a`;

/** Lookups answered from a table: id → preview URL, or null for "no preview". */
function lookups(table: Record<string, string | null>) {
  const asked: string[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const title = new URL(String(input), "http://x").searchParams.get("title") ?? "";
    const id = title.replace(/^T /, "");
    asked.push(id);
    const previewUrl = id in table ? table[id] : urlOf(id);
    return new Response(JSON.stringify({ previewUrl }), { status: 200 });
  });
  return { asked, spy };
}

/** Every play() succeeds (no autoplay block) and reports like a browser. */
function playsSucceed() {
  return vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    Object.defineProperty(this, "paused", { value: false, configurable: true });
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
}

/** A movable playhead on the provider's element. */
function playhead(at: number) {
  let t = at;
  Object.defineProperty(audio!, "currentTime", {
    get: () => t,
    set: (v: number) => {
      t = v;
    },
    configurable: true,
  });
  return { get: () => t, set: (v: number) => (t = v) };
}

/** Mount with the grid's list registered as the context provider (and, optionally, a taste pool). */
async function mountWithGrid(grid: QueueInit | null, pool?: (cur: Release | null) => Release | null) {
  const ref: { current: Player | null } = { current: null };
  function Grid() {
    const a = usePlayerActions();
    useEffect(() => {
      if (!grid) return;
      a.setContextProvider(() => grid);
      if (pool) a.setShufflePool(pool);
      return () => {
        a.setContextProvider(null);
        if (pool) a.setShufflePool(null);
      };
    }, [a]);
    return null;
  }
  render(
    <PlayerProvider>
      <Grid />
      <Capture into={ref} />
    </PlayerProvider>
  );
  await act(async () => {});
  return ref;
}

describe("the audio unlock's silent prime", () => {
  it("doesn't flip `playing`, so the first tap anywhere re-renders nothing", async () => {
    playsSucceed();
    const rendered = vi.fn();
    function Tile() {
      usePlayer();
      rendered();
      return null;
    }
    const ref: { current: Player | null } = { current: null };
    render(
      <PlayerProvider>
        <Tile />
        <Capture into={ref} />
      </PlayerProvider>
    );
    await act(async () => {});
    const before = rendered.mock.calls.length;
    await act(async () => {
      document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });
    await flush();
    // The prime really ran: silent clip in, played, paused and cleared.
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    expect(audio!.getAttribute("src")).toBeNull();
    expect(ref.current!.playing).toBe(false);
    expect(rendered.mock.calls.length).toBe(before);
  });
});

describe("the preview cache", () => {
  it("a cache hit assigns src and calls audio.play() synchronously, with no lookup", async () => {
    const playSpy = playsSucceed();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    cachePreview("r1", PREVIEW);
    const player = await mount();
    const calls = playSpy.mock.calls.length;
    act(() => {
      player.current!.play(release);
      // Still inside the gesture's task: nothing has been awaited.
      expect(audio!.getAttribute("src")).toBe(PREVIEW);
      expect(playSpy.mock.calls.length).toBe(calls + 1);
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    await flush();
    expect(player.current!.playing).toBe(true);
  });

  it("every resolved lookup fills it", async () => {
    playsSucceed();
    lookups({});
    const player = await mount();
    await act(async () => player.current!.play(mk("x")));
    await flush();
    expect(getCachedPreview("x")).toBe(urlOf("x"));
  });

  it("while a track plays, the lookup for up-next is prefetched", async () => {
    playsSucceed();
    const { asked } = lookups({});
    const player = await mount();
    const items = [mk("p0"), mk("p1"), mk("p2")];
    await act(async () => player.current!.playFrom({ source: "crate", label: "C", items }, 0));
    await flush();
    expect(asked).toEqual(["p0", "p1"]);
    expect(getCachedPreview("p1")).toBe(urlOf("p1"));
  });
});

describe("a superseded lookup", () => {
  it("is aborted: the last press wins", async () => {
    const signals: AbortSignal[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((_u, init) => {
      signals.push(init!.signal!);
      return new Promise<Response>(() => {});
    });
    const player = await mount();
    await act(async () => void player.current!.play(mk("a")));
    await act(async () => void player.current!.play(mk("b")));
    expect(signals).toHaveLength(2);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    expect(player.current!.current?.id).toBe("b");
    // stop() aborts the one left.
    await act(async () => player.current!.stop());
    expect(signals[1].aborted).toBe(true);
  });
});

describe("previous", () => {
  const items = [mk("c0"), mk("c1"), mk("c2")];
  const crate: QueueInit = { source: "crate", label: "CRATE", items };
  beforeEach(() => {
    playsSucceed();
    for (const x of items) cachePreview(x.id, urlOf(x.id));
  });

  it("at 3.5 s seeks to 0 and stays on the record", async () => {
    const player = await mount();
    await act(async () => player.current!.playFrom(crate, 1));
    const head = playhead(3.5);
    await act(async () => player.current!.previous());
    expect(head.get()).toBe(0);
    expect(player.current!.current?.id).toBe("c1");
    expect(player.current!.lastMove).toBe("restart");
  });

  it("within 3 s goes back a record; at the head of the list it restarts", async () => {
    const player = await mount();
    await act(async () => player.current!.playFrom(crate, 1));
    playhead(3.0);
    await act(async () => player.current!.previous());
    expect(player.current!.current?.id).toBe("c0");
    expect(player.current!.lastMove).toBe("prev");
    expect(player.current!.queue).toMatchObject({ pos: 1, len: 3, canPrev: true, canNext: true });
    await act(async () => player.current!.previous());
    expect(player.current!.current?.id).toBe("c0");
    expect(player.current!.lastMove).toBe("restart");
  });
});

describe("next", () => {
  beforeEach(() => {
    playsSucceed();
  });

  it("play(r) on a grid record adopts the grid's list; ⏭ plays the next one and announces the skip", async () => {
    lookups({});
    const grid = [mk("g0"), mk("g1"), mk("g2")];
    const player = await mountWithGrid({ source: "grid", label: "LATEST", items: grid });
    const skips: unknown[] = [];
    const off = on("pulsar-track-skip", (d) => skips.push(d));
    await act(async () => player.current!.play(grid[1]));
    await flush();
    expect(player.current!.queue).toMatchObject({ source: "grid", label: "LATEST", pos: 2, len: 3, upNext: grid[2] });
    const seq = player.current!.moveSeq;
    act(() => player.current!.next());
    // Optimistic: current, lastMove and moveSeq change on the press.
    expect(player.current!.current?.id).toBe("g2");
    expect(player.current!.lastMove).toBe("next");
    expect(player.current!.moveSeq).toBe(seq + 1);
    await flush();
    expect(skips).toEqual([{ from: grid[1], to: grid[2], dir: 1, source: "grid", far: expect.any(Number) }]);
    expect(player.current!.queue).toMatchObject({ canNext: false, upNext: null });
    // At the end ⏭ does nothing.
    await act(async () => player.current!.next());
    expect(player.current!.current?.id).toBe("g2");
    off();
  });

  it("what comes next can change without touching what is on", async () => {
    lookups({});
    const [a, b, c] = [mk("a"), mk("b"), mk("c")];
    const player = await mountWithGrid({ source: "grid", label: "LATEST", items: [mk("g0")] });
    await act(async () => player.current!.playFrom({ source: "crate", label: "SUMMER", items: [a] }, 0));
    await flush();
    const seq = player.current!.moveSeq;
    let took = false;
    act(() => void (took = player.current!.keepOn({ source: "station", label: "a", items: [a], mode: "cont" })));
    expect(took).toBe(true);
    expect(player.current!.queue).toMatchObject({ source: "station", pos: 1, len: 1, canNext: false });
    expect(player.current!.mode).toBe("cont");
    act(() => void player.current!.keepOn({ source: "station", label: "a", items: [a, b, c] }, "station"));
    expect(player.current!.queue).toMatchObject({ pos: 1, len: 3, upNext: b });
    expect(player.current!.current).toBe(a);
    expect(player.current!.moveSeq).toBe(seq);
    // Not in the list; not that kind of queue.
    act(() => void (took = player.current!.keepOn({ source: "station", label: "a", items: [b] })));
    expect(took).toBe(false);
    act(() => void (took = player.current!.keepOn({ source: "crate", label: "x", items: [a, c] }, "crate")));
    expect(took).toBe(false);
    await act(async () => player.current!.next());
    expect(player.current!.current).toBe(b);
    // One song off a record stands where the record would.
    const track = { ...mk("c#4"), title: "Track four" };
    await act(async () => player.current!.playFrom({ source: "album", label: "c", items: [track], urls: ["https://p.example/4.m4a"] }, 0));
    act(() => void (took = player.current!.keepOn({ source: "station", label: "c", items: [c, a] })));
    expect(took).toBe(true);
    expect(player.current!.queue).toMatchObject({ pos: 1, len: 2, upNext: a });
    expect(player.current!.current).toBe(track);
  });

  it("a record outside every list plays as a single: nothing next, ⏮ restarts", async () => {
    lookups({});
    const player = await mountWithGrid({ source: "grid", label: "LATEST", items: [mk("g0")] });
    await act(async () => player.current!.play(mk("elsewhere")));
    await flush();
    expect(player.current!.queue).toMatchObject({ source: "single", pos: 1, len: 1, canNext: false, canPrev: true });
  });

  it("an album playFrom continues into the grid after its last track", async () => {
    lookups({});
    const grid = [mk("g0"), mk("alb"), mk("g2")];
    const player = await mountWithGrid({ source: "grid", label: "LATEST", items: grid });
    const tracks = [{ ...grid[1], id: "alb#1", title: "One" }, { ...grid[1], id: "alb#2", title: "Two" }];
    await act(async () =>
      player.current!.playFrom({ source: "album", label: "Album", items: tracks, urls: [urlOf("1"), urlOf("2")] }, 1)
    );
    expect(audio!.getAttribute("src")).toBe(urlOf("2"));
    expect(player.current!.queue).toMatchObject({ source: "album", upNext: grid[2], canNext: true });
    await act(async () => player.current!.next());
    await flush();
    expect(player.current!.current?.id).toBe("g2");
    expect(player.current!.queue).toMatchObject({ source: "grid", pos: 3 });
  });

  it("Shift+N / Shift+P skip; typing, repeats, modifiers and bare keys don't", async () => {
    const items = [mk("k0"), mk("k1"), mk("k2")];
    for (const x of items) cachePreview(x.id, urlOf(x.id));
    const player = await mount();
    await act(async () => player.current!.playFrom({ source: "crate", label: "C", items }, 0));
    const key = (init: KeyboardEventInit, target: EventTarget = document.body) =>
      act(async () => {
        target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
      });
    await key({ key: "N", shiftKey: true });
    expect(player.current!.current?.id).toBe("k1");
    await key({ key: "n" });
    await key({ key: "N", shiftKey: true, repeat: true });
    await key({ key: "N", shiftKey: true, ctrlKey: true });
    await key({ key: " " });
    await key({ key: "ArrowRight" });
    expect(player.current!.current?.id).toBe("k1");
    const input = document.createElement("input");
    document.body.appendChild(input);
    await key({ key: "N", shiftKey: true }, input);
    expect(player.current!.current?.id).toBe("k1");
    input.remove();
    await key({ key: "P", shiftKey: true });
    expect(player.current!.current?.id).toBe("k0");
    // No Media Session in jsdom: the media keys are handled here.
    await key({ key: "MediaTrackNext" });
    expect(player.current!.current?.id).toBe("k1");
  });
});

describe("the end of a preview", () => {
  const items = [mk("e0"), mk("e1")];
  beforeEach(() => {
    playsSucceed();
    for (const x of items) cachePreview(x.id, urlOf(x.id));
  });
  const end = () => act(async () => void audio!.dispatchEvent(new Event("ended")));

  it("on repeat the element loops and `ended` never advances", async () => {
    const player = await mount();
    await act(async () => player.current!.playFrom({ source: "crate", label: "C", items }, 0));
    await act(async () => player.current!.setMode("loop"));
    expect(audio!.loop).toBe(true);
    await end();
    expect(player.current!.current?.id).toBe("e0");
  });

  it("left alone it advances on `ended`, and stops at the end of the list with ⏭ unlit", async () => {
    const player = await mount();
    await act(async () => player.current!.playFrom({ source: "crate", label: "C", items }, 0));
    expect(player.current!.mode).toBe("cont");
    expect(audio!.loop).toBe(false);
    await end();
    expect(player.current!.current?.id).toBe("e1");
    expect(player.current!.lastMove).toBe("auto");
    await end();
    expect(player.current!.current?.id).toBe("e1");
    expect(player.current!.playing).toBe(false);
    expect(player.current!.queue?.canNext).toBe(false);
    // And so does the next thing played.
    await act(async () => player.current!.playFrom({ source: "crate", label: "C", items }, 0));
    expect(player.current!.mode).toBe("cont");
  });

  it("shuffle takes it off repeat, and advances too", async () => {
    const player = await mount();
    await act(async () => player.current!.playFrom({ source: "crate", label: "C", items }, 0));
    await act(async () => player.current!.setMode("loop"));
    expect(audio!.loop).toBe(true);
    await act(async () => player.current!.toggleShuffle());
    expect(audio!.loop).toBe(false);
    await end();
    expect(player.current!.current?.id).toBe("e1");
  });
});

describe("shuffle: history and the forward stack", () => {
  it("previous returns to the record before; next goes back to where you were", async () => {
    playsSucceed();
    const items = Array.from({ length: 6 }, (_, i) => mk(`s${i}`));
    for (const x of items) cachePreview(x.id, urlOf(x.id));
    const player = await mount();
    await act(async () => player.current!.playFrom({ source: "crate", label: "C", items }, 0));
    await act(async () => player.current!.toggleShuffle());
    const order: string[] = [player.current!.current!.id];
    for (let i = 0; i < 3; i++) {
      await act(async () => player.current!.next());
      order.push(player.current!.current!.id);
    }
    expect(new Set(order).size).toBe(4);
    expect(order[0]).toBe("s0");
    await act(async () => player.current!.previous());
    expect(player.current!.current!.id).toBe(order[2]);
    await act(async () => player.current!.previous());
    expect(player.current!.current!.id).toBe(order[1]);
    expect(player.current!.queue?.upNext?.id).toBe(order[2]);
    await act(async () => player.current!.next());
    expect(player.current!.current!.id).toBe(order[2]);
    await act(async () => player.current!.next());
    expect(player.current!.current!.id).toBe(order[3]);
    // A jump clears the forward stack. (Jump to a record not yet played: a tap
    // on the record that is playing is a pause, not a jump, and keeps it.)
    await act(async () => player.current!.previous());
    expect(player.current!.queue?.upNext?.id).toBe(order[3]);
    const unplayed = items.find((x) => !order.includes(x.id))!;
    await act(async () => player.current!.play(unplayed));
    expect(player.current!.current!.id).toBe(unplayed.id);
    expect(player.current!.queue?.upNext?.id).not.toBe(order[3]);
  });
});

describe("shuffle: going back restores the queue the record played in", () => {
  beforeEach(() => {
    playsSucceed();
  });

  it("a taste-pool pick from outside a filtered grid, then ⏮: the grid's list is back, and with shuffle off ⏭ resumes it", async () => {
    const jazz = Array.from({ length: 6 }, (_, i) => mk(`j${i}`));
    const outside = mk("x1"); // ranked for you, but not in the filtered list
    for (const x of [...jazz, outside]) cachePreview(x.id, urlOf(x.id));
    const player = await mountWithGrid({ source: "grid", label: "JAZZ", items: jazz }, () => outside);
    await act(async () => player.current!.play(jazz[2]));
    await act(async () => player.current!.toggleShuffle());
    await flush();
    await act(async () => player.current!.next());
    expect(player.current!.current?.id).toBe("x1");
    expect(player.current!.queue).toMatchObject({ source: "single", len: 1 });

    await act(async () => player.current!.previous());
    expect(player.current!.current?.id).toBe("j2");
    expect(player.current!.queue).toMatchObject({ source: "grid", label: "JAZZ", pos: 3, len: 6 });

    await act(async () => player.current!.toggleShuffle());
    expect(player.current!.queue).toMatchObject({ canNext: true, upNext: jazz[3] });
    await act(async () => player.current!.next());
    expect(player.current!.current?.id).toBe("j3");
  });

  it("a crate record, a grid tap, then ⏮: the crate's queue comes back; ⏭ returns to the grid's", async () => {
    const crate = [mk("c0"), mk("c1"), mk("c2")];
    const grid = Array.from({ length: 5 }, (_, i) => mk(`g${i}`));
    for (const x of [...crate, ...grid]) cachePreview(x.id, urlOf(x.id));
    const player = await mountWithGrid({ source: "grid", label: "LATEST", items: grid });
    const skips: { source: string }[] = [];
    const off = on("pulsar-track-skip", (d) => skips.push(d));
    await act(async () => player.current!.playFrom({ source: "crate", label: "SUMMER", items: crate }, 0));
    await act(async () => player.current!.toggleShuffle());
    await act(async () => player.current!.play(grid[4]));
    expect(player.current!.queue).toMatchObject({ source: "grid", label: "LATEST", pos: 5 });

    await act(async () => player.current!.previous());
    expect(player.current!.current?.id).toBe("c0");
    expect(player.current!.queue).toMatchObject({ source: "crate", label: "SUMMER", pos: 1, len: 3 });
    expect(skips.at(-1)).toMatchObject({ dir: -1, source: "crate" });

    await act(async () => player.current!.next());
    expect(player.current!.current?.id).toBe("g4");
    expect(player.current!.queue).toMatchObject({ source: "grid", label: "LATEST", pos: 5 });
    expect(skips.at(-1)).toMatchObject({ dir: 1, source: "grid" });
    off();
  });
});

describe("⏭ while the up-next prefetch is still in flight", () => {
  /** Lookups that hold g1's answer until released. */
  function heldLookups() {
    const asked: string[] = [];
    const held: (() => void)[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const id = (new URL(String(input), "http://x").searchParams.get("title") ?? "").replace(/^T /, "");
      asked.push(id);
      if (id === "g1") await new Promise<void>((r) => held.push(r));
      return new Response(JSON.stringify({ previewUrl: urlOf(id) }), { status: 200 });
    });
    return { asked, release: () => held.forEach((r) => r()) };
  }
  const grid = [mk("g0"), mk("g1"), mk("g2"), mk("g3")];

  it("joins it: one lookup for the record, and the skip plays its answer", async () => {
    playsSucceed();
    const { asked, release } = heldLookups();
    const player = await mountWithGrid({ source: "grid", label: "LATEST", items: grid });
    await act(async () => player.current!.play(grid[0]));
    await flush();
    expect(asked).toEqual(["g0", "g1"]); // g1's prefetch is out, and held
    await act(async () => player.current!.next());
    expect(player.current!.current?.id).toBe("g1");
    await act(async () => release());
    await flush();
    expect(asked.filter((id) => id === "g1")).toHaveLength(1);
    expect(audio!.getAttribute("src")).toBe(urlOf("g1"));
    expect(player.current!.playing).toBe(true);
  });

  it("a newer press still supersedes the joined lookup", async () => {
    playsSucceed();
    const { release } = heldLookups();
    const player = await mountWithGrid({ source: "grid", label: "LATEST", items: grid });
    await act(async () => player.current!.play(grid[0]));
    await flush();
    await act(async () => player.current!.next()); // joins g1's prefetch
    await act(async () => player.current!.next()); // g2: its own lookup
    await flush();
    expect(player.current!.current?.id).toBe("g2");
    await act(async () => release());
    await flush();
    expect(player.current!.current?.id).toBe("g2");
    expect(audio!.getAttribute("src")).toBe(urlOf("g2"));
  });
});

/** Let lookups resolve under fake timers (flush() would wait on a faked setTimeout). */
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));

describe("records with no preview", () => {
  it("next passes over them after 400 ms with a note, at most 3 in a row, then stops with the error", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    playsSucceed();
    const items = Array.from({ length: 7 }, (_, i) => mk(`m${i}`));
    lookups({ m1: null, m2: null, m4: null, m5: null, m6: null });
    const player = await mount();
    await act(async () => player.current!.playFrom({ source: "crate", label: "C", items }, 0));
    await settle();
    // m1 and m2 have none: two skips, landing on m3.
    await act(async () => player.current!.next());
    await settle();
    expect(player.current!.current?.id).toBe("m1");
    expect(player.current!.skipNote).toBe("No preview — skipped 1");
    expect(player.current!.error).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(400)));
    expect(player.current!.current?.id).toBe("m2");
    expect(player.current!.skipNote).toBe("No preview — skipped 2");
    await act(async () => void (await vi.advanceTimersByTimeAsync(400)));
    expect(player.current!.current?.id).toBe("m3");
    expect(player.current!.hasAudio).toBe(true);
    // A fresh press starts a new run: m4, m5, m6 have none — three skips, then it stops on m6.
    await act(async () => player.current!.next());
    await settle();
    expect(player.current!.current?.id).toBe("m4");
    await act(async () => void (await vi.advanceTimersByTimeAsync(400)));
    expect(player.current!.current?.id).toBe("m5");
    await act(async () => void (await vi.advanceTimersByTimeAsync(400)));
    expect(player.current!.current?.id).toBe("m6");
    expect(player.current!.skipNote).toBe("No preview — skipped 3");
    // m6 is the end of the list: nothing to skip to, so the normal error and Retry.
    await act(async () => void (await vi.advanceTimersByTimeAsync(400)));
    expect(player.current!.current?.id).toBe("m6");
    expect(player.current!.error).toBe("No preview");
  });

  it("the cap: a fourth record in a row with no preview stops there", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    playsSucceed();
    const items = Array.from({ length: 7 }, (_, i) => mk(`n${i}`));
    lookups({ n1: null, n2: null, n3: null, n4: null });
    const player = await mount();
    await act(async () => player.current!.playFrom({ source: "crate", label: "C", items }, 0));
    await settle();
    await act(async () => player.current!.next());
    await settle();
    for (let i = 0; i < 3; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(400)));
    expect(player.current!.current?.id).toBe("n4");
    expect(player.current!.error).toBe("No preview");
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)));
    expect(player.current!.current?.id).toBe("n4");
  });

  it("a tap never auto-skips", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    playsSucceed();
    lookups({ t1: null });
    const player = await mountWithGrid({ source: "grid", label: "LATEST", items: [mk("t0"), mk("t1"), mk("t2")] });
    await act(async () => player.current!.play(mk("t1")));
    await settle();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
    expect(player.current!.current?.id).toBe("t1");
    expect(player.current!.error).toBe("No preview");
    expect(player.current!.skipNote).toBeNull();
  });
});

describe("stop()", () => {
  it("clears the queue with the track", async () => {
    playsSucceed();
    cachePreview("z0", urlOf("z0"));
    const player = await mount();
    await act(async () => player.current!.playFrom({ source: "crate", label: "C", items: [mk("z0"), mk("z1")] }, 0));
    expect(player.current!.queue).not.toBeNull();
    await act(async () => player.current!.stop());
    expect(player.current!.queue).toBeNull();
    expect(player.current!.current).toBeNull();
    expect(player.current!.lastMove).toBeNull();
  });
});

describe("a consumer that re-registers its shuffle picker on every player change", () => {
  it("(today's ReleaseGrid) doesn't loop: the null → fn flip in one commit changes nothing", async () => {
    playsSucceed();
    lookups({});
    let renders = 0;
    function LegacyGrid() {
      const player = usePlayer();
      renders++;
      useEffect(() => {
        player.setNextProvider(() => mk("pick"));
        return () => player.setNextProvider(null);
      }, [player]);
      return null;
    }
    const ref: { current: Player | null } = { current: null };
    render(
      <PlayerProvider>
        <LegacyGrid />
        <Capture into={ref} />
      </PlayerProvider>
    );
    await act(async () => {});
    await act(async () => ref.current!.play(mk("solo")));
    await flush();
    await act(async () => ref.current!.toggleShuffle());
    await flush();
    await flush();
    const settled = renders;
    expect(ref.current!.queue?.canNext).toBe(true); // shuffle on a single: the picker is next
    await flush();
    expect(renders).toBe(settled);
    expect(renders).toBeLessThan(20);
    // And ⏭ plays the pick.
    await act(async () => ref.current!.next());
    expect(ref.current!.current?.id).toBe("pick");
  });
});

describe("an address that has run out", () => {
  const FRESH = "/api/preview/stream?src=fresh";
  const lookups = (answer: () => string | null) =>
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      const url = answer();
      return url ? Response.json({ previewUrl: url }) : new Response("{}", { status: 404 });
    });
  const dies = () => act(async () => void audio!.dispatchEvent(new Event("error")));

  it("is asked for again, once, and the new one plays", async () => {
    const asked = lookups(() => FRESH);
    cachePreview(release.id, PREVIEW);
    const player = await mount();
    await act(async () => player.current!.play(release));
    await flush();
    expect(asked).not.toHaveBeenCalled();
    await dies();
    await flush();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked.mock.calls[0][1]).toMatchObject({ cache: "reload" });
    expect(audio!.getAttribute("src")).toBe(FRESH);
    expect(getCachedPreview(release.id)).toBe(FRESH);
    expect(player.current!.error).toBeNull();
    // The new one is dead too: that is an error, not a loop.
    await dies();
    await flush();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(player.current!.error).toBe("Couldn’t load this preview");
    expect(getCachedPreview(release.id)).toBeUndefined();
  });

  it("is replaced in the album it came from", async () => {
    lookups(() => FRESH);
    const player = await mount();
    const tracks = [1, 2].map((n) => ({ ...release, id: `r1#${n}`, title: `Track ${n}` }));
    await act(async () => player.current!.playFrom({ source: "album", label: "Untrue", items: tracks, urls: [PREVIEW, `${PREVIEW}?2`] }, 0));
    await flush();
    await dies();
    await flush();
    expect(audio!.getAttribute("src")).toBe(FRESH);
    await act(async () => player.current!.next());
    await flush();
    expect(player.current!.current?.id).toBe("r1#2");
    await act(async () => player.current!.previous());
    await flush();
    expect(audio!.getAttribute("src")).toBe(FRESH);
  });

  it("does not stop a list that is playing through", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    lookups(() => `${FRESH}&n=${Math.random()}`);
    const player = await mount();
    const list = [1, 2].map((n) => ({ ...release, id: `s${n}`, title: `Song ${n}` }));
    await act(async () => player.current!.playFrom({ source: "crate", label: "Crate", items: [release, ...list] }, 0));
    await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
    await act(async () => player.current!.next());
    await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
    expect(player.current!.current?.id).toBe("s1");
    // Prefetched, so it was a kept address; the new one fails as well.
    await dies();
    await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
    await dies();
    await act(async () => void (await vi.advanceTimersByTimeAsync(3000)));
    expect(player.current!.current?.id).toBe("s2");
    expect(player.current!.error).toBeNull();
  });
});

/** On a slow line there is a long wait between play() and a sound, and pause has to work in it. */
describe("pause while it is still loading", () => {
  /** play() waits for data that never comes; pause() or a new src turns it down, as a browser does. */
  const slowLine = () => {
    let refuse: ((e: Error) => void) | null = null;
    vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(function (this: HTMLMediaElement) {
      plays += 1;
      Object.defineProperty(this, "paused", { value: false, configurable: true });
      this.dispatchEvent(new Event("play"));
      return new Promise((_, no) => (refuse = no));
    });
    vi.mocked(HTMLMediaElement.prototype.pause).mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, "paused", { value: true, configurable: true });
      this.dispatchEvent(new Event("pause"));
      refuse?.(Object.assign(new Error("interrupted"), { name: "AbortError" }));
      refuse = null;
    });
  };

  for (const kept of [true, false]) {
    it(`stays paused, with nothing wrong (${kept ? "an address we had" : "one just looked up"})`, async () => {
      slowLine();
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ previewUrl: PREVIEW }), { status: 200 })));
      if (kept) cachePreview(release.id, PREVIEW);
      const p: { current: Player | null } = { current: null };
      render(
        <PlayerProvider>
          <Capture into={p} />
        </PlayerProvider>
      );
      await act(async () => {
        void p.current!.play(release);
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(p.current!.playing).toBe(true);
      const before = plays;
      await act(async () => {
        p.current!.toggle();
        await new Promise((r) => setTimeout(r, 260));
      });
      expect(plays).toBe(before);
      expect(p.current!.playing).toBe(false);
      expect(p.current!.error).toBeNull();
      expect(p.current!.loading).toBe(false);
      // And play is still play.
      await act(async () => {
        p.current!.toggle();
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(plays).toBe(before + 1);
      expect(p.current!.playing).toBe(true);
      vi.unstubAllGlobals();
    });
  }
});

/* ── a bad connection ──────────────────────────────────────────────── */

const online = (on: boolean) => Object.defineProperty(navigator, "onLine", { value: on, configurable: true });

describe("when nobody could be asked, it doesn't say there is no preview", () => {
  afterEach(() => online(true));
  const answers = (...r: (() => Promise<Response>)[]) => {
    const spy = vi.spyOn(globalThis, "fetch");
    r.forEach((f) => spy.mockImplementationOnce(f));
    return spy;
  };
  const status = (n: number) => () => Promise.resolve(new Response("{}", { status: n }));
  const dropped = () => Promise.reject(new TypeError("Failed to fetch"));

  it("a 404 is an answer, a 502 and a dropped line are not", async () => {
    playsSucceed();
    const player = await mount();
    answers(status(404));
    await act(async () => player.current!.play(mk("a")));
    expect(player.current!.error).toBe("No preview");
    answers(status(502));
    await act(async () => player.current!.play(mk("b")));
    expect(player.current!.error).toMatch(/^Didn’t load/);
    answers(dropped);
    await act(async () => player.current!.play(mk("c")));
    expect(player.current!.error).toMatch(/^Didn’t load/);
  });

  it("offline, it says so, and plays when the connection comes back", async () => {
    playsSucceed();
    const player = await mount();
    online(false);
    answers(dropped);
    await act(async () => player.current!.play(mk("a")));
    expect(player.current!.error).toMatch(/offline/);
    online(true);
    vi.useFakeTimers();
    lookups({});
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(player.current!.error).toBeNull();
    expect(player.current!.playing).toBe(true);
    expect(audio!.getAttribute("src")).toBe(urlOf("a"));
  });

  it("doesn't start by itself once something else was pressed, or long after", async () => {
    playsSucceed();
    const player = await mount();
    online(false);
    answers(dropped);
    await act(async () => player.current!.play(mk("a")));
    await act(async () => player.current!.stop());
    online(true);
    vi.useFakeTimers();
    const { asked } = lookups({});
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(asked).toEqual([]);

    online(false);
    answers(dropped);
    await act(async () => player.current!.play(mk("a")));
    asked.length = 0;
    await act(async () => void (await vi.advanceTimersByTimeAsync(10 * 60_000)));
    online(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(asked).toEqual([]);
  });

  it("offline, next doesn't run through the crate calling every record empty", async () => {
    playsSucceed();
    const items = [mk("a"), mk("b"), mk("c"), mk("d")];
    const player = await mountWithGrid({ source: "grid", label: "Wall", items });
    lookups({});
    await act(async () => player.current!.play(items[0]));
    await flush();
    _resetPreviewCache(); // the next one had been looked up ahead of time
    vi.useFakeTimers();
    online(false);
    vi.spyOn(globalThis, "fetch").mockImplementation(dropped);
    await act(async () => {
      player.current!.next();
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(player.current!.current!.id).toBe("b");
    expect(player.current!.skipNote).toBeNull();
    expect(player.current!.error).toMatch(/offline/);
  });
});

describe("a lookup that never answers", () => {
  const never = () => new Promise<Response>(() => {});
  /** Like the browser's: hangs until its signal says stop. */
  const hangs = (_: unknown, init?: RequestInit) =>
    new Promise<Response>((_ok, no) => init?.signal?.addEventListener("abort", () => no(new DOMException("Aborted", "AbortError"))));

  it("is given up on, and says so", async () => {
    playsSucceed();
    const player = await mount();
    vi.useFakeTimers();
    vi.spyOn(globalThis, "fetch").mockImplementation(hangs as typeof fetch);
    await act(async () => void player.current!.play(mk("a")));
    expect(player.current!.loading).toBe(true);
    await act(async () => void (await vi.advanceTimersByTimeAsync(23_000)));
    expect(player.current!.loading).toBe(false);
    expect(player.current!.error).toMatch(/^Didn’t load/);
  });

  it("can be called off with the main key, and asked for again", async () => {
    playsSucceed();
    const player = await mount();
    vi.spyOn(globalThis, "fetch").mockImplementation(never as typeof fetch);
    await act(async () => void player.current!.play(mk("a")));
    await act(async () => player.current!.toggle());
    expect(player.current!.loading).toBe(false);
    expect(player.current!.error).toBeNull();
    expect(player.current!.current!.id).toBe("a");
    lookups({});
    await act(async () => player.current!.play(mk("a")));
    await flush();
    expect(player.current!.playing).toBe(true);
  });

  it("is asked for again by the key that called it off, wherever that is", async () => {
    playsSucceed();
    const player = await mount();
    vi.spyOn(globalThis, "fetch").mockImplementation(never as typeof fetch);
    await act(async () => void player.current!.play(mk("a")));
    await act(async () => player.current!.toggle());
    expect(player.current!.loading).toBe(false);
    await act(async () => player.current!.toggle());
    expect(player.current!.loading).toBe(true);
    await act(async () => player.current!.toggle());
    lookups({});
    await act(async () => player.current!.toggle());
    await flush();
    expect(player.current!.playing).toBe(true);
    expect(player.current!.current!.id).toBe("a");
  });

  it("and so is one that failed", async () => {
    playsSucceed();
    const player = await mount();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("", { status: 502 }));
    await act(async () => void player.current!.play(mk("a")));
    await flush();
    expect(player.current!.error).toMatch(/^Didn’t load/);
    lookups({});
    await act(async () => player.current!.toggle());
    await flush();
    expect(player.current!.error).toBeNull();
    expect(player.current!.playing).toBe(true);
  });

  it("an answer that turns up after it was called off plays nothing", async () => {
    playsSucceed();
    const player = await mount();
    let land: (r: Response) => void = () => {};
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise<Response>((r) => (land = r)));
    await act(async () => void player.current!.play(mk("a")));
    await act(async () => player.current!.toggle());
    await act(async () => land(new Response(JSON.stringify({ previewUrl: urlOf("a") }), { status: 200 })));
    await flush();
    expect(player.current!.playing).toBe(false);
    expect(audio!.getAttribute("src")).not.toBe(urlOf("a"));
  });
});

describe("a sound that never arrives, or runs dry", () => {
  const says = (what: string) => act(async () => void audio!.dispatchEvent(new Event(what)));
  async function started() {
    playsSucceed();
    const player = await mount();
    await act(async () => player.current!.playDirect(release, PREVIEW));
    vi.useFakeTimers();
    return player;
  }

  it("spins once it has kept us waiting, and stops when the sound comes", async () => {
    const player = await started();
    await says("waiting");
    expect(player.current!.loading).toBe(false);
    await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
    expect(player.current!.loading).toBe(true);
    expect(player.current!.hasAudio).toBe(true);
    await says("playing");
    expect(player.current!.loading).toBe(false);
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
    expect(player.current!.error).toBeNull();
    expect(player.current!.playing).toBe(true);
  });

  it("pausing it ends the wait", async () => {
    const player = await started();
    await says("waiting");
    await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
    await act(async () => player.current!.toggle());
    expect(player.current!.loading).toBe(false);
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
    expect(player.current!.error).toBeNull();
  });

  it("is not waited for past its limit", async () => {
    const player = await started();
    vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(new Response("{}", { status: 502 })));
    await says("waiting");
    await act(async () => void (await vi.advanceTimersByTimeAsync(23_000)));
    expect(player.current!.playing).toBe(false);
    expect(player.current!.loading).toBe(false);
    expect(player.current!.error).toMatch(/^Didn’t load/);
  });

  it("is given up on once, not started again by the play() it cut short", async () => {
    lookups({});
    const waits = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, "paused", { value: false, configurable: true });
      this.dispatchEvent(new Event("play"));
      this.dispatchEvent(new Event("waiting"));
      return new Promise((_, no) => this.addEventListener("pause", () => no(new DOMException("cut short", "AbortError")), { once: true }));
    });
    const player = await mount();
    vi.useFakeTimers();
    await act(async () => void player.current!.play(mk("a")));
    waits.mockClear();
    await act(async () => void (await vi.advanceTimersByTimeAsync(25_000)));
    expect(player.current!.error).toMatch(/^Didn’t load/);
    expect(player.current!.loading).toBe(false);
    expect(waits).not.toHaveBeenCalled();
  });
});

describe("a preview that fails", () => {
  const other = { ...release, id: "r2", title: "Raver" } as Release;
  const fail = () => act(async () => void audio!.dispatchEvent(new Event("error")));
  const playing = async () => {
    plays = 1; // allowed from the start
    const player = await mount();
    cachePreview(release.id, PREVIEW);
    await act(async () => player.current!.play(release));
    await flush();
    expect(player.current!.playing).toBe(true);
    return player;
  };

  it("doesn't start again by itself after it was paused", async () => {
    const asked = vi.fn(async (_: string) => Response.json({ previewUrl: "https://audio.example/new.m4a" }));
    vi.stubGlobal("fetch", asked);
    const player = await playing();
    await act(async () => player.current!.toggle());
    await fail();
    await flush();
    expect(asked).not.toHaveBeenCalled();
    expect(player.current).toMatchObject({ playing: false, loading: false, error: null });
    // Wanted again, it is looked up again.
    await act(async () => player.current!.toggle());
    await flush();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(player.current!.playing).toBe(true);
    vi.unstubAllGlobals();
  });

  it("isn't held against the song that was asked for since", async () => {
    let answer!: (r: Response) => void;
    vi.stubGlobal("fetch", () => new Promise((r) => (answer = r)));
    const player = await playing();
    await act(async () => void player.current!.play(other));
    await fail();
    expect(player.current).toMatchObject({ loading: true, error: null });
    expect(player.current!.current!.id).toBe("r2");
    await act(async () => answer(Response.json({ previewUrl: "https://audio.example/raver.m4a" })));
    await flush();
    expect(player.current!.playing).toBe(true);
    vi.unstubAllGlobals();
  });
});
