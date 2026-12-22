"use client";

import { useRef } from "react";
import { Pause, Play, Shuffle } from "lucide-react";
import type { Release } from "@/lib/types";
import { emit } from "@/lib/events";
import { usePlate } from "@/lib/usePlate";
import { useTrackState } from "@/lib/playerStore";
import { OrbitStage } from "./OrbitStage";
import { usePlayerActions, usePlayerState } from "./player/PlayerProvider";

/** Its own component so shuffle and playback re-render two keys, not the sky. */
function HeroKeys({ release }: { release: Release }) {
  const { play, toggle, toggleShuffle } = usePlayerActions();
  const { shuffle } = usePlayerState();
  const track = useTrackState(release.id);
  const playing = track === "playing";
  return (
    <div className="mt-6 flex items-center gap-2.5 md:mt-8">
      <button
        type="button"
        onClick={() => (track ? toggle() : play(release))}
        aria-label={playing ? `Pause ${release.title}` : `Play ${release.title}`}
        aria-busy={track === "loading" || undefined}
        className="play-key press-key flex h-12 items-center gap-2.5 px-6"
      >
        {playing ? <Pause size={17} fill="currentColor" aria-hidden /> : <Play size={17} fill="currentColor" aria-hidden />}
        <span className="key-legend text-[15px]">{playing ? "Pause" : "Play"}</span>
      </button>
      <button
        type="button"
        onClick={() => toggleShuffle()}
        aria-label="Shuffle to your top picks"
        aria-pressed={shuffle}
        className="alu-key press-key flex h-12 items-center gap-2.5 px-5"
      >
        <Shuffle size={16} strokeWidth={2} aria-hidden />
        <span className="key-legend text-[15px]">Shuffle</span>
      </button>
    </div>
  );
}

/**
 * The home page's sky: a record the size of a planet coming up over the
 * horizon, sleeves and tapes adrift round it, and today's record named in the
 * middle. The big record turns into whatever is playing.
 */
export function HeroSection({ featured, around = [] }: { featured?: Release | null; around?: Release[] }) {
  const ref = useRef<HTMLElement>(null);
  usePlate(ref);

  return (
    <section ref={ref} className="hero hero-home" aria-label="Today's record">
      <h1 className="sr-only">Pulsar, music discovery</h1>
      <div className="hero-dusk" aria-hidden />
      {featured && (
        <>
          <OrbitStage record={featured} around={around} />
          <div className="hero-words">
            <p className="text-[14px] md:text-[16px]">Today&rsquo;s record</p>
            <h2 className="mt-2 max-w-full md:mt-3">
              <button
                type="button"
                onClick={() => emit("pulsar-open-release", featured)}
                aria-label={`Open ${featured.title} by ${featured.artist}`}
                className="hero-title block"
                data-long={featured.title.length > 24 || undefined}
              >
                {featured.title}
              </button>
            </h2>
            <p className="mt-2 max-w-full truncate text-[17px] md:mt-3 md:text-[20px]">{featured.artist}</p>
            <HeroKeys release={featured} />
          </div>
        </>
      )}
    </section>
  );
}
