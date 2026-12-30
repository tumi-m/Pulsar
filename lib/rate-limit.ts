/**
 * Pulsar — how much one visitor may ask for.
 *
 * For the routes anybody can call that cost something: a model's time, other
 * people's catalogues (which count the whole site as one caller), bandwidth.
 * Each server counts for itself, so it is a brake and not a budget: the plan's
 * own allowance is watched separately (lib/ai/allowance).
 *
 * One number is kept for each visitor and route: when their allowance would be
 * whole again. Each request puts it off by one share of the window, and is
 * refused if that would be more than a window away. So a full allowance can be
 * spent at once, and comes back a request at a time and not all at the end.
 */

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { nowServing } from "./turns";

/** Whole again at, in ms. Whoever asked last is at the end. */
const whole = new Map<string, number>();

/** Past this many, the tenth of them unheard from for longest are forgotten. */
const MOST = 20_000;
function forget() {
  let n = MOST / 10;
  for (const key of whole.keys()) if (n-- > 0) whole.delete(key);
  else break;
}

export interface RateLimitOptions {
  /** Requests in a window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  /** Seconds until there is room for one more. 0 if there is. */
  retryAfter: number;
}

export function rateLimit(key: string, { limit, windowMs }: RateLimitOptions): RateLimitResult {
  const now = Date.now();
  const share = windowMs / limit;
  const at = Math.max(whole.get(key) ?? 0, now);
  const next = at + share;
  whole.delete(key); // so that it goes back in at the end
  // Half a millisecond, for shares that aren't whole numbers.
  const over = next - now - windowMs - 0.5;
  whole.set(key, over > 0 ? at : next);
  if (whole.size > MOST) forget();
  if (over > 0) return { ok: false, remaining: 0, retryAfter: Math.max(1, Math.ceil(over / 1000)) };
  return { ok: true, remaining: Math.floor((now + windowMs - next + 0.5) / share), retryAfter: 0 };
}

/**
 * The part of an address that is one household's. A home's IPv6 line comes with
 * eighteen billion billion addresses, all of them different and all of them its
 * own: the first half is what they have in common.
 */
export function household(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("%")[0].split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const after = tail ? tail.split(":") : [];
    while (groups.length + after.length < 8) groups.push("0");
    groups.push(...after);
  }
  return `${groups.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(":")}::/64`;
}

/** Who is asking, and from here on whose turns it uses (lib/turns). */
export function served(req: NextRequest): string {
  const who = clientKey(req);
  nowServing(who);
  return who;
}

/** Who is asking. The host says, in a header it writes itself; with no host in front, everybody is "local". */
export function clientKey(req: NextRequest): string {
  const ip = (process.env.NETLIFY && req.headers.get("x-nf-client-connection-ip")) || req.headers.get("x-forwarded-for")?.split(",")[0] || req.headers.get("x-real-ip");
  return ip?.trim() ? household(ip.trim().slice(0, 60)) : "local";
}

/** 429 response with standard rate-limit headers. */
export function tooMany(result: RateLimitResult): NextResponse {
  return NextResponse.json(
    { error: "Too many requests" },
    { status: 429, headers: { "Retry-After": String(result.retryAfter), "X-RateLimit-Remaining": "0", "Cache-Control": "no-store" } }
  );
}

/** A 429 when the caller is over, or null to carry on. */
export function guard(req: NextRequest, name: string, opts: RateLimitOptions): NextResponse | null {
  const result = rateLimit(`${name}:${served(req)}`, opts);
  return result.ok ? null : tooMany(result);
}

/** For a look-up: far more than anybody browsing needs, and an end to a script. */
export const LOOKUPS: RateLimitOptions = { limit: 400, windowMs: 600_000 };
