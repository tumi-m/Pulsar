/**
 * Pulsar — typed window event bus.
 *
 * The app's overlays/tiles are decoupled through `window` CustomEvents. A
 * plain string API is silent on typos (a typo'd name just never fires), so
 * every live channel is declared here with its payload type. Dispatch through
 * `emit` and listen through `on` — both are type-checked.
 *
 * Retired channels (do not re-add): pulsar-visualizing, pulsar-close-detail,
 * pulsar-search, pulsar-ai-mode-change.
 */

import type { Release } from "./types";
import type { MediaFormat } from "./format";
import type { ViewMode } from "./grid";
import type { ShowType } from "./settings";
import type { QueueSource } from "./queue";
import type { ExportOptions } from "./dsp/shared";

/** A crate, or any list of records, to be made into a playlist on a service. */
export interface ExportJob {
  provider: string;
  name: string;
  releases: Release[];
  options?: ExportOptions;
}

export interface PulsarEventMap {
  /** Collection (favorites/crates) changed in localStorage. No payload. */
  "pulsar-collection-change": undefined;
  /** Detail sheet opened/closed. boolean = open state. */
  "pulsar-detail-open": boolean;
  /** Open the album sheet for a release (track displays are stripped upstream). */
  "pulsar-open-release": Release;
  /** Open the sheet AND jump to the artist discography view. */
  "pulsar-open-discography": Release;
  /** Internal: detail sheet should switch to its discography tab. */
  "pulsar-show-discography": undefined;
  /** Toggle the sidebar. */
  "pulsar-toggle-sidebar": undefined;
  /** Open the crate picker for a release. */
  "pulsar-crate-picker": Release | { which: Release };
  /** Open the crate panel (boolean payload; legacy string accepted). */
  "pulsar-crate-open": boolean | string;
  /** Open the crates' panel: on the favorites, on the crate they had open last, or on this one, by id. */
  "pulsar-open-crate": "favorites" | "playlist" | { crate: string };
  /** Navbar hidden/shown by scroll. boolean = hidden. */
  "pulsar-nav-hidden": boolean;
  /** Activate the AI selector. */
  "pulsar-ai-activate": undefined;
  /**
   * Ask the Selector this, as if it had been typed there; or bring it a record,
   * with what Pulsar has on it, or one of their crates by name, and leave the
   * question to them.
   */
  "pulsar-ai-ask": string | { about: Release; facts?: string[] } | { crate: string };
  /** Open the samples explorer. */
  /** Below lg: bring the search field up, with the keyboard, or the filters. */
  "pulsar-open-search": "field" | "filters";
  /** Bring the wall up in this order. */
  "pulsar-show-wall": ViewMode;
  /** Physical media format changed. */
  "pulsar-format-change": MediaFormat;
  /** Release-type filter changed. */
  "pulsar-type-change": ShowType;
  /** Open the visual survey; `picked` answers its first pair (components/TasteInvite). */
  "pulsar-retake-quiz": { picked: string } | undefined;
  /** Theme changed. */
  "pulsar-theme-change": string;

  /* ── transport (PlayerProvider) ───────────────────────────────── */
  /**
   * next()/previous() moved to another record. dir: 1 = next, -1 = previous.
   * `far` is how much of the one left had played, 0 to 1; null when there was
   * nothing of it to play.
   */
  "pulsar-track-skip": { from: Release | null; to: Release | null; dir: 1 | -1; source: QueueSource; far: number | null };
  /** A song ended with nothing after it. */
  "pulsar-queue-end": { source: QueueSource };
  /** The bar's "Show in grid": scroll that tile into view and pulse it. */
  "pulsar-show-in-grid": { id: string };

  /* ── quest signals (lib/quests) ─────────────────────────────────
     Facts about what the listener did, emitted where they happen. The quest
     engine is the only consumer today; anything else may listen. */
  /** The player counted a listen: a preview has genuinely played for a while. */
  "pulsar-listen-counted": Release;
  /** A record was added to a crate (not on removal). */
  "pulsar-crate-added": Release;
  /** A record was favourited (not on un-favouriting). */
  "pulsar-favorited": Release;
  /** A song's sample breakdown was shown. */
  "pulsar-samples-viewed": { artist: string; title: string };
  /** A crate was exported: a playlist on a service, a CSV, or a share card. */
  "pulsar-export-done": { provider: string; count: number };
  /** Make a playlist on a service (components/export/ExportCenter runs it). */
  "pulsar-export": ExportJob;
  /** Say something short at the foot of the screen, with a way back if there is one. */
  "pulsar-toast": string | { text: string; undo: () => void; /** What the way back is called, when it isn't "Undo". */ back?: string };
  /** Signed in to a service in order to play whole songs from it. */
  "pulsar-service-connected": string;
  /** Open "Listen with": connect a service, and then maybe play this from here. */
  "pulsar-open-services": { play?: Release; at?: number } | null;
  /** Open the quests panel. */
  "pulsar-open-quests": undefined;
  /** A quest was completed. */
  "pulsar-quest-complete": { questId: string; title: string };
}

