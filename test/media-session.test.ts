import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { createElement, useEffect } from "react";
import {
  albumFor,
  artworkFor,
  clearMediaSession,
  setMediaPosition,
  syncMediaSession,
  type SessionActions,
} from "@/lib/mediaSession";
import type { QueueInfo } from "@/lib/queue";
import { PlayerProvider, usePlayer } from "@/components/player/PlayerProvider";
import type { Release } from "@/lib/types";

const r = (id: string, title = `Title ${id}`, extra: Partial<Release> = {}): Release =>
  ({
    id,
    artist: "Massive Attack",
    title,
    type: "album",
    artwork_url: "https://i.scdn.co/image/abc",
    release_date: "1998-04-20",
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
    ...extra,
  }) as Release;

const info = (o: Partial<QueueInfo> = {}): QueueInfo => ({
  source: "crate",
  label: "SUMMER CRATE",
  pos: 1,
  len: 3,
  canNext: true,
  canPrev: true,
  upNext: null,
  ...o,
});

/** A recording navigator.mediaSession, as an init script would install it. */
function stubSession() {
  const handlers = new Map<string, unknown>();
  const session = {
    metadata: null as unknown,
    playbackState: "none" as MediaSessionPlaybackState,
    setActionHandler: vi.fn((a: string, h: unknown) => {
      handlers.set(a, h);
    }),
    setPositionState: vi.fn(),
  };
  Object.defineProperty(navigator, "mediaSession", { value: session, configurable: true });
  class MediaMetadataStub {
    title: string;
    artist: string;
    album: string;
    artwork: MediaImage[];
    constructor(init: MediaMetadataInit) {
      this.title = init.title ?? "";
      this.artist = init.artist ?? "";
      this.album = init.album ?? "";
      this.artwork = [...(init.artwork ?? [])];
    }
  }
  vi.stubGlobal("MediaMetadata", MediaMetadataStub);
  return { session, handlers };
}

function unstubSession() {
  delete (navigator as unknown as { mediaSession?: unknown }).mediaSession;
  vi.unstubAllGlobals();
}

const actions = (): SessionActions & Record<string, ReturnType<typeof vi.fn>> =>
  ({
    play: vi.fn(),
    pause: vi.fn(),
    stop: vi.fn(),
    seekTo: vi.fn(),
    next: vi.fn(),
    previous: vi.fn(),
  }) as never;

describe("syncMediaSession", () => {
  let s: ReturnType<typeof stubSession>;
  beforeEach(() => {
    clearMediaSession();
    s = stubSession();
  });
  afterEach(() => {
    clearMediaSession();
    unstubSession();
  });

  it("registers play, pause, stop, seekto and both track keys, each calling the action", () => {
    const a = actions();
    syncMediaSession({ current: r("1"), playing: true, queue: info() }, a);
    for (const k of ["play", "pause", "stop", "seekto", "previoustrack", "nexttrack"]) {
      expect(typeof s.handlers.get(k), k).toBe("function");
    }
    (s.handlers.get("nexttrack") as () => void)();
    (s.handlers.get("previoustrack") as () => void)();
    (s.handlers.get("seekto") as (d: MediaSessionActionDetails) => void)({ action: "seekto", seekTime: 12 });
    (s.handlers.get("pause") as () => void)();
    (s.handlers.get("stop") as () => void)();
    expect(a.next).toHaveBeenCalledTimes(1);
    expect(a.previous).toHaveBeenCalledTimes(1);
    expect(a.seekTo).toHaveBeenCalledWith(12);
    expect(a.pause).toHaveBeenCalledTimes(1);
    expect(a.stop).toHaveBeenCalledTimes(1);
    expect(s.session.playbackState).toBe("playing");
  });

  it("nexttrack is null when there is nothing next, so the OS greys it out", () => {
    syncMediaSession({ current: r("1"), playing: false, queue: info({ canNext: false }) }, actions());
    expect(s.handlers.get("nexttrack")).toBeNull();
    expect(typeof s.handlers.get("previoustrack")).toBe("function");
    expect(s.session.playbackState).toBe("paused");
  });

  it("seekbackward and seekforward are explicitly null, so iOS shows the track keys", () => {
    syncMediaSession({ current: r("1"), playing: true, queue: info() }, actions());
    expect(s.handlers.has("seekbackward")).toBe(true);
    expect(s.handlers.get("seekbackward")).toBeNull();
    expect(s.handlers.has("seekforward")).toBe(true);
    expect(s.handlers.get("seekforward")).toBeNull();
  });

  it("metadata: title and artist; album = the queue label, or the album title for a #n track", () => {
    syncMediaSession({ current: r("1", "Angel"), playing: true, queue: info() }, actions());
    const m = s.session.metadata as MediaMetadata;
    expect(m.title).toBe("Angel");
    expect(m.artist).toBe("Massive Attack");
    expect(m.album).toBe("SUMMER CRATE");

    const track = r("a#3", "Teardrop");
    syncMediaSession({ current: track, playing: true, queue: info({ source: "album", label: "Mezzanine" }) }, actions());
    expect((s.session.metadata as MediaMetadata).album).toBe("Mezzanine");
    // Played outside an album queue: the record names the album.
    expect(albumFor(track, info({ source: "grid", label: "LATEST" }), r("a", "Mezzanine"))).toBe("Mezzanine");
    // Nothing known: no album line rather than the wrong one.
    expect(albumFor(track, info({ source: "grid", label: "LATEST" }), null)).toBe("");
  });

  it("artwork at 96, 256 and 512 from the bar's own URLs", () => {
    const art = artworkFor(r("1"));
    expect(art.map((a) => a.sizes)).toEqual(["96x96", "256x256", "512x512"]);
    expect(art[0].src).toBe(`/_next/image?url=${encodeURIComponent("https://i.scdn.co/image/abc")}&w=96&q=75`);
    const proxied = artworkFor(r("2", "T", { artwork_url: "/api/artwork?artist=a&title=b" }));
    expect(proxied.every((a) => a.src === "/api/artwork?artist=a&title=b")).toBe(true);
    expect(artworkFor(r("3", "T", { artwork_url: "" }))[0].src).toMatch(/^\/api\/artwork\?artist=/);
  });

  it("a record's preview is the song it is of, off that record", () => {
    syncMediaSession({ current: r("1", "Mezzanine"), playing: true, queue: info(), song: { title: "Angel" } }, actions());
    expect(s.session.metadata).toMatchObject({ title: "Angel", album: "Mezzanine" });
    // A song off a track list with no picture of its own is in the record's sleeve.
    expect(artworkFor({ artist: "A", title: "Song", sleeve_title: "Record", artwork_url: "" })[0].src).toContain("title=Record");
  });

  it("doesn't rebuild the metadata (and refetch the artwork) when only play state changes", () => {
    syncMediaSession({ current: r("1"), playing: true, queue: info() }, actions());
    const m = s.session.metadata;
    syncMediaSession({ current: r("1"), playing: false, queue: info({ pos: 1 }) }, actions());
    expect(s.session.metadata).toBe(m);
  });

  it("stop clears the metadata and every handler", () => {
    syncMediaSession({ current: r("1"), playing: true, queue: info() }, actions());
    clearMediaSession();
    expect(s.session.metadata).toBeNull();
    for (const k of ["play", "pause", "stop", "seekto", "previoustrack", "nexttrack", "seekbackward", "seekforward"]) {
      expect(s.handlers.get(k), k).toBeNull();
    }
    expect(s.session.playbackState).toBe("none");
  });

  it("position only with a finite duration", () => {
    setMediaPosition({ duration: NaN, currentTime: 1, playbackRate: 1 });
    setMediaPosition({ duration: Infinity, currentTime: 1, playbackRate: 1 });
    expect(s.session.setPositionState).not.toHaveBeenCalled();
    setMediaPosition({ duration: 30, currentTime: 12, playbackRate: 1 });
    expect(s.session.setPositionState).toHaveBeenCalledWith({ duration: 30, position: 12, playbackRate: 1 });
  });

  it("an action the browser rejects doesn't break the rest", () => {
    s.session.setActionHandler.mockImplementation((a: string, h: unknown) => {
      if (a === "stop") throw new TypeError("unsupported");
      s.handlers.set(a, h);
    });
    expect(() => syncMediaSession({ current: r("1"), playing: true, queue: info() }, actions())).not.toThrow();
    expect(typeof s.handlers.get("nexttrack")).toBe("function");
  });
});

