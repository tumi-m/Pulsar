"use client";

import { useRef } from "react";
import { Heart, Pause, Play } from "lucide-react";
import { request } from "@/lib/events";
import { toggleFavorite } from "@/lib/collection";
import { useTrackState } from "@/lib/playerStore";
import { useCollectionState } from "@/lib/useCollectionState";
import { usePlate } from "@/lib/usePlate";
import { formatDate } from "@/lib/utils";
import type { Release } from "@/lib/types";
import { Artwork } from "./Artwork";
import { CrateIcon } from "./CrateIcon";
import { usePlayerActions } from "./player/PlayerProvider";
import { PlayNextKey } from "./player/PlayNextKey";
import { StationKey } from "./player/StationKey";

function Keys({ release }: { release: Release }) {
  const { play, toggle } = usePlayerActions();
  const track = useTrackState(release.id);
  const { fav, inList } = useCollectionState(release.id);
  const playing = track === "playing";
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-2.5 md:justify-start">
      <button
        type="button"
        onClick={() => (track ? toggle() : play(release))}
        aria-label={playing ? `Pause ${release.title}` : `Play ${release.title}`}
        aria-busy={track === "loading" || undefined}
        className="play-key press-key flex h-12 items-center gap-2.5 px-5 sm:px-6"
      >
        {playing ? <Pause size={18} fill="currentColor" aria-hidden /> : <Play size={18} fill="currentColor" aria-hidden />}
        <span className="key-legend text-[15px]">{playing ? "Pause" : "Play"}</span>
      </button>
      <button
        type="button"
        onClick={() => request("pulsar-crate-picker", release)}
        aria-label={inList ? "In your crate. Add to another" : "Add to a crate"}
        className="alu-key press-key flex h-12 min-w-12 items-center justify-center gap-2.5 sm:px-5"
      >
        <CrateIcon size={17} filled={inList} className={inList ? "text-peach" : ""} />
        {/* On a phone there is room for four, not for what they are all called. */}
        <span className="key-legend hidden text-[15px] sm:inline">Crate</span>
      </button>
      <button
        type="button"
        onClick={() => toggleFavorite(release)}
        aria-pressed={fav}
        aria-label={fav ? "Remove from favorites" : "Add to favorites"}
        className="alu-key press-key flex h-12 w-12 items-center justify-center"
      >
        <Heart size={18} strokeWidth={1.9} className={fav ? "fill-rose text-rose" : ""} aria-hidden />
      </button>
      <PlayNextKey release={release} className="alu-key h-12 gap-2.5 px-4 sm:px-5" legend="text-[15px]" />
      {/* Last: on the smallest phones it has a line to itself, and it is the one that says what it is. */}
      <StationKey release={release} className="alu-key h-12 gap-2.5 px-4 sm:px-5" legend="text-[15px]" />
    </div>
  );
}

/**
 * A record's own page: its sleeve floating in the dusk, the record half out of
 * it. The record turns while it is the one playing.
 */
export function ReleasePlate({ release }: { release: Release }) {
  const ref = useRef<HTMLElement>(null);
  usePlate(ref);
  const playing = useTrackState(release.id) === "playing";
  const kind = release.type.charAt(0).toUpperCase() + release.type.slice(1);
  return (
    <section ref={ref} className="hero hero-page" aria-label={`${release.title} by ${release.artist}`}>
      <div className="hero-dusk" aria-hidden />
      <div className="mx-auto flex max-w-[1180px] flex-col items-center gap-9 md:flex-row md:gap-14 lg:gap-20">
        <div className="float-sleeve" data-out={playing || undefined}>
          <span className="float-disc" aria-hidden>
            <span className="float-label">
              <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} sizes="160px" />
            </span>
          </span>
          <span className="float-cover">
            <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} priority sizes="(max-width: 768px) 60vw, 400px" />
          </span>
        </div>
        <div className="min-w-0 flex-1 text-center md:text-left">
          <p className="text-[14px] text-cream/80 md:text-[15px]">
            {kind}
            {!release.release_date.startsWith("1900") && `, ${formatDate(release.release_date.slice(0, 10))}`}
          </p>
          <h1 className="hero-title mt-3" data-long={release.title.length > 14 || undefined}>
            {release.title}
          </h1>
          <p className="mt-3 text-[18px] [overflow-wrap:anywhere] md:text-[21px]">{release.artist}</p>
          {release.curator_note && (
            <p className="mx-auto mt-5 max-w-[54ch] text-[15px] leading-relaxed text-cream/85 md:mx-0 md:text-[17px]">{release.curator_note}</p>
          )}
          <div className="mt-7">
            <Keys release={release} />
          </div>
        </div>
      </div>
    </section>
  );
}
