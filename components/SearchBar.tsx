"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { onRequest } from "@/lib/events";
import { useOwnWords } from "@/lib/useOwnWords";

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
 * laid out in it; below lg it comes up over the player when the Search tab or
 * the wall's Filter key is pressed, and stays for as long as there is a search in it. It never travels
 * between the two and never moves on scroll.
 */
export function SearchBar({ query, onQuery, genres, filters, filtering }: SearchBarProps) {
  const root = useRef<HTMLDivElement>(null);
  const filterKey = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const words = useOwnWords(field, query, onQuery);
  // Below lg: asked for. From lg up it is always there (search.css).
  const [asked, setAsked] = useState(false);
  // A filter alone doesn't keep it: with a song on, that was three bars over a
  // third of a phone. The wall's own key has the lamp too.
  const up = asked || open || query !== "";
  /** Where the keyboard was when the filters came up. */
  const from = useRef<HTMLElement | null>(null);
  useEffect(
    () =>
      onRequest("pulsar-open-search", (what) => {
        if (what === "filters") {
          from.current = document.activeElement as HTMLElement | null;
          return setOpen(true);
        }
        // In the same press, or iOS keeps its keyboard down.
        flushSync(() => setAsked(true));
        field.current?.focus({ preventScroll: true });
      }),
    []
  );
  // A press from before this was here is answered as it arrives, when the field can't be shown at once.
  useEffect(() => {
    if (asked) field.current?.focus({ preventScroll: true });
  }, [asked]);

  // The filter panel closes on Escape and on a press outside.
  useEffect(() => {
    if (!open && !asked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      if (open) {
        (from.current ?? filterKey.current)?.focus();
        from.current = null;
      } else setAsked(false);
    };
    const onDown = (e: PointerEvent) => {
      if (root.current?.contains(e.target as Node)) return;
      setOpen(false);
      setAsked(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open, asked]);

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
    <div ref={root} className="search-bar on-bar" data-up={up || undefined}>
      <div className="search-strip">
        <label className="search-well">
          <Search size={17} strokeWidth={2.4} className="flex-shrink-0 text-ink/70" aria-hidden />
          <input
            ref={field}
            type="search"
            {...words}
            onFocus={trackKeyboard}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            placeholder="Search artists, albums…"
            aria-label="Search artists, albums and labels"
            enterKeyHint="search"
            className="h-full min-w-0 flex-1 bg-transparent text-[16px] font-medium text-ink outline-none lg:text-[15px] placeholder:text-ink/60"
          />
          {(query || asked) && (
            <button
              type="button"
              onClick={() => {
                onQuery("");
                setAsked(false);
              }}
              aria-label={query ? "Clear search" : "Close search"}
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
          onClick={() => {
            from.current = null;
            setOpen((v) => !v);
          }}
          aria-expanded={open}
          aria-controls="filter-panel"
          aria-label={filtering ? "Filters, on" : "Filters"}
          className="deck-key press-key relative flex h-11 min-w-11 flex-shrink-0 items-center justify-center gap-2 lg:h-10 lg:px-3.5"
        >
          <SlidersHorizontal size={17} strokeWidth={2.3} aria-hidden />
          <span className="key-legend hidden lg:inline">Filters</span>
          {filtering && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-aqua lg:static" aria-hidden />}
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
