/**
 * Asks the deployed site a question, the way its page does, and fails unless the
 * model answers it. Then opens an old record from the archive. Nothing else would say so: without a model every page still
 * works, by keyword, and a model that had been retired went unnoticed that way.
 *
 *   node scripts/ai/live.mjs            asks now
 *   SHA=… GH_TOKEN=… REPO=o/r node …    waits for that commit to be live first
 *   ALL=1 node …                        everything else that asks the model, too:
 *                                       a couple of dozen requests, so not every time
 *   ALL=station node …                  only those with that in their name
 *   ALL='Artist | Title' node …         all of it, and that record's sleeve
 */
const SITE = (process.env.SITE || "https://pulsar-ten-sigma.vercel.app").replace(/\/$/, "");
const { SHA, GH_TOKEN, REPO, ALL } = process.env;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function isLive() {
  const api = async (path) => {
    const res = await fetch(`https://api.github.com/repos/${REPO}/${path}`, { headers: { Authorization: `Bearer ${GH_TOKEN}`, Accept: "application/vnd.github+json" } });
    return res.ok ? res.json() : [];
  };
  const [latest] = await api(`deployments?sha=${SHA}&environment=Production&per_page=1`);
  return latest ? (await api(`deployments/${latest.id}/statuses?per_page=1`))[0]?.state === "success" : false;
}

const post = (path, body, ms) => fetch(`${SITE}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
const short = (s, n = 240) => `  “${String(s).replace(/\s+/g, " ").slice(0, n)}”`;
/** An answer in lines of JSON, and how long each kind of line took to come. */
async function lines(res) {
  const from = Date.now();
  const events = [];
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let rest = ""; ; ) {
    const { value, done } = await reader.read();
    const parts = (rest + (value ?? "")).split("\n");
    rest = done ? "" : parts.pop();
    for (const l of parts) {
      try {
        if (l.trim()) events.push({ ...JSON.parse(l), at: Date.now() - from });
      } catch {
        /* half a line, at the end of a broken answer */
      }
    }
    if (done) return events;
  }
}

async function ask(content = "Songs built on old gospel records", more = {}) {
  const can = await fetch(`${SITE}/api/dig`, { signal: AbortSignal.timeout(20_000) }).then((r) => (r.ok ? r.json() : { on: `HTTP ${r.status}` }));
  const res = await post("/api/dig", { messages: [{ role: "user", content }], ...more }, 118_000);
  const events = await lines(res);
  const end = events.findLast((e) => e.t === "end") ?? { how: `HTTP ${res.status}, and no end to it` };
  // What was said on the way to a look-up is taken off the screen again (lib/dig/talk.ts).
  const text = events.slice(events.findLastIndex((e) => e.t === "aside") + 1).filter((e) => e.t === "text").map((e) => e.d).join("");
  const records = events.filter((e) => e.t === "records").flatMap((e) => e.records ?? []);
  console.log(`${can.name ?? can.on}: ${end.how}, by ${end.model ?? "nobody"}, ${end.lookups ?? 0} look-ups, ${end.ms ?? "?"} ms, ${records.length} records`);
  console.log(`  ${events.filter((e) => e.t === "step" && e.state === "on").map((e) => `${e.text} (${(e.at / 1000).toFixed(1)} s)`).join(", ") || "looked nothing up"}; first word at ${((events.find((e) => e.t === "text")?.at ?? NaN) / 1000).toFixed(1)} s`);
  if (text) console.log(short(text, ALL ? 900 : 240));
  return end.how === "answered";
}

if (SHA && GH_TOKEN && REPO) {
  const until = Date.now() + 600_000;
  while (!(await isLive())) {
    if (Date.now() > until) {
      console.error("That commit was never put live.");
      process.exit(1);
    }
    await sleep(10_000);
  }
}
// The model has bad moments; three in a row over two minutes isn't one.
let ok = false;
for (let i = 0; i < 3 && !ok; i++) {
  if (i) await sleep(40_000);
  ok = await ask().catch((err) => console.log(`No answer: ${err.message}`));
}
if (!ok) {
  console.error("The Selector isn't answering on the live site. The reason is in Vercel's log for /api/dig.");
  process.exit(1);
}

/** The search looks through the whole archive, so what it finds has to have a page, however old it is. */
async function oldRecord() {
  const health = await fetch(`${SITE}/api/health`, { signal: AbortSignal.timeout(20_000) }).then((r) => r.json());
  const res0 = await fetch(`${SITE}/api/search?q=love`, { signal: AbortSignal.timeout(20_000) });
  const { releases = [] } = await res0.json();
  const oldest = releases.filter((r) => /^[0-9a-f]{8}-/.test(r.id)).at(-1);
  // What is on the wall, by whose id it has.
  const home = await fetch(SITE, { signal: AbortSignal.timeout(30_000) }).then((r) => r.text());
  const kinds = [...home.matchAll(/\\"id\\":\\"([^"\\]+)\\",\\"artist/g)].map(([, id]) => (/^feed-/.test(id) ? "from the feed" : /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(id) ? "from the archive" : "the shop's own"));
  console.log(`On the wall: ${[...new Set(kinds)].map((k) => `${kinds.filter((x) => x === k).length} ${k}`).join(", ") || "nothing"}; ${Math.round(home.length / 1024)} kB.`);
  console.log(`The archive, as the site sees it: ${health.status}, ${health.releaseCount ?? "no"} records${health.note ? `, “${String(health.note).slice(0, 160)}”` : ""}. The search answered ${res0.status}, with ${releases.length}.`);
  if (!oldest) {
    // The site is made to do without an archive, so this isn't its fault. It is worth saying every time.
    console.log(`::warning::The live site has no archive to show. Everything the nightly job saves and writes goes unseen until ${health.supabase ? "it answers" : "NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY are set in Vercel"}.`);
    return true;
  }
  const res = await fetch(`${SITE}/release/${oldest.id}`, { signal: AbortSignal.timeout(30_000) });
  const there = res.ok && (await res.text()).includes('"@type":"MusicAlbum"');
  console.log(`An old record found by search, ${oldest.artist}, ${oldest.title} (${oldest.release_date}): ${there ? "its page opens" : `HTTP ${res.status}, and no page`}`);
  return there;
}
if (!(await oldRecord().catch((err) => console.log(`An old record's page: ${err.message}`)))) {
  console.error("The search finds records that have no page (app/release/[id]).");
  process.exit(1);
}
if (!ALL) process.exit(0);

