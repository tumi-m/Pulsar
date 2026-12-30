import { discography } from "../lib/lookup/artist";
import { bothBy, dayOf } from "../lib/lookup/dates";

/**
 * `npm run tryout -- years`: the year Pulsar gives everything some people have
 * made, wherever Apple and MusicBrainz say something else. test/known has the
 * famous albums, asked for by name; this is the rest of a discography, the EPs
 * and the ones nobody buys. Prints, and keeps nothing.
 */

const PEOPLE = ["Burial", "Aphex Twin", "Boards of Canada", "Four Tet", "Slowdive", "My Bloody Valentine", "Cocteau Twins", "Portishead", "Massive Attack", "Radiohead", "Frank Ocean", "Kendrick Lamar", "Nas", "J Dilla", "Madlib", "Erykah Badu", "Sade", "Nina Simone", "Miles Davis", "Fela Kuti", "Black Coffee", "Miriam Makeba", "Tatsuro Yamashita", "Fred again..", "Phoebe Bridgers"];

const year = (d: string | null | undefined) => (!d || d.startsWith("1900") ? "?" : d.slice(0, 4));

export async function years(): Promise<void> {
  const c = { all: 0, none: 0, same: 0, one: 0, differ: 0 };
  for (const who of PEOPLE) {
    const made = await discography(who);
    // Apple lets one address ask about twenty times a minute, and that was one.
    await new Promise((r) => setTimeout(r, 3_100));
    const [apple, book] = await bothBy(made?.artist ?? who);
    await new Promise((r) => setTimeout(r, 3_100));
    if (!made?.artist || !apple || !book) console.log(`YEARS ${who}: ${!made ? "Deezer" : !apple ? "Apple" : !book ? "MusicBrainz" : "nobody"} didn't answer`);
    for (const r of made?.releases ?? []) {
      const [a, b] = [year(dayOf(r, apple ?? [])), year(dayOf(r, book ?? []))];
      c.all++;
      if (year(r.release_date) === "?") c.none++;
      if (a === "?" || b === "?") c.one++;
      else if (a === b) c.same++;
      else c.differ++;
      if (a !== "?" && b !== "?" && a !== b) console.log(`YEARS ${JSON.stringify([who, r.title, r.type, `ours ${year(r.release_date)}`, `apple ${a}`, `book ${b}`])}`);
    }
  }
  console.log(`\n${JSON.stringify(c)}`);
}
