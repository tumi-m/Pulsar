/**
 * Fitting a record's title and artist to the lines there are for them.
 *
 * A character cap alone was the wrong measure: "The Rise and Fall of Ziggy
 * Stardust and the Spiders from Mars" is under the 64-character data bound but
 * three lines at the smallest size, so the block's overflow:hidden quietly
 * dropped "SPIDERS FROM MARS" with nothing to show text was missing. Text is
 * now laid out ahead of time — glyph advances, greedy word wrap — and what
 * still doesn't fit is cut at a word and ends on an ellipsis.
 *
 * Why a table instead of measuring: the CLI, the Player and the web renderer
 * all lay text out in their own document, and the CLI bundle may not have the
 * fonts registered when this runs, so measuring a live node would be measuring
 * the wrong thing. Advances are fixed by the font file; these are Archivo's, in
 * thousandths of an em, read from the two cuts in public/fonts that
 * remotion/faces.ts loads. Kerning mostly tightens, so the sum of advances is a
 * slight overestimate, which is the safe side to be wrong on.
 */

const GLYPHS = " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~ÆÐØÞŒæðøþßœı…’‘“”–—·•€×¡¿«»";
// prettier-ignore
const ADVANCE_300 = [340, 269, 318, 717, 611, 1042, 831, 157, 322, 322, 431, 700, 265, 416, 265, 304, 731, 629, 715, 726, 680, 724, 729, 648, 736, 729, 265, 265, 700, 700, 700, 639, 1291, 877, 872, 953, 936, 871, 778, 1016, 936, 314, 655, 852, 668, 1068, 937, 1027, 836, 1027, 894, 845, 772, 914, 816, 1138, 898, 808, 805, 282, 304, 282, 700, 592, 223, 696, 686, 674, 686, 700, 364, 686, 667, 237, 235, 627, 237, 1074, 667, 704, 686, 686, 386, 611, 385, 667, 587, 840, 620, 587, 595, 296, 294, 296, 700, 1305, 936, 1027, 839, 1611, 1165, 704, 704, 686, 738, 1200, 237, 779, 256, 256, 425, 425, 625, 1250, 418, 374, 747, 700, 269, 639, 575, 575];
// prettier-ignore
const ADVANCE_500 = [205, 282, 407, 582, 524, 958, 710, 227, 356, 356, 407, 630, 288, 333, 288, 296, 574, 547, 571, 575, 566, 573, 575, 564, 575, 574, 315, 315, 630, 630, 630, 595, 1002, 695, 702, 725, 731, 674, 611, 795, 734, 274, 571, 677, 552, 846, 734, 785, 667, 785, 722, 670, 612, 728, 659, 938, 683, 666, 635, 316, 296, 316, 630, 495, 197, 550, 579, 532, 579, 554, 293, 573, 573, 238, 236, 528, 238, 860, 573, 583, 579, 579, 346, 524, 305, 572, 516, 740, 529, 516, 503, 372, 245, 372, 630, 999, 731, 785, 684, 1215, 894, 589, 583, 576, 622, 942, 238, 901, 258, 258, 435, 435, 500, 1000, 333, 407, 580, 630, 282, 595, 560, 560];

function table(advances: readonly number[]): Map<string, number> {
  const m = new Map<string, number>();
  [...GLYPHS].forEach((ch, i) => m.set(ch, advances[i] / 1000));
  return m;
}

const TABLES = { 300: table(ADVANCE_300), 500: table(ADVANCE_500) } as const;

/** CJK, kana, Hangul and full-width forms are a full em in any font that has them. */
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;
/** Anything else unknown (Greek, Cyrillic, symbols, emoji): wider than all but M and W. */
const UNKNOWN_EM = 0.92;

export type Face = { weight: 300 | 500; letterSpacingEm: number };

function charEm(ch: string, glyphs: Map<string, number>): number {
  const known = glyphs.get(ch);
  if (known !== undefined) return known;
  // É → E + ◌́: accented capitals keep their base letter's advance.
  const base = ch.normalize("NFD").replace(/\p{M}/gu, "");
  if (base === "") return 0;
  if (base !== ch && base.length === 1 && glyphs.has(base)) return glyphs.get(base)!;
  return WIDE.test(ch) ? 1 : UNKNOWN_EM;
}

/** Width of `text` as drawn in `face`, in ems (letter-spacing included). */
export function textWidthEm(text: string, face: Face): number {
  const glyphs = TABLES[face.weight];
  let em = 0;
  for (const ch of text) em += charEm(ch, glyphs) + face.letterSpacingEm;
  return em;
}

/**
 * How many lines `text` wraps to in a box `width` px wide — the browser's
 * greedy fill, breaking at spaces, and mid-word only for a word too long for a
 * line on its own (the title's overflow-wrap: anywhere). Breaking only at
 * spaces where a browser may also break after a hyphen errs towards more lines.
 */
