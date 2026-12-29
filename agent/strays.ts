#!/usr/bin/env tsx
/**
 * Pulsar — what is in the archive that shouldn't be.
 *
 * Reads all of it and changes none of it: it goes in with the public key, which
 * can't. For months one of the feed's lists was searched with the word "artist"
 * in the question, and saved whatever has it in its name; and what had no date
 * was saved with the day it was found (lib/feed). Both are over, and this says
 * what they left behind.
 *
 *   npm run strays
 */

import { deezer } from "../lib/deezer";
import { nameKey } from "../lib/match";
import { supabase } from "../lib/supabase";
import { config } from "./env";

config();

interface Row {
  id: string;
  artist: string;
  title: string;
  type: string;
  release_date: string;
  created_at: string;
  curator_note: string | null;
}

const PAGE = 1_000;

async function everything(): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await supabase
      .from("releases")
      .select("id,artist,title,type,release_date,created_at,curator_note")
      .order("id")
      .range(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error(`Failed to read the archive: ${error.message}`);
    rows.push(...((data as Row[] | null) ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

async function main() {
  const rows = await everything();
  const strays = rows.filter((r) => /artist/i.test(`${r.artist} ${r.title}`) && !/^various artists$/i.test(r.artist));
  const theirs = new Map<string, number>();
  for (const r of rows) if (!/artist/i.test(`${r.artist} ${r.title}`)) theirs.set(nameKey(r.artist), (theirs.get(nameKey(r.artist)) ?? 0) + 1);

  // Somebody with listeners, or with other records here, has the word in a title by chance.
  const names = [...new Set(strays.map((r) => r.artist))];
  const fans = new Map<string, number | null>();
  const until = Date.now() + 5 * 60_000;
  let at = 0;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (at < names.length) {
        const name = names[at++];
        const got = await deezer<{ data?: { name?: string; nb_fan?: number }[] }>(`search/artist?q=${encodeURIComponent(name)}&limit=10`, until);
        const same = got?.data?.filter((a) => nameKey(a.name ?? "") === nameKey(name)).map((a) => a.nb_fan ?? 0);
        fans.set(name, same?.length ? Math.max(...same) : got?.data ? 0 : null);
      }
    })
  );

  // Saved as out on the very day it was found. Some were.
  const sameDay = rows.filter((r) => r.release_date === r.created_at.slice(0, 10));
  const months = new Map<string, number>();
  for (const r of sameDay) months.set(r.release_date.slice(0, 7), (months.get(r.release_date.slice(0, 7)) ?? 0) + 1);

  console.log(`The archive holds ${rows.length}. ${rows.filter((r) => r.curator_note === null).length} have nothing written on them yet.`);
  console.log(`${strays.length} have "artist" in the name. ${sameDay.length} are dated the day they were found: ${[...months].sort().map(([m, n]) => `${m} ${n}`).join(", ")}.`);
  for (const r of strays) console.log(`STRAY ${JSON.stringify([r.id, r.artist, r.title, r.type, r.release_date, r.created_at.slice(0, 10), r.curator_note ? 1 : 0, fans.get(r.artist) ?? null, theirs.get(nameKey(r.artist)) ?? 0])}`);
  for (const r of sameDay) console.log(`SAMEDAY ${JSON.stringify([r.id, r.artist, r.title, r.type, r.release_date])}`);
}

main().then(
  () => process.exit(0),
  (err) => (console.error(err), process.exit(1))
);
