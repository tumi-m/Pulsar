import type { Release } from "../types";

/**
 * The Selector's conversation, as it goes over the wire. `/api/dig` answers a
 * POST of a `DigAsk` with one `DigEvent` a line, as they happen. Shared by both
 * sides, so nothing here may import anything of the server's.
 */

/** A record by name only: what the page sends about records it holds itself. */
export interface Slim {
  id: string;
  artist: string;
  title: string;
  year?: string;
  genre?: string;
}

/** Letters of base64: a picture of a megabyte and a half. */
export const LARGEST_PICTURE = 2_000_000;

/** What GET /api/dig says the model here can do. */
export interface DigCan {
  on: boolean;
  /** Its name, for people: "DeepSeek V4.1 Flash". */
  name?: string;
  picture?: boolean;
  deep?: boolean;
}

export interface DigMessage {
  role: "user" | "assistant";
  content: string;
  /** The records an answer showed, so "play the second one" means something. */
  records?: Slim[];
}

/** `all`: how many are in it, when that is more than were sent. */
export interface SentCrate {
  name: string;
  records: Slim[];
  all?: number;
}

export interface DigAsk {
  /** Oldest first; the last one is the question. */
  messages: DigMessage[];
  /** A picture to go with the question: base64, no `data:` in front. */
  picture?: string;
  /** Take longer over it, and think first. */
  deep?: boolean;
  /** The record being asked about. */
  about?: Slim & { facts?: string[] };
  /** The crate being asked about, by its name in `crates`. */
  crate?: string;
  playing?: Slim;
  crates?: SentCrate[];
  loved?: Slim[];
  /** Genres and moods they lean towards, 0 to 1. */
  taste?: { genres?: Record<string, number>; moods?: Record<string, number> };
  /** What came in lately, which the server's own shelf may not have yet. */
  fresh?: Slim[];
  /** The day and time where they are: "Tuesday, 11:40 pm". */
  now?: string;
}

/** One record in an answer: in full, or the id of one the page sent. */
export interface DigRecord {
  release?: Release;
  id?: string;
  /** Why this one, in a few words. */
  why?: string;
}

/** Records sent of a crate, and of the one that is being asked about. */
export const IN_CRATE = 40;
export const IN_ASKED_CRATE = 300;

export const DIG_PLACES = ["clips", "mixtapes", "samples", "room", "quests", "crates"] as const;
export type DigPlace = (typeof DIG_PLACES)[number];

/** Something the Selector does in the app. The page does it, and says that it did. */
export type DigAct =
  | { kind: "play"; records: DigRecord[] }
  | { kind: "crate"; name: string; records: DigRecord[] }
  /** Start from the one record, and go on from there (lib/station). */
  | { kind: "station"; records: DigRecord[] }
  | { kind: "open"; place: DigPlace };

export type DigEnd =
  /** It answered. */
  | "answered"
  /** It started to, and was cut off. */
  | "cut"
  /** No model is set up here. */
  | "off"
  /** Too many questions in an hour. */
  | "busy"
  /** Everybody is asking at once, and there was no turn at the model. */
  | "crowded"
  /** The model didn't answer. */
  | "failed";

export type DigEvent =
  /** Something being looked up; sent again under the same id when it is done. */
  | { t: "step"; id: string; text: string; state: "on" | "done" | "none" }
  /** It is thinking, and there is nothing to read yet. */
  | { t: "thinking" }
  /** More of the answer. */
  | { t: "text"; d: string }
  /** What was said so far was said on the way to looking something up. */
  | { t: "aside" }
  | { t: "records"; title?: string; records: DigRecord[]; next?: string[] }
  | { t: "do"; act: DigAct }
  | { t: "end"; how: DigEnd; model?: string; lookups?: number; ms?: number };
