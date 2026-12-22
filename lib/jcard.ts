/**
 * The stripe on a record's tape: a Walkman accent per artist, the same one every
 * session. From the palette rather than an arbitrary hue, so a tape never
 * clashes with the machine it is in.
 */
const JCARD_ACCENTS = ["#ffab8f", "#a99bff", "#ffdf9e", "#8fe6e0", "#ff6f91"] as const;

export function jcardAccent(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return JCARD_ACCENTS[h % JCARD_ACCENTS.length];
}
