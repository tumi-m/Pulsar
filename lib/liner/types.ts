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
  /** The model's name, for people. */
  by: string;
}

export type LinerEvent =
  | { t: "step"; text: string }
  | { t: "notes"; notes: LinerNotes }
  /**
   * done: they came. off: nobody here writes. busy: too many asked for in an
   * hour. unknown: no such record could be found. bare: it was looked at, and
   * there was nothing that could be said for certain. failed: nobody answered.
   */
  | { t: "end"; how: "done" | "off" | "busy" | "unknown" | "bare" | "failed" };
