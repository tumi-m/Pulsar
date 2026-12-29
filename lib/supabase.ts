import { createClient } from "@supabase/supabase-js";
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
const open = (key: string | undefined, auth?: { persistSession: boolean }) =>
  createClient(cleanUrl(), (key ?? "").trim(), {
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
      _supabase = open(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
    }
    return (_supabase as unknown as Record<string | symbol, unknown>)[prop];
  },
});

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
  return data ? told(data as Release) : null;
}

/** Its note as somebody would say it: a few were written with the date as the database has it. */
const told = (r: Release): Release => (r.curator_note && /\d{4}-\d\d-\d\d/.test(r.curator_note) ? { ...r, curator_note: plainDates(r.curator_note) } : r);

export async function getTodaysReleases(): Promise<Release[]> {
  const today = new Date().toISOString().split("T")[0];
  const yesterday = new Date(Date.now() - 86400000).toISOString().split("T")[0];

  const { data, error } = await supabase
    .from("releases")
    .select("*")
    .in("release_date", [today, yesterday])
    .order("created_at", { ascending: false });

  if (error) throw new Error(`Failed to fetch today's releases: ${error.message}`);
  return (data as Release[]) ?? [];
}


/**
 * Build the upsert payload for a release.
 *
 * The subtlety is what is DELIBERATELY OMITTED. PostgREST's upsert only writes
 * the columns present in the payload — `ON CONFLICT DO UPDATE SET col =
 * EXCLUDED.col` for those columns and no others — so leaving a key out means
 * "keep whatever is already stored".
 *
 * That matters because the notes desk (agent/notes.ts) writes about only so many
 * per run and then saves ALL of them. Writing `curator_note: null` and
 * `tags: []` for the unenriched majority wiped the curator notes and sonic
 * descriptors of every release enriched on a previous run — so enrichment
 * could never accumulate, and the descriptors the Selector now matches against
 * would be erased nightly for everything outside the newest slice.
 *
 * Enrichment fields are therefore written only when they carry something.
 * Factual fields (artwork, links, dates) are always written, because a fresh
 * value from the feed should win.
 */
export function upsertPayload(release: AgentRelease): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    artist: release.artist,
    title: release.title,
    type: release.type,
    artwork_url: release.artwork_url,
    release_date: release.release_date,
    genre: release.genre ?? null,
    spotify: release.spotify,
    apple_music: release.apple_music,
    tidal: release.tidal,
    soundcloud: release.soundcloud,
    youtube_music: release.youtube_music,
    boomplay: release.boomplay ?? null,
  };
  // Only overwrite enrichment when this run actually produced some.
  if (release.tags && release.tags.length > 0) payload.tags = release.tags;
  if (release.mood) payload.mood = release.mood;
  if (release.curator_note) payload.curator_note = release.curator_note;
  return payload;
}

type Db = ReturnType<typeof supabaseAdmin>;

interface Stored {
  id: string;
  artist?: string;
  title?: string;
  tags?: string[] | null;
  curator_note?: string | null;
}

/**
 * Columns this database hasn't got. One made before a column was added, and never
 * brought up to date (supabase/schema.sql), refused every record because of it:
 * the shop missed a night's releases for want of somewhere to put a Boomplay link.
 */
const absent = new Set<string>();

/** Write a row, leaving out whatever the table has no column for. */
async function writeRow(values: Record<string, unknown>, write: (v: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>) {
  for (;;) {
    const has = Object.fromEntries(Object.entries(values).filter(([k]) => !absent.has(k)));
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
 * that differs only in its capitals. A database from before 0003 has both kinds,
 * and the oldest can't be given a name the other already has. Errors read as "none".
 */
async function findExisting(db: Db, release: AgentRelease): Promise<Stored | null> {
  const { data, error } = await db
    .from("releases")
    .select("id,artist,title,tags,curator_note")
    .ilike("artist", literally(release.artist))
    .ilike("title", literally(release.title))
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) return null;
  // A star is "anything" to PostgREST and nothing can be done about it there:
  // "S**t" is found with every other S…t of theirs, and would be written over one.
  const same = (a: string | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();
  const rows = ((data as Stored[] | null) ?? []).filter((r) => same(r.artist, release.artist) && same(r.title, release.title));
  return rows.find((r) => r.artist === release.artist && r.title === release.title) ?? rows[0] ?? null;
}

/**
 * The feed has every record's genre for a tag and a mood guessed from it, and
 * brings the same records back every night. Written over what was there, they
 * undid the words and the mood somebody had listened for.
 */
function onTopOf(stored: Stored, release: AgentRelease): Record<string, unknown> {
  const payload = upsertPayload(release);
  if (Array.isArray(payload.tags) && stored.tags?.length) payload.tags = [...new Set([...stored.tags, ...(payload.tags as string[])])];
  if (stored.curator_note && !release.curator_note) delete payload.mood;
  return payload;
}

async function update(db: Db, stored: Stored, release: AgentRelease): Promise<Release> {
  const { data, error } = await writeRow(onTopOf(stored, release), (v) => db.from("releases").update(v).eq("id", stored.id).select().single());
  if (error) throw new Error(`Failed to save release: ${error.message}`);
  return data as Release;
}

/**
 * Insert a release, or update the row it duplicates.
 *
 * This used to finish with `.upsert(..., { onConflict: "artist,title" })`.
 * Migration 0003 replaced the plain (artist, title) unique constraint with a
 * unique EXPRESSION index on (lower(artist), lower(title)) — and Postgres can
 * only infer an ON CONFLICT target from an index whose columns match it
 * exactly. With the constraint gone, `ON CONFLICT (artist, title)` raises
 * 42P10 ("no unique or exclusion constraint matching the ON CONFLICT
 * specification") at plan time, whether or not any row conflicts. Every NEW
 * release failed to save; only updates to rows that already existed worked,
 * which is why the nightly run could report "found N, saved none" while the
 * site looked healthy.
 *
 * The case-insensitive lookup below was already the real dedupe, so the
 * write is now a plain insert. The lower() unique index stays as the backstop:
 * if a concurrent writer lands a case variant between our lookup and our
 * insert, Postgres raises 23505 and we update that row instead. This works
 * whether or not 0003 has been applied.
 */
export async function saveRelease(release: AgentRelease, db: Db = supabaseAdmin()): Promise<Release> {
  const existing = await findExisting(db, release);
  if (existing) return update(db, existing, release);

  const { data, error } = await writeRow(upsertPayload(release), (v) => db.from("releases").insert(v).select().single());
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
