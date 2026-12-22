import type { Slim } from "../dig/types";
import type { Release } from "../types";

/**
 * A station: one record to start from, and then whatever ought to come next,
 * a handful at a time, for as long as anybody is listening. Shared by both
 * sides, so nothing here may import anything of the server's.
 */

/** What became of a song that was played. */
export type Fate = "heard" | "skipped" | "loved";

export interface StationAsk {
  seed: Omit<Slim, "id">;
  /** What it has played, oldest first, the seed left out. */
  played: { artist: string; title: string; how: Fate }[];
  /** Songs still to come, which nobody has heard yet. */
  coming: { artist: string; title: string }[];
  taste?: { genres?: Record<string, number>; moods?: Record<string, number> };
  /** The day and time where they are. */
  now?: string;
}

export interface StationSong {
  release: Release;
  /** What it has to do with the one before it, in a few words. */
  why?: string;
}

export interface StationReply {
  songs: StationSong[];
  /** Who chose them: the model, or the shelf's own filing when there is no model to ask. */
  by: "model" | "shelf";
}

export const HANDFUL = 8;
