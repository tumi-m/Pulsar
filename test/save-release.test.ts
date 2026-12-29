import { describe, it, expect, vi } from "vitest";
import { saveRelease } from "@/lib/supabase";

/**
 * saveRelease against a fake PostgREST client that behaves like the real
 * schema AFTER migration 0003: the (artist, title) constraint is gone and only
 * the lower() expression index remains.
 *
 * The old code upserted with onConflict "artist,title". On that schema Postgres
 * rejects the statement outright (42P10) — it cannot infer an expression index
 * from a plain column list — so every new release failed to save. The fake
 * reproduces that, which is what makes the first test meaningful.
 */

type Row = { id: string; artist: string; title: string; created_at: string; tags?: string[]; curator_note?: string; mood?: string };

function fakeDb(seed: Row[] = [], opts: { raceOnInsert?: Row; absent?: string[] } = {}) {
  const rows = [...seed];
  const calls: string[] = [];
  let n = 0;
  const lower = (s: string) => s.toLowerCase();
  // As PostgREST and Postgres read it: a star is a per cent, and a backslash means the next one is only itself.
  const like = (v: string) =>
    new RegExp(`^${v.replace(/\*/g, "%").replace(/\\?[\s\S]/g, (c) => (c === "%" ? ".*" : c === "_" ? "." : c.slice(-1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))}$`, "is");

  const from = () => {
    const q: Record<string, unknown> = {};
    const filters: [string, string][] = [];
    const api: Record<string, (...a: unknown[]) => unknown> = {
      select: () => api,
      ilike: (col: unknown, val: unknown) => (filters.push([col as string, val as string]), api),
      order: () => api,
      limit: async () => {
        calls.push("find");
        const hit = rows
          .filter((r) => filters.every(([c, v]) => like(v).test(String(r[c as keyof Row] ?? ""))))
          .sort((a, b) => a.created_at.localeCompare(b.created_at));
        return { data: hit.map((r) => ({ id: r.id, artist: r.artist, title: r.title, tags: r.tags, curator_note: r.curator_note })), error: null };
      },
      upsert: (_payload: unknown, o: unknown) => {
        q.op = "upsert";
        q.onConflict = (o as { onConflict?: string })?.onConflict;
        return api;
      },
      insert: (payload: unknown) => ((q.op = "insert"), (q.payload = payload), api),
      update: (payload: unknown) => ((q.op = "update"), (q.payload = payload), api),
      eq: (_c: unknown, v: unknown) => ((q.id = v), api),
      single: async () => {
        calls.push(q.op as string);
        const no = opts.absent?.find((c) => c in (q.payload as object));
        if (no) return { data: null, error: { code: "PGRST204", message: `Could not find the '${no}' column of 'releases' in the schema cache` } };
        if (q.op === "upsert" && q.onConflict === "artist,title")
          return {
            data: null,
            error: { code: "42P10", message: "there is no unique or exclusion constraint matching the ON CONFLICT specification" },
          };
        if (q.op === "insert") {
          const p = q.payload as { artist: string; title: string };
          if (opts.raceOnInsert) {
            rows.push(opts.raceOnInsert);
            opts.raceOnInsert = undefined;
          }
          if (rows.some((r) => lower(r.artist) === lower(p.artist) && lower(r.title) === lower(p.title)))
            return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
          const row = { id: `new-${++n}`, created_at: "2026-01-01", ...p };
          rows.push(row);
          return { data: row, error: null };
        }
        if (q.op === "update") {
          const row = rows.find((r) => r.id === q.id);
          const p = q.payload as { artist: string; title: string };
          // The constraint a database has from before 0003: spelled the same, capitals and all.
          if (rows.some((r) => r.id !== q.id && r.artist === p.artist && r.title === p.title))
            return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "releases_artist_title_key"' } };
          return { data: { ...row, ...(q.payload as object) }, error: null };
        }
        return { data: null, error: { message: "unexpected" } };
      },
    };
    return api;
  };
  return { db: { from } as never, rows, calls };
}

