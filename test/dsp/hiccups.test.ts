import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Release } from "@/lib/types";

/**
 * Exporting while the service is having a bad day: slow, refusing, forgetful or
 * gone. What must hold, for all four: a song that couldn't be looked up is
 * never called missing and never taken out of somebody's playlist; one crate
 * makes one playlist, however many tries it takes; and nobody watches a bar
 * for half an hour to be told no.
 */

const rel = (artist: string, title: string, type: Release["type"] = "single", more: Partial<Release> = {}): Release =>
  ({ id: `${artist}-${title}`, artist, title, type, artwork_url: "", release_date: "2024-01-01", genre: null, tags: [], mood: null, spotify: null, apple_music: null, tidal: null, soundcloud: null, youtube_music: null, boomplay: null, created_at: "", curator_note: null, ...more }) as Release;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
type Call = { method: string; url: string; body: unknown; auth?: string };
type Route = [RegExp, (url: string, init?: RequestInit) => Response | Promise<Response>];

function fakeFetch(routes: Route[]) {
  const calls: Call[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    let body: unknown;
    try {
      body = init?.body ? JSON.parse(String(init.body)) : undefined;
    } catch {
      body = String(init?.body);
    }
    calls.push({ method: init?.method ?? "GET", url, body, auth: (init?.headers as Record<string, string> | undefined)?.Authorization });
    for (const [re, h] of routes) if (re.test(url)) return h(url, init);
    return json({ error: "unrouted" }, 404);
  });
  return calls;
}
const lost = () => {
  throw new TypeError("Failed to fetch");
};
/** Let whatever it waits for pass, and say how long that was. */
async function patiently<T>(p: Promise<T>): Promise<{ value?: T; error?: Error; seconds: number }> {
  const from = Date.now();
  const out: { value?: T; error?: Error } = {};
  let over = false;
  p.then((v) => (out.value = v), (e) => (out.error = e)).finally(() => (over = true));
  while (!over) await vi.advanceTimersByTimeAsync(500);
  return { ...out, seconds: (Date.now() - from) / 1000 };
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Each service, spoken to in its own language: the same four songs, one playlist. */
const NAMES = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"];
const crate = (n = 4) => NAMES.slice(0, n).map((t) => rel("Burial", t));
const nameIn = (url: string) => NAMES.find((n) => new RegExp(`Burial(%20|\\+| )${n}\\b`).test(url) || url.includes(`%22${n}%22`)) ?? "";

interface Kit {
  provider(): Promise<import("@/lib/dsp/shared").DspProvider>;
  search: RegExp;
  found(url: string): Response;
  rest: Route[];
  create: (c: Call) => boolean;
  add: (c: Call) => boolean;
  /** Where songs are put in the playlist made before. */
  key: string;
}
const spotify: Kit = {
  key: "spotify",
  async provider() {
    const { saveToken } = await import("@/lib/dsp/shared");
    saveToken("spotify", "tok", 3600, { refresh_token: "r1", scope: "playlist-modify-public playlist-modify-private user-read-private" });
    const m = await import("@/lib/dsp/spotify");
    m.setSpotifyClientId("cid");
    return m.spotifyProvider;
  },
  search: /\/search\?/,
  found: (url) => json({ tracks: { items: [{ uri: `spotify:track:${nameIn(url)}`, name: nameIn(url), artists: [{ name: "Burial" }] }] } }),
  rest: [
    [/\/me\/playlists$/, () => json({ id: "pl", external_urls: { spotify: "https://open.spotify.com/playlist/pl" } }, 201)],
    [/\/followers\/contains/, () => json([true])],
    [/\/playlists\/\w+\/items$/, () => json({}, 201)],
  ],
  create: (c) => c.method === "POST" && /\/me\/playlists$/.test(c.url),
  add: (c) => c.method !== "GET" && /\/items$/.test(c.url),
};
const apple: Kit = {
  key: "apple_music",
  async provider() {
    const instance = { developerToken: "dev", musicUserToken: "", storefrontId: "us", authorize: async () => (instance.musicUserToken = "user"), unauthorize: vi.fn() };
    Object.assign(window, { MusicKit: { configure: async () => {}, getInstance: () => instance } });
    const m = await import("@/lib/dsp/apple");
    m.setAppleEnabled(true);
    return m.appleProvider;
  },
  search: /types=songs/,
  found: (url) => json({ results: { songs: { data: [{ id: nameIn(url), attributes: { artistName: "Burial", name: nameIn(url) } }] } } }),
  rest: [
    [/\/api\/apple-token/, () => json({ token: "dev" })],
    [/\/library\/playlists$/, () => json({ data: [{ id: "pl" }] }, 201)],
    [/\/library\/playlists\/\w+\/tracks/, (_u, i) => (i?.method === "POST" ? new Response(null, { status: 204 }) : json({ data: [] }))],
  ],
  create: (c) => c.method === "POST" && /\/library\/playlists$/.test(c.url),
  add: (c) => c.method === "POST" && /\/tracks$/.test(c.url),
};
const youtube: Kit = {
  key: "youtube_music",
  async provider() {
    const { saveToken } = await import("@/lib/dsp/shared");
    saveToken("youtube", "tok", 3600);
    const m = await import("@/lib/dsp/youtube");
    m.setGoogleClientId("gid");
    return m.youtubeProvider;
  },
  search: /\/search\?/,
  found: (url) => json({ items: [{ id: { videoId: nameIn(url) }, snippet: { title: `Burial - ${nameIn(url)}`, channelTitle: "Burial - Topic" } }] }),
  rest: [
    [/\/playlists\?part/, () => json({ id: "pl" })],
    [/\/playlistItems\?/, (_u, i) => (i?.method === "POST" ? json({ id: "x" }) : json({ items: [] }))],
  ],
  create: (c) => c.method === "POST" && /\/playlists\?part/.test(c.url),
  add: (c) => c.method === "POST" && /\/playlistItems/.test(c.url),
};
const tidal: Kit = {
  key: "tidal",
  async provider() {
    const { saveToken } = await import("@/lib/dsp/shared");
    saveToken("tidal", "tok", 3600, { scope: "playlists.write playlists.read collection.read user.read search.read" });
    const m = await import("@/lib/dsp/tidal");
    m.setTidalClientId("tid");
    return m.tidalProvider;
  },
  search: /\/searchResults/,
  found: (url) =>
    json({ data: [{ id: "q", type: "searchResults", relationships: { tracks: { data: [{ id: nameIn(url), type: "tracks" }] } } }], included: [{ id: nameIn(url), type: "tracks", attributes: { title: nameIn(url) } }] }),
  rest: [
    [/\/tracks\?filter/, (url) => json({ data: [{ id: /filter\[id\]=(\w+)/.exec(decodeURIComponent(url))![1], type: "tracks", relationships: { artists: { data: [{ id: "a", type: "artists" }] } } }], included: [{ id: "a", type: "artists", attributes: { name: "Burial" } }] })],
    [/\/playlists$/, () => json({ data: { id: "pl", type: "playlists" } }, 201)],
    [/\/playlists\/\w+\/relationships\/items/, (_u, i) => (i?.method === "POST" ? new Response(null, { status: 204 }) : json({ data: [] }))],
  ],
  create: (c) => c.method === "POST" && /\/playlists$/.test(c.url),
  add: (c) => c.method === "POST" && /relationships\/items/.test(c.url),
};

describe.each([
  ["Spotify", spotify],
  ["Apple Music", apple],
  ["YouTube", youtube],
  ["TIDAL", tidal],
] as const)("%s, on a bad day", (name, kit) => {
  it("asks again about a record it got no answer for, and keeps the crate's order", async () => {
    const down = new Set(["Two"]);
    const calls = fakeFetch([[kit.search, (url) => (down.delete(nameIn(url)) ? lost() : kit.found(url))], ...kit.rest]);
    const p = await kit.provider();
    const { value } = await patiently(p.createPlaylist("Night", crate()) as Promise<import("@/lib/dsp/shared").BuildResult>);
    expect(value).toMatchObject({ trackCount: 4, addedReleases: 4, unmatched: [] });
    expect(value!.note).toBeUndefined();
    if (name !== "YouTube") expect(JSON.stringify([...calls.filter(kit.create), ...calls.filter(kit.add)])).toMatch(/One.*Two.*Three.*Four/);
  });

  it("never says a record it couldn't ask about isn't there", async () => {
    fakeFetch([[kit.search, (url) => (nameIn(url) === "Two" ? lost() : nameIn(url) === "Three" ? json({}) : kit.found(url))], ...kit.rest]);
    const p = await kit.provider();
    const { value } = await patiently(p.createPlaylist("Night", crate()) as Promise<import("@/lib/dsp/shared").BuildResult>);
    expect(value).toMatchObject({ trackCount: 2, unmatched: ["Burial — Three"] });
    expect(value!.note).toMatch(/Two/);
    expect(value!.note).toMatch(/Export again/);
  });

  it("stops when the service has gone, instead of waiting out every record", async () => {
    const calls = fakeFetch([[kit.search, () => new Promise((_, no) => setTimeout(() => no(new DOMException("It took too long.", "TimeoutError")), 22_000))], ...kit.rest]);
    const p = await kit.provider();
    const many = Array.from({ length: 60 }, (_, i) => rel("Burial", `Song ${i}`));
    const { error, seconds } = await patiently(p.createPlaylist("Night", many));
    expect(error?.message).toMatch(/connection|answer/i);
    expect(seconds).toBeLessThan(120);
    expect(calls.some(kit.create)).toBe(false);
  });

  it("makes one playlist, even when the first try couldn't put anything in it", async () => {
    let refuse = true;
    const calls = fakeFetch([
      [kit.search, kit.found],
      [/^$/, () => json({})],
      ...kit.rest.map(([re, h]): Route => [re, (u, i) => (refuse && kit.add({ method: i?.method ?? "GET", url: u, body: null }) ? json({ error: { message: "no" } }, 400) : h(u, i))]),
    ]);
    const p = await kit.provider();
    // Apple takes the first songs with the playlist, so there it can't be empty.
    await patiently(p.createPlaylist("Night", crate()));
    refuse = false;
    const { value } = await patiently(p.createPlaylist("Night", crate()) as Promise<import("@/lib/dsp/shared").BuildResult>);
    expect(value).toMatchObject({ trackCount: 4, updated: true });
    expect(calls.filter(kit.create)).toHaveLength(1);
  });

  it("makes no second playlist because the first couldn't be read just now", async () => {
    const calls = fakeFetch([
      [kit.search, kit.found],
      ...kit.rest.map(([re, h]): Route => [re, (u, i) => ((i?.method ?? "GET") === "GET" && /tracks\?limit|playlistItems|relationships\/items|contains/.test(u) ? json({ error: {} }, 500) : h(u, i))]),
    ]);
    const p = await kit.provider();
    const { rememberPlaylist, madePlaylist } = await import("@/lib/dsp/shared");
    rememberPlaylist(kit.key, "Night", "old", "https://old");
    await patiently(p.createPlaylist("Night", crate()));
    expect(calls.some(kit.create)).toBe(false);
    expect(madePlaylist(kit.key, "Night")?.id).toBe("old");
  });

  it("says when to come back, rather than count down a long refusal record by record", async () => {
    const calls = fakeFetch([[kit.search, () => json({ error: {} }, 429, { "Retry-After": "2700" })], ...kit.rest]);
    const p = await kit.provider();
    const { error, seconds } = await patiently(p.createPlaylist("Night", crate(8)));
    expect(error?.message).toMatch(/45 minutes/);
    expect(seconds).toBeLessThan(5);
    expect(calls.some(kit.create)).toBe(false);
  });
});

describe("Spotify's own", () => {
  it("leaves an existing playlist as it was when a record couldn't be looked up: replacing it would take that record out", async () => {
    const calls = fakeFetch([[spotify.search, (url) => (nameIn(url) === "Two" ? lost() : spotify.found(url))], ...spotify.rest]);
    const p = await spotify.provider();
    const { rememberPlaylist } = await import("@/lib/dsp/shared");
    rememberPlaylist("spotify", "Night", "old", "https://old");
    const { error } = await patiently(p.createPlaylist("Night", crate()));
    expect(calls.some(spotify.add)).toBe(false);
    expect(error?.message).toMatch(/Two.*left as it was/);
  });

  it("an album whose songs couldn't be read isn't swapped for one song of the same name", async () => {
    let down = 2;
    const calls = fakeFetch([
      [/type=album/, () => json({ albums: { items: [{ id: "al", name: "Untrue", artists: [{ name: "Burial" }] }] } })],
      [/type=track/, () => json({ tracks: { items: [{ uri: "spotify:track:titletrack", name: "Untrue", artists: [{ name: "Burial" }] }] } })],
      [/\/albums\/al\/tracks/, () => (down-- > 0 ? lost() : json({ items: [{ uri: "spotify:track:a" }, { uri: "spotify:track:b" }], next: null }))],
      ...spotify.rest,
    ]);
    const p = await spotify.provider();
    await patiently(p.createPlaylist("Night", [rel("Burial", "Untrue", "album"), rel("Burial", "Untrue", "album")]));
    expect(JSON.stringify(calls.filter(spotify.add))).not.toMatch(/titletrack/);
  });

  it("takes every song of a long album it has a link to", async () => {
    const calls = fakeFetch([
      [/\/albums\/abcdefghij12\/tracks\?limit=50$/, () => json({ items: Array.from({ length: 50 }, (_, i) => ({ uri: `spotify:track:${i}` })), next: "https://api.spotify.com/v1/albums/abcdefghij12/tracks?offset=50&limit=50" })],
      [/offset=50/, () => json({ items: Array.from({ length: 12 }, (_, i) => ({ uri: `spotify:track:${50 + i}` })), next: null })],
      ...spotify.rest,
    ]);
    const p = await spotify.provider();
    const { value } = await patiently(p.createPlaylist("Night", [rel("Burial", "Long", "album", { spotify: "https://open.spotify.com/album/abcdefghij12" })]) as Promise<import("@/lib/dsp/shared").BuildResult>);
    expect(value).toMatchObject({ trackCount: 62 });
    expect(calls.some((c) => /search/.test(c.url))).toBe(false);
  });

  it("renews a sign-in that died on the way once, not at every step after", async () => {
    let good = "tok";
    const calls = fakeFetch([]);
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      const auth = (init?.headers as Record<string, string>).Authorization;
      calls.push({ method: init?.method ?? "GET", url, body: undefined, auth });
      if (/api\/token$/.test(url)) return json({ access_token: (good = "fresh"), refresh_token: "r2", expires_in: 3600 });
      if (/Three/.test(url) && good === "tok") good = "nothing yet";
      if (auth !== `Bearer ${good}`) return json({}, 401);
      if (spotify.search.test(url)) return spotify.found(url);
      for (const [re, h] of spotify.rest) if (re.test(url)) return h(url, init);
      return json({}, 404);
    });
    const p = await spotify.provider();
    const { value } = await patiently(p.createPlaylist("Night", crate(8)) as Promise<import("@/lib/dsp/shared").BuildResult>);
    expect(value).toMatchObject({ trackCount: 8 });
    expect(calls.filter((c) => /api\/token$/.test(c.url))).toHaveLength(1);
  });

  it("doesn't throw a sign-in away because the connection dropped while it was being renewed", async () => {
    fakeFetch([
      [/api\/token$/, lost],
      [/.*/, () => json({}, 401)],
    ]);
    const p = await spotify.provider();
    await patiently(p.createPlaylist("Night", crate()));
    const { readSession } = await import("@/lib/dsp/shared");
    expect(readSession("spotify")).toMatchObject({ refresh_token: "r1" });
  });
});

