import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { CATALOG } from "@/lib/catalog";
import type { Quest } from "@/lib/quests/types";

/**
 * The quest routes and the daily store, called directly (no server). No
 * model and no Supabase unless a test sets one up: the model is a mocked
 * fetch, Supabase a mocked lib/supabase, and the generator itself is mocked
 * where a test is about what the ROUTE does with its answer.
 *
 * vi.resetModules before each test gives every test fresh rate-limit
 * buckets and a fresh per-day cache, like a new server instance.
 */

const TODAY = "2026-12-16";

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T09:30:00.000Z`));
  for (const name of [
    "OLLAMA_BASE_URL",
    "OLLAMA_API_KEY",
    "OLLAMA_MODEL",
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]) {
    vi.stubEnv(name, "");
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock("@/lib/quests/agent");
  vi.doUnmock("@/lib/quests/daily-store");
  vi.doUnmock("@/lib/supabase");
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function post(path: string, body: unknown, raw = JSON.stringify(body), ip = "203.0.113.7") {
  return new NextRequest(`https://pulsar.example${path}`, {
    method: "POST",
    body: raw,
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
  });
}

const advance = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));

/** A real template quest, to stand in for whatever a test's generator returns. */
async function aQuest(kind: "daily" | "personal" = "daily", day = TODAY): Promise<Quest> {
  const { fallbackQuest } = await import("@/lib/quests/agent");
  return fallbackQuest({ kind, day, now: new Date(`${day}T00:00:00.000Z`), id: kind === "daily" ? `daily-${day}` : "p-0123456789abcdef" });
}

/* ── GET /api/quests/daily ──────────────────────────────────────── */

