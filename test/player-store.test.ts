import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { createElement, useEffect } from "react";
import { renderToString } from "react-dom/server";
import {
  _resetPlayerStore,
  getTrackState,
  publishTrack,
  subscribeTrack,
  useTrackState,
  type TrackState,
} from "@/lib/playerStore";
import { PlayerProvider, usePlayerActions, type PlayerActions } from "@/components/player/PlayerProvider";
import { _resetPreviewCache, cachePreview } from "@/lib/previewCache";
import type { Release } from "@/lib/types";

const r = (id: string): Release =>
  ({
    id,
    artist: `Artist ${id}`,
    title: `Title ${id}`,
    type: "album",
    artwork_url: "",
    release_date: "2026-01-01",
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
  }) as Release;

beforeEach(() => _resetPlayerStore());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  _resetPlayerStore();
});

/** A tile: counts its renders, shows its state. */
const renders = new Map<string, number>();
const seen = new Map<string, TrackState>();
function Tile({ id, exact }: { id: string; exact?: boolean }) {
  const s = useTrackState(id, exact ? { exact: true } : undefined);
  renders.set(id, (renders.get(id) ?? 0) + 1);
  seen.set(id, s);
  return null;
}
const counts = () => new Map(renders);
const changed = (before: Map<string, number>) =>
  [...renders.entries()].filter(([id, n]) => n !== before.get(id)).map(([id]) => id).sort();

describe("the per-id store", () => {
  beforeEach(() => {
    renders.clear();
    seen.clear();
  });

  it("60 subscribers: a skip re-renders exactly the old and the new tile", async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `t${i}`);
    render(createElement("div", null, ids.map((id) => createElement(Tile, { key: id, id }))));
    await act(async () => publishTrack({ id: "t3", playing: true, loading: false }));
    expect(seen.get("t3")).toBe("playing");

    let before = counts();
    await act(async () => publishTrack({ id: "t4", playing: true, loading: false }));
    expect(changed(before)).toEqual(["t3", "t4"]);
    expect(seen.get("t3")).toBeNull();
    expect(seen.get("t4")).toBe("playing");

    // Pause / resume: only the current tile.
    before = counts();
    await act(async () => publishTrack({ id: "t4", playing: false, loading: false }));
    expect(changed(before)).toEqual(["t4"]);
    expect(seen.get("t4")).toBe("paused");

    // The same state again: nobody.
    before = counts();
    await act(async () => publishTrack({ id: "t4", playing: false, loading: false }));
    expect(changed(before)).toEqual([]);
  });

  it("matches by base id by default (an album tile lights for its track), exactly on request", async () => {
    render(
      createElement(
        "div",
        null,
        createElement(Tile, { id: "a" }),
        createElement(Tile, { id: "a#2", exact: true }),
        createElement(Tile, { id: "a#3", exact: true }),
        createElement(Tile, { id: "b" })
      )
    );
    await act(async () => publishTrack({ id: "a#3", playing: true, loading: false }));
    expect(seen.get("a")).toBe("playing");
    expect(seen.get("a#3")).toBe("playing");
    expect(seen.get("a#2")).toBeNull();
    expect(seen.get("b")).toBeNull();

    // Track to track within the album: the album tile stays lit and doesn't re-render for nothing.
    const before = counts();
    await act(async () => publishTrack({ id: "a#2", playing: true, loading: false }));
    expect(seen.get("a#2")).toBe("playing");
    expect(seen.get("a#3")).toBeNull();
    expect(changed(before)).toEqual(["a#2", "a#3"]);
  });

  it("loading wins over playing; nothing current is null", () => {
    publishTrack({ id: "x", playing: true, loading: true });
    expect(getTrackState("x")).toBe("loading");
    publishTrack({ id: null, playing: false, loading: false });
    expect(getTrackState("x")).toBeNull();
  });

  it("notifies only the keys of the old and the new record", () => {
    const hits: string[] = [];
    for (const k of ["a", "a#1", "b", "c"]) subscribeTrack(k, () => hits.push(k));
    publishTrack({ id: "a#1", playing: true, loading: false });
    expect(hits.sort()).toEqual(["a", "a#1"]);
    hits.length = 0;
    publishTrack({ id: "b", playing: true, loading: false });
    expect(hits.sort()).toEqual(["a", "a#1", "b"]);
  });

  it("the server snapshot is null", () => {
    publishTrack({ id: "s", playing: true, loading: false });
    function Probe() {
      return createElement("span", null, String(useTrackState("s")));
    }
    expect(renderToString(createElement(Probe))).toBe("<span>null</span>");
  });
});

describe("through the provider", () => {
  let audio: HTMLAudioElement | null = null;
  const RealAudio = window.Audio;
  beforeEach(() => {
    renders.clear();
    seen.clear();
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
      Object.defineProperty(this, "paused", { value: false, configurable: true });
      this.dispatchEvent(new Event("play"));
      return Promise.resolve();
    });
  });
  afterEach(() => {
    (window as unknown as { Audio: unknown }).Audio = RealAudio;
  });

  it("60 tiles: next, previous and pause each re-render at most 2; the actions keep one identity", async () => {
    const items = Array.from({ length: 60 }, (_, i) => r(`p${i}`));
    const urls = items.map((x) => `https://audio.example/${x.id}.m4a`);
    const ref: { current: PlayerActions | null; seen: Set<PlayerActions> } = { current: null, seen: new Set() };
    function Capture() {
      const a = usePlayerActions();
      useEffect(() => {
        ref.current = a;
        ref.seen.add(a);
      });
      return null;
    }
    render(
      createElement(
        PlayerProvider,
        null,
        createElement(Capture),
        items.map((x) => createElement(Tile, { key: x.id, id: x.id }))
      )
    );
    await act(async () => {});
    await act(async () => ref.current!.playFrom({ source: "album", label: "A", items, urls }, 10));
    expect(seen.get("p10")).toBe("playing");

    let before = counts();
    await act(async () => ref.current!.next());
    expect(changed(before)).toEqual(["p10", "p11"]);
    expect(seen.get("p11")).toBe("playing");

    before = counts();
    await act(async () => ref.current!.previous());
    expect(changed(before)).toEqual(["p10", "p11"]);

    before = counts();
    await act(async () => ref.current!.toggle());
    expect(changed(before)).toEqual(["p10"]);
    expect(seen.get("p10")).toBe("paused");

    expect(ref.seen.size).toBe(1);
  });
});

