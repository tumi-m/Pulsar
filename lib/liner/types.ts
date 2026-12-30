import type { Release } from "../types";

/** The back of the sleeve. Shared by both sides, so nothing here may import anything of the server's. */

export interface LinerNotes {
  /** How well whoever wrote it knows the record. */
  knows: "record" | "artist" | "neither";
  paragraphs: string[];
  /** Songs worth sitting up for, by the title in the track list. */
  listen: { song: string; line: string }[];
  /** What to file next to it. */
  next: { release: Release; why: string }[];
  /** What it was written from: "the track list", "the cover". */
  from: string[];
  /** The model's name, for people. Empty when nobody wrote it: see `plain`. */
  by: string;
  /** The article it had to go on. */
  article?: { title: string; url: string };
  /** Somebody who should have been asked didn't answer: good for now, and not for keeping. */
  partial?: true;
  /** Nobody wrote this one. It has what is certain: its songs, and what it is filed next to. */
  plain?: { songs: { title: string; ms: number }[]; quote?: string };
}

export type LinerEvent =
  | { t: "step"; text: string }
  | { t: "notes"; notes: LinerNotes }
  /**
   * Anything but done and unknown may come after a plain back (LinerNotes.plain).
   * done: they came. off: nobody here writes. busy: too many asked for in an
   * hour. unknown: no such record could be found. bare: it was looked at, and
   * there was nothing that could be said for certain. failed: nobody answered.
   */
  | { t: "end"; how: "done" | "off" | "busy" | "unknown" | "bare" | "failed" };
