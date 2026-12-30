import { createClient } from "@supabase/supabase-js";
import { within } from "./net";
import { searchTerms } from "./search";
import { plainDates } from "./utils";
import type { Release, AgentRelease } from "./types";

// Chainable no-op stub for build-time static generation (no env vars available)
const resolved = Promise.resolve({ data: [], error: null, count: 0 });
const buildTimeStub: unknown = new Proxy(resolved, {
  get(target, prop) {
    if (prop === "then") {
      return (target as Promise<unknown>).then.bind(target);
    }
    if (prop === "catch") {
      return (target as Promise<unknown>).catch.bind(target);
    }
    if (prop === "finally") {
      return (target as Promise<unknown>).finally.bind(target);
    }
    return () => buildTimeStub;
  },
});

/**
 * Sanitize the project URL down to its bare origin.
 *
 * supabase-js appends "/rest/v1/…" itself, so anything pasted beyond the origin
 * breaks every request. Two very easy mistakes to make when copying out of the
 * Supabase dashboard:
 *   • a trailing slash        → "//rest/v1/…"  ("Invalid path specified")
 *   • the full REST endpoint  → "/rest/v1/rest/v1/releases" (404 on every write)
 * Both are silently corrected here rather than failing at runtime.
 */
export const cleanUrl = () => {
  const raw = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  if (!raw) return "";
  try {
    return new URL(raw).origin; // drops any path, query and trailing slash
  } catch {
    // Not a parseable URL — fall back to trimming the obvious mistakes.
    return raw.replace(/\/rest\/v1\/?$/i, "").replace(/\/+$/, "");
  }
};

/**
 * The library opens a socket for live updates and won't start without one, and
 * Node had none of its own before 22: on 20 every read and write threw. Pulsar
 * has no live updates, so where there is no socket it is given one that says so
 * if it is ever used.
 */
class NoSocket {
  constructor() {
    throw new Error("Live updates need Node 22 or later.");
  }
}
/**
 * How long any one request may take, the answer's last byte included. The
 * library sets no limit, and one request that was never answered held up
 * syncing in every tab for as long as the browser cared to wait. Postgres gives
 * up on a visitor's query after three seconds, so past this nothing is coming.
 */
const PATIENCE = typeof window === "undefined" ? 8_000 : 15_000;

/**
 * A read that was cut off is tried once more, inside the same limit. The
 * library's own way was three more, each waiting longer: a page whose database
 * had gone was forty seconds finding out.
 */
const inTime: typeof fetch = async (input, init) => {
  const signal = within(PATIENCE, init?.signal);
  const ask = () => fetch(input, { ...init, signal });
  try {
    return await ask();
  } catch (e) {
    if (signal.aborted || !/^(GET|HEAD)$/i.test(init?.method ?? "GET")) throw e;
    return ask();
  }
};

/** A visitor's query is given up by Postgres after three seconds: at five, nobody is there. */
const VISITOR_MS = 5_000;
/** How long nobody else is made to wait for an archive that has gone quiet. */
const QUIET_MS = 10_000;
const GONE_QUIET = "The archive has gone quiet.";
let missed = 0;
let quietUntil = 0;

/** For the log. That it has gone quiet is said once: a line for every visitor told so buries whatever else is wrong. */
export function complain(where: string, err: unknown): void {
  const why = err instanceof Error ? err.message : String(err);
  if (!why.includes(GONE_QUIET)) console.error(`[${where}]`, why);
}

/**
 * The same, for what visitors ask for by way of this server. An archive that
 * takes a request and never answers made every one of them wait out the whole
 * limit, one after another. Two of those in a row, and the rest are told at
 * once; every ten seconds one goes to see whether it is back.
 */
const forVisitors: typeof fetch = async (input, init) => {
  const now = Date.now();
  if (now < quietUntil) throw new Error(GONE_QUIET);
  if (missed > 1) quietUntil = now + QUIET_MS;
  const signal = within(VISITOR_MS, init?.signal);
  try {
    const res = await inTime(input, { ...init, signal });
    if (missed > 1) console.warn("[archive] is answering again");
    missed = quietUntil = 0;
    return res;
  } catch (e) {
    if (!signal.aborted || init?.signal?.aborted) throw e;
    if (++missed > 1) quietUntil = Date.now() + QUIET_MS;
    if (missed === 2) console.error("[archive] has gone quiet: nobody waits for it, and one request in ten seconds goes to see");
    throw e;
  }
};

/** Tests only. */
export const _forgetQuiet = (): void => void (missed = quietUntil = 0);

const open = (key: string | undefined, auth?: { persistSession: boolean }, ask = inTime) =>
  createClient(cleanUrl(), (key ?? "").trim(), {
    global: { fetch: ask },
    db: { retry: false },
    ...(auth ? { auth } : {}),
    ...(typeof WebSocket === "undefined" ? { realtime: { transport: NoSocket as never } } : {}),
  });

// Lazy client — reads env vars at call time so agent/env.ts config() has already run
let _supabase: ReturnType<typeof open> | null = null;