describe("GET /api/quests/daily", () => {
  it("serves today's template daily with CDN cache headers, the same on every instance", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const { GET } = await import("@/app/api/quests/daily/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, s-maxage=600, stale-while-revalidate=3600");
    expect(res.headers.get("X-Quest-Path")).toBe("template");
    const { quest } = (await res.json()) as { quest: Quest };
    expect(quest).toMatchObject({ kind: "daily", day: TODAY, source: "template", createdAt: `${TODAY}T00:00:00.000Z` });
    const { dailyQuestId } = await import("@/lib/quests/agent");
    expect(quest.id).toMatch(new RegExp(`^daily-${TODAY}-[0-9a-f]{10}$`));
    expect(quest.id).toBe(dailyQuestId(quest));
    expect(spy).not.toHaveBeenCalled();

    // Another instance, later in the day: byte-identical.
    vi.resetModules();
    advance(5 * 3_600_000);
    const again = await (await import("@/app/api/quests/daily/route")).GET();
    expect(await again.json()).toEqual({ quest });
  });

  it("shares one generation between concurrent requests, and starts a new one when the day turns", async () => {
    const generate = vi.fn();
    vi.doMock("@/lib/quests/agent", async (importOriginal) => {
      const real = await importOriginal<typeof import("@/lib/quests/agent")>();
      generate.mockImplementation(async (opts: Parameters<typeof real.generateQuest>[0]) => {
        await new Promise((r) => setTimeout(r, 25));
        return real.generateQuest(opts);
      });
      return { ...real, generateQuest: generate };
    });
    const { GET } = await import("@/app/api/quests/daily/route");

    const [a, b] = await Promise.all([GET(), GET()]);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0][0]).toMatchObject({ kind: "daily", day: TODAY });
    expect(generate.mock.calls[0][0]).not.toHaveProperty("id"); // the quest's content names it
    const qa = await a.json();
    expect(await b.json()).toEqual(qa);
    await GET();
    expect(generate).toHaveBeenCalledTimes(1);

    advance(24 * 3_600_000);
    const tomorrow = await (await GET()).json();
    expect(generate).toHaveBeenCalledTimes(2);
    expect(tomorrow.quest.day).toBe("2026-12-17");
  });

  it("lets the CDN keep a daily no longer than its day: nothing expired is served after midnight", async () => {
    const lifetime = async (at: string) => {
      vi.resetModules();
      vi.setSystemTime(new Date(at));
      const res = await (await import("@/app/api/quests/daily/route")).GET();
      const cc = res.headers.get("Cache-Control")!;
      const fresh = Number(/s-maxage=(\d+)/.exec(cc)![1]);
      const stale = Number(/stale-while-revalidate=(\d+)/.exec(cc)![1]);
      const { quest } = (await res.json()) as { quest: Quest };
      return { cc, fresh, stale, servedUntil: Date.now() + (fresh + stale) * 1000, expiresAt: Date.parse(quest.expiresAt!) };
    };

    // Mid-morning: the full ten minutes and hour.
    expect((await lifetime(`${TODAY}T09:30:00.000Z`)).cc).toBe("public, s-maxage=600, stale-while-revalidate=3600");
    // An hour before midnight: fresh for ten minutes, stale only until the day ends.
    expect((await lifetime(`${TODAY}T23:00:00.000Z`)).cc).toBe("public, s-maxage=600, stale-while-revalidate=2999");
    // Five minutes before: fresh until midnight, never stale past it.
    expect((await lifetime(`${TODAY}T23:55:00.000Z`)).cc).toBe("public, s-maxage=299, stale-while-revalidate=0");
    expect((await lifetime(`${TODAY}T23:59:59.900Z`)).cc).toBe("public, s-maxage=0, stale-while-revalidate=0");

    for (const at of ["T00:00:00.000Z", "T12:00:00.000Z", "T22:10:00.000Z", "T23:50:30.000Z", "T23:59:30.000Z"]) {
      const l = await lifetime(`${TODAY}${at}`);
      expect(l.servedUntil, `${at}: ${l.cc}`).toBeLessThanOrEqual(l.expiresAt);
    }
  });

  it("never answers 500: a generator that throws still yields the template", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.doMock("@/lib/quests/agent", async (importOriginal) => {
      const real = await importOriginal<typeof import("@/lib/quests/agent")>();
      return { ...real, generateQuest: vi.fn().mockRejectedValue(new Error("boom")) };
    });
    const { GET } = await import("@/app/api/quests/daily/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Quest-Path")).toBe("template");
    expect((await res.json()).quest).toMatchObject({ kind: "daily", day: TODAY, source: "template" });
  });

  describe("with a daily store", () => {
    type StoreOpts = { admin?: boolean; timeoutMs?: number };
    function store(initial: Quest | null) {
      let row = initial;
      const read = vi.fn(async (day: string, _opts?: StoreOpts) => (row && row.day === day ? row : null));
      const write = vi.fn(async (q: Quest, _opts?: StoreOpts) => {
        row ??= q; // the first quest stored for a day stays
        return true;
      });
      vi.doMock("@/lib/quests/daily-store", () => ({ readDailyQuest: read, writeDailyQuest: write }));
      return { read, write };
    }
    function generator(path: "agent" | "json" | "template", quest: () => Promise<Quest>) {
      const generate = vi.fn(async () => ({ quest: await quest(), path, diagnostics: {} }));
      vi.doMock("@/lib/quests/agent", async (importOriginal) => {
        const real = await importOriginal<typeof import("@/lib/quests/agent")>();
        return { ...real, generateQuest: generate };
      });
      return generate;
    }

    it("serves a stored quest without generating", async () => {
      const stored = { ...(await aQuest()), title: "Stored by the job", source: "ai" as const };
      store(stored);
      const generate = generator("agent", aQuest);
      const res = await (await import("@/app/api/quests/daily/route")).GET();
      expect(res.headers.get("X-Quest-Path")).toBe("store");
      expect((await res.json()).quest.title).toBe("Stored by the job");
      expect(generate).not.toHaveBeenCalled();
    });

    it("stores a quest the model wrote, and serves whichever quest won the day", async () => {
      vi.spyOn(console, "info").mockImplementation(() => {});
      const { read, write } = store(null);
      generator("json", async () => ({ ...(await aQuest()), title: "Mine", source: "ai" }));
      // Another instance stores its quest between our read and our write.
      read.mockResolvedValueOnce(null);
      write.mockImplementationOnce(async () => true);
      read.mockResolvedValueOnce({ ...(await aQuest()), title: "Theirs", source: "ai" });
      const res = await (await import("@/app/api/quests/daily/route")).GET();
      expect(write).toHaveBeenCalledTimes(1);
      expect(write.mock.calls[0][0]).toMatchObject({ title: "Mine", day: TODAY });
      expect((await res.json()).quest.title).toBe("Theirs");
      expect(res.headers.get("X-Quest-Path")).toBe("store");
    });

    it("does not store a template", async () => {
      const { write } = store(null);
      generator("template", aQuest);
      const res = await (await import("@/app/api/quests/daily/route")).GET();
      expect(res.headers.get("X-Quest-Path")).toBe("template");
      expect(write).not.toHaveBeenCalled();
    });

    it("gives a template way to a quest stored later, without generating again", async () => {
      const { read, write } = store(null);
      const generate = generator("template", aQuest);
      const { GET } = await import("@/app/api/quests/daily/route");
      expect((await GET()).headers.get("X-Quest-Path")).toBe("template");

      // Another instance, or the daily job, stores the day's real quest.
      await write({ ...(await aQuest()), title: "Stored elsewhere", source: "ai" });
      advance(5 * 60_000);
      expect((await GET()).headers.get("X-Quest-Path")).toBe("template");
      expect(read).toHaveBeenCalledTimes(1); // not yet: the template stands for ten minutes

      advance(6 * 60_000);
      // The request that notices serves what it has and checks in the background…
      expect((await GET()).headers.get("X-Quest-Path")).toBe("template");
      await new Promise((r) => setTimeout(r, 10));
      expect(read).toHaveBeenCalledTimes(2);
      // …and the next one gets the stored quest.
      const res = await GET();
      expect(res.headers.get("X-Quest-Path")).toBe("store");
      expect((await res.json()).quest.title).toBe("Stored elsewhere");
      expect(generate).toHaveBeenCalledTimes(1);

      // A stored answer is final: no more checks.
      advance(60 * 60_000);
      await GET();
      await new Promise((r) => setTimeout(r, 10));
      expect(read).toHaveBeenCalledTimes(2);
    });

    it("never gives the template and the stored quest one id, so progress on one can't tick the other", async () => {
      const { fallbackQuest, dailyQuestId } = await import("@/lib/quests/agent");
      const { startProgress, applyQuestEvent } = await import("@/lib/quests/progress");
      const { mergeQuestStates } = await import("@/lib/quests/sync");
      const { write } = store(null);
      generator("template", async () => fallbackQuest({ kind: "daily", day: TODAY, now: new Date(`${TODAY}T00:00:00.000Z`) }));
      const { GET } = await import("@/app/api/quests/daily/route");

      // The phone asks first and takes the template.
      const phone = ((await (await GET()).json()) as { quest: Quest }).quest;
      // The daily job stores the day's real quest — different records, written
      // the way the job writes it (content id, no id passed).
      const other = fallbackQuest({ kind: "daily", day: "2026-12-20", now: new Date("2026-12-20T00:00:00.000Z") });
      const real: Quest = { ...other, day: TODAY, createdAt: phone.createdAt, expiresAt: phone.expiresAt, source: "ai", title: "Stored by the job" };
      await write({ ...real, id: dailyQuestId(real) });
      // Ten minutes on, the laptop asks and gets the stored quest.
      advance(11 * 60_000);
      await GET();
      await new Promise((r) => setTimeout(r, 10));
      const laptop = ((await (await GET()).json()) as { quest: Quest }).quest;
      expect(laptop.title).toBe("Stored by the job");
      expect(laptop.id).not.toBe(phone.id);
      expect(laptop.id).toMatch(new RegExp(`^daily-${TODAY}-`));

      // The laptop finishes its first step; sync merges the two devices.
      const now = new Date();
      const step = laptop.steps[0];
      const event =
        step.kind === "open_samples"
          ? { type: "samples" as const, song: step.song }
          : "release" in step
            ? { type: "listen" as const, release: CATALOG.find((r) => r.artist === step.release.artist && r.title === step.release.title)! }
            : { type: "export" as const, provider: "csv" };
      const laptopProgress = applyQuestEvent(laptop, startProgress(laptop, now), event, now).progress;
      expect(laptopProgress.steps[step.id]?.done).toBe(true);
      const merged = mergeQuestStates(
        { version: 1, active: [phone], progress: { [phone.id]: startProgress(phone, now) }, badges: [] },
        { version: 1, active: [laptop], progress: { [laptop.id]: laptopProgress }, badges: [] }
      );
      // The phone's template has nothing done; the laptop's step stays on the laptop's quest.
      expect(Object.values(merged.progress[phone.id].steps ?? {}).some((s) => s.done)).toBe(false);
      expect(merged.progress[laptop.id].steps[step.id]?.done).toBe(true);
    });

    it("answers inside maxDuration when the store and the model each take all the time they're given", async () => {
      vi.spyOn(console, "info").mockImplementation(() => {});
      const { read, write } = store(null);
      // A database at its timeouts, and a model that spends its whole budget.
      read.mockImplementation(async (_day, opts) => {
        advance(Math.min(opts?.timeoutMs ?? 4_000, 4_000));
        return null;
      });
      write.mockImplementation(async (_q, opts) => {
        advance(Math.min(opts?.timeoutMs ?? 8_000, 8_000));
        return true;
      });
      let budgetMs = 0;
      const generate = generator("json", async () => ({ ...(await aQuest()), title: "Slow but written", source: "ai" }));
      generate.mockImplementation(async (opts?: { budgetMs?: number }) => {
        budgetMs = opts!.budgetMs!;
        advance(budgetMs);
        return { quest: { ...(await aQuest()), title: "Slow but written", source: "ai" as const }, path: "json" as const, diagnostics: {} };
      });
      const route = await import("@/app/api/quests/daily/route");

      const t0 = Date.now();
      const res = await route.GET();
      const elapsed = Date.now() - t0;
      expect(elapsed).toBeLessThan(route.maxDuration * 1000);
      expect(elapsed).toBeLessThanOrEqual(55_000); // a few seconds left to answer in
      // Still a real quest, stored — only the read-back was skipped for time.
      expect(res.headers.get("X-Quest-Path")).toBe("json");
      expect((await res.json()).quest.title).toBe("Slow but written");
      expect(write).toHaveBeenCalledTimes(1);
      expect(budgetMs).toBeGreaterThan(30_000); // the model still gets most of the minute
      expect(budgetMs).toBeLessThan(50_000);
    });

    it("lets an AI answer it couldn't store give way to the stored quest too", async () => {
      vi.spyOn(console, "info").mockImplementation(() => {});
      const { read, write } = store(null);
      write.mockResolvedValueOnce(false); // the write failed (a timeout, a blip)
      generator("agent", async () => ({ ...(await aQuest()), title: "Only mine", source: "ai" }));
      const { GET } = await import("@/app/api/quests/daily/route");
      expect((await GET()).headers.get("X-Quest-Path")).toBe("agent");
      // Another instance stores the day's quest.
      await write({ ...(await aQuest()), title: "The day's", source: "ai" });
      advance(11 * 60_000);
      await GET();
      await new Promise((r) => setTimeout(r, 10));
      expect(read).toHaveBeenCalledTimes(2);
      const res = await GET();
      expect(res.headers.get("X-Quest-Path")).toBe("store");
      expect((await res.json()).quest.title).toBe("The day's");
    });

    it("keeps checking while nothing is stored, one check at a time", async () => {
      const { read } = store(null);
      generator("template", aQuest);
      const { GET } = await import("@/app/api/quests/daily/route");
      await GET();
      advance(11 * 60_000);
      await Promise.all([GET(), GET(), GET()]);
      await new Promise((r) => setTimeout(r, 10));
      expect(read).toHaveBeenCalledTimes(2);
      advance(11 * 60_000);
      const res = await GET();
      await new Promise((r) => setTimeout(r, 10));
      expect(read).toHaveBeenCalledTimes(3);
      expect(res.headers.get("X-Quest-Path")).toBe("template");
    });
  });
});

