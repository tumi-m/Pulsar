import { describe, it, expect } from "vitest";
import { Evidence, NAME_MAX } from "@/lib/quests/evidence";
import { releaseMatchesFilter } from "@/lib/quests/match";
import {
  QUEST_DRAFT_JSON_SCHEMA,
  QUEST_MOODS,
  QUEST_STEP_KINDS,
  cleanQuestText,
  clipQuestText,
  countMatching,
  questDraftSchema,
  validateQuestDraft,
  type QuestDraft,
  type ValidateContext,
  miscounts,
  namesIt,
} from "@/lib/quests/validate";
import { QUEST_ACCENTS, TEXT_LIMITS, type Quest } from "@/lib/quests/types";
import type { Release } from "@/lib/types";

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

/* Built from char codes so the test source itself holds no invisible characters. */
const RLO = String.fromCharCode(0x202e);
const LRI = String.fromCharCode(0x2066);
const ZWSP = String.fromCharCode(0x200b);
const NUL = String.fromCharCode(0);
const BEL = String.fromCharCode(7);

const untrue = rel("Burial", "Untrue", { genre: "Electronic / UK Garage", mood: "melancholic", label: "Hyperdub" });
const catalog: Release[] = [
  untrue,
  rel("Portishead", "Dummy", { release_date: "1994-08-22", genre: "Trip-Hop", mood: "melancholic", label: "Go! Beat" }),
  rel("Massive Attack", "Mezzanine", { release_date: "1998-04-20", genre: "Trip-Hop", mood: "hypnotic", label: "Virgin" }),
  rel("Tricky", "Maxinquaye", { release_date: "1995-02-20", genre: "Trip-Hop / Experimental", mood: "raw", label: "4th & B'way" }),
  rel("Aphex Twin", "Selected Ambient Works 85-92", { release_date: "1992-02-12", genre: "Electronic / Ambient", mood: "hypnotic", label: "Apollo" }),
  rel("Boards of Canada", "Music Has the Right to Children", { release_date: "1998-04-20", genre: "Electronic / IDM", mood: "hypnotic", label: "Warp" }),
];

function evidence(): Evidence {
  const ev = new Evidence();
  ev.addRelease(untrue);
  ev.addRelease(catalog[1]);
  ev.addSong({ artist: "Kanye West", title: "Stronger" });
  ev.addSong({ artist: "Daft Punk", title: "Harder, Better, Faster, Stronger" });
  return ev;
}

function ctx(over: Partial<ValidateContext> = {}): ValidateContext {
  return {
    evidence: evidence(),
    catalog,
    kind: "personal",
    id: "p-test",
    createdAt: "2026-12-15T10:00:00.000Z",
    source: "ai",
    model: "deepseek-v4.1-flash:1214-cloud",
    ...over,
  };
}

function goodDraft(): QuestDraft {
  return {
    title: "Bristol, 1994",
    blurb: "Trip-hop came out of Bristol sounding like nowhere else. Start at the source.",
    badge: { name: "Trip-Hop Cartographer", accent: "tps" },
    steps: [
      { kind: "listen", label: "Play Dummy by Portishead", artist: "Portishead", title: "Dummy" },
      { kind: "listen_matching", label: "Play 2 trip-hop records", filter: { genre: "trip-hop" }, count: 2 },
      { kind: "crate", label: "Crate Untrue", artist: "Burial", title: "Untrue", hint: "Night bus music." },
      { kind: "open_samples", label: "Open the samples on Stronger", artist: "Kanye West", title: "Stronger" },
      { kind: "export", label: "Export the crate" },
    ],
  };
}

/** Validate with one tweak; returns the errors (asserting it failed). */
function errorsFor(mutate: (d: QuestDraft) => void, c: ValidateContext = ctx()): string[] {
  const d = goodDraft();
  mutate(d);
  const res = validateQuestDraft(d, c);
  if (res.ok) throw new Error("expected the draft to fail validation");
  return res.errors;
}

function questFor(mutate: (d: QuestDraft) => void = () => {}, c: ValidateContext = ctx()): Quest {
  const d = goodDraft();
  mutate(d);
  const res = validateQuestDraft(d, c);
  if (!res.ok) throw new Error(`expected a valid draft, got: ${res.errors.join(" | ")}`);
  return res.quest;
}

