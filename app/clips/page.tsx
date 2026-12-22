import type { Metadata } from "next";
import { getReleases } from "@/lib/supabase";
import { CATALOG } from "@/lib/catalog";
import { SAMPLE_CATALOG } from "@/lib/samples-catalog";
import { lookupTiming } from "@/lib/samples-media";
import { ClipsFeed } from "@/components/clips/ClipsFeed";
import type { FlipSeed } from "@/lib/clips/feed";
import { SOCIAL } from "@/lib/social";
import type { Release } from "@/lib/types";
import "@/components/clips/clips.css";

export const metadata: Metadata = {
  title: "Clips on Pulsar",
  description: "Records in thirty seconds: the story, the sample behind the song, and whether you can name it by ear.",
  openGraph: {
    title: "Clips on Pulsar",
    description: "Records in thirty seconds. Swipe for the next one.",
    type: "website",
    images: [SOCIAL],
  },
};

export const revalidate = 300;

/** Only what a clip shows, plays or keeps: every record here is in the page's payload. */
const slim = (r: Release): Release => ({ ...r, tags: r.tags.slice(0, 4), artwork_blur_hash: undefined, credits: undefined });

export default async function ClipsPage() {
  const db = await getReleases({ limit: 120 }).catch(() => [] as Release[]);
  const byKey = new Map<string, Release>();
  // A clip tells a record's story, so only records that have one.
  for (const r of [...db, ...CATALOG]) {
    if (!r.curator_note || r.curator_note.length < 40) continue;
    const k = `${r.artist}::${r.title}`.toLowerCase();
    if (!byKey.has(k)) byKey.set(k, r);
  }
  // Spread over the whole catalogue rather than taking its first page.
  const all = [...byKey.values()];
  const step = Math.max(1, all.length / 150);
  const pool = Array.from({ length: Math.min(150, all.length) }, (_, i) => slim(all[Math.floor(i * step)]));
  const flips: FlipSeed[] = SAMPLE_CATALOG.map((s) => {
    const t = lookupTiming(s.artist, s.title, s.sourceArtist, s.sourceTitle);
    return {
      artist: s.artist, title: s.title, year: s.year,
      sourceArtist: s.sourceArtist, sourceTitle: s.sourceTitle, sourceYear: s.sourceYear,
      note: s.note,
      at: t ? [t.inSong, t.inSource] : undefined,
    };
  });
  return <ClipsFeed pool={pool} flips={flips} />;
}
