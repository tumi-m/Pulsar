import { unprintable } from "../ai/printable";
import { tracklist } from "../lookup/album";
import { articleOn, yearOf } from "../lookup/article";
import { shelfFor } from "../shelf-near";
import type { Release } from "../types";
import type { LinerNotes } from "./types";

/**
 * A back for a record nobody has written about: its songs, how the encyclopedia
 * introduces it, and what the shop files next to it. Everything on it is
 * certain and none of it needs a model. Server-only.
 */

/** The first sentence or two, quoted. */
function introduction(text: string): string {
  const first = text.split("\n")[0].trim();
  const ends = [...first.matchAll(/[.!?]["”’')]*(?=\s+[\p{Lu}"“]|$)/gu)].map((m) => m.index + m[0].length).filter((i) => !/\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|No|Vol|Pt|feat|ft|\p{Lu})\.$/u.test(first.slice(0, i)));
  return first.slice(0, ends.findLast((i) => i <= 340) ?? ends[0] ?? 0);
}

export async function plainBack(record: Release): Promise<LinerNotes | null> {
  const song = record.type === "single";
  const [album, article] = await Promise.all([
    song ? null : tracklist(record.artist, record.title).catch(() => null),
    articleOn({ artist: record.artist, title: record.title, song, year: yearOf(record) }).catch(() => null),
  ]);
  const songs = album?.tracks.slice(0, 40).map((t) => ({ title: t.title, ms: t.durationMs })) ?? [];
  const opening = article ? introduction(article.text) : "";
  // Quoted as it stands, and anybody can have edited it this morning.
  const quote = unprintable(opening) ? "" : opening;
  const next = shelfFor(record, 3).map((release) => ({ release, why: [release.genre?.split("/")[0].trim(), release.release_date.startsWith("1900") ? "" : release.release_date.slice(0, 4)].filter(Boolean).join(", ") }));
  if (!songs.length && !quote && !next.length) return null;
  return {
    knows: "neither",
    paragraphs: [],
    listen: [],
    next,
    from: [],
    by: "",
    ...(article ? { article: { title: article.title, url: article.url } } : {}),
    plain: { songs, ...(quote ? { quote } : {}) },
  };
}