describe("a step's label and what the step asks for", () => {
  it("are put right, or sent back, when they differ", () => {
    const quest = questFor((d) => {
      d.steps[0].label = "Play Blue Lines by Massive Attack";
      d.steps[2].label = "Crate the night bus one";
      d.steps[3].label = "Look underneath";
    });
    expect(quest.steps.map((s) => s.label)).toEqual(["Play Dummy by Portishead", "Play 2 trip-hop records", "Crate Untrue by Burial", "Open the samples on Stronger by Kanye West", "Export the crate"]);
    expect(errorsFor((d) => void (d.steps[1].label = "Play 5 trip-hop records"))).toEqual(['step 2 (listen_matching) label: gives a different number from "count", which is 2. Make them agree.']);
  });
  it("agree about how many", () => {
    for (const [label, count] of [["Play 3 jazz records", 3], ["Play three jazz records", 3], ["Play some jazz", 3], ["Play two 90s records", 2], ["Crate the one that got away, and the one after", 2], ["Play 3 records from the 1990s", 3]] as const)
      expect([label, miscounts(label, count)]).toEqual([label, false]);
    for (const [label, count] of [["Play 5 jazz records", 3], ["Play one jazz record", 2], ["Crate four (4) tapes", 2]] as const) expect([label, miscounts(label, count)]).toEqual([label, true]);
  });
  it("mean the same record", () => {
    const song = { artist: "Pete Rock & C.L. Smooth", title: "They Reminisce Over You (T.R.O.Y.)" };
    for (const label of ["Open They Reminisce Over You", "Play the C.L. Smooth one", "Play They Reminisce over you by Pete Rock and CL Smooth"]) expect([label, namesIt(label, song)]).toEqual([label, true]);
    for (const label of ["Play Untrue by Burial", "Play the record that started it"]) expect([label, namesIt(label, song)]).toEqual([label, false]);
  });
});

describe("Evidence", () => {
  it("records releases and songs by normalised key", () => {
    const ev = evidence();
    expect(ev.releaseCount).toBe(2);
    expect(ev.songCount).toBe(2);
    ev.addRelease(rel("burial", "Untrue (Remastered)"));
    expect(ev.releaseCount).toBe(2);
    expect(ev.releases().map((r) => r.title)).toEqual(["Untrue", "Dummy"]);
  });

  it("finds a release by an edition or a looser artist spelling", () => {
    const ev = new Evidence();
    ev.addRelease(rel("The Notorious B.I.G.", "Ready to Die"));
    expect(ev.getRelease("the notorious b.i.g.", "Ready To Die")?.artist).toBe("The Notorious B.I.G.");
    expect(ev.getRelease("Notorious B.I.G.", "Ready to Die (Remastered)")?.title).toBe("Ready to Die");
    expect(ev.getRelease("Notorious B.I.G.", "Life After Death")).toBeUndefined();
  });

  it("hasSong is true for songs and for releases", () => {
    const ev = evidence();
    expect(ev.hasSong("kanye west", "stronger")).toBe(true);
    expect(ev.hasSong("Burial", "Untrue")).toBe(true);
    expect(ev.hasSong("Kanye West", "Power")).toBe(false);
    expect(ev.getSong("daft punk", "harder better faster stronger")).toEqual({
      artist: "Daft Punk",
      title: "Harder, Better, Faster, Stronger",
    });
  });

  it("ignores junk", () => {
    const ev = new Evidence();
    ev.addRelease(null as never);
    ev.addSong({ artist: 1, title: "x" } as never);
    expect(ev.releaseCount + ev.songCount).toBe(0);
  });
});

describe("validateQuestDraft — a good draft", () => {
  it("returns a complete quest with ids s1..sN", () => {
    const q = questFor();
    expect(q).toMatchObject({
      version: 1,
      id: "p-test",
      kind: "personal",
      source: "ai",
      model: "deepseek-v4.1-flash:1214-cloud",
      title: "Bristol, 1994",
      badge: { name: "Trip-Hop Cartographer", accent: "tps" },
      createdAt: "2026-12-15T10:00:00.000Z",
    });
    expect(q.steps.map((s) => s.id)).toEqual(["s1", "s2", "s3", "s4", "s5"]);
    expect(q.steps.map((s) => s.kind)).toEqual(["listen", "listen_matching", "crate", "open_samples", "export"]);
    expect(q.day).toBeUndefined();
    expect(q.expiresAt).toBeUndefined();
    expect(JSON.parse(JSON.stringify(q))).toEqual(q);
  });

  it("embeds the evidence's snapshot, not the model's spelling", () => {
    const q = questFor((d) => {
      d.steps[0] = { kind: "listen", label: "Play Dummy", artist: "PORTISHEAD", title: "dummy (deluxe edition)" };
    });
    const step = q.steps[0];
    expect(step.kind === "listen" && step.release).toEqual(catalog[1]);
    expect(step.kind === "listen" && step.release).not.toBe(catalog[1]);
    const samples = q.steps[3];
    expect(samples.kind === "open_samples" && samples.song).toEqual({ artist: "Kanye West", title: "Stronger" });
  });

  it("carries day and expiresAt for dailies, and the model only for AI quests", () => {
    const daily = questFor(undefined, ctx({ kind: "daily", id: "daily-2026-12-15", day: "2026-12-15", expiresAt: "2026-12-15T23:59:59.999Z" }));
    expect(daily).toMatchObject({ kind: "daily", day: "2026-12-15", expiresAt: "2026-12-15T23:59:59.999Z" });
    const template = questFor(undefined, ctx({ source: "template" }));
    expect(template.source).toBe("template");
    expect("model" in template).toBe(false);
  });

  it("accepts the arguments as a JSON string", () => {
    const res = validateQuestDraft(JSON.stringify(goodDraft()), ctx());
    expect(res.ok).toBe(true);
  });

  it("accepts numbers sent as strings, enum values in any case, and nulls for optional fields", () => {
    const q = questFor((d) => {
      const raw = d as unknown as { badge: { accent: string }; steps: Record<string, unknown>[] };
      raw.badge.accent = " TPS ";
      raw.steps[1] = { kind: "Crate_Matching", label: "Crate 2 from the 1990s", filter: { decade: "1990s", genre: null }, count: "2" };
      raw.steps[0].hint = null;
    });
    expect(q.badge.accent).toBe("tps");
    expect(q.steps[1]).toMatchObject({ kind: "crate_matching", filter: { decade: 1990 }, count: 2 });
    expect("hint" in q.steps[0]).toBe(false);
  });
});

