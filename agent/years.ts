import { discography } from "../lib/lookup/artist";
import { bothBy } from "../lib/lookup/dates";

/**
 * `npm run tryout -- years`: the day Pulsar gives everything some people have
 * made, and what Apple and MusicBrainz each have by them, a line to a person.
 * test/known has the famous albums, asked for by name; this is the rest of a
 * discography, the EPs and the ones nobody buys, for the rule in
 * lib/lookup/dates.ts to be tried on. Prints, and keeps nothing.
 */

const PEOPLE = ["Burial", "Aphex Twin", "Four Tet", "Slowdive", "Cocteau Twins", "Massive Attack", "Kendrick Lamar", "Nas", "Erykah Badu", "Nina Simone", "Fela Kuti", "Phoebe Bridgers", "Boards of Canada", "My Bloody Valentine", "Radiohead", "Black Coffee"];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function years(): Promise<void> {
  let all = 0;
  let none = 0;
  for (const who of PEOPLE) {
    const made = await discography(who);
    // Apple lets one address ask about twenty times a minute, and that was one.
    await wait(3_100);
    const by = made?.artist ?? who;
    // MusicBrainz refuses an address it hears a lot from, and GitHub's are shared.
    let [apple, book] = await bothBy(by, Date.now() + 20_000);
    for (let tries = 1; tries <= 4 && (!apple || !book); tries++) {
      await wait(4_000 * tries);
      const again = await bothBy(by, Date.now() + 20_000);
      [apple, book] = [apple ?? again[0], book ?? again[1]];
    }
    const ours = (made?.releases ?? []).map((r) => [r.title, r.type, r.release_date.startsWith("1900") ? null : r.release_date]);
    const row = (d: { title: string; artist: string; date: string; weight: number; kind?: string }) => [d.title, d.artist, d.date, d.weight, d.kind ?? null];
    console.log(`YEARS ${JSON.stringify({ by, sure: made?.sure ?? null, ours, apple: apple?.map(row) ?? null, book: book?.list.map((d) => [...row(d), d.by ?? null, d.exact ?? false]) ?? null, whole: book?.whole ?? null })}`);
    all += ours.length;
    none += ours.filter((o) => !o[2]).length;
  }
  console.log(`\n${all} records, ${none} without a day.`);
}
