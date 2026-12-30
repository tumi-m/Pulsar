import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordKey } from "@/lib/identity";
import { _resetMusicbrainz } from "@/lib/musicbrainz";

/**
 * The right record, or none. Each of these gave the wrong one, or said there was
 * none when nobody had answered, until somebody went looking (30 December 2026).
 */
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn }));
const got404 = vi.hoisted(() => new Error("NEXT_NOT_FOUND"));
vi.mock("next/navigation", async (real) => ({ ...(await real<object>()), notFound: () => { throw got404; } }));
vi.mock("@/components/ReleasePlate", () => ({ ReleasePlate: ({ release }: { release: { title: string } }) => release.title }));
vi.mock("@/components/liner/LinerSection", () => ({ LinerSection: () => null }));
vi.mock("@/components/RecordMore", () => ({ RecordMore: () => null }));

type Answer = Response | object;
/** Who answers what. Anybody not mentioned has nothing. */
function world(says: (url: URL) => Answer | undefined) {
  const asked: URL[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    asked.push(url);
    const got = says(url) ?? { data: [], results: [], recordings: [], releases: [], "release-groups": [] };
    return got instanceof Response ? got : Response.json(got);
  });
  return asked;
}
const down = () => new Response("", { status: 503 });
const ask = (path: string, q: Record<string, string>) => new NextRequest(`https://pulsar.example/api/${path}?${new URLSearchParams(q)}`);

beforeEach(_resetMusicbrainz);
afterEach(() => vi.unstubAllGlobals());

describe("records that share a name", () => {
  it("are each their own, and an edition isn't", () => {
    const keys = ["Weezer", "Weezer (Blue Album)", "Weezer (Green Album)", "Weezer (Red Album)", "Weezer (Teal Album)"].map((t) => recordKey("Weezer", t));
    expect(new Set(keys).size).toBe(5);
    expect(recordKey("Weezer", "Weezer (Green Album) [Deluxe Edition]")).toBe(keys[2]);
    const swift = recordKey("Taylor Swift", "1989");
    expect(recordKey("Taylor Swift", "1989 (Taylor's Version)")).not.toBe(swift);
    expect(recordKey("Taylor Swift", "1989 (Taylor's Version) [Deluxe]")).toBe(recordKey("Taylor Swift", "1989 (Taylor’s Version)"));
    for (const same of ["1989 (Deluxe)", "1989 [Explicit]", "1989 (2015 Remaster)", "1989 - Single"]) expect(recordKey("Taylor Swift", same)).toBe(swift);
    expect(recordKey("Radiohead", "Creep (Acoustic)")).not.toBe(recordKey("Radiohead", "Creep"));
    expect(recordKey("Radiohead", "Creep (feat. Somebody)")).toBe(recordKey("Radiohead", "Creep"));
  });

  it("are all in the list of what somebody has made, and an album isn't hidden by its single", async () => {
    const album = (id: number, title: string, record_type = "album") => ({ id, title, record_type, cover_xl: "https://c.example/a.jpg", release_date: "2020-01-01" });
    world((u) =>
      u.pathname === "/search/artist" ? { data: [{ id: 7, name: "Weezer", nb_fan: 9 }] } : u.pathname.endsWith("/albums") ? { data: [album(1, "Weezer (Blue Album)"), album(2, "Weezer (Green Album)"), album(3, "Weezer (Green Album) [Deluxe]"), album(4, "Pinkerton", "single"), album(5, "Pinkerton")] } : undefined
    );
    const { discography } = await import("@/lib/lookup/artist");
    const { releases } = (await discography("Weezer"))!;
    expect(releases.map((r) => [r.title, r.type])).toEqual([["Weezer (Blue Album)", "album"], ["Weezer (Green Album)", "album"], ["Pinkerton", "album"]]);
  });

  it("don't stand in for each other when the Selector asks the archive", async () => {
    const { digTools } = await import("@/lib/dig/tools");
    const { Numbers } = await import("@/lib/dig/shop");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://archive.example");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "k");
    const row = (title: string) => ({ id: "00000000-0000-4000-8000-000000000001", artist: "Weezer", title, type: "album", artwork_url: "", release_date: "2001-05-15", tags: [], genre: null, mood: null, created_at: "2026-01-01" });
    let kept = "Weezer (Green Album)";
    world((u) => (u.host === "archive.example" ? Response.json([row(kept)]) : undefined));
    const find = () => digTools(new Numbers(), () => {}).find((t) => t.name === "find_records")!.run({ names: [{ artist: "Weezer", title: "Weezer (Teal Album)" }], search: "" } as never, { signal: new AbortController().signal } as never);
    expect(await find()).toMatchObject({ found: 0, not_found: ["Weezer (Teal Album) by Weezer"] });
    kept = "Weezer (Teal Album)";
    expect(await find()).toMatchObject({ found: 1 });
    vi.unstubAllEnvs();
  });
});