describe("through the provider, with a browser's timing", () => {
  // Media events arrive as tasks, after the call that caused them, and the
  // preview lookup is a real round-trip — the order a tile sees in a browser.
  let audio: HTMLAudioElement | null = null;
  const RealAudio = window.Audio;
  let lookupMs = 5;
  /** Every state each tile went through, in order. */
  const trail = new Map<string, TrackState[]>();
  function TrailTile({ id }: { id: string }) {
    const s = useTrackState(id);
    renders.set(id, (renders.get(id) ?? 0) + 1);
    trail.set(id, [...(trail.get(id) ?? []), s]);
    return null;
  }
  beforeEach(() => {
    renders.clear();
    trail.clear();
    lookupMs = 5;
    (window as unknown as { Audio: unknown }).Audio = function () {
      audio = document.createElement("audio");
      return audio;
    };
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, "paused", { value: true, configurable: true });
      setTimeout(() => this.dispatchEvent(new Event("pause")), 0);
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, "paused", { value: false, configurable: true });
      setTimeout(() => this.dispatchEvent(new Event("play")), 0);
      return Promise.resolve();
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const title = new URL(String(input), "http://x").searchParams.get("title") ?? "";
      await new Promise((res) => setTimeout(res, lookupMs));
      return new Response(JSON.stringify({ previewUrl: `https://audio.example/${title}.m4a` }), { status: 200 });
    });
  });
  afterEach(() => {
    (window as unknown as { Audio: unknown }).Audio = RealAudio;
    _resetPreviewCache();
  });
  const wait = (ms: number) => act(async () => void (await new Promise((res) => setTimeout(res, ms))));

  async function mountGrid(items: Release[], pool?: () => Release | null) {
    const ref: { current: PlayerActions | null } = { current: null };
    function Grid() {
      const a = usePlayerActions();
      useEffect(() => {
        ref.current = a;
        a.setContextProvider(() => ({ source: "grid", label: "LATEST", items }));
        if (pool) a.setShufflePool(pool);
      }, [a]);
      return null;
    }
    render(
      createElement(PlayerProvider, null, createElement(Grid), items.map((x) => createElement(TrailTile, { key: x.id, id: x.id })))
    );
    await act(async () => {});
    return ref;
  }
  const items = Array.from({ length: 60 }, (_, i) => r(`g${i}`));
  const since = (b: Map<string, number>) =>
    [...renders.entries()].filter(([id, n]) => n !== b.get(id)).map(([id, n]) => `${id}×${n - (b.get(id) ?? 0)}`).sort();

  it("a skip that has to look its preview up re-renders the old tile and the new one, once each", async () => {
    const ref = await mountGrid(items);
    await act(async () => ref.current!.play(items[10]));
    await wait(40);
    await act(async () => ref.current!.next());
    await wait(40);
    _resetPreviewCache(); // as though g12's prefetch hadn't landed yet
    const before = counts();
    await act(async () => ref.current!.next());
    await wait(40);
    expect(since(before)).toEqual(["g11×1", "g12×1"]);
    expect(trail.get("g12")!.at(-1)).toBe("playing");
  });

  it("so does a taste-pool skip in a grid shuffle, which can never be prefetched", async () => {
    let n = 30;
    const ref = await mountGrid(items, () => items[n++]);
    await act(async () => ref.current!.play(items[10]));
    await wait(40);
    await act(async () => ref.current!.toggleShuffle());
    await wait(40);
    const before = counts();
    await act(async () => ref.current!.next());
    await wait(40);
    expect(since(before)).toEqual(["g10×1", "g30×1"]);
  });

  it("…and a skip from a paused track", async () => {
    for (const x of items) cachePreview(x.id, `https://audio.example/${x.title}.m4a`);
    const ref = await mountGrid(items);
    await act(async () => ref.current!.play(items[10]));
    await wait(20);
    await act(async () => ref.current!.toggle());
    await wait(20);
    const before = counts();
    await act(async () => ref.current!.next());
    await wait(20);
    expect(since(before)).toEqual(["g10×1", "g11×1"]);
    expect(trail.get("g11")!.at(-1)).toBe("playing");
  });

  it("a lookup that outlasts the grace still shows its tile loading", async () => {
    lookupMs = 400;
    const ref = await mountGrid(items);
    await act(async () => void ref.current!.play(items[5]));
    await wait(20);
    expect(trail.get("g5")!.at(-1)).toBe("playing"); // the press, at once
    await wait(250);
    expect(trail.get("g5")!.at(-1)).toBe("loading"); // past the grace: a spinner
    await wait(300);
    expect(trail.get("g5")!.slice(1)).toEqual(["playing", "loading", "playing"]);
  });

  it("a failed start doesn't leave the tile lit", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() =>
      Promise.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" }))
    );
    cachePreview("g7", "https://audio.example/g7.m4a");
    const ref = await mountGrid(items);
    await act(async () => ref.current!.play(items[7]));
    await wait(40);
    expect(trail.get("g7")!.at(-1)).toBe("paused");
  });
});
