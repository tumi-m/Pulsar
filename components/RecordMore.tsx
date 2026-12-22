import Link from "next/link";
import { CATALOG } from "@/lib/catalog";
import { artistProfile, type ArtistEdge } from "@/lib/samples-graph";
import { sameArtist } from "@/lib/samples-match";
import type { Release } from "@/lib/types";
import { genreBucket } from "@/lib/utils";
import { Artwork } from "./Artwork";
import { PLATFORMS } from "./platforms";

const YEAR = (d: string) => Number(d.slice(0, 4)) || 0;
/** What kind each record is, worked out once: it takes a page of rules to say. */
let kinds: Map<Release, ReturnType<typeof genreBucket>> | null = null;

/** The artist's own first, then the same kind of music, nearest in time. Never the record you're on. */
export function shelfFor(r: Release, limit = 6): Release[] {
  kinds ??= new Map(CATALOG.map((c) => [c, genreBucket(c.genre)]));
  const kind = genreBucket(r.genre);
  const own: Release[] = [];
  const near: Release[] = [];
  for (const c of CATALOG) {
    if (c.id === r.id) continue;
    if (sameArtist(c.artist, r.artist)) {
      if (c.title !== r.title) own.push(c);
    } else if (kind && kinds.get(c) === kind) near.push(c);
  }
  const from = YEAR(r.release_date);
  near.sort((x, y) => Math.abs(YEAR(x.release_date) - from) - Math.abs(YEAR(y.release_date) - from));
  // One each: a shelf by one artist is what "own" was for.
  const seen = new Set<string>();
  const rest = near.filter((c) => !seen.has(c.artist) && seen.add(c.artist));
  return [...own.slice(0, 3), ...rest].slice(0, limit);
}

function Edges({ title, edges }: { title: string; edges: ArtistEdge[] }) {
  const seen = new Set<string>();
  const list = edges.filter((e) => !seen.has(e.artist + e.title) && seen.add(e.artist + e.title)).slice(0, 5);
  if (!list.length) return null;
  return (
    <div>
      <h3 className="text-[15px] font-medium text-ink/75">{title}</h3>
      <ul className="mt-1.5 divide-y divide-white/[0.09]">
        {list.map((e) => (
          <li key={e.artist + e.title}>
            <Link href={`/samples?artist=${encodeURIComponent(e.artist)}&title=${encodeURIComponent(e.title)}`} prefetch={false} className="press-surface -mx-2 flex min-h-12 items-baseline gap-2.5 rounded-xl px-2 py-3">
              <span className="min-w-0 truncate text-[16px] font-medium">{e.title}</span>
              <span className="min-w-0 flex-shrink-[2] truncate text-[14.5px] text-ink/70">{e.artist}</span>
              {e.year && <span className="ml-auto flex-shrink-0 text-[14px] tabular-nums text-ink/60">{e.year}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Under a record on its own page: where to hear all of it, what it is made of, and what stands next to it. */
export function RecordMore({ release }: { release: Release }) {
  const services = PLATFORMS.filter((p) => release[p.key]);
  const made = artistProfile(release.artist);
  const shelf = shelfFor(release);
  return (
    <div className="mx-auto max-w-[1252px] px-5 pb-[calc(var(--page-foot)_+_56px)] pt-6 md:px-9 md:pt-10">
      <div className="record-cols">
        {services.length > 0 && (
          <section>
            <h2 className="album-h !mb-3">Hear all of it</h2>
            <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 md:grid-cols-1 lg:grid-cols-2">
              {services.map((p) => (
                <a
                  key={p.key}
                  href={release[p.key]!}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={p.hint}
                  className="press-surface flex min-h-[52px] items-center gap-3 rounded-[18px] bg-white/[0.06] px-4 ring-1 ring-inset ring-white/[0.08] transition-colors duration-fast hover:bg-white/[0.1]"
                >
                  <span className="flex-shrink-0 [&>svg]:h-5 [&>svg]:w-5" style={{ color: p.color }}>
                    <p.Icon />
                  </span>
                  <span className="truncate text-[15px] font-medium">{p.label}</span>
                </a>
              ))}
            </div>
          </section>
        )}
        {(made.samples.length > 0 || made.sampledBy.length > 0) && (
          <section>
            <h2 className="album-h !mb-3">{release.artist} in the sample books</h2>
            <div className="grid gap-6">
              <Edges title="Built from" edges={made.samples} />
              <Edges title="Built on since" edges={made.sampledBy} />
            </div>
          </section>
        )}
      </div>
      {shelf.length > 1 && (
        <section className="mt-14">
          <h2 className="album-h !mb-4">Filed next to it</h2>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-6 min-[560px]:grid-cols-3 md:gap-x-6 lg:grid-cols-6">
            {shelf.map((r) => (
              <li key={r.id}>
                <Link href={`/release/${encodeURIComponent(r.id)}`} prefetch={false} className="group block">
                  <span className="relative block aspect-square overflow-hidden rounded-[4px] shadow-[0_14px_34px_rgb(4_2_16/0.5)] transition-transform duration-base ease-out [@media(hover:hover)]:group-hover:-translate-y-1.5">
                    <Artwork src={r.artwork_url} artist={r.artist} title={r.title} genre={r.genre} sizes="(max-width: 560px) 45vw, 190px" />
                  </span>
                  <span className="mt-3 block truncate text-[15px] font-medium">{r.title}</span>
                  <span className="block truncate text-[14px] text-ink/70">{r.artist}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Link href="/" className="mt-12 inline-flex min-h-11 items-center text-[16px] font-medium underline decoration-ink/40 underline-offset-4 hover:decoration-ink">
        See what else is out
      </Link>
    </div>
  );
}
