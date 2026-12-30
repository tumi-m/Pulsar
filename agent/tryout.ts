import { pathToFileURL } from "url";
import { aiConfigured } from "../lib/ai/config";
import { soFar } from "../lib/ai/meter";
import { theRecord, writeLiner } from "../lib/liner/write";
import { pickNext } from "../lib/station/pick";
import type { StationAsk } from "../lib/station/types";

/**
 * `npm run tryout`: what the model really says, for reading. Two handfuls of a
 * station, the second after some of the first were skipped, and the back of a
 * few sleeves. Prints it all and keeps none of it.
 *
 *   npm run tryout -- "Burial | Untrue; Air | Moon Safari"
 *   npm run tryout -- crates       whether the Selector knows what is in one (./crates.ts)
 *   npm run tryout -- articles     whether the encyclopedia has them (./articles.ts)
 *   npm run tryout -- "book: …"    what MusicBrainz answers to a query (./ask-book.ts)
 *   npm run tryout -- years        what year everything somebody made is given (./years.ts)
 *   npm run tryout -- hostile      facts that tell it what to write (./hostile.ts)
 *   npm run tryout -- quests       how many quests the model writes itself, and why not the others (./many-quests.ts)
 */

const SLEEVES = ["Miles Davis | Kind of Blue", "Burial | Untrue", "Black Coffee | Pieces of Me"];
const taken = (from: number) => `${((Date.now() - from) / 1000).toFixed(1)} s`;

async function station(artist: string, title: string): Promise<void> {
  const record = await theRecord(artist, title).catch(() => null);
  const ask: StationAsk = { seed: { artist, title, year: record?.release_date.slice(0, 4), genre: record?.genre ?? undefined }, played: [], coming: [], now: "Tuesday, 11:40 pm" };
  for (const round of [1, 2]) {
    const from = Date.now();
    const got = await pickNext(ask);
    console.log(`\n📻 ${title}, handful ${round}: ${got.songs.length} songs by the ${got.by}, ${taken(from)}`);
    got.songs.forEach((s, i) => console.log(`   ${i + 1}. ${s.release.artist}, ${s.release.title}: ${s.why ?? ""}`));
    // Every other one skipped, and the last one loved.
    ask.played.push(...got.songs.map(({ release: r }, i, all) => ({ artist: r.artist, title: r.title, how: i === all.length - 1 ? ("loved" as const) : i % 2 ? ("skipped" as const) : ("heard" as const) })));
  }
}

async function sleeve(artist: string, title: string): Promise<void> {
  const from = Date.now();
  const record = await theRecord(artist, title);
  if (!record) return console.log(`\n📄 ${artist}, ${title}: nobody has heard of it`);
  const steps: string[] = [];
  const page = await writeLiner(record, (s) => steps.push(`${s} (${taken(from)})`)).catch((err) => err as Error);
  console.log(`\n📄 ${artist}, ${title}: ${taken(from)}. ${steps.join(", ")}`);
  if (page instanceof Error) return console.log(`   Not written: ${page.message}`);
  if (!page) return console.log("   Nothing that could be said for certain.");
  console.log(`   It knew the ${page.knows}. From: ${[...page.from, page.article ? page.article.url : "no article"].join(", ")}${page.partial ? " (somebody wasn't answering)" : ""}`);
  page.paragraphs.forEach((p) => console.log(`\n   ${p}`));
  page.listen.forEach((l) => console.log(`   ♪ ${l.song}: ${l.line}`));
  page.next.forEach((n) => console.log(`   → ${n.release.artist}, ${n.release.title}: ${n.why}`));
}

export async function tryOut(wanted = ""): Promise<void> {
  if (wanted.trim().startsWith("book:")) return (await import("./ask-book")).askBook(wanted.trim().slice(5));
  if (wanted.trim() === "articles") return (await import("./articles")).articles();
  if (wanted.trim() === "years") return (await import("./years")).years();
  if (!aiConfigured()) return console.log("No model here: set OLLAMA_BASE_URL and OLLAMA_API_KEY.");
  if (wanted.trim() === "crates") return (await import("./crates")).crates();
  if (wanted.trim() === "quests") return (await import("./many-quests")).quests();
  if (wanted.trim() === "hostile") return (await import("./hostile")).hostile();
  const pairs = (wanted.trim() ? wanted.split(";") : SLEEVES).map((s) => s.split("|").map((x) => x.trim())).filter((p) => p[0] && p[1]);
  await station(pairs[0][0], pairs[0][1]);
  for (const [artist, title] of pairs) await sleeve(artist, title);
  const all = soFar();
  console.log(`\n${all.requests} requests, ${all.read.toLocaleString("en-GB")} tokens read, ${all.written.toLocaleString("en-GB")} written.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  void tryOut(process.argv.slice(2).join("; ") || process.env.TRYOUT).then(() => process.exit());
}
