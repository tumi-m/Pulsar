import type { Metadata } from "next";
import { getReleases } from "@/lib/supabase";
import { CATALOG } from "@/lib/catalog";
import { SamplesClient } from "@/components/SamplesClient";
import type { Release } from "@/lib/types";
import { SOCIAL } from "@/lib/social";
import { pack } from "@/lib/wire";

export const metadata: Metadata = {
  title: "Samples on Pulsar: what songs are built from",
  description:
    "What a song was built from, who built on it next, and the second it happens. Hear both sides.",
  openGraph: {
    title: "Samples on Pulsar: what songs are built from",
    description: "What a song was built from, and who built on it next.",
    type: "website",
    images: [SOCIAL],
  },
};

export const revalidate = 300; // ISR — revalidate every 5 minutes

/**
 * Dedicated samples route — the deep-linkable home of the sample graph.
 * /samples?artist=Kanye%20West&title=Stronger opens the breakdown directly.
 */
export default async function SamplesPage({
  searchParams,
}: {
  searchParams: Promise<{ artist?: string; title?: string }>;
}) {
  const sp = (await searchParams) ?? {};
  const initial =
    sp.artist && sp.title ? { artist: sp.artist, title: sp.title } : null;

  // Releases are used for catalog cross-links + search suggestions only, so a
  // modest slice is plenty (deduped, DB first). Capped: every entry here is
  // serialised into the RSC payload.
  const PAYLOAD_CAP = 220;
  const db = await getReleases({ limit: 200 }).catch(() => [] as Release[]);
  const byKey = new Map<string, Release>();
  for (const r of [...db, ...CATALOG]) {
    const k = `${r.artist}::${r.title}`.toLowerCase();
    if (!byKey.has(k)) byKey.set(k, r);
  }
  const releases = Array.from(byKey.values()).slice(0, PAYLOAD_CAP);

  return <SamplesClient sent={releases.map(pack)} initial={initial} />;
}