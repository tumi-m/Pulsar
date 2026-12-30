#!/usr/bin/env tsx
/**
 * Pulsar — what the catalogues say about records everybody knows.
 *
 * Whether Pulsar finds the right one can't be told from made-up answers: Apple's
 * first hit for a famous song may be a karaoke band's. This asks for real, and
 * prints what came back, a line to a question. It changes nothing.
 *
 *   npm run known             the known answers (test/known/list.ts); "1/3" for a third of them
 *   npm run known -- shop     every record in the shop: when it came out, says who
 *   npm run known -- samples  every hand-checked sample: does MusicBrainz know it
 *   npm run known -- sources  and when the songs they took from came out
 *   npm run known -- songs    every known song: which records MusicBrainz has it on
 *   npm run known -- --keep <log> <file>   the lines of a log, for test/known
 */

import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { CATALOG } from "../lib/catalog";
import { albumsWith } from "../lib/lookup/home";
import { songsQuery } from "../lib/lookup/samples";
import { creditName, musicbrainz, quoted } from "../lib/musicbrainz";
import { SAMPLE_CATALOG } from "../lib/samples-catalog";
import { sameArtist, sameSong } from "../lib/samples-match";
import { KNOWN as ALL, SONGS } from "../test/known/list";

const MARK = "KNOWN ";
type Row = Record<string, unknown>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (q: string, a: unknown) => console.log(MARK + JSON.stringify([q, a]));

/** One at a time, `gap` apart, and longer after a refusal. */
function patient(gap: number, refused: (r: Response, body: Row) => boolean) {
  let next = 0;
  return async (url: string): Promise<Row | null> => {
    for (let tries = 0; tries < 5; tries++) {
      const at = Math.max(next, Date.now());
      next = at + gap;
      await wait(at - Date.now());
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { Accept: "application/json" } }).catch(() => null);
      const body = (await res?.json().catch(() => null)) as Row | null;
      if (res?.ok && body && !refused(res, body)) return body;
      next = Math.max(next, Date.now() + 15_000 * (tries + 1));
    }
    return null;
  };
}
// Apple lets one address search about twenty times a minute.
const apple = patient(3_100, () => false);
const deezer = patient(120, (_, b) => (b.error as { code?: number } | undefined)?.code === 4);

/** MusicBrainz refuses whoever shares an address with somebody busy; the question is put again until it is answered. */
async function book(path: string): Promise<Row | null> {
  for (let tries = 0; tries < 6; tries++) {
    const got = await musicbrainz<Row>(path, Date.now() + 60_000).catch(() => null);
    if (got) return got;
    await wait(5_000 * (tries + 1));
  }
  return null;
}

const few = (rows: unknown, keys: string[]) => (Array.isArray(rows) ? (rows as Row[]).map((r) => Object.fromEntries(keys.filter((k) => r[k] != null && r[k] !== "").map((k) => [k, r[k]]))) : null);
const APPLE = ["artistName", "collectionArtistName", "trackName", "collectionName", "collectionId", "trackId", "trackCount", "releaseDate", "primaryGenreName"];
/** What a search comes back with, less the addresses: only whether there is one. */
const appleRows = (b: Row | null) => few(b?.results, APPLE)?.map((r, i) => ({ ...r, releaseDate: String(r.releaseDate ?? "").slice(0, 10), heard: Boolean((b!.results as Row[])[i].previewUrl) })) ?? null;
const deezerRows = (b: Row | null) =>
  Array.isArray(b?.data)
    ? (b.data as Row[]).map((r) => ({ ...few([r], ["id", "title", "record_type", "nb_tracks", "rank"])![0], id: r.id, artist: (r.artist as Row | undefined)?.name, album: (r.album as Row | undefined)?.title, heard: Boolean(r.preview) }))
    : null;

