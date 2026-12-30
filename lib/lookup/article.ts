import { CLOSE, titleFit } from "../identity";
import { fold } from "../match";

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

async function ask(params: Record<string, string>): Promise<Page[] | null> {
  const res = await fetch(`${API}&${new URLSearchParams(params)}`, {
    headers: { "User-Agent": "liner-notes/1.0", Accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
    next: { revalidate: WEEK },
  }).catch(() => null);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as { query?: { pages?: Page[] } } | null;
  return body?.query?.pages ?? [];
}

/** "Blue (Joni Mitchell album)" without what is in the brackets. */
const bare = (title: string) => title.replace(/\s*\((?:[^()]*\b)?(?:album|EP|mixtape|soundtrack|song|single|record)\)\s*$/i, "");

/** Its words with a space each side, so that "Air" isn't found in "chair". */
const words = (s: string) => ` ${fold(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/** Whether an article is about this record, by its name and its first lines. The band called Slowdive has one too. */
export function isAbout(p: Pick<Page, "title" | "extract" | "pageprops">, r: { artist: string; title: string; song?: boolean }): boolean {
  if (!p.title || !p.extract || p.pageprops?.disambiguation !== undefined || titleFit(r.title, bare(p.title)) < CLOSE) return false;
  const opening = p.extract.slice(0, 700);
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

/** Null when there is none, or it can't be told apart from something else's. */
export async function articleOn(r: { artist: string; title: string; song?: boolean }): Promise<Article | null> {
  const { artist, title } = r;
  const plain = title.replace(/\s*[([].*?[)\]]\s*/g, " ").trim() || title;
  const found = await ask({ generator: "search", gsrsearch: `"${plain.replace(/"/g, " ")}" ${artist} ${r.song ? "song" : "album"}`, gsrlimit: "6", prop: "extracts|pageprops", ppprop: "disambiguation", exintro: "1", explaintext: "1", exlimit: "6" });
  const hit = found?.find((p) => isAbout(p, { ...r, title: plain }));
  if (!hit?.pageid) return null;
  const [page] = (await ask({ pageids: String(hit.pageid), prop: "extracts|info", inprop: "url", explaintext: "1", exsectionformat: "wiki" })) ?? [];
  const text = worthReading(page?.extract ?? hit.extract ?? "");
  if (text.length < 200) return null;
  return { title: page?.title ?? hit.title!, url: page?.fullurl ?? `https://en.wikipedia.org/?curid=${hit.pageid}`, text };
}
