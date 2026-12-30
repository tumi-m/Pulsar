/**
 * Names as keys: for telling two records in a list apart, and for finding one
 * again. Whether what a catalogue found is what was asked for is decided in
 * lib/identity.
 */

/**
 * Fold accents and case. Everything below keeps letters and digits of ANY
 * script: the old `[^a-z0-9]` filter reduced a Japanese or Korean title to an
 * empty string — which can never match — and turned "Beyoncé" into "beyonc".
 */
export function fold(s: string): string {
  return (s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** Lowercase, drop bracketed asides and punctuation, collapse whitespace. */
export function normaliseTitle(s: string): string {
  return fold(s)
    .replace(/\(.*?\)|\[.*?\]/g, "") // (Deluxe Edition), [Explicit]
    .replace(/&/g, "and")
    .replace(/\s*[-–—]\s*(deluxe|expanded|remaster\w*|anniversary|edition|explicit|clean|single|ep|album)\b.*$/i, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * A name as a key: letters and digits of any script, run together. A name that
 * is all signs or all brackets ("÷", "( )") stays as it is written. Keys that
 * kept a-z only made every Japanese record the same record.
 */
export function nameKey(s: string): string {
  const whole = fold(s).replace(/\s+/g, "");
  const bare = whole.replace(/\(.*?\)|\[.*?\]/g, "");
  return bare.replace(/&/g, "and").replace(/[^\p{L}\p{N}]/gu, "") || bare || whole;
}

/** One record, however its artist and edition are written. */
export function recordKey(artist: string, title: string): string {
  const the = (s: string) => s.trim().replace(/^the\s+/i, "");
  return `${nameKey(the(artist))}::${nameKey(normaliseTitle(the(title))) || nameKey(title)}`;
}

export function normaliseArtist(s: string): string {
  return fold(s)
    .replace(/&/g, "and")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .trim();
}
