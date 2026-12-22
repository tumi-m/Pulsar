/**
 * The play queue: what next and previous mean (docs/redesign.md §5.1–5.2).
 *
 * Pure and synchronous. PlayerProvider holds a `Queue`, the history and the
 * forward stack in refs and asks this module what a press does; nothing here
 * touches the audio element, React or the network, so every rule is unit-tested
 * (test/queue.test.ts).
 *
 * A queue is a SNAPSHOT taken at the press: `items` is the caller's array,
 * referenced and never mutated or copied, so closing the surface, changing a
 * filter or editing a crate afterwards leaves what is playing alone.
 */

import type { Release } from "./types";

export type QueueSource =
  | "grid"
  | "search"
  | "album"
  | "crate"
  | "favorites"
  | "selector"
  | "samples"
  | "quest"
  | "discography"
  | "clips"
  | "playlist"
  | "station"
  | "single";

export type PlayMode = "loop" | "cont";

export interface QueueInit {
  /** LCD/menu label, e.g. "LATEST", "SUMMER CRATE", "SELECTOR". */
  source: QueueSource;
  label: string;
  /** Snapshot reference, never mutated. */
  items: readonly Release[];
  /** Known preview URLs (album tracks); `null` = no preview, skipped by next/previous. */
  urls?: readonly (string | null)[];
  /** One level only: where the list continues once this one runs out (album → grid). */
  parent?: { source: QueueSource; label: string; items: readonly Release[]; index: number };
  /** Set by "Play all" keys; otherwise the mode is kept. */
  mode?: PlayMode;
}

export interface QueueInfo {
  source: QueueSource;
  label: string;
  /** 1-based cursor, for `CRATE 03/12`. */
  pos: number;
  len: number;
  canNext: boolean;
  canPrev: boolean;
  /** What ⏭ plays, when that is known ahead (null in a taste-pool shuffle). */
  upNext: Release | null;
}

/** A queue in play: the snapshot plus its cursor and shuffle order. */
export interface Queue {
  readonly source: QueueSource;
  readonly label: string;
  readonly items: readonly Release[];
  readonly urls?: readonly (string | null)[];
  readonly parent?: QueueInit["parent"];
  /** The cursor: index of the current item in `items`. */
  readonly index: number;
  /** Shuffle order of a bounded source (indices into items, current first); null otherwise. */
  readonly order: readonly number[] | null;
  /** The cursor's position in `order`. */
  readonly orderPos: number;
}

/** One started item, as history and the forward stack keep it. */
export interface Entry {
  release: Release;
  /** The preview URL it played from, when known, so going back needs no lookup. */
  url: string | null;
  /** The record it counts for on the quest bus (see PlayerProvider's PendingListen). */
  record: Release | null;
  /**
   * The queue it played in, cursor on it. Going back to it (or forward again)
   * puts this queue back: the record may be in no list the current queue has —
   * a taste-pool pick outside a filtered grid, a crate record after a grid tap.
   */
  queue?: Queue | null;
}

/** Sources with an end: shuffle walks a fixed permutation of them. Clips aren't one: the feed on screen is the order. */
export const BOUNDED_SOURCES: ReadonlySet<QueueSource> = new Set<QueueSource>([
  "album",
  "crate",
  "favorites",
  "selector",
  "samples",
  "quest",
  "discography",
  "playlist",
  "station",
]);

/** History keeps this many started items, from any source. */
export const HISTORY_MAX = 50;
/** Previous restarts the track once it has played longer than this (seconds). */
export const RESTART_AFTER_S = 3;
/** A next/previous that lands on a record with no preview keeps going at most this many times in a row. */
export const MAX_AUTO_SKIPS = 3;
/** Pause before an auto-skip continues, so the note can be read. */
export const AUTO_SKIP_DELAY_MS = 400;
/** The label a lone `play(r)` gets: a 30 s preview with nothing around it. */
export const SINGLE_LABEL = "PREVIEW";

export const isBounded = (s: QueueSource) => BOUNDED_SOURCES.has(s);

/** The record id a display belongs to: `${albumId}#${n}` → albumId. */
export const baseId = (id: string) => {
  const i = id.indexOf("#");
  return i === -1 ? id : id.slice(0, i);
};

export const isTrackDisplay = (r: Release) => r.id.includes("#");

export function indexOfId(items: readonly Release[], id: string): number {
  for (let i = 0; i < items.length; i++) if (items[i].id === id) return i;
  return -1;
}

/**
 * A fixed shuffle order of `len` items with `first` at the front: Fisher–Yates
 * over the rest. `rng` is injectable so the order is testable.
 */
export function permutation(len: number, first: number, rng: () => number = Math.random): number[] {
  const rest: number[] = [];
  for (let i = 0; i < len; i++) if (i !== first) rest.push(i);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return first >= 0 && first < len ? [first, ...rest] : rest;
}

