import { cache } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getRelease } from "@/lib/supabase";
import { keptFeed } from "@/lib/feed-kept";
import { CATALOG, keptId } from "@/lib/catalog";
import { printed } from "@/lib/liner/book";
import { albumAt } from "@/lib/lookup/albums";
import { recordKey } from "@/lib/identity";
import { inScript } from "@/lib/in-script";
import { Unanswered } from "@/lib/musicbrainz";
import { foundAt, releaseHref } from "@/lib/release-id";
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
 * which is dozens of requests. One the shop never had is asked for where it was
 * found (lib/release-id). cache(): the metadata and the page ask for the
 * same record in the same request.
 *
 * "Gone from the shelf" is only said when everybody who might have it was heard.
 * Otherwise this throws, which nobody keeps: a page that was made before stays up,
 * and a new one says to try again.
 */
const findRelease = cache(async (id: string): Promise<Release | null> => {
  const known = CATALOG.find((r) => r.id === keptId(id));
  if (known) return known;
  const at = foundAt(id);
  if (at) {
    const there = await albumAt(at.by, at.id);
    // The shop may keep it, with its notes and its sleeve.
    const key = there && recordKey(there.artist, there.title);
    return CATALOG.find((r) => recordKey(r.artist, r.title) === key) ?? there;
  }
  let silent = false;
  const heard = <T,>(asked: Promise<T>): Promise<T | null> => asked.catch(() => ((silent = true), null));
  const hit = (await heard(getRelease(id))) ?? (await heard(keptFeed()))?.find((r) => r.id === id) ?? null;
  if (!hit && silent) throw new Unanswered("nobody would say whether there is such a record");
  return hit;
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  // The page says what went wrong, if anything did.
  const r = await findRelease(id).catch(() => null);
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
      url: releaseHref(r),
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
    ...(r.release_date.startsWith("1900") ? {} : { datePublished: r.release_date }),
    genre: r.genre,
    image: r.artwork_url,
    url: releaseHref(r),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: inScript(jsonLd) }}
      />
      <ReleasePlate release={r} />
      <LinerSection release={r} notes={await printed(r.artist, r.title)} />
      <RecordMore release={r} />
    </>
  );
}