describe("YouTube's own", () => {
  it("finds a song with an apostrophe: YouTube writes its titles in HTML", async () => {
    const { looksLikeSong } = await import("@/lib/youtubeMatch");
    expect(looksLikeSong("Journey", "Don't Stop Believin'", { title: "Journey - Don&#39;t Stop Believin&#39; (Official Audio)", channelTitle: "journeyVEVO" })).toBe(true);
    expect(looksLikeSong("Simon & Garfunkel", "The Boxer", { title: "Simon &amp; Garfunkel - The Boxer", channelTitle: "Someone" })).toBe(true);
    expect(looksLikeSong("Fleetwood Mac", "Don't Stop", { title: "Don&#39;t Stop (2004 Remaster)", channelTitle: "Fleetwood Mac - Topic" })).toBe(true);
    expect(looksLikeSong("Journey", "Don't Stop Believin'", { title: "Don&#39;t Stop Me Now", channelTitle: "Queen Official" })).toBe(false);
  });

  it("asks to sign in again once the session is over, instead of failing the same way until the hour is up", async () => {
    fakeFetch([[/.*/, () => json({ error: { errors: [{ reason: "authError" }] } }, 401)]]);
    const p = await youtube.provider();
    await patiently(p.createPlaylist("Night", crate()));
    const { readToken } = await import("@/lib/dsp/shared");
    expect(readToken("youtube")).toBeNull();
  });

  it("starts a new playlist when the old one is another account's", async () => {
    const calls = fakeFetch([
      [youtube.search, youtube.found],
      [/\/playlistItems\?/, (_u, i) => (i?.method === "POST" ? json({ id: "x" }) : json({ error: { errors: [{ reason: "playlistItemsNotAccessible" }] } }, 403))],
      ...youtube.rest,
    ]);
    const p = await youtube.provider();
    const { rememberPlaylist } = await import("@/lib/dsp/shared");
    rememberPlaylist("youtube_music", "Night", "theirs", "https://theirs");
    const { value } = await patiently(p.createPlaylist("Night", crate()) as Promise<import("@/lib/dsp/shared").BuildResult>);
    expect(value).toMatchObject({ trackCount: 4, updated: false });
    expect(calls.filter(youtube.create)).toHaveLength(1);
  });
});

describe("Apple Music's own", () => {
  it("fetches a new pass when a page has been open longer than the old one lasts, and keeps the listener signed in", async () => {
    let minted = 0;
    const calls = fakeFetch([
      [/\/api\/apple-token/, () => json({ token: `dev${minted++}` })],
      [/api\.music\.apple\.com/, (url, i) => {
        if ((i?.headers as Record<string, string>).Authorization !== "Bearer dev1") return json({}, 401);
        if (apple.search.test(url)) return apple.found(url);
        for (const [re, h] of apple.rest) if (re.test(url)) return h(url, i);
        return json({}, 404);
      }],
    ]);
    const p = await apple.provider();
    const { value } = await patiently(p.createPlaylist("Night", crate()) as Promise<import("@/lib/dsp/shared").BuildResult>);
    expect(value).toMatchObject({ trackCount: 4 });
    expect(calls.filter((c) => /apple-token/.test(c.url))).toHaveLength(2);
    expect((window as unknown as { MusicKit: { getInstance(): { unauthorize: ReturnType<typeof vi.fn> } } }).MusicKit.getInstance().unauthorize).not.toHaveBeenCalled();
  });
});
