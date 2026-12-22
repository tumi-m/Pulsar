import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DEFAULT_MODEL } from "@/lib/ai/config";
import { CATALOG } from "@/lib/catalog";
import { mostSampledSources } from "@/lib/samples-catalog";
import { catalogSongs } from "@/lib/samples-graph";
import { cleanHint, dailyQuestId, fallbackQuest, generateQuest, questHint, shopKnows, staticHint, type HintStep } from "@/lib/quests/agent";
import { songKey } from "@/lib/quests/match";
import { MAX_STEPS, MIN_STEPS, TEXT_LIMITS, type Quest } from "@/lib/quests/types";
import { QUEST_DRAFT_JSON_SCHEMA } from "@/lib/quests/validate";

/**
 * The quest master's fallback chain against a scripted /api/chat. Nothing
 * here reaches a model: every reply is what Ollama's API returns, played
 * back by a mocked fetch — so these pin down what the SERVER does with a
 * model that researches in parallel, one that submits a bad quest, one that
 * never calls tools, and one that isn't there. They say nothing about how
 * the real DeepSeek-V4.1-Flash-1214 behaves; `npm run ai:probe` asks it.
 */

const CLOUD = "https://ollama.example";
const KEY = "sk-quest-agent-test";
const NOW = new Date("2026-12-16T00:00:00.000Z");
const DAY = "2026-12-16";

