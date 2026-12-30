import { NextRequest, NextResponse } from "next/server";
import { musicbrainz } from "@/lib/musicbrainz";
import { guard, LOOKUPS } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * GET /api/sample-cover?mbid=<recording-id>
 *
 * Artwork for a sampled/original track via the Cover Art Archive (CAA —
 * MusicBrainz's openly-licensed artwork service). CAA is keyed by release /
 * release-group ids, so a recording mbid is first resolved to its release
 * group, then the front-250 thumbnail URL is verified to exist before being
 * handed to the client. 404 when there is none, and 502 when nobody would say,
 * which isn't kept. Either way the caller falls back to the iTunes proxy.
 */
interface Group {
  id?: string;
  "secondary-types"?: string[];
}

const kept = (seconds: number) => ({ "Cache-Control": `public, max-age=${seconds}`, "CDN-Cache-Control": `public, max-age=${seconds}` });
const none = () => NextResponse.json({ url: null }, { status: 404, headers: kept(86_400) });

export async function GET(req: NextRequest) {
  const mbid = req.nextUrl.searchParams.get("mbid")?.trim();
  if (!mbid || !/^[a-f0-9-]{36}$/i.test(mbid)) {
    return NextResponse.json({ url: null }, { status: 400 });
  }

  const over = guard(req, "sample-cover", LOOKUPS);
  if (over) return over;

  try {
    // recording → release-groups
    const rec = await musicbrainz<{ "release-groups"?: Group[] }>(`recording/${mbid}?inc=release-groups&fmt=json`, Date.now() + 6000, 2_592_000);
    const rg = (rec["release-groups"] ?? []).find(
      (g) =>
        g.id && !(g["secondary-types"] ?? []).some((t) => /compilation|live/i.test(t))
    ) ?? (rec["release-groups"] ?? [])[0];
    if (!rg?.id) return none();

    // Verify the front cover actually exists (CAA 404s for the long tail).
    const url = `https://coverartarchive.org/release-group/${rg.id}/front-250`;
    const artRes = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(6000) });
    if (artRes.status === 404) return none();
    if (!artRes.ok) throw new Error(`the archive answered ${artRes.status}`);

    return NextResponse.json({ url }, { headers: kept(2_592_000) });
  } catch {
    return NextResponse.json({ url: null }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
