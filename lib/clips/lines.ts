/**
 * A curator's note, broken into the short lines a clip shows one at a time.
 * Breaks fall where a reader would breathe: after a comma, before a joining
 * word, never leaving a word on its own.
 */
const MAX = 34;
const JOINS = /^(and|but|or|with|for|from|into|that|which|while|where|when|as|in|on|to|of|by|like|over|under|through|before|after)$/i;

export function linesOf(note: string | null | undefined, most = 9): string[] {
  const text = (note ?? "").replace(/\s+/g, " ").trim();
  if (!text) return [];
  const out: string[] = [];
  for (const sentence of text.match(/[^.!?]+(?:[.!?]+["'”’]?|$)(?=\s|$)|[^\s][^]*$/g) ?? [text]) {
    const words = sentence.trim().split(" ").filter(Boolean);
    let line: string[] = [];
    const len = (w: string[]) => w.join(" ").length;
    words.forEach((w, i) => {
      const left = words.length - i;
      const breath = /[,;:–—]$/.test(line[line.length - 1] ?? "") && len(line) > 14;
      const joint = JOINS.test(w) && len(line) > 18;
      const full = len([...line, w]) > MAX;
      // Don't strand the last word or two: let the line run a little long.
      if (line.length && (full ? !(left === 1 && len([...line, w]) <= MAX + 6) : (breath || joint) && left > 2)) {
        // A joining word at the end of a line belongs to the next one.
        const carry = full && line.length > 2 && JOINS.test(line[line.length - 1]) ? [line.pop()!] : [];
        out.push(line.join(" "));
        line = [...carry, w];
      } else line.push(w);
    });
    if (line.length) out.push(line.join(" "));
  }
  return out.slice(0, most);
}

/** Its first sentence, whole, for before anything plays: a line alone would stop halfway. */
export function openingOf(note: string | null | undefined): string {
  const text = (note ?? "").replace(/\s+/g, " ").trim();
  return /^.{12,}?[.!?]["'”’]?(?=\s|$)/.exec(text)?.[0] ?? text;
}

/** Which line is up at `progress` through the clip, and how far through that line. Longer lines stay longer. */
export function lineAt(lines: readonly string[], progress: number): { index: number; within: number } {
  if (!lines.length) return { index: -1, within: 0 };
  // The last line holds to the end rather than leaving an empty screen.
  const at = Math.min(0.9999, Math.max(0, progress) / 0.94);
  const weights = lines.map((l) => 10 + l.length);
  const total = weights.reduce((a, b) => a + b, 0);
  let from = 0;
  for (let i = 0; i < lines.length; i++) {
    const share = weights[i] / total;
    if (at < from + share || i === lines.length - 1) return { index: i, within: Math.min(1, (at - from) / share) };
    from += share;
  }
  return { index: lines.length - 1, within: 1 };
}
