/**
 * The site at full size, with everything around it going wrong.
 *
 *   npm run rehearse            builds it first
 *   npm run rehearse -- built   with the build that is there
 *
 * The production build, a real Postgres with 60,000 records in it behind a real
 * PostgREST, and an outside world that gives the answers it really gave. Then
 * each of them is made slow, made to refuse, and made to say nothing, with forty
 * people using the site all the while. What must be true is checked, and the
 * figures are printed to be read. Three minutes, and one for the build.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { calm, down, fault, key, sql, up, URL_ } from "../db/stand";
import { SAMPLE_CATALOG } from "../../lib/samples-catalog";
import { KNOWN } from "../known/list";
import { ask, at, crowd, household, PORT, table, type Seen } from "./crowd";
import { fill, plans } from "./fill";
import { asked, forget, outside, refused, say } from "./outside";

const ROOT = path.resolve(import.meta.dirname, "../..");
const NEXT = path.join(ROOT, "node_modules/next/dist/bin/next");
const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  NEXT_PUBLIC_SUPABASE_URL: URL_,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: key("anon", undefined, 24 * 365),
  SUPABASE_SERVICE_ROLE_KEY: key("service_role", undefined, 24 * 365),
  OLLAMA_BASE_URL: "http://localhost:11990",
};

const wrong: string[] = [];
function must(what: string, ok: boolean, saw: unknown = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${what}${saw === "" ? "" : `: ${saw}`}`);
  if (!ok) wrong.push(`${what}: ${saw}`);
}
const rest = (ms: number) => new Promise((r) => setTimeout(r, ms));

let next: ChildProcess;
let log = "";
let ended: number | null = null;
/** A server from cold, with a small heap, so that anything it keeps and shouldn't shows. */
async function start(): Promise<number> {
  const from = performance.now();
  ended = null;
  next = spawn("node", [NEXT, "start", "-p", String(PORT)], { cwd: ROOT, env: { ...ENV, NODE_OPTIONS: `--require ${path.join(import.meta.dirname, "world.cjs")} --max-old-space-size=256` }, stdio: ["ignore", "pipe", "pipe"] });
  next.stdout!.on("data", (d) => (log += d));
  next.stderr!.on("data", (d) => (log += d));
  next.on("exit", () => (ended = Date.now()));
  while ((await ask("/api/quests/daily", "10.9.9.9")).status !== 200) {
    if (ended) throw new Error(`the server didn't start:\n${log.slice(-2_000)}`);
    await rest(25);
  }
  return Math.round(performance.now() - from);
}
const memory = () => Math.round(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${next.pid}/status`, "utf8"))?.[1] ?? 0) / 1024);

const well = async () => {
  say({});
  forget();
  await calm();
  asked();
};
const SILENT = { "*": { hang: true } };

/** Forty people for a while, and what is true whatever is broken. */
async function act(title: string, seconds: number, longest: number): Promise<Seen[]> {
  const all = await crowd(40, seconds);
  const ms = all.map((x) => x.ms).sort((a, b) => a - b);
  console.log(`\n${title}\n  ${all.length} answers, ${Math.round(all.length / seconds)} a second, p50 ${at(ms, 0.5)}  p95 ${at(ms, 0.95)}  p99 ${at(ms, 0.99)}  worst ${at(ms, 1)} ms\n${table(all)}`);
  // 502 is "nobody would say", and it is said on purpose. Anything else of the kind is a bug.
  const bugs = all.filter((x) => x.status < 0 || (x.status >= 500 && x.status !== 502));
  must("no crash, no lost answer", bugs.length === 0, bugs.length ? bugs.slice(0, 3).map((x) => `${x.status} ${x.path}`).join(", ") : "none");
  must(`nobody waits longer than ${longest / 1000} s`, at(ms, 1) <= longest, `${at(ms, 1)} ms`);
  const home = all.filter((x) => x.name === "home");
  must("the home page is there throughout", home.every((x) => x.status === 200 && x.ms < 1_000), `${home.length} of them`);
  const mb = asked();
  // Four at once and then one a second is what its own rules allow.
  must("MusicBrainz isn't asked more than it allows", mb.mbInOneSecond <= 5 && mb.mbInTenSeconds <= 14, `${mb.mbInOneSecond} in one second, ${mb.mbInTenSeconds} in ten`);
  return all;
}
const of = (all: Seen[], ...names: string[]) => all.filter((x) => names.includes(x.name));
const late = (all: Seen[], p: number) => at(all.map((x) => x.ms).sort((a, b) => a - b), p);

async function rehearse(): Promise<void> {
  await up();
  await new Promise<void>((ok) => outside.listen(11990, "127.0.0.1", ok));
  fill();
  console.log("\nThe database, at 60,000 records, 47,850 hearts and 60,000 records in crates");
  for (const { what, ms, how, whole } of plans()) must(`${what.padEnd(28)} ${ms.toFixed(2).padStart(6)} ms`, ms < 20 && !whole, how);

  if (!process.argv.includes("built") || !existsSync(path.join(ROOT, ".next/BUILD_ID"))) {
    console.log("\nBuilding…");
    // Not waited for with our own hands full: the database's door is in this process, and the build asks at it.
    const code = await new Promise((ok) => spawn("node", [NEXT, "build"], { cwd: ROOT, env: ENV, stdio: ["ignore", "ignore", "inherit"] }).on("exit", ok));
    if (code !== 0) throw new Error("it doesn't build");
  }
  // The last rehearsal made what was kept forty days old.
  rmSync(path.join(ROOT, ".next/cache/fetch-cache"), { recursive: true, force: true });
  console.log("\nFrom cold");
  const cold = await start();
  must("the first answer", cold < 10_000, `after ${cold} ms`);

  await well();
  console.log("\nOne person, opening ten records nobody has opened before, with Apple saying no after its twenty");
  const visit: { what: string; status: number; ms: number }[] = [];
  for (const r of KNOWN.filter((_, i) => i % 20 === 3).slice(0, 10)) {
    const name = `artist=${encodeURIComponent(r.artist)}&title=${encodeURIComponent(r.title)}`;
    // What a record's page asks, all at once, and then a few seconds of looking at it.
    visit.push(...(await Promise.all(["album", "preview", "samples", "parent"].map(async (what) => { const { status, ms } = await ask(`/api/${what}?${name}`, "10.5.5.5"); return { what, status, ms }; }))));
    await rest(1_500);
  }
  must("nothing on any of them couldn't be looked up", visit.every((x) => x.status === 200 || x.status === 404), `${visit.filter((x) => x.status === 200).length} answers of ${visit.length}, ${visit.filter((x) => x.status === 502).map((x) => x.what).join(", ") || "none refused"}`);
  must("nor slowly", Math.max(...visit.map((x) => x.ms)) < 6_000, `worst ${Math.max(...visit.map((x) => x.ms))} ms`);

  await well();
  const good = await act("All is well", 8, 9_000);
  must("search and the wall are quick", late(of(good, "search", "releases"), 0.95) < 300, `p95 ${late(of(good, "search", "releases"), 0.95)} ms`);

  console.log("\nSamples that were looked up before, while everybody asks for new ones");
  const known = SAMPLE_CATALOG.slice(0, 6).map((s) => `/api/samples?artist=${encodeURIComponent(s.artist)}&title=${encodeURIComponent(s.title)}`);
  for (const p of known) for (let i = 0; i < 4 && !/"whole":true/.test((await ask(p, household())).body); i++) await rest(2_000);
  const others = SAMPLE_CATALOG.slice(6, 46).map((s) => ask(`/api/samples?artist=${encodeURIComponent(s.artist)}&title=${encodeURIComponent(s.title)}`, household()));
  await rest(100);
  const again = await Promise.all(known.map((p) => ask(p, household())));
  must("don't stand in line behind them", again.every((x) => x.ms < 1_000 && /"whole":true/.test(x.body)), again.map((x) => x.ms).join(", ") + " ms");
  await Promise.all(others);
  must("and MusicBrainz isn't asked more than it allows", asked().mbInTenSeconds <= 14, "14 in ten seconds at most");

  console.log("\nOne visitor wants everything, and four others one thing each");
  await well();
  const greedy = "10.66.6.6";
  const dig = (who: string) => ask("/api/dig", who, { post: { messages: [{ role: "user", content: "something for the bus home" }] } });
  const hog = [
    ...Array.from({ length: 20 }, () => dig(greedy)),
    ...Array.from({ length: 60 }, (_, i) => ask(`/api/samples?artist=Greedy${i}&title=Song${i}`, greedy)),
    ...Array.from({ length: 80 }, (_, i) => ask(`/api/artwork?artist=Greedy${i}&title=Record${i}`, greedy)),
  ];
  await rest(700);
  const [answers, samples] = await Promise.all([Promise.all([1, 2, 3, 4].map((i) => dig(`10.66.7.${i}`))), ask("/api/samples?artist=Modest&title=Question", "10.66.7.5")]);
  must("the model answers all four", answers.every((x) => /"how":"answered"/.test(x.body)), `${answers.map((x) => x.ms).join(", ")} ms`);
  must("and MusicBrainz a fifth", /"whole":true/.test(samples.body), `${samples.ms} ms`);
  const theirs = await Promise.all(hog);
  must("the one who wants everything gets six questions answered, and is told about the rest", theirs.slice(0, 20).filter((x) => /"how":"answered"/.test(x.body)).length === 6, `the last word after ${Math.max(...theirs.slice(0, 20).map((x) => x.ms))} ms`);
  must("the model never had to refuse", !refused.model, refused.model ?? 0);

  await well();
  say({ "itunes.apple.com": { hang: true } });
  const apple = await act("Apple takes questions and says nothing", 8, 11_000);
  must("the archive doesn't notice", of(apple, "search", "releases").every((x) => x.status === 200), "yes");

  await well();
  say({ "musicbrainz.org": { status: 503 }, "itunes.apple.com": { status: 403 } });
  await act("MusicBrainz refuses, and so does Apple", 6, 9_000);

  await well();
  await fault({ on: "/releases", status: 0, times: 1e9 });
  const silent = await act("The database takes questions and says nothing", 10, 9_000);
  must("a search says so, and isn't an empty list", of(silent, "search", "releases").every((x) => x.status === 502), "502");
  must("and soon", late(of(silent, "search", "releases"), 0.5) < 100, `p50 ${late(of(silent, "search", "releases"), 0.5)} ms`);

  say(SILENT);
  await act("Nobody anywhere says anything", 10, 11_000);

  await well();
  await rest(10_000 - 4_000);
  await crowd(5, 5);
  asked();
  const after = await act("And all is well again", 6, 9_000);
  must("the archive is back by itself", of(after, "search", "releases").every((x) => x.status === 200), "yes");

  console.log("\nOne address, a thousand searches at once");
  const flood = await Promise.all(Array.from({ length: 1_000 }, () => ask("/api/search?q=velvet", "203.0.113.9")));
  const let_in = flood.filter((x) => x.status === 200).length;
  must("most are turned away, and nobody else is", let_in < 500 && flood.every((x) => x.status === 200 || x.status === 429) && (await ask("/api/search?q=velvet", "203.0.113.10")).status === 200, `${let_in} let in`);

  console.log("\nThe model takes a question and says nothing");
  say({ model: { hang: true } });
  const question = () => ask("/api/dig", household(), { post: { messages: [{ role: "user", content: "something for the bus home" }] } });
  const first = await Promise.all([question(), question(), question()]);
  must("three wait, and are told", first.every((x) => x.status === 200 && x.ms < 30_000 && /"how":"failed"/.test(x.body)), `${Math.max(...first.map((x) => x.ms))} ms`);
  const fourth = await question();
  must("the fourth isn't made to", fourth.ms < 1_000 && /"how":"failed"/.test(fourth.body), `${fourth.ms} ms`);

  await well();
  console.log("\nQuestions nobody asked before, from people nobody has seen");
  const grew = [memory()];
  let n = 0;
  for (let round = 0; round < 4; round++) {
    const end = Date.now() + 4_000;
    await Promise.all(Array.from({ length: 50 }, async () => { while (Date.now() < end) { const i = n++; await ask(`/api/search?q=velvet+${i}`, `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`); } }));
    grew.push(memory());
  }
  must("memory levels off, with a heap of 256 MB", grew[4] < 600 && grew[4] - grew[3] < 60, `${grew.join(" → ")} MB over ${n} of them`);

  console.log("\nA question that takes MusicBrainz longer than anybody waits");
  await well();
  say({ "musicbrainz.org": { ms: 5_000 } });
  const year = (a: { body: string }) => /"release_date":"(\d{4})/.exec(a.body)?.[1];
  const held = await ask("/api/artist?name=Fela+Kuti", household(), { ms: 20_000 });
  must("doesn't hold up the page, which has no year rather than the wrong one", held.status === 200 && held.ms < 4_000 && year(held) === "1900", `${held.ms} ms, ${year(held)}`);
  await rest(4_500);
  // Nobody is there to be asked now: it can only come from what was kept.
  say({ "musicbrainz.org": { hang: true } });
  const kept = await ask("/api/artist?name=Fela+Kuti&again=1", household(), { ms: 20_000 });
  must("and is answered for whoever comes next", kept.status === 200 && kept.ms < 1_000 && year(kept) === "1975", `${kept.ms} ms, ${year(kept)}`);

  console.log("\nTold to stop with forty answers on their way");
  say({ "itunes.apple.com": { hang: true } });
  const going = Array.from({ length: 40 }, (_, i) => ask(`/api/preview?artist=Nobody${Date.now()}${i}&title=Nothing`, `10.7.7.${i}`));
  await rest(500);
  const told = Date.now();
  next.kill("SIGTERM");
  const got = await Promise.all(going);
  must("every one of them is answered first", got.every((x) => x.status === 404 || x.status === 502), `${got.length}, the last after ${Date.now() - told} ms`);
  for (let i = 0; i < 150 && !ended; i++) await rest(100);
  must("and then it goes", !!ended && ended - told < 20_000, ended ? `${ended - told} ms` : "it hasn't");

  console.log("\nAnswers that were kept, gone old, and nobody to ask again");
  await well();
  await start();
  const paths = ["/api/preview?artist=Adele&title=Hello", "/api/album?artist=Adele&title=25", "/api/albums?q=Nevermind", "/api/songs?q=Hello"];
  await Promise.all(paths.map((p) => ask(p, household())));
  next.kill("SIGKILL");
  await rest(300);
  execFileSync("find", [path.join(ROOT, ".next/cache/fetch-cache"), "-type", "f", "-exec", "touch", "-d", "40 days ago", "{}", "+"]);
  await start();
  say(SILENT);
  const old = await Promise.all(paths.map((p) => ask(p, household(), { ms: 20_000 })));
  must("are given all the same", old.every((x) => x.status === 200 && x.ms < 5_000), old.map((x) => `${x.status} in ${x.ms} ms`).join(", "));
  const next4 = await Promise.all(paths.map((p) => ask(p, household(), { ms: 20_000 })));
  must("and whoever comes next isn't held at all", next4.every((x) => x.status === 200 && x.ms < 500), next4.map((x) => `${x.status} in ${x.ms} ms`).join(", "));

  must("\nMusicBrainz and Deezer were never asked too much", !refused["musicbrainz.org"] && !refused["api.deezer.com"], `they refused ${refused["musicbrainz.org"] ?? 0} and ${refused["api.deezer.com"] ?? 0} times, Apple ${refused["itunes.apple.com"] ?? 0}`);

  const lines = log.split("\n").filter((l) => l.trim());
  const kinds = new Map<string, number>();
  for (const l of lines) kinds.set(l.slice(0, 60), (kinds.get(l.slice(0, 60)) ?? 0) + 1);
  console.log(`\nThe log: ${lines.length} lines\n${[...kinds].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([l, n]) => `     ${String(n).padStart(5)} × ${l}`).join("\n")}`);
  must("is short enough to read", lines.length < 200, `${lines.length} lines`);
  must("no key in it", ![ENV.NEXT_PUBLIC_SUPABASE_ANON_KEY!, ENV.SUPABASE_SERVICE_ROLE_KEY!].some((k) => log.includes(k)), "none");
  must("nothing unhandled in it", !/unhandled|uncaught|heap out of memory/i.test(log), "nothing");
}

void rehearse()
  .catch((e) => wrong.push(String(e instanceof Error ? e.stack : e)))
  .finally(async () => {
    next?.kill("SIGKILL");
    outside.closeAllConnections();
    outside.close();
    await down().catch(() => {});
    console.log(wrong.length ? `\n${wrong.length} wrong:\n- ${wrong.join("\n- ")}` : "\nAll of it held.");
    process.exit(wrong.length ? 1 : 0);
  });