/** Everything else, one at a time: visitors need the model as well. */
const RECORD = (ALL.includes("|") ? ALL : "Television | Marquee Moon").split("|").map((s) => s.trim());
const tries = {
  // None of the three is in the sample book, so they have to be looked up.
  "The Selector, tracing samples": async () => {
    const songs = ["Two Words", "Spaceship", "Never Let Me Down"];
    const good = await ask(`What do ${songs.slice(0, 2).join(", ")} and ${songs[2]} by Kanye West sample?`);
    // The samples page takes longer over one song: whatever it has, the Selector should.
    for (const title of songs) {
      const from = Date.now();
      const { samples, whole } = await fetch(`${SITE}/api/samples?${new URLSearchParams({ artist: "Kanye West", title })}`, { signal: AbortSignal.timeout(20_000) }).then((r) => r.json());
      console.log(`  the samples page on ${title}, ${Date.now() - from} ms${whole ? "" : ", not all of it"}: ${samples.map((s) => `${s.role} ${s.title} by ${s.artist}`).join("; ") || "nothing"}`);
    }
    return good;
  },
  "The Selector, about a record": () => ask("How was Blackwater Park made? One or two things worth knowing."),
  "The Selector, digging deeper": () => ask("Something for a long drive at night, nothing obvious", { deep: true }),
  "The Selector, shown a picture": async () => {
    const res = await fetch(`${SITE}/social/tokyo-after-rain.jpg`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return console.log(`no picture to show it: HTTP ${res.status}`);
    return ask("What does this make you want to play?", { picture: Buffer.from(await res.arrayBuffer()).toString("base64") });
  },
  "A station": async () => {
    let played = [];
    for (let round = 1; round <= 2; round++) {
      const from = Date.now();
      const got = await post("/api/station", { seed: { artist: "Portishead", title: "Dummy", year: "1994" }, played, coming: [] }, 65_000).then((r) => r.json());
      console.log(`by the ${got.by}, ${got.songs?.length} songs, ${Date.now() - from} ms`);
      for (const s of got.songs ?? []) console.log(`  ${s.release.artist}, ${s.release.title}: ${s.why ?? "no reason given"}`);
      if (got.by !== "model") return false;
      played = got.songs.map((s, i) => ({ artist: s.release.artist, title: s.release.title, how: i % 2 ? "skipped" : "heard" }));
    }
    return true;
  },
  "The back of a sleeve": async () => {
    const from = Date.now();
    const events = await lines(await fetch(`${SITE}/api/liner?${new URLSearchParams({ artist: RECORD[0], title: RECORD[1] })}`, { signal: AbortSignal.timeout(205_000) }));
    const notes = events.find((e) => e.t === "notes")?.notes;
    const how = events.findLast((e) => e.t === "end")?.how ?? "no end to it";
    console.log(`${RECORD.join(", ")}: ${how}, knew ${notes?.knows}, ${Date.now() - from} ms. ${events.filter((e) => e.t === "step").map((e) => `${e.text} (${(e.at / 1000).toFixed(0)} s)`).join(", ")}`);
    for (const p of notes?.paragraphs ?? []) console.log(short(p, 1_200));
    for (const l of notes?.listen ?? []) console.log(`  ${l.song}: ${l.line}`);
    return how === "done";
  },
  "A quest of one's own": async () => {
    const from = Date.now();
    const { quest } = await post("/api/quests/generate", { taste: null }, 65_000).then((r) => r.json());
    console.log(`by ${quest?.source === "ai" ? quest.model : quest?.source}, ${Date.now() - from} ms: ${quest?.title}`);
    for (const s of quest?.steps ?? []) console.log(`  ${s.kind}: ${s.label}`);
    if (quest?.source !== "ai") return false;
    const at = Date.now();
    const hint = await post("/api/quests/hint", { quest, stepId: quest.steps[0].id }, 40_000).then((r) => r.json());
    console.log(`  a hint, ${hint.source}, ${Date.now() - at} ms: ${hint.hint ?? JSON.stringify(hint).slice(0, 200)}`);
    return hint.source === "ai";
  },
  "The day's quest": async () => {
    const { quest } = await fetch(`${SITE}/api/quests/daily`, { signal: AbortSignal.timeout(65_000) }).then((r) => r.json());
    console.log(`by ${quest?.source === "ai" ? quest.model : quest?.source}: ${quest?.title}`);
    return quest?.source === "ai";
  },
};
const bad = [];
const only = ALL === "1" || ALL.includes("|") ? "" : ALL.toLowerCase();
const chosen = Object.entries(tries).filter(([name]) => name.toLowerCase().includes(only));
if (!chosen.length) bad.push(`nothing here is called “${ALL}”`);
for (const [name, go] of chosen) {
  console.log(`\n${name}`);
  if (!(await go().catch((err) => console.log(`fell over: ${err.message}`)))) bad.push(name);
}
console.log(bad.length ? `\nNot by the model: ${bad.join("; ")}` : "\nAll of it answered by the model.");
process.exit(bad.length ? 1 : 0);