beforeEach(() => {
  vi.stubEnv("OLLAMA_BASE_URL", CLOUD);
  vi.stubEnv("OLLAMA_API_KEY", KEY);
  vi.stubEnv("OLLAMA_MODEL", "");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/* ── scripted model ─────────────────────────────────────────────── */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sent = any;
type Reply = Record<string, unknown> | Response | ((body: Sent, init: RequestInit) => Record<string, unknown> | Promise<Response>);

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function model(...replies: Reply[]) {
  const sent: Sent[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    expect(String(url)).toBe(`${CLOUD}/api/chat`);
    const body = JSON.parse(String(init?.body));
    sent.push(body);
    const next = replies.shift();
    if (!next) throw new TypeError("fetch failed");
    if (next instanceof Response) return next;
    if (typeof next === "function") {
      const out = await next(body, init!);
      return out instanceof Response ? out : json(out);
    }
    return json(next);
  });
  return { spy, sent };
}

interface Call {
  name: string;
  args?: unknown;
  id?: string;
}
const toolTurn = (calls: Call[], content = "") => ({
  model: DEFAULT_MODEL,
  message: {
    role: "assistant",
    content,
    tool_calls: calls.map((c, i) => ({
      ...(c.id ? { id: c.id } : {}),
      function: { index: i, name: c.name, arguments: c.args ?? {} },
    })),
  },
  done: true,
});
const textTurn = (content: string) => ({ model: DEFAULT_MODEL, message: { role: "assistant", content }, done: true });

/** The tool results in a request's transcript, by tool name (last one wins). */
function toolResults(body: Sent): Record<string, Sent> {
  const out: Record<string, Sent> = {};
  for (const m of body.messages) if (m.role === "tool") out[m.tool_name] = JSON.parse(m.content);
  return out;
}

/* ── what every quest must be, whichever path wrote it ──────────── */

const catalogKeys = new Set(CATALOG.map((r) => songKey(r.artist, r.title)));
const graphKeys = new Set(catalogSongs().map((s) => songKey(s.artist, s.title)));

function expectValidQuest(q: Quest, kind: "daily" | "personal") {
  expect(q.version).toBe(1);
  expect(q.kind).toBe(kind);
  expect(q.steps.length).toBeGreaterThanOrEqual(MIN_STEPS);
  expect(q.steps.length).toBeLessThanOrEqual(MAX_STEPS);
  expect(q.steps.map((s) => s.id)).toEqual(q.steps.map((_, i) => `s${i + 1}`));
  expect(q.title.length).toBeLessThanOrEqual(TEXT_LIMITS.title);
  expect(q.blurb.length).toBeLessThanOrEqual(TEXT_LIMITS.blurb);
  for (const s of q.steps) {
    expect(s.label.length).toBeLessThanOrEqual(TEXT_LIMITS.stepLabel);
    if ("release" in s) expect(catalogKeys.has(songKey(s.release.artist, s.release.title))).toBe(true);
    if (s.kind === "open_samples") {
      const k = songKey(s.song.artist, s.song.title);
      expect(graphKeys.has(k) || catalogKeys.has(k)).toBe(true);
    }
  }
  if (kind === "daily") {
    expect(q).toMatchObject({ day: DAY, expiresAt: `${DAY}T23:59:59.999Z` });
    expect(q.id).toBe(dailyQuestId(q));
  }
}

/* A valid quest built from what the lookups returned — what a good model would submit. */
function draftFrom(results: Record<string, Sent>) {
  const rec = results.search_catalog.releases[0];
  return {
    title: "Melancholy, 1990s",
    blurb: "A sad decade, and the sample chain under one of its loudest records.",
    badge: { name: "Nineties Digger", accent: "tps" },
    steps: [
      { kind: "listen", artist: rec.artist, title: rec.title, label: `Play ${rec.title}` },
      { kind: "open_samples", artist: "Kanye West", title: "Stronger", label: "Open the samples on Stronger" },
      { kind: "open_samples", artist: "Daft Punk", title: "Harder, Better, Faster, Stronger", label: "Go back one" },
      {
        kind: "listen_matching",
        filter: { decade: 1990, mood: "melancholic" },
        count: Math.min(3, results.search_catalog.filterCount),
        label: "Play 3 melancholic 90s records",
      },
    ],
  };
}

const LOOKUPS: Call[] = [
  { name: "search_catalog", args: { decade: 1990, mood: "melancholic", limit: 8 }, id: "c1" },
  // Some models double-encode arguments as a JSON string; that must still work.
  { name: "most_sampled", args: JSON.stringify({ limit: 5 }), id: "c2" },
  { name: "trace_sample_chain", args: { artist: "Kanye West", title: "Stronger" }, id: "c3" },
];

/* ── (a) the agent ──────────────────────────────────────────────── */

describe("generateQuest — agent path", () => {
  it("researches with three lookups in one turn, then submits a quest the server accepts", async () => {
    const { sent } = model(toolTurn(LOOKUPS), (body) => toolTurn([{ name: "submit_quest", args: draftFrom(toolResults(body)), id: "c4" }]));

    const { quest, path, diagnostics } = await generateQuest({ kind: "daily", day: DAY, now: NOW });

    expect(path).toBe("agent");
    expect(diagnostics).toMatchObject({ status: "submitted", rounds: 2, toolCalls: 4, maxParallel: 3 });
    expect(diagnostics.errors).toBeUndefined();
    expectValidQuest(quest, "daily");
    expect(quest).toMatchObject({ source: "ai", model: DEFAULT_MODEL, title: "Melancholy, 1990s" });
    expect(quest.steps.map((s) => s.kind)).toEqual(["listen", "open_samples", "open_samples", "listen_matching"]);

    // What the model was told and given.
    const [first, second] = sent;
    expect(first.model).toBe(DEFAULT_MODEL);
    expect(first.messages[0].content).toMatch(/Call everything you need IN THE SAME TURN/);
    expect(first.messages[1].content).toMatch(/daily quest for 2026-12-16/);
    expect(first.tools.map((t: Sent) => t.function.name)).toEqual([
      "search_catalog",
      "trace_sample_chain",
      "most_sampled",
      "artist_connections",
      "related_songs",
      "find_records",
      "submit_quest",
    ]); // no listener_taste: a daily is everyone's
    // The three results went back in call order, each with its call's id.
    const toolMsgs = second.messages.filter((m: Sent) => m.role === "tool");
    expect(toolMsgs.map((m: Sent) => [m.tool_name, m.tool_call_id])).toEqual([
      ["search_catalog", "c1"],
      ["most_sampled", "c2"],
      ["trace_sample_chain", "c3"],
    ]);
  });

  it("reads DeepSeek the whole shop, so a quest can be handed in on the first turn", async () => {
    const rec = CATALOG[40];
    const { sent } = model(
      toolTurn([
        {
          name: "submit_quest",
          args: {
            title: "Straight off the shelf",
            blurb: "Two records and the song under one of them.",
            badge: { name: "Browser", accent: "tps" },
            steps: [
              { kind: "listen", artist: rec.artist, title: rec.title, label: "Play it" },
              { kind: "favorite", artist: CATALOG[41].artist, title: CATALOG[41].title, label: "Keep it" },
              { kind: "open_samples", artist: "Kanye West", title: "Stronger", label: "Look under it" },
            ],
          },
        },
      ])
    );
    const { quest, path } = await generateQuest({ kind: "daily", day: DAY, now: NOW });
    expect(path).toBe("agent");
    expectValidQuest(quest, "daily");
    expect(sent[0].messages[0].content).toContain(`${rec.artist}|${rec.title}`);
    expect(sent[0].think).toBe(false);
  });

  it("gives a model with a small memory the searches instead", async () => {
    vi.stubEnv("OLLAMA_MODEL", "llama3.2:3b");
    const { sent } = model(textTurn("hello"), textTurn("{}"));
    await generateQuest({ kind: "daily", day: DAY, now: NOW });
    expect(sent[0].messages[0].content).not.toContain("THE SHELF: number|");
    expect(sent[0].messages[0].content.length).toBeLessThan(6_000);
  });

  it("lets the overnight job think", async () => {
    const { sent } = model(textTurn("no"), textTurn("{}"));
    await generateQuest({ kind: "daily", day: DAY, now: NOW, deep: true });
    expect(sent[0].think).toBe(true);
  });

  it("sends a rejected submission's errors back, and accepts the corrected one", async () => {
    const taste = { genres: { "Hip-Hop": 0.9 }, topArtists: ["Kanye West"], avoidTitles: ["Old Quest"] };
    const { sent } = model(
      toolTurn([{ name: "listener_taste" }, ...LOOKUPS]),
      (body) => {
        const draft = draftFrom(toolResults(body));
        draft.steps[0] = { kind: "crate", artist: "Made Up Band", title: "Imaginary Album", label: "Crate it" };
        return toolTurn([{ name: "submit_quest", args: draft }]);
      },
      (body) => toolTurn([{ name: "submit_quest", args: draftFrom(toolResults(body)) }])
    );

    const { quest, path, diagnostics } = await generateQuest({ kind: "personal", taste, now: NOW });

    expect(path).toBe("agent");
    expect(diagnostics).toMatchObject({ status: "submitted", rounds: 3, maxParallel: 4 });
    expect(diagnostics.errors?.join("\n")).toMatch(/submit rejected: step 1 \(crate\): "Made Up Band — Imaginary Album" did not come back/);
    expectValidQuest(quest, "personal");
    expect(quest.id).toMatch(/^p-[0-9a-f]{16}$/);

    // A personal quest gets listener_taste, and the brief names what to avoid.
    expect(sent[0].tools.map((t: Sent) => t.function.name)).toContain("listener_taste");
    expect(sent[0].messages[1].content).toMatch(/"Old Quest"/);
    expect(toolResults(sent[1]).listener_taste).toMatchObject({ available: true, topArtists: ["Kanye West"] });
    // The rejection went back to the model as the submit_quest tool result.
    const verdict = toolResults(sent[2]).submit_quest;
    expect(verdict.accepted).toBe(false);
    expect(verdict.errors[0]).toMatch(/did not come back from any tool in this run/);
  });
});

/* ── (b) JSON with gathered context ─────────────────────────────── */

/** Three sample breakdowns on the records most_sampled always returns. */
function jsonDraft() {
  const top = mostSampledSources(6).slice(0, 3);
  return {
    title: "The usual suspects",
    blurb: "Three records the graph keeps coming back to.",
    badge: { name: "Source Hunter", accent: "vu" },
    steps: top.map((s, i) => ({ kind: "open_samples", artist: s.artist, title: s.title, label: `Open source ${i + 1}` })),
  };
}

describe("generateQuest — JSON path", () => {
  it("falls back to one structured-output call with lookups the server ran itself", async () => {
    const { sent } = model(textTurn("Here is a quest idea: play some funk."), {
      model: DEFAULT_MODEL,
      // Wrapped in {"quest": …}, the way some models answer.
      message: { role: "assistant", content: JSON.stringify({ quest: jsonDraft() }) },
      done: true,
    });

    const { quest, path, diagnostics } = await generateQuest({ kind: "daily", day: DAY, now: NOW });

    expect(path).toBe("json");
    expect(diagnostics.status).toBe("no_tool_calls");
    expectValidQuest(quest, "daily");
    expect(quest).toMatchObject({ source: "ai", model: DEFAULT_MODEL, title: "The usual suspects" });

    const call = sent[1];
    expect(call.tools).toBeUndefined();
    expect(call.format).toEqual(JSON.parse(JSON.stringify(QUEST_DRAFT_JSON_SCHEMA)));
    expect(call.messages[0].content).toMatch(/cannot call tools here/);
    const user = call.messages[1].content as string;
    expect(user).toMatch(/daily quest for 2026-12-16/);
    expect(user).toMatch(/### most_sampled \{"limit":6\}/);
    expect(user).toContain(mostSampledSources(1)[0].title);
    expect(user.length).toBeLessThan(16_000);
  });

  it("gathers taste-led lookups for a personal quest", async () => {
    const { sent } = model(textTurn("no tools for me"), textTurn("still no JSON"));
    const { path } = await generateQuest({
      kind: "personal",
      taste: { genres: { Rock: 0.9 }, topArtists: ["James Brown"] },
      now: NOW,
    });
    expect(path).toBe("template");
    const user = sent[1].messages[1].content as string;
    expect(user).toMatch(/### listener_taste \{\}/);
    expect(user).toMatch(/### search_catalog \{"genre":"[a-z-]+","limit":10\}/); // their least-explored lane
    expect(user).toMatch(/### search_catalog \{"genre":"rock","limit":8\}/); // their strongest
    expect(user).toMatch(/### artist_connections \{"artist":"James Brown"\}/);
  });

  it("refuses a JSON draft that names records the lookups never returned", async () => {
    const bad = jsonDraft();
    bad.steps[0] = { kind: "open_samples", artist: "Invented", title: "Never Sampled", label: "Open it" };
    model(textTurn("prose"), { model: DEFAULT_MODEL, message: { role: "assistant", content: JSON.stringify(bad) } });
    const { quest, path, diagnostics } = await generateQuest({ kind: "daily", day: DAY, now: NOW });
    expect(path).toBe("template");
    expect(diagnostics.errors?.join("\n")).toMatch(/json draft rejected: step 1 \(open_samples\): no tool returned the song/);
    expectValidQuest(quest, "daily");
    expect(quest.source).toBe("template");
  });
});

/* ── (c) the template ───────────────────────────────────────────── */

describe("generateQuest — template path", () => {
  it("answers without calling anything when no model is configured", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "");
    const spy = vi.spyOn(globalThis, "fetch");
    const a = await generateQuest({ kind: "daily", day: DAY, now: NOW });
    const b = await generateQuest({ kind: "daily", day: DAY, now: NOW });
    expect(spy).not.toHaveBeenCalled();
    expect(a.path).toBe("template");
    expect(a.diagnostics).toEqual({ status: "unconfigured" });
    expectValidQuest(a.quest, "daily");
    expect(a.quest.source).toBe("template");
    expect(b.quest).toEqual(a.quest); // a template daily is the same everywhere
  });

  it("falls all the way through when the model is down", async () => {
    model(); // every request: TypeError("fetch failed")
    const { quest, path, diagnostics } = await generateQuest({ kind: "personal", now: NOW });
    expect(path).toBe("template");
    expect(diagnostics.status).toBe("error");
    expect(diagnostics.errors?.join("\n")).toMatch(/agent error: network/);
    expect(diagnostics.errors?.join("\n")).toMatch(/json network/);
    expectValidQuest(quest, "personal");
  });

  it("treats an HTTP error and garbage replies the same way", async () => {
    model(json({ error: "model not found" }, 404), json({ error: "model not found" }, 404));
    const a = await generateQuest({ kind: "daily", day: DAY, now: NOW });
    expect(a.path).toBe("template");
    expect(a.diagnostics.errors?.join("\n")).toMatch(/HTTP 404: model not found/);

    model(json({ nothing: "useful" }), { model: DEFAULT_MODEL, message: { role: "assistant", content: "not json" } });
    const b = await generateQuest({ kind: "daily", day: DAY, now: NOW });
    expect(b.path).toBe("template");
    expectValidQuest(b.quest, "daily");
  });

  it("asks nothing of a caller that has already gone", async () => {
    const { spy } = model();
    const ctl = new AbortController();
    ctl.abort();
    const { path, diagnostics } = await generateQuest({ kind: "personal", now: NOW, signal: ctl.signal });
    expect(path).toBe("template");
    expect(spy).not.toHaveBeenCalled();
    expect(diagnostics.errors?.join("\n")).toMatch(/json skipped: the caller aborted/);
  });

  it("keeps to its budget when the model never answers", async () => {
    // A fetch that hangs until its signal aborts.
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_url, init) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        })
    );
    const t0 = Date.now();
    const { path, diagnostics } = await generateQuest({ kind: "daily", day: DAY, now: NOW, budgetMs: 1_200 });
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(path).toBe("template");
    expect(diagnostics.status).toBe("timeout");
    expect(diagnostics.errors?.join("\n")).toMatch(/json skipped: no time left/);
  });

  it("never throws, even on nonsense options", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "");
    const out = await generateQuest({ kind: "daily", day: "not-a-day", now: new Date(NaN), id: "../../etc" } as never);
    expect(out.path).toBe("template");
    expect(out.quest.id).toMatch(/^daily-\d{4}-\d{2}-\d{2}-[0-9a-f]{10}$/);
    expect(out.quest.steps.length).toBeGreaterThanOrEqual(MIN_STEPS);
  });
});

