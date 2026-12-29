"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePlayerState } from "@/components/player/PlayerProvider";
import { Talk, type Exchange, type TalkOptions } from "@/lib/dig/talk";
import type { DigCan } from "@/lib/dig/types";
import { WAIT, within } from "@/lib/net";
import type { Release } from "@/lib/types";

const NONE: Exchange[] = [];

/** A conversation, and what it needs of the page as it is now. */
export function useTalk(options: TalkOptions, kept?: Talk | (() => Exchange[])): { talk: Talk; exchanges: readonly Exchange[]; busy: boolean } {
  const [talk] = useState(() => (kept instanceof Talk ? kept : new Talk(options, kept?.())));
  useEffect(() => {
    talk.options = options;
  });
  const exchanges = useSyncExternalStore(talk.watch, talk.read, () => NONE);
  return { talk, exchanges, busy: exchanges.at(-1)?.how === null };
}

/** What is playing, for when a question is asked, without drawing the panel again at every skip. */
export function useHearing(): [React.RefObject<Release | null>, React.ReactNode] {
  const ref = useRef<Release | null>(null);
  return [ref, <Hearing key="hearing" intoRef={ref} />];
}
function Hearing({ intoRef }: { intoRef: React.RefObject<Release | null> }) {
  const { current } = usePlayerState();
  useEffect(() => {
    intoRef.current = current;
  }, [current, intoRef]);
  return null;
}

let asked: Promise<DigCan> | null = null;
/** What the model here can do, asked once, when a panel that needs it opens. */
export function useCan(open: boolean): DigCan | null {
  const [can, setCan] = useState<DigCan | null>(null);
  useEffect(() => {
    if (!open || can) return;
    let live = true;
    asked ??= fetch("/api/dig", { signal: within(WAIT.quick) }).then((r) => (r.ok ? (r.json() as Promise<DigCan>) : Promise.reject(new Error(String(r.status)))));
    asked.then(
      (c) => live && setCan(c),
      () => {
        asked = null;
        if (live) setCan({ on: false });
      }
    );
    return () => {
      live = false;
    };
  }, [open, can]);
  return can;
}
