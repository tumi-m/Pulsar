import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ALBUMS, KNOWN, NONE, SONGS, type Known } from "./known/list";
import { ANSWERS, replay, rowOf } from "./known/replay";

/**
 * Whether Pulsar finds the right one: 231 records and songs everybody knows,
 * looked up by its own code in what the catalogues really answered, and marked.
 *
 * An answer is right when it is letter for letter what was asked for, or when
 * somebody has read it and said so (known/read.txt). The marking doesn't use
 * Pulsar's own rules for what is the same, or it would only be agreeing with
 * itself. After a change to those: READ=1 npx vitest run test/known.test.ts
 * writes what is new to known/unread.txt, to be read and moved across, or not.
 */
vi.mock("@/lib/rate-limit", async (real) => ({ ...(await real<object>()), guard: () => null }));
vi.mock("@/lib/musicbrainz", async (real) => ({
  ...(await real<object>()),
  musicbrainz: async (path: string) => {
    const res = await replay(`https://musicbrainz.org/ws/2/${path}`);
    if (!res.ok) throw new Error("it wouldn't say");
    return res.json();
  },
}));

type Row = Record<string, unknown>;
const HERE = `${import.meta.dirname}/known`;
const read = new Set(readFileSync(`${HERE}/read.txt`, "utf8").split("\n").filter((l) => l && !l.startsWith("#")));
const unread: string[] = [];
beforeAll(() => void vi.stubGlobal("fetch", replay));
afterAll(() => {
  vi.unstubAllGlobals();
  if (process.env.READ) writeFileSync(`${HERE}/unread.txt`, unread.join("\n"));
  else if (existsSync(`${HERE}/unread.txt`)) console.warn("test/known/unread.txt is waiting to be read");
});

