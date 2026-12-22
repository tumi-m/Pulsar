"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ArrowDown } from "lucide-react";
import { connectSongs, artistProfile, type ArtistRow, type DecadeRow, type SongKey } from "@/lib/samples-graph";
import { buildCreditGraph, topPeople, type CreditRole } from "@/lib/credits";
import { Segmented } from "./Segmented";
import { SourceRow } from "./SourceRow";
import type { Release } from "@/lib/types";

interface Suggest {
  (q: string): { artist: string; title: string; artwork_url?: string }[];
}

const FIELD =
  "h-14 w-full rounded-lg bg-black/45 px-4 text-[17px] text-ink shadow-[inset_0_2px_5px_rgba(0,0,0,0.7)] ring-1 ring-white/[0.14] placeholder:text-ink/60 focus:outline-none focus:ring-2 focus:ring-sony";

/** A field's matches, dropped under it. */
function Matches({ children }: { children: ReactNode }) {
  return (
    <ul className="absolute z-20 mt-1.5 max-h-72 w-full overflow-auto rounded-lg border border-white/[0.14] bg-deck-700 p-1.5 shadow-[0_16px_36px_rgba(0,0,0,0.55)]">
      {children}
    </ul>
  );
}

function SongPicker({
  label,
  value,
  onSelect,
  suggest,
}: {
  label: string;
  value: SongKey | null;
  onSelect: (s: SongKey | null) => void;
  suggest: Suggest;
}) {
  const [q, setQ] = useState("");
  const results = useMemo(() => (q.length >= 2 ? suggest(q) : []), [q, suggest]);

  return (
    <div className="min-w-0 flex-1">
      <p className="mb-2 text-[15px] font-semibold">{label}</p>
      {value ? (
        <button
          type="button"
          onClick={() => onSelect(null)}
          className="deck-key press-key flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[16px] font-semibold leading-snug">{value.title}</span>
            <span className="block truncate text-[14px] text-ink/75">{value.artist}</span>
          </span>
          <span className="flex-shrink-0 text-[14px] font-semibold text-sony">Change</span>
        </button>
      ) : (
        <div className="relative">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Pick a song…" aria-label={label} className={FIELD} />
          {results.length > 0 && (
            <Matches>
              {results.map((r) => (
                <li key={`${r.artist}-${r.title}`}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelect({ artist: r.artist, title: r.title });
                      setQ("");
                    }}
                    className="min-h-12 w-full rounded-md px-3 py-1.5 text-left hover:bg-white/[0.08]"
                  >
                    <span className="block truncate text-[15px] font-semibold text-ink">{r.title}</span>
                    <span className="block truncate text-[14px] text-ink/75">{r.artist}</span>
                  </button>
                </li>
              ))}
            </Matches>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The Connect tab: how are THESE two songs related? Finds the shortest sample
 * path between any two songs in the graph, or falls back to the records they
 * both sample.
 */
export function ConnectPanel({
  suggest,
  lookup,
}: {
  suggest: Suggest;
  lookup: (artist: string, title: string) => void;
}) {
  const [a, setA] = useState<SongKey | null>(null);
  const [b, setB] = useState<SongKey | null>(null);
  // Computed locally: connectSongs is pure and instant, no fetch round-trip.
  const result = useMemo(() => (a && b ? connectSongs(a.artist, a.title, b.artist, b.title) : null), [a, b]);
  const hops = (result?.path.length ?? 1) - 1;

  return (
    <div className="max-w-3xl">
      <h2 className="album-h">How are two songs connected?</h2>
      <div className="flex flex-col gap-5 md:flex-row">
        <SongPicker label="First song" value={a} onSelect={setA} suggest={suggest} />
        <SongPicker label="Second song" value={b} onSelect={setB} suggest={suggest} />
      </div>

      <div className="mt-8" aria-live="polite">
        {!result ? (
          <p className="text-[15px] text-ink/75">Pick two songs to trace the records between them.</p>
        ) : result.found ? (
          <>
            <h3 className="album-h">
              {hops} {hops === 1 ? "sample" : "samples"} apart
            </h3>
            <ol className="-mx-2">
              {result.path.map((n, i) => (
                <PathStep key={n.id} first={i === 0} replayed={Boolean(n.partial)}>
                  <SourceRow artist={n.artist} title={n.title} year={n.year} onOpen={() => lookup(n.artist, n.title)} />
                </PathStep>
              ))}
            </ol>
          </>
        ) : result.commonSources.length > 0 ? (
          <>
            <h3 className="album-h">Both sample {result.commonSources.length === 1 ? "this record" : "these records"}</h3>
            <ul className="-mx-2">
              {result.commonSources.map((s) => (
                <SourceRow key={`${s.artist}-${s.title}`} artist={s.artist} title={s.title} onOpen={() => lookup(s.artist, s.title)} />
              ))}
            </ul>
          </>
        ) : (
          <p className="text-[15px] leading-relaxed text-ink/80">
            No documented connection between these two yet. Try songs from the canon, or look each one up.
          </p>
        )}
      </div>
    </div>
  );
}

/** One record on a sample path, with the link that leads to it. */
function PathStep({ first, replayed, children }: { first: boolean; replayed: boolean; children: ReactNode }) {
  return (
    <>
      {!first && (
        <li className="flex items-center gap-3 py-0.5 pl-[27px] text-[14px] text-ink/75">
          <ArrowDown size={18} className="flex-shrink-0 text-sony" aria-hidden />
          {replayed ? "replayed, not lifted" : "sample"}
        </li>
      )}
      {children}
    </>
  );
}

/**
 * The Canon tab: which artists get sampled the most, and which decades the
 * records keep being pulled from.
 */
export function CanonPanel({ artists, decades }: { artists: ArtistRow[]; decades: DecadeRow[] }) {
  const maxDecade = Math.max(1, ...decades.map((d) => d.count));

  return (
    <div className="grid grid-cols-1 gap-10 md:grid-cols-2 md:gap-12">
      <section className="min-w-0">
        <h2 className="album-h">Most sampled artists</h2>
        <ol className="divide-y divide-white/10">
          {artists.map((row) => (
            <li key={row.artist} className="flex items-baseline gap-4 py-3">
              <span className="min-w-0 flex-1 truncate text-[17px] font-semibold text-ink">{row.artist}</span>
              <span className="flex-shrink-0 text-[14px] tabular-nums text-ink/80">
                {row.sampledCount} {row.sampledCount === 1 ? "song" : "songs"}
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section className="min-w-0">
        <h2 className="album-h">Where the samples come from</h2>
        <p className="mb-4 text-[15px] text-ink/75">Sampled records by the decade they came out.</p>
        <ol className="space-y-2.5">
          {decades.map((d) => (
            <li key={d.decade} className="grid grid-cols-[58px_1fr_28px] items-center gap-3 text-[15px] tabular-nums">
              <span className="font-semibold text-ink">{d.decade}</span>
              <span className="h-6 rounded-[3px] bg-white/[0.06]" aria-hidden>
                <span className="block h-full rounded-[3px] bg-sony" style={{ width: `${(d.count / maxDecade) * 100}%` }} />
              </span>
              <span className="text-right text-ink/85">{d.count}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

/**
 * The Artist tab: one artist, both directions. Every record their songs lift
 * from, and every song that lifts from them. artistProfile is a synchronous
 * graph walk, so there is no fetch.
 */
export function ArtistPanel({
  suggest,
  lookup,
}: {
  suggest: Suggest;
  lookup: (artist: string, title: string) => void;
}) {
  const [q, setQ] = useState("");
  const [artist, setArtist] = useState<string | null>(null);
  const results = useMemo(() => (q.length >= 2 ? suggest(q) : []), [q, suggest]);
  const profile = useMemo(() => (artist ? artistProfile(artist) : null), [artist]);

  // Artists, not songs: the suggestions' artist field, once each.
  const names = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of results) {
      const a = r.artist.trim();
      if (a && !seen.has(a.toLowerCase())) seen.set(a.toLowerCase(), a);
    }
    return [...seen.values()].slice(0, 6);
  }, [results]);

  const choose = (name: string) => {
    setArtist(name);
    setQ("");
  };

  return (
    <div>
      <div className="relative max-w-2xl">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search an artist…" aria-label="Search an artist" className={FIELD} />
        {names.length > 0 && (
          <Matches>
            {names.map((a) => (
              <li key={a}>
                <button
                  type="button"
                  onClick={() => choose(a)}
                  className="min-h-12 w-full truncate rounded-md px-3 text-left text-[16px] font-semibold text-ink hover:bg-white/[0.08]"
                >
                  {a}
                </button>
              </li>
            ))}
          </Matches>
        )}
      </div>

      {!profile && (
        <div className="mt-6 flex flex-wrap gap-2">
          {["James Brown", "Kanye West", "Daft Punk", "The Winstons"].map((a) => (
            <button key={a} type="button" onClick={() => choose(a)} className="deck-key press-key h-11 px-4 text-[15px] font-semibold">
              {a}
            </button>
          ))}
        </div>
      )}

      {profile && (
        <div className="mt-8">
          <h2 className="font-wide text-[30px] font-extrabold leading-tight tracking-[-0.02em] md:text-[40px]">{profile.artist}</h2>
          {profile.samples.length === 0 && profile.sampledBy.length === 0 ? (
            <p className="mt-2 text-[15px] leading-relaxed text-ink/80">Not in the sample catalogue yet.</p>
          ) : (
            <>
              <p className="mt-1.5 text-[16px] text-ink/80">
                {[
                  profile.samplingCount && `Samples ${profile.samplingCount} ${profile.samplingCount === 1 ? "record" : "records"}`,
                  profile.sampledCount && `${profile.samplingCount ? "sampled" : "Sampled"} by ${profile.sampledCount} ${profile.sampledCount === 1 ? "song" : "songs"}`,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </p>
              <div className="mt-8 grid grid-cols-1 gap-10 md:grid-cols-2 md:gap-12">
                {profile.samples.length > 0 && (
                  <section className="min-w-0">
                    <h3 className="album-h">What they sample</h3>
                    <ul className="-mx-2">
                      {profile.samples.map((e, i) => (
                        <SourceRow key={`s-${i}`} artist={e.artist} title={e.title} year={e.year} note={e.note} onOpen={() => lookup(e.artist, e.title)} />
                      ))}
                    </ul>
                  </section>
                )}
                {profile.sampledBy.length > 0 && (
                  <section className="min-w-0">
                    <h3 className="album-h">Who sampled them</h3>
                    <ul className="-mx-2">
                      {profile.sampledBy.map((e, i) => (
                        <SourceRow key={`b-${i}`} artist={e.artist} title={e.title} year={e.year} note={e.note} onOpen={() => lookup(e.artist, e.title)} />
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ── People tab: the credit graph, surfaced ──────────────────────

const ROLES = [
  { id: "all", label: "All" },
  { id: "producer", label: "Producers" },
  { id: "remixer", label: "Remixers" },
  { id: "featured", label: "Featured" },
  { id: "main", label: "Artists" },
] as const;

const ROLE_NOUN: Record<CreditRole, [one: string, many: string]> = {
  main: ["record", "records"],
  featured: ["feature", "features"],
  producer: ["production", "productions"],
  remixer: ["remix", "remixes"],
};

/**
 * The People tab: who is running the scene right now. Built from the credit
 * graph over the catalogue; producers weigh heaviest, then remixers, featured
 * artists and main credits. Every name comes from the artist and title strings
 * (no API, no model).
 */
export function PeoplePanel({ releases }: { releases: Release[] }) {
  const [role, setRole] = useState<CreditRole | "all">("all");

  const graph = useMemo(() => buildCreditGraph(releases), [releases]);
  const people = useMemo(
    () => topPeople(graph, { role: role === "all" ? undefined : role, limit: 50 }),
    [graph, role]
  );

  return (
    <div>
      <div className="mb-6 max-w-2xl">
        <Segmented<CreditRole | "all"> label="Role" options={ROLES} value={role} onChange={setRole} />
      </div>

      {people.length === 0 ? (
        <p className="text-[15px] leading-relaxed text-ink/80">Nobody is credited in this role in the current catalogue.</p>
      ) : (
        <ol className="grid grid-cols-1 gap-x-12 md:grid-cols-2">
          {people.map((p) => (
            <li key={p.slug} className="min-w-0 border-b border-white/10 py-3">
              <p className="truncate text-[17px] font-semibold text-ink">{p.name}</p>
              <p className="truncate text-[14px] text-ink/75">
                {(Object.keys(p.roles) as CreditRole[])
                  .filter((r) => p.roles[r]?.length)
                  .map((r) => `${p.roles[r]!.length} ${ROLE_NOUN[r][p.roles[r]!.length === 1 ? 0 : 1]}`)
                  .join(", ")}
              </p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
