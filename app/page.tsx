import { getReleases } from "@/lib/supabase";
import { keptFeed } from "@/lib/feed-kept";
import { recordKey } from "@/lib/identity";
import { HeroSection } from "@/components/HeroSection";
import { PlayedShelf } from "@/components/PlayedShelf";
import { TapeShelf } from "@/components/mixtapes/Tapes";
import { RoomDoor } from "@/components/room/RoomDoor";
import { TasteInvite } from "@/components/TasteInvite";
import { Wall } from "@/components/Wall";
import { CATALOG } from "@/lib/catalog";
import { driftingBy, mostPlayed, todaysRecord } from "@/lib/todaysRecord";
import type { Release } from "@/lib/types";
import { forTheWall } from "@/lib/wall";
import { pack } from "@/lib/wire";

export const revalidate = 300; // ISR — revalidate every 5 minutes

// So "(Remastered)", "[Deluxe]", "- Single" and a leading "the" never show the
// same record twice.
const key = (r: Release) => recordKey(r.artist, r.title);

/** Merge sources newest-first, removing duplicates (first occurrence wins).
 *  Chart data (popularity) from a dropped duplicate is backfilled onto the
 *  kept copy so "Most played" works even when the DB copy wins. So is the
 *  record label: only catalogue copies carry one (lib/labels), and a quest
 *  that asks for "3 records on Warp" could never tick on a DB copy without it. */
function mergeReleases(...sources: Release[][]): Release[] {
  const byKey = new Map<string, Release>();
  const out: Release[] = [];
  for (const src of sources) {
    for (const r of src) {
      const k = key(r);
      const existing = byKey.get(k);
      if (!existing) {
        byKey.set(k, r);
        out.push(r);
      } else {
        if ((r.popularity ?? -1) > (existing.popularity ?? -1)) existing.popularity = r.popularity;
        if (!existing.label && r.label) existing.label = r.label;
      }
    }
  }
  return out;
}

async function getPageData(): Promise<{
  liveFeed: Release[];
  dbReleases: Release[];
}> {
  const [dbReleases, liveFeed] = await Promise.all([
    // A page without the archive would be kept for five minutes in place of the
    // one with it. Thrown, the one there is stays up. A build has none yet.
    getReleases({ limit: 300 }).catch((why) => {
      if (process.env.NEXT_PHASE !== "phase-production-build") throw why;
      console.error("[page] built without the archive:", why instanceof Error ? why.message : why);
      return [] as Release[];
    }),
    keptFeed().catch(() => [] as Release[]),
  ]);
  return { dbReleases, liveFeed };
}

/**
 * Hard ceiling on what gets serialised to the browser.
 *
 * Every release handed to <ReleaseGrid> is embedded in the RSC payload, so the
 * page weight scales linearly with the catalogue. Enough of them and the browser
 * cannot parse and hydrate the payload, which surfaces as "a client-side
 * exception has occurred" and a blank page.
 *
 * The grid pages 60 at a time via infinite scroll, so this is far more than any
 * session actually consumes. Reaching the rest of the catalogue is a job for
 * server-side search (see docs/IMPROVEMENT_PLAN.md, P4) rather than shipping it
 * all up front.
 */
const MAX_CLIENT_RELEASES = 700;

const shop = new Set(CATALOG.map(key));

export default async function HomePage() {
  const { dbReleases, liveFeed } = await getPageData();

  // Priority: Supabase releases → live feed → built-in catalog.
  // The site always shows a large, fresh grid — with or without config.
  const merged = mergeReleases(dbReleases, liveFeed, CATALOG).filter(
    (r) => r.artwork_url && r.artwork_url.trim().length > 0
  );
  const gridReleases = forTheWall(merged, (r) => shop.has(key(r)), MAX_CLIENT_RELEASES);
  if (merged.length > MAX_CLIENT_RELEASES) {
    console.log(
      `[page] catalogue ${merged.length} → sending ${gridReleases.length} to the client`
    );
  }

  const featured = todaysRecord(gridReleases);

  return (
    <div className="min-h-screen">
      <HeroSection featured={featured} around={driftingBy(gridReleases, featured)} />

      <PlayedShelf releases={mostPlayed(gridReleases)} />
      <TapeShelf />
      <RoomDoor />

      <TasteInvite />

      <section className="pb-20">
        <Wall packed={gridReleases.map(pack)} />
      </section>

      <footer className="page-foot border-t border-ink/[0.06] px-6 pb-[calc(var(--page-foot)_+_40px)] pt-10 md:px-10">
        <div className="mx-auto flex max-w-screen-2xl flex-col items-center justify-between gap-3 md:flex-row">
          <span className="wordmark !text-[18px]">Pulsar</span>
          <span className="text-[14px] text-ink/70">New records every day</span>
        </div>
      </footer>
    </div>
  );
}
