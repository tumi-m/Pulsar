import { afterEach, describe, it, expect, vi } from "vitest";
import { CATALOG } from "@/lib/catalog";
import { mostSampledSources } from "@/lib/samples-catalog";
import { Evidence } from "@/lib/quests/evidence";
import { releaseMatchesFilter } from "@/lib/quests/match";
import {
  LIST_CAP,
  QUEST_TOOL_NAMES,
  makeQuestTools,
  sanitiseTaste,
  tasteSummarySchema,
  type QuestTool,
} from "@/lib/quests/tools";
import { countMatching, QUEST_DRAFT_JSON_SCHEMA } from "@/lib/quests/validate";
import type { Quest, TasteSummary } from "@/lib/quests/types";

/**
 * The quest master's tools, called the way runToolLoop calls them: parse the
 * model's arguments, then run. No model here — these pin down what each tool
 * accepts, what it returns, and that everything it returns lands in the
 * run's evidence (and nothing else does).
 */

const NOW = "2026-12-16T00:00:00.000Z";

function setup(taste?: TasteSummary) {
  const evidence = new Evidence();
  const tools = makeQuestTools({
    evidence,
    catalog: CATALOG,
    taste,
    validateCtx: { catalog: CATALOG, kind: "personal", id: "p-test", createdAt: NOW, source: "ai", model: "test-model" },
  });
  const byName = new Map(tools.map((t) => [t.name, t]));
  return { evidence, tools, get: (name: string) => byName.get(name) as QuestTool };
}

/** A song as the graph tools return it. */
type SongRow = { artist: string; title: string; catalogRecord?: { artist: string; title: string } };

/** Parse then run, as the loop does; a refusal comes back as { refused }. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(tool: QuestTool, args: unknown): Promise<any> {
  const parsed = tool.parse(args);
  if (!parsed.ok) return { refused: parsed.error };
  return tool.run(parsed.value, { signal: new AbortController().signal });
}

describe("find_records", () => {
  afterEach(() => vi.restoreAllMocks());

  /** Deezer, holding the albums named "Artist — Title". */
  const deezer = (...albums: string[]) =>
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = new URL(String(url));
      const rows = albums.map((a, i) => ({ id: i + 1, title: a.split(" — ")[1], record_type: "album", cover_xl: `https://cdn-images.dzcdn.net/images/cover/${i}/1000x1000.jpg`, artist: { name: a.split(" — ")[0] } }));
      const one = /\/album\/(\d+)/.exec(u.pathname);
      return Response.json(one ? { ...rows[Number(one[1]) - 1], release_date: "1986-05-01" } : { data: u.pathname.endsWith("/album") ? rows : [] });
    });
  const draft = (steps: { kind: string; artist: string; title: string }[]) => ({
    title: "Out the back door",
    blurb: "One record the shop hasn't got.",
    badge: { name: "Wanderer", accent: "tps" },
    steps: steps.map((s, i) => ({ ...s, label: `Step ${i}` })),
  });

  it("lets a quest name a real record Pulsar doesn't stock", async () => {
    deezer("Hiroshi Example — Green Rooms");
    const { get } = setup();
    const out = await call(get("find_records"), { records: [{ artist: "Hiroshi Example", title: "Green Rooms" }, { artist: "No One", title: "Not Real" }] });
    expect(out.records).toEqual([expect.objectContaining({ artist: "Hiroshi Example", title: "Green Rooms", year: 1986 })]);
    expect(out.notFound).toEqual(["No One — Not Real"]);
    const [a, b] = CATALOG;
    const { records } = await call(get("artist_connections"), { artist: a.artist }).then((r) => ({ records: r.catalogRecords }));
    const { records: more } = await call(get("artist_connections"), { artist: b.artist }).then((r) => ({ records: r.catalogRecords }));
    const sent = await call(get("submit_quest"), draft([
      { kind: "listen", artist: "Hiroshi Example", title: "Green Rooms" },
      { kind: "listen", artist: records[0].artist, title: records[0].title },
      { kind: "favorite", artist: more[0].artist, title: more[0].title },
    ]));
    expect(sent.errors).toBeUndefined();
    expect(sent.result.steps[0].release).toMatchObject({ title: "Green Rooms", artwork_url: expect.stringContaining("dzcdn") });
  });

  it("keeps a quest mostly in the shop, and sends nobody to samples it hasn't got", async () => {
    deezer("A One — Uno", "B Two — Dos", "C Three — Tres");
    const { get } = setup();
    await call(get("find_records"), { search: "spanish numbers" });
    const sent = await call(get("submit_quest"), draft([
      { kind: "listen", artist: "A One", title: "Uno" },
      { kind: "listen", artist: "B Two", title: "Dos" },
      { kind: "crate", artist: "C Three", title: "Tres" },
      { kind: "open_samples", artist: "A One", title: "Uno" },
    ]));
    expect(sent.accepted).toBe(false);
    expect(sent.errors).toEqual([expect.stringMatching(/^step 3 \(crate\): at most 2 steps/), expect.stringMatching(/^step 4 \(open_samples\): no tool returned/)]);
  });

  it("says so when nothing outside answers, and wants something to look for", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed"));
    const { get } = setup();
    expect(await call(get("find_records"), { search: "anything" })).toMatchObject({ records: [], note: expect.stringMatching(/didn't answer/) });
    expect(await call(get("find_records"), {})).toMatchObject({ refused: expect.stringMatching(/give records, a search, or both/) });
  });
});

