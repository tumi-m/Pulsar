import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Release } from "@/lib/types";

/** Spotify's own player in the page, played by the test, and its Web API. */
const rec = (id: string) => ({ id, artist: `A ${id}`, title: `T ${id}`, type: "single", tags: [], spotify: `https://open.spotify.com/track/track${id.padEnd(12, "0")}` }) as unknown as Release;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

class Player {
  static made: Player[] = [];
  on: Record<string, (d: unknown) => void> = {};
  gone = false;
  constructor() {
    Player.made.push(this);
  }
  get device() {
    return `device${Player.made.indexOf(this)}`;
  }
  addListener(event: string, cb: (d: unknown) => void) {
    this.on[event] = cb;
  }
  async connect() {
    setTimeout(() => this.on.ready({ device_id: this.device }), 1);
    return true;
  }
  disconnect() {
    this.gone = true;
  }
  async pause() {}
  async resume() {}
}

let known: Set<string>;
let played: string[];
beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  Player.made = [];
  known = new Set(["device0", "device1"]);
  played = [];
  Object.assign(window, { Spotify: { Player } });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    const device = /device_id=(\w+)/.exec(url)?.[1];
    if (!device) return json({}, 404);
    if (!known.has(device)) return json({ error: { message: "Device not found" } }, 404);
    played.push(device);
    return new Response(null, { status: 204 });
  });
  const { saveToken } = await import("@/lib/dsp/shared");
  const { LISTEN_SCOPES } = await import("@/lib/dsp/spotify");
  saveToken("spotify", "tok", 3600, { refresh_token: "r", scope: LISTEN_SCOPES });
});
afterEach(() => vi.restoreAllMocks());

const engine = async () => (await import("@/lib/connect/spotify")).spotifyEngine();
const go = (e: Awaited<ReturnType<typeof engine>>, id: string) => e.start(rec(id), 0, new AbortController().signal);

describe("whole songs from Spotify", () => {
  it("comes back by itself when Spotify has forgotten this page: a laptop that slept", async () => {
    const e = await engine();
    expect(await go(e, "1")).toBe(true);
    known.delete("device0");
    expect(await go(e, "2")).toBe(true);
    expect(played).toEqual(["device0", "device1"]);
    expect(Player.made[0].gone).toBe(true);
    expect(await go(e, "3")).toBe(true); // and stays there
    expect(played).toEqual(["device0", "device1", "device1"]);
    expect(Player.made).toHaveLength(2);
  });

  it("uses the name Spotify gives it on coming back online", async () => {
    const e = await engine();
    expect(await go(e, "1")).toBe(true);
    known = new Set(["another"]);
    Player.made[0].on.not_ready?.({ device_id: "device0" });
    Player.made[0].on.ready({ device_id: "another" });
    expect(await go(e, "2")).toBe(true);
    expect(played).toEqual(["device0", "another"]);
    expect(Player.made).toHaveLength(1);
  });

  it("a player that was let go says nothing more", async () => {
    const e = await engine();
    await go(e, "1");
    known.delete("device0");
    await go(e, "2");
    e.events.playing = vi.fn();
    Player.made[0].on.player_state_changed({ paused: false, position: 5, duration: 9, track_window: { current_track: { id: "x" }, previous_tracks: [] } });
    expect(e.events.playing).not.toHaveBeenCalled();
    Player.made[1].on.player_state_changed({ paused: false, position: 5, duration: 9, track_window: { current_track: { id: "x" }, previous_tracks: [] } });
    expect(e.events.playing).toHaveBeenCalledWith(true);
  });
});

describe("the listener's playlists", () => {
  it("are all there, not the first fifty", async () => {
    const page = (from: number, n: number, next: string | null) => json({ items: Array.from({ length: n }, (_, i) => ({ id: `p${from + i}`, name: `P ${from + i}` })), next });
    vi.mocked(globalThis.fetch).mockImplementation(async (input) => (/offset=50/.test(String(input)) ? page(50, 20, null) : page(0, 50, "https://api.spotify.com/v1/me/playlists?offset=50&limit=50")));
    const { spotifyPlaylists } = await import("@/lib/connect/spotify");
    expect(await spotifyPlaylists()).toHaveLength(70);
  });
  it("from YouTube too", async () => {
    const { saveToken } = await import("@/lib/dsp/shared");
    saveToken("youtube", "tok", 3600);
    vi.mocked(globalThis.fetch).mockImplementation(async (input) =>
      json(/pageToken=two/.test(String(input)) ? { items: [{ id: "b" }] } : { items: Array.from({ length: 50 }, (_, i) => ({ id: `a${i}` })), nextPageToken: "two" })
    );
    const { youtubePlaylists } = await import("@/lib/connect/youtube");
    expect(await youtubePlaylists()).toHaveLength(51);
  });
  it("from Apple Music too", async () => {
    const music = { developerToken: "d", musicUserToken: "u" };
    Object.assign(window, { MusicKit: { configure: async () => {}, getInstance: () => music } });
    vi.mocked(globalThis.fetch).mockImplementation(async (input) =>
      json(/apple-token/.test(String(input)) ? { token: "d" } : /offset=100/.test(String(input)) ? { data: [{ id: "b" }] } : { data: Array.from({ length: 100 }, (_, i) => ({ id: `a${i}` })), next: "/v1/me/library/playlists?offset=100" })
    );
    const { applePlaylists } = await import("@/lib/connect/apple");
    expect(await applePlaylists()).toHaveLength(101);
  });
});
