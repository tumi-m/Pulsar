import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * GET /api/samples?artist=...&title=...
 *
 * WhoSampled-style sample data, keyless: the curated catalogue first, then
 * MusicBrainz relationships (the only openly-licensed graph; WhoSampled has no
 * free API). Returns what this recording SAMPLES, what SAMPLED it, what it
 * COVERS, what COVERED it, and any REMIX relationships. Empty arrays when
 * nothing is documented.
 *
 * `timing` says where a sample lands and where it was taken from. MusicBrainz
 * carries no in-song times, so it comes from the published research set in
 * lib/sample100, and is null for everything outside it. Never estimated.
 */

import { creditName, musicbrainz, quoted } from "@/lib/musicbrainz";
import { lookupCatalog } from "@/lib/samples-catalog";
import { lookupTiming } from "@/lib/samples-media";
import { lookupKey, sameArtist, sameSong } from "@/lib/samples-match";
import type { RelationRole, SampleRef } from "@/lib/sample-ref";

export type { RelationRole, SampleRef };

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Map a MusicBrainz relation type + direction to one of our graph roles. */
function classifyRel(type: string, direction: string): RelationRole | null {
  const t = type.toLowerCase();
  if (/sampl/.test(t)) return direction === "backward" ? "sampledBy" : "samples";
  if (/cover/.test(t)) return direction === "backward" ? "coveredBy" : "covers";
  if (/remix/.test(t)) return direction === "backward" ? "remixedBy" : "remixOf";
  // Some MB entries use "compilation" or "other version" loosely — skip those.
  return null;
}

function describe(role: RelationRole, title: string, artist: string | null): string {
  const by = artist ? ` by ${artist}` : "";
  switch (role) {
    case "samples":    return `Samples \u201C${title}\u201D${by}`;
    case "sampledBy":  return `Sampled in \u201C${title}\u201D${by}`;
    case "covers":     return `Covers \u201C${title}\u201D${by}`;
    case "coveredBy":  return `Covered by \u201C${title}\u201D${by}`;
    case "remixOf":    return `Remix of \u201C${title}\u201D${by}`;
    case "remixedBy":  return `Remixed in \u201C${title}\u201D${by}`;
  }
}

/** A week for the whole answer; half of one is good for a minute, then it is asked again. */
const answer = (samples: SampleRef[], whole: boolean) => {
  const seconds = whole ? 604_800 : 60;
  return NextResponse.json(
    { samples, whole },
    { headers: { "Netlify-Vary": "query", "Cache-Control": `public, max-age=${seconds}`, "CDN-Cache-Control": `public, max-age=${seconds}` } }
  );
};

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = searchParams.get("artist")?.slice(0, 200);
  const title = searchParams.get("title")?.slice(0, 200);
  if (!artist || !title) {
    return NextResponse.json({ error: "artist and title required" }, { status: 400 });
  }

  const samples: SampleRef[] = [];
  const seen = new Set<string>();

  // Seed with hand-checked connections first: MusicBrainz's sample graph misses
  // a great many famous, exhaustively-documented samples, and these entries are
  // richer (they say what was actually taken).
  for (const hit of lookupCatalog(artist, title)) {
    const key = `${hit.role}|${lookupKey(hit.artist, hit.title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const byline = hit.artist ? ` by ${hit.artist}` : "";
    samples.push({
      role: hit.role,
      title: hit.title,
      artist: hit.artist,
      year: hit.year,
      partial: hit.partial,
      timing: hit.timing,
      description:
        hit.note ??
        (hit.role === "samples"
          ? `Samples \u201C${hit.title}\u201D${byline}`
          : `Sampled in \u201C${hit.title}\u201D${byline}`),
    });
  }

  try {
    // 1) Find matching recordings. A song exists in MusicBrainz as MANY
    //    recordings (album cut, single edit, remaster, compilation appearance),
    //    and relationships are attached per-recording — often to only one.
    //    Checking just the top hit was the main reason coverage looked thin;
    //    we now merge relationships across several.
    const until = Date.now() + 8000;
    const query = encodeURIComponent(`artist:${quoted(artist)} AND recording:${quoted(title)}`);
    const searchData = await musicbrainz<any>(`recording/?query=${query}&fmt=json&limit=12`, until);
    // The search score only says the words are similar. Taking the top hit when
    // nothing scored well is how a song came back with another song's samples,
    // so a recording has to BE the one asked for, or it is not used.
    const targets: any[] = (searchData.recordings ?? [])
      .filter(
        (r: any) =>
          (r.score ?? 0) >= 80 &&
          sameSong(r.title ?? "", title) &&
          sameArtist(creditName(r["artist-credit"]) ?? "", artist)
      )
      .slice(0, 5);
    if (!targets.length) return answer(samples, true); // curated hits still stand

    // 2) Pull sample/cover/remix relationships from each. One it wouldn't
    //    answer about isn't one with none.
    let whole = true;
    const relLists = await Promise.all(
      targets.map((rec: any) =>
        musicbrainz<any>(`recording/${rec.id}?inc=recording-rels+work-rels+artist-credits&fmt=json`, until).then(
          (d) => (d.relations ?? []) as any[],
          () => {
            whole = false;
            return [];
          }
        )
      )
    );

    for (const rel of relLists.flat()) {
      if (!rel.type) continue;
      const role = classifyRel(rel.type, rel.direction ?? "forward");
      if (!role) continue;
      const target = rel.recording ?? rel.work;
      if (!target?.title) continue;
      const tArtist = creditName(rel.recording?.["artist-credit"] ?? rel.work?.["artist-credit"]);
      const year =
        (rel.recording?.["first-release-date"] || rel.begin || "")?.slice(0, 4) || null;
      const attrs: string[] = Array.isArray(rel.attributes) ? rel.attributes : [];
      const partial = attrs.some((a) => /partial/i.test(a));
      // Merging across several recordings means the same connection can appear
      // more than once — keep one entry per (role, title, artist).
      // Same key as the curated set, so "The Honeydrippers" and "The Honey
      // Drippers" are one connection, not two.
      const dedupeKey = `${role}|${lookupKey(tArtist ?? "", target.title)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      samples.push({
        role,
        title: target.title,
        artist: tArtist,
        year,
        partial,
        timing:
          role === "samples"
            ? lookupTiming(artist, title, tArtist ?? "", target.title)
            : role === "sampledBy"
              ? lookupTiming(tArtist ?? "", target.title, artist, title)
              : null,
        description: describe(role, target.title, tArtist),
        // Its cover is looked up by recording: a work's id would find nothing.
        mbid: rel.recording?.id ?? null,
      });
    }

    // "What it samples" first (the classic question), then sampled-in, then the
    // cover/remix families grouped after.
    const order: Record<RelationRole, number> = {
      samples: 0, sampledBy: 1, covers: 2, coveredBy: 3, remixOf: 4, remixedBy: 5,
    };
    samples.sort((a, b) => order[a.role] - order[b.role]);

    return answer(samples, whole);
  } catch {
    // MusicBrainz wouldn't say: the curated hits still stand.
    return answer(samples, false);
  }
}
