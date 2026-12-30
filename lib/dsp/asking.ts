/**
 * Asking a streaming service about a crate, when the service may be slow, busy
 * or gone.
 *
 * The four services each had a loop of their own, with the same faults in it. A
 * record whose look-up failed was listed as "not found", and Spotify's update,
 * which replaces what is in the playlist, took it out. A service that had gone
 * quiet was asked about every record left, at twenty seconds each, and one that
 * said "come back in an hour" was asked again in ten seconds, record after
 * record. So: no answer is asked about once more, then said to be no answer;
 * a few in a row end it; and a long wait is told to the listener.
 */

import { isLost } from "../net";
import type { Release } from "../types";

/** Nothing more will come of this export or this song: stop, don't go on to the next record. */
export class StopError extends Error {}

/** An HTTP failure with its status: 404 means gone, and 500 doesn't. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
export const isGone = (e: unknown): boolean => e instanceof HttpError && (e.status === 404 || e.status === 410);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A wait longer than this is the listener's to know about, not to sit through. */
const LONGEST_WAIT_S = 30;
const TRIES = 3;
const soon = (s: number) => (s < 90 ? "in a minute" : s < 5_400 ? `in ${Math.ceil(s / 60)} minutes` : `in ${Math.ceil(s / 3_600)} hours`);

/** "Too many requests": wait as long as the service asks, or stop and say when to come back. */
export async function waitAsTold(service: string, res: Response, attempt: number): Promise<void> {
  const asked = Number(res.headers.get("Retry-After")) || 0;
  if (attempt >= TRIES || asked > LONGEST_WAIT_S) {
    throw new StopError(`${service} is getting too many requests from Pulsar. Try again ${asked ? soon(asked) : "in a few minutes"}.`);
  }
  await sleep(Math.max(asked, 2 ** attempt) * 1000);
}

/** A failure in words, whatever the browser called it. */
export const inWords = (e: Error): string => (isLost(e) ? "The connection dropped" : e.message.replace(/\.$/, ""));

const nameOf = (r: Release) => `${r.artist} — ${r.title}`;
const records = (n: number) => `${n} ${n === 1 ? "record" : "records"}`;
function some(names: readonly string[]): string {
  const shown = names.slice(0, 3).join(", ");
  return names.length > 3 ? `${shown} and ${names.length - 3} more` : shown;
}

export interface Matched {
  /** What the service calls the songs, in the crate's order, none twice. */
  ids: string[];
  /** How many records have at least one. */
  found: number;
  /** Records the service hasn't got. */
  unmatched: string[];
  /** Records it gave no answer about, asked twice. */
  unsure: string[];
}

/** This many records in a row without an answer, and the service is gone. */
export const GONE_AFTER = 4;

/**
 * What a service calls each song of a crate. `find` says what went wrong to its
 * second argument when it can't tell, and throws a StopError when there is no
 * point in going on. Throws, too, when there is nothing to make a playlist of.
 */
export async function matchAll(
  service: string,
  releases: readonly Release[],
  find: (r: Release, failed: (e: Error) => void) => Promise<string[]>,
  onProgress?: (done: number, total: number) => void
): Promise<Matched> {
  const got: string[][] = releases.map(() => []);
  const failed = new Map<number, Error>();
  let inARow = 0;
  const ask = async (i: number) => {
    let why: Error | null = null;
    got[i] = await find(releases[i], (e) => (why = e));
    if (got[i].length || !why) {
      failed.delete(i);
      inARow = 0;
    } else {
      failed.set(i, why);
      if (++inARow >= GONE_AFTER) throw new Error(`${service} stopped answering. ${inWords(why)}. Nothing was changed: try again in a moment.`);
    }
  };
  const total = releases.length;
  for (let i = 0; i < total; i++) {
    await ask(i);
    onProgress?.(Math.min(i + 1, total - failed.size), total);
  }
  inARow = 0;
  for (const i of [...failed.keys()]) {
    await ask(i);
    onProgress?.(total - failed.size, total);
  }

  const ids = [...new Set(got.flat())];
  if (!ids.length && failed.size) throw new Error(`Couldn't search ${service}. ${inWords([...failed.values()][0])}. Try again in a moment.`);
  if (!ids.length) throw new Error(`None of the ${records(total)} in this crate could be found on ${service}, so no playlist was created.`);
  if (failed.size) onProgress?.(total, total);
  return {
    ids,
    found: got.filter((g) => g.length).length,
    unmatched: releases.filter((_, i) => !got[i].length && !failed.has(i)).map(nameOf),
    unsure: [...failed.keys()].sort((a, b) => a - b).map((i) => nameOf(releases[i])),
  };
}

/** For a playlist made without the records the service gave no answer about. */
export const unsureNote = (service: string, unsure: readonly string[]): string | undefined =>
  unsure.length ? `${service} didn't answer about ${some(unsure)}. Export again to add ${unsure.length === 1 ? "it" : "them"}.` : undefined;

/** For an update that would have taken them out. */
export const leftAlone = (service: string, unsure: readonly string[]): string =>
  `${service} didn't answer about ${some(unsure)}, so your playlist was left as it was. Try again in a moment.`;

/** The things there are to say, as one note. */
export const notes = (...all: (string | undefined)[]): string | undefined => all.filter(Boolean).join(" ") || undefined;
