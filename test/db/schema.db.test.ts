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

  // Two of a kind from before anybody asked when: comparing with nothing says nothing, so both stayed and the rule couldn't go on.
  it("goes on over doubles that don't say when they were made", () => {
    project("was_undated");
    sql(SCHEMA(), "was_undated");
    sql(
      `drop index releases_artist_title_lower_uidx;
       alter table favorites drop constraint favorites_user_release_key;
       alter table crate_items drop constraint crate_items_crate_release_key;
       insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000a1');
       insert into crates (id, user_id, name) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000a1', 'One');
       insert into releases (artist, title, type, artwork_url, release_date, curator_note, created_at) values
        ('A', 'B', 'album', 'https://x/1', '2001-01-01', 'dated', now()), ('a', 'b', 'album', 'https://x/2', '2001-01-01', 'undated', null), ('A', 'b', 'album', 'https://x/3', '2001-01-01', 'undated too', null)`,
      "was_undated"
    );
    for (const [table, cols, who] of [["favorites", "user_id", "00000000-0000-0000-0000-0000000000a1"], ["crate_items", "crate_id", "00000000-0000-0000-0000-0000000000c1"]])
      sql(`insert into ${table} (${cols}, release, added_at) select '${who}', '{"id":"r"}', at from (values (null::timestamptz), (null), (now())) as v (at)`, "was_undated");
    sql(SCHEMA(), "was_undated");
    expect(rows("select curator_note like 'undated%' from releases", "was_undated")).toEqual([["t"]]);
    expect(sql("select count(*) from set_aside", "was_undated")).toBe("2");
    // Of two hearts the one that says when is the newer.
    for (const table of ["favorites", "crate_items"]) expect(rows(`select added_at is not null from ${table}`, "was_undated")).toEqual([["t"]]);
    expect(shape("was_undated")).toBe(want);
  });
});
