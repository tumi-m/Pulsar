import { discography } from "../lib/lookup/artist";
import { bothBy, dayOf } from "../lib/lookup/dates";

/**
 * `npm run tryout -- years`: the year Pulsar gives everything some people have
 * made, wherever Apple and MusicBrainz say something else. test/known has the
 * famous albums, asked for by name; this is the rest of a discography, the EPs
 * and the ones nobody buys. Prints, and keeps nothing.
 */

const PEOPLE = ["Burial", "Aphex Twin", "Four Tet", "Slowdive", "Cocteau Twins", "Massive Attack", "Kendrick Lamar", "Nas", "Erykah Badu", "Nina Simone", "Fela Kuti", "Phoebe Bridgers"];

const year = (d: string | null | undefined) => (!d || d.startsWith("1900") ? "?" : d.slice(0, 4));

export async function years(): Promise<void> {
  const c = { all: 0, none: 0, same: 0, one: 0, differ: 0 };
  for (const who of PEOPLE) {
    const made = await discography(who);
    // Apple lets one address ask about twenty times a minute, and that was one.
    await new Promise((r) => setTimeout(r, 3_100));
    // MusicBrainz refuses an address it hears a lot from, and GitHub's are shared.
    const by = made?.artist ?? who;
    let [apple, book] = await bothBy(by, Date.now() + 20_000);
    for (let tries = 1; tries <= 4 && (!apple || !book); tries++) {
      await new Promise((r) => setTimeout(r, 4_000 * tries));
      const again = await bothBy(by, Date.now() + 20_000);
      [apple, book] = [apple ?? again[0], book ?? again[1]];
    }
    if (!made?.artist || !apple || !book) console.log(`YEARS ${who}: ${!made ? "Deezer" : !apple ? "Apple" : !book ? "MusicBrainz" : "nobody"} didn't answer`);
    for (const r of made?.releases ?? []) {
      const [a, b] = [year(dayOf(r, apple ?? [])), year(dayOf(r, book ?? []))];
      c.all++;
      if (year(r.release_date) === "?") c.none++;
      if (a === "?" || b === "?") c.one++;
      else if (a === b) c.same++;
      else c.differ++;
      if (who === PEOPLE[0] || (a !== "?" && b !== "?" && a !== b)) console.log(`YEARS ${JSON.stringify([who, r.title, r.type, `ours ${year(r.release_date)}`, `apple ${a}`, `book ${b}`])}`);
    }
  }
  console.log(`\n${JSON.stringify(c)}`);
}
