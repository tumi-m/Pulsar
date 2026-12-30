import { artistFit, CLOSE, COMPANY, EDITION, IMITATION, isOther, SAME, titleFit, titleRank, VERSION } from "./identity";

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
 * The candidate that is most surely the record, and how sure that is (lib/identity):
 * its own album by name, with a song that is as it is on the record, then the
 * song by name wherever it is. With somebody else in the credit it is never quite
 * sure: "Calm Down" with Selena Gomez is the remix. A live take or a remix of the
 * song isn't the song, however little else there is: 231 records everybody knows
 * never needed one (test/known). Null when none of them is it.
 */
export function pickPreview<T>(
  candidates: readonly T[],
  want: { artist: string; title: string },
  read: (c: T) => { artist: string; album: string; track: string; url: string | undefined }
): { hit: T; sure: number } | null {
  const anyone = isCompilation(want.artist);
  let best: { hit: T; sure: number } | null = null;
  let top = -Infinity;
  for (const c of candidates) {
    const got = read(c);
    if (!got.url) continue;
    const album = titleFit(want.title, got.album);
    // On a compilation everybody is somebody else, so it has to be that very album.
    const track = anyone ? 0 : titleFit(want.title, got.track);
    const who = anyone ? 3 : artistFit(want.artist, got.artist);
    const fits = Math.max(album, track);
    // "Creep (Acoustic)" is no more Creep for being on the Creep EP.
    if (!who || track === VERSION || fits < (anyone || who === 1 ? EDITION : CLOSE)) continue;
    if (!anyone && IMITATION.test(`${got.artist} ${got.track}`) && !IMITATION.test(`${want.artist} ${want.title}`)) continue;
    // The live song at the end of a reissue is on the record, and the last of it to play.
    const extra = isOther(got.track) && !isOther(want.title);
    const score = titleRank(want.title, got.album) * 1.1 + track - COMPANY[who] - (extra ? SAME : 0);
    if (score > top) [best, top] = [{ hit: c, sure: Math.min(fits, who < 3 ? CLOSE : fits) }, score];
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