const clampIndex = (i: number, len: number) => (len ? Math.max(0, Math.min(len - 1, Math.floor(i) || 0)) : 0);

/** Start a queue at `index`. With shuffle on, a bounded source gets its permutation now. */
export function makeQueue(
  init: QueueInit,
  index: number,
  shuffle: boolean,
  rng: () => number = Math.random
): Queue {
  const i = clampIndex(index, init.items.length);
  const q: Queue = {
    source: init.source,
    label: init.label,
    items: init.items,
    urls: init.urls,
    parent: init.parent,
    index: i,
    order: null,
    orderPos: 0,
  };
  return withShuffle(q, shuffle, rng);
}

/** Shuffle turned on (a fresh permutation, current first) or off (resume the list at the cursor). */
export function withShuffle(q: Queue, shuffle: boolean, rng: () => number = Math.random): Queue {
  // A station was put in order as it went along: shuffling it would undo that.
  if (shuffle && isBounded(q.source) && q.source !== "station") {
    return { ...q, order: permutation(q.items.length, q.index, rng), orderPos: 0 };
  }
  return q.order ? { ...q, order: null, orderPos: 0 } : q;
}

/**
 * The queue to install when history or the forward stack hands `e` back: the
 * one it played in, so the LCD label and position are right again and, with
 * shuffle switched off later, the list resumes at its cursor (§5.9). Its
 * permutation is kept when shuffle is still on; a bounded queue saved with
 * shuffle off gets one now, starting from the entry. An entry saved without a
 * queue falls back to `current` with the cursor moved onto it, else a single.
 */
export function restoreQueue(e: Entry, current: Queue | null, shuffle: boolean): Queue {
  const saved = e.queue;
  if (saved && saved.items[saved.index]?.id === e.release.id) {
    return shuffle && saved.order ? saved : withShuffle(saved, shuffle);
  }
  const i = current ? indexOfId(current.items, e.release.id) : -1;
  if (current && i >= 0) return moveTo(current, i);
  return makeQueue({ source: "single", label: SINGLE_LABEL, items: [e.release] }, 0, shuffle);
}

/** Move the cursor, keeping the shuffle position in step with it. */
export function moveTo(q: Queue, index: number): Queue {
  const pos = q.order ? q.order.indexOf(index) : -1;
  return { ...q, index, orderPos: pos >= 0 ? pos : q.orderPos };
}

/** The known URL at `i`: a string, `null` for "no preview", `undefined` for "look it up". */
export function urlAt(q: Queue, i: number): string | null | undefined {
  return q.urls ? q.urls[i] : undefined;
}

/** Album tracks whose URL is known to be missing are never landed on by next/previous. */
export const playable = (q: Queue, i: number) => urlAt(q, i) !== null;

function listNext(q: Queue): number {
  for (let i = q.index + 1; i < q.items.length; i++) if (playable(q, i)) return i;
  return -1;
}

function listPrev(q: Queue): number {
  for (let i = Math.min(q.index, q.items.length) - 1; i >= 0; i--) if (playable(q, i)) return i;
  return -1;
}

function orderNext(q: Queue): number {
  if (!q.order) return -1;
  for (let p = q.orderPos + 1; p < q.order.length; p++) if (playable(q, q.order[p])) return p;
  return -1;
}

/** The parent list, continuing after the record this queue came from. */
function parentNext(q: Queue): Queue | null {
  const p = q.parent;
  if (!p) return null;
  const i = p.index + 1;
  if (i >= p.items.length) return null;
  return { source: p.source, label: p.label, items: p.items, index: i, order: null, orderPos: 0 };
}

export interface NextContext {
  shuffle: boolean;
  /** Entries on the forward stack. */
  forward: number;
  /** A taste-pool picker is registered (ReleaseGrid's). */
  pool: boolean;
}

/** What ⏭ does. `queue` is the queue after the move, with the cursor on the item to play. */
export type NextPlan =
  | { kind: "forward" }
  | { kind: "pool" }
  | { kind: "order" | "list" | "parent"; queue: Queue }
  | null;

/**
 * Next, first match wins (§5.2):
 * 1. pop the forward stack (filled only by Previous in shuffle);
 * 2. shuffle + bounded source: the next item of the fixed permutation — once
 *    that is used up, the parent continues (step 5), never a repeat;
 * 3. shuffle + unbounded source (grid, search, single): the taste pool;
 * 4. items[index+1], skipping album tracks whose URL is null;
 * 5. the parent's item after the parent's index; it becomes the queue;
 * 6. nothing: ⏭ is unlit.
 */
