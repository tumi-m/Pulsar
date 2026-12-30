import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useYouTubePlayer } from "@/lib/useYouTubePlayer";

/** The sample page's two videos, one player. As YouTube has it, it can't be told anything before it is ready. */
const made: { videoId: string; ready(): void; log: string[] }[] = [];
class Player {
  constructor(_: HTMLElement, o: { videoId: string; events: { onReady(): void } }) {
    const log: string[] = [];
    const ready = () => {
      Object.assign(this, {
        loadVideoById: (v: { videoId: string; startSeconds: number }) => log.push(`${v.videoId}@${v.startSeconds}`),
        seekTo: (s: number) => log.push(`seek ${s}`),
        playVideo() {},
        getCurrentTime: () => 1,
      });
      o.events.onReady();
    };
    made.push({ videoId: o.videoId, ready, log });
  }
  destroy() {}
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 5))));
afterEach(() => {
  made.length = 0;
  vi.unstubAllGlobals();
});

describe("the video on a sample page", () => {
  const open = async () => {
    vi.stubGlobal("YT", { Player });
    const host = document.createElement("div");
    const hook = renderHook(({ id, on, at }) => {
      const yt = useYouTubePlayer(id, on, at);
      yt.hostRef.current = host;
      return yt;
    }, { initialProps: { id: "source", on: true, at: 10 } });
    await settle();
    expect(made).toHaveLength(1);
    return hook;
  };
  it("plays the other side when that was asked for before it was ready", async () => {
    const hook = await open();
    hook.rerender({ id: "song", on: true, at: 42 });
    await settle();
    act(() => made[0].ready());
    expect(made[0].log).toEqual(["song@42"]);
    expect(hook.result.current.status).toBe("ready");
  });
  it("goes to the moment that was asked for before it was ready", async () => {
    const hook = await open();
    act(() => hook.result.current.seek(75));
    act(() => made[0].ready());
    expect(made[0].log).toEqual(["source@75"]);
    act(() => hook.result.current.seek(80));
    expect(made[0].log.at(-1)).toBe("seek 80");
  });
  it("is left alone when nothing changed", async () => {
    await open();
    act(() => made[0].ready());
    expect(made[0].log).toEqual([]);
  });
});