describe("the tool set", () => {
  it("has every tool, read-only lookups plus one terminal submit_quest", () => {
    const { tools } = setup();
    expect(tools.map((t) => t.name)).toEqual([...QUEST_TOOL_NAMES]);
    expect(tools.filter((t) => t.terminal).map((t) => t.name)).toEqual(["submit_quest"]);
    for (const t of tools) {
      expect(t.parameters.type).toBe("object");
      expect(t.description.length).toBeGreaterThan(40);
    }
    expect(tools.find((t) => t.name === "submit_quest")!.parameters).toBe(QUEST_DRAFT_JSON_SCHEMA);
  });
});

describe("search_catalog", () => {
  it("refuses a search with no criteria, or with junk in one", async () => {
    const { get } = setup();
    const search = get("search_catalog");
    expect((await call(search, {})).refused).toMatch(/at least one of query, genre/);
    expect((await call(search, { query: "", genre: null })).refused).toMatch(/at least one/);
    expect((await call(search, { mood: "sleepy" })).refused).toMatch(/mood: must be one of euphoric/);
    expect((await call(search, { decade: "the nineties" })).refused).toMatch(/decade/);
    expect((await call(search, { genre: "x".repeat(600) })).refused).toMatch(/genre: is far too long/);
  });

  it("returns records matching every criterion, as the quest filter would count them", async () => {
    const { get, evidence } = setup();
    const out = await call(get("search_catalog"), { decade: "1990s", mood: "Melancholic", limit: 50 });
    expect(out.criteria).toEqual({ decade: 1990, mood: "melancholic" });
    expect(out.releases.length).toBeGreaterThan(0);
    expect(out.releases.length).toBeLessThanOrEqual(LIST_CAP);
    expect(out.filterCount).toBe(countMatching(CATALOG, { decade: 1990, mood: "melancholic" }));
    expect(out.total).toBe(out.filterCount);
    for (const r of out.releases) {
      const release = evidence.getRelease(r.artist, r.title);
      expect(release, `${r.artist} — ${r.title} is evidence`).toBeDefined();
      expect(releaseMatchesFilter(release!, { decade: 1990, mood: "melancholic" })).toBe(true);
      // Compact: no ids, links or artwork go back to the model.
      expect(r).not.toHaveProperty("id");
      expect(r).not.toHaveProperty("spotify");
      expect(r).not.toHaveProperty("artwork_url");
    }
    expect(evidence.releaseCount).toBe(out.releases.length);
  });

  it("is deterministic, and pages without overlap", async () => {
    const a = await call(setup().get("search_catalog"), { genre: "rock", limit: 12 });
    const b = await call(setup().get("search_catalog"), { genre: "rock", limit: 12 });
    expect(a).toEqual(b);
    expect(a.more).toMatch(/pass offset 12/);
    const page2 = await call(setup().get("search_catalog"), { genre: "rock", limit: 12, offset: 12 });
    const keys = (o: { releases: { artist: string; title: string }[] }) => o.releases.map((r) => `${r.artist}|${r.title}`);
    expect(keys(page2).some((k) => keys(a).includes(k))).toBe(false);
    // Oldest first within a filter search.
    const years = a.releases.map((r: { year: number }) => r.year);
    expect([...years].sort((x, y) => x - y)).toEqual(years);
  });

  it("finds an artist by free text, best name match first", async () => {
    const out = await call(setup().get("search_catalog"), { query: "radiohead" });
    // Radiohead's own records, oldest first, then The Smile (tagged "radiohead").
    expect(out.releases.map((r: { artist: string; title: string }) => `${r.artist} — ${r.title}`)).toEqual([
      "Radiohead — OK Computer",
      "Radiohead — Kid A",
      "Radiohead — A Moon Shaped Pool",
      "The Smile — A Light for Attracting Attention",
    ]);
    expect(out).not.toHaveProperty("filterCount"); // a query isn't a filter a step can use
  });

  it("says so when nothing matches, and never lists the catalogue for a punctuation query", async () => {
    const { get, evidence } = setup();
    const none = await call(get("search_catalog"), { genre: "zydeco-polka-noise" });
    expect(none.total).toBe(0);
    expect(none.note).toMatch(/Nothing matched/);
    const punct = await call(get("search_catalog"), { query: "!!! ---" });
    expect(punct.total).toBe(0);
    expect(evidence.releaseCount).toBe(0);
  });

  it("counts an artist by billing, not by containment (the validator's rule)", async () => {
    const out = await call(setup().get("search_catalog"), { artist: "Can" });
    // lib/match's containment would read "Can" into Boards of Canada; a counted step must not.
    expect(out.releases.some((r: { artist: string }) => /canada/i.test(r.artist))).toBe(false);
    expect(out.total).toBe(countMatching(CATALOG, { artist: "Can" }));
  });
});

