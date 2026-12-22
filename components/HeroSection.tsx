"use client";

import { useRef } from "react";
import { Pause, Play, Shuffle } from "lucide-react";
import type { Release } from "@/lib/types";
import { emit } from "@/lib/events";
import { plateFit, usePlate } from "@/lib/usePlate";
import { useTrackState } from "@/lib/playerStore";
import { MachineStage } from "./machine/MachineStage";
import { usePlayerActions, usePlayerState } from "./player/PlayerProvider";
import { FeatureReel } from "./FeatureReel";

/** Its own component so shuffle and playback re-render two keys, not the plate. */
function HeroKeys({ release }: { release: Release }) {
  const { play, toggle, toggleShuffle } = usePlayerActions();
  const { shuffle } = usePlayerState();
  const track = useTrackState(release.id);
  const playing = track === "playing";
  return (
    <div className="flex items-center gap-2.5">
      <button
        type="button"
        onClick={() => (track ? toggle() : play(release))}
        aria-label={playing ? `Pause ${release.title}` : `Play ${release.title}`}
        aria-busy={track === "loading" || undefined}
        className="play-key press-key flex h-12 items-center gap-2.5 px-5"
      >
        {playing ? <Pause size={18} fill="currentColor" aria-hidden /> : <Play size={18} fill="currentColor" aria-hidden />}
        <span className="key-legend text-[14px]">{playing ? "Pause" : "Play"}</span>
      </button>
      <button
        type="button"
        onClick={() => toggleShuffle()}
        aria-label="Shuffle to your top picks"
        aria-pressed={shuffle}
        className="alu-key press-key flex h-12 items-center gap-2.5 px-4"
      >
        <Shuffle size={17} strokeWidth={2.3} aria-hidden />
        <span className="key-legend text-[14px]">Shuffle</span>
      </button>
    </div>
  );
}

/**
 * The faceplate: the painted housing, with the machine itself standing on it
 * and today's record in it. It becomes whatever is playing: the tape is turned
 * over, the reels wind with the song and its keys work.
 */
export function HeroSection({ featured }: { featured?: Release | null }) {
  const ref = useRef<HTMLElement>(null);
  usePlate(ref);

  return (
    <section ref={ref} className="hero-plate housing" aria-label="Today's record">
      <h1 className="sr-only">Pulsar, music discovery</h1>
      {featured && (
        <div className="hero-floor">
          <div className="hero-words">
            <p className="text-[13px] font-semibold md:text-[15px]">Today&rsquo;s record</p>
            <h2 className="mt-1 md:mt-2">
              <button
                type="button"
                onClick={() => emit("pulsar-open-release", featured)}
                aria-label={`Open ${featured.title} by ${featured.artist}`}
                className="hero-title block text-left"
                style={plateFit(featured.title)}
              >
                {featured.title}
              </button>
            </h2>
            <p className="mt-1 truncate text-[17px] font-medium md:mt-2 md:text-[21px]">{featured.artist}</p>
            {featured.curator_note && (
              <p className="mt-3 line-clamp-3 hidden max-w-[52ch] text-[15px] leading-snug md:block md:text-[17px]">
                {featured.curator_note}
              </p>
            )}
          </div>
          <MachineStage record={featured} className="hero-machine" />
          <div className="hero-keys">
            <HeroKeys release={featured} />
            <FeatureReel />
          </div>
        </div>
      )}
      <div className="housing-trim" aria-hidden />
    </section>
  );
}