/* ── lib/quests/daily-store ─────────────────────────────────────── */

/**
 * A stand-in supabase-js: one table, recorded calls, scripted answers.
 * `hang` never answers, like a database that has stopped responding.
 */
function fakeSupabase(answer: { data?: unknown; error?: { code?: string; message?: string } | null; hang?: boolean }) {
  const calls: { op: string; args: unknown[] }[] = [];
  const reply = <T,>(value: T): Promise<T> => (answer.hang ? new Promise<T>(() => {}) : Promise.resolve(value));
  const client = {
    from(table: string) {
      calls.push({ op: "from", args: [table] });
      return {
        select: (cols: string) => ({
          eq: (col: string, value: string) => ({
            maybeSingle: () => {
              calls.push({ op: "select", args: [cols, col, value] });
              return reply({ data: answer.data ?? null, error: answer.error ?? null });
            },
          }),
        }),
        upsert: (row: unknown, opts: unknown) => {
          calls.push({ op: "upsert", args: [row, opts] });
          return reply({ error: answer.error ?? null });
        },
      };
    },
  };
  vi.doMock("@/lib/supabase", () => ({ supabase: client, supabaseAdmin: () => client }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
  return calls;
}

const MISSING_TABLE = { code: "PGRST205", message: "Could not find the table 'public.daily_quests' in the schema cache" };

describe("daily store", () => {
  it("is a quiet no-op without Supabase", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const { readDailyQuest, writeDailyQuest, lookupDailyQuest } = await import("@/lib/quests/daily-store");
    expect(await readDailyQuest(TODAY)).toBeNull();
    expect(await readDailyQuest(TODAY, { admin: true })).toBeNull();
    expect(await lookupDailyQuest(TODAY, { admin: true })).toEqual({ quest: null, status: "unconfigured" });
    expect(await writeDailyQuest(await aQuest())).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("reads a stored daily, and refuses rows that aren't one", async () => {
    const quest = await aQuest();
    const calls = fakeSupabase({ data: { quest } });
    const { readDailyQuest, lookupDailyQuest, parseStoredQuest } = await import("@/lib/quests/daily-store");
    expect(await readDailyQuest(TODAY)).toEqual(quest);
    expect(await lookupDailyQuest(TODAY)).toEqual({ quest, status: "ok" });
    expect(calls).toContainEqual({ op: "from", args: ["daily_quests"] });
    expect(calls).toContainEqual({ op: "select", args: ["quest", "day", TODAY] });
    expect(await readDailyQuest("2026-12-17")).toBeNull(); // the row's day must be the one asked for
    expect(await lookupDailyQuest("2026-12-17")).toEqual({ quest: null, status: "ok" }); // the table answered
    expect(await readDailyQuest("'; drop table x; --")).toBeNull();
    expect(parseStoredQuest({ ...quest, version: 2 }, TODAY)).toBeNull();
    expect(parseStoredQuest({ ...quest, steps: quest.steps.slice(0, 2) }, TODAY)).toBeNull();
    expect(parseStoredQuest({ ...quest, steps: [{ id: "s1", kind: "listen", label: "x" }, ...quest.steps.slice(1)] }, TODAY)).toBeNull();
    expect(parseStoredQuest("junk", TODAY)).toBeNull();
  });

  it("treats a missing table as nothing stored, says so once, and tells a caller who asks", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fakeSupabase({ error: MISSING_TABLE });
    const { readDailyQuest, writeDailyQuest, lookupDailyQuest } = await import("@/lib/quests/daily-store");
    expect(await readDailyQuest(TODAY)).toBeNull();
    expect(await readDailyQuest(TODAY)).toBeNull();
    expect(await lookupDailyQuest(TODAY, { admin: true })).toEqual({ quest: null, status: "missing-table" });
    expect(await writeDailyQuest(await aQuest())).toBe(false);
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines.filter((l) => l.includes("supabase/schema.sql"))).toHaveLength(2); // one for reads, one for writes
  });

  it("tells a failure apart from a missing table, and waits no longer than a caller allows", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fakeSupabase({ hang: true });
    const { lookupDailyQuest, writeDailyQuest } = await import("@/lib/quests/daily-store");
    const t0 = performance.now();
    expect(await lookupDailyQuest(TODAY, { timeoutMs: 30 })).toEqual({ quest: null, status: "failed" });
    expect(await writeDailyQuest(await aQuest(), { timeoutMs: 30 })).toBe(false);
    // Both gave up at the caller's limit, not the store's own 4 s and 8 s.
    expect(performance.now() - t0).toBeLessThan(1_000);
  });

  it("writes first-writer-wins, and only dailies", async () => {
    const calls = fakeSupabase({});
    const { writeDailyQuest } = await import("@/lib/quests/daily-store");
    const quest = await aQuest();
    expect(await writeDailyQuest(quest)).toBe(true);
    expect(calls).toContainEqual({ op: "upsert", args: [{ day: TODAY, quest }, { onConflict: "day", ignoreDuplicates: true }] });
    expect(await writeDailyQuest(await aQuest("personal"))).toBe(false);
    expect(calls.filter((c) => c.op === "upsert")).toHaveLength(1);
  });
});