const release = {
  artist: "Burial",
  title: "Untrue",
  type: "album" as const,
  artwork_url: "https://example.test/a.jpg",
  release_date: "2007-11-05",
  spotify: null,
  apple_music: null,
  tidal: null,
  soundcloud: null,
  youtube_music: null,
};

describe("saveRelease on the post-0003 schema", () => {
  it("inserts a brand-new release instead of failing with 42P10", async () => {
    const { db, rows, calls } = fakeDb();
    const saved = await saveRelease(release, db);
    expect(saved.id).toMatch(/^new-/);
    expect(rows).toHaveLength(1);
    expect(calls).not.toContain("upsert");
  });

  it("updates the existing row for a case variant rather than duplicating it", async () => {
    const { db, rows, calls } = fakeDb([
      { id: "old", artist: "BURIAL", title: "untrue", created_at: "2020-01-01" },
    ]);
    const saved = await saveRelease(release, db);
    expect(saved.id).toBe("old");
    expect(rows).toHaveLength(1);
    expect(calls).toEqual(["find", "update"]);
  });

  it("goes to the one spelled the same when the archive has it in both spellings", async () => {
    const { db } = fakeDb([
      { id: "old", artist: "Burial", title: "UNTRUE", created_at: "2020-01-01" },
      { id: "same", artist: "Burial", title: "Untrue", created_at: "2024-01-01" },
    ]);
    expect((await saveRelease(release, db)).id).toBe("same");
  });

  it("finds a name with a backslash in it, and takes no sign in one for a wildcard", async () => {
    const at = (title: string, i: number) => ({ id: `r${i}`, artist: "Peter Gabriel", title, created_at: `2020-01-0${i}` });
    const by = async (title: string, seed: string[]) => (await saveRelease({ ...release, artist: "Peter Gabriel", title }, fakeDb(seed.map((t, i) => at(t, i + 1))).db)).id;
    expect(await by("o\\i", ["oi", "o\\i"])).toBe("r2");
    expect(await by("100%", ["100 Years", "100%"])).toBe("r2");
    expect(await by("A_B", ["A B"])).toMatch(/^new-/);
    expect(await by("S**t", ["Shoot"])).toMatch(/^new-/);
  });

  it("recovers when a concurrent writer wins the race between lookup and insert", async () => {
    const { db, rows } = fakeDb([], {
      raceOnInsert: { id: "raced", artist: "burial", title: "UNTRUE", created_at: "2026-01-01" },
    });
    const saved = await saveRelease(release, db);
    expect(saved.id).toBe("raced");
    expect(rows).toHaveLength(1);
  });

  it("keeps the words and the mood somebody listened for when the feed brings it back", async () => {
    const { db } = fakeDb([{ id: "old", artist: "Burial", title: "Untrue", created_at: "2025-01-01", tags: ["dubstep", "3am rain"], curator_note: "Rain on a night bus.", mood: "tender" }]);
    const saved = await saveRelease({ ...release, tags: ["dubstep", "electronic"], mood: "hypnotic" }, db);
    expect(saved.tags).toEqual(["dubstep", "3am rain", "electronic"]);
    expect(saved.mood).toBe("tender");
    expect(saved.curator_note).toBe("Rain on a night bus.");
  });

  it("still saves into a database that is a column behind, and only finds out once", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db, calls } = fakeDb([{ id: "old", artist: "Burial", title: "Untrue", created_at: "2025-01-01" }], { absent: ["boomplay"] });
    expect((await saveRelease({ ...release, artist: "Four Tet", title: "Rounds", boomplay: "https://b.example" }, db)).title).toBe("Rounds");
    expect((await saveRelease({ ...release, boomplay: "https://b.example" }, db)).id).toBe("old");
    expect(calls).toEqual(["find", "insert", "insert", "find", "update"]);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});
