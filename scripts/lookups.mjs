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
for (const [artist, title] of SONGS) {
  const mb = `https://musicbrainz.org/ws/2/recording/?${q({ query: `artist:"${artist}" AND recording:"${title}" AND status:official`, fmt: "json", limit: 100 })}`;
  const [direct, site] = await Promise.all([timed(mb, (d) => `${d.count} recordings`, { "User-Agent": "Pulsar/1.0 ( https://pulsar-ten-sigma.vercel.app )" }), timed(`${SITE}/api/samples?${q({ artist, title })}`, samples)]);
  console.log(`${artist}, ${title}\n  MusicBrainz, asked from here  ${direct}\n  the site                      ${site}`);
  // Past the CDN, which keeps by address: what is kept behind it answers at once.
  console.log(`  the site, asked again         ${await timed(`${SITE}/api/samples?${q({ artist, title, again: Date.now() })}`, samples)}`);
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