/* ── POST /api/quests/generate ──────────────────────────────────── */

describe("POST /api/quests/generate", () => {
  const generate = async (body: unknown, raw?: string, ip?: string) => {
    const { POST } = await import("@/app/api/quests/generate/route");
    return POST(post("/api/quests/generate", body, raw, ip));
  };

  it("writes a personal quest with a random id, never cached", async () => {
    const res = await generate({ taste: { genres: { Rock: 0.9 }, moods: { raw: 0.5 }, topArtists: ["Nas"] } });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const { quest } = (await res.json()) as { quest: Quest };
    expect(quest).toMatchObject({ kind: "personal", source: "template" });
    expect(quest.id).toMatch(/^p-[0-9a-f]{16}$/);
    expect(quest.day).toBeUndefined();
    expect((await (await generate({})).json()).quest.id).not.toBe(quest.id);
  });

  it("accepts an empty or null body", async () => {
    expect((await generate(undefined, "")).status).toBe(200);
    expect((await generate(null)).status).toBe(200);
    expect((await generate({ taste: null }, undefined, "198.51.100.1")).status).toBe(200);
  });

  it("refuses junk with 400, and junk doesn't spend the allowance", async () => {
    const bad: [unknown, string?][] = [
      [undefined, "{not json"],
      [[1, 2]],
      ["taste"],
      [{ taste: "rock" }],
      [{ taste: { genres: { Rock: "lots" } } }],
      [{ taste: { recent: Array.from({ length: 500 }, () => ({ artist: "a", title: "b" })) } }],
      [{ taste: { topArtists: [{ name: "Nas" }] } }],
    ];
    for (const [body, raw] of bad) {
      const res = await generate(body, raw);
      expect(res.status, JSON.stringify(body ?? raw).slice(0, 60)).toBe(400);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect((await res.json()).error).toBeTruthy();
    }
    // Seven refusals later, the burst allowance is still whole.
    expect((await generate({})).status).toBe(200);
    expect((await generate({})).status).toBe(200);
  });

  it("turns an oversized body away with 413, by its declared length or its measured one", async () => {
    const { POST } = await import("@/app/api/quests/generate/route");
    const measured = await POST(post("/api/quests/generate", undefined, JSON.stringify({ taste: { avoidTitles: ["x".repeat(40_000)] } })));
    expect(measured.status).toBe(413);
    expect(measured.headers.get("Cache-Control")).toBe("no-store");
    // Multi-byte text counts in bytes: 12 000 characters of "é" is 24 000 bytes, plus 12 000 of "€" is 36 000.
    const wide = await POST(post("/api/quests/generate", { taste: { avoidTitles: ["é".repeat(12_000), "€".repeat(12_000)] } }));
    expect(wide.status).toBe(413);
    const declared = new NextRequest("https://pulsar.example/api/quests/generate", {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json", "content-length": "5000000", "x-forwarded-for": "203.0.113.8" },
    });
    expect((await POST(declared)).status).toBe(413);
  });

  it("clamps the taste and hands it, with the caller's signal, to the generator", async () => {
    const seen: unknown[] = [];
    vi.doMock("@/lib/quests/agent", async (importOriginal) => {
      const real = await importOriginal<typeof import("@/lib/quests/agent")>();
      return {
        ...real,
        generateQuest: vi.fn(async (opts: Parameters<typeof real.generateQuest>[0]) => {
          seen.push(opts);
          return real.generateQuest(opts);
        }),
      };
    });
    const many = Array.from({ length: 40 }, (_, i) => ({ artist: `Artist ${i}`, title: `Title ${i}` }));
    await generate({ taste: { genres: { Rock: 7 }, crated: many, extra: "ignored" }, more: 1 });
    expect(seen[0]).toMatchObject({ kind: "personal", taste: { genres: { Rock: 1 } }, budgetMs: 50_000 });
    const opts = seen[0] as { taste: { crated: unknown[] }; signal: unknown; id: string };
    expect(opts.taste.crated).toHaveLength(30);
    expect(opts.taste).not.toHaveProperty("extra");
    expect(opts.signal).toBeInstanceOf(AbortSignal);
    expect(opts.id).toMatch(/^p-[0-9a-f]{16}$/);
  });

  it("answers 429 with Retry-After past the burst limit, then past the daily limit", async () => {
    expect((await generate({})).status).toBe(200);
    expect((await generate({})).status).toBe(200);
    const burst = await generate({});
    expect(burst.status).toBe(429);
    expect(Number(burst.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(Number(burst.headers.get("Retry-After"))).toBeLessThanOrEqual(60);
    expect(burst.headers.get("Cache-Control")).toBe("no-store");

    // Spread out past the burst window: six in a go, then one every four hours.
    for (let i = 0; i < 4; i++) {
      advance(61_000);
      expect((await generate({})).status).toBe(200);
    }
    advance(61_000);
    const daily = await generate({});
    expect(daily.status).toBe(429);
    expect(Number(daily.headers.get("Retry-After"))).toBeGreaterThan(3 * 3600);
    expect(Number(daily.headers.get("Retry-After"))).toBeLessThanOrEqual(4 * 3600);

    // Someone else is unaffected.
    expect((await generate({}, undefined, "198.51.100.2")).status).toBe(200);
  });
});

/* ── POST /api/quests/hint ──────────────────────────────────────── */

describe("POST /api/quests/hint", () => {
  const hint = async (body: unknown, raw?: string) => {
    const { POST } = await import("@/app/api/quests/hint/route");
    return POST(post("/api/quests/hint", body, raw));
  };

  it("answers with the static how-to when no model is configured", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const quest = await aQuest();
    const res = await hint({ quest, stepId: "s1" });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.source).toBe("static");
    expect(body.hint.length).toBeGreaterThan(10);
    expect(body.hint.length).toBeLessThanOrEqual(160);
    expect(spy).not.toHaveBeenCalled();
  });

  it("asks the model when there is one", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.example");
    vi.stubEnv("OLLAMA_API_KEY", "sk-hint");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ message: { role: "assistant", content: '{"hint":"Open Samples, search it, and listen for the drum break."}' } }))
    );
    const quest = await aQuest();
    const body = await (await hint({ quest, stepId: "s2" })).json();
    expect(body).toEqual({ hint: "Open Samples, search it, and listen for the drum break.", source: "ai" });
  });

  it("refuses an unknown step and malformed quests with 400", async () => {
    const quest = await aQuest();
    const unknown = await hint({ quest, stepId: "s9" });
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).error).toMatch(/Unknown stepId/);
    const bad: [unknown, string?][] = [
      [undefined, "nope"],
      [{ stepId: "s1" }],
      [{ quest: { steps: "s1" }, stepId: "s1" }],
      [{ quest: { steps: [{ id: "s1", kind: "dance", label: "x" }] }, stepId: "s1" }],
      [{ quest: { steps: Array.from({ length: 7 }, (_, i) => ({ id: `s${i + 1}`, kind: "export" })) }, stepId: "s1" }],
      [{ quest, stepId: "" }],
      [{ quest: { ...quest, title: "x".repeat(500) }, stepId: "s1" }],
    ];
    for (const [body, raw] of bad) expect((await hint(body, raw)).status).toBe(400);
    expect((await hint(undefined, JSON.stringify({ quest, stepId: "s1", pad: "x".repeat(70_000) }))).status).toBe(413);
  });

  it("answers 429 past 30 hints an hour", async () => {
    const quest = await aQuest();
    for (let i = 0; i < 30; i++) expect((await hint({ quest, stepId: "s1" })).status).toBe(200);
    const res = await hint({ quest, stepId: "s1" });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
  });
});