describe("trace_sample_chain", () => {
  it("returns the chain, who samples whom, and records every song as evidence", async () => {
    const { get, evidence } = setup();
    const out = await call(get("trace_sample_chain"), { artist: "Kanye West", title: "Stronger", depth: 9 });
    expect(out.found).toBe(true);
    expect(out.songs.map((s: { artist: string; title: string }) => `${s.artist} — ${s.title}`)).toEqual([
      "Kanye West — Stronger",
      "Daft Punk — Harder, Better, Faster, Stronger",
      "Edwin Birdsong — Cola Bottle Baby",
    ]);
    expect(out.songs.map((s: { depth: number }) => s.depth)).toEqual([0, 1, 2]);
    expect(out.links[0]).toMatchObject({ song: "Kanye West — Stronger", samples: "Daft Punk — Harder, Better, Faster, Stronger" });
    for (const s of out.songs) expect(evidence.hasSong(s.artist, s.title)).toBe(true);
  });

  it("refuses missing arguments and reports a song the graph doesn't hold", async () => {
    const { get, evidence } = setup();
    expect((await call(get("trace_sample_chain"), { artist: "Kanye West" })).refused).toMatch(/title is required/);
    expect((await call(get("trace_sample_chain"), { artist: "  ", title: "x" })).refused).toMatch(/artist is required/);
    const missing = await call(get("trace_sample_chain"), { artist: "Nobody", title: "Nothing At All" });
    expect(missing.found).toBe(false);
    expect(evidence.songCount + evidence.releaseCount).toBe(0);
  });

  it("marks a chain song Pulsar has as a catalogue record, and makes that record evidence", async () => {
    // King Kunta lifts James Brown's "The Payback", which is also an album in the catalogue.
    const { get, evidence } = setup();
    const out = await call(get("trace_sample_chain"), { artist: "Kendrick Lamar", title: "King Kunta" });
    expect(out.songs[0]).not.toHaveProperty("catalogRecord");
    expect(out.songs[1].catalogRecord).toMatchObject({ artist: "James Brown", title: "The Payback" });
    expect(evidence.getRelease("James Brown", "The Payback")).toBeDefined();
    expect(evidence.getRelease("Kendrick Lamar", "King Kunta")).toBeUndefined();
  });
});

