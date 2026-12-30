#!/usr/bin/env tsx
/**
 * Pulsar: the printer's.
 *
 * Writes the backs of the shop's own records ahead of time (lib/liner/book.ts),
 * so that nobody has to wait a minute for one. It prints them, one JSON line
 * each, and keeps nothing: `npm run sleeves -- --bind <log>` puts what a log
 * holds into the book, for reading before it is committed.
 *
 *   SLEEVES              which ones: "0-130", by place in the catalogue. Those already in the book are left alone.
 *   SLEEVES_MINUTES      and for how long (300).
 *   SLEEVES_CONCURRENCY  records at once (2). Ollama's Pro plan runs three
 *                        requests at a time, and one is for whoever is on the site.
 *
 * It leaves plenty of the plan (PLENTY), whatever it was asked for: it waits
 * for the next session if there is time, and stops when half the week is gone.
 */
import { readFileSync, writeFileSync } from "fs";
import { planLeft, untilPlenty } from "../lib/ai/allowance";
import { aiConfigured } from "../lib/ai/config";
import { soFar } from "../lib/ai/meter";
import { CATALOG } from "../lib/catalog";
import { toPrint, type Printed } from "../lib/liner/book";
import { THIN, writeLiner } from "../lib/liner/write";
import { recordKey } from "../lib/identity";

const BOOK = "lib/liner/book.json";
const MARK = "SLEEVE ";
/** Several in a row that fail are no model, or no more allowance. */
const IN_A_ROW = 6;
/** Struck lines to print, for judging the judge. */
const SHOWN = 120;
/** Per cent of the plan's session and week that is left for everybody else. */
const PLENTY = [40, 50] as const;
const inBook = (): Record<string, Printed> => JSON.parse(readFileSync(BOOK, "utf8")) as Record<string, Printed>;

export async function writeSleeves(range: string, minutes: number, atOnce: number): Promise<void> {
  const [from, to] = range.split("-").map((n) => Number(n.trim()));
  const have = inBook();
  const rows = CATALOG.slice(from || 0, to || CATALOG.length).filter((r) => !have[recordKey(r.artist, r.title)]);
  const until = Date.now() + minutes * 60_000;
  console.log(`${rows.length} to write.`);
  let next = 0;
  let written = 0;
  let row = 0;
  let enough = true;
  let shown = 0;
  const room = async (): Promise<boolean> => {
    for (;;) {
      const wait = untilPlenty(await planLeft(), ...PLENTY, until);
      if (!wait) return wait === 0;
      console.log("Resting until there is more to work with.");
      await new Promise((r) => setTimeout(r, wait));
    }
  };
  const missed: string[] = [];
  const desk = async () => {
    while (next < rows.length && Date.now() < until && row < IN_A_ROW && (enough &&= await room())) {
      const r = rows[next++];
      // The other desk took the last one while this one was asking.
      if (!r) return;
      const began = Date.now();
      const page = await writeLiner(r, (_, struck) => struck && shown < SHOWN && (shown += struck.length, struck.forEach((x) => console.log(`  struck from ${r.title}: ${x.line} (${x.why})`))), undefined, true).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err))));
      // A printed one is for good: one that somebody didn't answer for waits.
      if (page instanceof Error || !page || page.partial) {
        missed.push(`${r.artist}, ${r.title}: ${page instanceof Error ? page.message : page ? "somebody didn't answer" : "nothing certain"}`);
        row = page ? row + 1 : 0;
        continue;
      }
      row = 0;
      written++;
      console.log(`${MARK}${JSON.stringify({ key: recordKey(r.artist, r.title), s: Math.round((Date.now() - began) / 1000), page: toPrint(page) })}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(atOnce, 3)) }, desk));
  const m = soFar();
  console.log(`Wrote ${written} of ${rows.length}, ${rows.length - next} not begun${row >= IN_A_ROW ? ", stopped because nothing was being answered" : enough ? "" : ", stopped to leave some of the plan"}. ${m.requests} requests, ${m.read.toLocaleString("en-GB")} tokens read, ${m.written.toLocaleString("en-GB")} written.`);
  missed.forEach((x) => console.log(`Missed: ${x}`));
}

/**
 * What some logs hold, into the book: one to a line and in the catalogue's
 * order, so that a change reads as one. Pages too thin to print are left out,
 * and written when somebody asks.
 */
export function bind(logs: string[]): { bound: number; thin: string[] } {
  const all = inBook();
  const thin: string[] = [];
  let bound = 0;
  for (const log of logs)
    for (const l of log.split("\n")) {
      const at = l.indexOf(MARK);
      if (at < 0) continue;
      const { key, page } = JSON.parse(l.slice(at + MARK.length)) as { key: string; page: Printed };
      if (page.paragraphs.join(" ").length < THIN) {
        thin.push(key);
        continue;
      }
      all[key] = page;
      bound++;
    }
  const order = [...new Set(CATALOG.map((r) => recordKey(r.artist, r.title)))].filter((k) => all[k]);
  writeFileSync(BOOK, `{\n${order.map((k) => `${JSON.stringify(k)}: ${JSON.stringify(all[k])}`).join(",\n")}\n}\n`);
  return { bound, thin };
}

if (process.argv[1] && /sleeves\.ts$/.test(process.argv[1])) {
  const n = (name: string, otherwise: number) => Number((process.env[name] ?? "").trim() || NaN) || otherwise;
  const at = process.argv.indexOf("--bind");
  if (at > 0) {
    const { bound, thin } = bind(process.argv.slice(at + 1).map((f) => readFileSync(f, "utf8")));
    console.log(`${bound} bound.${thin.length ? ` Too thin to print: ${thin.join(", ")}` : ""}`);
  }
  else if (!aiConfigured()) console.log("No model here: set OLLAMA_BASE_URL and OLLAMA_API_KEY.");
  else void writeSleeves(process.env.SLEEVES?.trim() || "0-20", n("SLEEVES_MINUTES", 300), n("SLEEVES_CONCURRENCY", 2)).then(() => process.exit(0));
}
