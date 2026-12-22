/**
 * Inks for the sleeves Pulsar prints when a record has no cover it can find.
 *
 * Each is a set that could have been printed together: a stock, three inks and
 * the colour of the type, which always clears 4.5:1 on the stock
 * (test/sleeve.test.ts). They share the machine's own orange, cobalt, yellow
 * and cream, so a shelf of them belongs beside it.
 */
export interface Inks {
  stock: string;
  a: string;
  b: string;
  c: string;
  type: string;
}

export const INKS = {
  coral: { stock: "#f3e4c8", a: "#ec6547", b: "#1c2b4a", c: "#f4b52e", type: "#1c2b4a" },
  cobalt: { stock: "#3a55b8", a: "#ff9fb8", b: "#f7e9d2", c: "#ff6426", type: "#fbf0dc" },
  forest: { stock: "#0f3d33", a: "#9ed9b8", b: "#ec8449", c: "#f3e6cc", type: "#f3e6cc" },
  mustard: { stock: "#f0bd4e", a: "#5b2a1b", b: "#ff6a2a", c: "#c5e4ec", type: "#3b1a10" },
  lilac: { stock: "#c9b6f2", a: "#d2473f", b: "#2a1a4a", c: "#ffe3b0", type: "#2a1a4a" },
  oxblood: { stock: "#682233", a: "#ff8fa3", b: "#f6d9b8", c: "#ee5a30", type: "#fbe6d2" },
  carbon: { stock: "#16140f", a: "#ec6d3e", b: "#efe6d6", c: "#7f8b95", type: "#efe6d6" },
  sky: { stock: "#a9d3ea", a: "#de4f3e", b: "#12355b", c: "#fff1d6", type: "#12355b" },
  jade: { stock: "#58a899", a: "#fbe3b5", b: "#0b2f3a", c: "#ff7a58", type: "#06212a" },
  plum: { stock: "#ead5b7", a: "#7a2048", b: "#0e7c7b", c: "#f08a3c", type: "#4a1230" },
  violet: { stock: "#2a1b5e", a: "#ff6f59", b: "#8e7bff", c: "#ffd166", type: "#ffe9d6" },
  paper: { stock: "#f4f1ea", a: "#1557d6", b: "#111318", c: "#ffb400", type: "#111318" },
  flame: { stock: "#ee7c52", a: "#1f100a", b: "#ffd9a0", c: "#b3200f", type: "#1f100a" },
  blossom: { stock: "#ffb3c1", a: "#0b6e4f", b: "#f2542d", c: "#fff3dc", type: "#0a3d2d" },
  olive: { stock: "#5f6a3c", a: "#f5e3b8", b: "#c7b5f5", c: "#f0673c", type: "#fbf2da" },
  dusk: { stock: "#16324f", a: "#f4d35e", b: "#ee964b", c: "#78b7d0", type: "#f8efd9" },
} satisfies Record<string, Inks>;

export type InkName = keyof typeof INKS;
export const INK_NAMES = Object.keys(INKS) as InkName[];

/** Which inks suit a style of music. Anything else may have any of them. */
const BY_GENRE: [RegExp, InkName[]][] = [
  [/jazz|bossa|blues/i, ["cobalt", "paper", "flame", "sky", "carbon", "plum"]],
  [/hip.?hop|rap|drill|trap|grime/i, ["flame", "carbon", "mustard", "oxblood", "paper", "coral", "cobalt", "forest", "violet"]],
  [/soul|r ?& ?b|funk|disco|gospel/i, ["plum", "mustard", "oxblood", "olive", "coral", "jade", "violet", "blossom", "dusk"]],
  [/house|techno|electro|garage|bass|amapiano|dance/i, ["violet", "cobalt", "jade", "carbon", "lilac", "dusk", "coral", "blossom", "sky"]],
  [/ambient|classical|folk|country/i, ["sky", "forest", "plum", "olive", "dusk", "paper"]],
  [/afro|reggae|dub|latin|dancehall|highlife/i, ["mustard", "forest", "flame", "jade", "coral", "olive", "cobalt", "plum", "violet"]],
  [/rock|punk|metal|indie|alt/i, ["carbon", "oxblood", "sky", "paper", "lilac", "dusk", "coral", "olive", "flame"]],
  [/pop|k-?pop|city/i, ["blossom", "lilac", "cobalt", "sky", "coral", "violet", "mustard", "plum", "dusk"]],
];
export const inksFor = (genre?: string | null): InkName[] => BY_GENRE.find(([re]) => genre && re.test(genre))?.[1] ?? INK_NAMES;
