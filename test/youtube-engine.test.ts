import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { youtubeEngine } from "@/lib/connect/youtube";
import type { Release } from "@/lib/types";

/** YouTube's embedded player, played by the test. */
const yt = {
  loaded: [] as string[],
  state: (_: number) => {},
  error: () => {},
};

const rec = (id: string) => ({ id, artist: `A ${id}`, title: `T ${id}`, type: "single", tags: [], youtube_music: `https://music.youtube.com/watch?v=${id.padEnd(11, "x")}` }) as unknown as Release;
const settled = async <T>(p: Promise<T>) => {
  const none = Symbol("waiting");
  await vi.advanceTimersByTimeAsync(0);
  const v = await Promise.race([p, Promise.resolve(none)]);
  return v === none ? "waiting" : v;
};

beforeEach(() => {
  vi.useFakeTimers();
  yt.loaded = [];
  class Player {
    constructor(_: HTMLElement, o: { events: { onReady(): void; onStateChange(e: { data: number }): void; onError(): void } }) {
      yt.state = (data) => o.events.onStateChange({ data });
      yt.error = () => o.events.onError();
      setTimeout(() => o.events.onReady(), 0);
    }
    loadVideoById({ videoId }: { videoId: string }) {
      yt.loaded.push(videoId[0]);
    }
    stopVideo() {}
  }
  vi.stubGlobal("YT", { Player });
  Object.assign(window, { YT: { Player } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.querySelectorAll(".video-well").forEach((n) => n.remove());
});

describe("whole songs from YouTube", () => {
  const start = async (engine: ReturnType<typeof youtubeEngine>, id: string) => {
    const ctl = new AbortController();
    const done = engine.start(rec(id), 0, ctl.signal).catch(() => "aborted");
    await vi.advanceTimersByTimeAsync(5);
    return { ctl, done };
  };

  it("a skip answers for the new song, not the one it left", async () => {
    const engine = youtubeEngine();
    const failed = vi.fn();
    engine.events.failed = failed;
    const a = await start(engine, "a");
    a.ctl.abort();
    const b = await start(engine, "b");
    expect(yt.loaded).toEqual(["a", "b"]);
    expect(await settled(b.done)).toBe("waiting");
    yt.state(1);
    expect(await settled(b.done)).toBe(true); // at once, not when patience runs out
    b.ctl.abort();

    const c = await start(engine, "c");
    c.ctl.abort();
    const d = await start(engine, "d");
    yt.error(); // not allowed outside YouTube
    expect(await settled(d.done)).toBe(false);
    expect(failed).not.toHaveBeenCalled(); // the player goes on to a preview instead
  });

  it("is still on while it stops to load, so the key that says Pause pauses", async () => {
    const engine = youtubeEngine();
    const a = await start(engine, "a");
    yt.state(3);
    expect(engine.isPlaying()).toBe(false);
    yt.state(1);
    await a.done;
    yt.state(3);
    expect(engine.isPlaying()).toBe(true);
    yt.state(2);
    yt.state(3); // moved along while it is paused
    expect(engine.isPlaying()).toBe(false);
    yt.state(1);
    yt.state(0);
    expect(engine.isPlaying()).toBe(false);
  });

  it("leaves the video on screen to be tapped when a phone won't start it", async () => {
    const engine = youtubeEngine();
    const a = await start(engine, "a");
    expect(await settled(a.done)).toBe("waiting");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await settled(a.done)).toBe(true);
    expect(document.querySelector<HTMLElement>(".video-well")!.hidden).toBe(false);
  });
});
