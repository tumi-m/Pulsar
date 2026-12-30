import type { TalkTool } from "../ai/converse";
import type { ToolParse } from "../ai/ollama";
import { unprintable } from "../ai/printable";
import { namedRecord } from "../clips/feed";
import { printed } from "../liner/book";
import { EDITION, pick } from "../identity";
import { discography } from "../lookup/artist";
import { tracklist } from "../lookup/album";
import { articleOn } from "../lookup/article";
import { namedOutside, wordsOutside } from "../lookup/records";
import { sampleLinks, sampleLinksOf, type Links } from "../lookup/samples";
import { ROLE_SAID } from "../sample-ref";
import { searchReleases } from "../supabase";
import type { Release } from "../types";
import { isPlace, line } from "./ask";
import { flat, type Numbers } from "./shop";
import { DIG_PLACES, type DigEvent, type DigPlace, type DigRecord } from "./types";

/**
 * What the Selector can look up, and what it can do. The arguments are the
 * model's own writing, so each tool reads them itself and says what is wrong
 * in words the model can act on. Whatever a look-up finds gets a number, and
 * only a record with a number can be shown, played or kept.
 *
 * Nothing here deletes, buys or sends. The page does what it is asked to and
 * says so, and everything it does can be undone there.
 */

const MOST = 24;
/** Letters of an article: the story of a record, and room left to answer in. */
const READ = 7_000;

const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const ok = <T>(value: T): ToolParse<T> => ({ ok: true, value });
const no = (error: string): ToolParse<never> => ({ ok: false, error });
/** Infers T from parse, so run gets a typed value. */
const tool = <T>(t: TalkTool<T>): TalkTool<T> => t;

