import { useSyncExternalStore } from "react";

/**
 * Which song is playing when a whole record was pressed. A preview is thirty
 * seconds of one song, and the look-up that finds it (/api/preview) knows which:
 * this keeps it, by release id, for whatever wants to say so.
 */
export interface Heard {
  /** For reading: "LUNCH". */
  title: string;
  /** As its catalogue has it, "Pharaoh (feat. X)": what a track list says too. */
  track: string;
  /** What to listen for in it, from the back of the record's sleeve. */
  hear?: string;
}

const MOST = 300;
const songs = new Map<string, Heard>();
const waiting = new Set<() => void>();

/** What /api/preview said, whole. Nothing is kept when the song and the record go by the same name. */
export function heard(id: string, answer: unknown): void {
  const a = (answer ?? {}) as { song?: unknown; track?: unknown; hear?: unknown };
  if (typeof a.song !== "string" || !a.song) return;
  songs.delete(id);
  songs.set(id, { title: a.song, track: typeof a.track === "string" ? a.track : a.song, ...(typeof a.hear === "string" && a.hear ? { hear: a.hear } : {}) });
  if (songs.size > MOST) songs.delete(songs.keys().next().value!);
  waiting.forEach((fn) => fn());
}

export const songOf = (id: string | null | undefined): Heard | null => (id ? songs.get(id) ?? null : null);

const subscribe = (fn: () => void) => {
  waiting.add(fn);
  return () => void waiting.delete(fn);
};

/** The song a record's preview is of, once that is known. Only true of a preview: a service plays the record from the top. */
export function useSong(id: string | null | undefined): Heard | null {
  return useSyncExternalStore(subscribe, () => songOf(id), () => null);
}
