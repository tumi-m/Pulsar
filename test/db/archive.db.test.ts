import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRelease } from "@/lib/types";
import { calm, fault, key, rows, seen, sql, URL_ } from "./stand";

const KATE: AgentRelease = {
  artist: "Kate Bush", title: "Hounds of Love", type: "album", artwork_url: "https://a.example/x.jpg", release_date: "1985-09-16",
  genre: "Art Pop", tags: ["art pop"], mood: "raw", spotify: "https://s.example", apple_music: "https://am.example", tidal: null, soundcloud: null, youtube_music: null,
};

let db: typeof import("@/lib/supabase");
let archive: typeof import("@/agent/archive");
beforeEach(async () => {
  await calm();
  sql("truncate releases");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL_);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", key("anon"));
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", key("service_role"));
  vi.resetModules();
  vi.doMock("@/lib/net", async (real) => {
    const net = await real<typeof import("@/lib/net")>();
    return { ...net, within: (ms: number, also?: AbortSignal | null) => net.within(ms / 10, also) };
  });
  [db, archive] = await Promise.all([import("@/lib/supabase"), import("@/agent/archive")]);
});
afterEach(calm);

const kept = () => rows("select artist, release_date, genre, artwork_url, array_to_string(tags, '+'), mood, coalesce(curator_note, '-') from releases");
const many = (n: number) => sql(`insert into releases (artist, title, type, artwork_url, release_date) select 'A' || i, 'T' || i, 'album', 'https://a.example', '2001-01-01' from generate_series(1, ${n}) i`);

describe("a record saved to the archive", () => {
  it("is there once, when twenty jobs bring it at the same moment, each spelling it their own way", async () => {
    const spelt = (i: number) => ({ ...KATE, artist: [...KATE.artist].map((c, j) => ((i >> j % 5) & 1 ? c.toUpperCase() : c)).join("") });
    const got = await Promise.all(Array.from({ length: 20 }, (_, i) => db.saveRelease(spelt(i))));
    expect(new Set(got.map((r) => r.id)).size).toBe(1);
    expect(kept()).toHaveLength(1);
  });

  it("isn't made worse by a reissue with half the facts", async () => {
    await db.saveRelease(KATE);
    await db.saveRelease({ ...KATE, release_date: "2018-11-16", artwork_url: "", genre: undefined, tags: ["pop"], mood: "euphoric" });
    expect(kept()).toEqual([["Kate Bush", "1985-09-16", "Art Pop", "https://a.example/x.jpg", "art pop", "raw", "-"]]);
  });

  it("keeps what the notes desk writes while the ingest is half way through it", async () => {
    await db.saveRelease(KATE);
    await fault({ on: "PATCH /releases", ms: 300 });
    const ingest = db.saveRelease({ ...KATE, genre: "Pop", tags: ["pop"] });
    await new Promise((r) => setTimeout(r, 100));
    sql("update releases set curator_note = 'Side two is one long story.', mood = 'cinematic', tags = '{art pop,fairlight}'");
    await ingest;
    expect(kept()).toEqual([["Kate Bush", "1985-09-16", "Pop", "https://a.example/x.jpg", "art pop+fairlight", "cinematic", "Side two is one long story."]]);
  });

  it("asks one thing, and writes nothing, when nothing is new", async () => {
    await db.saveRelease(KATE);
    await calm();
    await db.saveRelease(KATE);
    expect((await seen()).map((r) => r.method)).toEqual(["GET"]);
  });

  it("isn't saved blind when the archive couldn't be asked", async () => {
    await fault({ on: "GET /releases", status: 500 });
    await expect(db.saveRelease(KATE)).rejects.toThrow("look for");
    expect(kept()).toHaveLength(0);
  });

  it("doesn't wait for ever", async () => {
    await fault({ on: "GET /releases", status: 0, times: 9 });
    const t = Date.now();
    await expect(db.getReleases({ limit: 5 })).rejects.toThrow();
    expect(Date.now() - t).toBeLessThan(2_000);
  });
});

/** The one on the live site was, for weeks: only its owner can run supabase/schema.sql. */
describe("a database that is behind", () => {
  const link = "https://boomplay.example";
  /** PostgREST knows the columns by heart, and is told when to look again. */
  const learnt = async (there: boolean) => {
    sql("notify pgrst, 'reload schema'");
    const nobody = "00000000-0000-0000-0000-000000000000";
    const asked = () => db.supabaseAdmin().from("releases").update({ boomplay: link } as never).eq("id", nobody);
    await vi.waitFor(async () => expect((await asked()).error?.code).toBe(there ? undefined : "PGRST204"), { timeout: 5_000, interval: 50 });
  };

  it("is given what it has a column for, and a record with no other news isn't a failure", async () => {
    await db.saveRelease(KATE);
    sql("alter table releases drop column boomplay");
    try {
      await learnt(false);
      const got = await Promise.all([db.saveRelease({ ...KATE, boomplay: link }), db.saveRelease({ ...KATE, title: "The Dreaming", boomplay: link })]);
      expect(got.map((r) => r.title)).toEqual(["Hounds of Love", "The Dreaming"]);
      expect((await db.saveRelease({ ...KATE, genre: "Pop", boomplay: link })).genre).toBe("Pop");
      expect(kept()).toHaveLength(2);
    } finally {
      sql("alter table releases add column if not exists boomplay text");
      await learnt(true);
    }
  });
});

describe("a line that drops", () => {
  it("is tried once more for a read, and never for a write", async () => {
    many(1);
    await fault({ on: "GET /releases", status: -1 });
    expect(await db.getReleases({ limit: 5 })).toHaveLength(1);
    await fault({ on: "POST /releases", lose: true });
    await expect(db.saveRelease(KATE)).rejects.toThrow();
    expect((await seen()).filter((r) => r.method === "POST")).toHaveLength(1);
    // The answer was lost, not the record. Tomorrow finds it there.
    await db.saveRelease(KATE);
    expect(kept()).toHaveLength(2);
  });
});

describe("the whole archive, read a page at a time", () => {
  it("has every record once, though more are saved while it is read", async () => {
    many(2500);
    await fault({ on: "GET /releases", ms: 150, times: 5 });
    const all = archive.everything<{ id: string }>("id");
    // In between the pages, at the front as often as the back.
    const more = setInterval(() => sql("insert into releases (id, artist, title, type, artwork_url, release_date) select ('00000000-0000-4000-8000-' || lpad((random() * 1e11)::bigint::text, 12, '0'))::uuid, 'N' || random(), 'x', 'album', 'https://a.example', '2001-01-01' from generate_series(1, 20)"), 60);
    const ids = (await all).map((r) => r.id);
    clearInterval(more);
    expect(new Set(ids).size).toBe(ids.length);
    const there = new Set(ids);
    expect(rows("select id from releases where artist like 'A%'").every(([id]) => there.has(id))).toBe(true);
  });
});