/** Numbers however they were written: 12, "12", [12, 14], "12, 14", [{ number: 12 }]. */
function numbersIn(v: unknown): number[] {
  const all = typeof v === "string" ? v.split(/[^\d]+/) : Array.isArray(v) ? v.map((x) => (typeof x === "object" && x !== null ? (obj(x).number ?? obj(x).n) : x)) : [v];
  return [...new Set(all.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, MOST);
}

/** Words of the model's that are kept on the page beside a record. */
const printable = (v: unknown, max: number) => {
  const said = line(v, max);
  return unprintable(said) ? "" : said;
};
const yearOf = (r: Release) => (r.release_date.startsWith("1900") ? "" : r.release_date.slice(0, 4));
const row = (n: number, r: Release) => [n, flat(line(r.artist, 120)), flat(line(r.title, 160)), yearOf(r), flat(line(r.genre, 40))].join("|").replace(/\|+$/, "");

/** Waiting on MusicBrainz, which takes one question a second: for one turn, and for the whole answer. */
const TRACE_MS = 7_000;
const TRACING_MS = 11_000;
const TRACING_DEEP_MS = 32_000;

type Song = { artist: string; title: string };

/** Songs traced in one turn are looked up together, and all of them inside one clock. */
function tracer(allMs: number): (song: Song) => Promise<Links> {
  let left = allMs;
  let songs: Song[] = [];
  let going: Promise<Links[]> | null = null;
  const go = async () => {
    // Every look-up of a turn starts before any is waited for, so they are all here.
    await Promise.resolve();
    const [now, from] = [songs, Date.now()];
    [songs, going] = [[], null];
    const ms = Math.min(TRACE_MS, left);
    const got = now.length === 1 && ms === TRACE_MS ? [await sampleLinks(now[0].artist, now[0].title)] : await sampleLinksOf(now, from + ms);
    left = Math.max(0, left - (Date.now() - from));
    return got;
  };
  return (song) => {
    const i = songs.push(song) - 1;
    return (going ??= go()).then((all) => all[i]);
  };
}

export function digTools(numbers: Numbers, tell: (e: DigEvent) => void, deep = false) {
  const trace = tracer(deep ? TRACING_DEEP_MS : TRACING_MS);
  /** The records behind some numbers, and the numbers that have none. */
  const take = (wanted: number[]): { records: DigRecord[]; missing: number[] } => {
    const missing: number[] = [];
    const records = wanted.flatMap((n) => numbers.record(n) ?? (missing.push(n), []));
    return { records, missing };
  };
  const unknown = (missing: number[]) => (missing.length ? { missing, note: "Those numbers belong to no record. Use the numbers you were given." } : {});
  const anything = (r: unknown) => !("error" in obj(r)) && (obj(r).found as number | undefined) !== 0;
  const given = (r: unknown) => (obj(r).count as number) > 0;

  const recordNumbers = { type: "array", items: { type: "integer" }, description: "Record numbers, in order." };

  return [
    tool({
      name: "show_records",
      description: "Put records on the counter for them to see, in the same turn as your answer. Best first, each with its own reason.",
      parameters: {
        type: "object",
        required: ["records"],
        properties: {
          title: { type: "string", description: "What this set is, in two to five words, like a label on a tape." },
          records: {
            type: "array",
            items: { type: "object", required: ["number", "why"], properties: { number: { type: "integer" }, why: { type: "string", description: "Eight words or fewer about this record." } } },
          },
          next: { type: "array", items: { type: "string" }, description: "Up to three short things they might say next, in their voice." },
        },
      },
      closing: true,
      found: given,
      parse: (v: unknown) => {
        const list = Array.isArray(obj(v).records) ? (obj(v).records as unknown[]) : [obj(v).records];
        const picks = numbersIn(list).map((number) => ({ number, why: printable(obj(list.find((x) => Number(obj(x).number ?? obj(x).n) === number)).why, 120) }));
        if (!picks.length) return no("records needs at least one record number.");
        const next = (Array.isArray(obj(v).next) ? (obj(v).next as unknown[]) : []).map((x) => printable(x, 60)).filter(Boolean).slice(0, 3);
        return ok({ title: printable(obj(v).title, 60), picks, next });
      },
      run: ({ title, picks, next }) => {
        const { missing } = take(picks.map((p) => p.number));
        const records = picks.flatMap(({ number, why }) => {
          const r = numbers.record(number);
          return r ? [{ ...r, ...(why ? { why } : {}) }] : [];
        });
        if (records.length) tell({ t: "records", ...(title ? { title } : {}), records, ...(next.length ? { next } : {}) });
        return { count: records.length, ...unknown(missing), ...(records.length ? { now: "They can see them. If you haven't answered in words yet, do it now, in two or three sentences." } : {}) };
      },
    }),
    tool({
      name: "play_records",
      description: "Play records for them now, one after another. Only when they asked to hear something.",
      parameters: { type: "object", required: ["records"], properties: { records: recordNumbers } },
      closing: true,
      found: given,
      parse: (v: unknown) => {
        const n = numbersIn(obj(v).records);
        return n.length ? ok(n) : no("records needs at least one record number.");
      },
      run: (wanted) => {
        const { records, missing } = take(wanted);
        if (records.length) tell({ t: "do", act: { kind: "play", records } });
        return { count: records.length, ...unknown(missing) };
      },
    }),
    tool({
      name: "make_crate",
      description: "Make a new crate (a playlist they keep, and can export to Spotify, Apple Music or YouTube) with these records in this order. Only when they asked for a tape, a playlist, a crate, or a set put in order.",
      parameters: { type: "object", required: ["name", "records"], properties: { name: { type: "string", description: "Two to five words. A name somebody would write on a tape." }, records: recordNumbers } },
      closing: true,
      found: given,
      parse: (v: unknown) => {
        const records = numbersIn(obj(v).records);
        return records.length ? ok({ name: line(obj(v).name, 60) || "From the Selector", records }) : no("records needs at least one record number.");
      },
      run: ({ name, records: wanted }) => {
        const { records, missing } = take(wanted);
        if (records.length) tell({ t: "do", act: { kind: "crate", name, records } });
        return { count: records.length, ...unknown(missing) };
      },
    }),
    tool({
      name: "start_station",
      description: "Start a station from one record: it plays, and songs that follow on from it keep coming until they stop it. Only when they asked for a station, a radio, or for something to be put on and left on.",
      parameters: { type: "object", required: ["record"], properties: { record: { type: "integer", description: "The number of the record to start from." } } },
      closing: true,
      found: given,
      parse: (v: unknown) => {
        const n = numbersIn(obj(v).record ?? obj(v).records ?? obj(v).number);
        return n.length ? ok(n.slice(0, 1)) : no("record needs a record number.");
      },
      run: (wanted) => {
        const { records, missing } = take(wanted);
        if (records.length) tell({ t: "do", act: { kind: "station", records } });
        return { count: records.length, ...unknown(missing) };
      },
    }),
    tool({
      name: "open_page",
      description: "Take them to a part of Pulsar. clips: a full-screen feed of short clips. mixtapes: Pulsar's own tapes. samples: the page of who sampled whom. room: the listening room, where the music is drawn in 3D and 4D. quests: listening quests. crates: their own crates.",
      parameters: { type: "object", required: ["place"], properties: { place: { type: "string", enum: [...DIG_PLACES] } } },
      closing: true,
      found: given,
      parse: (v): ToolParse<DigPlace> => {
        const place = line(obj(v).place, 20).toLowerCase();
        return isPlace(place) ? ok(place) : no(`place is one of ${DIG_PLACES.join(", ")}.`);
      },
      run: (place) => {
        tell({ t: "do", act: { kind: "open", place } });
        return { count: 1 };
      },
    }),

    tool({
      name: "find_records",
      description: "Find records or songs that aren't in the shop. Give `names` when you know what they are called (up to 24 at once: a photo of a shelf, a playlist), or `search` for a few words. Returns number|artist|title|year|genre.",
      parameters: {
        type: "object",
        properties: {
          names: { type: "array", items: { type: "object", required: ["artist", "title"], properties: { artist: { type: "string" }, title: { type: "string" } } } },
          search: { type: "string", description: "A few words: a name, a label, a scene." },
        },
      },
      doing: ({ names, search }) => (names.length === 1 ? `Looking for ${names[0].title} by ${names[0].artist}` : names.length ? `Looking for ${names.length} records` : `Looking further for “${search}”`),
      found: anything,
      parse: (v: unknown) => {
        const names = (Array.isArray(obj(v).names) ? (obj(v).names as unknown[]) : [])
          .slice(0, MOST)
          .map((x) => ({ artist: line(obj(x).artist, 120), title: line(obj(x).title, 160) }))
          .filter((x) => x.artist && x.title);
        const search = line(obj(v).search, 100);
        return names.length || search ? ok({ names, search }) : no("Give names (artist and title of each), or search.");
      },
      run: async ({ names, search }) => {
        const lost: string[] = [];
        /** Nobody would say. Told apart, or it tells them there is no such record. */
        const unasked: string[] = [];
        const found: string[] = [];
        await Promise.all(
          names.map(async ({ artist, title }) => {
            const has = numbers.of(artist, title);
            if (has !== undefined) return void found.push(`${has}|${artist}|${title}`);
            // The archive answers with whatever has the words in it, and that may be another record of theirs.
            const ours = pick(await searchReleases(`${artist} ${title}`, 10).catch(() => []), { artist, title }, (x) => x, EDITION);
            const r = ours ?? (await namedOutside(artist, title, names.length <= 6).catch(() => undefined));
            if (r === undefined) unasked.push(`${title} by ${artist}`);
            else if (r) found.push(row(numbers.add(r), r));
            else lost.push(`${title} by ${artist}`);
          })
        );
        let silent = false;
        if (search) {
          const [ours, others] = await Promise.all([searchReleases(search, 12).catch(() => []), wordsOutside(search)]);
          silent = others === null;
          for (const r of [...ours, ...(others ?? [])].slice(0, 20)) found.push(row(numbers.add(r), r));
        }
        return { found: found.length, records: [...new Set(found)], ...(lost.length ? { not_found: lost } : {}), ...(unasked.length ? { could_not_look_up: unasked } : {}), ...(silent ? { note: "The search outside the shop didn't answer, so this is only Pulsar's own archive." } : {}) };
      },
    }),
    tool({
      name: "artist_records",
      description: "Everything an artist has out, newest first, and the artists their listeners also play. Returns number|artist|title|year.",
      parameters: { type: "object", required: ["artist"], properties: { artist: { type: "string" } } },
      doing: (artist) => `Going through ${artist}’s records`,
      found: anything,
      parse: (v: unknown) => {
        const artist = line(obj(v).artist, 120);
        return artist ? ok(artist) : no("artist is needed.");
      },
      run: async (artist) => {
        const got = await discography(artist, true).catch(() => null);
        if (!got) return { error: "That look-up didn't answer. Go by what you know, and say so if you aren't sure." };
        if (!got.artist) return { found: 0, note: "Nobody by that name was found." };
        const albumsFirst = [...got.releases.filter((r) => r.type !== "single"), ...got.releases.filter((r) => r.type === "single")].slice(0, 40);
        return { artist: got.artist, found: got.releases.length, records: albumsFirst.map((r) => row(numbers.add(r), r)), ...(got.near?.length ? { near: got.near } : {}) };
      },
    }),
    tool({
      name: "album_songs",
      description: "The songs on an album, in order. Returns number|song|length: a song can be shown or played by its number.",
      parameters: { type: "object", required: ["artist", "title"], properties: { artist: { type: "string" }, title: { type: "string" } } },
      doing: ({ title }) => `Reading the back of ${title}`,
      found: anything,
      parse: (v: unknown) => {
        const artist = line(obj(v).artist, 120);
        const title = line(obj(v).title, 160);
        return artist && title ? ok({ artist, title }) : no("artist and title are needed.");
      },
      run: async ({ artist, title }) => {
        const got = await tracklist(artist, title).catch(() => undefined);
        if (got === undefined) return { error: "That look-up didn't answer. Go by what you know, and say so if you aren't sure." };
        if (!got) return { found: 0, note: "No track list was found for that." };
        const year = got.releaseDate?.slice(0, 4);
        const songs = got.tracks.slice(0, 40).map((t) => `${numbers.add(namedRecord(artist, t.title, year))}|${line(t.title, 160)}|${Math.floor(t.durationMs / 60_000)}:${String(Math.floor(t.durationMs / 1000) % 60).padStart(2, "0")}`);
        return { found: songs.length, ...(year ? { year } : {}), songs };
      },
    }),
    tool({
      name: "read_about",
      description: "What is known about one record or song: how, when and where it was made, who played on it, what happened to it. From its encyclopedia article and Pulsar's own liner notes.",
      parameters: { type: "object", required: ["artist", "title"], properties: { artist: { type: "string" }, title: { type: "string" }, song: { type: "boolean", description: "True for a song, left out for an album." } } },
      doing: ({ title }) => `Reading up on ${title}`,
      found: anything,
      parse: (v: unknown) => {
        const artist = line(obj(v).artist, 120);
        const title = line(obj(v).title, 160);
        return artist && title ? ok({ artist, title, song: obj(v).song === true }) : no("artist and title are needed.");
      },
      run: async ({ artist, title, song }) => {
        const [article, sleeve] = await Promise.all([articleOn({ artist, title, song }).catch(() => undefined), song ? null : printed(artist, title).catch(() => null)]);
        if (article === undefined && !sleeve) return { error: "The encyclopedia didn't answer. Say only what you are sure of, and that you couldn't look it up." };
        if (!article && !sleeve) return { found: 0, note: "Nothing was found to read. Say only what you are sure of." };
        return { found: 1, ...(sleeve ? { liner_notes: sleeve.paragraphs.join("\n") } : {}), ...(article ? { article: article.text.slice(0, READ) } : {}) };
      },
    }),
    tool({
      name: "find_samples",
      description: "What a song samples, covers or remixes, and what sampled, covered or remixed it, from Pulsar's book and MusicBrainz. For songs that aren't in THE SAMPLE BOOK. An empty answer means nobody has written it down, not that there is none.",
      parameters: { type: "object", required: ["artist", "title"], properties: { artist: { type: "string" }, title: { type: "string", description: "A song, not an album." } } },
      doing: ({ title }) => `Tracing the samples in ${title}`,
      found: anything,
      parse: (v: unknown) => {
        const artist = line(obj(v).artist, 120);
        const title = line(obj(v).title, 160);
        return artist && title ? ok({ artist, title }) : no("artist and title are needed.");
      },
      run: async ({ artist, title }) => {
        const { samples, whole } = await trace({ artist, title });
        return {
          found: samples.length,
          links: samples.slice(0, 30).map((s) => {
            const r = namedRecord(s.artist ?? "Unknown", s.title, s.year);
            return `${ROLE_SAID[s.role]} ${row(numbers.add(r), r)}${s.partial ? " (replayed)" : ""}`;
          }),
          ...(whole ? {} : { note: "There wasn't time to look all of this up, and asking again won't help. Go by what is here." }),
        };
      },
    }),
  ];
}
