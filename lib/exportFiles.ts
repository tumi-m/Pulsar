/**
 * A crate as a file: a CSV an importer can match, or a plain tracklist.
 *
 * Every importer (TuneMyMusic, Soundiiz and the rest) matches rows as SONGS.
 * The CSV used to hold one row per record with the album's name in the Title
 * column, so an album came back as whichever song happened to share its name,
 * or as nothing. Albums are looked up and written as their songs now.
 */

import { WAIT, within } from "./net";
import type { Release } from "./types";
import { emit } from "./events";
import { DEFAULT_EXPORT, plainTitle, type ExportDepth, type ExportOptions } from "./dsp/shared";

export interface SongRow {
  title: string;
  artist: string;
  album: string;
  /** The record had no tracklist to be found, so this row is the record itself. */
  unresolved?: boolean;
}

const isAlbum = (r: Release) => r.type === "album" || r.type === "ep";
export const hasAlbums = (list: readonly Release[]) => list.some(isAlbum);

/** At most this many tracklist lookups at a time. */
const LANES = 4;

/** The songs of a crate, in crate order. Lookups that fail leave the record as its own row. */
export async function songRows(list: readonly Release[], depth: ExportDepth, signal?: AbortSignal): Promise<SongRow[]> {
  const out: SongRow[][] = list.map(() => []);
  let at = 0;
  const lane = async () => {
    while (at < list.length) {
      const i = at++;
      const r = list[i];
      const title = plainTitle(r);
      const own: SongRow = { title, artist: r.artist, album: isAlbum(r) ? title : "" };
      if (!isAlbum(r)) {
        out[i] = [own];
        continue;
      }
      try {
        const res = await fetch(`/api/album?artist=${encodeURIComponent(r.artist)}&title=${encodeURIComponent(title)}`, { signal: within(WAIT.lookup, signal) });
        const tracks: { title?: string }[] = res.ok ? ((await res.json())?.tracks ?? []) : [];
        const songs = tracks.filter((t) => t.title).map((t) => ({ title: t.title!, artist: r.artist, album: title }));
        out[i] = songs.length ? (depth === "songs" ? songs.slice(0, 1) : songs) : [{ ...own, unresolved: true }];
      } catch (e) {
        if (signal?.aborted) throw e;
        out[i] = [{ ...own, unresolved: true }];
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LANES, list.length) }, lane));
  return out.flat();
}

/**
 * A spreadsheet runs a cell that starts like a formula, and titles come from
 * strangers' catalogues. Only what could do something is held back, by the
 * apostrophe spreadsheets use for it: "=", "+" and "-" are albums.
 */
const RUNS = /^[=+\-@\t\r][\s\S]*[(|!]/;
const cell = (v: string) => `"${(RUNS.test(v ?? "") ? `'${v}` : (v ?? "")).replace(/"/g, '""')}"`;

export function toCsv(rows: readonly SongRow[]): string {
  return ["Title,Artist,Album", ...rows.map((r) => [r.title, r.artist, r.album].map(cell).join(","))].join("\r\n");
}

/** "Artist - Song", one a line: what the paste-a-list importers read. */
export const toText = (rows: readonly SongRow[]): string => rows.map((r) => `${r.artist} - ${r.title}`).join("\n");

/** A name every file system takes. */
export const safeFileName = (name: string): string =>
  name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "").slice(0, 80) || "Pulsar crate";

export function saveFile(filename: string, text: string, type = "text/plain") {
  // The byte-order mark is what makes Excel read "Beyoncé" as "Beyoncé".
  const blob = new Blob([type === "text/csv" ? "\ufeff" + text : text], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  // In the document, and the URL kept alive a moment: Safari and Firefox
  // ignore a click on a detached anchor, and revoking the blob URL in the same
  // tick could cancel the download before it started.
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const songs = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;

/** Save a crate as a CSV of songs. Resolves with what to tell the listener. */
export async function saveSongs(job: { name: string; releases: Release[]; options?: ExportOptions }): Promise<string> {
  if (!job.releases.length) return "There are no records to save.";
  const rows = await songRows(job.releases, (job.options ?? DEFAULT_EXPORT).depth);
  saveFile(`${safeFileName(job.name)}.csv`, toCsv(rows), "text/csv");
  emit("pulsar-export-done", { provider: "csv", count: job.releases.length });
  const missed = rows.filter((r) => r.unresolved).length;
  return missed
    ? `Saved. ${missed} ${missed === 1 ? "album is" : "albums are"} listed by name: the tracklist couldn't be found.`
    : `Saved ${songs(rows.length)} as a CSV.`;
}

/** Copy a crate as "Artist - Song" lines, or save them where the clipboard is shut. */
export async function copySongs(job: { name: string; releases: Release[]; options?: ExportOptions }): Promise<string> {
  const text = songRows(job.releases, (job.options ?? DEFAULT_EXPORT).depth).then(toText);
  try {
    // Handing the clipboard a promise keeps the tap's permission while the
    // tracklists load; writing the text afterwards is refused by Safari.
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]);
    } else await navigator.clipboard.writeText(await text);
    return `Copied ${songs((await text).split("\n").length)}.`;
  } catch {
    saveFile(`${safeFileName(job.name)}.txt`, await text);
    return "Saved the songs as a text file.";
  }
}
