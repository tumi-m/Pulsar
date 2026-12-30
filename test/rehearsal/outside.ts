/**
 * The outside world: Apple, Deezer and MusicBrainz with the answers they really
 * gave (test/known), at about the speed they give them, and a model. Any of them
 * can be told to be slow, to refuse, or to take a question and say nothing.
 */
import http from "node:http";
import { ANSWERS, replay } from "../known/replay";

type Row = Record<string, unknown>;
const words = (s: unknown) => String(s ?? "").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
const lists: Record<string, Map<string, { row: Row; has: Set<string> }>> = {};
for (const [q, rows] of Object.entries(ANSWERS)) {
  const m = /^(apple|deezer) (song|album|on|named) /.exec(q);
  if (!m || !Array.isArray(rows)) continue;
  const list = (lists[`${m[1]} ${m[2] === "album" ? "album" : "song"}`] ??= new Map());
  for (const row of rows as Row[]) list.set(JSON.stringify(row), { row, has: new Set(words(`${row.artistName ?? row.artist} ${row.trackName ?? row.title} ${row.collectionName ?? row.album ?? ""}`)) });
}
/** A search nobody recorded, done on everything that was. */
function search(kind: string, term: string, most: number): Row[] {
  const w = words(term);
  const out: Row[] = [];
  for (const { row, has } of lists[kind]?.values() ?? []) if (w.every((x) => has.has(x)) && out.push(row) >= most) break;
  return out;
}

async function world(url: string): Promise<Response> {
  const got = await replay(url);
  if (got.status !== 503) return got;
  const u = new URL(url);
  const p = u.searchParams;
  const most = Number(p.get("limit") ?? 25);
  if (u.host === "itunes.apple.com") {
    const kind = p.get("entity") === "album" ? "album" : "song";
    const whole = (r: Row) => ({ ...r, wrapperType: kind === "song" ? "track" : "collection", artistId: 7, releaseDate: `${r.releaseDate}T00:00:00Z`, artworkUrl100: "https://is1-ssl.mzstatic.com/x/100x100bb.jpg", collectionViewUrl: `https://music.apple.com/${r.collectionId}` });
    return Response.json({ results: search(`apple ${kind}`, p.get("term") ?? "", most).map(whole) });
  }
  if (u.host === "api.deezer.com") {
    const pics = { cover_xl: "https://cdn-images.dzcdn.net/x/1000x1000.jpg", cover_big: "https://cdn-images.dzcdn.net/x/500x500.jpg" };
    if (u.pathname === "/search/artist") return Response.json({ data: [{ id: 7, name: p.get("q"), nb_fan: 1000 }] });
    if (u.pathname.startsWith("/artist/7/")) return Response.json({ data: [] });
    const kind = u.pathname === "/search/album" ? "album" : "song";
    if (u.pathname.startsWith("/search")) return Response.json({ data: search(`deezer ${kind}`, p.get("q") ?? "", most).map((r) => ({ ...r, artist: { name: r.artist }, ...(kind === "album" ? pics : { album: { title: r.album, ...pics }, preview: "" }) })) });
  }
  return u.host === "musicbrainz.org" ? Response.json({ recordings: [], "release-groups": [], releases: [] }) : got;
}

export interface Ill {
  /** Wait this long, and not the usual. */
  ms?: number;
  status?: number;
  /** Take the question and never answer. */
  hang?: boolean;
}
/** By host. "*" is everybody not named; "model" is the model. */
let ill: Record<string, Ill> = {};
export const say = (who: Record<string, Ill>): void => void (ill = who);

let count: Record<string, number> = {};
let mb: number[] = [];
/** Who was asked how often since the last time, and MusicBrainz in its fullest second and ten. */
export function asked(): { count: Record<string, number>; mbInOneSecond: number; mbInTenSeconds: number } {
  const most = (w: number) => mb.reduce((m, t, i) => Math.max(m, mb.slice(i).filter((x) => x < t + w).length), 0);
  const out = { count, mbInOneSecond: most(1_000), mbInTenSeconds: most(10_000) };
  count = {};
  mb = [];
  return out;
}

const USUAL: Record<string, number> = { "itunes.apple.com": 180, "api.deezer.com": 120, "musicbrainz.org": 350 };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

export const outside = http.createServer(async (req, res) => {
  const url = decodeURIComponent(String(req.headers["x-real-url"] ?? ""));
  const host = url ? new URL(url).host : "model";
  count[host] = (count[host] ?? 0) + 1;
  if (host === "musicbrainz.org") mb.push(Date.now());
  req.resume();
  const i = ill[host] ?? ill["*"];
  if (i?.hang) return;
  await new Promise((r) => setTimeout(r, i?.ms ?? USUAL[host] ?? 100));
  const json = (body: string, status = 200) => void res.writeHead(status, { "Content-Type": "application/json" }).end(body);
  if (i?.status) return json("{}", i.status);
  if (host === "model") return json(req.url === "/api/show" ? '{"capabilities":["completion","tools","thinking"]}' : '{"message":{"role":"assistant","content":"Start with this one."},"done":true}\n');
  if (/mzstatic|dzcdn|coverart/.test(host)) return void res.writeHead(200, { "Content-Type": "image/png" }).end(PNG);
  const a = await world(url).catch(() => new Response("{}", { status: 500 }));
  json(await a.text(), a.status);
});
