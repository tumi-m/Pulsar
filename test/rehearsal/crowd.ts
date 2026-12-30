/** People using the site: what they ask for, how often, and how long they waited. */
import http from "node:http";
import { SAMPLE_CATALOG } from "../../lib/samples-catalog";
import { KNOWN } from "../known/list";

const q = encodeURIComponent;
const any = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];
const WORDS = "velvet river midnight golden paper stone electric silver quiet burning hollow northern".split(" ");
const named = (a: readonly { artist: string; title: string }[]) => {
  const k = any(a);
  return `artist=${q(k.artist)}&title=${q(k.title)}`;
};
const DOES: [often: number, name: string, make: () => string][] = [
  [10, "home", () => "/"],
  [14, "releases", () => `/api/releases?limit=${20 + 10 * Math.floor(Math.random() * 8)}`],
  [14, "search", () => `/api/search?q=${any(WORDS)}+${any(WORDS)}`],
  [14, "preview", () => `/api/preview?${named(KNOWN)}`],
  [12, "album", () => `/api/album?${named(KNOWN)}`],
  [8, "albums", () => `/api/albums?q=${q(any(KNOWN).title)}`],
  [6, "songs", () => `/api/songs?q=${q(any(KNOWN).title)}`],
  [6, "artist", () => `/api/artist?name=${q(any(KNOWN).artist)}`],
  [6, "samples", () => `/api/samples?${named(SAMPLE_CATALOG)}`],
  [4, "parent", () => `/api/parent?${named(KNOWN)}`],
  [3, "artwork", () => `/api/artwork?${named(KNOWN)}`],
  [2, "daily", () => "/api/quests/daily"],
  [1, "health", () => "/api/health"],
];
const bag = DOES.flatMap(([n, name, make]) => Array.from({ length: n }, () => [name, make] as const));

const agent = new http.Agent({ keepAlive: true, maxSockets: 500 });
export const PORT = 3830;
export interface Answer {
  /** -1: nothing within a minute. -3: the connection went. */
  status: number;
  ms: number;
  body: string;
}
export function ask(path: string, who: string, o: { post?: unknown; ms?: number } = {}): Promise<Answer> {
  const from = performance.now();
  return new Promise((done) => {
    const end = (status: number, body = "") => done({ status, ms: Math.round(performance.now() - from), body });
    const req = http.request({ port: PORT, host: "127.0.0.1", path, method: o.post ? "POST" : "GET", agent, headers: { "x-forwarded-for": who, ...(o.post ? { "Content-Type": "application/json" } : {}) } }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (d: Buffer) => parts.push(d)).on("end", () => end(res.statusCode ?? 0, Buffer.concat(parts).toString())).on("error", () => end(-3));
    });
    req.setTimeout(o.ms ?? 60_000, () => (end(-1), req.destroy()));
    // A connection that had been idle, closed as it was picked up again: a browser asks once more, and so does this.
    req.on("error", (e: NodeJS.ErrnoException) => (req.reusedSocket && e.code === "ECONNRESET" ? void ask(path, who, o).then(done) : end(-3)));
    req.end(o.post ? JSON.stringify(o.post) : undefined);
  });
}

export const household = (): string => `10.${any([0, 1, 2, 3])}.${Math.floor(Math.random() * 100)}.${1 + Math.floor(Math.random() * 250)}`;
export const at = (sorted: readonly number[], p: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;

export interface Seen extends Answer {
  name: string;
  path: string;
}
/** So many people for so long, each asking again as soon as they have looked at the last answer. */
export async function crowd(people: number, seconds: number): Promise<Seen[]> {
  const all: Seen[] = [];
  const end = Date.now() + seconds * 1000;
  await Promise.all(
    Array.from({ length: people }, async () => {
      // Somebody is who they are for as long as they stay: what is counted by visitor is counted.
      const who = household();
      while (Date.now() < end) {
        const [name, make] = any(bag);
        const path = make();
        all.push({ name, path, ...(await ask(path, who)) });
        await new Promise((ok) => setTimeout(ok, 20 + Math.random() * 60));
      }
    })
  );
  return all;
}

export function table(all: readonly Seen[]): string {
  return DOES.flatMap(([, name]) => {
    const mine = all.filter((x) => x.name === name);
    if (!mine.length) return [];
    const ms = mine.map((x) => x.ms).sort((a, b) => a - b);
    const codes: Record<string, number> = {};
    for (const { status } of mine) codes[status] = (codes[status] ?? 0) + 1;
    const n = (v: number, w = 6) => String(v).padStart(w);
    return [`     ${name.padEnd(9)}${n(mine.length)}  p50${n(at(ms, 0.5))}  p95${n(at(ms, 0.95))}  worst${n(at(ms, 1))} ms  ${Object.entries(codes).map(([k, v]) => `${k}×${v}`).join(" ")}`];
  }).join("\n");
}
