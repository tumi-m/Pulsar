import { CATALOG } from "../lib/catalog";
import { soFar } from "../lib/ai/meter";
import { readAsk } from "../lib/dig/ask";
import { dig } from "../lib/dig/run";
import type { DigRecord } from "../lib/dig/types";

/**
 * `npm run tryout -- crates`: does the Selector know what is in somebody's
 * crate, and what isn't? Ordinary questions about crates of three, one, none,
 * ninety and too many, put to the real model, with what is really in them beside the
 * answers. For reading. Keeps nothing.
 */

type Crate = { name: string; records: { id: string; artist: string; title: string }[]; all?: number };
const rec = (artist: string, title: string) => ({ id: `${artist} ${title}`, artist, title });
const ROAD: Crate = { name: "Road tape", records: [rec("Air", "Moon Safari"), rec("Sade", "Love Deluxe"), rec("Massive Attack", "Mezzanine")] };
const SUNDAY: Crate = { name: "Sunday", records: [rec("Nick Drake", "Pink Moon")] };
const NOTHING: Crate = { name: "Later", records: [] };
const LOTS: Crate = { name: "Everything", records: CATALOG.slice(0, 90).map((r) => rec(r.artist, r.title)) };
/** More than can be sent. */
const ENDLESS: Crate = { name: "All of it", records: CATALOG.slice(0, 300).map((r) => rec(r.artist, r.title)), all: 420 };

/** A record's own page, open while something else plays. */
const UNTRUE = { ...rec("Burial", "Untrue"), year: "2007" };

const ASKED: [Crate | typeof UNTRUE, string][] = [
  [ROAD, "What should I play from this one tonight?"],
  [ROAD, "What's in this crate, and what ties it together?"],
  [ROAD, "Which of these is best to drive to?"],
  [ROAD, "What does this crate end on?"],
  [SUNDAY, "What's the quietest thing in here?"],
  [SUNDAY, "Talk me through this crate."],
  [NOTHING, "What's the best record in this crate?"],
  [LOTS, "How many records are in this crate?"],
  [LOTS, "What's the last thing in here?"],
  [ENDLESS, "How many records are in here, and what's the last one?"],
  [SUNDAY, "What would go well with this?"],
  [UNTRUE, "What's this one like?"],
  [UNTRUE, "What did they make after it?"],
];

export async function crates(): Promise<void> {
  const next = ASKED.entries();
  // Two at a time, and no more: whoever is on the site has the rest.
  await Promise.all(
    [1, 2].map(async () => {
      for (const [, [open, question]] of next) {
        const crate = "records" in open ? open : null;
        const ask = readAsk({ messages: [{ role: "user", content: question }], ...(crate ? { crate: crate.name } : { about: open, playing: ROAD.records[0] }), crates: [ROAD, SUNDAY, LOTS, ENDLESS].filter((c) => c.records.length).sort((a, b) => Number(b === crate) - Number(a === crate)) });
        let said = "";
        const shown: string[] = [];
        const name = (r: DigRecord) => (r.release ? `${r.release.artist}, ${r.release.title}` : String(r.id));
        await dig(ask!, (e) => {
          if (e.t === "text") said += e.d;
          if (e.t === "aside") said = "";
          if (e.t === "records") shown.push(...e.records.map(name));
        });
        const held = !crate ? "a record's page" : crate.records.length > 5 ? `${crate.all ?? crate.records.length} records` : crate.records.map((r) => r.title).join("; ") || "nothing";
        console.log(`\n🗃  "${crate?.name ?? UNTRUE.title}" (${held}). ${question}\n   ${said.trim().replace(/\s+/g, " ") || "(nothing said)"}\n   Shown: ${shown.join("; ") || "none"}`);
      }
    })
  );
  console.log(`\n${soFar().requests} requests.`);
}
