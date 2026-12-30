import { beforeEach, describe, expect, it } from "vitest";
import { person } from "./device";
import { calm, key, sql, URL_ } from "./stand";

/** Anybody can make an account. What one of them can put in the database has an end. */

const A = "00000000-0000-0000-0000-0000000000a1";
const B = "00000000-0000-0000-0000-0000000000b2";

const send = async (user: string, table: string, body: unknown, method = "POST", query = "") => {
  const res = await fetch(`${URL_}/rest/v1/${table}${query}`, {
    method,
    headers: { Authorization: `Bearer ${key("authenticated", user)}`, apikey: key("anon"), "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(body),
  });
  return res.ok ? "in" : ((await res.json()) as { code: string }).code;
};
const many = <T,>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));
const held = (table: string) => Number(sql(`select count(*) from ${table}`));

beforeEach(async () => {
  await calm();
  sql("truncate crates, crate_items, favorites, listen_history, quest_progress cascade");
  person(A);
  person(B);
});

describe("one account", () => {
  // Eight at once each used to see the same room, and all of them took it: 8,000 crates where 1,000 were allowed.
  it("holds no more for asking eight times at once, and takes nobody else's room", async () => {
    const crates = (who: string, b: number, n = 200) => send(who, "crates", many(n, (i) => ({ user_id: who, name: `c${b}-${i}` })));
    const got = await Promise.all([...many(8, (b) => crates(A, b)), crates(B, 0)]);
    expect(got.slice(0, 8).filter((x) => x === "in")).toHaveLength(2);
    expect(got.slice(0, 8).filter((x) => x === "54000")).toHaveLength(6);
    expect(got[8]).toBe("in");
    expect(sql(`select count(*) from crates where user_id = '${A}'`)).toBe("400");
    expect(await crates(A, 9, 100)).toBe("in");
    expect(await crates(A, 10, 1)).toBe("54000");
  });

  it("has an end in bytes as well as in rows, and a row can't grow past it", async () => {
    // Letters that don't squeeze: what counts is what is stored.
    const noise = (n: number) => many(n, () => Math.random().toString(36).slice(2, 3) || "x").join("");
    const hearts = (b: number, n: number, size: number) => send(A, "favorites", many(n, (i) => ({ user_id: A, release: { id: `r${b}-${i}`, artist: noise(size) } })));
    expect(await hearts(0, 1000, 7_000)).toBe("in");
    expect(await hearts(1, 800, 7_000)).toBe("54000");
    expect(held("favorites")).toBe(1000);
    expect(await hearts(2, 480, 7_000)).toBe("in");
    expect(await hearts(3, 20, 10)).toBe("in");
    const grow = await Promise.all(many(20, (i) => send(A, "favorites", { release: { id: `r3-${i}`, artist: noise(7_000) } }, "PATCH", `?user_id=eq.${A}&release_id=eq.r3-${i}`)));
    expect(new Set(grow)).toEqual(new Set(["in", "54000"]));
    expect(Number(sql("select sum(pg_column_size(release)) from favorites"))).toBeLessThanOrEqual(10 * 1048576);
  }, 30_000);

  it("is nowhere near it with more than anybody has, and isn't slow to be counted", async () => {
    const record = (id: string) => ({ id, artist: "A name of some length", title: "And a title", links: "https://example.com/".padEnd(900, "a1b2c3") });
    for (let b = 0; b < 3; b++) expect(await send(A, "favorites", many(1000, (i) => ({ user_id: A, release: record(`r${b}-${i}`) })))).toBe("in");
    const from = performance.now();
    expect(await send(A, "favorites", { user_id: A, release: record("one more") })).toBe("in");
    expect(performance.now() - from).toBeLessThan(150);
  });
});
