import { CATALOG } from "../catalog";
import { recordKey } from "../identity";
import { MIXTAPES } from "../mixtapes";
import { SAMPLE_CATALOG } from "../samples-catalog";
import { formatTimecode, lookupTiming } from "../samples-media";
import { namedRecord } from "../clips/feed";
import type { Release } from "../types";
import type { DigRecord, Slim } from "./types";

/**
 * The whole shop, as the model holds it in its head: every record on the shelf
 * with the house's own note on it, every tape, and the book of who sampled whom
 * and where. DeepSeek-V4.1-Flash reads a million tokens at once and this is
 * about forty thousand, so it chooses from all of it by how the music sounds.
 * The Selector used to be handed forty records that shared a word with the
 * question.
 *
 * Every record has a number, and a number is the only way it can name one: it
 * can't recommend a record that isn't there. The text is the same for everyone
 * and never changes while the server runs, so the model's host keeps it warm
 * and asks a fiftieth of the price for it.
 *
 * Server-only.
 */

const year = (r: Release) => (r.release_date.startsWith("1900") ? "" : r.release_date.slice(0, 4));
/** One line, and none of the marks that divide it. */
/** A name with nothing in it that could pass for the end of its field, or of its line. */
export const flat = (s: string | null | undefined) => (s ?? "").replace(/[\s|]+/g, " ").trim();

const TAPES_FROM = 1001;
const BOOK_FROM = 2001;
/** Found while answering. */
const FOUND_FROM = 5001;
/** Sent by the page: their crates, what's new. */
const THEIRS_FROM = 7001;

interface Shop {
  text: string;
  byNumber: ReadonlyMap<number, Release>;
  byKey: ReadonlyMap<string, number>;
}

let shop: Shop | null = null;

export function theShop(): Shop {
  if (shop) return shop;
  const byNumber = new Map<number, Release>();
  const byKey = new Map<string, number>();
  const put = (n: number, r: Release) => {
    byNumber.set(n, r);
    const key = recordKey(r.artist, r.title);
    if (!byKey.has(key)) byKey.set(key, n);
    return n;
  };
  /** A song's number, giving it the next one from `from` if it hasn't got one. */
  const numbered = (from: number) => {
    let next = from;
    return (r: Release) => byKey.get(recordKey(r.artist, r.title)) ?? put(next++, r);
  };

  const shelf = CATALOG.map((r, i) =>
    [put(i + 1, r), flat(r.artist), flat(r.title), year(r), r.type, flat(r.genre), r.mood ?? "", flat(r.label), r.tags.slice(0, 5).map(flat).join(", "), flat(r.curator_note)].join("|")
  );
  const onTape = numbered(TAPES_FROM);
  const tapes = MIXTAPES.map(
    (t) => `"${t.title}": ${flat(t.line)}\n${t.songs.map((s) => `${onTape(s)}|${flat(s.artist)}|${flat(s.title)}|${year(s)}${s.note ? `|${flat(s.note)}` : ""}`).join("\n")}`
  );
  const inBook = numbered(BOOK_FROM);
  const book = SAMPLE_CATALOG.map((s) => {
    const song = namedRecord(s.artist, s.title, s.year);
    const source = namedRecord(s.sourceArtist, s.sourceTitle, s.sourceYear);
    const at = lookupTiming(s.artist, s.title, s.sourceArtist, s.sourceTitle);
    return [
      `${inBook(song)}|${flat(s.artist)}|${flat(s.title)}|${s.year}`,
      `${s.partial ? "replays" : "samples"} ${inBook(source)}|${flat(s.sourceArtist)}|${flat(s.sourceTitle)}|${s.sourceYear}`,
      at ? `heard at ${formatTimecode(at.inSong)}, taken from ${formatTimecode(at.inSource)}` : "",
      flat(s.note),
    ]
      .filter(Boolean)
      .join(" ; ");
  });

  const text = [
    "THE SHELF: number|artist|title|year|type|genre|mood|label|tags|the shop's note",
    shelf.join("\n"),
    "",
    "THE TAPES, Pulsar's own mixtapes: number|artist|title|year|note",
    tapes.join("\n"),
    "",
    "THE SAMPLE BOOK, checked by hand: a song ; what it took ; when it is heard and where it was taken from ; what was taken",
    book.join("\n"),
  ].join("\n");
  return (shop = { text, byNumber, byKey });
}

/** The numbers in one conversation: the shop's, and those given out on the way. */
export class Numbers {
  private shop = theShop();
  private found = new Map<number, Release>();
  private theirs = new Map<number, Slim>();
  private keys = new Map<string, number>();
  private nextFound = FOUND_FROM;
  private nextTheirs = THEIRS_FROM;

  /** The number of a record by this name, if it has one. */
  of(artist: string, title: string): number | undefined {
    const key = recordKey(artist, title);
    return this.shop.byKey.get(key) ?? this.keys.get(key);
  }

  /** A record the server has in full. */
  add(r: Release): number {
    const has = this.of(r.artist, r.title);
    if (has !== undefined) return has;
    const n = this.nextFound++;
    this.found.set(n, r);
    this.keys.set(recordKey(r.artist, r.title), n);
    return n;
  }

  /** One the page has: it is sent back as its id. */
  addTheirs(r: Slim): number {
    const has = this.of(r.artist, r.title);
    if (has !== undefined) return has;
    const n = this.nextTheirs++;
    this.theirs.set(n, r);
    this.keys.set(recordKey(r.artist, r.title), n);
    return n;
  }

  record(n: number): DigRecord | null {
    const release = this.shop.byNumber.get(n) ?? this.found.get(n);
    if (release) return { release };
    const theirs = this.theirs.get(n);
    return theirs ? { id: theirs.id } : null;
  }
}
