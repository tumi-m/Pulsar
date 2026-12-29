import { cache } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getRelease } from "@/lib/supabase";
import { keptFeed } from "@/lib/feed-kept";
import { CATALOG, keptId } from "@/lib/catalog";
import { printed } from "@/lib/liner/book";
import { SOCIAL } from "@/lib/social";
import type { Release } from "@/lib/types";
import { ReleasePlate } from "@/components/ReleasePlate";
import { LinerSection } from "@/components/liner/LinerSection";
import { RecordMore } from "@/components/RecordMore";

export const revalidate = 300;

/**
 * Resolve a single release by id across every source: built-in catalog →
 * Supabase (the growing archive) → live feed. The homepage merges these the
 * same way; this route lets any release be linked, shared, and indexed. The
 * archive is asked for it by id: looked for among its newest five hundred, a
 * link was dead within weeks, and so was most of what the search finds.
 *
 * Cheapest first. The catalog is in memory and its ids are its own (exp-…,
 * catalog-…), so a link to one of its records never waits on the live feed,
 * which is dozens of requests. cache(): the metadata and the page ask for the
 * same record in the same request.
 */
const findRelease = cache(async (id: string): Promise<Release | null> => {
  const known = CATALOG.find((r) => r.id === keptId(id));
  if (known) return known;
  try {
    const hit = await getRelease(id);
    if (hit) return hit;
  } catch {
    /* ignore — try the next source */
  }
  try {
    return (await keptFeed()).find((r) => r.id === id) ?? null;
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

export default async function ReleasePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const r = await findRelease(id);
  if (!r) notFound();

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
      <LinerSection release={r} notes={await printed(r.artist, r.title)} />
      <RecordMore release={r} />
    </>
  );
}