describe("a record's own page", () => {
  const page = async (id: string) => {
    vi.resetModules();
    const { default: Page } = await import("@/app/release/[id]/page");
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ id }) }));
  };
  const apple = (collectionName: string, artistName = "Taylor Swift") => ({ results: [{ wrapperType: "collection", collectionId: 1, artistName, collectionName, artworkUrl100: "https://c.example/100x100bb.jpg", releaseDate: "2023-10-27T07:00:00Z", trackCount: 21 }] });

  it("is the one that was linked to, and not one the shop has with a name like it", async () => {
    world(() => apple("Kind of Blue (Live)", "Miles Davis"));
    expect(await page("apple-1")).toContain("Kind of Blue (Live)");
    // The shop's own, with its notes, when it is that very record.
    world(() => apple("Kind of Blue (Legacy Edition)", "Miles Davis"));
    expect(await page("apple-1")).toMatch(/Kind of Blue$/);
  });

  it("is gone only when somebody has said so", async () => {
    world(() => ({ results: [] }));
    await expect(page("apple-1")).rejects.toBe(got404);
    world(down);
    await expect(page("apple-1")).rejects.toThrow(/503/);
    await expect(page("deezer-1")).rejects.toThrow(/503/);
  });

  it("can't be written on by whoever named the record", async () => {
    world(() => apple("</script><script>alert(1)</script>"));
    const html = await page("apple-1");
    const inside = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1];
    expect(JSON.parse(inside).name).toBe("</script><script>alert(1)</script>");
  });
});

describe("what plays", () => {
  const song = (trackName: string, collectionName: string, artistName = "Radiohead") => ({ artistName, trackName, collectionName, previewUrl: `https://audio-ssl.itunes.apple.com/${encodeURIComponent(trackName)}` });
  const play = async (title: string, artist = "Radiohead") => {
    const { GET } = await import("@/app/api/preview/route");
    return GET(ask("preview", { artist, title }));
  };

  it("is never another take of the song", async () => {
    for (const take of ["Creep (Acoustic)", "Creep (Live at Glastonbury)", "Creep (Instrumental)", "Creep (Sped Up)", "Creep - Demo", "Creep (Somebody Remix)"]) {
      world((u) => (u.host.includes("itunes") ? { results: [song(take, take), song(take, "Creep - EP")] } : undefined));
      expect((await play("Creep")).status, take).toBe(404);
    }
    world((u) => (u.host.includes("itunes") ? { results: [song("Creep (Acoustic)", "Creep - EP"), song("Creep", "Pablo Honey")] } : undefined));
    expect(await (await play("Creep")).json()).toMatchObject({ track: "Creep" });
    // Asked for, it is what plays, and not the other one.
    expect(await (await play("Creep (Acoustic)")).json()).toMatchObject({ track: "Creep (Acoustic)" });
  });

  it("is a song from the record before one of the extras, and says which", async () => {
    const extras = [song("You (Live)", "Pablo Honey (Deluxe)"), song("Anyone Can Play Guitar", "Pablo Honey (Deluxe)")];
    world((u) => (u.host.includes("itunes") ? { results: extras } : undefined));
    expect(await (await play("Pablo Honey")).json()).toMatchObject({ track: "Anyone Can Play Guitar", song: "Anyone Can Play Guitar" });
    // On a live record, all of them are.
    world((u) => (u.host.includes("itunes") ? { results: [song("Folsom Prison Blues (Live)", "At Folsom Prison", "Johnny Cash")] } : undefined));
    expect(await (await play("At Folsom Prison", "Johnny Cash")).json()).toMatchObject({ song: "Folsom Prison Blues (Live)" });
  });

  it("isn't said to be nothing when one of the searches was refused", async () => {
    world((u) => (u.host.includes("itunes") && u.searchParams.has("attribute") ? { results: [] } : u.host.includes("itunes") ? down() : undefined));
    expect((await play("Creep")).status).toBe(502);
  });

  it("is kept a minute when it is only nearly the one, and the other shop didn't answer", async () => {
    world((u) => (u.host.includes("itunes") ? { results: [song("Calm Down", "Calm Down", "Rema & Selena Gomez")] } : down()));
    const res = await play("Calm Down", "Rema");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
  });
});