export const supabase = new Proxy({} as ReturnType<typeof open>, {
  get(_target, prop) {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
      return () => buildTimeStub;
    }
    if (!_supabase) {
      _supabase = open(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, undefined, typeof window === "undefined" ? forVisitors : inTime);
    }
    return (_supabase as unknown as Record<string | symbol, unknown>)[prop];
  },
});

/** With the public key, for a job that would rather wait than be told at once. */
export const supabaseReader = () => open(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { persistSession: false });

export const supabaseAdmin = () => open(process.env.SUPABASE_SERVICE_ROLE_KEY, { persistSession: false });

/** What the home page asks for. It was 100, which nobody was told: a page that wanted 300 got a third of them. /api/releases has a limit of its own. */
export const MAX_RELEASES_LIMIT = 300;
export const MAX_SEARCH_LIMIT = 60;

function clampLimit(value: number | undefined, max: number): number | undefined {
  if (value == null) return undefined;
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return Math.min(Math.floor(value), max);
}

export async function getReleases(opts?: {
  limit?: number;
  mood?: string;
  date?: string;
}): Promise<Release[]> {
  const limit = clampLimit(opts?.limit, MAX_RELEASES_LIMIT);
  const mood = opts?.mood?.trim().slice(0, 64) || undefined;
  const date = opts?.date?.trim().slice(0, 32) || undefined;
  let query = supabase
    .from("releases")
    .select("*")
    .order("release_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (mood) query = query.eq("mood", mood);
  if (date) query = query.eq("release_date", date);
  if (limit) query = query.limit(limit);

  const { data, error } = await query;
  if (error) throw new Error(`Failed to fetch releases: ${error.message}`);
  return ((data as Release[]) ?? []).map(told);
}

/** One record by its id, however long ago it came out. Null for an id that isn't the archive's: Postgres refuses to look for one. */
export async function getRelease(id: string): Promise<Release | null> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  const { data, error } = await supabase.from("releases").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(`Failed to fetch a release: ${error.message}`);
  // With no archive set up the answer to anything is an empty list.
  return data && !Array.isArray(data) ? told(data as Release) : null;
}

/** Its note as somebody would say it: a few were written with the date as the database has it. */
const told = (r: Release): Release => (r.curator_note && /\d{4}-\d\d-\d\d/.test(r.curator_note) ? { ...r, curator_note: plainDates(r.curator_note) } : r);

export async function getTodaysReleases(limit = MAX_RELEASES_LIMIT): Promise<Release[]> {
  const today = new Date().toISOString().split("T")[0];
  const yesterday = new Date(Date.now() - 86400000).toISOString().split("T")[0];

  const { data, error } = await supabase
    .from("releases")
    .select("*")
    .in("release_date", [today, yesterday])
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) throw new Error(`Failed to fetch today's releases: ${error.message}`);
  return ((data as Release[]) ?? []).map(told);
}

/** A new record's row: the facts, and whatever words came with it. */
function rowFor(release: AgentRelease): Record<string, unknown> {
  const { artist, title, tags, mood, curator_note } = release;
  return {
    artist,
    title,
    ...Object.fromEntries(FACTS.map((k) => [k, release[k] || null])),
    tags: tags ?? [],
    ...(mood ? { mood } : {}),
    ...(curator_note ? { curator_note } : {}),
  };
}

/**
 * The ingest's columns. The rest (note, mood, tags) are the notes desk's from
 * the moment a record is in: the feed only has a genre and a guess at a mood,
 * and brings the same records back every night. Two jobs that each write what
 * they last read undo one another; two that never write the same column can't.
 */
const FACTS = ["type", "artwork_url", "release_date", "genre", "spotify", "apple_music", "tidal", "soundcloud", "youtube_music", "boomplay"] as const;

/** What tonight's copy knows that the one we keep doesn't. */
export function newsIn(release: AgentRelease, stored: Partial<Release>, today = new Date().toISOString().slice(0, 10)): Record<string, unknown> {
  const news: Record<string, unknown> = {};
  // A blank is never better than something.
  for (const k of FACTS) if (release[k] && release[k] !== stored[k]) news[k] = release[k];
  // One that isn't out yet can be put back. Once it is, a later date is a reissue's.
  const { release_date: was } = stored;
  if (was && was <= today && release.release_date > was) delete news.release_date;
  return news;
}

type Db = ReturnType<typeof supabaseAdmin>;

type Stored = Partial<Release> & { id: string };

/**
 * Columns this database hasn't got. One made before a column was added, and never
 * brought up to date (supabase/schema.sql), refused every record because of it:
 * the shop missed a night's releases for want of somewhere to put a Boomplay link.
 */
const absent = new Set<string>();

/**
 * Write a row, leaving out whatever the table has no column for. When that is all
 * there was to write, nothing is asked and `data` is null: an update of nothing
 * answers that there is no such row, and that was taken for a record not saved.
 */
