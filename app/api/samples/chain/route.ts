import { NextRequest, NextResponse } from "next/server";
import { sampleLinksOf } from "@/lib/lookup/samples";
import type { RelationRole } from "@/lib/sample-ref";
import { lookupKey, sameRecord } from "@/lib/samples-match";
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
const MAX_DEPTH = 4;
const MOST_PARENTS = 5;
const MOST_ABREAST = 12;

interface ChainNode {
  id: string;          // stable graph id
  artist: string;
  title: string;
  year: string | null;
  level: number;       // 0 = root, 1 = direct ancestor, ...
  parentId: string | null;
  role: RelationRole;  // how the parent relates to this node
}

export async function GET(req: NextRequest) {
  // Four generations can be a dozen seconds of everybody's turns at MusicBrainz.
  const limited = guard(req, "chain", { limit: 30, windowMs: 3_600_000 });
  if (limited) return limited;

  const { searchParams } = new URL(req.url);
  const artist = searchParams.get("artist")?.slice(0, 200) ?? "";
  const title = searchParams.get("title")?.slice(0, 200) ?? "";
  if (!artist || !title) {
    return NextResponse.json({ error: "artist and title required" }, { status: 400 });
  }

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
  for (let depth = nodes[0].level + 1; depth <= MAX_DEPTH && frontier.length; depth++) {
    const next: ChainNode[] = [];
    // A whole generation is one search and then its songs in turns: song by song, two of them took all the time there is.
    const links = await sampleLinksOf(frontier, until, { all: true });
    for (const [i, node] of frontier.entries()) {
      if (!links[i].whole) whole = false;
      // Whose it is isn't always written down, and then it isn't said: it used to be put down to whoever sampled it.
      const parents = links[i].samples.filter((p) => p.role === "samples" && p.artist).slice(0, MOST_PARENTS);
      for (const p of parents) {
        const named = { artist: p.artist!, title: p.title };
        const id = idByKey.get(keyOf(named.artist, named.title)) ?? nodes.find((n) => sameRecord(n, named))?.id;
        if (id) {
          // Already in the graph (usually via the catalog) - still connect.
          if (id !== node.id && !edges.some((e) => e.from === node.id && e.to === id)) edges.push({ from: node.id, to: id, role: "samples" });
          continue;
        }
        const child: ChainNode = { id: `n${counter++}`, ...named, year: p.year, level: depth, parentId: node.id, role: "samples" };
        nodes.push(child);
        idByKey.set(keyOf(named.artist, named.title), child.id);
        edges.push({ from: node.id, to: child.id, role: "samples" });
        next.push(child);
      }
    }
    // Bound the fan-out so a prolific track doesn't explode the graph.
    frontier = next.slice(0, MOST_ABREAST);
    if (next.length > MOST_ABREAST) whole = false;
  }

  // Kept for a week when it is all there is, and a minute when it was cut short.
  const seconds = whole ? 604_800 : 60;
  return NextResponse.json(
    { nodes, edges, depth: Math.max(...nodes.map((n) => n.level)), whole },
    { headers: { "Cache-Control": `public, max-age=${seconds}`, "CDN-Cache-Control": `public, max-age=${seconds}`, "Netlify-Vary": "query" } }
  );
}
