"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { AnimatePresence } from "motion/react";
import { X, Search, Loader2, ArrowRight } from "lucide-react";
import { SourceRow } from "./SourceRow";
import { useSheetModule } from "@/lib/useSheetModule";
import { onRequest } from "@/lib/events";
import { SamplePage, readMarks, type SampleRef, type SampleSubject } from "./SamplePage";
import { mostSampledSources, catalogSamplers, lookupCatalog } from "@/lib/samples-catalog";
import { catalogSongs, type SongKey } from "@/lib/samples-graph";
import type { Release } from "@/lib/types";

// The explainer card is only ever seen inside this panel, and this panel is on
// "/", so its code arrives when the panel opens rather than with the page. A
// chunk that fails to load (offline) renders nothing instead of throwing to
// the route's error boundary.
const SampleExplainer = dynamic(
  () => import("./SampleExplainer").then((m) => m.SampleExplainer, () => () => null),
  { ssr: false, loading: () => <div className="mt-6 h-[54px]" aria-hidden /> },
);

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
  const [busy, setBusy] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [marked, setMarked] = useState<{ subject: string; sample: string; mark: string }[]>([]);
  const [viewing, setViewing] = useState<{ subject: SampleSubject; samples: SampleRef[] } | null>(null);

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

  /** Look up a track and go straight into the breakdown — one tap, not two. */
  async function lookup(artist: string, title: string, artwork?: string) {
    setBusy(`${artist}::${title}`);
    setNotFound(false);
    try {
      const res = await fetch(
        `/api/samples?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`
      );
      const data = await res.json();
      const samples: SampleRef[] = Array.isArray(data.samples) ? data.samples : [];
      if (samples.length) {
        setViewing({
          subject: {
            artist,
            title,
            artwork_url:
              artwork ??
              `/api/artwork?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`,
          },
          samples,
        });
        // Stand down so the breakdown is actually visible. This panel is
        // `fixed inset-0` and fully opaque on a phone; leaving it up rendered
        // the entire breakdown underneath it and nothing appeared to happen —
        // which is exactly the "samples still doesn't work" report.
        setOpen(false);
      } else {
        setNotFound(true);
      }
    } catch {
      setNotFound(true);
    } finally {
      setBusy(null);
    }
  }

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
    if (q.length < 2) return [] as { item: Release | SongKey; connections: number }[];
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
      .slice(0, 8);
  }, [query, releases, songs]);

  /** True when the query matched only records we have nothing to say about. */
  const allSuggestionsEmpty =
    suggestions.length > 0 && suggestions.every((s) => s.connections === 0);

  // Typing something the catalogue has never heard of produced no suggestions
  // and no message — the panel looked exactly as it had before you typed, so
  // the search read as broken rather than as empty-handed.
  const noSuggestions = query.trim().length >= 2 && suggestions.length === 0;

  const busyFor = (artist: string, title: string) => busy === `${artist}::${title}`;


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
                  setNotFound(false);
                }}
                placeholder="Search a song or artist…"
                aria-label="Search a song or artist"
                className="h-full min-w-0 flex-1 bg-transparent text-[16px] font-medium text-ink placeholder:text-ink/60 focus:outline-none"
              />
              {busy && <Loader2 size={17} className="animate-spin text-ink/80 motion-reduce:animate-none" aria-hidden />}
            </label>

            {(notFound || noSuggestions || allSuggestionsEmpty) && !busy && (
              <p role="status" className="mt-4 text-[15px] leading-relaxed text-ink/80">
                {notFound
                  ? "No documented samples for that track yet. "
                  : noSuggestions
                    ? `Nothing in the catalogue matches “${query.trim()}”. Try the artist’s name on its own, or `
                    : "None of these have documented samples yet. "}
                <a
                  href={`https://www.whosampled.com/search/?q=${encodeURIComponent(query.trim())}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-ink underline decoration-ink/40 underline-offset-4 hover:decoration-ink"
                >
                  {noSuggestions && !notFound ? "look it up on WhoSampled" : "Look it up on WhoSampled"}
                </a>
              </p>
            )}

            {suggestions.length > 0 ? (
              // Each row says what it will actually give you: those with
              // documented connections come first, with their count.
              <ul className="-mx-2 mt-3">
                {suggestions.map(({ item: r, connections }) => (
                  <SourceRow
                    key={`${r.artist}-${r.title}`}
                    artist={r.artist}
                    title={r.title}
                    count={connections}
                    unit="sample"
                    artwork={"artwork_url" in r ? r.artwork_url : undefined}
                    busy={busyFor(r.artist, r.title)}
                    onOpen={() => lookup(r.artist, r.title, "artwork_url" in r ? r.artwork_url : undefined)}
                  />
                ))}
              </ul>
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
                          <p className="truncate text-[15px] font-semibold text-ink">{m.subject}</p>
                          <p className="truncate text-[14px] text-ink/75">samples {m.sample}</p>
                          <p className="mt-0.5 font-mono text-[13px] text-lcd">{m.mark}</p>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </>
            )}

            <Link href="/samples" className="deck-key press-key mt-8 flex h-12 items-center justify-center gap-2 text-[15px] font-semibold">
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
              setViewing(null);
              setOpen(true);
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}
