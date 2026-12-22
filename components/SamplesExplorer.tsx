"use client";

import { useEffect, useMemo, useState } from "react";
import { lazyPanel } from "@/lib/lazyPanel";
import Link from "next/link";
import { AnimatePresence } from "motion/react";
import { X, Search, Loader2, ArrowRight } from "lucide-react";
import { ClearKey, SongResults } from "./SongResults";
import { SourceRow } from "./SourceRow";
import { useSheetModule } from "@/lib/useSheetModule";
import { onRequest } from "@/lib/events";
import { SamplePage, readMarks } from "./SamplePage";
import { useSampleLookup } from "@/lib/useSampleLookup";
import { useSongSearch } from "@/lib/useSongSearch";
import { mostSampledSources, catalogSamplers, lookupCatalog } from "@/lib/samples-catalog";
import { catalogSongs, type SongKey } from "@/lib/samples-graph";
import type { Release } from "@/lib/types";

// The explainer card is only ever seen inside this panel, and this panel is on
// "/", so its code arrives when the panel opens rather than with the page.
const SampleExplainer = lazyPanel(() => import("./SampleExplainer").then((m) => m.SampleExplainer), {
  loading: () => <div className="mt-6 h-[54px]" aria-hidden />,
});

/**
 * Samples mode — a dedicated way into the sample graph.
 *
 * Browse first, search second. It used to open onto an empty search box with
 * nothing to look at, which meant you had to already know what you wanted to
 * ask — and if you guessed a track with no documented samples, you got a dead
 * end. The records that keep getting lifted from are right there now, one tap
 * from a full breakdown, which is what makes WhoSampled's front page work.
 *
 * Opened globally via the `pulsar-open-samples` event (navbar button).
 */