describe("without Media Session", () => {
  it("never throws", () => {
    expect("mediaSession" in navigator).toBe(false);
    expect(() => syncMediaSession({ current: r("1"), playing: true, queue: info() }, actions())).not.toThrow();
    expect(() => setMediaPosition({ duration: 30, currentTime: 1, playbackRate: 1 })).not.toThrow();
    expect(() => clearMediaSession()).not.toThrow();
  });
});

describe("in the provider", () => {
  let audio: HTMLAudioElement | null = null;
  const RealAudio = window.Audio;
  let s: ReturnType<typeof stubSession>;
  beforeEach(() => {
    clearMediaSession();
    s = stubSession();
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
    cleanup();
    (window as unknown as { Audio: unknown }).Audio = RealAudio;
    vi.restoreAllMocks();
    unstubSession();
  });

  it("the lock-screen keys drive next/previous; nexttrack greys at the end; stop clears it all", async () => {
    const items = [r("c1", "One"), r("c2", "Two")];
    const ref: { current: ReturnType<typeof usePlayer> | null } = { current: null };
    function Capture() {
      const p = usePlayer();
      useEffect(() => {
        ref.current = p;
      });
      return null;
    }
    render(createElement(PlayerProvider, null, createElement(Capture)));
    await act(async () => {});
    // Nothing has played: the module isn't even loaded, and nothing is registered.
    expect(s.session.setActionHandler).not.toHaveBeenCalled();
    await act(async () =>
      ref.current!.playFrom({ source: "album", label: "Two Songs", items, urls: ["u1", "u2"] }, 0)
    );
    // lib/mediaSession is loaded on first play.
    await act(async () => {
      await new Promise((res) => setTimeout(res, 0));
    });
    expect((s.session.metadata as MediaMetadata).title).toBe("One");
    expect((s.session.metadata as MediaMetadata).album).toBe("Two Songs");
    await act(async () => (s.handlers.get("nexttrack") as () => void)());
    expect(ref.current!.current?.id).toBe("c2");
    expect((s.session.metadata as MediaMetadata).title).toBe("Two");
    expect(s.handlers.get("nexttrack")).toBeNull();
    await act(async () => (s.handlers.get("previoustrack") as () => void)());
    expect(ref.current!.current?.id).toBe("c1");
    // Keyboard media keys are left to Media Session when it exists (no double skip).
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "MediaTrackNext", bubbles: true }));
    });
    expect(ref.current!.current?.id).toBe("c1");
    await act(async () => ref.current!.stop());
    expect(s.session.metadata).toBeNull();
    expect(s.handlers.get("previoustrack")).toBeNull();
  });
});