describe("validateQuestDraft — shape", () => {
  it("rejects a non-object or unparseable input", () => {
    const bad = validateQuestDraft("{not json", ctx());
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.errors[0]).toMatch(/not valid JSON/);
    const nothing = validateQuestDraft(undefined, ctx());
    expect(nothing.ok).toBe(false);
  });

  it("names missing fields", () => {
    const errors = errorsFor((d) => {
      delete (d as Partial<QuestDraft>).title;
      delete (d.steps[0] as Partial<QuestDraft["steps"][number]>).label;
    });
    expect(errors).toContain("title: required");
    expect(errors).toContain("step 1 label: required");
  });

  it("names an unknown step kind with the allowed ones", () => {
    const errors = errorsFor((d) => {
      (d.steps[0] as { kind: string }).kind = "play";
    });
    expect(errors[0]).toMatch(/^step 1 kind: /);
    expect(errors[0]).toMatch(/listen_matching/);
  });

  it("explains an unknown filter field", () => {
    const errors = errorsFor((d) => {
      d.steps[1].filter = { genre: "trip-hop", year: 1994 } as never;
    });
    expect(errors[0]).toMatch(/^step 2 filter: .*year.*genre, mood, decade, artist and label/);
  });

  it("refuses a count that isn't a number", () => {
    const errors = errorsFor((d) => {
      (d.steps[1] as { count: unknown }).count = "three";
    });
    expect(errors[0]).toMatch(/^step 2 count: must be a whole number/);
  });

  it("refuses an unknown mood", () => {
    const errors = errorsFor((d) => {
      d.steps[1].filter = { mood: "sad" } as never;
    });
    expect(errors[0]).toMatch(/^step 2 filter\.mood: .*melancholic/);
  });

  it("questDraftSchema alone parses a good draft", () => {
    expect(questDraftSchema.safeParse(goodDraft()).success).toBe(true);
  });
});

describe("validateQuestDraft — text", () => {
  it("cleans control and bidi characters out of every text field", () => {
    const q = questFor((d) => {
      d.title = `  Bristol,${NUL}\n 1994${RLO} `;
      d.blurb = `Trip${ZWSP}-hop.${BEL}\tStart${LRI} here.`;
      d.badge.name = `Trip-Hop\r\nCartographer`;
      d.steps[0].label = `Play ${RLO}Dummy`;
      d.steps[0].hint = `Side A${NUL}first.`;
    });
    expect(q.title).toBe("Bristol, 1994");
    expect(q.blurb).toBe("Trip-hop. Start here.");
    expect(q.badge.name).toBe("Trip-Hop Cartographer");
    expect(q.steps[0].label).toBe("Play Dummy");
    expect(q.steps[0].hint).toBe("Side A first.");
    for (const s of [q.title, q.blurb, q.badge.name, ...q.steps.map((x) => x.label)]) {
      expect(s).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069]/);
    }
  });

  it("refuses a title over the limit instead of cutting it", () => {
    const errors = errorsFor((d) => {
      d.title = "x".repeat(TEXT_LIMITS.title + 1);
    });
    expect(errors).toEqual([`title: ${TEXT_LIMITS.title + 1} characters, the limit is ${TEXT_LIMITS.title}. Shorten it.`]);
  });

  it("measures length after cleaning", () => {
    const q = questFor((d) => {
      d.title = `${"x".repeat(TEXT_LIMITS.title)}${RLO}${RLO}   `;
    });
    expect(q.title).toHaveLength(TEXT_LIMITS.title);
  });

  it("refuses an over-long label, blurb or badge name", () => {
    const errors = errorsFor((d) => {
      d.blurb = "b".repeat(TEXT_LIMITS.blurb + 5);
      d.badge.name = "n".repeat(TEXT_LIMITS.badgeName + 1);
      d.steps[2].label = "l".repeat(TEXT_LIMITS.stepLabel + 1);
    });
    expect(errors).toContain(`blurb: ${TEXT_LIMITS.blurb + 5} characters, the limit is ${TEXT_LIMITS.blurb}. Shorten it.`);
    expect(errors).toContain(`badge.name: ${TEXT_LIMITS.badgeName + 1} characters, the limit is ${TEXT_LIMITS.badgeName}. Shorten it.`);
    expect(errors).toContain(`step 3 (crate) label: ${TEXT_LIMITS.stepLabel + 1} characters, the limit is ${TEXT_LIMITS.stepLabel}. Shorten it.`);
  });

  it("leaves out a sentence too many of a blurb, and keeps the quest", () => {
    const fits = "Bristol in the rain, three ways. Start with the slow one, then hear who was listening.";
    const q = questFor((d) => {
      d.blurb = `${fits} ${"And then there is more to say about it, as there always is, and it goes on for a good while longer than anybody was going to read on a phone. ".repeat(2)}`;
    });
    expect(q.blurb).toBe(fits);
    // Too little left to stand by itself: that one is sent back.
    expect(errorsFor((d) => void (d.blurb = `Rain. ${"word ".repeat(60)}`))[0]).toMatch(/^blurb: \d+ characters/);
  });

  it("refuses empty text", () => {
    const errors = errorsFor((d) => {
      d.title = `  ${RLO} `;
      d.steps[0].label = "";
    });
    expect(errors).toContain("title: empty; write one.");
    expect(errors).toContain("step 1 (listen) label: empty; write one.");
  });

  it("trims an over-long hint rather than refusing it", () => {
    const q = questFor((d) => {
      d.steps[2].hint = "h".repeat(TEXT_LIMITS.stepHint + 40);
    });
    expect(q.steps[2].hint).toHaveLength(TEXT_LIMITS.stepHint);
    expect(q.steps[2].hint?.endsWith("…")).toBe(true);
  });
});