describe("most_sampled, artist_connections, related_songs", () => {
  it("most_sampled caps its list at 10 and records sources and takers", async () => {
    const { get, evidence } = setup();
    const out = await call(get("most_sampled"), { limit: 50 });
    expect(out.sources).toHaveLength(10);
    expect(out.sources[0]).toMatchObject({ artist: "James Brown", title: "Funky Drummer", timesSampled: 6 });
    for (const s of out.sources) {
      expect(evidence.hasSong(s.artist, s.title)).toBe(true);
      expect(s.sampledBy.length).toBeLessThanOrEqual(4);
      for (const t of s.sampledBy) expect(evidence.hasSong(t.artist, t.title)).toBe(true);
    }
    expect(out.sources.map((s: { title: string }) => s.title)).toEqual(mostSampledSources(10).map((s) => s.title));
  });

  it("artist_connections summarises the graph and lists the artist's own records", async () => {
    const { get, evidence } = setup();
    const out = await call(get("artist_connections"), { artist: "James Brown" });
    expect(out.found).toBe(true);
    expect(out.timesSampled).toBeGreaterThanOrEqual(4);
    expect(out.sampledBy.map((s: { artist: string }) => s.artist)).toContain("Public Enemy");
    expect(evidence.hasSong("Public Enemy", "Fight the Power")).toBe(true);
    expect((await call(get("artist_connections"), {})).refused).toMatch(/artist is required/);
    const radiohead = await call(get("artist_connections"), { artist: "Radiohead" });
    expect(radiohead.found).toBe(true);
    expect(radiohead.catalogRecords.length).toBeGreaterThan(0);
    for (const r of radiohead.catalogRecords) expect(evidence.getRelease(r.artist, r.title)).toBeDefined();
  });

  it("artist_connections makes every song it lists evidence: own songs, what they lift, who lifted them", async () => {
    // An open_samples step on any of these must pass submit_quest; one that
    // isn't evidence costs the model a round to learn "no tool returned it".
    for (const artist of ["Kanye West", "James Brown", "Daft Punk"]) {
      const { get, evidence } = setup();
      const out = await call(get("artist_connections"), { artist });
      expect(out.found, artist).toBe(true);
      const lists = { songs: out.songs, liftsFrom: out.liftsFrom, sampledBy: out.sampledBy } as Record<string, SongRow[]>;
      for (const [name, rows] of Object.entries(lists)) {
        for (const s of rows) {
          expect(evidence.hasSong(s.artist, s.title), `${artist} ${name}: ${s.artist} — ${s.title}`).toBe(true);
          if (s.catalogRecord) expect(evidence.getRelease(s.catalogRecord.artist, s.catalogRecord.title)).toBeDefined();
        }
      }
    }
    // Each list is exercised by at least one of those artists.
    const seen = (artist: string) => call(setup().get("artist_connections"), { artist });
    expect((await seen("Kanye West")).songs.length).toBeGreaterThan(0);
    expect((await seen("Kanye West")).liftsFrom.length).toBeGreaterThan(0);
    expect((await seen("James Brown")).sampledBy.length).toBeGreaterThan(0);
  });

  it("related_songs finds shared DNA and records the shared sources", async () => {
    const { get, evidence } = setup();
    const out = await call(get("related_songs"), { artist: "Public Enemy", title: "Fight the Power" });
    expect(out.found).toBe(true);
    const ll = out.related.find((r: { artist: string }) => r.artist === "LL Cool J");
    expect(ll).toMatchObject({ title: "Mama Said Knock You Out", direct: false, shares: ["James Brown — Funky Drummer"] });
    expect(evidence.hasSong("James Brown", "Funky Drummer")).toBe(true);
    expect((await call(get("related_songs"), { artist: "Nobody", title: "Nothing" })).found).toBe(false);
  });

  it("related_songs makes every related song evidence, not only the sources they share", async () => {
    for (const [artist, title] of [
      ["Public Enemy", "Fight the Power"],
      ["Chic", "Good Times"],
      ["Kanye West", "Stronger"],
    ]) {
      const { get, evidence } = setup();
      const out = await call(get("related_songs"), { artist, title });
      expect(out.found, `${artist} — ${title}`).toBe(true);
      expect(out.related.length).toBeGreaterThan(0);
      for (const r of out.related as SongRow[]) {
        expect(evidence.hasSong(r.artist, r.title), `related to ${title}: ${r.artist} — ${r.title}`).toBe(true);
        if (r.catalogRecord) expect(evidence.getRelease(r.catalogRecord.artist, r.catalogRecord.title)).toBeDefined();
      }
    }
  });

  it("keeps every result small enough to send back to the model", async () => {
    const { get } = setup({ genres: { Rock: 0.9 }, topArtists: ["Nas"] });
    const results = [
      await call(get("search_catalog"), { genre: "rock", limit: 12 }),
      await call(get("trace_sample_chain"), { artist: "Kanye West", title: "Stronger", depth: 4 }),
      await call(get("most_sampled"), { limit: 10 }),
      await call(get("artist_connections"), { artist: "Kanye West" }),
      await call(get("related_songs"), { artist: "Chic", title: "Good Times" }),
      await call(get("listener_taste"), {}),
    ];
    for (const r of results) expect(JSON.stringify(r).length).toBeLessThan(6000);
  });
});

