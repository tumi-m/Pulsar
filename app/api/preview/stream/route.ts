import { NextRequest, NextResponse } from "next/server";
import { fetchBegun } from "@/lib/fetch-headers";
import { guard } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * GET /api/preview/stream?src=<encoded mp3 url>
 *
 * Streams a preview MP3 from an allow-listed music CDN with permissive
 * CORS + audio headers, so the browser's Web Audio AnalyserNode can read
 * the waveform for the visualizer. The host allowlist prevents this from
 * being used as an open proxy (SSRF).
 *
 * It answers byte ranges. Safari asks for the first two bytes of any sound
 * before it plays it, and gives up on a server that sends the whole file back
 * instead of a 206: on an iPhone that was every preview.
 */

const ALLOWED = [
  /(^|\.)mzstatic\.com$/,
  /(^|\.)itunes\.apple\.com$/,
  /(^|\.)apple\.com$/,
  /(^|\.)dzcdn\.net$/,
  /(^|\.)deezer\.com$/,
];

const allowed = (url: URL) => url.protocol === "https:" && ALLOWED.some((re) => re.test(url.hostname));

/** How often it may be sent on. */
const HOPS = 3;
class Elsewhere extends Error {}

/** Follows it itself, and looks where it is being sent before it goes: somewhere else, by way of an allowed host, is still somewhere else. */
async function fetchAllowed(from: URL, ms: number, init: RequestInit): Promise<Response> {
  const by = Date.now() + ms;
  for (let url = from, hops = 0; ; hops++) {
    if (!allowed(url)) throw new Elsewhere();
    const res = await fetchBegun(url.toString(), Math.max(1, by - Date.now()), { ...init, redirect: "manual" });
    const to = res.status >= 300 && res.status < 400 && res.headers.get("location");
    if (!to) return res;
    await res.body?.cancel();
    if (hops >= HOPS || !URL.canParse(to, url)) throw new Error("sent on too often");
    url = new URL(to, url);
  }
}

/** One range, as a player asks for it: `bytes=0-1`, `bytes=4096-`, `bytes=-500`. */
const RANGE = /^bytes=(\d*)-(\d*)$/;
/** Thirty seconds of music is about half this, and nothing longer comes through here. */
const MOST = 4 * 1024 * 1024;

/** Passed on as it comes, and cut off if it turns out to be more than it can be. */
const upTo = (most: number) => {
  let size = 0;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(part, out) {
      size += part.byteLength;
      if (size > most) out.error(new Error("too long to be a preview"));
      else out.enqueue(part);
    },
  });
};

/** The bytes asked for, out of `size`; null when there are none such. */
function slice(range: string, size: number): [from: number, to: number] | null {
  const m = RANGE.exec(range);
  if (!m || (!m[1] && !m[2])) return null;
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return from <= to && from < size ? [from, to] : null;
}

export async function GET(req: NextRequest) {
  // Unthrottled audio proxy — bound the bandwidth an IP can pull.
  const limited = guard(req, "stream", { limit: 240, windowMs: 60_000 });
  if (limited) return limited;

  const src = new URL(req.url).searchParams.get("src");
  if (!src) return NextResponse.json({ error: "src required" }, { status: 400 });

  let target: URL;
  try {
    target = new URL(src);
  } catch {
    return NextResponse.json({ error: "invalid src" }, { status: 400 });
  }

  if (!allowed(target)) {
    return NextResponse.json({ error: "host not allowed" }, { status: 403 });
  }

  const asked = req.headers.get("range");
  const range = asked && RANGE.test(asked) ? asked : null;
  const headers: Record<string, string> = {
    // Only audio passes through; never let the CDN dictate the type.
    "Content-Type": "audio/mpeg",
    "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Origin": "*",
    "Accept-Ranges": "bytes",
    "Netlify-Vary": "query",
  };
  // A part must never be kept as if it were the whole.
  const whole = {
    "Cache-Control": "public, max-age=86400, immutable",
    "CDN-Cache-Control": "public, max-age=86400",
    "Netlify-CDN-Cache-Control": "public, durable, s-maxage=604800, immutable",
  };
  const part = { "Cache-Control": "private, max-age=86400" };

  try {
    const upstream = await fetchAllowed(target, 12_000, {
      headers: { Accept: "audio/mpeg,audio/*", ...(range ? { Range: range } : {}) },
      // A part of a file is no use to Next's own cache.
      cache: "no-store",
    });
    if (upstream.status === 416) return new NextResponse(null, { status: 416, headers: { ...headers, "Cache-Control": "no-store" } });
    if (!upstream.ok || !upstream.body) {
      return NextResponse.json({ error: `upstream ${upstream.status}` }, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
    const length = upstream.headers.get("content-length");
    if (Number(length) > MOST) {
      await upstream.body.cancel();
      return NextResponse.json({ error: "too long to be a preview" }, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
    const body = upstream.body.pipeThrough(upTo(MOST));
    const where = upstream.headers.get("content-range");
    if (upstream.status === 206 && where) {
      return new NextResponse(body, { status: 206, headers: { ...headers, ...part, "Content-Range": where, ...(length ? { "Content-Length": length } : {}) } });
    }
    if (range) {
      // It sent everything: cut the part out here.
      const all = new Uint8Array(await new Response(body).arrayBuffer());
      const cut = slice(range, all.length);
      if (!cut) return new NextResponse(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${all.length}`, "Cache-Control": "no-store" } });
      const [from, to] = cut;
      return new NextResponse(all.slice(from, to + 1), {
        status: 206,
        headers: { ...headers, ...part, "Content-Range": `bytes ${from}-${to}/${all.length}`, "Content-Length": String(to - from + 1) },
      });
    }
    // fetch has already unpacked a compressed body, so its length is not ours.
    const packed = upstream.headers.get("content-encoding");
    return new NextResponse(body, { headers: { ...headers, ...whole, ...(length && !packed ? { "Content-Length": length } : {}) } });
  } catch (why) {
    if (why instanceof Elsewhere) return NextResponse.json({ error: "host not allowed" }, { status: 403 });
    return NextResponse.json({ error: "stream failed" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
