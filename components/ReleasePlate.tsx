"use client";

import { useRef } from "react";
import { Heart, Pause, Play } from "lucide-react";
import { request } from "@/lib/events";
import { toggleFavorite } from "@/lib/collection";
import { useTrackState } from "@/lib/playerStore";
import { useCollectionState } from "@/lib/useCollectionState";
import { plateFit, usePlate } from "@/lib/usePlate";
import { formatDate } from "@/lib/utils";
import type { Release } from "@/lib/types";
import { Artwork } from "./Artwork";
import { CrateIcon } from "./CrateIcon";
import { DECK_WINDOW, DeckWindow } from "./DeckWindow";
import { usePlayerActions } from "./player/PlayerProvider";

function Keys({ release }: { release: Release }) {
  const { play, toggle } = usePlayerActions();
  const track = useTrackState(release.id);
  const { fav, inList } = useCollectionState(release.id);
  const playing = track === "playing";
  return (
    <div className="flex flex-wrap items-center gap-2.5">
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
        onClick={() => request("pulsar-crate-picker", release)}
        aria-label={inList ? "In your crate. Add to another" : "Add to a crate"}
        className="alu-key press-key flex h-12 items-center gap-2.5 px-4"
      >
        <CrateIcon size={17} filled={inList} className="text-[#8a5520]" />
        <span className="key-legend text-[14px]">Crate</span>
      </button>
      <button
        type="button"
        onClick={() => toggleFavorite(release)}
        aria-pressed={fav}
        aria-label={fav ? "Remove from favorites" : "Add to favorites"}
        className="alu-key press-key flex h-12 w-12 items-center justify-center"
      >
        <Heart size={18} strokeWidth={2.3} className={fav ? "fill-[#c2340f] text-[#c2340f]" : ""} aria-hidden />
      </button>
    </div>
  );
}

/** A record's own page: the home page's faceplate, with this record loaded. */
export function ReleasePlate({ release }: { release: Release }) {
  const ref = useRef<HTMLElement>(null);
  usePlate(ref);
  const kind = release.type.charAt(0).toUpperCase() + release.type.slice(1);
  return (
    <section ref={ref} className="hero-plate housing" aria-label={`${release.title} by ${release.artist}`}>
      <div className="mx-auto flex max-w-screen-2xl items-center gap-4 px-4 pb-6 pt-[78px] md:gap-8 md:px-7 md:pb-10 md:pt-[104px] lg:px-9 lg:pb-12">
        <div className="min-w-0 flex-1 lg:max-w-[50vw]">
          <div className="flex items-center gap-4 md:block">
            <span className="deck-window block h-[116px] w-[116px] flex-shrink-0 !rounded-[13px] !p-[7px] md:hidden">
              <span className="deck-window-art block h-full w-full">
                <Artwork src={release.artwork_url} artist={release.artist} title={release.title} priority sizes="116px" />
              </span>
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold md:text-[15px]">
                {kind}, {formatDate(release.release_date.slice(0, 10))}
              </p>
              <h1 className="hero-title mt-1 md:mt-2" style={plateFit(release.title)}>
                {release.title}
              </h1>
              <p className="mt-0.5 text-[15px] font-medium [overflow-wrap:anywhere] md:mt-2 md:text-[21px]">{release.artist}</p>
            </div>
          </div>
          {release.curator_note && (
            <p className="mt-4 max-w-[56ch] text-[15px] leading-snug md:mt-4 md:text-[17px]">{release.curator_note}</p>
          )}
          <div className="mt-5 md:mt-6">
            <Keys release={release} />
          </div>
        </div>
        <div className={`${DECK_WINDOW} ml-auto flex-shrink-0`}>
          <DeckWindow release={release} />
        </div>
      </div>
      <div className="housing-trim" aria-hidden />
    </section>
  );
}
