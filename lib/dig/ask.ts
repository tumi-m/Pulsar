import { DIG_PLACES, IN_ASKED_CRATE, IN_CRATE, LARGEST_PICTURE, type DigAsk, type DigMessage, type DigPlace, type Slim } from "./types";

/**
 * What the page sent, made safe to pay for: every field is cut to a size and
 * cleaned to plain text, and anything that isn't what it says is left out.
 */

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** One line of plain text. */
export const line = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, max * 4).replace(/[\s\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim().slice(0, max) : "");
const each = <T>(v: unknown, max: number, read: (x: unknown) => T | null): T[] => {
  const out: T[] = [];
  if (Array.isArray(v)) for (const x of v.slice(0, max)) {
    const one = read(x);
    if (one !== null) out.push(one);
  }
  return out;
};

export const LIMITS = { messages: 14, said: 1_200, records: 24, crates: 12, inCrate: IN_CRATE, loved: 40, fresh: 160, facts: 8, picture: LARGEST_PICTURE } as const;

const slim = (v: unknown): Slim | null => {
  if (!isObject(v)) return null;
  const r = { id: line(v.id, 200), artist: line(v.artist, 120), title: line(v.title, 160) };
  if (!r.id || !r.artist || !r.title) return null;
  const year = line(v.year, 4);
  const genre = line(v.genre, 40);
  return { ...r, ...(/^\d{4}$/.test(year) && year !== "1900" ? { year } : {}), ...(genre ? { genre } : {}) };
};

export const weights = (v: unknown): Record<string, number> | undefined => {
  if (!isObject(v)) return undefined;
  const rows = Object.entries(v)
    .slice(0, 40)
    .flatMap(([k, n]) => (typeof n === "number" && n > 0 && line(k, 30) ? [[line(k, 30), Math.min(1, n)] as const] : []))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  return rows.length ? Object.fromEntries(rows) : undefined;
};

/** A JPEG, a PNG or a WebP in base64, going by how it starts. */
export function isPicture(v: unknown): v is string {
  return typeof v === "string" && v.length > 100 && v.length <= LIMITS.picture && /^(\/9j\/|iVBORw0KGgo|UklGR)/.test(v) && /^[A-Za-z0-9+/]+={0,2}$/.test(v);
}

/** Null when there is no question in it. */
export function readAsk(body: unknown): DigAsk | null {
  if (!isObject(body)) return null;
  const picture = isPicture(body.picture) ? body.picture : undefined;
  const messages = each<DigMessage>(Array.isArray(body.messages) ? body.messages.slice(-LIMITS.messages) : [], LIMITS.messages, (m) => {
    if (!isObject(m)) return null;
    const content = line(m.content, LIMITS.said);
    const records = each(m.records, LIMITS.records, slim);
    if (!content && !records.length) return null;
    return { role: m.role === "assistant" ? "assistant" : "user", content, ...(records.length ? { records } : {}) };
  });
  // A picture can be the whole question.
  const asked = Array.isArray(body.messages) ? body.messages.at(-1) : null;
  if (picture && isObject(asked) && !line(asked.content, 1)) messages.push({ role: "user", content: "" });
  const last = messages[messages.length - 1];
  if (last?.role !== "user" || (!last.content && !picture)) return null;

  const about = slim(body.about);
  const crate = line(body.crate, 60) || undefined;
  const taste = isObject(body.taste) ? { genres: weights(body.taste.genres), moods: weights(body.taste.moods) } : undefined;
  return {
    messages,
    picture,
    deep: body.deep === true,
    about: about ? { ...about, facts: each(isObject(body.about) ? body.about.facts : null, LIMITS.facts, (f) => line(f, 500) || null) } : undefined,
    crate,
    playing: slim(body.playing) ?? undefined,
    crates: each(body.crates, LIMITS.crates, (c) => {
      if (!isObject(c)) return null;
      const name = line(c.name, 60);
      const records = each(c.records, name && name === crate ? IN_ASKED_CRATE : LIMITS.inCrate, slim);
      const all = typeof c.all === "number" && Number.isInteger(c.all) && c.all > records.length && c.all < 100_000 ? c.all : undefined;
      return name ? { name, records, ...(all ? { all } : {}) } : null;
    }),
    loved: each(body.loved, LIMITS.loved, slim),
    fresh: each(body.fresh, LIMITS.fresh, slim),
    taste,
    now: line(body.now, 40) || undefined,
  };
}

export const isPlace = (v: unknown): v is DigPlace => (DIG_PLACES as readonly unknown[]).includes(v);
