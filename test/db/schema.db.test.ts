import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { project, rows, SCHEMA, shape, sql } from "./stand";

const old = (rev: string, file: string) => execFileSync("git", ["show", `${rev}:${file}`], { encoding: "utf8" });
/** The last commit that had the numbered files, and every version of schema.sql up to it. */
const LAST = "2002caa";
const MIGRATIONS = ["0002_release_constraints", "0003_search_indexes", "0004_collection_conflict_keys", "0005_quests"].map((n) => `supabase/migrations/${n}.sql`);
const have = (() => {
  try {
    return Boolean(old(LAST, "supabase/schema.sql"));
  } catch {
    return false; // a shallow clone hasn't got it
  }
})();

describe("the schema", () => {
  let want = "";
  beforeAll(() => {
    project("made_new");
    sql(SCHEMA(), "made_new");
    want = shape("made_new");
  });

  it("changes nothing the second time", () => {
    sql(SCHEMA(), "made_new");
    expect(shape("made_new")).toBe(want);
  });

  it.runIf(have)("ends up the same from every version there has been, however far its migrations got", () => {
    const revs = execFileSync("git", ["log", "--format=%h", LAST, "--", "supabase/schema.sql"], { encoding: "utf8" }).trim().split("\n");
    const tried: string[] = [];
    for (const rev of revs)
      for (let n = 0; n <= MIGRATIONS.length; n++) {
        const db = `was_${rev}_${n}`;
        project(db);
        try {
          sql(old(rev, "supabase/schema.sql"), db);
          for (const m of MIGRATIONS.slice(0, n)) sql(old(LAST, m), db);
        } catch {
          continue; // that version never ran, so nobody has it
        } finally {
          tried.push(`${rev}+${n}`);
        }
        sql(SCHEMA(), db);
        expect(shape(db), `from ${rev} and ${n} migrations`).toBe(want);
        sql(`drop database ${db}`, "postgres");
      }
    expect(tried.length).toBeGreaterThan(4);
  });

  it.runIf(have)("sets doubles aside, and says so when old rows break a rule", () => {
    project("was_messy");
    sql(old(LAST, "supabase/schema.sql"), "was_messy");
    sql(
      `insert into releases (artist, title, type, artwork_url, release_date, curator_note, created_at) values
        ('The Beatles', 'Revolver', 'album', 'https://a/1.jpg', '1966-08-05', 'Theirs.', '2026-01-01'),
        ('the beatles', 'Revolver', 'album', 'https://a/2.jpg', '1966-08-05', 'Ours.', '2026-01-02'),
        ('THE BEATLES', 'REVOLVER', 'album', 'https://a/3.jpg', '1966-08-05', null, '2026-01-03'),
        ('Old', 'Picture', 'album', 'http://a/4.jpg', '1966-08-05', null, '2026-01-04')`,
      "was_messy"
    );
    sql(SCHEMA(), "was_messy");
    expect(rows("select artist, curator_note from releases order by created_at", "was_messy")).toEqual([["The Beatles", "Theirs."], ["Old", ""]]);
    expect(rows("select held->>'artist', held->>'curator_note' from set_aside order by held->>'created_at'", "was_messy")).toEqual([["the beatles", "Ours."], ["THE BEATLES", ""]]);
    expect(rows("select conname from pg_constraint where not convalidated", "was_messy")).toEqual([["releases_artwork_https_chk"]]);
    // And running it again neither sets more aside nor minds.
    sql(SCHEMA(), "was_messy");
    expect(sql("select count(*) from set_aside", "was_messy")).toBe("2");
  });
});
