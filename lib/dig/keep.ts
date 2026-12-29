import type { Exchange } from "./talk";

/**
 * The conversation at the counter, kept for as long as the tab is: a reload, or
 * a link that loads the page afresh, used to lose every record it had put out.
 */

const KEY = "pulsar_selector_talk";
/** What fits, with room to spare for everybody else's things. */
const MOST = 400_000;

export function keepTalk(all: readonly Exchange[]): void {
  // Pictures aren't kept: the Selector says so when it is given one.
  let kept = all
    .filter((x) => x.how !== null)
    .slice(-12)
    .map(({ picture, ...x }) => (picture && !x.text ? { ...x, text: "A picture of mine" } : x));
  try {
    if (!kept.length) return sessionStorage.removeItem(KEY);
    let text = JSON.stringify(kept);
    while (text.length > MOST && kept.length > 1) text = JSON.stringify((kept = kept.slice(1)));
    sessionStorage.setItem(KEY, text);
  } catch {
    /* no storage, or none left: it lasts as long as the page */
  }
}

const isRecord = (r: unknown) => typeof r === "object" && r !== null && typeof (r as { id?: unknown }).id === "string" && typeof (r as { release_date?: unknown }).release_date === "string";

export function keptTalk(): Exchange[] {
  try {
    const all: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(all)) return [];
    // Written by another version of this page, perhaps: anything odd is left behind.
    return (all as Exchange[]).filter(
      (x) =>
        typeof x?.text === "string" &&
        typeof x.reply === "string" &&
        typeof x.how === "string" &&
        [x.steps, x.sets, x.next, x.deeds].every(Array.isArray) &&
        x.sets.every((s) => Array.isArray(s?.picks) && s.picks.every((p) => isRecord(p?.release))) &&
        x.deeds.every((d) => d?.act && (!("records" in d.act) || (Array.isArray(d.act.records) && d.act.records.every(isRecord))))
    );
  } catch {
    return [];
  }
}
