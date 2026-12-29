"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SampleRef } from "./sample-ref";
import { WAIT, within } from "./net";
import { knownSamples } from "./samples-known";

export interface SampleBreakdown {
  subject: { artist: string; title: string; artwork_url: string };
  samples: SampleRef[];
}
type Song = { artist: string; title: string };

/**
 * Look a song's samples up and open the breakdown.
 *
 * MusicBrainz allows one question a second and a song takes several, so a full
 * answer can be many seconds away. What Pulsar has checked itself is already
 * here: that opens at once, and the rest joins it when it comes.
 */
export function useSampleLookup(onOpen?: () => void) {
  const [viewing, setViewing] = useState<SampleBreakdown | null>(null);
  const [looking, setLooking] = useState<Song | null>(null);
  /** "none": nobody has documented any. "lost": the question never got an answer. */
  const [miss, setMiss] = useState<(Song & { why: "none" | "lost" }) | null>(null);
  const turn = useRef(0);
  const opened = useRef(onOpen);
  useEffect(() => {
    opened.current = onOpen;
  });
  useEffect(() => () => void turn.current++, []);

  const lookup = useCallback(async (artist: string, title: string, artwork?: string) => {
    const mine = ++turn.current;
    const query = `artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`;
    const subject = { artist, title, artwork_url: artwork ?? `/api/artwork?${query}` };
    const known = knownSamples(artist, title);
    const open = (samples: SampleRef[]) => {
      setViewing({ subject, samples });
      opened.current?.();
    };
    setMiss(null);
    setLooking({ artist, title });
    if (known.length) open(known);
    try {
      const res = await fetch(`/api/samples?${query}`, { signal: within(WAIT.samples) });
      if (!res.ok) throw new Error(`samples answered ${res.status}`);
      const data = (await res.json()) as { samples?: SampleRef[]; whole?: boolean };
      if (mine !== turn.current) return; // another song, or gone
      const samples = Array.isArray(data.samples) ? data.samples : [];
      if (!known.length && samples.length) open(samples);
      // Only into the breakdown it was asked for.
      else if (samples.length > known.length) setViewing((v) => (v?.subject === subject ? { subject, samples } : v));
      else if (!samples.length && !known.length) setMiss({ artist, title, why: data.whole === false ? "lost" : "none" });
    } catch {
      if (mine === turn.current && !known.length) setMiss({ artist, title, why: "lost" });
    } finally {
      if (mine === turn.current) setLooking(null);
    }
  }, []);

  // Closed: whatever was still being asked isn't wanted any more, or said to be on its way.
  const close = useCallback(() => {
    turn.current++;
    setLooking(null);
    setViewing(null);
  }, []);
  const forgetMiss = useCallback(() => setMiss(null), []);
  const isLooking = (artist: string, title: string) => looking?.artist === artist && looking.title === title;
  return { viewing, looking, miss, lookup, close, forgetMiss, isLooking };
}