/* ── a daily's id ───────────────────────────────────────────────── */

describe("dailyQuestId", () => {
  it("gives the same quest the same id however it was built, and different quests different ids", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "");
    const template = fallbackQuest({ kind: "daily", day: DAY, now: NOW });
    expect(template.id).toMatch(new RegExp(`^daily-${DAY}-[0-9a-f]{10}$`));
    expect(fallbackQuest({ kind: "daily", day: DAY, now: NOW }).id).toBe(template.id);
    expect((await generateQuest({ kind: "daily", day: DAY, now: NOW })).quest.id).toBe(template.id);

    // Stored as jsonb, a row comes back with its keys in another order, at
    // every level: same quest, same id.
    const reverseKeys = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(reverseKeys)
        : v && typeof v === "object"
          ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reverseKeys(x)]))
          : v;
    expect(JSON.stringify(reverseKeys(template))).not.toBe(JSON.stringify(template));
    expect(dailyQuestId(reverseKeys(template) as Quest)).toBe(template.id);
    expect(dailyQuestId({ ...template, id: "anything" })).toBe(template.id);

    // Anything else differing — the steps, even the title — is another quest.
    const ai: Quest = { ...template, source: "ai", model: DEFAULT_MODEL };
    expect(dailyQuestId(ai)).not.toBe(template.id);
    expect(dailyQuestId({ ...template, title: "Another title" })).not.toBe(template.id);
    expect(dailyQuestId({ ...template, steps: [...template.steps].reverse() })).not.toBe(template.id);
    expect(dailyQuestId({ ...template, day: "2026-12-17" })).toMatch(/^daily-2026-12-17-/);

    // A caller that names the quest keeps its name; a personal quest is never renamed.
    expect(fallbackQuest({ kind: "daily", day: DAY, now: NOW, id: "daily-fixed" }).id).toBe("daily-fixed");
    expect(fallbackQuest({ kind: "personal", now: NOW }).id).toMatch(/^p-[0-9a-f]{16}$/);
  });
});

