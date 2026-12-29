import type { Release } from "./types";

/** Ways to put a crate in order without dragging every record. */
export type Order = "artist" | "oldest" | "mixed";

/** Filed the way a shop files them: The Beatles are under B. */
const filed = (s: string) => s.replace(/^the\s+/i, "").trim();
/** 1900 is what a record with no date has. */
const born = (r: Release) => (r.release_date.startsWith("1900") ? "9999" : r.release_date);
const words = new Intl.Collator("en", { sensitivity: "base", numeric: true });

export function arranged(records: readonly Release[], order: Order, rng: () => number = Math.random): Release[] {
  const out = [...records];
  if (order === "artist") return out.sort((a, b) => words.compare(filed(a.artist), filed(b.artist)) || born(a).localeCompare(born(b)) || words.compare(a.title, b.title));
  if (order === "oldest") return out.sort((a, b) => born(a).localeCompare(born(b)));
  return mixed(out, rng);
}

/** Any order, but no two in a row by one artist unless there is nobody left to put between them. */
function mixed(out: Release[], rng: () => number): Release[] {
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  const by = new Map<string, Release[]>();
  for (const r of out) by.set(r.artist, [...(by.get(r.artist) ?? []), r]);
  const list: Release[] = [];
  for (let left = out.length; left > 0; left--) {
    const last = list.at(-1)?.artist;
    const others = [...by.entries()].filter(([a, rs]) => rs.length && a !== last);
    if (!others.length) return [...list, ...[...by.values()].flat()];
    // Somebody with half of what is left has to go now, or theirs pile up at the end.
    const most = others.reduce((a, b) => (b[1].length > a[1].length ? b : a));
    const [, records] = most[1].length * 2 > left ? most : others[pick(others.map(([, rs]) => rs.length), rng)];
    list.push(records.shift()!);
  }
  return list;
}

/** One of these, as likely as it is big. */
function pick(sizes: number[], rng: () => number): number {
  let at = rng() * sizes.reduce((a, b) => a + b, 0);
  return Math.max(0, sizes.findIndex((n) => (at -= n) < 0));
}

/** The list with the record at `from` put at `to`. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, x);
  return out;
}