export function planNext(q: Queue | null, c: NextContext): NextPlan {
  if (!q) return null;
  if (c.forward > 0) return { kind: "forward" };
  if (c.shuffle && isBounded(q.source) && q.order) {
    const p = orderNext(q);
    if (p >= 0) return { kind: "order", queue: { ...q, index: q.order[p], orderPos: p } };
    const parent = parentNext(q);
    return parent ? { kind: "parent", queue: parent } : null;
  }
  if (c.shuffle && !isBounded(q.source) && c.pool) return { kind: "pool" };
  const i = listNext(q);
  if (i >= 0) return { kind: "list", queue: moveTo(q, i) };
  const parent = parentNext(q);
  return parent ? { kind: "parent", queue: parent } : null;
}

export interface PrevContext {
  /** `audio.currentTime`, read from the element at press time. */
  currentTime: number;
  shuffle: boolean;
  /** Entries in history. */
  history: number;
}

export type PrevPlan = { kind: "restart" } | { kind: "history" } | { kind: "list"; queue: Queue };

/**
 * Previous, first match wins (§5.2); lit whenever a track is loaded:
 * 1. more than 3 s in: back to 0;
 * 2. shuffle with history: pop history into current (current goes on forward);
 * 3. index > 0: items[index-1] (skipping URL-less album tracks);
 * 4. otherwise back to 0.
 */
export function planPrevious(q: Queue | null, c: PrevContext): PrevPlan {
  if (c.currentTime > RESTART_AFTER_S) return { kind: "restart" };
  if (c.shuffle && c.history > 0) return { kind: "history" };
  if (q) {
    const i = listPrev(q);
    if (i >= 0) return { kind: "list", queue: moveTo(q, i) };
  }
  return { kind: "restart" };
}

/** `ended` advances in shuffle or CONT; in LOOP the preview just keeps looping. */
export const advanceOnEnd = (mode: PlayMode, shuffle: boolean) => shuffle || mode === "cont";

/** `audio.loop`: only a plain LOOP-mode preview loops. */
export const loopAudio = (mode: PlayMode, shuffle: boolean) => mode === "loop" && !shuffle;

/**
 * A move that landed on a record with no preview: keep going in the same
 * direction? Only for next/previous/auto-advance (taps never auto-skip), and at
 * most MAX_AUTO_SKIPS times in a row; after that it stops on the record with
 * the normal error and Retry.
 */
export function shouldAutoSkip(move: Move | null, skipsSoFar: number): boolean {
  return (move === "next" || move === "prev" || move === "auto") && skipsSoFar < MAX_AUTO_SKIPS;
}

export type Move = "next" | "prev" | "restart" | "jump" | "auto";

/** Push onto a stack, dropping the oldest past `cap`. Returns a new array. */
export function pushCapped<T>(stack: readonly T[], item: T, cap = HISTORY_MAX): T[] {
  const out = stack.length >= cap ? stack.slice(stack.length - cap + 1) : stack.slice();
  out.push(item);
  return out;
}

/** What ⏭ would play and whether it is lit, without asking the taste pool (which has side effects). */
export function peekNext(
  q: Queue | null,
  c: { shuffle: boolean; forward: readonly Entry[]; pool: boolean }
): { canNext: boolean; upNext: Release | null } {
  const plan = planNext(q, { shuffle: c.shuffle, forward: c.forward.length, pool: c.pool });
  if (!plan) return { canNext: false, upNext: null };
  if (plan.kind === "forward") return { canNext: true, upNext: c.forward[c.forward.length - 1].release };
  if (plan.kind === "pool") return { canNext: true, upNext: null };
  return { canNext: true, upNext: plan.queue.items[plan.queue.index] ?? null };
}

/** The QueueInfo mirrored into PlayerState. */
export function queueInfo(
  q: Queue | null,
  c: { shuffle: boolean; forward: readonly Entry[]; pool: boolean }
): QueueInfo | null {
  if (!q) return null;
  const { canNext, upNext } = peekNext(q, c);
  return {
    source: q.source,
    label: q.label,
    pos: q.items.length ? q.index + 1 : 0,
    len: q.items.length,
    canNext,
    canPrev: true,
    upNext,
  };
}

export function sameInfo(a: QueueInfo | null, b: QueueInfo | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.source === b.source &&
    a.label === b.label &&
    a.pos === b.pos &&
    a.len === b.len &&
    a.canNext === b.canNext &&
    a.canPrev === b.canPrev &&
    a.upNext === b.upNext
  );
}

/**
 * The record a display counts for on the quest bus. A plain release is its own
 * record. An album track (`${albumId}#${n}`) is its album: the parent row with
 * that id, or — in an album queue, whose label is the album title and whose
 * displays are `{...album, id, title: track.title}` — the album rebuilt from
 * the display. Anything else: unknown (null), so it never counts as a record of
 * its own.
 */
export function recordFor(display: Release, q: Queue | null): Release | null {
  if (!isTrackDisplay(display)) return display;
  const id = baseId(display.id);
  if (q?.parent) {
    const i = indexOfId(q.parent.items, id);
    if (i >= 0) return q.parent.items[i];
  }
  if (q?.source === "album" && q.label) return { ...display, id, title: q.label };
  return null;
}
