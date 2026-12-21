"use client";

import { GENRE_BUCKETS, type GenreBucket } from "@/lib/utils";

interface GenreFilterProps {
  active: GenreBucket | null;
  onChange: (genre: GenreBucket | null) => void;
  available: GenreBucket[];
  /** `row` scrolls sideways in the control band; `wrap` lays them all out in the filter panel. */
  layout?: "row" | "wrap";
}

export function GenreFilter({ active, onChange, available, layout = "row" }: GenreFilterProps) {
  const genres = GENRE_BUCKETS.filter((g) => available.includes(g));
  const tab = (on: boolean) =>
    `flex-shrink-0 whitespace-nowrap rounded-[8px] px-3 text-[14px] font-semibold transition-colors duration-instant ${
      layout === "wrap" ? "min-h-10 border" : "min-h-9"
    } ${
      on
        ? "border-transparent bg-chrome-100 text-deck"
        : "border-white/[0.12] text-ink/75 hover:text-ink active:bg-white/[0.08]"
    }`;

  return (
    <div
      role="group"
      aria-label="Genre"
      className={layout === "wrap" ? "flex flex-wrap gap-1.5" : "genre-row scrollbar-none flex items-center gap-0.5 overflow-x-auto"}
    >
      <button type="button" className={tab(active === null)} onClick={() => onChange(null)} aria-pressed={active === null}>
        All
      </button>
      {genres.map((genre) => (
        <button
          key={genre}
          type="button"
          className={tab(active === genre)}
          onClick={() => onChange(active === genre ? null : genre)}
          aria-pressed={active === genre}
        >
          {genre}
        </button>
      ))}
    </div>
  );
}
