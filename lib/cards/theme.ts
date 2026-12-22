/**
 * Pulsar — card palette.
 *
 * Satori draws outside the app: no Tailwind, no app/globals.css custom
 * properties, so the palette is restated as literals here. Keep them in
 * step with :root in app/globals.css (the same values remotion/tokens.ts
 * restates for the video). test/cards.test.ts checks the J-card accents against
 * components/Artwork.tsx, which is where a record's stripe colour is decided.
 */

export const CARD_COLOR = {
  deck900: "#0c0a1d",
  deck800: "#15112e",
  deck700: "#1d1846",
  deck600: "#2f2762",
  chrome700: "#625a85",
  ink: "#f6f1ff",
  ink400: "#aca4cb",
  ink600: "#736b98",
  sony: "#ffab8f",
  tps: "#a99bff",
  sport: "#ffdf9e",
  vu: "#ff6f91",
  lcd: "#8fe6e0",
  creamTop: "#fdf3e6",
  creamBottom: "#f1e0cb",
  /** Ink written on a tape's paper. */
  labelInk: "#15112e",
  labelInkSoft: "rgba(21, 17, 46, 0.62)",
  /** The faint lines you write on. */
  rule: "rgba(98, 90, 133, 0.28)",
} as const;

/** Same five, same order, as JCARD_ACCENTS in components/Artwork.tsx. */
export const CARD_ACCENTS = [
  CARD_COLOR.sony,
  CARD_COLOR.tps,
  CARD_COLOR.sport,
  CARD_COLOR.lcd,
  CARD_COLOR.vu,
] as const;

/**
 * The stripe a record gets in the app (Artwork's jcardAccent, seeded by the
 * lower-cased artist), so a tape on the card is the colour it is in the crate.
 * Not imported from there: that module is a client component that pulls in
 * next/image, which a route handler and the tsx build script can't use.
 */
export function cardAccentIndex(artist: string): number {
  const seed = artist.toLowerCase();
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return h % CARD_ACCENTS.length;
}
export const cardAccent = (artist: string): string => CARD_ACCENTS[cardAccentIndex(artist)];

/** Font family names registered with Satori by lib/cards/fonts.ts. */
export const CARD_FONT = { wide: "Archivo Wide", sans: "Archivo", hand: "Covered By Your Grace, Caveat" } as const;