export function SamplesExplorer({ releases }: { releases: Release[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [marked, setMarked] = useState<{ subject: string; sample: string; mark: string }[]>([]);
  // Stand down once a breakdown opens. This panel covers a phone: left up, it
  // hid the breakdown underneath and nothing appeared to happen.
  const { viewing, looking, miss, lookup, close, forgetMiss, isLooking: busyFor } = useSampleLookup(() => setOpen(false));

  const found = useSongSearch(open ? query : "");

  const sheet = useSheetModule();

  const leaders = useMemo(() => mostSampledSources(8), []);
  const picks = useMemo(() => catalogSamplers(10), []);
  const songs = useMemo(() => catalogSongs(), []);

  // onRequest also takes a navbar press made before this mounted (lib/events).
  useEffect(() => onRequest("pulsar-open-samples", () => setOpen(true)), []);

  // The panel covers the right half on desktop; broadcast so the Pulsar
  // letterhead and navbar shift into the space that's still visible.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("pulsar-samples-open", { detail: open }));
  }, [open]);

  // Surface everything the listener has already timestamped.
  useEffect(() => {
    if (!open) return;
    const all = readMarks();
    setMarked(
      Object.entries(all).map(([k, v]) => {
        const [subject, sample] = k.split("::");
        const fmt = (s?: number) =>
          s == null ? null : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
        const parts = [
          v.inSong != null ? `in song ${fmt(v.inSong)}` : null,
          v.inSource != null ? `original ${fmt(v.inSource)}` : null,
        ].filter(Boolean);
        return { subject, sample, mark: parts.join(" · ") };
      })
    );
  }, [open]);

  // Suggestions span BOTH the Pulsar catalogue and every song in the sample
  // graph. Searching "Edwin Birdsong" or "Chic" used to dead-end because those
  // records aren't releases in the grid — they're only ever sources.
  //
  // Each row also carries how many connections it actually has, and rows that
  // have some sort first. Searching "Lo" used to return eight modern releases
  // with ZERO sample data between them: every tap was a dead end, and the
  // feature looked broken when it was behaving correctly. Now you can see
  // which records will pay off before you tap one.
  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const seen = new Set<string>();
    const out: { item: Release | SongKey; connections: number }[] = [];
    const push = (s: Release | SongKey) => {
      const k = `${s.artist}::${s.title}`.toLowerCase();
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ item: s, connections: lookupCatalog(s.artist, s.title).length });
    };
    for (const r of releases) {
      if (r.artist.toLowerCase().includes(q) || r.title.toLowerCase().includes(q)) push(r);
    }
    for (const s of songs) {
      if (s.artist.toLowerCase().includes(q) || s.title.toLowerCase().includes(q)) push(s);
    }
    // Records with documented connections first; everything else keeps order.
    return out
      .sort((a, b) => (b.connections > 0 ? 1 : 0) - (a.connections > 0 ? 1 : 0))
      .slice(0, 8)
      .map((o) => o.item);
  }, [query, releases, songs]);

  return (
    <>
      {sheet && (
        <sheet.ResponsivePanel
          open={open}
          onClose={() => setOpen(false)}
          label="Samples — songs built from other records"
          width="min(560px, 50vw)"
          height="88dvh"
        >
          <div data-sheet-drag="" className="panel-head touch-none lg:touch-auto">
            <h2 className="panel-title">What&rsquo;s the sample?</h2>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="panel-key">
              <X size={20} aria-hidden />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-8 pt-4">
            <label className="search-well !h-12">
              <Search size={17} strokeWidth={2.4} className="flex-shrink-0 text-ink/75" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  forgetMiss();
                }}
                placeholder="Search a song or artist…"
                aria-label="Search a song or artist"
                className="h-full min-w-0 flex-1 bg-transparent text-[16px] font-medium text-ink placeholder:text-ink/60 focus:outline-none"
              />
              {looking && <Loader2 size={17} className="animate-spin text-ink/80 motion-reduce:animate-none" aria-hidden />}
              {query && (
                <ClearKey
                  onClear={() => {
                    setQuery("");
                    forgetMiss();
                  }}
                />
              )}
            </label>

            {miss && !looking && (
              <p role="status" className="mt-4 text-[15px] leading-relaxed text-ink/80">
                {miss.why === "lost"
                  ? `Couldn’t look up “${miss.title}” just now. Try it again, or `
                  : `No documented samples for “${miss.title}” yet. `}
                <a
                  href={`https://www.whosampled.com/search/?q=${encodeURIComponent(`${miss.artist} ${miss.title}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-ink underline decoration-ink/40 underline-offset-4 hover:decoration-ink"
                >
                  {miss.why === "lost" ? "look it up on WhoSampled" : "Look it up on WhoSampled"}
                </a>
              </p>
            )}

            {found.state !== "off" ? (
              <div className="mt-6">
                <SongResults query={query} matches={suggestions} found={found} busy={busyFor} onOpen={(a, t, art) => void lookup(a, t, art)} />
              </div>
            ) : (
              <>
                <section className="mt-7">
                  <h3 className="album-h">The records everyone samples</h3>
                  <ol className="-mx-2">
                    {leaders.map((row) => (
                      <SourceRow
                        key={`${row.artist}-${row.title}`}
                        artist={row.artist}
                        title={row.title}
                        year={row.year}
                        count={row.count}
                        unit="song"
                        busy={busyFor(row.artist, row.title)}
                        onOpen={() => lookup(row.artist, row.title)}
                      />
                    ))}
                  </ol>
                </section>

                {/* What a sample is. Its player loads only when it is opened. */}
                <div className="mt-6">
                  <SampleExplainer />
                </div>

                <section className="mt-7">
                  <h3 className="album-h">Songs built from the most</h3>
                  <ol className="-mx-2">
                    {picks.map((p) => (
                      <SourceRow
                        key={`${p.artist}-${p.title}`}
                        artist={p.artist}
                        title={p.title}
                        count={p.sources}
                        unit="sample"
                        busy={busyFor(p.artist, p.title)}
                        onOpen={() => lookup(p.artist, p.title)}
                      />
                    ))}
                  </ol>
                </section>

                {/* the timings this listener has marked */}
                {marked.length > 0 && (
                  <section className="mt-7">
                    <h3 className="album-h">Your marked timings</h3>
                    <ul className="divide-y divide-white/10">
                      {marked.map((m) => (
                        <li key={`${m.subject}::${m.sample}`} className="py-3">
                          <p className="truncate text-[15px] font-medium text-ink">{m.subject}</p>
                          <p className="truncate text-[14px] text-ink/75">samples {m.sample}</p>
                          <p className="mt-0.5 font-mono text-[13px] text-aqua">{m.mark}</p>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </>
            )}

            <Link href="/samples" className="deck-key press-key mt-8 flex h-12 items-center justify-center gap-2 text-[15px] font-medium">
              Connect songs, artists and people <ArrowRight size={17} aria-hidden />
            </Link>
          </div>
        </sheet.ResponsivePanel>
      )}

      {/* The full breakdown. Closing it returns to the browse list rather than
          dumping you back on the grid — the explorer is where you were. */}
      <AnimatePresence>
        {viewing && (
          <SamplePage
            subject={viewing.subject}
            samples={viewing.samples}
            releases={releases}
            onClose={() => {
              close();
              setOpen(true);
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}
