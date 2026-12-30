import { describe, it, expect, vi, afterEach, afterAll } from "vitest";
import { CATALOG } from "@/lib/catalog";
import { SAMPLE_CATALOG, type CatalogSample } from "@/lib/samples-catalog";
import { releaseMatchesFilter, songKey } from "@/lib/quests/match";
import { applyQuestEvent, startProgress, stepProgressText } from "@/lib/quests/progress";
import {
  TEMPLATE_RECIPES,
  templateContext,
  templateDraft,
  templateQuest,
  type TemplateInput,
} from "@/lib/quests/templates";
import { countMatching, validateQuestDraft } from "@/lib/quests/validate";
import { MAX_STEPS, MIN_STEPS, TEXT_LIMITS, type Quest, type QuestFilter, type TasteSummary } from "@/lib/quests/types";
import type { Release } from "@/lib/types";
import { GENRE_BUCKETS, genreBucket, type GenreBucket } from "@/lib/utils";

function rel(artist: string, title: string, extra: Partial<Release> = {}): Release {
  return {
    id: `t-${artist}-${title}`,
    artist,
    title,
    type: "album",
    artwork_url: "",
    release_date: "2007-11-05",
    genre: null,
    tags: [],
    mood: null,
    spotify: null,
    apple_music: null,
    tidal: null,
    soundcloud: null,
    youtube_music: null,
    boomplay: null,
    created_at: "2007-11-05T00:00:00Z",
    curator_note: null,
    ...extra,
  };
}

const TASTE: TasteSummary = {
  genres: { "Hip-Hop": 0.9, Rock: 0.6, Electronic: 0.3 },
  moods: { raw: 0.8, energetic: 0.5 },
  topArtists: ["Kanye West", "Nas"],
  recent: [{ artist: "Burial", title: "Untrue" }],
  crated: [{ artist: "Portishead", title: "Dummy" }],
};

const START = Date.UTC(2026, 11, 15, 6, 30);
const DAYS = Array.from({ length: 90 }, (_, i) => {
  const now = new Date(START + i * 86_400_000);
  return { now, day: now.toISOString().slice(0, 10) };
});

function input(kind: "daily" | "personal", i: number, extra: Partial<TemplateInput> = {}): TemplateInput {
  const { now, day } = DAYS[i];
  return kind === "daily"
    ? { kind, day, now, id: `daily-${day}`, catalog: CATALOG, ...extra }
    : { kind, now, id: `p-${i}`, taste: TASTE, catalog: CATALOG, ...extra };
}

/* Key sets, not sameSong scans: templates copy their records and songs from
   these sources verbatim, so an exact key is the stronger check (and the
   90-day sweeps stay fast). */
const keysOf = (rs: readonly { artist: string; title: string }[]) => new Set(rs.map((r) => songKey(r.artist, r.title)));
const CATALOG_KEYS = keysOf(CATALOG);
const SAMPLE_KEYS = keysOf(
  SAMPLE_CATALOG.flatMap((e) => [
    { artist: e.artist, title: e.title },
    { artist: e.sourceArtist, title: e.sourceTitle },
  ])
);
const inCatalog = (r: Release) => CATALOG_KEYS.has(songKey(r.artist, r.title));
const inSampleGraph = (s: { artist: string; title: string }) => SAMPLE_KEYS.has(songKey(s.artist, s.title));

