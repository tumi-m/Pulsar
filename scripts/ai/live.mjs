/**
 * Asks the deployed site a question, the way its page does, and fails unless the
 * model answers it. Nothing else would say so: without a model every page still
 * works, by keyword, and a model that had been retired went unnoticed that way.
 *
 *   node scripts/ai/live.mjs            asks now
 *   SHA=… GH_TOKEN=… REPO=o/r node …    waits for that commit to be live first
 */
const SITE = (process.env.SITE || "https://pulsar-ten-sigma.vercel.app").replace(/\/$/, "");
const { SHA, GH_TOKEN, REPO } = process.env;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function isLive() {
  const api = async (path) => {
    const res = await fetch(`https://api.github.com/repos/${REPO}/${path}`, { headers: { Authorization: `Bearer ${GH_TOKEN}`, Accept: "application/vnd.github+json" } });
    return res.ok ? res.json() : [];
  };
  const [latest] = await api(`deployments?sha=${SHA}&environment=Production&per_page=1`);
  return latest ? (await api(`deployments/${latest.id}/statuses?per_page=1`))[0]?.state === "success" : false;
}

async function ask() {
  const can = await fetch(`${SITE}/api/dig`, { signal: AbortSignal.timeout(20_000) }).then((r) => (r.ok ? r.json() : { on: `HTTP ${r.status}` }));
  const res = await fetch(`${SITE}/api/dig`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "Songs built on old gospel records" }] }),
    signal: AbortSignal.timeout(110_000),
  });
  const events = (await res.text()).split("\n").flatMap((l) => {
    try {
      return l.trim() ? [JSON.parse(l)] : [];
    } catch {
      return [];
    }
  });
  const end = events.findLast((e) => e.t === "end") ?? { how: `HTTP ${res.status}, and no end to it` };
  const text = events.filter((e) => e.t === "text").map((e) => e.d).join("");
  const records = events.filter((e) => e.t === "records").flatMap((e) => e.records ?? []);
  console.log(`${can.name ?? can.on}: ${end.how}, by ${end.model ?? "nobody"}, ${end.lookups ?? 0} look-ups, ${end.ms ?? "?"} ms, ${records.length} records`);
  if (text) console.log(`  “${text.replace(/\s+/g, " ").slice(0, 240)}”`);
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
for (let i = 0; i < 3; i++) {
  if (i) await sleep(40_000);
  const ok = await ask().catch((err) => console.log(`No answer: ${err.message}`));
  if (ok) process.exit(0);
}
console.error("The Selector isn't answering on the live site. The reason is in Vercel's log for /api/dig.");
process.exit(1);
