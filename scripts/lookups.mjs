/**
 * Asks the deployed site for things it has to look up, twice over, and the
 * catalogue itself at the same moment: "is it us, or is it them?" No model.
 *
 *   node scripts/lookups.mjs
 */
const SITE = (process.env.SITE || "https://pulsar-ten-sigma.vercel.app").replace(/\/$/, "");
const q = (o) => new URLSearchParams(o);
async function timed(url, read, headers = {}) {
  const from = Date.now();
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(25_000) });
    const cdn = res.headers.get("x-vercel-cache");
    return `${String(res.status)} ${String(Date.now() - from).padStart(5)} ms ${cdn ? `(${cdn}) ` : ""}${res.ok ? read(await res.json()) : ""}`;
  } catch (err) {
    return `${err.name} after ${Date.now() - from} ms`;
  }
}
const samples = (d) => `${d.whole ? "all" : "NOT ALL"} of it: ${d.samples.map((s) => `${s.role} ${s.title}`).join("; ").slice(0, 150) || "nothing"}`;

// None of them is in the sample book, so somebody has to be asked.
const SONGS = [["Kanye West", "Spaceship"], ["Kanye West", "Never Let Me Down"], ["Kanye West", "Two Words"], ["J Dilla", "Workinonit"], ["Mos Def", "Ms. Fat Booty"], ["Portishead", "Sour Times"]];
const unanswered = [];
for (const [artist, title] of SONGS) {
  const mb = `https://musicbrainz.org/ws/2/recording/?${q({ query: `artist:"${artist}" AND recording:"${title}" AND status:official`, fmt: "json", limit: 100 })}`;
  const [direct, site] = await Promise.all([timed(mb, (d) => `${d.count} recordings`, { "User-Agent": "Pulsar/1.0 ( https://pulsar-ten-sigma.vercel.app )" }), timed(`${SITE}/api/samples?${q({ artist, title })}`, samples)]);
  console.log(`${artist}, ${title}\n  MusicBrainz, asked from here  ${direct}\n  the site                      ${site}`);
  // Past the CDN, which keeps by address: what is kept behind it answers at once.
  const again = await timed(`${SITE}/api/samples?${q({ artist, title, again: Date.now() })}`, samples);
  console.log(`  the site, asked again         ${again}`);
  if (!again.includes(") all of it")) unanswered.push([artist, title]);
}
// Which question is it that nobody answers? The ones the site asks (lib/lookup/samples), a second and a bit apart.
const AGENT = { "User-Agent": "Pulsar/1.0 ( https://pulsar-ten-sigma.vercel.app )" };
async function piece(label, path) {
  await new Promise((r) => setTimeout(r, 1_300));
  const from = Date.now();
  try {
    const res = await fetch(`https://musicbrainz.org/ws/2/${path}`, { headers: AGENT, signal: AbortSignal.timeout(25_000) });
    const text = await res.text();
    console.log(`    ${label.padEnd(44)} ${res.status} ${String(Date.now() - from).padStart(5)} ms ${Math.round(text.length / 1024)} kB${res.ok ? "" : ` ${text.slice(0, 90).replace(/\s+/g, " ")}`}`);
    return res.ok ? JSON.parse(text) : null;
  } catch (err) {
    console.log(`    ${label.padEnd(44)} ${err.name} after ${Date.now() - from} ms`);
    return null;
  }
}
for (const [artist, title] of unanswered) {
  console.log(`${artist}, ${title}: a question at a time`);
  const search = `recording/?${q({ query: `((artist:"${artist}" AND recording:"${title}")) AND status:official`, fmt: "json", limit: 100 })}`;
  const found = (await piece("the search", search)) ?? (await piece("the search, again", search));
  const most = (found?.recordings ?? []).filter((r) => r.title.toLowerCase().startsWith(title.toLowerCase())).sort((a, b) => (b.releases?.length ?? 0) - (a.releases?.length ?? 0));
  for (const r of most.slice(0, 5)) {
    const got = await piece(`${r.id.slice(0, 8)}, on ${r.releases?.length ?? 0} releases`, `recording/${r.id}?inc=recording-rels+work-rels+artist-credits&fmt=json`);
    const of = (got?.relations ?? []).filter((x) => /sampl/.test(x.type)).map((x) => `${x.direction} ${x.recording?.title ?? x.work?.title}`);
    if (of.length) console.log(`      ${of.join("; ").slice(0, 200)}`);
  }
}
for (const [path, what] of [
  [`parent?${q({ artist: "Bon Iver", title: "Skinny Love" })}`, (d) => JSON.stringify(d.album ?? d)],
  [`album?${q({ artist: "Television", title: "Marquee Moon" })}`, (d) => `${d.tracks.length} songs, ${d.releaseDate}`],
  [`preview?${q({ artist: "Television", title: "Friction" })}`, (d) => JSON.stringify(d).slice(0, 160)],
  [`albums?${q({ q: "blackwater park" })}`, (d) => `${d.releases.length} records, first ${d.releases[0]?.artist}, ${d.releases[0]?.title} ${d.releases[0]?.release_date}`],
  [`songs?${q({ q: "spaceship kanye" })}`, (d) => `${d.songs.length} songs`],
]) {
  console.log(`/api/${path}\n  ${await timed(`${SITE}/api/${path}`, what)}`);
  // The same address again is the CDN's to answer, and it says HIT.
  console.log(`  again: ${await timed(`${SITE}/api/${path}`, () => "")}`);
}
