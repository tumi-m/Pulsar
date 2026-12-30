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
 * Artists are compared as everywhere else (lib/identity).
 */

import { artistFit } from "./identity";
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

export const sameArtist = (a: string, b: string): boolean => artistFit(a, b) > 0;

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
