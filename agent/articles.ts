import { articleOn, worthReading } from "../lib/lookup/article";

/**
 * `npm run tryout -- articles`: whether the encyclopedia answers, has the right
 * article, and what is left out of it as said to a writer and not to a reader
 * (lib/ai/printable). No model, and keeps nothing.
 */

const RECORDS: [string, string, string][] = [
  ["Slowdive", "Souvlaki", "1993"], ["Portishead", "Dummy", "1994"], ["Burial", "Untrue", "2007"], ["Miles Davis", "Kind of Blue", "1959"], ["Joni Mitchell", "Blue", "1971"],
  ["Kendrick Lamar", "To Pimp a Butterfly", "2015"], ["Fela Kuti", "Zombie", "1976"], ["Björk", "Homogenic", "1997"], ["Nas", "Illmatic", "1994"], ["Kate Bush", "Hounds of Love", "1985"],
  ["Daft Punk", "Discovery", "2001"], ["Fiona Apple", "Fetch the Bolt Cutters", "2020"], ["Aphex Twin", "Selected Ambient Works 85-92", "1992"], ["Sade", "Love Deluxe", "1992"], ["Marvin Gaye", "What's Going On", "1971"],
];

export async function articles(): Promise<void> {
  const real = globalThis.fetch;
  let raw = "";
  globalThis.fetch = async (input, init) => {
    const res = await real(input, init);
    if (/pageids=/.test(String(input))) raw = await res.clone().text().catch(() => "");
    return res;
  };
  let had = 0;
  for (const [artist, title, year] of RECORDS) {
    raw = "";
    const got = await articleOn({ artist, title, year }).catch((err: Error) => err);
    if (got instanceof Error) console.log(`ARTICLE ${title}: ${got.message}`);
    else if (!got) console.log(`ARTICLE ${title}: none`);
    else {
      had++;
      const kept = got.text.replace(/\s+/g, " ");
      // What the order filter took, and not the chart placings, which go before it.
      const extract = worthReading((JSON.parse(raw) as { query?: { pages?: { extract?: string }[] } }).query?.pages?.[0]?.extract ?? "");
      const gone = (extract.match(/[A-Z][^.!?\n]{20,}[.!?]/g) ?? []).filter((s) => !kept.includes(s.replace(/\s+/g, " ")));
      console.log(`ARTICLE ${title}: "${got.title}", ${got.text.length} letters${gone.length ? `, without: ${gone.slice(0, 3).join(" / ").slice(0, 400)}` : ""}`);
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  globalThis.fetch = real;
  console.log(`ARTICLE ${had} of ${RECORDS.length}`);
}
