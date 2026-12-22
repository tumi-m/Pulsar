"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { CrateIcon } from "./CrateIcon";
import { request } from "@/lib/events";
import { useCrateCount } from "@/lib/useCrateCount";

interface SearchBarProps {
  query: string;
  onQuery: (q: string) => void;
  /** The genre tabs, inline from lg up. */
  genres: ReactNode;
  /** What the filter panel holds. */
  filters: ReactNode;
  /** A filter is on: the key carries a lamp. */
  filtering: boolean;
}

/**
 * The control band (app/styles/search.css). One instance, one home per
 * breakpoint: from lg up a sticky strip under the faceplate, with the genres
 * laid out in it; below lg a dock at the bottom edge, under the thumb, above
 * the player. It never travels between the two and never moves on scroll.
 */
export function SearchBar({ query, onQuery, genres, filters, filtering }: SearchBarProps) {
  const root = useRef<HTMLDivElement>(null);
  const filterKey = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const crate = useCrateCount();

  // The filter panel closes on Escape and on a press outside.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      filterKey.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  /* On a phone the keyboard covers the bottom of the page, and with it this
     dock. While the field has focus, --kb-h is the covered height and the dock
     lifts by it (search.css). */
  const trackKeyboard = () => {
    const vv = window.visualViewport;
    const el = root.current;
    if (!vv || !el) return;
    const write = () => el.style.setProperty("--kb-h", `${Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))}px`);
    write();
    vv.addEventListener("resize", write);
    vv.addEventListener("scroll", write);
    const stop = () => {
      vv.removeEventListener("resize", write);
      vv.removeEventListener("scroll", write);
      el.style.removeProperty("--kb-h");
    };
    document.activeElement?.addEventListener("blur", stop, { once: true });
  };

  return (
    <div ref={root} className="search-bar">
      <div className="search-strip">
        <label className="search-well">
          <Search size={17} strokeWidth={2.4} className="flex-shrink-0 text-ink/70" aria-hidden />
          <input
            type="search"
            value={query}
            onFocus={trackKeyboard}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            placeholder="Search artists, albums…"
            aria-label="Search artists, albums and labels"
            enterKeyHint="search"
            className="h-full min-w-0 flex-1 bg-transparent text-[15px] font-medium text-ink outline-none placeholder:text-ink/60 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => onQuery("")}
              aria-label="Clear search"
              className="-mr-1.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl text-ink/75 hover:text-ink"
            >
              <X size={16} aria-hidden />
            </button>
          )}
        </label>

        <div className="hidden min-w-0 flex-1 lg:block">{genres}</div>

        <button
          ref={filterKey}
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="filter-panel"
          aria-label={filtering ? "Filters, on" : "Filters"}
          className="deck-key press-key relative flex h-11 min-w-11 flex-shrink-0 items-center justify-center gap-2 lg:h-10 lg:px-3.5"
        >
          <SlidersHorizontal size={17} strokeWidth={2.3} aria-hidden />
          <span className="key-legend hidden lg:inline">Filters</span>
          {filtering && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-aqua lg:static" aria-hidden />}
        </button>

        <button
          type="button"
          onClick={() => request("pulsar-open-crate", "playlist")}
          aria-label={`Open crate, ${crate} ${crate === 1 ? "record" : "records"}`}
          data-crate-target="2"
          className="deck-key press-key relative flex h-11 w-11 flex-shrink-0 items-center justify-center lg:hidden"
        >
          <CrateIcon size={20} filled className="text-peach" />
          {crate > 0 && (
            <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-cream px-1 text-[13px] font-semibold tabular-nums text-deck">
              {crate}
            </span>
          )}
        </button>
      </div>

      {open && (
        <div id="filter-panel" className="filter-panel">
          {filters}
        </div>
      )}
    </div>
  );
}
