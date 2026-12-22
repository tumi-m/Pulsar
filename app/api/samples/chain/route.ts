import { NextRequest, NextResponse } from "next/server";
import type { SampleRef, RelationRole } from "@/lib/sample-ref";
import { creditName, musicbrainz, quoted } from "@/lib/musicbrainz";
import { lookupKey, sameArtist, sameSong } from "@/lib/samples-match";
import { traceChains } from "@/lib/samples-graph";
import { guard } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * GET /api/samples/chain?artist=...&title=...
 *
 * Trace a song's sample DNA backwards through time: "this samples X, which
 * samples Y, which samples Z…"
 *
 * Two sources, merged:
 *   1. The curated catalog graph (instant, offline, hand-checked chains —
 *      e.g. Stronger → Harder Better Faster Stronger → Cola Bottle Baby).
 *   2. A MusicBrainz BFS walk, which can extend the chain with connections
 *      the catalog doesn't have. Already-known songs are deduped, with the
 *      edge still recorded so the graph stays connected.
 */

/** How long the walk may take. What it has by then is what is shown. */
const WALK = 12_000;

interface ChainNode {
  id: string;          // stable graph id
  artist: string;
  title: string;
  year: string | null;
  level: number;       // 0 = root, 1 = direct ancestor, ...
  parentId: string | null;
  role: RelationRole;  // how the parent relates to this node
}

/* eslint-disable @typescript-eslint/no-explicit-any */

/** What one recording samples (one hop up the tree), and whether that is all of it. */
async function samplesOf(artist: string, title: string, until: number): Promise<{ found: SampleRef[]; whole: boolean }> {
  const found: SampleRef[] = [];
  try {
    const query = encodeURIComponent(`artist:${quoted(artist)} AND recording:${quoted(title)}`);
    const searchData = await musicbrainz<any>(`recording/?query=${query}&fmt=json&limit=5`, until);
    const targets: any[] = (searchData.recordings ?? [])
      .filter(
        (r: any) =>
          (r.score ?? 0) >= 80 &&
          sameSong(r.title ?? "", title) &&
          sameArtist(creditName(r["artist-credit"]) ?? "", artist)
      )
      .slice(0, 3);
    for (const rec of targets) {
      const d = await musicbrainz<any>(`recording/${rec.id}?inc=recording-rels+artist-credits&fmt=json`, until);
      for (const rel of d.relations ?? []) {
        if (!rel.type || !/sampl/i.test(rel.type)) continue;
        if (rel.direction === "backward") continue; // "sampled by" — wrong direction
        const target = rel.recording ?? rel.work;
        if (!target?.title) continue;
        found.push({
          role: "samples",
          title: target.title,
          artist: creditName(rel.recording?.["artist-credit"]),
          year: (rel.recording?.["first-release-date"] || "")?.slice(0, 4) || null,
          partial: false,
          timing: null,
          description: "",
          mbid: rel.recording?.id ?? null,
        });
      }
    }
    return { found, whole: true };
  } catch {
    return { found, whole: false };
  }
}

export async function GET(req: NextRequest) {
  // Depth-4 MusicBrainz BFS fans out to dozens of upstream calls per hit.
  const limited = guard(req, "chain", { limit: 30, windowMs: 3_600_000 });
  if (limited) return limited;

  const { searchParams } = new URL(req.url);
  const artist = searchParams.get("artist")?.slice(0, 200) ?? "";
  const title = searchParams.get("title")?.slice(0, 200) ?? "";
  if (!artist || !title) {
    return NextResponse.json({ error: "artist and title required" }, { status: 400 });
  }

  const MAX_DEPTH = 4;
  const nodes: ChainNode[] = [];
  const edges: { from: string; to: string; role: RelationRole }[] = [];
  const idByKey = new Map<string, string>();
  const keyOf = lookupKey;

  // ── 1. Seed with the curated catalog graph — instant, offline, hand-checked.
  const cat = traceChains(artist, title, 3);
  for (const n of cat.nodes) {
    idByKey.set(keyOf(n.artist, n.title), n.id);
    nodes.push({
      id: n.id,
      artist: n.artist,
      title: n.title,
      year: n.year,
      level: n.level,
      parentId: n.parentId,
      role: "samples",
    });
  }
  for (const e of cat.edges) edges.push({ from: e.from, to: e.to, role: "samples" });

  const rootId = cat.nodes[0]?.id ?? "n0";
  if (!cat.nodes.length) {
    nodes.push({ id: rootId, artist, title, year: null, level: 0, parentId: null, role: "samples" });
    idByKey.set(keyOf(artist, title), rootId);
  }

  // ── 2. Extend with a MusicBrainz BFS walk from the root. ────────────────
  const until = Date.now() + WALK;
  let whole = true;
  let frontier: ChainNode[] = [nodes[0]];
  let counter = nodes.length;
  const rootLevel = nodes[0].level;
  for (let depth = rootLevel + 1; depth <= MAX_DEPTH; depth++) {
    if (frontier.length === 0) break;
    const next: ChainNode[] = [];
    // Bound the fan-out so a prolific track doesn't explode the graph.
    const CONC = 6;
    let idx = 0;
    const worker = async () => {
      while (idx < frontier.length) {
        const node = frontier[idx++];
        const { found: parents, whole: all } = await samplesOf(node.artist, node.title, until);
        if (!all) whole = false;
        for (const p of parents.slice(0, 5)) {
          const key = keyOf(p.artist ?? "", p.title);
          const existingId = idByKey.get(key);
          if (existingId) {
            // Already in the graph (usually via the catalog) - still connect.
            if (!edges.some((e) => e.from === node.id && e.to === existingId)) {
              edges.push({ from: node.id, to: existingId, role: "samples" });
            }
            continue;
          }
          const id = `n${counter++}`;
          const child: ChainNode = {
            id,
            artist: p.artist ?? node.artist,
            title: p.title,
            year: p.year,
            level: depth,
            parentId: node.id,
            role: "samples",
          };
          nodes.push(child);
          idByKey.set(key, id);
          edges.push({ from: node.id, to: id, role: "samples" });
          next.push(child);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONC, frontier.length) }, worker));
    frontier = next;
  }

  // Kept for a week when it is all there is, and a minute when it was cut short.
  const seconds = whole ? 604_800 : 60;
  return NextResponse.json(
    { nodes, edges, depth: Math.max(...nodes.map((n) => n.level)), whole },
    { headers: { "Cache-Control": `public, max-age=${seconds}`, "CDN-Cache-Control": `public, max-age=${seconds}`, "Netlify-Vary": "query" } }
  );
}