const letters = (s: unknown) => {
  const plain = String(s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  return plain.replace(/^the\s+/, "").replace(/&/g, "and").replace(/[^\p{L}\p{N}]/gu, "") || plain;
};
const line = (r: Row) => [r.artistName ?? r.artist, r.trackName ?? (r.collectionName ? "" : r.title), r.collectionName ?? r.album].map((x) => x ?? "").join(" / ");

/** What came back for each, marked. */
async function mark(what: string, asked: readonly Known[], look: (k: Known) => Promise<Row | null>) {
  const wrong: string[] = [];
  const none: string[] = [];
  for (const k of asked) {
    const got = await look(k);
    const q = `${k.artist} | ${k.title}`;
    if (!got) {
      none.push(q);
      continue;
    }
    const names = [got.trackName, got.title, got.collectionName, got.album].filter(Boolean);
    if (letters(got.artistName ?? got.artist) === letters(k.artist) && names.some((n) => letters(n) === letters(k.title)) && k.kind !== "none") continue;
    const said = `${what}: ${q} → ${line(got)}`;
    if (read.has(said)) continue;
    unread.push(said);
    wrong.push(said);
  }
  return { wrong, none };
}
const url = (path: string, k: Known) => new NextRequest(`https://x.example/api/${path}?artist=${encodeURIComponent(k.artist)}&title=${encodeURIComponent(k.title)}`);
const real = [...SONGS, ...ALBUMS];
/** In nobody's catalogue under this name on the day. */
const ABROAD = ["宇多田ヒカル | First Love"];
const NOWHERE = ["BTS | 봄날", "Mafikizolo | Ndihamba Nawe"];

describe("asked for a record everybody knows", () => {
  it("plays that one", async () => {
    const { GET } = await import("@/app/api/preview/route");
    const play = async (k: Known) => rowOf((await (await GET(url("preview", k))).json()).previewUrl);
    const { wrong, none } = await mark("plays", real, play);
    expect(wrong).toEqual([]);
    expect(none.sort()).toEqual([...NOWHERE, ...ABROAD].sort());
    expect((await mark("plays", NONE, play)).none).toHaveLength(NONE.length);
  });

  it("shows its cover, or none", async () => {
    const { coversFor } = await import("@/lib/covers");
    const cover = async (k: Known) => {
      const got = await coversFor(k.artist, k.title).next();
      return got.done ? null : rowOf(got.value);
    };
    const { wrong, none } = await mark("cover", real, cover);
    expect(wrong).toEqual([]);
    expect(none.sort()).toEqual([...NOWHERE].sort());
    expect((await mark("cover", NONE, cover)).none).toHaveLength(NONE.length);
  });

  it("lists its songs, and the year it first came out", async () => {
    const { tracklist } = await import("@/lib/lookup/album");
    const years: string[] = [];
    const unknown: string[] = [];
    const songs = async (k: Known) => {
      const got = await tracklist(k.artist, k.title).catch(() => null);
      const id = got?.tracks[0]?.title;
      if (!id) return null;
      if (!got.releaseDate) unknown.push(k.title);
      else if (Number(got.releaseDate.slice(0, 4)) !== k.year) years.push(`${k.artist} | ${k.title} ${k.year}: ${got.releaseDate}`);
      return (Object.values(ANSWERS).flat().find((r) => String((r as Row | null)?.collectionId ?? "") === id && !(r as Row).trackName) ?? ANSWERS[`deezer is ${id}`]) as Row;
    };
    const { wrong, none } = await mark("songs of", ALBUMS, songs);
    expect(wrong).toEqual([]);
    expect(none).toEqual(ABROAD);
    expect(years).toEqual([]);
    // Nobody who would know could be asked that day.
    expect(unknown).toEqual(["1999", "Madvillainy"]);
    expect((await mark("songs of", NONE, songs)).none).toHaveLength(NONE.length);
  });

  it("finds it for the Selector, with the right year or without one", async () => {
    const { namedOutside } = await import("@/lib/lookup/records");
    const years: string[] = [];
    let known = 0;
    const find = async (k: Known) => {
      const r = await namedOutside(k.artist, k.title, true);
      if (r && k.kind === "album" && !r.release_date.startsWith("1900")) {
        known++;
        if (Number(r.release_date.slice(0, 4)) !== k.year) years.push(`${k.artist} | ${k.title} ${k.year}: ${r.release_date}`);
      }
      return r && { artist: r.artist, title: r.title };
    };
    const { wrong, none } = await mark("finds", real, find);
    expect(wrong).toEqual([]);
    expect(none.sort()).toEqual([...NOWHERE, ...ABROAD].sort());
    // MusicBrainz has another of that name, and Deezer had none of Apple's.
    expect(years).toEqual(["Bob Marley & The Wailers | Legend 1984: 2008-01-01"]);
    expect(known).toBeGreaterThan(90);
    expect((await mark("finds", NONE, find)).none).toHaveLength(NONE.length);
  });

  it("finds a song for a station", async () => {
    const { songOutside } = await import("@/lib/lookup/records");
    const find = async (k: Known) => {
      const r = await songOutside(k.artist, k.title);
      return r && rowOf(r.artwork_url);
    };
    const { wrong, none } = await mark("song", SONGS, find);
    expect(wrong).toEqual([]);
    expect(none.sort()).toEqual([...NOWHERE].sort());
    expect((await mark("song", NONE, find)).none).toHaveLength(NONE.length);
  });

  it("knows which album a song is on", async () => {
    const { GET } = await import("@/app/api/parent/route");
    const itself: string[] = [];
    const on = async (k: Known) => {
      const got = (await (await GET(url("parent", k))).json()) as { album: { artist: string; title: string } | null; itself?: boolean };
      if (got.itself) itself.push(k.title);
      return got.album;
    };
    const { wrong, none } = await mark("is on", SONGS, on);
    expect(wrong).toEqual([]);
    // On the album of the same name, or on none that anybody has written down.
    expect(itself.sort()).toEqual(["1999", "Back in Black", "Bad", "Black Sabbath", "Heroes", "Jerusalema", "Paranoid", "Pata Pata", "Sweet Dreams (Are Made of This)", "Waterloo", "What's Going On", "Zombie"]);
    expect(none.filter((q) => !itself.includes(q.split(" | ")[1]))).toEqual(["Brenda Fassie | Vulindlela", "Mafikizolo | Ndihamba Nawe", "PSY | Gangnam Style"]);
    expect((await mark("is on", NONE, on)).none).toHaveLength(NONE.length);
  });
});

it("was asked about all of them", () => {
  expect(KNOWN).toHaveLength(231);
  expect(Object.keys(ANSWERS).length).toBeGreaterThan(2_600);
});
