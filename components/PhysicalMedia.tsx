"use client";

import { useImperativeHandle, useState, type Ref } from "react";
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
  ref?: Ref<Slip>;
}

/** Slide it out from behind the cover, or put it back. */
export interface Slip {
  out(side: "left" | "right"): void;
  in(): void;
}

/**
 * The record behind a cover: rest on one and it slides out beside it, as the
 * object the visitor collects. The cover stays where it is, with its keys on it.
 * Pictures from scripts/motion/render-objects.mjs; the moves are `.slip` in
 * app/styles/tiles.css. Whether it is out is known here and nowhere else, so a
 * pointer resting on a tile doesn't render the tile.
 */
export function PhysicalMedia({ id, src, artist, title, genre, format, ref }: PhysicalMediaProps) {
  const [slip, setSlip] = useState<{ going: "out" | "in"; side: "left" | "right" } | null>(null);
  useImperativeHandle(
    ref,
    () => ({
      out: (side) => setSlip({ going: "out", side }),
      in: () => setSlip((s) => (s?.going === "out" ? { ...s, going: "in" } : s)),
    }),
    []
  );
  if (!slip) return null;
  const { going, side } = slip;
  const tint = (hash(id) % 4) + 1;
  return (
    <span aria-hidden className="slip" data-going={going} data-side={side}>
      <span
        className="slip-thing"
        data-format={format}
        style={format === "cassette" ? { backgroundImage: `url(/objects/cassette-${tint}.webp)` } : undefined}
        onAnimationEnd={(e) => {
          if (going === "in" && e.target === e.currentTarget) setSlip(null);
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
