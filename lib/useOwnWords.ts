"use client";

import { useCallback, useEffect, useRef, type ChangeEvent, type RefObject } from "react";

/**
 * A search box that keeps what is typed in it, however early.
 *
 * It is on screen well before the page is alive. Words typed before then stay in
 * it and nobody is told; and while the page is waking, React puts a box it
 * controls back to its last known value after every letter, so "Radiohead" typed
 * as the page opened was a search for "d". The box owns its words, then, and the
 * page follows: spread what this returns on the input, in place of `value` and
 * `onChange`. `words` changed by anything else (a Clear button) goes in the box.
 */
export function useOwnWords(field: RefObject<HTMLInputElement | null>, words: string, take: (words: string) => void) {
  const taker = useRef(take);
  /** What the box has said and the page hasn't caught up with, oldest first. */
  const said = useRef<string[]>([]);
  const last = useRef(words);
  useEffect(() => {
    taker.current = take;
  });
  const say = useCallback((now: string) => {
    said.current.push(now);
    taker.current(now);
  }, []);
  useEffect(() => {
    if (last.current === words) return;
    last.current = words;
    const i = said.current.indexOf(words);
    // Its own words coming back, perhaps with more typed since.
    if (i >= 0) return void said.current.splice(0, i + 1);
    said.current = [];
    if (field.current) field.current.value = words;
  }, [field, words]);
  useEffect(() => {
    if (field.current?.value) say(field.current.value);
  }, [field, say]);
  return { defaultValue: "", onChange: (e: ChangeEvent<HTMLInputElement>) => say(e.target.value) };
}
