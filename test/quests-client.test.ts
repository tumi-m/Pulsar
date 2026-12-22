import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildTaste, filterPrompt, requestHint, requestQuest, retryIn } from "@/lib/quests/client";
import { trackedQuest } from "@/lib/quests/track";
import { _resetQuestStore } from "@/lib/quests/store";
import { toggleFavorite, togglePlaylist } from "@/lib/collection";
import { tasteSummarySchema } from "@/lib/quests/tools";
import type { Quest, QuestProgress } from "@/lib/quests/types";
import type { Release } from "@/lib/types";

const rel = (artist: string, title: string, extra: Partial<Release> = {}) =>
  ({ id: `${artist}-${title}`, artist, title, type: "album", artwork_url: "", release_date: "1998-01-01", genre: "trip-hop", tags: [], mood: null, created_at: "", curator_note: null, ...extra }) as Release;

const quest = (id: string, extra: Partial<Quest> = {}): Quest => ({
  version: 1,
  id,
  kind: "personal",
  source: "ai",
  title: `Quest ${id}`,
  blurb: "b",
  badge: { name: "Badge", accent: "sony" },
  createdAt: "2026-12-01T00:00:00Z",
  steps: [
    { id: "s1", kind: "crate", label: "Crate Dummy", hint: "Written with the step", release: rel("Portishead", "Dummy") },
    { id: "s2", kind: "listen_matching", label: "Play two", filter: { genre: "house", decade: 1990 }, count: 2 },
    { id: "s3", kind: "export", label: "Export" },
  ],
  ...extra,
});

const answer = (body: unknown, init?: ResponseInit) => vi.fn(async () => new Response(JSON.stringify(body), init));

beforeEach(() => {
  localStorage.clear();
  _resetQuestStore();
});
afterEach(() => vi.unstubAllGlobals());

describe("buildTaste", () => {
  it("describes a listener in the shape the API accepts", () => {
    togglePlaylist(rel("Portishead", "Dummy"));
    togglePlaylist(rel("Portishead", "Third"));
    toggleFavorite(rel("Burial", "Untrue", { mood: "melancholic" }));
    const taste = buildTaste();
    expect(tasteSummarySchema.safeParse(taste).success).toBe(true);
    expect(taste.topArtists?.[0]).toBe("Portishead");
    expect(taste.crated).toHaveLength(2);
    for (const w of Object.values(taste.genres ?? {})) expect(w).toBeLessThanOrEqual(1);
  });

  it("says nothing it doesn't know", () => {
    const taste = buildTaste();
    expect(taste.genres).toBeUndefined();
    expect(tasteSummarySchema.safeParse(taste).success).toBe(true);
  });
});

describe("retryIn", () => {
  it.each([
    [1, "in 1 second"],
    [40, "in 40 seconds"],
    [600, "in 10 minutes"],
    [3 * 3600, "in 3 hours"],
    [NaN, "in a minute"],
    [0, "in a minute"],
  ])("%s → %s", (s, text) => expect(retryIn(s)).toBe(text));
});

describe("requestQuest", () => {
  const signal = () => new AbortController().signal;

  it("returns the quest", async () => {
    vi.stubGlobal("fetch", answer({ quest: quest("p-1") }));
    await expect(requestQuest(signal())).resolves.toMatchObject({ ok: true, quest: { id: "p-1" } });
  });

  it("says when to come back after a rate limit", async () => {
    vi.stubGlobal("fetch", answer({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": "7200" } }));
    await expect(requestQuest(signal())).resolves.toEqual({ ok: false, message: "That's enough digging for now. Try again in 2 hours." });
  });

  it("refuses a quest it can't run, and survives junk", async () => {
    for (const body of [{ quest: { id: "x" } }, null, {}, []]) {
      vi.stubGlobal("fetch", answer(body));
      await expect(requestQuest(signal())).resolves.toMatchObject({ ok: false });
    }
  });

  it("is quiet when the listener cancelled", async () => {
    const ctl = new AbortController();
    vi.stubGlobal("fetch", vi.fn(async () => { ctl.abort(); throw new DOMException("aborted", "AbortError"); }));
    await expect(requestQuest(ctl.signal)).resolves.toEqual({ ok: false, message: "", cancelled: true });
  });
});

describe("requestHint", () => {
  it("prefers the quest master's, and sends only names", async () => {
    const f = answer({ hint: " Listen for the theremin. ", source: "ai" });
    vi.stubGlobal("fetch", f);
    const q = quest("p-1");
    await expect(requestHint(q, q.steps[0])).resolves.toBe("Listen for the theremin.");
    const sent = JSON.parse((f.mock.calls as unknown as [string, RequestInit][])[0][1].body as string);
    expect(sent.quest.steps[0].release).toEqual({ artist: "Portishead", title: "Dummy" });
  });

  it("falls back to the hint written with the step", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    const q = quest("p-1");
    await expect(requestHint(q, q.steps[0])).resolves.toBe("Written with the step");
    await expect(requestHint(q, q.steps[2])).resolves.toMatch(/\S/);
  });
});

describe("filterPrompt", () => {
  it("asks for what the step counts", () => {
    expect(filterPrompt({ genre: "house", decade: 1990 })).toBe("house records from the 1990s");
    expect(filterPrompt({ mood: "tender", label: "4AD" })).toBe("tender records on 4AD");
    expect(filterPrompt({ artist: "Burial" })).toBe("records by Burial");
  });
});

describe("trackedQuest", () => {
  const at = (id: string, doneAt?: string): QuestProgress => ({
    questId: id,
    startedAt: "2026-12-01T00:00:00Z",
    steps: doneAt ? { s1: { count: 1, done: true, seen: [], doneAt } } : {},
  });

  it("follows the last quest worked on, else today's, else the first", () => {
    const [a, b, daily] = [quest("a"), quest("b"), quest("d", { kind: "daily" })];
    const active = [a, b, daily];
    expect(trackedQuest({ active: [], progress: {} })).toBeNull();
    expect(trackedQuest({ active: [a, b], progress: {} })?.id).toBe("a");
    expect(trackedQuest({ active, progress: {} })?.id).toBe("d");
    expect(trackedQuest({ active, progress: { a: at("a", "2026-12-02T00:00:00Z"), b: at("b", "2026-12-03T00:00:00Z") } })?.id).toBe("b");
  });
});