describe("validateQuestDraft — badge", () => {
  it("needs a Walkman accent", () => {
    const errors = errorsFor((d) => {
      d.badge.accent = "red";
    });
    expect(errors).toEqual([`badge.accent: "red" is not one of ${QUEST_ACCENTS.join(", ")}.`]);
  });
});

describe("validateQuestDraft — steps", () => {
  it("needs MIN_STEPS..MAX_STEPS steps", () => {
    expect(errorsFor((d) => d.steps.splice(2))).toContain("steps: a quest needs 3 to 6 steps; this one has 2.");
    const tooMany = errorsFor((d) => {
      d.steps.push(
        { kind: "favorite", label: "Favorite Untrue", artist: "Burial", title: "Untrue" },
        { kind: "crate_matching", label: "Crate 1 hypnotic record", filter: { mood: "hypnotic" }, count: 1 }
      );
    });
    expect(tooMany).toContain("steps: a quest needs 3 to 6 steps; this one has 7.");
  });

  it("refuses a record no tool returned", () => {
    const errors = errorsFor((d) => {
      d.steps[0] = { kind: "listen", label: "Play Blue Lines", artist: "Massive Attack", title: "Blue Lines" };
    });
    expect(errors).toEqual([
      'step 1 (listen): "Massive Attack — Blue Lines" did not come back from any tool in this run. Look it up first, or pick a record the tools returned.',
    ]);
  });

  it("refuses a catalogue record that is in the catalogue but not in the evidence", () => {
    // Mezzanine is in the catalogue, but this run's tools never returned it.
    const errors = errorsFor((d) => {
      d.steps[2] = { kind: "favorite", label: "Favorite Mezzanine", artist: "Massive Attack", title: "Mezzanine" };
    });
    expect(errors[0]).toMatch(/^step 3 \(favorite\): "Massive Attack — Mezzanine" did not come back/);
  });

  it("needs artist and title on record steps", () => {
    const errors = errorsFor((d) => {
      d.steps[2] = { kind: "crate", label: "Crate it", title: "Untrue" };
    });
    expect(errors).toEqual(['step 3 (crate): give the record\'s "artist" and "title" exactly as a tool returned them.']);
  });

  it("open_samples needs a song in the evidence", () => {
    const errors = errorsFor((d) => {
      d.steps[3] = { kind: "open_samples", label: "Open Power", artist: "Kanye West", title: "Power" };
    });
    expect(errors[0]).toMatch(/^step 4 \(open_samples\): no tool returned the song "Kanye West — Power"/);
    // And says which would do, or that none would, rather than leave it to guess again.
    expect(errors[0]).toMatch(/By the artists in this quest there is "Kanye West — Stronger"\.$/);
    expect(
      errorsFor((d) => {
        d.steps[3] = { kind: "open_samples", label: "Open Teardrop", artist: "Massive Attack", title: "Teardrop" };
      })[0]
    ).toMatch(/There is none by anybody in this quest: make this step a different kind\.$/);
    const missing = errorsFor((d) => {
      d.steps[3] = { kind: "open_samples", label: "Open it" };
    });
    expect(missing[0]).toMatch(/^step 4 \(open_samples\): give the song's "artist" and "title"/);
  });

  it("allows only one export step", () => {
    const errors = errorsFor((d) => {
      d.steps.push({ kind: "export", label: "Export again" });
    });
    expect(errors).toEqual(["step 6 (export): a quest can have only one export step (step 5 is one already)."]);
  });

  it("refuses duplicate steps — same record, or same filter written differently", () => {
    const sameRecord = errorsFor((d) => {
      d.steps[2] = { kind: "listen", label: "Play Dummy again", artist: "portishead", title: "Dummy (Remastered)" };
    });
    expect(sameRecord).toEqual(["step 3 (listen): asks for the same thing as step 1; make every step ask for something different."]);
    const sameFilter = errorsFor((d) => {
      d.steps[2] = { kind: "listen_matching", label: "Play 1 trip hop record", filter: { genre: "Trip Hop" }, count: 1 };
    });
    expect(sameFilter[0]).toMatch(/^step 3 \(listen_matching\): asks for the same thing as step 2/);
  });

  it("the same record may be a listen and a crate step", () => {
    const q = questFor((d) => {
      d.steps[2] = { kind: "crate", label: "Crate Dummy", artist: "Portishead", title: "Dummy" };
    });
    expect(q.steps.map((s) => s.kind)).toContain("crate");
  });

  it("refuses a quest of only favorite and export steps", () => {
    const errors = errorsFor((d) => {
      d.steps = [
        { kind: "favorite", label: "Favorite Untrue", artist: "Burial", title: "Untrue" },
        { kind: "favorite", label: "Favorite Dummy", artist: "Portishead", title: "Dummy" },
        { kind: "export", label: "Export" },
      ];
    });
    expect(errors).toEqual([
      "steps: add at least one listen, listen_matching, crate, crate_matching or open_samples step; favorite and export alone don't make a quest.",
    ]);
  });
});

describe("validateQuestDraft — counted steps", () => {
  const matching = (filter: unknown, count?: unknown) => (d: QuestDraft) => {
    d.steps[1] = { kind: "listen_matching", label: "Play some", filter, count } as never;
  };

  it("needs a filter with at least one field", () => {
    const need = 'step 2 (listen_matching): needs a "filter" with at least one of genre, mood, decade, artist, label.';
    expect(errorsFor(matching(undefined, 2))).toEqual([need]);
    expect(errorsFor(matching({}, 2))).toEqual([need]);
    expect(errorsFor(matching({ genre: "  " }, 2))).toEqual([need]);
  });

  it("needs a decade that starts a decade, from 1900 to now", () => {
    for (const decade of [1995, 1890, 2030]) {
      expect(errorsFor(matching({ decade }, 1))).toEqual([
        `step 2 (listen_matching): filter.decade must be the first year of a decade from 1900 to 2020, e.g. 1990 for the 1990s (got ${decade}).`,
      ]);
    }
    expect(questFor(matching({ decade: 1990 }, 3)).steps[1]).toMatchObject({ filter: { decade: 1990 }, count: 3 });
  });

  it("caps filter strings at 60 characters", () => {
    const errors = errorsFor(matching({ genre: "g".repeat(61) }, 1));
    expect(errors).toEqual(["step 2 (listen_matching): filter.genre is 61 characters; keep it to 60."]);
  });

  it("needs a count from 1 to MAX_STEP_COUNT", () => {
    expect(errorsFor(matching({ genre: "trip-hop" }, 0))).toEqual([
      'step 2 (listen_matching): "count" must be a whole number from 1 to 5 (got 0).',
    ]);
    expect(errorsFor(matching({ genre: "electronic" }, 6))[0]).toMatch(/whole number from 1 to 5 \(got 6\)/);
    expect(errorsFor(matching({ genre: "trip-hop" }, 1.5))[0]).toMatch(/whole number from 1 to 5 \(got 1.5\)/);
    expect(errorsFor(matching({ genre: "trip-hop" }))).toEqual([
      'step 2 (listen_matching): "count" must be a whole number from 1 to 5.',
    ]);
  });

  it("refuses a count the catalogue can't satisfy", () => {
    expect(errorsFor(matching({ genre: "trip-hop" }, 4))).toEqual([
      'step 2 (listen_matching): only 3 catalogue records match genre "trip-hop"; ask for 3 or fewer, or widen the filter.',
    ]);
    expect(errorsFor(matching({ label: "warp" }, 2))).toEqual([
      'step 2 (listen_matching): only 1 catalogue record matches label "warp"; ask for 1 or fewer, or widen the filter.',
    ]);
    expect(errorsFor(matching({ genre: "polka", decade: 1990 }, 1))).toEqual([
      'step 2 (listen_matching): no catalogue record matches genre "polka" + decade 1990. Widen the filter.',
    ]);
  });

  it("accepts a count equal to what the catalogue holds", () => {
    const q = questFor(matching({ mood: "hypnotic", decade: 1990 }, 3));
    expect(q.steps[1]).toMatchObject({ kind: "listen_matching", filter: { mood: "hypnotic", decade: 1990 }, count: 3 });
  });

  it("countMatching counts distinct records", () => {
    expect(countMatching(catalog, { genre: "trip-hop" })).toBe(3);
    expect(countMatching([...catalog, rel("Portishead", "Dummy (Deluxe Edition)", { genre: "Trip-Hop" })], { genre: "trip-hop" })).toBe(3);
    expect(countMatching(catalog, {})).toBe(0);
  });
});

describe("validateQuestDraft — error reporting", () => {
  it("reports every problem at once, capped", () => {
    const errors = errorsFor((d) => {
      d.title = "";
      d.badge.accent = "red";
      d.steps[0] = { kind: "listen", label: "Play X", artist: "Nobody", title: "Nothing" };
    });
    expect(errors).toHaveLength(3);

    const many = validateQuestDraft(
      { title: "", blurb: "", badge: { name: "", accent: "x" }, steps: Array.from({ length: 24 }, () => ({ kind: "listen", label: "" })) },
      ctx()
    );
    expect(!many.ok && many.errors.length).toBe(20);
  });

  it("quotes model text briefly and cleanly", () => {
    const errors = errorsFor((d) => {
      d.steps[0] = { kind: "listen", label: "Play", artist: `Some${RLO}one`, title: "t".repeat(200) };
    });
    expect(errors[0].length).toBeLessThan(200);
    expect(errors[0]).not.toContain(RLO);
  });
});

describe("QUEST_DRAFT_JSON_SCHEMA", () => {
  it("describes exactly the draft shape", () => {
    const s = QUEST_DRAFT_JSON_SCHEMA;
    expect(s.type).toBe("object");
    expect(s.required).toEqual(["title", "blurb", "badge", "steps"]);
    expect(s.properties.badge.properties.accent.enum).toEqual([...QUEST_ACCENTS]);
    const step = s.properties.steps.items;
    expect(step.required).toEqual(["kind", "label"]);
    expect([...step.properties.kind.enum].sort()).toEqual([...QUEST_STEP_KINDS].sort());
    expect(step.properties.kind.enum).toHaveLength(7);
    expect(step.properties.filter.properties.mood.enum).toEqual([...QUEST_MOODS]);
    expect(Object.keys(step.properties.filter.properties).sort()).toEqual(["artist", "decade", "genre", "label", "mood"]);
    expect(s.properties.steps.minItems).toBe(3);
    expect(s.properties.steps.maxItems).toBe(6);
    expect(step.properties.count.maximum).toBe(5);
    // A tool's parameters travel as JSON.
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });

  it("every property the draft type has is described for the model", () => {
    const step = QUEST_DRAFT_JSON_SCHEMA.properties.steps.items.properties;
    expect(Object.keys(step).sort()).toEqual(["artist", "count", "filter", "hint", "kind", "label", "title"]);
    expect(step.kind.description).toMatch(/open_samples/);
  });

  it("says everything at the top level that Ollama keeps of a property", () => {
    // Ollama keeps type, description, enum and items of a top-level property;
    // a nested object's own `properties` may be dropped on the way in.
    const top = QUEST_DRAFT_JSON_SCHEMA.properties;
    for (const p of Object.values(top)) expect(p.description.length).toBeGreaterThan(20);
    for (const accent of QUEST_ACCENTS) expect(top.badge.description).toContain(accent);
    expect(top.badge.description).toContain(String(TEXT_LIMITS.badgeName));
  });
});

describe("validateQuestDraft — edges that pass", () => {
  it("exactly MIN_STEPS and exactly MAX_STEPS", () => {
    expect(questFor((d) => d.steps.splice(3)).steps).toHaveLength(3);
    const six = questFor((d) => {
      d.steps.push({ kind: "favorite", label: "Favorite Untrue", artist: "Burial", title: "Untrue" });
    });
    expect(six.steps.map((s) => s.id)).toEqual(["s1", "s2", "s3", "s4", "s5", "s6"]);
  });

  it("the current decade and the earliest one are both allowed", () => {
    const c = ctx({ catalog: [...catalog, rel("Little Simz", "Sometimes I Might Be Introvert", { release_date: "2021-09-03" })] });
    const q = questFor((d) => {
      d.steps[1] = { kind: "listen_matching", label: "Play one from the 2020s", filter: { decade: 2020 }, count: 1 };
    }, c);
    expect(q.steps[1]).toMatchObject({ filter: { decade: 2020 } });
    // 1900 is a legal decade; this catalogue just has nothing from it.
    const errors = errorsFor((d) => {
      d.steps[1] = { kind: "listen_matching", label: "Play one from the 1900s", filter: { decade: 1900 }, count: 1 };
    });
    expect(errors).toEqual(["step 2 (listen_matching): no catalogue record matches decade 1900. Widen the filter."]);
  });

  it("open_samples may name a release a tool returned", () => {
    const q = questFor((d) => {
      d.steps[3] = { kind: "open_samples", label: "Open the samples on Untrue", artist: "burial", title: "untrue" };
    });
    expect(q.steps[3]).toMatchObject({ kind: "open_samples", song: { artist: "Burial", title: "Untrue" } });
  });

  it("a listen_matching and a crate_matching step may share a filter", () => {
    const q = questFor((d) => {
      d.steps[2] = { kind: "crate_matching", label: "Crate 2 trip-hop records", filter: { genre: "trip-hop" }, count: 2 };
    });
    expect(q.steps.filter((s) => "filter" in s)).toHaveLength(2);
  });

  it("favorite and export are fine beside one digging step", () => {
    const q = questFor((d) => {
      d.steps = [
        { kind: "favorite", label: "Favorite Untrue", artist: "Burial", title: "Untrue" },
        { kind: "open_samples", label: "Open the samples on Stronger", artist: "Kanye West", title: "Stronger" },
        { kind: "export", label: "Export" },
      ];
    });
    expect(q.steps.map((s) => s.kind)).toEqual(["favorite", "open_samples", "export"]);
  });
});

describe("validateQuestDraft — artist filters count the artist's own records", () => {
  const can = rel("Can", "Tago Mago", { release_date: "1971-02-01", genre: "Krautrock" });
  const artistCatalog: Release[] = [
    ...catalog,
    can,
    rel("Natanael Cano", "Corridos Tumbados", { genre: "Corridos Tumbados / Latin Trap" }),
    rel("American Football", "American Football", { genre: "Emo / Math Rock" }),
    rel("Celia Cruz & Johnny Pacheco", "Celia & Johnny", { genre: "Salsa" }),
    rel("The Notorious B.I.G.", "Ready to Die", { genre: "Hip-Hop" }),
  ];
  const c = () => ctx({ catalog: artistCatalog });
  const matching = (filter: unknown, count: number) => (d: QuestDraft) => {
    d.steps[1] = { kind: "listen_matching", label: "Play some", filter, count } as never;
  };

  it("doesn't count other artists whose names merely contain the name", () => {
    // lib/match containment reads "Can" into Boards of Canada, Natanael Cano and
    // American Football; the catalogue still holds one Can record.
    expect(countMatching(artistCatalog, { artist: "Can" })).toBe(1);
    expect(errorsFor(matching({ artist: "Can" }, 3), c())).toEqual([
      'step 2 (listen_matching): only 1 catalogue record matches artist "Can"; ask for 1 or fewer, or widen the filter.',
    ]);
    expect(questFor(matching({ artist: "can" }, 1), c()).steps[1]).toMatchObject({ filter: { artist: "can" }, count: 1 });
  });

  it("counts records the artist is billed on, and ignores a leading The", () => {
    expect(countMatching(artistCatalog, { artist: "Johnny Pacheco" })).toBe(1);
    expect(countMatching(artistCatalog, { artist: "celia cruz" })).toBe(1);
    expect(countMatching(artistCatalog, { artist: "Celia Cruz & Johnny Pacheco" })).toBe(1);
    expect(countMatching(artistCatalog, { artist: "Notorious B.I.G." })).toBe(1);
    expect(countMatching(artistCatalog, { artist: "Johnny" })).toBe(0);
  });

  it("an artist nobody is billed as gets told to use the tool's spelling", () => {
    expect(errorsFor(matching({ artist: "Ca" }, 1), c())).toEqual([
      'step 2 (listen_matching): no catalogue record matches artist "Ca". Name the artist exactly as a tool returned it, or widen the filter.',
    ]);
  });

  it("every record it counts is one the reducer accepts", () => {
    // The count is the most a step may ask for, so it must never promise a
    // record that won't tick the step.
    for (const r of artistCatalog) {
      for (const artist of [r.artist, ...r.artist.split(/\s*&\s*/)]) {
        const counted = artistCatalog.filter((x) => countMatching([x], { artist }) === 1);
        expect(counted.length).toBeGreaterThanOrEqual(1);
        for (const x of counted) expect(releaseMatchesFilter(x, { artist })).toBe(true);
      }
    }
  });
});

describe("validateQuestDraft — fields a step doesn't use", () => {
  /** What a model that fills in every schema property sends for the ones it isn't using. */
  const EMPTY = { hint: "", artist: "", title: "", filter: { genre: "", mood: "", decade: "", artist: "", label: "" }, count: "" };

  it("reads empty values as unset instead of failing the draft", () => {
    const q = questFor((d) => {
      d.steps = [
        { ...EMPTY, kind: "listen", label: "Play Dummy", artist: "Portishead", title: "Dummy" },
        { ...EMPTY, kind: "listen_matching", label: "Play 2 trip-hop records", filter: { ...EMPTY.filter, genre: "trip-hop" }, count: 2 },
        { ...EMPTY, kind: "export", label: "Export the crate" },
      ] as never;
    });
    expect(q.steps.map((s) => s.kind)).toEqual(["listen", "listen_matching", "export"]);
    expect(q.steps[1]).toMatchObject({ filter: { genre: "trip-hop" }, count: 2 });
    expect(q.steps[1]).not.toHaveProperty("filter.mood");
    expect("hint" in q.steps[0]).toBe(false);
  });

  it("reads decade 0 as no decade", () => {
    const q = questFor((d) => {
      d.steps[1] = { kind: "listen_matching", label: "Play 2 trip-hop records", filter: { genre: "trip-hop", decade: 0 }, count: 2 };
    });
    expect((q.steps[1] as { filter: object }).filter).toEqual({ genre: "trip-hop" });
  });

  it("ignores a filter or count on a step that doesn't take one, and names on a step that doesn't", () => {
    const q = questFor((d) => {
      Object.assign(d.steps[0], { filter: { mood: "sad", year: 1994 }, count: "lots" });
      Object.assign(d.steps[4], { artist: "x".repeat(5000), title: 42, filter: "none" });
      Object.assign(d.steps[1], { artist: "Nobody", title: "Nothing" });
    });
    expect(q.steps[0]).not.toHaveProperty("filter");
    expect(q.steps[4]).toEqual({ id: "s5", kind: "export", label: "Export the crate" });
  });

  it("still asks a counted step for a filter and a count it left empty", () => {
    const errors = errorsFor((d) => {
      d.steps[1] = { ...EMPTY, kind: "listen_matching", label: "Play some" } as never;
    });
    expect(errors).toEqual([
      'step 2 (listen_matching): needs a "filter" with at least one of genre, mood, decade, artist, label.',
      'step 2 (listen_matching): "count" must be a whole number from 1 to 5.',
    ]);
  });
});

describe("validateQuestDraft — records named in signs", () => {
  const subtract = rel("Ed Sheeran", "- (Subtract)", { genre: "Pop" });
  const divide = { artist: "Ed Sheeran", title: "÷" };

  it("takes a record step, for a play of it is recognised", () => {
    const ev = evidence();
    ev.addRelease(subtract);
    const q = questFor((d) => {
      d.steps[0] = { kind: "listen", label: "Play - (Subtract)", artist: "Ed Sheeran", title: "- (Subtract)" };
    }, ctx({ evidence: ev, catalog: [...catalog, subtract] }));
    expect(q.steps[0]).toMatchObject({ release: { artist: "Ed Sheeran", title: "- (Subtract)" } });
  });

  it("and doesn't take another of his for it", () => {
    const ev = evidence();
    ev.addSong(divide);
    const errors = errorsFor((d) => {
      d.steps[3] = { kind: "open_samples", label: "Open +", artist: "Ed Sheeran", title: "+" };
    }, ctx({ evidence: ev }));
    expect(errors[0]).toMatch(/^step 4/);
  });
});

describe("validateQuestDraft — long input", () => {
  it("trims a hint of any length rather than refusing it", () => {
    const q = questFor((d) => {
      d.steps[0].hint = "h".repeat(5000);
    });
    expect(q.steps[0].hint).toHaveLength(TEXT_LIMITS.stepHint);
  });

  it("a runaway text field is refused with its real limit, so the model knows what to aim for", () => {
    const errors = errorsFor((d) => {
      d.title = "t".repeat(2000);
      d.steps[0].label = "l".repeat(2000);
    });
    expect(errors).toEqual([
      `title: is far too long; the limit is ${TEXT_LIMITS.title} characters`,
      `step 1 label: is far too long; the limit is ${TEXT_LIMITS.stepLabel} characters`,
    ]);
  });

  it("refuses a record or song name longer than any real one, before looking it up", () => {
    const errors = errorsFor((d) => {
      d.steps[0].title = "(".repeat(NAME_MAX + 1);
    });
    expect(errors).toEqual([
      "step 1 title: is far too long for a record or song name; give it exactly as a tool returned it",
    ]);
    // Evidence guards itself too: other callers hand it model text.
    expect(evidence().getRelease("Burial", "(".repeat(100_000))).toBeUndefined();
    expect(evidence().getSong("Burial", "(".repeat(100_000))).toBeUndefined();
  });

  it("stays cheap on the worst names it accepts", () => {
    // A long run of "(" is quadratic for lib/match's bracket pass; the loose
    // lookup used to redo it for every evidence release, which took seconds.
    const ev = evidence();
    for (let i = 0; i < 400; i++) ev.addRelease(rel(`Artiste ${i}`, `Record ${i}`));
    const draft = {
      ...goodDraft(),
      steps: Array.from({ length: 24 }, () => ({ kind: "listen", label: "Play", artist: "e", title: `${"(".repeat(NAME_MAX - 1)}x` })),
    };
    const t0 = performance.now();
    const res = validateQuestDraft(draft, ctx({ evidence: ev }));
    const ms = performance.now() - t0;
    expect(res.ok).toBe(false);
    expect(ms).toBeLessThan(400);
  });
});

describe("cleanQuestText / clipQuestText", () => {
  it("strips invisibles, turns controls into spaces, collapses whitespace", () => {
    expect(cleanQuestText(`a${RLO}b`)).toBe("ab");
    expect(cleanQuestText(`a${NUL}b`)).toBe("a b");
    expect(cleanQuestText(" a \n\t b ")).toBe("a b");
    expect(cleanQuestText(42)).toBe("");
  });
  it("clips on an ellipsis without splitting a surrogate pair", () => {
    expect(clipQuestText("abcdef", 4)).toBe("abc…");
    expect(clipQuestText("abc", 4)).toBe("abc");
    const emoji = "ab\u{1F3B5}cd";
    expect(clipQuestText(emoji, 4)).toBe("ab…");
  });
});
