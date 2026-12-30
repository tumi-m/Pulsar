#!/usr/bin/env tsx
/**
 * Pulsar — the day a record really came out.
 *
 * Until 23 December 2026 a record whose date wasn't known was saved with the day
 * it was found, and again with that day's whenever it turned up (lib/feed). A
 * quarter of the archive was this autumn's, She's So Unusual with it, and all of
 * it ahead of what is new. This asks Deezer about each one and puts it right.
 *
 *   npm run dates                looks at 300 of them, and changes nothing
 *   npm run dates -- --save      all of them
 *
 * A date is only ever moved back, and what it was is printed.
 */

import { deezer, deezerCount } from "../lib/deezer";
import { EDITION, titleFit } from "../lib/identity";
import { nameKey } from "../lib/match";
import { supabaseAdmin } from "../lib/supabase";
import { everything } from "./archive";
import { config } from "./env";

interface Row {
  id: string;
  artist: string;
  title: string;
  release_date: string;
  created_at: string;
  artwork_url: string | null;
  curator_note: string | null;
}

/** Since the ingest of this day, what it can't date isn't saved. */
const MENDED = "2026-12-24";

/** Dated the day it was found or later, from when that could mean nobody knew. */
export const isGuess = (r: Pick<Row, "release_date" | "created_at">) => r.created_at < MENDED && r.release_date >= r.created_at.slice(0, 10);

/** Deezer's name for a picture, whatever size it is asked for in. */
const picture = (url: string | null | undefined) => /\/cover\/([0-9a-f]{32})\//.exec(url ?? "")?.[1];

/** When Deezer says it came out. Null when it hasn't got this very record, or doesn't say. */
export async function cameOut(r: Pick<Row, "artist" | "title" | "artwork_url">, until: number): Promise<string | null> {
  const found = await deezer<{ data?: { id?: number; title?: string; cover_xl?: string; artist?: { name?: string } }[] }>(`search/album?q=${encodeURIComponent(`${r.artist} ${r.title}`)}&limit=25`, until);
  const same = (found?.data ?? []).filter((a) => a.id && nameKey(a.artist?.name ?? "") === nameKey(r.artist) && titleFit(r.title, a.title ?? "") >= EDITION);
  // Two of the same name are told apart by the sleeve.
  const album = same.find((a) => picture(a.cover_xl) && picture(a.cover_xl) === picture(r.artwork_url)) ?? same[0];
  if (!album) return null;
  const date = (await deezer<{ release_date?: string }>(`album/${album.id}`, until))?.release_date ?? "";
  return /^(19|20)\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date) ? date : null;
}

async function main(save: boolean) {
  const guesses = (await everything<Row>("id,artist,title,release_date,created_at,artwork_url,curator_note")).filter(isGuess);
  // The newest are the ones people see. A look takes them from all over.
  guesses.sort((a, b) => (a.release_date < b.release_date ? 1 : -1));
  const step = save ? 1 : Math.max(1, Math.floor(guesses.length / 300));
  const rows = guesses.filter((_, i) => i % step === 0);
  console.log(`${guesses.length} are dated the day they were found, or later. ${save ? "Asking about them all" : `Asking about ${rows.length}, and changing nothing`}.`);

  const until = Date.now() + 75 * 60_000;
  const n = { moved: 0, right: 0, unknown: 0, failed: 0 };
  const db = save ? supabaseAdmin() : null;
  let at = 0;
  const hand = async () => {
    while (at < rows.length && Date.now() < until) {
      const r = rows[at++];
      const date = await cameOut(r, until);
      if (!date) {
        n.unknown++;
        continue;
      }
      if (date >= r.release_date) {
        n.right++;
        continue;
      }
      if (db) {
        // Only if it is still what we read: the nightly job may have been at it.
        const { error } = await db.from("releases").update({ release_date: date } as never).eq("id", r.id).eq("release_date", r.release_date);
        if (error) {
          if (n.failed++ < 5) console.log(`   ${r.artist}, ${r.title}: ${error.message}`);
          continue;
        }
      }
      n.moved++;
      console.log(`DATE ${JSON.stringify([r.id, r.artist, r.title, r.release_date, date, r.curator_note])}`);
    }
  };
  await Promise.all(Array.from({ length: 8 }, hand));
  console.log(`${save ? "Moved" : "Would move"} ${n.moved} back. ${n.right} had it right, ${n.unknown} Deezer doesn't know, ${n.failed} couldn't be saved, ${rows.length - at} there was no time for.`);
  const { lost, refused } = deezerCount();
  if (lost || refused) console.log(`Deezer was too busy ${refused} times, and ${lost} questions got no answer at all: those are among the ones it "doesn't know".`);
}

if (process.argv[1] && /dates\.ts$/.test(process.argv[1])) {
  config();
  main(process.argv.includes("--save")).then(
    () => process.exit(0),
    (err) => (console.error(err), process.exit(1))
  );
}
