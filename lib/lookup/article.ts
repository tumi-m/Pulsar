import { artistFit, CLOSE, songTitle, titleFit } from "../identity";
import { withoutOrders } from "../ai/printable";
import { fold } from "../match";
import { Unanswered } from "../musicbrainz";

/**
 * What the encyclopedia has on a record: its Wikipedia article, as plain text.
 *
 * The model remembers records the way people do, well and wrongly. With the
 * article in front of it a year or a studio is read rather than recalled, and
 * whoever checks the page has something to check it against. Server-only.
 */

export interface Article {
  title: string;
  url: string;
  text: string;
}

interface Page {
  pageid?: number;
  title?: string;
  extract?: string;
  fullurl?: string;
  pageprops?: { disambiguation?: string };
}

const API = "https://en.wikipedia.org/w/api.php?format=json&formatversion=2&action=query&redirects=1";
const WEEK = 604_800;
/** Enough for how it was made and what came of it, and not the whole of Sgt. Pepper's. */
const LONGEST = 15_000;
/** Lists, sales and footnotes: nothing anybody reads a sleeve for. */
const SKIPPED = /^(?:track ?listing|charts?|certifications?.*|sales.*|references?|notes|footnotes|citations|sources|bibliography|works cited|external links|further reading|see also|release history|accolades|awards.*|commercial performance|singles|tour|promotion)$/i;

/** Throws Unanswered when it won't say, which used to be printed on the sleeve as there being no article. */
async function ask(params: Record<string, string>): Promise<Page[]> {
  const res = await fetch(`${API}&${new URLSearchParams(params)}`, {
    headers: { "User-Agent": "liner-notes/1.0", Accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
    next: { revalidate: WEEK },
  }).catch(() => null);
  const body = res?.ok ? ((await res.json().catch(() => null)) as { error?: unknown; query?: { pages?: Page[] } } | null) : null;
  if (!body || body.error) throw new Unanswered(`the encyclopedia: ${res && !res.ok ? res.status : "no answer"}`);
  return body.query?.pages ?? [];
}

/** "Blue (Joni Mitchell album)" without what is in the brackets. "Weezer (Green Album)" is a name, and keeps it. */
const bare = (title: string, artist: string) =>
  title.replace(/\s*\(([^()]*?)\s*\b(?:album|EP|mixtape|soundtrack|song|single|record)\)\s*$/i, (all, whose: string) => (!whose || /^(?:studio|(?:19|20)\d\d)$/i.test(whose) || artistFit(artist, whose) ? "" : all));

/** Its words with a space each side, so that "Air" isn't found in "chair". */
const words = (s: string) => ` ${fold(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/** Whether an article is about this record, by its name and its first lines. The band called Slowdive has one too. */
export function isAbout(p: Pick<Page, "title" | "extract" | "pageprops">, r: { artist: string; title: string; song?: boolean; year?: string }): boolean {
  if (!p.title || !p.extract || p.pageprops?.disambiguation !== undefined) return false;
  const fits = titleFit(r.title, bare(p.title, r.artist));
  if (fits < CLOSE) return false;
  const opening = p.extract.slice(0, 700);
  // "Weezer" is the first words of six of their records. The one that came out that year is this one.
  if (fits === CLOSE && r.year && !p.extract.slice(0, 1_500).includes(r.year)) return false;
  // "Thriller is a song", or "Thriller is the sixth studio album": whichever is said first.
  const kind = /\b(?:is|was)\b[^\n]{0,160}?\b(album|EP|extended play|mixtape|soundtrack|single|song|record|compilation|LP|instrumental|composition)\b/i.exec(opening)?.[1];
  if (!kind || /^(?:single|song|instrumental|composition)$/i.test(kind) !== Boolean(r.song)) return false;
  const said = words(opening);
  // In so many words, or one half of "Art Blakey & The Jazz Messengers".
  return [r.artist, ...r.artist.split(/\s+(?:&|and|feat\.?|ft\.?|with|x)\s+|,\s*/i)].map((n) => words(n.replace(/^the\s+/i, ""))).some((n) => n.trim() && said.includes(n));
}

/** The article without its lists, and no longer than somebody would read. */
export function worthReading(text: string): string {
  const parts = text.split(/\n(?=={2,}[^=])/);
  const kept: string[] = [];
  let skipping = 0;
  for (const part of parts) {
    const head = /^(={2,})\s*(.+?)\s*\1/.exec(part);
    const depth = head ? head[1].length : 0;
    if (skipping && depth > skipping) continue;
    skipping = head && SKIPPED.test(head[2]) ? depth : 0;
    if (!skipping) kept.push(part.replace(/^(={2,})\s*(.+?)\s*\1/, "$2:").trim());
  }
  const whole = kept.filter((p) => p && !/^[^\n]{1,80}:$/.test(p)).join("\n\n").replace(/\n{3,}/g, "\n\n");
  if (whole.length <= LONGEST) return whole;
  const cut = whole.slice(0, LONGEST);
  return cut.slice(0, Math.max(cut.lastIndexOf(". ") + 1, LONGEST - 600));
}

/** The year a record came out, when anybody knows it. */
export const yearOf = (r: { release_date: string }): string | undefined => (r.release_date.startsWith("1900") ? undefined : r.release_date.slice(0, 4));

/** Null when there is none, or it can't be told apart from something else's. Throws Unanswered. */
export async function articleOn(r: { artist: string; title: string; song?: boolean; year?: string }): Promise<Article | null> {
  const { artist, title } = r;
  const plain = songTitle(title);
  const found = await ask({ generator: "search", gsrsearch: `"${plain.replace(/"/g, " ")}" ${artist} ${r.song ? "song" : "album"}`, gsrlimit: "6", prop: "extracts|pageprops", ppprop: "disambiguation", exintro: "1", explaintext: "1", exlimit: "6" });
  const hit = found.find((p) => isAbout(p, { ...r, title: plain }));
  if (!hit?.pageid) return null;
  const [page] = await ask({ pageids: String(hit.pageid), prop: "extracts|info", inprop: "url", explaintext: "1", exsectionformat: "wiki" });
  const text = withoutOrders(worthReading(page?.extract ?? hit.extract ?? ""));
  if (text.length < 200) return null;
  return { title: page?.title ?? hit.title!, url: page?.fullurl ?? `https://en.wikipedia.org/?curid=${hit.pageid}`, text };
}
