import { beforeEach, describe, expect, it, vi } from "vitest";
import { appleEngine } from "@/lib/connect/apple";
import type { Release } from "@/lib/types";

/** Apple's MusicKit, played by the test. */
const kit = vi.hoisted(() => ({
  isAuthorized: true,
  storefrontId: "gb",
  playbackState: 0,
  on: {} as Record<string, (e: { state: number }) => void>,
  addEventListener(name: string, cb: (e: { state: number }) => void) {
    this.on[name] = cb;
  },
  async setQueue() {},
  async play() {},
}));
vi.mock("@/lib/dsp/apple", () => ({ loadMusicKit: async () => kit, songIdsFor: async () => ["1"], amApi: vi.fn(), authorizeApple: vi.fn() }));

const [LOADING, PLAYING, PAUSED, ENDED, SEEKING, WAITING, STALLED] = [1, 2, 3, 5, 6, 8, 9];
const is = (state: number) => {
  kit.playbackState = state;
  kit.on.playbackStateDidChange({ state });
};
const song = { id: "a", artist: "A", title: "T", type: "single", tags: [] } as unknown as Release;

describe("whole songs from Apple Music", () => {
  let engine: ReturnType<typeof appleEngine>;
  beforeEach(async () => {
    engine = appleEngine();
    await engine.start(song, 0, new AbortController().signal);
  });

  it("is still on while it stops to load, so the key that says Pause pauses", () => {
    is(LOADING);
    expect(engine.isPlaying()).toBe(false);
    is(PLAYING);
    for (const between of [WAITING, STALLED, SEEKING]) {
      is(between);
      expect(engine.isPlaying()).toBe(true);
    }
    is(PAUSED);
    is(SEEKING); // moved along while it is paused
    expect(engine.isPlaying()).toBe(false);
  });

  it("is off when it has ended", () => {
    is(PLAYING);
    is(ENDED);
    expect(engine.isPlaying()).toBe(false);
  });
});
