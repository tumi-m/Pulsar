"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * Words typed before the page came alive. The box is on screen well before the
 * scripts are on a slow line, and React keeps what was typed in it but tells
 * nobody: the words sat there with nothing being searched for.
 */
export function useEarlyWords(field: RefObject<HTMLInputElement | null>, take: (words: string) => void): void {
  const taker = useRef(take);
  useEffect(() => {
    if (field.current?.value) taker.current(field.current.value);
  }, [field]);
}
