"use client";

import { useCallback, useEffect, useState } from "react";
import type { FoundSong } from "./lookup/songs";
import { WAIT, within } from "./net";

export type SongSearch = {
  songs: FoundSong[];
  /** "off": too few letters to be worth asking. */
  state: "off" | "looking" | "done" | "lost";
  again: () => void;
};

const PAUSE_MS = 350;
const NONE: FoundSong[] = [];

/** Every song there is, for the words typed so far: asked once the typing pauses. */
export function useSongSearch(query: string): SongSearch {
  const q = query.trim().replace(/\s+/g, " ");
  const [turn, setTurn] = useState(0);
  const [answer, setAnswer] = useState<{ q: string; turn: number; songs: FoundSong[] | null } | null>(null);

  useEffect(() => {
    if (q.length < 2) return;
    const ctl = new AbortController();
    const settle = (songs: FoundSong[] | null) => {
      if (!ctl.signal.aborted) setAnswer({ q, turn, songs });
    };
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/songs?q=${encodeURIComponent(q)}`, { signal: within(WAIT.quick, ctl.signal) });
        if (!res.ok) throw new Error(String(res.status));
        const { songs } = (await res.json()) as { songs?: FoundSong[] };
        settle(Array.isArray(songs) ? songs : []);
      } catch {
        settle(null);
      }
    }, PAUSE_MS);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, turn]);

  const again = useCallback(() => setTurn((n) => n + 1), []);
  if (q.length < 2) return { songs: NONE, state: "off", again };
  const mine = answer?.q === q && answer.turn === turn ? answer : null;
  return { songs: mine?.songs ?? NONE, state: !mine ? "looking" : mine.songs ? "done" : "lost", again };
}
