/**
 * Is that the one that was asked for? The one place it is decided.
 *
 * A catalogue answers any words with something, and for anything famous the
 * right record is in there with karaoke bands, remixes, live takes, sequels and
 * people with a name like it. Four places used to choose between them, each by
 * rules of its own, and all of them by letters inside letters: Nas was in Jonas
 * Brothers, Air in Fairuz, and "Hello" was Hello Adele Tribute's. Asked about
 * 231 records everybody knows (test/known), they were wrong for one in five.
 *
 * So names are compared as names, whole, and titles by what the brackets say.
 * The answer is how good it is and not only whether, for the best one there is
 * to be taken: a live take will do when there is nothing else, and not before.
 */
import { fold, nameKey } from "./match";

/** The same title. */
export const SAME = 4;
/** The same record, in an edition: remastered, deluxe, a radio edit. */
export const EDITION = 3;
/** The same name with more to it: "Legend" and "Legend: The Best of Bob Marley". */
export const CLOSE = 2;
/** The same song and not the same recording: live, a remix, sung again. */
export const VERSION = 1;

/** Letters that are not another letter with something on top. */
const LETTERS: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };

const plain = (s: string): string =>
  fold(s)
    .normalize("NFC")
    .replace(/[øæœßłđðþı]/g, (c) => LETTERS[c])
    .replace(/[’‘`´ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    // P!nk, Ke$ha, A$AP.
    .replace(/(?<=\p{L})!(?=\p{L})/gu, "i")
    .replace(/\$(?=\p{L})/gu, "s")
    .replace(/\s+/g, " ")
    .trim();

const ROMAN: Record<string, string> = { ii: "2", iii: "3", iv: "4", vi: "6", vii: "7", viii: "8", ix: "9" };
const AFTER_PART: Record<string, string> = { ...ROMAN, i: "1", v: "5", x: "10", one: "1", two: "2", three: "3", four: "4" };

/** The words of a title or a name: "Pt. II" and "Part 2" are the same two. */
function words(s: string): string[] {
  const all = s
    .replace(/\b(pt|vol|no|ft|feat|vs)\./g, "$1 ")
    .replace(/(?<=\p{L})[.'](?=\p{L})/gu, "") // B.I.G., m.A.A.d, don't
    .replace(/&|(?<=\s)\+(?=\s)/g, " and ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => (w === "part" || w === "parts" ? "pt" : w === "volume" ? "vol" : w === "jr" ? "junior" : w));
  return all.map((w, i) => (i && (all[i - 1] === "pt" || all[i - 1] === "vol") ? (AFTER_PART[w] ?? w) : i && i === all.length - 1 ? (ROMAN[w] ?? w) : w));
}

/** Words as a key: run together, and without the "The" they may begin with. */
const key = (w: string[]): string => (w.length > 1 && w[0] === "the" ? w.slice(1) : w).join("");

/* ---- who ---------------------------------------------------------------- */

/** What an act may have after its name and still be that act. */
const ENSEMBLE = new Set(["experience", "trio", "quartet", "quintet", "sextet", "septet", "octet", "band", "orchestra", "ensemble", "arkestra", "group", "gang", "bunch"]);

interface Who {
  whole: string;
  /** The names in a joint credit, in order. */
  names: string[];
  /** The whole name's words in alphabetical order: Utada Hikaru is Hikaru Utada. */
  sorted: string;
  /** Without its trio, or its band. */
  bare: string;
}

function who(credit: string): Who {
  // "Queen (Band)", "Burna Boy Official": what a store adds to tell them apart.
  const s = plain(credit).replace(/\s*\((?:band|group|artist|singer|rapper|dj|producer|musician|u[sk]|fr|usa)\)$|(?<=\S)\s+official$/, "");
  const all = words(s);
  const names = s
    .split(/\s*[,;/]\s*|\s+(?:&|\+|and|x|vs\.?|feat\.?|ft\.?|featuring|with|presents|et|y)\s+|\s*[([](?:feat\.?|ft\.?|with)\s+|[)\]]/)
    .map((n) => key(words(n)))
    .filter(Boolean);
  const own = all.filter((w) => w !== "the");
  const bare = own.length > 2 && ENSEMBLE.has(own.at(-1)!) ? own.slice(0, -1) : own;
  const s2 = /^.+'s (.+ .+)$/.exec(s)?.[1]; // Michael Viner's Incredible Bongo Band
  return { whole: key(all) || s.replace(/\s/g, ""), names: s2 ? [...names, key(words(s2))] : names, sorted: own.length > 1 ? [...own].sort().join("") : "", bare: bare.join("") };
}

/**
 * 3 the same name. 2 the same act with others after it, or without. 1 if it may
 * be: named after somebody else ("Juan Enrique Rabling & Police"), or with a
 * band, which is what tribute acts call themselves too. 0 somebody else.
 */
export function artistFit(want: string, got: string): 0 | 1 | 2 | 3 {
  const w = read(whos, want, who);
  const g = read(whos, got, who);
  if (!w.whole || !g.whole) return 0;
  if (w.whole === g.whole || (w.sorted && w.sorted === g.sorted)) return 3;
  if (w.names.length > 1 && w.names.length === g.names.length && w.names.every((n) => g.names.includes(n))) return 3;
  if (g.names[0] === w.whole || w.names[0] === g.whole) return 2;
  if (w.names.length > 1 && w.names[0] === g.names[0]) return 2;
  return (w.bare && w.bare === g.bare) || g.names.includes(w.whole) || w.names.includes(g.whole) ? 1 : 0;
}

/* ---- what --------------------------------------------------------------- */

/** Takes a store has of the same recording. "2019 Mix" is one, "Pop Mix" isn't. */
const SAME_TAKE = /\b(?:original|radio|single|album|lp|ep|long|short|extended|full length|stereo|mono|video|main|explicit|clean|(?:19|20)\d\d|7|12)(?: inch| stereo| mono)? (?:mix|edit|version|master|remaster)\b/g;
/** Sung again in another language. */
const TONGUES = /\b(?:german|french|spanish|italian|japanese|swedish|portuguese|korean|mandarin|chinese|english) (?:\w+ )?(?:version|mix)\b/;
/** Words that are about the edition, when there are no others. */
const ABOUT = new Set(
  "remaster remastered remasters deluxe super expanded extended anniversary edition editions version explicit clean bonus track tracks reissue special complete collector collectors collection box set stereo mono digital master edit single album ep lp disc cd vinyl legacy limited original the and with a of in new audio hd hq hi res standard international import parental advisory".split(" ")
);
/** Said of another recording. The first is what kind of other. */
const OTHER: [string, RegExp][] = [
  ["live", /\b(live|unplugged|acoustic|in concert|sessions?|first take|from the basement|rehearsal|stripped)\b/],
  ["remix", /\b(re ?mix(es|ed)?|re mixes|rmx|mix(es)?|rework(ed)?|bootleg|flip|dub|vip|mash ?up|edits?|bonus beats?)\b/],
  ["voices", /\b(a ?capp?ella|vocals only)\b/],
  ["music", /\b(instrumentals?|orchestral|symphonic|piano|strings|8 ?bit|music box)\b/],
  ["speed", /\b(sped up|slowed|nightcore|reverb|speed up)\b/],
  ["draft", /\b(demos?|early|outtakes?|alternate|alternative|take \d+|unreleased|work in progress|commentary|reprise)\b/],
  ["again", /\b(re ?recorded|re ?imagined|covers?|karaoke|medley|lullaby|\w+ version)\b/],
];
const CREDIT = /^(?:feat|ft|featuring|prod)\b/;
/** Which one of several, and "1" is also the only one. */
const NUMBER = /^(?:pt|vol|chapter|book|no|disc)? ?(\d{1,2})$/;

interface What {
  /** The title without anything in brackets, or after a dash or a colon. */
  core: string;
  /** All of it that is a name, brackets and all. */
  full: string;
  edition: boolean;
  /** "- EP", "- Single": how Apple files a song sold by itself. */
  small: boolean;
  /** Which kinds of other recording it says it is, and in what words. */
  other: string;
  said: string;
}

function what(title: string): What {
  const filed = plain(title);
  const s = filed.replace(/\s+[-–—]\s+(single|ep)$/, "");
  const inside: string[] = [];
  // "(What's the Story) Morning Glory?": in front of the rest it is the title.
  const opening = /^[([]([^)\]]*)[)\]]\s*(?=\S)/.exec(s);
  let rest = (opening ? s.slice(opening[0].length) : s).replace(/\s*[([{]([^()[\]{}]*(?:\([^()]*\)[^()[\]{}]*)*)[)\]}]/g, (_, x: string) => (inside.push(x), " "));
  const cut = /\s+[-–—~]\s+|:\s+/.exec(rest);
  if (cut && cut.index > 0) {
    inside.push(rest.slice(cut.index + cut[0].length));
    rest = rest.slice(0, cut.index);
  }
  rest = rest.replace(/\s(?:feat|ft|featuring)\b.*$/, "");

  const said: string[] = [];
  const kinds = new Set<string>();
  const more: string[] = [];
  let edition = false;
  for (const x of inside) {
    const w = words(x);
    const line = w.join(" ");
    if (!line || CREDIT.test(line)) continue;
    const left = line.replace(SAME_TAKE, " ").trim();
    if (!TONGUES.test(line) && (/\bedition\b/.test(left) || left.split(/\s+/).every((y) => !y || ABOUT.has(y) || /^(?:(?:19|20)\d\d|\d+(?:st|nd|rd|th))$/.test(y)))) {
      edition = true;
      continue;
    }
    const other = /taylors version/.test(left) ? ["taylors"] : TONGUES.test(line) ? ["again"] : OTHER.filter(([, is]) => is.test(left)).map(([k]) => k);
    // One kind is enough: "Live Acoustic Version" is live.
    if (other.length) {
      kinds.add(other[0]);
      said.push(line);
    } else more.push(line);
  }

  let main = words(rest);
  // "Donda Deluxe", with no brackets to say so.
  while (main.length > 1 && /^(deluxe|remaster(ed)?|expanded|reissue)$/.test(main.at(-1)!)) {
    main = main.slice(0, -1);
    edition = true;
  }
  // "MTV Unplugged in New York (Live)" says it twice.
  if (/\b(unplugged|live (at|in|from|on))\b/.test(main.join(" "))) kinds.delete("live");
  const number = more.length === 1 ? NUMBER.exec(more[0])?.[1] : undefined;
  if (number && number !== "1") main.push(...more.splice(0)[0].split(" "));
  const front = opening ? words(opening[1]) : [];
  // A title that is all signs is known by them: "÷", "( )", "★".
  const signs = (rest.trim() || opening?.[0] || s).replace(/\s/g, "");
  const core = key(main) || signs;
  return { core, full: key([...front, ...main, ...more.flatMap((m) => m.split(" "))]) || core, edition, small: s !== filed, other: [...kinds].sort().join(), said: kinds.size ? said.join(" ") : "" };
}

/** SAME, EDITION, CLOSE, VERSION, or 0 for a different thing altogether. */
export function titleFit(want: string, got: string): 0 | 1 | 2 | 3 | 4 {
  const w = read(whats, want, what);
  const g = read(whats, got, what);
  if (!w.core || !g.core) return 0;
  // One of them may have more to its name, and not each something else.
  const same = w.full === g.full;
  if (!same && w.core !== g.full && g.core !== w.full) return 0;
  if (w.other !== g.other) return VERSION;
  if (w.said !== g.said && w.other.includes("remix")) return VERSION;
  if (!same || w.said !== g.said) return CLOSE;
  return w.edition === g.edition ? SAME : EDITION;
}

/**
 * titleFit, to choose by. "First Love - EP" has the very name, and it is no more
 * the album First Love than "First Love (Remastered 2014)" is, but a little less.
 */
export function titleRank(want: string, got: string): number {
  const t = titleFit(want, got);
  return read(whats, got, what).small && !read(whats, want, what).small ? Math.min(t, EDITION) - 0.01 : t;
}

/**
 * A title as a key: one for every edition of a record, and another for another
 * record. Brackets used to be dropped whatever was in them, which made one record
 * of Weezer's Blue, Green and Red, and Taylor Swift's 1989 of her other one.
 */
export function titleKey(title: string): string {
  const w = read(whats, title, what);
  return w.said ? `${w.full}~${w.said.replace(/ /g, "")}` : w.full;
}

/** "Juicy (2005 Remaster)", "Juicy - Remastered" and "Juicy (Radio Edit)" are Juicy, and are looked up as Juicy. */
export const songTitle = (title: string): string =>
  title
    .replace(/\s*[([][^)\]]*\b(remaster(ed)?|deluxe|explicit|clean|album version|single version|feat\.?|ft\.?|featuring|with)\b[^)\]]*[)\]]/gi, "")
    .replace(/\s*[([](\d{4} (digital )?(re)?(mix|master)(\/(mix|master))?|radio (edit|mix|version)|lp (mix|version)|edited)[)\]]/gi, "")
    .replace(/\s+[-–—]\s+([\d]{4}\s+)?(remaster(ed)?|single version|album version|mono|stereo)\b.*$/i, "")
    .trim() || title.trim();

/** One record, however its artist and edition are written. */
export const recordKey = (artist: string, title: string): string => `${nameKey(artist.trim().replace(/^the\s+/i, ""))}::${titleKey(title)}`;

/** Whether a title says it is a remix, a live take or another version of something. */
export const isOther = (title: string): boolean => read(whats, title, what).other !== "";

/** Whether a longer line, such as a video's title, has this name in it, in whole words: "Hello" isn't in "Othello". */
export function holds(line: string, name: string): boolean {
  const all = words(plain(line));
  const wanted = key(words(plain(name)));
  for (let i = 0; wanted && i < all.length; i++) {
    for (let j = i, run = ""; j < all.length && run.length < wanted.length; j++) if ((run += all[j]) === wanted) return true;
  }
  return false;
}

/* ---- both --------------------------------------------------------------- */

export interface Named {
  artist: string;
  title: string;
}

/** Recordings of a song by nobody who made it. They come up first for anything famous. */
export const IMITATION = /\b(karaoke|tribute|made famous|in the style of|originally performed|as performed by|cover version|lullaby|8-?bit|workout mix|backing track|instrumental version|ringtone)\b/i;

/** What somebody else in the credit takes off, by artistFit. */
export const COMPANY = [0, 1.5, 0.5, 0] as const;

/** How good an answer `got` is to `want`, out of SAME. 0 is not an answer. */
export function fit(want: Named, got: Named): number {
  const t = titleFit(want.title, got.title);
  const a = t && artistFit(want.artist, got.artist);
  // Somebody who may not be them has to have the very thing.
  if (!a || (a === 1 && t < EDITION)) return 0;
  if (IMITATION.test(`${got.artist} ${got.title}`) && !IMITATION.test(`${want.artist} ${want.title}`)) return 0;
  return titleRank(want.title, got.title) - COMPANY[a];
}

/** The best of them, and of equals the first. Null when no title is at least `least`. */
export function pick<T>(from: readonly T[], want: Named, name: (x: T) => Named, least: number = CLOSE): T | null {
  let best: T | null = null;
  let top = 0;
  for (const x of from) {
    const got = name(x);
    const f = titleFit(want.title, got.title) >= least ? fit(want, got) : 0;
    if (f > top) [best, top] = [x, f];
  }
  return best;
}

/** The same song by the same people, in whatever version. */
export const alike = (a: Named, b: Named): boolean => titleFit(a.title, b.title) > 0 && artistFit(a.artist, b.artist) > 0;

/** Read once each: a quest holds one title against every record in the shop. */
const whos = new Map<string, Who>();
const whats = new Map<string, What>();
function read<T>(known: Map<string, T>, s: string, how: (s: string) => T): T {
  let got = known.get(s);
  if (!got) {
    if (known.size > 4_000) known.clear();
    known.set(s, (got = how((s ?? "").slice(0, 300))));
  }
  return got;
}
