"use client";

import { useMemo } from "react";
import { X } from "lucide-react";
import { SourceRow } from "./SourceRow";
import { lookupKey } from "@/lib/samples-match";
import { lookupCatalog } from "@/lib/samples-catalog";
import type { SongSearch } from "@/lib/useSongSearch";
import type { Release } from "@/lib/types";

type Match = Pick<Release, "artist" | "title"> & { artwork_url?: string };

/**
 * What the sample search found: Pulsar's own records first, with how many
 * samples it knows of each, then every other song there is. Looking one of
 * those up asks MusicBrainz.
 */
export function SongResults({
  query,
  matches,
  found,
  busy,
  onOpen,
  wide = false,
}: {
  query: string;
  matches: readonly Match[];
  found: SongSearch;
  busy: (artist: string, title: string) => boolean;
  onOpen: (artist: string, title: string, artwork?: string) => void;
  /** Two columns where there is room, straight under the page's own title. */
  wide?: boolean;
}) {
  const list = wide ? "-mx-2 grid grid-cols-1 gap-x-8 md:grid-cols-2" : "-mx-2";
  const others = useMemo(() => {
    const have = new Set(matches.map((m) => lookupKey(m.artist, m.title)));
    return found.songs.filter((s) => !have.has(lookupKey(s.artist, s.title)));
  }, [matches, found.songs]);
  const said = query.trim();
  const Head = wide ? "h2" : "h3";

  return (
    <div className="grid auto-rows-max grid-cols-1 gap-8" aria-busy={found.state === "looking" || undefined}>
      {matches.length > 0 && (
        <section>
          <Head className="album-h">In Pulsar</Head>
          <ul className={list}>
            {matches.map((r) => (
              <SourceRow
                key={`${r.artist}-${r.title}`}
                artist={r.artist}
                title={r.title}
                count={lookupCatalog(r.artist, r.title).length}
                artwork={r.artwork_url}
                busy={busy(r.artist, r.title)}
                onOpen={() => onOpen(r.artist, r.title, r.artwork_url)}
              />
            ))}
          </ul>
        </section>
      )}

      {(found.state === "looking" || others.length > 0) && (
        <section>
          <Head className="album-h">{matches.length > 0 ? "Everywhere else" : "Songs"}</Head>
          <ul className={list}>
            {found.state === "looking"
              ? [58, 44, 66, 50].map((w) => (
                  <li key={w} className="flex items-center gap-3.5 p-2" aria-hidden>
                    <span className="skeleton h-14 w-14 flex-shrink-0" />
                    <span className="grid auto-rows-max grid-cols-1 gap-2 min-w-0 flex-1">
                      <span className="skeleton block h-3.5" style={{ width: `${w}%` }} />
                      <span className="skeleton block h-3" style={{ width: `${w * 0.6}%` }} />
                    </span>
                  </li>
                ))
              : others.map((s) => (
                  <SourceRow
                    key={`${s.artist}-${s.title}`}
                    artist={s.artist}
                    title={s.title}
                    year={s.year}
                    // Unknown isn't none: only a count worth having is shown.
                    count={lookupCatalog(s.artist, s.title).length || undefined}
                    artwork={s.artwork}
                    busy={busy(s.artist, s.title)}
                    onOpen={() => onOpen(s.artist, s.title, s.artwork)}
                  />
                ))}
          </ul>
        </section>
      )}

      <div role="status" className="empty:hidden">
        {found.state === "looking" && <span className="sr-only">Looking for {said}</span>}
        {found.state === "done" && !others.length && !matches.length && (
          <p className="max-w-[56ch] text-[15px] leading-relaxed text-ink/80">
            No song called &ldquo;{said}&rdquo; turned up. Check the spelling, or try the artist&rsquo;s name on its own.
          </p>
        )}
        {found.state === "lost" && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <p className="text-[15px] text-ink/80">
              {matches.length > 0 ? "The search outside Pulsar didn’t answer." : "The search didn’t answer. Pulsar’s own records have nothing by that name."}
            </p>
            <button type="button" onClick={found.again} className="deck-key press-key h-11 px-5 text-[15px] font-medium">
              Try again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Empties a search box. The browser's own is a blue cross on a purple page. */
export function ClearKey({ onClear }: { onClear: () => void }) {
  return (
    <button
      type="button"
      onClick={onClear}
      aria-label="Clear search"
      className="press-key -mr-2 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-ink/75 hover:text-ink"
    >
      <X size={17} aria-hidden />
    </button>
  );
}
