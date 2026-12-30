import { useCallback, useEffect, useState } from "react";
import { SILENCE_MS, eventsOf } from "../dig/talk";
import { recordKey } from "../identity";
import type { LinerEvent, LinerNotes } from "./types";

type How = Extract<LinerEvent, { t: "end" }>["how"];
export interface LinerState {
  /** What is being done about it, newest last. */
  steps: string[];
  notes: LinerNotes | null;
  how: How | null;
}

/** Read this visit. */
const kept = new Map<string, LinerNotes>();
const START: LinerState = { steps: [], notes: null, how: null };
const read = (notes: LinerNotes): LinerState => ({ steps: [], notes, how: "done" });

/** A record's liner notes, asked for as soon as this is mounted. */
export function useLiner(artist: string, title: string): LinerState & { again: () => void } {
  const [turn, setTurn] = useState(0);
  const [state, setState] = useState<LinerState>(() => {
    const has = kept.get(recordKey(artist, title));
    return has ? read(has) : START;
  });
  useEffect(() => {
    const key = recordKey(artist, title);
    const has = kept.get(key);
    if (has) return setState(read(has));
    setState(START);
    const left = new AbortController();
    void (async () => {
      let quiet: ReturnType<typeof setTimeout> | undefined;
      const heard = () => {
        clearTimeout(quiet);
        quiet = setTimeout(() => left.abort(), SILENCE_MS);
      };
      let gone = false;
      left.signal.addEventListener("abort", () => (gone = left.signal.reason === "left"));
      heard();
      let over = false;
      try {
        const res = await fetch(`/api/liner?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`, { signal: left.signal });
        if (!res.ok || !res.body) throw new Error(String(res.status));
        for await (const line of eventsOf(res.body, heard)) {
          const e = line as unknown as LinerEvent;
          if (e.t === "step") setState((s) => ({ ...s, steps: [...s.steps, e.text] }));
          else if (e.t === "notes") {
            // A plain one is only for now: next time somebody may be writing.
            if (!e.notes.plain) kept.set(key, e.notes);
            setState((s) => ({ ...s, notes: e.notes }));
          } else if (e.t === "end") {
            over = true;
            setState((s) => ({ ...s, how: e.how }));
          }
        }
      } catch {
        /* said below */
      } finally {
        clearTimeout(quiet);
      }
      if (!over && !gone) setState((s) => ({ ...s, how: s.notes ? "done" : "failed" }));
    })();
    return () => left.abort("left");
  }, [artist, title, turn]);
  return { ...state, again: useCallback(() => setTurn((n) => n + 1), []) };
}

/** Tests only. */
export const _forgetLiner = (): void => kept.clear();