/* ── hints ──────────────────────────────────────────────────────── */

const RECORD = { artist: "Burial", title: "Untrue" };
const STEPS: HintStep[] = [
  { id: "s1", kind: "listen", label: "Play Untrue", release: RECORD },
  { id: "s2", kind: "listen_matching", label: "Play 3", filter: { mood: "melancholic", genre: "jazz", label: "Blue Note", decade: 1960 }, count: 3 },
  { id: "s3", kind: "crate", label: "Crate it", release: RECORD },
  { id: "s4", kind: "crate_matching", label: "Crate 2", filter: { decade: 1990 }, count: 2 },
  { id: "s5", kind: "favorite", label: "Heart it", release: RECORD },
  { id: "s6", kind: "open_samples", label: "Open it", song: { artist: "Kanye West", title: "Stronger" } },
  { id: "s7", kind: "export", label: "Export a crate" },
];
const QUEST = { title: "Night bus", steps: STEPS };

describe("questHint", () => {
  it("has a static how-to for every step kind", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "");
    const spy = vi.spyOn(globalThis, "fetch");
    const hints = await Promise.all(STEPS.map((s) => questHint({ quest: QUEST, stepId: s.id })));
    expect(spy).not.toHaveBeenCalled();
    for (const h of hints) {
      expect(h.source).toBe("static");
      expect(h.hint.length).toBeGreaterThan(10);
      expect(h.hint.length).toBeLessThanOrEqual(TEXT_LIMITS.stepHint);
    }
    expect(hints[0].hint).toMatch(/Press Play beside this step and let "Untrue" run/);
    expect(hints[1].hint).toMatch(/3 melancholic jazz records on Blue Note from the 1960s/);
    expect(hints[4].hint).toMatch(/tap the heart/);
    expect(hints[5].hint).toMatch(/Press Open beside this step for the samples on "Stronger" by Kanye West/);
    expect(hints[6].hint).toMatch(/playlist on your service, a CSV or a share card/);
    expect((await questHint({ quest: QUEST, stepId: "s99" })).source).toBe("static");
  });

  it("lets the model rephrase the hint, cleaned and capped", async () => {
    const { sent } = model({ message: { role: "assistant", content: '{"hint":"Search **Untrue** and play it — listen for the crackle under Archangel."}' } });
    const out = await questHint({ quest: QUEST, stepId: "s1" });
    expect(out).toEqual({ hint: "Search Untrue and play it — listen for the crackle under Archangel.", source: "ai" });
    expect(sent[0].format).toMatchObject({ type: "object", required: ["hint"] });
    expect(sent[0].messages[1].content).toMatch(/Record: Untrue by Burial/);
    expect(sent[0].messages[1].content).toMatch(/How it's done in the app: Press Play beside this step/);

    model({ message: { role: "assistant", content: JSON.stringify({ hint: "x".repeat(400) }) } });
    const long = await questHint({ quest: QUEST, stepId: "s1" });
    expect(long.source).toBe("ai");
    expect(long.hint.length).toBe(TEXT_LIMITS.stepHint);
  });

  it("hands the model what the shop has checked, times included", async () => {
    const { sent } = model({ message: { role: "assistant", content: '{"hint":"Open it and wait for the robot voice."}' } });
    await questHint({ quest: QUEST, stepId: "s6" });
    expect(sent[0].messages[1].content).toMatch(/What the shop knows: it samples "Harder, Better, Faster, Stronger" by Daft Punk \(2001\)/);
    expect(shopKnows({ artist: "Beastie Boys", title: "Rhymin & Stealin" })[0]).toMatch(/"When the Levee Breaks" by Led Zeppelin \(1971\).*, heard at \d+:\d\d and taken from \d+:\d\d/);
    expect(shopKnows({ artist: "Burial", title: "Untrue" })[0]).toMatch(/the shop's note on it: Chopped R&B vocals/);
    expect(shopKnows({ artist: "Nobody", title: "Nothing" })).toEqual([]);
  });

  it("falls back to the static hint on a link, junk, or no model", async () => {
    model(
      { message: { role: "assistant", content: '{"hint":"Stream it at https://evil.example now"}' } },
      { message: { role: "assistant", content: "no json here" } },
      json({ error: "overloaded" }, 503)
    );
    for (let i = 0; i < 4; i++) {
      const out = await questHint({ quest: QUEST, stepId: "s6" });
      expect(out).toEqual({ hint: staticHint(STEPS[5]), source: "static" });
    }
  });

  it("cleanHint strips markup and refuses links", () => {
    expect(cleanHint('  "**Listen** for the `break`"  ')).toBe("Listen for the break");
    expect(cleanHint("see www.example.com")).toBeNull();
    expect(cleanHint("go to example.io for it")).toBeNull();
    expect(cleanHint("<b>bold</b> claims here")).toBeNull();
    expect(cleanHint("short")).toBeNull();
    expect(cleanHint(42)).toBeNull();
  });
});
