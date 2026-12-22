import { NextRequest, NextResponse } from "next/server";
import { coversFor } from "@/lib/covers";
import { fetchBegun } from "@/lib/fetch-headers";

export const runtime = "nodejs";

/**
 * GET /api/artwork?artist=...&title=...
 *
 * The cover of an album or a song, found by name (lib/covers) and streamed from
 * the catalogue that has it. 404 when none does, and the app prints the record
 * a sleeve instead (lib/sleeve).
 *
 * Netlify caches function responses by PATH ONLY unless told to key on the
 * query string: without `Netlify-Vary`, every album got the first cached cover.
 *
 * CDN-Cache-Control is what Vercel's edge reads: without it (or s-maxage) it
 * keeps nothing, and every tile of every visit is a new search.
 */
const VARY = { "Netlify-Vary": "query" };

function refused(status: number, error: string, seconds: number) {
  return NextResponse.json(
    { error },
    {
      status,
      headers: {
        ...VARY,
        // A page of records with no covers must not ask every catalogue about
        // each of them again on every visit: that is what used up the limit
        // the records with covers needed.
        "Cache-Control": seconds ? `public, max-age=${Math.min(seconds, 600)}` : "no-store",
        ...(seconds ? { "CDN-Cache-Control": `public, max-age=${seconds}` } : {}),
      },
    }
  );
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = searchParams.get("artist")?.trim().slice(0, 200);
  const title = searchParams.get("title")?.trim().slice(0, 200);
  if (!artist || !title) return refused(400, "artist and title required", 0);

  const covers = coversFor(artist, title);
  let sure = false;
  try {
    for (;;) {
      const next = await covers.next();
      if (next.done) {
        sure = next.value.sure;
        break;
      }
      const image = await fetchBegun(next.value, 8000).catch(() => null);
      const type = image?.headers.get("content-type") ?? "";
      if (!image?.ok || !image.body || !type.startsWith("image/")) continue;
      return new NextResponse(image.body, {
        headers: {
          ...VARY,
          "Content-Type": type,
          "Cache-Control": "public, max-age=31536000, immutable",
          "CDN-Cache-Control": "public, max-age=31536000",
          // Kept in Netlify's durable (global) cache too.
          "Netlify-CDN-Cache-Control": "public, durable, s-maxage=31536000, immutable",
        },
      });
    }
  } catch (err) {
    console.error("artwork lookup failed:", err);
  }
  return sure ? refused(404, "no cover found", 86400) : refused(502, "artwork lookup failed", 30);
}
