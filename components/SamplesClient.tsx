"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import { Search, Loader2, Link2, BarChart3, Users, Mic2 } from "lucide-react";
import { SamplePage, type SampleRef, type SampleSubject } from "./SamplePage";
import { ConnectPanel, CanonPanel, ArtistPanel, PeoplePanel } from "./SamplesPanels";
import { SourceRow } from "./SourceRow";
import { usePlate } from "@/lib/usePlate";
import { mostSampledSources, catalogSamplers, lookupCatalog } from "@/lib/samples-catalog";
import { catalogSongs, mostSampledArtists, sourceDecades, type SongKey } from "@/lib/samples-graph";
import type { Release } from "@/lib/types";

type Tab = "lookup" | "connect" | "canon" | "artist" | "people";

const TABS: { id: Tab; label: string; icon: typeof Search }[] = [
  { id: "lookup", label: "Look up", icon: Search },
  { id: "connect", label: "Connect", icon: Link2 },
  { id: "canon", label: "The canon", icon: BarChart3 },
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
  releases,
  initial,
}: {
  releases: Release[];
  initial: { artist: string; title: string } | null;
}) {
  const plate = useRef<HTMLElement>(null);
  usePlate(plate);
  const [tab, setTab] = useState<Tab>("lookup");
  /** What the most recent lookup was for — feedback names it, whichever tab fired it. */
  const [lastLookup, setLastLookup] = useState<{ artist: string; title: string } | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [, setResult] = useState<{ subject: SampleSubject; samples: SampleRef[] } | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [viewing, setViewing] = useState<{ subject: SampleSubject; samples: SampleRef[] } | null>(null);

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
    const all: (Release | (SongKey & { artwork_url?: string }))[] = [];
    for (const r of releases) {
      if (seen.has(key(r.artist, r.title))) continue;
      seen.add(key(r.artist, r.title));
      all.push(r);
    }
    for (const s of songs) {
      if (seen.has(key(s.artist, s.title))) continue;
      seen.add(key(s.artist, s.title));
      all.push(s);
    }
    return (q: string) => {
      const t = q.trim().toLowerCase();
      if (t.length < 2) return [] as (Release | SongKey)[];
      return all
        .filter((s) => s.artist.toLowerCase().includes(t) || s.title.toLowerCase().includes(t))
        .slice(0, 8);
    };
  }, [releases, songs]);

  async function lookup(artist: string, title: string, artwork?: string) {
    setLastLookup({ artist, title });
    setBusy(true);
    setNotFound(false);
    setResult(null);
    try {
      const res = await fetch(
        `/api/samples?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`
      );
      const data = await res.json();
      const samples: SampleRef[] = Array.isArray(data.samples) ? data.samples : [];
      if (samples.length) {
        const subject: SampleSubject = {
          artist,
          title,
          artwork_url:
            artwork ?? `/api/artwork?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`,
        };
        setResult({ subject, samples });
        setViewing({ subject, samples });
      } else {
        setNotFound(true);
      }
    } catch {
      setNotFound(true);
    } finally {
      setBusy(false);
    }
  }

  // Deep link: ?artist=&title= opens the breakdown straight away.
  useEffect(() => {
    if (initial) lookup(initial.artist, initial.title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const matches = suggest(query);
  const looking = (artist: string, title: string) =>
    busy && lastLookup?.artist === artist && lastLookup.title === title;

  return (
    <div className="relative z-10">
      {/* The machine's front, as on the home page: the question and its field. */}
      <section ref={plate} className="hero-plate housing">
        <div className="mx-auto max-w-5xl px-4 pb-7 pt-[84px] md:px-7 md:pb-10 md:pt-[104px]">
          <h1 className="hero-title" style={{ fontStretch: "110%", fontSize: "clamp(34px, 6vw, 76px)" }}>
            What&rsquo;s the sample?
          </h1>
          <p className="mt-3 max-w-[56ch] text-[16px] leading-relaxed md:text-[18px]">
            Hear what a song was built from, what was built from it, and how any two songs are connected.
          </p>
          <label className="search-well mt-6 !h-14 max-w-2xl">
            <Search size={19} strokeWidth={2.4} className="flex-shrink-0 text-ink/75" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setTab("lookup");
              }}
              placeholder="Search a song or artist…"
              aria-label="Search a song or artist"
              className="h-full min-w-0 flex-1 bg-transparent text-[17px] font-medium text-ink placeholder:text-ink/60 focus:outline-none"
            />
            {busy && <Loader2 size={18} className="animate-spin text-ink/80 motion-reduce:animate-none" aria-hidden />}
          </label>
        </div>
        <div className="housing-trim" aria-hidden />
      </section>

      {/* the ways in: one strip, which scrolls sideways when it doesn't fit */}
      <div className="border-b border-white/10 bg-deck-800">
        <div role="group" aria-label="Explore samples" className="scrollbar-none mx-auto flex max-w-5xl gap-1 overflow-x-auto px-3 py-2 md:px-6">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-pressed={tab === id}
              className={`flex min-h-11 flex-shrink-0 items-center gap-2 rounded-[8px] px-3.5 text-[15px] font-semibold transition-colors duration-instant ${
                tab === id ? "bg-chrome-100 text-deck" : "text-ink/75 hover:text-ink active:bg-white/[0.08]"
              }`}
            >
              <Icon size={16} strokeWidth={2.2} aria-hidden /> {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-4 pb-24 pt-7 md:px-7">
        {/* Lookup feedback lives outside the tabs: Connect, Artist, Canon and
            People all call lookup() too, and a miss from any of them has to
            say which track it was. */}
        <div aria-live="polite">
          {busy && lastLookup && <p className="mb-5 text-[15px] text-ink/80">Looking up {lastLookup.title}…</p>}
          {notFound && lastLookup && (
            <div className="mb-7 max-w-2xl">
              <p className="text-[18px] font-bold leading-snug">
                No documented samples for {lastLookup.title} by {lastLookup.artist}
              </p>
              <p className="mt-1.5 text-[15px] leading-relaxed text-ink/80">
                Well-known records resolve and deep cuts often don&rsquo;t: the data is a hand-checked catalogue plus
                MusicBrainz.{" "}
                <a
                  href={`https://www.whosampled.com/search/?q=${encodeURIComponent(`${lastLookup.artist} ${lastLookup.title}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-ink underline decoration-ink/40 underline-offset-4 hover:decoration-ink"
                >
                  Look it up on WhoSampled
                </a>
              </p>
            </div>
          )}
        </div>

        {tab === "lookup" &&
          (matches.length > 0 ? (
            <section>
              <h2 className="album-h">Matches</h2>
              <ul className="-mx-2 grid grid-cols-1 gap-x-8 md:grid-cols-2">
                {matches.map((r) => (
                  <SourceRow
                    key={`${r.artist}-${r.title}`}
                    artist={r.artist}
                    title={r.title}
                    unit="sample"
                    count={lookupCatalog(r.artist, r.title).length}
                    artwork={"artwork_url" in r ? r.artwork_url : undefined}
                    busy={looking(r.artist, r.title)}
                    onOpen={() => lookup(r.artist, r.title, "artwork_url" in r ? r.artwork_url : undefined)}
                  />
                ))}
              </ul>
            </section>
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
            onClose={() => setViewing(null)}
            onLookup={(artist, title) => lookup(artist, title)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