export function lineCount(text: string, fontSize: number, width: number, face: Face): number {
  const words = text.split(" ").filter(Boolean);
  if (words.length === 0) return 0;
  const space = textWidthEm(" ", face) * fontSize;
  let lines = 1;
  let used = 0;
  for (const word of words) {
    const w = textWidthEm(word, face) * fontSize;
    if (used === 0 && w <= width) {
      used = w;
    } else if (used > 0 && used + space + w <= width) {
      used += space + w;
    } else if (w <= width) {
      lines++;
      used = w;
    } else {
      // Too long for any line: it starts a fresh one and is cut by characters.
      if (used > 0) lines++;
      used = 0;
      for (const ch of word) {
        const c = textWidthEm(ch, face) * fontSize;
        if (used > 0 && used + c > width) {
          lines++;
          used = 0;
        }
        used += c;
      }
    }
  }
  return lines;
}

/**
 * The longest start of `text` that `fits`, ending on an ellipsis. Cut between
 * words when that keeps most of what a cut mid-word would, and never leave a
 * dangling "&" or comma in front of the ellipsis.
 */
export function truncateToFit(text: string, fits: (candidate: string) => boolean): string {
  const base = text.replace(/…$/, "").trimEnd();
  const finish = (s: string) => `${s.replace(/[\s,;:&+/·–—-]+$/u, "")}…`;
  const chars = [...base];
  let byChar = "";
  for (let n = chars.length - 1; n >= 1; n--) {
    const candidate = finish(chars.slice(0, n).join(""));
    if (candidate !== "…" && fits(candidate)) {
      byChar = candidate;
      break;
    }
  }
  const words = base.split(" ");
  for (let n = words.length - 1; n >= 1; n--) {
    const candidate = finish(words.slice(0, n).join(" "));
    if (candidate === "…" || !fits(candidate)) continue;
    // "SOMETHING…" beats "SOMETHING VERYLONGWO…", but not "S…" over "SOMETHING VERYLONGWO…".
    return candidate.length >= byChar.length * 0.6 ? candidate : byChar;
  }
  return byChar || "…";
}

/* ── a record's two lines of type ───────────────────────────────── */

/** The text column under a cover: the frame less a safe margin a side. */
export const LABEL_TEXT_WIDTH = 1080 - 2 * 90;
/**
 * Headroom for what a table can't see — sub-pixel layout, a renderer that
 * rounds differently. Kerning already leaves ~1% in hand, and with every
 * width overestimated greedy wrapping can only find as many lines as the
 * browser or more, so a little is enough; too much only costs a borderline
 * title a size step.
 */
const SAFETY = 0.98;

export const TITLE_FACE: Face = { weight: 300, letterSpacingEm: -0.04 };
export const TITLE_LINE_HEIGHT = 1.06;
/**
 * Title sizes, largest first. The biggest only for a title that fits on one
 * line; the smallest gets a third line because three of 56px are no taller than
 * two of 84px, the block the layout is budgeted for (see TITLE_TOP in tokens.ts).
 */
export const TITLE_STEPS: readonly { fontSize: number; maxLines: number }[] = [
  { fontSize: 112, maxLines: 1 },
  { fontSize: 84, maxLines: 2 },
  { fontSize: 70, maxLines: 2 },
  { fontSize: 56, maxLines: 3 },
];

export type FittedTitle = { text: string; fontSize: number; maxLines: number };

export function fitTitle(title: string, width: number = LABEL_TEXT_WIDTH): FittedTitle {
  const room = width * SAFETY;
  for (const step of TITLE_STEPS) {
    if (lineCount(title, step.fontSize, room, TITLE_FACE) <= step.maxLines) return { text: title, ...step };
  }
  const last = TITLE_STEPS[TITLE_STEPS.length - 1];
  const text = truncateToFit(title, (t) => lineCount(t, last.fontSize, room, TITLE_FACE) <= last.maxLines);
  return { text, ...last };
}

export const ARTIST_FACE: Face = { weight: 500, letterSpacingEm: 0 };
/** One line under the title; a long name steps down before it is cut. */
export const ARTIST_SIZES = [46, 40, 34] as const;

export type FittedArtist = { text: string; fontSize: number };

export function fitArtist(artist: string, width: number = LABEL_TEXT_WIDTH): FittedArtist {
  const room = width * SAFETY;
  const fits = (text: string, size: number) => textWidthEm(text, ARTIST_FACE) * size <= room;
  for (const fontSize of ARTIST_SIZES) {
    if (fits(artist, fontSize)) return { text: artist, fontSize };
  }
  const smallest = ARTIST_SIZES[ARTIST_SIZES.length - 1];
  return { text: truncateToFit(artist, (t) => fits(t, smallest)), fontSize: smallest };
}
