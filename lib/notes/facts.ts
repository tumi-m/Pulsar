import { discography } from "../lookup/artist";
import { coversFor } from "../covers";
import { articleOn, yearOf } from "../lookup/article";
import { EDITION, titleFit } from "../identity";
import { Unanswered } from "../musicbrainz";
import type { Release } from "../types";
import type { NoteFacts } from "./note";

/** What can be found out about a record before anybody writes about it. Server-only. */

const COVER_HOSTS = /(^|\.)(mzstatic\.com|dzcdn\.net|coverartarchive\.org|archive\.org|wikimedia\.org|scdn\.co)$/i;
const LARGEST_COVER = 1_500_000;

/** Where a cover is. The shop's own records have an address of Pulsar's that goes and looks. */
async function found(address: string | null | undefined): Promise<string | null | undefined> {
  if (!address?.startsWith("/api/artwork?")) return address;
  const q = new URLSearchParams(address.slice(address.indexOf("?")));
  for await (const url of coversFor(q.get("artist") ?? "", q.get("title") ?? "")) return url;
  return null;
}

/** The cover as the model takes it, or undefined. */
export async function coverOf(address: string | null | undefined): Promise<string | undefined> {
  try {
    const url = new URL((await found(address)) ?? "");
    if (url.protocol !== "https:" || !COVER_HOSTS.test(url.hostname)) return undefined;
    // Big enough to read the lettering, and no bigger.
    const res = await fetch(url.href.replace(/\/\d+x\d+(bb)?(-\d+)?\.(jpg|png|webp)$/i, "/600x600bb.jpg"), { signal: AbortSignal.timeout(10_000) });
    if (!res.ok || !/^image\/(jpeg|png|webp)/.test(res.headers.get("content-type") ?? "")) return undefined;
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.length && bytes.length <= LARGEST_COVER ? bytes.toString("base64") : undefined;
  } catch {
    return undefined;
  }
}

const ENOUGH_ABOUT = 1_600;
/** What the encyclopedia opens with, if it has the record. Throws when it wouldn't say. */
export async function aboutIt(r: Pick<Release, "artist" | "title" | "type" | "release_date">): Promise<Pick<NoteFacts, "about">> {
  const article = await articleOn({ artist: r.artist, title: r.title, song: r.type === "single", year: yearOf(r) });
  return article ? { about: article.text.slice(0, ENOUGH_ABOUT).replace(/\s+/g, " ").replace(/[^.]*$/, "") } : {};
}

/** Where the artist sits, when the artist Deezer has by that name is this one: they made this record. Throws when nobody would say. */
export async function placeOf(r: Pick<Release, "artist" | "title" | "release_date">): Promise<Pick<NoteFacts, "near" | "before">> {
  const all = await discography(r.artist, true);
  if (!all) throw new Unanswered("Deezer didn't answer");
  const is = (x: Release) => titleFit(r.title, x.title) >= EDITION;
  if (!all.releases.some(is)) return {};
  const before = all.releases.filter((x) => !x.release_date.startsWith("1900") && x.release_date < r.release_date && !is(x));
  // Albums say more about somebody than their last eight singles.
  before.sort((a, b) => Number(a.type === "single") - Number(b.type === "single") || (a.release_date < b.release_date ? 1 : -1));
  return { near: all.near, before: before.map((x) => ({ title: x.title, year: x.release_date.slice(0, 4) })) };
}
