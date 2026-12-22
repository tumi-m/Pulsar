/**
 * The stripe on a record's tape: a Walkman accent per artist, the same one every
 * session. From the palette rather than an arbitrary hue, so a tape never
 * clashes with the machine it is in.
 */
const JCARD_ACCENTS = ["#ff5f1f", "#5b93f2", "#ffc816", "#7ed9ae", "#f0402e"] as const;

export function jcardAccent(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return JCARD_ACCENTS[h % JCARD_ACCENTS.length];
}
