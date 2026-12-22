/**
 * Is this the same song? The one place the sample feature decides.
 *
 * Titles used to match by containment either way, with punctuation and spaces
 * removed first. Kendrick Lamar's "i" is one letter, so every Kendrick song
 * with an i in it was reported as sampling "That Lady"; "Bound" matched
 * "Bound 2", "Power" matched "Fight the Power". Whole titles match now, and a
 * longer one only when what is left over names an edition, never more words of
 * a title.
 *
 * Artists do need some slack ("The Notorious B.I.G." and "Notorious B.I.G.",
 * "Jay-Z" and "Jay-Z & Kanye West"), so one credit may contain the other, but
 * at word boundaries: "Nas" is not in "Dynasty".
 */

import { fold, normaliseTitle } from "./match";

/** Words of an artist credit, without "the", joiners or punctuation. */
function artistWords(s: string): string[] {
  return fold(s)
    .replace(/[.'’]/g, "") // B.I.G. → big, J.B.'s → jbs
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((w) => w && !["the", "and", "feat", "ft", "featuring", "with"].includes(w));
}

/** Does `inner` appear in `outer` as a run of whole words? */
function hasRun(outer: string[], inner: string[]): boolean {
  if (!inner.length || inner.length > outer.length) return false;
  for (let i = 0; i + inner.length <= outer.length; i++) {
    if (inner.every((w, j) => outer[i + j] === w)) return true;
  }
  return false;
}

export function sameArtist(a: string, b: string): boolean {
  const x = artistWords(a);
  const y = artistWords(b);
  if (!x.length || !y.length) return false;
  if (x.join("") === y.join("")) return true;
  return hasRun(x, y) || hasRun(y, x);
}

/** A title with its apostrophes closed up and any version name dropped. */
function plain(s: string): string {
  return normaliseTitle(s.replace(/['’‘.]/g, "").replace(/\s[-–—]\s(\d{4}\s)?(remaster|mono|stereo|live|single|album|radio)\b.*$/i, ""))
    .replace(/\s+(feat|ft|featuring)\s.*$/, "")
    .trim();
}

/** What normaliseTitle drops ("(Remix)") matters when the whole difference is in the brackets. */
const versionOf = (s: string): string => {
  const m = fold(s).match(/[([]([^)\]]*\b(?:re-?mix|mix)\b[^)\]]*)[)\]]/);
  return m ? m[1].replace(/[^\p{L}\p{N}]+/gu, " ").trim() : "";
};

export function sameSong(a: string, b: string): boolean {
  const x = plain(a);
  const y = plain(b);
  if (!x || !y) return false;
  if (x !== y) return false;
  const vx = versionOf(a);
  const vy = versionOf(b);
  // Asking for the plain title finds its remix too; two named remixes must agree.
  return !vx || !vy || vx === vy;
}

/** One artist, however the credit is punctuated. */
export const artistKey = (artist: string): string => artistWords(artist).join("");

/** A stable key for one song: artist words and plain title, plus the remix if named. */
export function lookupKey(artist: string, title: string): string {
  const v = versionOf(title);
  return `${artistKey(artist)}::${plain(title).replace(/ /g, "")}${v ? `~${v.replace(/ /g, "")}` : ""}`;
}
