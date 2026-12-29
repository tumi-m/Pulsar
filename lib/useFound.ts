"use client";

import { useCallback, useEffect, useState } from "react";
import { WAIT, within } from "./net";

export interface Finding<T> {
  found: T[];
  /** "off": too few letters to be worth asking, or nobody wants to know. */
  state: "off" | "looking" | "done" | "lost";
  again: () => void;
}

const PAUSE_MS = 350;
const NONE: never[] = [];

/** What `route` finds for the words typed so far, listed under `field`: asked once the typing pauses. */
export function useFound<T>(route: string, field: string, query: string): Finding<T> {
  const q = query.trim().replace(/\s+/g, " ");
  const [turn, setTurn] = useState(0);
  const [answer, setAnswer] = useState<{ q: string; turn: number; found: T[] | null } | null>(null);

  useEffect(() => {
    if (q.length < 2) return;
    const ctl = new AbortController();
    const settle = (found: T[] | null) => {
      if (!ctl.signal.aborted) setAnswer({ q, turn, found });
    };
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`${route}?q=${encodeURIComponent(q)}`, { signal: within(WAIT.quick, ctl.signal) });
        if (!res.ok) throw new Error(String(res.status));
        const list = ((await res.json()) as Record<string, unknown>)[field];
        settle(Array.isArray(list) ? (list as T[]) : []);
      } catch {
        settle(null);
      }
    }, PAUSE_MS);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, turn, route, field]);

  const again = useCallback(() => setTurn((n) => n + 1), []);
  if (q.length < 2) return { found: NONE, state: "off", again };
  const mine = answer?.q === q && answer.turn === turn ? answer : null;
  return { found: mine?.found ?? NONE, state: !mine ? "looking" : mine.found ? "done" : "lost", again };
}
