import { aiConfig } from "./config";

/**
 * How much of the plan is left, from the host that counts it. Server-only.
 *
 * What it says is somebody's account, and these jobs' logs are public: `shape`
 * is for finding out what the answer looks like without printing what is in it.
 */

export async function balance(): Promise<unknown | null> {
  const { baseUrl, apiKey } = aiConfig();
  if (!apiKey || !/(^|\.)ollama\.com$/i.test(new URL(baseUrl || "http://localhost").hostname)) return null;
  const res = await fetch(`${baseUrl}/api/balance`, { headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" }, signal: AbortSignal.timeout(10_000), cache: "no-store" }).catch(() => null);
  return res?.ok ? await res.json().catch(() => null) : null;
}

/** An answer with everything but its names taken out. */
export function shape(x: unknown): unknown {
  if (Array.isArray(x)) return x.length ? [shape(x[0])] : [];
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, shape(v)]));
  if (typeof x === "number") return x <= 1 ? "number, 0 to 1" : x <= 100 ? "number, to 100" : "number";
  return x === null ? "null" : typeof x === "string" && !Number.isNaN(Date.parse(x)) ? "date" : typeof x;
}
