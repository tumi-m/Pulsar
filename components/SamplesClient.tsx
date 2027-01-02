"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import { Search, Loader2, Link2, BarChart3, Users, Mic2 } from "lucide-react";
import { SamplePage, readMarks } from "./SamplePage";
import { ConnectPanel, CanonPanel, ArtistPanel, PeoplePanel } from "./SamplesPanels";
import { ClearKey, SongResults } from "./SongResults";
import { SourceRow } from "./SourceRow";
import { lazyPanel } from "@/lib/lazyPanel";
import { usePlate } from "@/lib/usePlate";
import { useSampleLookup } from "@/lib/useSampleLookup";
import { useOwnWords } from "@/lib/useOwnWords";
import { searchLocal, searchNear } from "@/lib/search";
import { useSongSearch } from "@/lib/useSongSearch";
import { mostSampledSources, catalogSamplers } from "@/lib/samples-catalog";
import { catalogSongs, mostSampledArtists, sourceDecades, type SongKey } from "@/lib/samples-graph";
import type { Release } from "@/lib/types";
import { unpack, type Packed } from "@/lib/wire";

const SampleExplainer = lazyPanel(() => import("./SampleExplainer").then((m) => m.SampleExplainer), {
  loading: () => <div className="h-[54px]" aria-hidden />,
});

/** The timings this listener has marked by ear: whose, in what, and where. */
function ownMarks() {
  const at = (s?: number) => (s == null ? null : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);
  return Object.entries(readMarks()).map(([k, v]) => {
    const [subject, sample] = k.split("::");
    return {
      subject,
      sample,
      mark: [v.inSong != null && `${at(v.inSong)} in the song`, v.inSource != null && `${at(v.inSource)} in the original`].filter(Boolean).join(", "),
    };
  });
}

type Tab = "lookup" | "connect" | "canon" | "artist" | "people";

const TABS: { id: Tab; label: string; icon: typeof Search }[] = [
  { id: "lookup", label: "Look up", icon: Search },
  { id: "connect", label: "Connect", icon: Link2 },
  { id: "canon", label: "Most sampled", icon: BarChart3 },
  { id: "artist", label: "Artist", icon: Mic2 },
  { id: "people", label: "People", icon: Users },
];

/**
 * The /samples experience — deep-linkable home of the sample graph.
 *
 * Three modes:
 *   - Lookup: what does a song sample / what sampled it (catalog + MusicBrainz)
 *   - Connect: the shortest sample path between ANY two songs — pure graph,
 *     instant, offline. Plus the records any two songs both sample.
 *   - Canon: most-sampled artists and source decades from the curated graph.
 */