/** `part`: one of so many, "2/3". Apple's limit is by address, and several machines have several. */
async function known(part = "1/1") {
  const q = encodeURIComponent;
  const [mine, parts] = part.split("/").map(Number);
  const KNOWN = ALL.filter((_, i) => i % parts === mine - 1);
  await Promise.all([
    (async () => {
      for (const { artist, title } of KNOWN) {
        const both = q(`${artist} ${title}`);
        say(`apple song ${artist} | ${title}`, appleRows(await apple(`https://itunes.apple.com/search?term=${both}&entity=song&limit=25`)));
        say(`apple album ${artist} | ${title}`, appleRows(await apple(`https://itunes.apple.com/search?term=${both}&entity=album&limit=25`)));
        say(`apple on ${title}`, appleRows(await apple(`https://itunes.apple.com/search?term=${q(title)}&attribute=albumTerm&entity=song&limit=25`)));
      }
    })(),
    (async () => {
      const inside = (s: string) => s.replace(/"/g, " ");
      for (const { artist, title } of KNOWN) {
        const both = q(`${artist} ${title}`);
        say(`deezer song ${artist} | ${title}`, deezerRows(await deezer(`https://api.deezer.com/search?q=${both}&limit=25`)));
        say(`deezer named ${artist} | ${title}`, deezerRows(await deezer(`https://api.deezer.com/search?q=${q(`artist:"${inside(artist)}" track:"${inside(title)}"`)}&limit=25`)));
        const albums = deezerRows(await deezer(`https://api.deezer.com/search/album?q=${both}&limit=25`));
        say(`deezer album ${artist} | ${title}`, albums);
        // A search doesn't say when: the likeliest few are asked about.
        for (const a of (albums ?? []).slice(0, 6)) {
          const d = await deezer(`https://api.deezer.com/album/${a.id}`);
          say(`deezer is ${a.id}`, d && { ...few([d], ["id", "title", "record_type", "nb_tracks", "release_date", "label"])![0], artist: (d.artist as Row | undefined)?.name });
        }
      }
    })(),
    (async () => {
      for (const { artist, title } of KNOWN) say(`mb album ${artist} | ${title}`, await groups(artist, title));
    })(),
  ]);
}

async function groups(artist: string, title: string) {
  const got = await book(`release-group?query=${encodeURIComponent(`releasegroup:${quoted(title)} AND artist:${quoted(artist)}`)}&fmt=json&limit=15`);
  return Array.isArray(got?.["release-groups"])
    ? (got["release-groups"] as Row[]).map((g) => ({ artist: creditName(g["artist-credit"]), title: g.title, first: g["first-release-date"], type: g["primary-type"], also: g["secondary-types"], score: g.score, releases: g.count }))
    : null;
}

async function shop() {
  for (const r of CATALOG) say(`shop ${r.artist} | ${r.title}`, { date: r.release_date, type: r.type, label: r.label, genre: r.genre, mb: await groups(r.artist, r.title) });
}

async function samples() {
  const songs = new Map(SAMPLE_CATALOG.map((s) => [`${s.artist} | ${s.title}`, s]));
  for (const [name, s] of songs) {
    const found = await book(`recording/?query=${encodeURIComponent(songsQuery([s]))}&fmt=json&limit=100`);
    const same = ((found?.recordings ?? []) as Row[]).filter((x) => sameSong(String(x.title ?? ""), s.title) && sameArtist(creditName(x["artist-credit"]) ?? "", s.artist));
    const first = same.map((x) => String(x["first-release-date"] ?? "")).filter(Boolean).sort()[0] ?? null;
    const from: unknown[] = [];
    for (const x of [...same].sort((a, b) => ((b.releases as unknown[])?.length ?? 0) - ((a.releases as unknown[])?.length ?? 0)).slice(0, 4)) {
      const d = await book(`recording/${x.id}?inc=recording-rels+work-rels+artist-credits&fmt=json`);
      for (const rel of (d?.relations ?? []) as Row[]) {
        const to = rel.recording as Row | undefined;
        if (/sampl/i.test(String(rel.type)) && rel.direction !== "backward" && to) from.push([creditName(to["artist-credit"]), to.title, to["first-release-date"]]);
      }
    }
    say(`sample ${name}`, { answered: Boolean(found), first, from });
  }
}

/** When the songs that were sampled came out: the years in the list are somebody's word. */
async function sources() {
  const from = new Map(SAMPLE_CATALOG.map((s) => [`${s.sourceArtist} | ${s.sourceTitle}`, s]));
  for (const [name, s] of from) {
    const found = await book(`recording/?query=${encodeURIComponent(`artist:${quoted(s.sourceArtist)} AND recording:${quoted(s.sourceTitle)}`)}&fmt=json&limit=100`);
    const same = ((found?.recordings ?? []) as Row[]).filter((x) => sameSong(String(x.title ?? ""), s.sourceTitle) && sameArtist(creditName(x["artist-credit"]) ?? "", s.sourceArtist));
    const days = same.map((x) => String(x["first-release-date"] ?? "")).filter(Boolean).sort();
    say(`source ${name}`, { answered: Boolean(found), ours: s.sourceYear, days: days.slice(0, 6), many: same.length });
  }
}

async function songs() {
  for (const { artist, title } of SONGS) {
    const got = await book(`recording/?query=${encodeURIComponent(albumsWith(artist, title))}&fmt=json&limit=100`);
    say(
      `mb song ${artist} | ${title}`,
      Array.isArray(got?.recordings)
        ? (got.recordings as Row[]).map((r) => ({
            ...few([r], ["title", "first-release-date", "video"])![0],
            artist: creditName(r["artist-credit"]),
            on: ((r.releases ?? []) as Row[]).map((x) => {
              const g = (x["release-group"] ?? {}) as Row;
              // A tuple, for there are thousands: the group, its name, its kinds, whose, when, how many songs, official or not.
              return [g.id, g.title ?? x.title, g["primary-type"] ?? "", ((g["secondary-types"] ?? []) as string[]).join("+"), creditName(x["artist-credit"]) ?? "", x.date ?? "", x["track-count"] ?? 0, x.status ?? ""];
            }),
          }))
        : null
    );
  }
}

/** The lines of a log, squeezed, for the tests to read. */
function keep(log: string, file: string) {
  const all: Record<string, unknown> = {};
  for (const l of readFileSync(log, "utf8").split("\n")) {
    const at = l.indexOf(MARK + "[");
    if (at < 0) continue;
    const [q, a] = JSON.parse(l.slice(at + MARK.length)) as [string, unknown];
    all[q] = a;
  }
  writeFileSync(file, gzipSync(JSON.stringify(all), { level: 9 }));
  console.log(`${Object.keys(all).length} answers, ${Object.values(all).filter((a) => a === null).length} of them none.`);
}

const [what = "", log, file] = process.argv.slice(2);
if (what === "--keep") keep(log, file);
else void ({ shop, samples, sources, songs }[what] ?? (() => known(what || undefined)))().then(() => process.exit(0));