async function writeRow(values: Record<string, unknown>, write: (v: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>) {
  for (;;) {
    const has = Object.fromEntries(Object.entries(values).filter(([k]) => !absent.has(k)));
    if (!Object.keys(has).length) return { data: null, error: null };
    const out = await write(has);
    const column = out.error?.code === "PGRST204" ? /'(\w+)' column/.exec(out.error.message)?.[1] : undefined;
    if (!column || !(column in has)) return out;
    absent.add(column);
    console.warn(`   The releases table has no "${column}" column, so it is left out. Run supabase/schema.sql to add it.`);
  }
}

/** A name for `ilike`, meaning only itself: "o\i" looked for "oi", and "100%" for anything beginning with it. */
const literally = (s: string) => s.replace(/[\\%_]/g, "\\$&");

/**
 * The row this is, or null: spelled the same if there is one, or else the oldest
 * that differs only in its capitals. Throws when it couldn't be asked, which isn't
 * the same as there being none: a double would be made of it.
 */
async function findExisting(db: Db, release: AgentRelease): Promise<Stored | null> {
  const { data, error } = await db
    .from("releases")
    .select("*")
    .ilike("artist", literally(release.artist))
    .ilike("title", literally(release.title))
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) throw new Error(`Failed to look for a release: ${error.message}`);
  // A star is "anything" to PostgREST and nothing can be done about it there:
  // "S**t" is found with every other S…t of theirs, and would be written over one.
  const same = (a: string | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();
  const rows = ((data as Stored[] | null) ?? []).filter((r) => same(r.artist, release.artist) && same(r.title, release.title));
  return rows.find((r) => r.artist === release.artist && r.title === release.title) ?? rows[0] ?? null;
}

async function update(db: Db, stored: Stored, release: AgentRelease): Promise<Release> {
  let kept = stored as Release;
  const { data, error } = await writeRow(newsIn(release, stored), (v) => db.from("releases").update(v as never).eq("id", stored.id).select().single());
  if (error) throw new Error(`Failed to save release: ${error.message}`);
  if (data) kept = data as Release;
  // Somebody has written about one nobody had: theirs, unless the notes desk has got there since.
  if (release.curator_note && stored.curator_note == null) {
    const words = { curator_note: release.curator_note, ...(release.mood ? { mood: release.mood } : {}), tags: [...new Set([...(stored.tags ?? []), ...(release.tags ?? [])])] };
    const { data, error } = await db.from("releases").update(words as never).eq("id", stored.id).is("curator_note", null).select();
    if (error) throw new Error(`Failed to save a note: ${error.message}`);
    kept = (data as Release[] | null)?.[0] ?? kept;
  }
  return kept;
}

/**
 * Put a record in the archive, or bring the one that is there up to date.
 *
 * Looked for by name first, whatever its capitals. The unique index on the
 * lower-case names is what makes it true: when two jobs bring the same new
 * record at once, the second is refused (23505) and updates the first's row.
 * It can't be an upsert, because PostgREST's on_conflict takes columns and the
 * index is on an expression.
 */
export async function saveRelease(release: AgentRelease, db: Db = supabaseAdmin()): Promise<Release> {
  const existing = await findExisting(db, release);
  if (existing) return update(db, existing, release);

  const { data, error } = await writeRow(rowFor(release), (v) => db.from("releases").insert(v as never).select().single());
  if (!error) return data as Release;

  if (error.code === "23505") {
    const raced = await findExisting(db, release);
    if (raced) return update(db, raced, release);
  }
  throw new Error(`Failed to save release: ${error.message}`);
}

export async function releaseExists(artist: string, title: string): Promise<boolean> {
  const db = supabaseAdmin();
  const { count, error } = await db
    .from("releases")
    .select("id", { count: "exact", head: true })
    .ilike("artist", literally(artist))
    .ilike("title", literally(title));

  if (error) return false;
  return (count ?? 0) > 0;
}

/**
 * Server-side search over the WHOLE Supabase archive (which grows daily and
 * can far exceed the 2000-release payload the homepage ships to the client).
 * Matches artist, title, genre or label — case-insensitive substring. Used by
 * /api/search so a query reaches beyond what's currently rendered.
 */
export async function searchReleases(q: string, limit = 60): Promise<Release[]> {
  // Nothing the filter's grammar gives a meaning to survives searchTerms: a
  // crafted "a),title.eq.pwned(" could otherwise add clauses of its own.
  const terms = searchTerms(q);
  if (!terms.length) return [];
  const safeLimit = clampLimit(limit, MAX_SEARCH_LIMIT) ?? MAX_SEARCH_LIMIT;
  let found = supabase.from("releases").select("*");
  // Each word somewhere, all of them present.
  for (const w of terms) found = found.or(`artist.ilike.%${w}%,title.ilike.%${w}%,genre.ilike.%${w}%`);
  const { data, error } = await found
    .order("release_date", { ascending: false })
    .limit(safeLimit);
  // Not the same as finding nothing: whoever asked has to be able to say so.
  if (error) throw new Error(`archive search: ${error.message}`);
  return ((data as Release[]) ?? []).map(told);
}