export function SamplesClient({
  sent,
  initial,
}: {
  sent: Packed[];
  initial: { artist: string; title: string } | null;
}) {
  const releases = useMemo(() => sent.map(unpack), [sent]);
  const plate = useRef<HTMLElement>(null);
  usePlate(plate);
  const [tab, setTab] = useState<Tab>("lookup");
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const words = useOwnWords(field, query, (q) => {
    setQuery(q);
    if (q) setTab("lookup");
  });
  const { viewing, looking: lookingUp, miss, lookup, close, isLooking: looking } = useSampleLookup();

  const leaders = useMemo(() => mostSampledSources(10), []);
  const picks = useMemo(() => catalogSamplers(10), []);
  const artists = useMemo(() => mostSampledArtists(8), []);
  const decades = useMemo(() => sourceDecades(), []);
  const songs = useMemo(() => catalogSongs(), []);

  // Suggestions span BOTH the Pulsar catalogue and every song in the sample
  // graph — searching "Edwin Birdsong" now works, where before it dead-ended.
  const suggest = useMemo(() => {
    const seen = new Set<string>();
    const key = (a: string, t: string) => `${a.toLowerCase()}::${t.toLowerCase()}`;
    // Looked through by name alone: "soul" here is a title, not every soul record.
    const all: { artist: string; title: string; it: Release | SongKey }[] = [];
    for (const r of releases) {
      if (seen.has(key(r.artist, r.title))) continue;
      seen.add(key(r.artist, r.title));
      all.push({ artist: r.artist, title: r.title, it: r });
    }
    for (const s of songs) {
      if (seen.has(key(s.artist, s.title))) continue;
      seen.add(key(s.artist, s.title));
      all.push({ artist: s.artist, title: s.title, it: s });
    }
    return (q: string) => {
      if (q.trim().length < 2) return [] as (Release | SongKey)[];
      // As the wall's search does it: "jay z", "asap", and a slip or two forgiven.
      const hits = searchLocal(all, q);
      return (hits.length ? hits : searchNear(all, q)).slice(0, 8).map((s) => s.it);
    };
  }, [releases, songs]);

  // Read again when a breakdown closes: that is where they are marked.
  const [marks, setMarks] = useState<ReturnType<typeof ownMarks>>([]);
  useEffect(() => {
    if (!viewing) setMarks(ownMarks());
  }, [viewing]);

  // Deep link: ?artist=&title= opens the breakdown straight away.
  useEffect(() => {
    if (initial) void lookup(initial.artist, initial.title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const matches = suggest(query);
  const found = useSongSearch(query);

  return (
    <div className="relative z-10">
      <section ref={plate} className="hero hero-page">
        <div className="hero-dusk" aria-hidden />
        <div className="mx-auto flex max-w-3xl flex-col items-center text-center">
          <h1 className="hero-title">
            What&rsquo;s the sample?
          </h1>
          <p className="mt-5 max-w-[50ch] text-[16px] leading-relaxed text-cream/85 md:text-[18px]">
            Hear what a song was built from, what was built from it, and how any two songs are connected.
          </p>
          <label className="search-well mt-8 !h-14 w-full !flex-none max-w-xl !px-5 text-left">
            <Search size={19} strokeWidth={2.4} className="flex-shrink-0 text-ink/75" aria-hidden />
            <input
              ref={field}
              type="search"
              {...words}
              placeholder="Search a song or artist…"
              aria-label="Search a song or artist"
              className="h-full min-w-0 flex-1 bg-transparent text-[17px] font-medium text-ink placeholder:text-ink/60 focus:outline-none"
            />
            {lookingUp && <Loader2 size={18} className="animate-spin text-ink/80 motion-reduce:animate-none" aria-hidden />}
            {query && <ClearKey onClear={() => setQuery("")} />}
          </label>
        </div>
      </section>

      {/* the ways in: one strip, which scrolls sideways when it doesn't fit */}
      <div>
        <div role="group" aria-label="Explore samples" className="scrollbar-none mx-auto flex max-w-5xl gap-1 overflow-x-auto px-3 py-2 md:justify-center md:px-6">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-pressed={tab === id}
              className="pick min-h-11 px-4 text-[15px]"
            >
              <Icon size={16} strokeWidth={2.2} aria-hidden /> {label}
            </button>
          ))}
        </div>
      </div>

      <div className="page-foot mx-auto max-w-5xl px-4 pb-[calc(var(--page-foot)_+_40px)] pt-7 md:px-7">
        {/* Lookup feedback lives outside the tabs: Connect, Artist, Canon and
            People all call lookup() too, and a miss from any of them has to
            say which track it was. */}
        <div aria-live="polite">
          {/* A row that was pressed has a spinner of its own. A line here as well
              pushed the list down under the finger, so only a link that came with
              a song in it, which has no row, says so in the open. */}
          {lookingUp && !viewing && (
            <p className={lookingUp.title === initial?.title && !query ? "mb-5 text-[15px] text-ink/80" : "sr-only"}>Looking up {lookingUp.title}…</p>
          )}
          {miss?.why === "lost" && (
            <div className="mb-7 flex max-w-2xl flex-wrap items-center gap-x-5 gap-y-3">
              <p className="text-[18px] font-semibold leading-snug">Couldn&rsquo;t look up &ldquo;{miss.title}&rdquo; just now</p>
              <button type="button" onClick={() => void lookup(miss.artist, miss.title)} className="deck-key press-key h-11 px-5 text-[15px] font-medium">
                Try again
              </button>
            </div>
          )}
          {miss?.why === "none" && (
            <div className="mb-7 max-w-2xl">
              <p className="text-[18px] font-semibold leading-snug">
                No documented samples for {miss.title} by {miss.artist}
              </p>
              <p className="mt-1.5 text-[15px] leading-relaxed text-ink/80">
                Well-known records resolve and deep cuts often don&rsquo;t: the data is a hand-checked catalogue plus
                MusicBrainz.{" "}
                <a
                  href={`https://www.whosampled.com/search/?q=${encodeURIComponent(`${miss.artist} ${miss.title}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-ink underline decoration-ink/40 underline-offset-4 hover:decoration-ink"
                >
                  Look it up on WhoSampled
                </a>
              </p>
            </div>
          )}
        </div>

        {tab === "lookup" &&
          (found.state !== "off" ? (
            <SongResults query={query} matches={matches} found={found} busy={looking} onOpen={(a, t, art) => void lookup(a, t, art)} wide />
          ) : (
            <div className="grid grid-cols-1 gap-10 md:grid-cols-2 md:gap-12">
              <section>
                <h2 className="album-h">The records everyone samples</h2>
                <ol className="-mx-2">
                  {leaders.map((row) => (
                    <SourceRow
                      key={`${row.artist}-${row.title}`}
                      artist={row.artist}
                      title={row.title}
                      year={row.year}
                      count={row.count}
                      unit="song"
                      busy={looking(row.artist, row.title)}
                      onOpen={() => lookup(row.artist, row.title)}
                    />
                  ))}
                </ol>
              </section>
              <section>
                <h2 className="album-h">Songs built from the most</h2>
                <ol className="-mx-2">
                  {picks.map((p) => (
                    <SourceRow
                      key={`${p.artist}-${p.title}`}
                      artist={p.artist}
                      title={p.title}
                      count={p.sources}
                      unit="sample"
                      busy={looking(p.artist, p.title)}
                      onOpen={() => lookup(p.artist, p.title)}
                    />
                  ))}
                </ol>
              </section>
              {/* What a sample is. Its player loads only when it is opened. */}
              <section>
                <SampleExplainer />
              </section>
              {marks.length > 0 && (
                <section>
                  <h2 className="album-h">Timings you marked</h2>
                  <ul>
                    {marks.map((m) => (
                      <li key={`${m.subject}::${m.sample}`} className="py-3">
                        <p className="truncate text-[15px] font-medium text-ink">{m.subject}</p>
                        <p className="truncate text-[14px] text-ink/75">Samples {m.sample}</p>
                        <p className="mt-0.5 text-[14px] tabular-nums text-aqua">{m.mark}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          ))}

        {tab === "connect" && <ConnectPanel suggest={suggest} lookup={lookup} />}
        {tab === "canon" && <CanonPanel artists={artists} decades={decades} />}
        {tab === "artist" && <ArtistPanel suggest={suggest} lookup={lookup} />}
        {tab === "people" && <PeoplePanel releases={releases} />}

        <p className="mt-14 text-[14px] text-ink/70">
          Sample data from a hand-checked catalogue and MusicBrainz, artwork from the Cover Art Archive.
        </p>
      </div>

      {/* full breakdown overlay */}
      <AnimatePresence>
        {viewing && (
          <SamplePage
            subject={viewing.subject}
            samples={viewing.samples}
            releases={releases}
            onClose={close}
            addressed
            onLookup={(artist, title) => lookup(artist, title)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
