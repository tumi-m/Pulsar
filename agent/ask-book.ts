import { creditName, musicbrainz } from "../lib/musicbrainz";

/**
 * `npm run tryout -- book: <query>; <query>`: what MusicBrainz answers to a
 * search for release groups, word for word. It can't be reached from everywhere
 * Pulsar is written, and what a query really finds can't be told by reading it.
 */
interface Group { title?: string; "first-release-date"?: string; "primary-type"?: string; "secondary-types"?: string[]; "artist-credit"?: { name?: string; artist?: { name?: string } }[]; count?: number; score?: number }

export async function askBook(queries: string): Promise<void> {
  for (const query of queries.split(";").map((q) => q.trim()).filter(Boolean)) {
    let got: { count?: number; "release-groups"?: Group[] } | null = null;
    let took = 0;
    let refused = 0;
    for (let tries = 0; tries < 6 && !got; tries++) {
      const from = Date.now();
      got = await musicbrainz<{ count?: number; "release-groups"?: Group[] }>(`release-group?query=${encodeURIComponent(query)}&fmt=json&limit=100`, Date.now() + 20_000).catch(() => null);
      took = Date.now() - from;
      if (!got) refused++;
      if (!got) await new Promise((r) => setTimeout(r, 3_000 * (tries + 1)));
    }
    const rows = (got?.["release-groups"] ?? []).map((g) => [g.title, creditName(g["artist-credit"]), g["artist-credit"]?.map((c) => c.artist?.name).join(" + "), g["first-release-date"] ?? "", [g["primary-type"] ?? "", ...(g["secondary-types"] ?? [])].join("+"), g.count ?? 0, g.score ?? 0]);
    console.log(`BOOK ${JSON.stringify({ query, count: got?.count ?? null, took, refused, letters: JSON.stringify(got ?? "").length, rows })}`);
  }
}
