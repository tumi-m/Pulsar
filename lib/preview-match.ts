import { nameKey } from "./match";
/**
 * Matching rules for resolving a 30-second preview to the right record.
 *
 * Extracted from app/api/preview/route.ts so the rules can be tested directly —
 * App Router route files should only export handlers, and this logic is where
 * the bugs live.
 *
 * The guarantee these rules exist to protect: never return the WRONG song. A
 * silent player is a disappointment; playing a different record than the one on
 * screen is a defect the listener can't even diagnose.
 */

export const norm = nameKey;

/**
 * Is this release credited to a compilation rather than a performer?
 *
 * This is why "No preview available" kept appearing. A record credited to
 * "Various Artists" has its TRACKS credited to the actual performers on every
 * store — iTunes and Deezer both return "Tame Impala" for a track on a
 * chillwave compilation — so an artist check compared "Tame Impala" against
 * "Various Artists" and rejected every candidate. No compilation could ever
 * resolve a preview, and the live feed is full of them.
 */
export const isCompilation = (artist: string): boolean =>
  /^(various(\s+artists?)?|va|v\.a\.|compilation|assorted)$/i.test(artist.trim());

/**
 * Does a candidate's artist plausibly match the one we asked for?
 * Prefix-based so "Beyoncé" matches "Beyoncé feat. Jay-Z".
 */
export const artistMatches = (candidate: string, wanted: string): boolean => {
  const c = norm(candidate);
  const w = norm(wanted);
  if (!c || !w) return false;
  return c.includes(w.slice(0, 12)) || w.includes(c.slice(0, 12));
};

/** 2 = exact, 1 = one contains the other, 0 = unrelated. */
export const titleCloseness = (candidate: string, wanted: string): number => {
  const c = norm(candidate);
  const w = norm(wanted);
  if (!c || !w) return 0;
  if (c === w) return 2;
  return c.includes(w) || w.includes(c) ? 1 : 0;
};

/** Another instalment ("2", "Vol. 3", "Part II"), and not a year's remaster ("2011 Remaster"). */
const INSTALMENT = /^(?!(?:19|20)\d\d(?:re|mix|mono|stereo|version|edition|digital))(?:\d|v\d|vol|part|pt|chapter)/;

/**
 * titleCloseness, minus the overlaps that mean nothing or mean another record:
 * "x" is in half of all titles, and "Donda 2" is not "Donda".
 */
export const titleNear = (candidate: string, wanted: string): number => {
  const close = titleCloseness(candidate, wanted);
  if (close !== 1) return close;
  const [short, long] = [norm(candidate), norm(wanted)].sort((a, b) => a.length - b.length);
  const leads = long.startsWith(short);
  if (short.length < 3 || (short.length < 5 && !leads)) return 0;
  return leads && INSTALMENT.test(long.slice(short.length)) ? 0 : 1;
};

/**
 * Should this candidate be considered at all?
 *
 * For a normal release the ARTIST must match, and the album or the song must
 * carry the name we asked for: "some other song by the same artist" is still
 * the wrong song. For a compilation there is no performer to verify against, so
 * the ALBUM must be the one we asked for — which preserves the same guarantee
 * by a different route.
 */
export function candidateAcceptable(opts: {
  wantedArtist: string;
  wantedTitle: string;
  candidateArtist: string;
  candidateAlbum: string;
  candidateTrack?: string;
}): boolean {
  if (isCompilation(opts.wantedArtist)) {
    // Exact (2), not merely overlapping (1): a partial match is exactly how
    // "Chill Drives, Vol. 2" passed for "Chill Drives" — a different record in
    // the same series, the one mix-up this album check exists to prevent.
    return titleCloseness(opts.candidateAlbum, opts.wantedTitle) === 2;
  }
  if (!artistMatches(opts.candidateArtist, opts.wantedArtist)) return false;
  return Math.max(titleNear(opts.candidateAlbum, opts.wantedTitle), titleNear(opts.candidateTrack ?? "", opts.wantedTitle)) > 0;
}

/**
 * The candidate that is most surely the record: its own album by name first,
 * then the song by name, and the store's own order between equals. Null when
 * none of them is it.
 */
export function pickPreview<T>(
  candidates: T[],
  want: { artist: string; title: string },
  read: (c: T) => { artist: string; album: string; track: string; url: string | undefined }
): T | null {
  let best: T | null = null;
  let score = 0;
  for (const c of candidates) {
    const got = read(c);
    if (!got.url) continue;
    if (!candidateAcceptable({ wantedArtist: want.artist, wantedTitle: want.title, candidateArtist: got.artist, candidateAlbum: got.album, candidateTrack: got.track })) continue;
    const s = titleNear(got.album, want.title) * 2 + titleNear(got.track, want.title);
    if (s > score) [best, score] = [c, s];
  }
  return best;
}

/** A day, for an address that doesn't say when it stops working. */
export const PREVIEW_GOOD_FOR = 86_400;

/**
 * How many seconds a preview's address can be handed out for. Deezer signs
 * theirs (`hdnea=exp=1767000000~acl=…`) and refuses them a few minutes later:
 * kept for a day, they were dead links for all but the first of it.
 */
export function previewGoodFor(urls: (string | null | undefined)[], now = Date.now()): number {
  let left = PREVIEW_GOOD_FOR;
  for (const url of urls) {
    if (!url) continue;
    const exp = /(?:^|[?&=~])exp(?:=|%3D)(\d{9,11})(?!\d)/i.exec(url)?.[1];
    // A minute in hand, for the listening.
    if (exp) left = Math.min(left, Number(exp) - Math.floor(now / 1000) - 60);
    else if (/(^|\.)(dzcdn\.net|deezer\.com)$/.test(hostOf(url))) left = Math.min(left, 300);
  }
  return Math.max(0, left);
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

/** Cache headers for an answer that carries preview addresses. */
export function previewCaching(seconds: number): Record<string, string> {
  if (seconds <= 0) return { "Cache-Control": "no-store" };
  return { "Cache-Control": `public, max-age=${seconds}`, "CDN-Cache-Control": `public, max-age=${seconds}`, "Netlify-Vary": "query" };
}
