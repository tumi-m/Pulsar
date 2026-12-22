"use client";

import { Loader2 } from "lucide-react";
import { Artwork } from "./Artwork";

/**
 * A record in the sample graph: its sleeve, what it is, and how many
 * connections it has.
 */
export function SourceRow({
  artist,
  title,
  year,
  count,
  unit = "sample",
  plural = `${unit}s`,
  note,
  busy,
  artwork,
  onOpen,
}: {
  artist: string;
  title: string;
  year?: string | number | null;
  count?: number;
  /** What the count counts, singular ("song", "sample"). */
  unit?: string;
  /** Its plural, when adding an "s" is wrong. */
  plural?: string;
  /** What is heard: where the sample sits, or how it was used. */
  note?: string | null;
  busy?: boolean;
  artwork?: string;
  onOpen: () => void;
}) {
  return (
    <li className="min-w-0">
      <button
        type="button"
        onClick={onOpen}
        aria-busy={busy || undefined}
        className="press-surface flex w-full items-center gap-3.5 rounded-2xl p-2 text-left transition-colors duration-instant hover:bg-white/[0.06]"
      >
        <span className="relative h-14 w-14 flex-shrink-0 overflow-hidden rounded-[3px]">
          <Artwork
            src={artwork ?? `/api/artwork?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`}
            artist={artist}
            title={title}
            sizes="56px"
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-medium leading-snug text-ink">{title}</span>
          <span className="block truncate text-[14px] text-ink/75">
            {artist}
            {year ? `, ${year}` : ""}
          </span>
          {note && <span className="mt-0.5 line-clamp-2 block text-[14px] leading-snug text-ink/70">{note}</span>}
        </span>
        {busy ? (
          <Loader2 size={17} className="flex-shrink-0 animate-spin text-ink/75 motion-reduce:animate-none" aria-hidden />
        ) : count ? (
          <span className="min-w-[70px] flex-shrink-0 text-right text-[14px] font-medium tabular-nums text-ink/80">
            {count} {count === 1 ? unit : plural}
          </span>
        ) : count === 0 ? (
          <span className="flex-shrink-0 text-[14px] text-ink/65">No samples yet</span>
        ) : null}
      </button>
    </li>
  );
}
