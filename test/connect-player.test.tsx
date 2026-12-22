import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { createElement, useLayoutEffect } from "react";
import { PlayerProvider, usePlayer, useTransport, type PlayerActions, type PlayerState } from "@/components/player/PlayerProvider";
import { _resetConnect, listeningWith, setConnect } from "@/lib/connect/store";
import type { ListenEngine } from "@/lib/connect/types";
import type { Release } from "@/lib/types";

/** The player with a streaming service connected: same keys, a different sound. */

const rel = (id: string, title = `Song ${id}`): Release =>
  ({ id, artist: "A", title, type: "single", artwork_url: "", release_date: "2024-01-01", tags: [] }) as unknown as Release;

const fake = vi.hoisted(() => ({ engine: null as unknown, has: new Set<string>(), boom: null as Error | null }));
function makeEngine() {
  let on = false;
  let at = 0;
  const log: string[] = [];
  const engine: ListenEngine & { log: string[]; finish(): void } = {
    id: "spotify",
    log,
    events: { playing() {}, ended() {}, failed() {} },
    async start(r, from) {
      log.push(`start ${r.id}@${from}`);
      if (fake.boom) throw fake.boom;
      if (!fake.has.has(r.id)) return false;
      on = true;
      at = from;
      engine.events.playing(true);
      return true;
    },
    play: () => ((on = true), log.push("play"), engine.events.playing(true)),
    pause: () => ((on = false), log.push("pause"), engine.events.playing(false)),
    seek: (s) => ((at = s), log.push(`seek ${s}`)),
    stop: () => ((on = false), log.push("stop")),
    isPlaying: () => on,
    position: () => ({ at, duration: 200 }),
    finish: () => ((on = false), engine.events.playing(false), engine.events.ended()),
  };
  return engine;
}
vi.mock("@/lib/connect", () => ({
  engineFor: () => fake.engine,
  explain: (e: Error) => ({ message: e.message, signIn: /ended/.test(e.message) }),
}));

let p: PlayerActions & PlayerState;
let t: { elapsed: number; duration: number; progress: number };
const seen = (player: typeof p, transport: typeof t) => {
  p = player;
  t = transport;
};
function Probe() {
  const player = usePlayer();
  const transport = useTransport();
  useLayoutEffect(() => seen(player, transport));
  return null;
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 25))));
let engine: ReturnType<typeof makeEngine>;
let srcs: string[];

beforeEach(async () => {
  localStorage.clear();
  _resetConnect();
  fake.engine = engine = makeEngine();
  fake.has = new Set(["1", "2"]);
  fake.boom = null;
  srcs = [];
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async function (this: HTMLMediaElement) {
    srcs.push(this.getAttribute("src") ?? "");
    this.dispatchEvent(new Event("play"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ previewUrl: "https://x/p.mp3" }))));
  render(createElement(PlayerProvider, null, createElement(Probe)));
  await act(async () => setConnect({ service: "spotify", status: "on" }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("playing from a connected service", () => {
  it("plays the whole song, and the same keys drive it", async () => {
    await act(async () => p.play(rel("1")));
    await settle();
    expect(engine.log).toContain("start 1@0");
    expect(p).toMatchObject({ playing: true, service: "spotify", hasAudio: true, loading: false });
    expect(t.duration).toBe(200);
    await act(async () => p.toggle());
    expect(p.playing).toBe(false);
    await act(async () => p.seek(0.5));
    expect(engine.log).toContain("seek 100");
    await act(async () => p.play(rel("1"))); // the same tile again resumes
    expect(engine.log.filter((l) => l.startsWith("start"))).toHaveLength(1);
    expect(p.playing).toBe(true);
  });

  it("falls back to the preview when the service doesn't have the song", async () => {
    await act(async () => p.play(rel("nope")));
    await settle();
    expect(p).toMatchObject({ service: null, playing: true, skipNote: "Not on Spotify. Playing a preview" });
    expect(srcs.at(-1)).toBe("https://x/p.mp3");
  });

  it("disconnects and keeps playing previews when the sign-in has ended", async () => {
    fake.boom = new Error("Your Spotify sign-in has ended.");
    await act(async () => p.play(rel("1")));
    await settle();
    expect(listeningWith()).toBeNull();
    expect(p).toMatchObject({ service: null, playing: true });
    expect(p.current?.id).toBe("1");
  });

  it("goes on to the next song at the end, without Loop having to be turned off", async () => {
    await act(async () => p.playFrom({ source: "crate", label: "C", items: [rel("1"), rel("2")] }, 0));
    await settle();
    expect(p.mode).toBe("cont");
    await act(async () => engine.finish());
    await settle();
    expect(p.current?.id).toBe("2");
    expect(engine.log).toContain("start 2@0");
  });

  it("repeats the song when Loop was chosen", async () => {
    await act(async () => p.setMode("loop"));
    await act(async () => p.play(rel("1")));
    await settle();
    await act(async () => engine.finish());
    expect(engine.log.slice(-2)).toEqual(["seek 0", "play"]);
  });

  it("plays from a moment, and only with a service", async () => {
    let ok = false;
    await act(async () => void (ok = p.playAt(rel("1"), 43)));
    await settle();
    expect(ok).toBe(true);
    expect(engine.log).toContain("start 1@43");
    await act(async () => void p.playAt(rel("1"), 131)); // already playing it: jump
    expect(engine.log.filter((l) => l.startsWith("start"))).toHaveLength(1);
    expect(engine.log).toContain("seek 131");
    await act(async () => setConnect({ service: null, status: "off" }));
    expect(p.current).toBeNull(); // the song went with the service
    expect(p.playAt(rel("1"), 10)).toBe(false);
  });

  it("the newest press wins while a song is being found", async () => {
    await act(async () => {
      p.play(rel("1"));
      p.play(rel("2"));
    });
    await settle();
    expect(p.current?.id).toBe("2");
    expect(p.playing).toBe(true);
  });
});
