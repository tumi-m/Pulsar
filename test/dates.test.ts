import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cameOut, isGuess } from "@/agent/dates";
import { _resetDeezer } from "@/lib/deezer";

const cover = (c: string) => `https://cdn/images/cover/${c.repeat(32)}/1000x1000-000000-80-0-0.jpg`;
const record = { artist: "Weezer", title: "Weezer", artwork_url: cover("b") };
const later = () => Date.now() + 10_000;
const says = (data: unknown[], dates: Record<number, string>) =>
  vi.stubGlobal("fetch", async (url: string) => Response.json(url.includes("/search/") ? { data } : { release_date: dates[Number(/album\/(\d+)/.exec(url)![1])] }));

beforeEach(() => _resetDeezer());
afterEach(() => vi.unstubAllGlobals());

describe("the day a record really came out", () => {
  it("doubts a date that is the day it was found, or after, from when that was a guess", () => {
    const found = "2026-09-06T14:00:00+00:00";
    expect(isGuess({ release_date: "2026-09-06", created_at: found })).toBe(true);
    expect(isGuess({ release_date: "2026-12-22", created_at: found })).toBe(true);
    expect(isGuess({ release_date: "1983-10-14", created_at: found })).toBe(false);
    // Found since, when only what has a date is saved.
    expect(isGuess({ release_date: "2026-12-26", created_at: "2026-12-26T15:00:00+00:00" })).toBe(false);
  });

  it("tells two of the same name apart by the sleeve", async () => {
    const all = [
      { id: 1, title: "Weezer", cover_xl: cover("a"), artist: { name: "Weezer" } },
      { id: 2, title: "Weezer", cover_xl: cover("b"), artist: { name: "Weezer" } },
    ];
    says(all, { 1: "1994-05-10", 2: "2001-05-15" });
    expect(await cameOut(record, later())).toBe("2001-05-15");
  });

  it("takes nobody else's, and no date that isn't one", async () => {
    says([{ id: 1, title: "Weezer", artist: { name: "Weezer Tribute" } }, { id: 2, title: "Weezer (Live)x", artist: { name: "Weezer" } }], { 1: "1999-01-01", 2: "1999-01-01" });
    expect(await cameOut(record, later())).toBeNull();
    says([{ id: 3, title: "Weezer", artist: { name: "Weezer" } }], { 3: "0000-00-00" });
    expect(await cameOut(record, later())).toBeNull();
  });
});
