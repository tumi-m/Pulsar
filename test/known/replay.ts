import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

/**
 * The catalogues as they answered on the day they were asked (agent/known.ts),
 * so that Pulsar's own look-ups can be run on real answers without a network.
 * What a row's picture and preview are called says which row it is.
 */
type Row = Record<string, unknown>;
export const ANSWERS = JSON.parse(gunzipSync(readFileSync(`${import.meta.dirname}/answers.json.gz`)).toString()) as Record<string, Row[] | Row | null>;

const byWords = new Map<string, string>();
for (const q of Object.keys(ANSWERS)) {
  const m = /^(\S+ \S+) (.*) \| (.*)$/.exec(q);
  if (m) byWords.set(`${m[1]} ${m[2]} ${m[3]}`, q);
}
const rows = (what: string, words: string, most: number): Row[] | null | undefined => {
  const q = byWords.get(`${what} ${words}`);
  return q === undefined ? undefined : ((ANSWERS[q] as Row[] | null)?.slice(0, most) ?? null);
};

const appleRow = (r: Row) => ({
  ...r,
  releaseDate: r.releaseDate ? `${r.releaseDate}T00:00:00Z` : undefined,
  collectionViewUrl: `https://music.apple.com/${r.collectionId}`,
  artworkUrl100: `https://is1-ssl.mzstatic.com/${mark(r)}/100x100bb.jpg`,
  previewUrl: r.heard ? `https://audio-ssl.itunes.apple.com/${mark(r)}` : undefined,
});
const deezerRow = (r: Row, album: boolean) => {
  const cover = `https://cdn-images.dzcdn.net/${mark(r)}/1000x1000.jpg`;
  const pics = { cover_xl: cover, cover_big: cover, cover_medium: cover };
  return { ...r, artist: { name: r.artist }, preview: r.heard ? `https://cdnt-preview.dzcdn.net/${mark(r)}` : "", ...(album ? pics : { album: { title: r.album, ...pics } }) };
};

/** A row's mark, and the row by it. */
const marked: Row[] = [];
const marks = new Map<Row, string>();
function mark(r: Row): string {
  if (!marks.has(r)) marks.set(r, `row-${marked.push(r) - 1}`);
  return marks.get(r)!;
}
export const rowOf = (url: string | null | undefined): Row | null => {
  const n = /row-(\d+)/.exec(decodeURIComponent(url ?? ""))?.[1];
  return n ? marked[Number(n)] : null;
};

/** Questions that weren't asked on the day. There should be none. */
export const unasked: string[] = [];
const say = (body: unknown, status = 200) => Response.json(body, { status });

export async function replay(input: string | URL | Request): Promise<Response> {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const p = url.searchParams;
  const most = Number(p.get("limit") ?? 25);
  const list = (what: string, words: string) => {
    const got = rows(what, words, most);
    if (got === undefined) unasked.push(`${what} ${words}`);
    return got;
  };
  if (url.host === "itunes.apple.com") {
    if (url.pathname === "/lookup") return say({ results: [{ wrapperType: "track", kind: "song", trackNumber: 1, trackName: p.get("id") }] });
    const term = p.get("term") ?? "";
    const got = p.get("attribute") ? (ANSWERS[`apple on ${term}`] as Row[] | null | undefined)?.slice(0, most) : list(`apple ${p.get("entity")}`, term);
    return got ? say({ results: got.map(appleRow) }) : say({}, 503);
  }
  if (url.host === "api.deezer.com") {
    const id = /^\/album\/(\d+)$/.exec(url.pathname)?.[1];
    if (id) {
      const d = ANSWERS[`deezer is ${id}`] as Row | null | undefined;
      if (d === undefined) unasked.push(`deezer is ${id}`);
      return d ? say({ ...d, artist: { name: d.artist }, tracks: { data: [{ title: id, track_position: 1 }] } }) : say({}, 503);
    }
    const q = p.get("q") ?? "";
    const named = /^artist:"(.*)" track:"(.*)"$/.exec(q);
    const got = named ? list("deezer named", `${named[1]} ${named[2]}`) : list(url.pathname === "/search/album" ? "deezer album" : "deezer song", q);
    return got ? say({ data: got.map((r) => deezerRow(r, url.pathname === "/search/album")) }) : say({}, 503);
  }
  if (url.host === "musicbrainz.org") {
    const song = /^artist:"(.*)" AND recording:"([^"]*)" AND status:official/.exec(p.get("query") ?? "");
    if (song) {
      const got = list("mb song", `${song[1]} ${song[2]}`);
      const by = (name: unknown) => [{ name }];
      const releases = (r: Row) =>
        (r.on as unknown[][]).map(([id, title, type, also, artist, date, , status]) => ({ title, date, status, "artist-credit": by(artist), "release-group": { id, title, "primary-type": type, "secondary-types": also ? String(also).split("+") : [] } }));
      return got ? say({ recordings: got.map((r) => ({ title: r.title, video: r.video, "artist-credit": by(r.artist), releases: releases(r) })) }) : say({}, 503);
    }
    const m = /^releasegroup:"(.*)" AND \(artist:"(.*)" OR artistname:"\2"\)$/.exec(p.get("query") ?? "");
    const got = m && list("mb album", `${m[2].replace(/\\(.)/g, "$1")} ${m[1].replace(/\\(.)/g, "$1")}`);
    return got ? say({ "release-groups": got.map((r) => ({ id: mark(r), title: r.title, score: r.score, "first-release-date": r.first, "primary-type": r.type, "secondary-types": r.also, "artist-credit": [{ name: r.artist }] })) }) : say({}, 503);
  }
  unasked.push(url.href);
  return say({}, 503);
}