export type PulsarEventName = keyof PulsarEventMap;

/** Dispatch a typed bus event. */
export function emit<K extends PulsarEventName>(
  name: K,
  ...detail: PulsarEventMap[K] extends undefined ? [] : [PulsarEventMap[K]]
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    detail.length ? new CustomEvent(name, { detail: detail[0] }) : new CustomEvent(name)
  );
}

/** Subscribe to a typed bus event; returns an unsubscribe function. */
export function on<K extends PulsarEventName>(
  name: K,
  handler: PulsarEventMap[K] extends undefined
    ? () => void
    : (detail: PulsarEventMap[K]) => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (e: Event) => {
    const detail = (e as CustomEvent).detail as PulsarEventMap[K];
    (handler as (d?: unknown) => void)(detail);
  };
  window.addEventListener(name, listener);
  return () => window.removeEventListener(name, listener);
}
/* ── requests that open a panel ──────────────────────────────────
   The navbar lives in app/layout.tsx and works on every page. The panels its
   keys open (the Selector, Samples, the crate) are their own chunks, or on the
   home page, and only listen once they have arrived. A press in between was a
   plain event with nobody listening: no panel, no message, and the second
   press worked. Measured on a production build: up to a second on a throttled
   phone.

   So a press is a request that waits. `request` remembers it and emits it;
   `onRequest` replays a waiting one when its listener mounts, and an event
   that reached a live listener clears it. */

/** Channels a key presses to open a panel that may not be listening yet. */
export type PulsarRequestName =
  | "pulsar-toggle-sidebar"
  | "pulsar-ai-activate"
  | "pulsar-ai-ask"
  | "pulsar-retake-quiz"
  | "pulsar-open-search"
  | "pulsar-show-wall"
  | "pulsar-open-crate"
  | "pulsar-open-quests"
  | "pulsar-open-release"
  | "pulsar-open-discography"
  | "pulsar-show-discography"
  | "pulsar-crate-picker"
  | "pulsar-export"
  | "pulsar-service-connected"
  | "pulsar-open-services"
  | "pulsar-toast";

/**
 * A waiting press older than this is dropped rather than replayed: the panel
 * opening by itself long after the tap (or on another page, much later) would
 * be a surprise, not an answer.
 */
export const REQUEST_TTL_MS = 10_000;

type Press = { detail: unknown; at: number };
const waiting = new Map<PulsarRequestName, Press>();

/*
 * Going to another page is not always done in place. When its data doesn't come
 * (a poor connection, or a new version of the site put up since this one was
 * loaded) the browser loads it whole, and what was asked for went with the old
 * page: you arrived, and nothing opened. So it is left for the next one.
 */
const CARRY_KEY = "pulsar_waiting";
let carried = false;

function leaveForNext() {
  const live = [...waiting].filter(([, press]) => Date.now() - press.at <= REQUEST_TTL_MS);
  try {
    if (live.length) sessionStorage.setItem(CARRY_KEY, JSON.stringify(live));
  } catch {}
}

function takeCarried() {
  if (carried) return;
  carried = true;
  try {
    const left = sessionStorage.getItem(CARRY_KEY);
    if (!left) return;
    sessionStorage.removeItem(CARRY_KEY);
    for (const [name, press] of JSON.parse(left) as [PulsarRequestName, Press][]) if (!waiting.has(name)) waiting.set(name, press);
  } catch {}
}

if (typeof window !== "undefined") window.addEventListener("pagehide", leaveForNext);

/** Emit a request, and keep it until a listener has taken it. */
export function request<K extends PulsarRequestName>(
  name: K,
  ...detail: PulsarEventMap[K] extends undefined ? [] : [PulsarEventMap[K]]
): void {
  if (typeof window === "undefined") return;
  waiting.set(name, { detail: detail[0], at: Date.now() });
  emit(name, ...detail);
}

/**
 * Listen for a request, and take one that was made before this listener
 * mounted (within REQUEST_TTL_MS). Call it from the panel's mount effect.
 */
export function onRequest<K extends PulsarRequestName>(
  name: K,
  handler: PulsarEventMap[K] extends undefined
    ? () => void
    : (detail: PulsarEventMap[K]) => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const call = handler as (d?: unknown) => void;
  const listener = (e: Event) => {
    waiting.delete(name);
    call((e as CustomEvent).detail);
  };
  window.addEventListener(name, listener);
  takeCarried();
  const press = waiting.get(name);
  waiting.delete(name);
  if (press && Date.now() - press.at <= REQUEST_TTL_MS) call(press.detail);
  return () => window.removeEventListener(name, listener);
}
