/**
 * Names as letters. Whether two of them are the same record is decided in
 * lib/identity, and so is the key to file one under.
 */

/**
 * Fold accents and case. Everything below keeps letters and digits of ANY
 * script: the old `[^a-z0-9]` filter reduced a Japanese or Korean title to an
 * empty string — which can never match — and turned "Beyoncé" into "beyonc".
 */
export function fold(s: string): string {
  return (s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * Lowercase, drop bracketed asides and punctuation, collapse whitespace. Drops
 * "(Blue Album)" and "(Live)" as well: for a quest's step, and never for telling
 * two records apart.
 */
export function normaliseTitle(s: string): string {
  return fold(s)
    .replace(/\(.*?\)|\[.*?\]/g, "") // (Deluxe Edition), [Explicit]
    .replace(/&/g, "and")
    .replace(/\s*[-–—]\s*(deluxe|expanded|remaster\w*|anniversary|edition|explicit|clean|single|ep|album)\b.*$/i, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Somebody's name as a key: letters and digits of any script, run together. A name that
 * is all signs or all brackets ("÷", "( )") stays as it is written. Keys that
 * kept a-z only made every Japanese record the same record.
 */
export function nameKey(s: string): string {
  const whole = fold(s).replace(/\s+/g, "");
  const bare = whole.replace(/\(.*?\)|\[.*?\]/g, "");
  return bare.replace(/&/g, "and").replace(/[^\p{L}\p{N}]/gu, "") || bare || whole;
}

export function normaliseArtist(s: string): string {
  return fold(s)
    .replace(/&/g, "and")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .trim();
}