/* ── agent/quests.ts (npm run quests:daily) ─────────────────────── */

describe("daily quest job", () => {
  const TOMORROW = "2026-12-17";

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    // The job loads .env files on import; a developer's own must not leak in.
    vi.doMock("@/agent/env", () => ({ config: () => {} }));
  });
  afterEach(() => {
    vi.doUnmock("@/agent/env");
  });

  const logged = () => (console.log as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0])).join("\n");

  it("lists tomorrow first, then today, in UTC", async () => {
    const { questDays } = await import("@/agent/quests");
    expect(questDays(new Date("2026-12-31T23:59:00.000Z"))).toEqual(["2027-01-01", "2026-12-31"]);
  });

  it("skips cleanly, touching nothing, without Supabase or without a model", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const { runDailyQuests } = await import("@/agent/quests");
    expect(await runDailyQuests()).toEqual({ skipped: true, reason: "no-supabase-config", days: [] });
    expect(logged()).toMatch(/Supabase not configured — skipping daily quests/);

    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
    expect(await runDailyQuests()).toEqual({ skipped: true, reason: "no-model", days: [] });
    expect(logged()).toMatch(/No model configured [^]* skipping daily/);
    expect(spy).not.toHaveBeenCalled();
  });

  /** A configured job against a fake store and a scripted generator. */
  async function configured(path: "agent" | "json" | "template", opts: { stored?: string[]; writeOk?: boolean } = {}) {
    vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.example");
    vi.stubEnv("OLLAMA_API_KEY", "sk-job");
    const rows = new Map<string, Quest>();
    const read = vi.fn(async (day: string, _opts?: { admin?: boolean }) => rows.get(day) ?? null);
    const lookup = async (day: string, o?: { admin?: boolean }) => ({ quest: await read(day, o), status: "ok" as const });
    const write = vi.fn(async (q: Quest) => {
      if (opts.writeOk === false) return false;
      if (!rows.has(q.day!)) rows.set(q.day!, q);
      return true;
    });
    vi.doMock("@/lib/quests/daily-store", () => ({
      dailyStoreWritable: () => true,
      lookupDailyQuest: lookup,
      readDailyQuest: read,
      writeDailyQuest: write,
    }));
    const generate = vi.fn();
    vi.doMock("@/lib/quests/agent", async (importOriginal) => {
      const real = await importOriginal<typeof import("@/lib/quests/agent")>();
      generate.mockImplementation(async (o: Parameters<typeof real.generateQuest>[0]) => ({
        quest: { ...real.fallbackQuest(o), title: `Quest for ${o.day}`, source: path === "template" ? "template" : "ai" },
        path,
        diagnostics: { status: path === "agent" ? "submitted" : "no_tool_calls", rounds: 2, toolCalls: 4, maxParallel: 3 },
      }));
      return { ...real, generateQuest: generate };
    });
    for (const day of opts.stored ?? []) rows.set(day, { ...(await aQuest("daily", day)), title: "Already there" });
    const { runDailyQuests } = await import("@/agent/quests");
    return { run: () => runDailyQuests(new Date(`${TODAY}T08:00:00.000Z`)), read, write, generate, rows };
  }

  it("writes tomorrow's quest and leaves a day that has one alone", async () => {
    const { run, read, write, generate, rows } = await configured("agent", { stored: [TODAY] });
    const out = await run();
    expect(out).toEqual({
      skipped: false,
      days: [
        { day: TOMORROW, outcome: "written", path: "agent", title: `Quest for ${TOMORROW}` },
        { day: TODAY, outcome: "exists", title: "Already there" },
      ],
    });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0][0]).toMatchObject({
      kind: "daily",
      day: TOMORROW,
      now: new Date(`${TOMORROW}T00:00:00.000Z`),
    });
    expect(generate.mock.calls[0][0]).not.toHaveProperty("id"); // content-derived, as the route's
    expect(write).toHaveBeenCalledTimes(1);
    expect(rows.get(TOMORROW)?.title).toBe(`Quest for ${TOMORROW}`);
    expect(rows.get(TOMORROW)?.id).toMatch(new RegExp(`^daily-${TOMORROW}-[0-9a-f]{10}$`));
    // The job reads with the service role: it may run without the anon key.
    for (const call of read.mock.calls) expect(call[1]).toEqual({ admin: true });
    expect(logged()).toMatch(/via agent .*\n.*maxParallel=3/);
  });

  it("never stores a template, and reports a write that didn't land", async () => {
    const template = await configured("template");
    expect((await template.run()).days.map((d) => d.outcome)).toEqual(["not-stored", "not-stored"]);
    expect(template.write).not.toHaveBeenCalled();

    vi.resetModules();
    const failing = await configured("json", { writeOk: false });
    expect((await failing.run()).days.map((d) => d.outcome)).toEqual(["write-failed", "write-failed"]);
  });

  it("pays for no generation, and skips cleanly, when the database is behind", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.example");
    vi.stubEnv("OLLAMA_API_KEY", "sk-job");
    vi.stubEnv("GITHUB_ACTIONS", "true");
    // The real store, against a project whose daily_quests table doesn't exist.
    const calls = fakeSupabase({ error: MISSING_TABLE });
    const generate = vi.fn();
    vi.doMock("@/lib/quests/agent", async (importOriginal) => {
      const real = await importOriginal<typeof import("@/lib/quests/agent")>();
      return { ...real, generateQuest: generate };
    });
    const { runDailyQuests } = await import("@/agent/quests");
    expect(await runDailyQuests(new Date(`${TODAY}T08:00:00.000Z`))).toEqual({ skipped: true, reason: "no-table", days: [] });
    expect(generate).not.toHaveBeenCalled();
    expect(calls.filter((c) => c.op === "upsert")).toHaveLength(0);
    expect(logged()).toMatch(/daily_quests table doesn't exist yet — skipping daily quests[^]*supabase\/schema\.sql/);
    // A warning on the Actions run, not a failure.
    expect(logged()).toMatch(/^::warning title=Daily quests skipped::.*supabase\/schema\.sql$/m);
  });
});