describe("a double album", () => {
  it("is in its own order, numbered straight through", async () => {
    const { tracklist } = await import("@/lib/lookup/album");
    const t = (discNumber: number, trackNumber: number, trackName: string, trackCount: number) => ({ wrapperType: "track", kind: "song", discNumber, trackNumber, trackName, trackCount });
    world((u) =>
      u.host.includes("itunes") && u.pathname === "/search" ? { results: [{ collectionId: 5, artistName: "The Beatles", collectionName: "The Beatles" }] } : u.pathname === "/lookup" ? { results: [t(1, 1, "Back in the U.S.S.R.", 17), t(2, 1, "Birthday", 13), t(1, 2, "Dear Prudence", 17), t(2, 2, "Yer Blues", 13)] } : undefined
    );
    // Three of the songs aren't in this shop, and that moves nobody's number.
    expect((await tracklist("The Beatles", "The Beatles"))!.tracks.map((x) => [x.number, x.title])).toEqual([[1, "Back in the U.S.S.R."], [2, "Dear Prudence"], [18, "Birthday"], [19, "Yer Blues"]]);
    world((u) =>
      u.pathname === "/search/album" ? { data: [{ id: 5, title: "The Beatles", artist: { name: "The Beatles" } }] } : u.pathname === "/album/5" ? { release_date: "1968-11-22", tracks: { data: [{ title: "Back in the U.S.S.R.", track_position: 1 }, { title: "Dear Prudence", track_position: 2 }, { title: "Birthday", track_position: 1 }] } } : undefined
    );
    expect((await tracklist("The Beatles", "The Beatles"))!.tracks.map((x) => x.number)).toEqual([1, 2, 3]);
  });
});

describe("the year", () => {
  const deezer = (u: URL) => (u.pathname === "/search/artist" ? { data: [{ id: 7, name: "The Beatles", nb_fan: 9 }] } : u.pathname.endsWith("/albums") ? { data: [{ id: 1, title: "Abbey Road", record_type: "album", cover_xl: "https://c.example/a.jpg", release_date: "2015-12-24" }] } : undefined);
  const years = async () => {
    const { GET } = await import("@/app/api/artist/route");
    const res = await GET(ask("artist", { name: "The Beatles" }));
    const { releases, more } = await res.json();
    return [releases[0].release_date, res.headers.get("cache-control"), more];
  };
  it("isn't the reissue's when nobody who knows was answering, and the page is told to ask again", async () => {
    world((u) => deezer(u) ?? down());
    expect(await years()).toEqual(["1900-01-01", "public, max-age=5", true]);
    world((u) => deezer(u) ?? (u.host.includes("itunes") ? { results: [{ artistName: "The Beatles", collectionName: "Abbey Road", releaseDate: "1969-09-26T07:00:00Z" }] } : down()));
    expect(await years()).toEqual(["1969-09-26", "public, max-age=86400", undefined]);
    // Nobody else has it, and they were asked: then it is Deezer's to say.
    world(deezer);
    expect(await years()).toEqual(["2015-12-24", "public, max-age=86400", undefined]);
  });
  it("is left out of a search the same way", async () => {
    const { wordsOutside } = await import("@/lib/lookup/records");
    const found = (u: URL) => (u.pathname === "/search/album" ? { data: [{ id: 1, title: "Abbey Road", artist: { name: "The Beatles" }, cover_xl: "https://c.example/a.jpg" }] } : u.pathname === "/album/1" ? { release_date: "2015-12-24" } : undefined);
    world((u) => found(u) ?? down());
    expect((await wordsOutside("abbey road"))![0].release_date).toBe("1900-01-01");
    world(found);
    expect((await wordsOutside("abbey road"))![0].release_date).toBe("2015-12-24");
  });
});

describe("what a song was made from", () => {
  const by = (name: string) => [{ name, joinphrase: "" }];
  const rec = (id: string, title: string, releases = 1) => ({ id, title, "artist-credit": by("Nobody Real"), releases: Array(releases).fill({}) });
  const took = (title: string, artist?: string) => ({ type: "samples material", direction: "forward", recording: { id: "x", title, ...(artist ? { "artist-credit": by(artist) } : {}) } });
  const chain = async () => {
    const { GET } = await import("@/app/api/samples/chain/route");
    return (await GET(ask("samples/chain", { artist: "Nobody Real", title: "Made Up" }))).json();
  };

  it("isn't put down to whoever sampled it, and a remix's isn't the song's", async () => {
    const asked = world((u) =>
      u.pathname === "/ws/2/recording/" ? { recordings: [rec("remix", "Made Up (Somebody Remix)", 9), rec("song", "Made Up", 2)] } : u.pathname === "/ws/2/recording/song" ? { relations: [took("Old Song", "Old Hand"), took("Whose Is This")] } : u.pathname === "/ws/2/recording/remix" ? { relations: [took("Only in the Remix", "Another Hand")] } : undefined
    );
    const { nodes, whole } = await chain();
    expect(nodes.map((n: { artist: string; title: string }) => `${n.title} by ${n.artist}`)).toEqual(["Made Up by Nobody Real", "Old Song by Old Hand"]);
    expect(whole).toBe(true);
    // Only official records, and one search for each generation.
    expect(asked.filter((u) => u.pathname === "/ws/2/recording/").map((u) => u.searchParams.get("query")!.includes("status:official"))).toEqual([true, true]);
  });
});
