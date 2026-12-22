"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { Exchange } from "@/lib/dig/talk";
import { useReducedMotion } from "@/lib/motion";
import { Answer, type AnswerActions } from "./Answer";

/**
 * The conversation. A new question goes to the top and its answer is written
 * underneath it, so nothing moves while it is being read. `children` is what
 * is there before anything has been said.
 */
export function Thread({ exchanges, on, children }: { exchanges: readonly Exchange[]; on: AnswerActions; children?: ReactNode }) {
  const thread = useRef<HTMLDivElement>(null);
  const placed = useRef<number | undefined>(undefined);
  const reduce = useReducedMotion();
  const lastId = exchanges.at(-1)?.id;
  useLayoutEffect(() => {
    const el = thread.current;
    const turn = lastId === undefined ? null : el?.querySelector<HTMLElement>(".dig-turn[data-last]");
    if (!el || !turn) return;
    // Coming back to a conversation starts where it was left; only a new question glides.
    const fresh = placed.current !== undefined && placed.current !== lastId;
    placed.current = lastId;
    el.scrollTo({ top: turn.offsetTop - 8, behavior: fresh && !reduce ? "smooth" : "instant" });
  }, [lastId, reduce]);
  return (
    <div ref={thread} className="dig-thread" role="log" aria-label="Conversation" tabIndex={-1}>
      {exchanges.length ? exchanges.map((x, i) => <Answer key={x.id} x={x} last={i === exchanges.length - 1} on={on} />) : children}
    </div>
  );
}
