import { cache } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { getReleases } from "@/lib/supabase";
import { getLiveFeed } from "@/lib/feed";
import { CATALOG } from "@/lib/catalog";
import { SOCIAL } from "@/lib/social";
import type { Release } from "@/lib/types";
import { ReleasePlate } from "@/components/ReleasePlate";

export const revalidate = 300;

/**
 * Resolve a single release by id across every source: built-in catalog →
 * Supabase (the growing archive) → live feed. The homepage merges these the
 * same way; this route lets any release be linked, shared, and indexed.
 *
 * Cheapest first. The catalog is in memory and its ids are its own (exp-…,
 * catalog-…), so a link to one of its records never waits on the live feed,
 * which is dozens of requests. cache(): the metadata and the page ask for the
 * same record in the same request.
 */
const findRelease = cache(async (id: string): Promise<Release | null> => {
  const byId = (list: Release[]) => list.find((r) => r.id === id) ?? null;
  const known = byId(CATALOG);
  if (known) return known;
  try {
    const hit = byId(await getReleases({ limit: 500 }));
    if (hit) return hit;
  } catch {
    /* ignore — try the next source */
  }
  try {
    return byId(await getLiveFeed());
  } catch {
    return null;
  }
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const r = await findRelease(id);
  if (!r) return { title: "A record on Pulsar" };
  const title = `${r.title} by ${r.artist}, on Pulsar`;
  const description =
    r.curator_note ??
    `${r.title} by ${r.artist}${r.genre ? ` · ${r.genre}` : ""}. Hear it on Pulsar.`;
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "music.album",
      images: r.artwork_url ? [{ url: r.artwork_url, width: 1200, height: 1200 }] : [SOCIAL],
      url: `/release/${r.id}`,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [r.artwork_url ?? SOCIAL.url],
    },
  };
}

const DSP_LABEL: Record<string, string> = {
  spotify: "Spotify",
  apple_music: "Apple Music",
  tidal: "Tidal",
  soundcloud: "SoundCloud",
  youtube_music: "YouTube Music",
};

export default async function ReleasePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const r = await findRelease(id);
  if (!r) notFound();

  const links = (["spotify", "apple_music", "tidal", "soundcloud", "youtube_music"] as const)
    .map((k) => ({ key: k, url: r[k] }))
    .filter((l) => l.url) as { key: string; url: string }[];

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "MusicAlbum",
    name: r.title,
    byArtist: { "@type": "MusicGroup", name: r.artist },
    datePublished: r.release_date,
    genre: r.genre,
    image: r.artwork_url,
    url: `/release/${r.id}`,
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <ReleasePlate release={r} />
      <div className="mx-auto max-w-screen-2xl px-4 pb-[calc(var(--player-h,0px)_+_48px)] pt-7 md:px-7 md:pt-9 lg:px-9">
        {links.length > 0 && (
          <section>
            <h2 className="album-h">Listen on</h2>
            <div className="flex flex-wrap gap-2.5">
              {links.map((l) => (
                <a
                  key={l.key}
                  href={l.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="deck-key press-key flex h-12 items-center px-5 text-[15px] font-medium"
                >
                  {DSP_LABEL[l.key]}
                </a>
              ))}
            </div>
          </section>
        )}
        <Link
          href="/"
          className="mt-9 inline-flex min-h-11 items-center text-[16px] font-medium underline decoration-ink/40 underline-offset-4 hover:decoration-ink"
        >
          See what else is out
        </Link>
      </div>
    </>
  );
}
