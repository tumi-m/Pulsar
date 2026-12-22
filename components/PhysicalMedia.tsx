"use client";

import type { MediaFormat } from "@/lib/format";
import { hash } from "@/lib/sleeve";
import { Artwork } from "./Artwork";

interface PhysicalMediaProps {
  id: string;
  src: string;
  artist: string;
  title: string;
  genre?: string | null;
  format: MediaFormat;
  /** Out, or on its way back in. */
  going: "out" | "in";
  side: "left" | "right";
  /** It is back behind the cover. */
  onIn: () => void;
}

/**
 * The record behind a cover: rest on one and it slides out beside it, as the
 * object the visitor collects. The cover stays where it is, with its keys on it.
 * Pictures from scripts/motion/render-objects.mjs; the moves are `.slip` in
 * app/styles/tiles.css.
 */
export function PhysicalMedia({ id, src, artist, title, genre, format, going, side, onIn }: PhysicalMediaProps) {
  const tint = (hash(id) % 4) + 1;
  return (
    <span aria-hidden className="slip" data-going={going} data-side={side}>
      <span
        className="slip-thing"
        data-format={format}
        style={format === "cassette" ? { backgroundImage: `url(/objects/cassette-${tint}.webp)` } : undefined}
        onAnimationEnd={(e) => {
          if (going === "in" && e.target === e.currentTarget) onIn();
        }}
      >
        {format === "vinyl" && (
          <span className="slip-label">
            <Artwork src={src} artist={artist} title={title} genre={genre} sizes="96px" />
          </span>
        )}
        {format === "cassette" && (
          <>
            <span className="slip-hub" />
            <span className="slip-hub" />
          </>
        )}
      </span>
    </span>
  );
}