describe("listener_taste", () => {
  it("says when there is no listener", async () => {
    expect(await call(setup().get("listener_taste"), {})).toMatchObject({ available: false });
  });

  it("returns the sanitised summary with hints, and none of it becomes evidence", async () => {
    const taste = {
      genres: { "Hip-Hop": 0.9, Rock: 3, Jazz: -1 },
      moods: { Raw: 0.8, sleepy: 0.5 },
      topArtists: ["  Nas‮ ", ""],
      recent: [{ artist: "Burial", title: "Untrue" }, { artist: "", title: "nothing" }],
      crated: [{ artist: "Fake Artist", title: "Not In The Catalogue" }],
      avoidTitles: ["Under Pressure"],
    } as unknown as TasteSummary;
    const { get, evidence } = setup(taste);
    const out = await call(get("listener_taste"), {});
    expect(out.available).toBe(true);
    expect(out.genres).toEqual({ Rock: 1, "Hip-Hop": 0.9, Jazz: 0 });
    expect(out.moods).toEqual({ raw: 0.8 });
    expect(out.topArtists).toEqual(["Nas"]);
    expect(out.recent).toEqual([{ artist: "Burial", title: "Untrue" }]);
    expect(out.hints.topGenres[0]).toEqual({ genre: "Rock", weight: 1, searchWith: "rock" });
    expect(out.hints.leastExplored).toHaveLength(3);
    for (const lane of out.hints.leastExplored) expect(["Rock", "Hip-Hop"]).not.toContain(lane.genre);
    expect(evidence.hasSong("Fake Artist", "Not In The Catalogue")).toBe(false);
    expect(evidence.songCount + evidence.releaseCount).toBe(0);
  });

  it("sanitiseTaste clamps sizes, refuses junk types, and drops an empty summary", () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ artist: `A${i}`, title: `T${i}` }));
    const t = sanitiseTaste({ recent: many, crated: many, topArtists: many.map((s) => s.artist) })!;
    expect(t.recent).toHaveLength(20);
    expect(t.crated).toHaveLength(30);
    expect(t.topArtists).toHaveLength(10);
    expect(sanitiseTaste({ genres: { Rock: "lots" } })).toBeUndefined();
    expect(sanitiseTaste("rock")).toBeUndefined();
    expect(sanitiseTaste({})).toBeUndefined();
    expect(tasteSummarySchema.safeParse({ recent: Array.from({ length: 500 }, () => ({ artist: "a", title: "b" })) }).success).toBe(false);
  });
});

describe("submit_quest", () => {
  it("rejects a record no tool returned, then accepts the same quest once a tool has", async () => {
    const { get } = setup();
    const submit = get("submit_quest");
    expect((await call(submit, "not an object")).refused).toMatch(/one JSON object/);

    const draft = {
      title: "Under Stronger",
      blurb: "Kanye lifted Daft Punk, who lifted Edwin Birdsong. Follow it back.",
      badge: { name: "Chain Digger", accent: "sony" },
      steps: [
        { kind: "open_samples", artist: "Kanye West", title: "Stronger", label: "Open the samples on Stronger" },
        { kind: "open_samples", artist: "Daft Punk", title: "Harder, Better, Faster, Stronger", label: "Go back one" },
        { kind: "open_samples", artist: "Edwin Birdsong", title: "Cola Bottle Baby", label: "And back again" },
      ],
    };
    const before = await call(submit, draft);
    expect(before.accepted).toBe(false);
    expect(before.errors.join("\n")).toMatch(/step 1 \(open_samples\): no tool returned the song "Kanye West — Stronger"/);

    await call(get("trace_sample_chain"), { artist: "Kanye West", title: "Stronger" });
    const after = await call(submit, draft);
    expect(after.accepted).toBe(true);
    const quest = after.result as Quest;
    expect(quest).toMatchObject({ id: "p-test", kind: "personal", source: "ai", model: "test-model", title: "Under Stronger" });
    expect(quest.steps.map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
  });
});
