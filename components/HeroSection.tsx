"use client";

import { useRef } from "react";
import { Pause, Play, Shuffle } from "lucide-react";
import type { Release } from "@/lib/types";
import { emit } from "@/lib/events";
import { plateFit, usePlate } from "@/lib/usePlate";
import { useTrackState } from "@/lib/playerStore";
import { usePlayerActions, usePlayerState } from "./player/PlayerProvider";
import { Artwork } from "./Artwork";
import { DECK_WINDOW, DeckWindow } from "./DeckWindow";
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

function LoadedTape({ release }: { release: Release }) {
  const playing = useTrackState(release.id) === "playing";
  return (
    <button
      type="button"
      onClick={() => emit("pulsar-open-release", release)}
      aria-label={`Open ${release.title} by ${release.artist}`}
      data-playing={playing}
      className={DECK_WINDOW}
    >
      <DeckWindow release={release} />
    </button>
  );
}

/**
 * The faceplate: the machine's painted front, with today's record loaded in
 * its window. It replaces a wordmark over a starfield, which said nothing about
 * music and filled a third of the screen before the first record.
 *
 * On a phone the window is the sleeve beside the title; from md it is the
 * window proper, and from lg the tape sits in it too.
 */
export function HeroSection({ featured }: { featured?: Release | null }) {
  const ref = useRef<HTMLElement>(null);
  usePlate(ref);

  return (
    <section ref={ref} className="hero-plate housing" aria-label="Today's record">
      <h1 className="sr-only">Pulsar, music discovery</h1>
      <div className="mx-auto flex max-w-screen-2xl items-center gap-4 px-4 pb-5 pt-[74px] md:gap-8 md:px-7 md:pb-8 md:pt-[92px] lg:px-9 lg:pb-10">
        {featured && (
          <>
            <div className="min-w-0 flex-1 lg:max-w-[46vw]">
              <div className="flex items-center gap-4 md:block">
                <button
                  type="button"
                  onClick={() => emit("pulsar-open-release", featured)}
                  aria-label={`Open ${featured.title}`}
                  className="deck-window h-[116px] w-[116px] flex-shrink-0 !rounded-[13px] !p-[7px] md:hidden"
                >
                  <span className="deck-window-art block h-full w-full">
                    <Artwork src={featured.artwork_url} artist={featured.artist} title={featured.title} priority sizes="116px" />
                  </span>
                </button>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold md:text-[15px]">Today&rsquo;s record</p>
                  <h2 className="hero-title mt-1 md:mt-2" style={plateFit(featured.title)}>
                    {featured.title}
                  </h2>
                  <p className="mt-0.5 truncate text-[15px] font-medium md:mt-2 md:text-[21px]">{featured.artist}</p>
                </div>
              </div>
              {featured.curator_note && (
                <p className="mt-4 line-clamp-3 max-w-[56ch] text-[15px] leading-snug md:mt-3 md:text-[17px]">
                  {featured.curator_note}
                </p>
              )}
              <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 md:mt-6">
                <HeroKeys release={featured} />
                <FeatureReel />
              </div>
            </div>
            <div className="ml-auto flex-shrink-0">
              <LoadedTape release={featured} />
            </div>
          </>
        )}
      </div>
      <div className="housing-trim" aria-hidden />
    </section>
  );
}
