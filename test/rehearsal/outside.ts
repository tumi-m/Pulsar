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
    if (u.pathname === "/search/artist") return Response.json({ data: [{ id: p.get("q") === "Fela Kuti" ? 8 : 7, name: p.get("q"), nb_fan: 1000 }] });
    // One record, with the day of the edition on sale.
    if (u.pathname === "/artist/8/albums") return Response.json({ data: [{ id: 1, title: "Expensive Shit", record_type: "album", release_date: "2013-03-04", ...pics }] });
    if (u.pathname.startsWith("/artist/7/")) return Response.json({ data: [] });
    const kind = u.pathname === "/search/album" ? "album" : "song";
    if (u.pathname.startsWith("/search")) return Response.json({ data: search(`deezer ${kind}`, p.get("q") ?? "", most).map((r) => ({ ...r, artist: { name: r.artist }, ...(kind === "album" ? pics : { album: { title: r.album, ...pics }, preview: "" }) })) });
  }
  if (u.host === "musicbrainz.org" && p.get("query")?.includes('artistname:"Fela Kuti"')) return Response.json({ count: 1, "release-groups": [{ title: "Expensive Shit", "first-release-date": "1975", "primary-type": "Album", "artist-credit": [{ name: "Fela Ransome Kuti", artist: { name: "Fela Kuti" } }] }] });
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

const USUAL: Record<string, number> = { "itunes.apple.com": 180, "api.deezer.com": 120, "musicbrainz.org": 350, model: 800 };

/** What each allows one address, and how it says no: Apple's is what it writes, "about 20 a minute", and Deezer's no is a 200. */
const ALLOWS: Record<string, { most: number; in: number; status: number; body: string }> = {
  "itunes.apple.com": { most: 20, in: 60_000, status: 403, body: "{}" },
  "api.deezer.com": { most: 50, in: 5_000, status: 200, body: '{"error":{"type":"Exception","message":"Quota limit exceeded","code":4}}' },
  "musicbrainz.org": { most: 15, in: 10_000, status: 503, body: "{}" },
};
const came: Record<string, number[]> = {};
/** At the model now. The plan runs three at a time. */
let atModel = 0;
/** How often each had to say no. */
export const refused: Record<string, number> = {};
const no = (host: string) => void (refused[host] = (refused[host] ?? 0) + 1);
/** Apple's minute, over at once: it is asked by everything here, and there isn't a minute between one act and the next. */
export const forget = (): void => Object.keys(came).forEach((k) => delete came[k]);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

export const outside = http.createServer(async (req, res) => {
  const url = decodeURIComponent(String(req.headers["x-real-url"] ?? ""));
  const host = url ? new URL(url).host : "model";
  count[host] = (count[host] ?? 0) + 1;
  if (host === "musicbrainz.org") mb.push(Date.now());
  req.resume();
  const i = ill[host] ?? ill["*"];
  if (i?.hang) return;
  const json = (body: string, status = 200) => void res.writeHead(status, { "Content-Type": "application/json" }).end(body);
  const allows = ALLOWS[host];
  if (allows) {
    const t = Date.now();
    const list = (came[host] = (came[host] ?? []).filter((x) => x > t - allows.in));
    if (list.length >= allows.most) return no(host), json(allows.body, allows.status);
    list.push(t);
  }
  const chat = host === "model" && req.url === "/api/chat";
  if (chat && atModel >= 3) return no(host), json('{"error":"too many concurrent requests, upgrade for more"}', 429);
  if (chat) atModel++;
  await new Promise((r) => setTimeout(r, i?.ms ?? (host === "model" && !chat ? 100 : USUAL[host]) ?? 100));
  if (chat) atModel--;
  if (i?.status) return json("{}", i.status);
  if (host === "model") return json(req.url === "/api/show" ? '{"capabilities":["completion","tools","thinking"]}' : '{"message":{"role":"assistant","content":"Start with this one."},"done":true}\n');
  if (/mzstatic|dzcdn|coverart/.test(host)) return void res.writeHead(200, { "Content-Type": "image/png" }).end(PNG);
  const a = await world(url).catch(() => new Response("{}", { status: 500 }));
  json(await a.text(), a.status);
});