/** What every template quest must be, beyond passing the validator. */
function checkQuest(q: Quest, catalog: readonly Release[] = CATALOG) {
  const catalogKeys = catalog === CATALOG ? CATALOG_KEYS : keysOf(catalog);
  expect(q.version).toBe(1);
  expect(q.source).toBe("template");
  expect(q.model).toBeUndefined();
  expect(q.steps.length).toBeGreaterThanOrEqual(MIN_STEPS);
  expect(q.steps.length).toBeLessThanOrEqual(MAX_STEPS);
  expect(q.steps.map((s) => s.id)).toEqual(q.steps.map((_, i) => `s${i + 1}`));
  expect(q.title.length).toBeLessThanOrEqual(TEXT_LIMITS.title);
  expect(q.blurb.length).toBeLessThanOrEqual(TEXT_LIMITS.blurb);
  expect(q.badge.name.length).toBeLessThanOrEqual(TEXT_LIMITS.badgeName);
  // Plain, unhyped voice — in the template's own words. Record names are
  // whatever they are ("Out to Lunch!"), so they're taken out first.
  const names = q.steps.flatMap((s) => [
    ...("release" in s ? [s.release.clean_title ?? "", s.release.title, s.release.artist] : []),
    ...("song" in s ? [s.song.title, s.song.artist] : []),
    ...("filter" in s && s.filter.label ? [s.filter.label] : []),
  ]);
  let own = `${q.title} ${q.blurb} ${q.steps.map((s) => s.label).join(" ")}`;
  for (const n of names.filter(Boolean).sort((a, b) => b.length - a.length)) own = own.split(n).join(" ");
  expect(own).not.toMatch(/!|\b(epic|ultimate|insane|amazing|legendary|banger|vibes?)\b/i);
  for (const s of q.steps) {
    expect(s.label.length).toBeLessThanOrEqual(TEXT_LIMITS.stepLabel);
    if (s.hint) expect(s.hint.length).toBeLessThanOrEqual(TEXT_LIMITS.stepHint);
    if (s.kind === "listen" || s.kind === "crate" || s.kind === "favorite") {
      expect(catalogKeys.has(songKey(s.release.artist, s.release.title))).toBe(true);
    }
    if (s.kind === "open_samples") expect(inSampleGraph(s.song)).toBe(true);
    if (s.kind === "listen_matching" || s.kind === "crate_matching") {
      expect(s.count).toBeLessThanOrEqual(countMatching(catalog, s.filter));
    }
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("template recipes", () => {
  it("there are at least four", () => {
    expect(TEMPLATE_RECIPES.length).toBeGreaterThanOrEqual(4);
  });

  it("every recipe validates on 90 consecutive days, for both kinds", () => {
    let checked = 0;
    for (let i = 0; i < DAYS.length; i++) {
      for (const kind of ["daily", "personal"] as const) {
        const inp = input(kind, i);
        for (const recipe of TEMPLATE_RECIPES) {
          const built = templateDraft(recipe, inp);
          expect(built, `${recipe} ${kind} ${DAYS[i].day}`).not.toBeNull();
          const res = validateQuestDraft(built!.draft, templateContext(inp, built!.evidence));
          if (!res.ok) throw new Error(`${recipe} ${kind} ${DAYS[i].day}: ${res.errors.join(" | ")}`);
          checkQuest(res.quest);
          checked++;
        }
      }
    }
    expect(checked).toBe(90 * 2 * TEMPLATE_RECIPES.length);
  }, 30_000);

  it("each recipe draws on the catalogue the way its name says", () => {
    const inp = input("daily", 0);
    const kinds = (r: (typeof TEMPLATE_RECIPES)[number]) => templateDraft(r, inp)!.draft.steps.map((s) => s.kind);
    expect(kinds("chain").filter((k) => k === "open_samples").length).toBeGreaterThanOrEqual(2);
    expect(templateDraft("decade", inp)!.draft.steps.some((s) => s.filter?.decade !== undefined)).toBe(true);
    expect(templateDraft("mood", inp)!.draft.steps.some((s) => s.filter?.mood !== undefined)).toBe(true);
    expect(kinds("mood")).toEqual(expect.arrayContaining(["listen_matching", "favorite", "export"]));
    expect(templateDraft("lane", inp)!.draft.steps.some((s) => s.filter?.genre !== undefined)).toBe(true);
    expect(templateDraft("label", inp)!.draft.steps.some((s) => s.filter?.label !== undefined)).toBe(true);
  });
});

describe("templateQuest", () => {
  it("is a valid quest every day for 90 days, for both kinds", () => {
    const titles = new Set<string>();
    for (let i = 0; i < DAYS.length; i++) {
      for (const kind of ["daily", "personal"] as const) {
        const q = templateQuest(input(kind, i));
        checkQuest(q);
        titles.add(q.title);
      }
    }
    // Seeded, not stuck: three months of quests shouldn't be a handful of repeats.
    expect(titles.size).toBeGreaterThan(30);
  }, 30_000);

  it("dailies carry their day, id and an end-of-day expiry", () => {
    const q = templateQuest(input("daily", 3));
    const day = DAYS[3].day;
    expect(q).toMatchObject({ kind: "daily", id: `daily-${day}`, day, expiresAt: `${day}T23:59:59.999Z` });
    expect(q.createdAt).toBe(DAYS[3].now.toISOString());
  });

  it("a daily without a day takes now's UTC day", () => {
    const now = new Date("2026-12-31T23:30:00.000Z");
    const q = templateQuest({ kind: "daily", now, id: "daily-2026-12-31", catalog: CATALOG });
    expect(q.day).toBe("2026-12-31");
    expect(q.expiresAt).toBe("2026-12-31T23:59:59.999Z");
  });

  it("personal quests have no day or expiry", () => {
    const q = templateQuest(input("personal", 0));
    expect(q.kind).toBe("personal");
    expect(q.day).toBeUndefined();
    expect(q.expiresAt).toBeUndefined();
  });

  it("is deterministic: same inputs, identical quest", () => {
    for (const i of [0, 17, 89]) {
      for (const kind of ["daily", "personal"] as const) {
        expect(templateQuest(input(kind, i))).toEqual(templateQuest(input(kind, i)));
      }
    }
    // A structurally equal taste in another key order is the same input.
    const reordered: TasteSummary = {
      crated: TASTE.crated,
      recent: TASTE.recent,
      topArtists: TASTE.topArtists,
      moods: { energetic: 0.5, raw: 0.8 },
      genres: { Electronic: 0.3, Rock: 0.6, "Hip-Hop": 0.9 },
    };
    expect(templateQuest(input("personal", 5, { taste: reordered }))).toEqual(templateQuest(input("personal", 5)));
  });

  it("never touches Math.random", () => {
    const spy = vi.spyOn(Math, "random");
    for (let i = 0; i < 10; i++) templateQuest(input(i % 2 ? "daily" : "personal", i));
    expect(spy).not.toHaveBeenCalled();
  });

  it("varies with the day and the id", () => {
    const daily = new Set(DAYS.slice(0, 20).map((_, i) => JSON.stringify(templateQuest(input("daily", i)).steps)));
    expect(daily.size).toBeGreaterThan(10);
    const a = templateQuest(input("personal", 0, { id: "p-a" }));
    const others = ["p-b", "p-c", "p-d", "p-e"].map((id) => templateQuest(input("personal", 0, { id })));
    expect(others.some((q) => JSON.stringify(q.steps) !== JSON.stringify(a.steps))).toBe(true);
  });

  it("passes over a recently seen title while another recipe fits", () => {
    const first = templateQuest(input("personal", 2));
    const next = templateQuest(input("personal", 2, { taste: { ...TASTE, avoidTitles: [first.title.toUpperCase()] } }));
    expect(next.title).not.toBe(first.title);
    checkQuest(next);
  });

  it("still returns a quest when every title is one to avoid", () => {
    const titles = TEMPLATE_RECIPES.flatMap((r) => {
      const inp = input("personal", 4);
      const b = templateDraft(r, inp);
      const res = b && validateQuestDraft(b.draft, templateContext(inp, b.evidence));
      return res && res.ok ? [res.quest.title] : [];
    });
    const q = templateQuest(input("personal", 4, { taste: { ...TASTE, avoidTitles: titles } }));
    checkQuest(q);
  });

  it("works from the sample graph alone when the catalogue is empty", () => {
    for (const i of [0, 1, 2]) {
      const q = templateQuest(input("daily", i, { catalog: [] }));
      expect(q.steps.every((s) => s.kind === "open_samples")).toBe(true);
      expect(q.steps.length).toBeGreaterThanOrEqual(MIN_STEPS);
      checkQuest(q, []);
    }
  });
});

describe("taste", () => {
  it("out of your lane picks the bucket the taste weights lowest", () => {
    const genres: Record<string, number> = {
      "Hip-Hop": 1, Afrobeats: 1, Amapiano: 1, House: 1, Electronic: 1, Reggae: 1, "Soul / R&B": 1, Gospel: 1,
      Pop: 1, Rock: 1, Metal: 1, Blues: 1, Latin: 1, Classical: 1, "Folk / Country": 1, Jazz: 0.05,
    };
    for (let i = 0; i < 10; i++) {
      const built = templateDraft("lane", input("personal", i, { taste: { genres } }))!;
      expect(built.draft.title).toBe("Out of your lane: Jazz");
      expect(built.draft.steps.find((s) => s.kind === "listen_matching")?.filter).toEqual({ genre: "jazz" });
    }
  });

  it("an unweighted bucket counts as lowest, and untrusted weights are ignored", () => {
    const built = templateDraft("lane", input("personal", 0, { taste: { genres: { Jazz: "lots" as never, Rock: 0.2 } } }))!;
    expect(built.draft.title).not.toMatch(/Rock$/);
  });

  it("a daily with no taste changes lanes instead", () => {
    const built = templateDraft("lane", input("daily", 0))!;
    expect(built.draft.title).toMatch(/^Change lanes: /);
  });

  it("mood ring leans into the moods a listener already likes", () => {
    for (let i = 0; i < 10; i++) {
      const built = templateDraft("mood", input("personal", i, { taste: { moods: { ambient: 1 } } }))!;
      expect(built.draft.title).toBe("Mood ring: Ambient");
    }
  });

  it("chain digs prefer the listener's top artists", () => {
    let hits = 0;
    for (let i = 0; i < 20; i++) {
      const built = templateDraft("chain", input("personal", i, { taste: { topArtists: ["Kanye West"] } }))!;
      if (built.draft.steps.some((s) => s.artist === "Kanye West")) hits++;
    }
    expect(hits).toBeGreaterThan(3);
  });

  it("anchors on a record the listener hasn't played or crated when there is one", () => {
    const catalog = Array.from({ length: 6 }, (_, i) => rel(`Artist ${i}`, `Record ${i}`, { release_date: `197${i}-01-01` }));
    const crated = catalog.slice(0, 5).map((r) => ({ artist: r.artist, title: r.title }));
    for (let i = 0; i < 5; i++) {
      const built = templateDraft("decade", input("personal", i, { catalog, taste: { crated } }))!;
      const anchor = built.draft.steps.find((s) => s.kind === "listen")!;
      expect(songKey(anchor.artist!, anchor.title!)).toBe(songKey("Artist 5", "Record 5"));
    }
  });
});

describe("lane quests", () => {
  /** Every bucket at `rest`, the listener's own lane at 1, one lane at 0. */
  const tasteWith = (low: GenreBucket, rest = 0.5): Record<string, number> =>
    Object.fromEntries(GENRE_BUCKETS.map((b) => [b, b === low ? 0 : b === "Hip-Hop" ? 1 : rest]));
  const anchorOf = (b: { evidence: { releases(): Release[] } }) => b.evidence.releases()[0];
  const counted = (draft: { steps: { kind: string; filter?: QuestFilter; label: string }[] }) =>
    draft.steps.filter((s) => s.kind === "listen_matching" || s.kind === "crate_matching");

  it("asks for the genre word its filter checks, not the whole bucket", () => {
    // A filter holds one word; "Soul / R&B" is a keyword list. Naming the
    // bucket promised SZA – SOS would count toward a {genre: "soul"} step.
    const built = templateDraft("lane", input("personal", 0, { taste: { genres: tasteWith("Soul / R&B") } }))!;
    const { draft } = built;
    expect(draft.title).toBe("Out of your lane: Soul");
    expect(counted(draft).map((s) => [s.label, s.filter])).toEqual([
      ["Play 3 soul records", { genre: "soul" }],
      ["Crate one soul record you’d keep", { genre: "soul" }],
    ]);
    expect(JSON.stringify(draft.steps)).not.toContain("Soul / R&B");
  });

  it("every counted step names the word its filter checks, for every lane", () => {
    for (const low of GENRE_BUCKETS) {
      for (let i = 0; i < 6; i++) {
        for (const kind of ["personal", "daily"] as const) {
          const { draft } = templateDraft("lane", input(kind, i, kind === "personal" ? { taste: { genres: tasteWith(low) } } : {}))!;
          const steps = counted(draft);
          expect(steps).toHaveLength(2);
          for (const s of steps) {
            expect(s.label).toContain(` ${s.filter!.genre} record`);
            expect(draft.title.toLowerCase()).toContain(s.filter!.genre!);
          }
        }
      }
    }
  });

  it("anchors on a record the app files under that lane, never the listener's own", () => {
    for (const low of GENRE_BUCKETS) {
      if (low === "Hip-Hop") continue;
      for (let i = 0; i < 12; i++) {
        const built = templateDraft("lane", input("personal", i, { taste: { genres: tasteWith(low) } }))!;
        const anchor = anchorOf(built);
        const bucket = genreBucket(anchor.genre);
        expect(bucket, `${low}: ${anchor.artist} — ${anchor.title}`).not.toBe("Hip-Hop");
        // The way in also counts toward the lane's own steps.
        for (const s of counted(built.draft)) expect(releaseMatchesFilter(anchor, s.filter!)).toBe(true);
      }
    }
    // Lanes with a fitting anchor in the shipped catalogue are taken exactly.
    for (const low of ["Soul / R&B", "Jazz", "Gospel", "Electronic", "Metal"] as const) {
      for (let i = 0; i < 12; i++) {
        const anchor = anchorOf(templateDraft("lane", input("personal", i, { taste: { genres: tasteWith(low) } }))!);
        expect(genreBucket(anchor.genre), `${low}: ${anchor.artist} — ${anchor.title}`).toBe(low);
      }
    }
  });

  it("the anchor's listen ticks the counted listen step, as its hint says", () => {
    const inp = input("personal", 3, { taste: { genres: tasteWith("Jazz") } });
    const built = templateDraft("lane", inp)!;
    const res = validateQuestDraft(built.draft, templateContext(inp, built.evidence));
    if (!res.ok) throw new Error(res.errors.join(" | "));
    const q = res.quest;
    const [listen, matching] = q.steps;
    expect(listen.hint).toBe(`It counts toward "${matching.label}" too.`);
    const anchor = anchorOf(built);
    const after = applyQuestEvent(q, startProgress(q, inp.now), { type: "listen", release: anchor }, inp.now);
    expect(after.completedStepIds).toEqual(["s1"]);
    expect(stepProgressText(matching, after.progress.steps.s2)).toBe("1/3");
  });
});

describe("records a play can't be recognised as", () => {
  // No name at all: a step naming one could never tick.
  const nameless = [" ", "\u3000", "\u00a0", "\t", "\n"].map((t, i) => rel(`Artist ${i}`, t, { release_date: `197${i}-01-01`, mood: "raw", label: "Same Label" }));
  const playable = rel("Artist 9", "A Real Title", { release_date: "1979-01-01", mood: "raw", label: "Same Label" });

  it("are never picked as a template's record", () => {
    for (let i = 0; i < 20; i++) {
      for (const recipe of ["decade", "mood", "label"] as const) {
        const built = templateDraft(recipe, input("daily", i, { catalog: [...nameless, playable] }))!;
        const named = built.draft.steps.filter((s) => s.artist);
        expect(named.length, recipe).toBeGreaterThan(0);
        for (const s of named) expect(s.title, recipe).toBe("A Real Title");
      }
    }
  });

  it("a recipe with nothing playable to name steps aside", () => {
    const six = [...nameless, rel("Artist 5", "  ", { release_date: "1975-01-01", mood: "raw", label: "Same Label" })];
    const inp = input("daily", 0, { catalog: six });
    expect(templateDraft("decade", inp)).toBeNull();
    expect(templateDraft("mood", inp)).toBeNull();
    expect(templateDraft("label", inp)).toBeNull();
  });

  it("are not the ones named in signs", () => {
    const signs = ["- (Subtract)", "÷", "+", "(untitled)", "[ ]", "★"].map((t, i) => rel(`Artist ${i}`, t, { release_date: `197${i}-01-01`, mood: "raw", label: "Same Label" }));
    const built = templateDraft("decade", input("daily", 0, { catalog: signs }))!;
    expect(built.draft.steps.some((s) => signs.some((r) => r.title === s.title))).toBe(true);
  });
});

describe("small catalogues", () => {
  it("recipes step aside when the catalogue can't support them", () => {
    const tiny = [rel("Burial", "Untrue", { mood: "melancholic", label: "Hyperdub" })];
    const inp = input("daily", 0, { catalog: tiny });
    expect(templateDraft("decade", inp)).toBeNull();
    expect(templateDraft("mood", inp)).toBeNull();
    expect(templateDraft("lane", inp)).toBeNull();
    expect(templateDraft("label", inp)).toBeNull();
    const q = templateQuest(inp);
    checkQuest(q, tiny);
  });

  it("every listed record exists in the catalogue it was given", () => {
    const q = templateQuest(input("personal", 7));
    for (const s of q.steps) {
      if ("release" in s) expect(inCatalog(s.release)).toBe(true);
    }
  });

  it("never digs a decade later than now's, whatever the release dates say", () => {
    // A mistyped future date must not hand the validator a decade it refuses.
    const future = Array.from({ length: 8 }, (_, i) => rel(`Future ${i}`, `Record ${i}`, { release_date: `203${i}-01-01` }));
    const past = Array.from({ length: 6 }, (_, i) => rel(`Past ${i}`, `Record ${i}`, { release_date: `197${i}-01-01` }));
    for (let i = 0; i < 20; i++) {
      expect(templateDraft("decade", input("daily", i, { catalog: [...future, ...past] }))!.draft.title).toBe(
        "Decade dive: the 1970s"
      );
    }
    expect(templateDraft("decade", input("daily", 0, { catalog: future }))).toBeNull();
  });
});

describe("chain wording", () => {
  it("never builds a possessive from a name", () => {
    for (let i = 0; i < DAYS.length; i++) {
      for (const kind of ["daily", "personal"] as const) {
        const { draft } = templateDraft("chain", input(kind, i))!;
        for (const s of draft.steps) if (s.artist) expect(draft.blurb).not.toContain(`${s.artist}'s`);
      }
    }
  });
});

describe("a controlled sample graph", () => {
  /* Fresh module instances, so the sample graph and the chain cache are built
     from these entries instead of the shipped catalogue. The statically
     imported modules above keep the real graph. */
  async function withGraph(entries: CatalogSample[]) {
    vi.resetModules();
    const samples = await import("@/lib/samples-catalog");
    samples.SAMPLE_CATALOG.splice(0, samples.SAMPLE_CATALOG.length, ...entries);
    return import("@/lib/quests/templates");
  }
  const lift = (artist: string, title: string): CatalogSample => ({
    artist,
    title,
    year: "1994",
    sourceArtist: "The Source Band",
    sourceTitle: "The Break",
    sourceYear: "1973",
  });

  afterAll(() => {
    vi.resetModules();
  });

  it("names two takers by one artist by their titles", async () => {
    const t = await withGraph([lift("Nas", "One Take"), lift("Nas", "Two Take")]);
    // No catalogue: each two-song chain needs a record, so only the crossroads fits.
    const q = t.templateQuest(input("daily", 0, { catalog: [] }));
    expect(q.title).toBe("Who took The Break");
    expect(q.blurb).toBe(
      "One Take and Two Take both lift from The Break by The Source Band. Open the source, then the songs that took from it."
    );
    expect(q.steps.map((s) => s.label)).toEqual([
      "Open the samples on The Break by The Source Band",
      "Open One Take by Nas, which lifts from it",
      "Open Two Take by Nas, which lifts from it",
    ]);
  });

  it("names takers by artist when they differ", async () => {
    const t = await withGraph([lift("Nas", "One Take"), lift("Gang Starr", "Other Take")]);
    const q = t.templateQuest(input("daily", 0, { catalog: [] }));
    expect(q.blurb).toMatch(/^Nas and Gang Starr both lifted from The Break by The Source Band\. /);
  });

  it("a source taken by one song reads in the singular, and a chain names who lifts from whom", async () => {
    // The same lift listed twice: the source counts 2, but only one song took from it.
    const t = await withGraph([lift("Nas", "One Take"), { ...lift("Nas", "One Take"), note: "the drums, again" }]);
    const catalog = [rel("The Source Band", "Live at the Hall", { release_date: "1974-01-01" })];
    const blurbs = new Set(DAYS.slice(0, 20).map((_, i) => t.templateQuest(input("daily", i, { catalog })).blurb));
    expect(blurbs).toEqual(
      new Set([
        "Nas lifted from The Break by The Source Band. Open the source, then the song that took from it. Then put on The Source Band.",
        "One Take by Nas lifts from The Break by The Source Band. Follow the samples back. Then put on The Source Band.",
      ])
    );
  });

  it("does not depend on the server's locale", async () => {
    // mostSampledSources breaks its ties with localeCompare; reverse it and
    // the same seeds must still pick the same chains.
    const days = DAYS.slice(0, 30);
    const pick = (t: typeof import("@/lib/quests/templates")) =>
      days.map((_, i) => JSON.stringify(t.templateDraft("chain", input("daily", i))!.draft));
    vi.resetModules();
    const plain = pick(await import("@/lib/quests/templates"));
    vi.spyOn(String.prototype, "localeCompare").mockImplementation(function (this: string, other: string) {
      return this < other ? 1 : this > other ? -1 : 0;
    });
    vi.resetModules();
    const reversed = pick(await import("@/lib/quests/templates"));
    expect(String.prototype.localeCompare).toHaveBeenCalled();
    expect(reversed).toEqual(plain);
  });
});
