"use client";

/**
 * Pulsar — Collection Sync
 *
 * Cross-device mirror of the localStorage collection (crates + favorites).
 *
 * Design: localStorage remains the OFFLINE-FIRST source of truth — the UI
 * reads/writes it exactly as before (lib/collection.ts). When a user is
 * signed in, this module sends every change up to Supabase and brings other
 * devices' changes down (on sign-in, and on coming back to the tab), so the
 * collection follows them. Nothing breaks when signed out or offline.
 *
 * Auth is Supabase magic-link (email) — no password, no OAuth app to
 * configure. A user only ever sees their own rows (RLS in schema.sql).
 */

import type { Release } from "./types";
import { collectionIntact, getCrates, getFavorites, replaceCollection, type Crate } from "./collection";
import { changesSince, mergeCollections, type Collection, type SyncBase } from "./sync-merge";

/** Is the sync layer configured (Supabase present + auth available)? */
export function syncConfigured(): boolean {
  return Boolean(
    typeof window !== "undefined" &&
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

// ── The account client, only for people with an account ────────────
//
// It is sixty kilobytes, compressed, and it used to ride in every page's
// first load for the few visitors who have signed in. Now it is fetched for
// someone who has a session here, is coming back from the link in their
// email, or asks to sign in.

type Accounts = typeof import("./supabase");
let loaded: Accounts | null = null;
const accounts = async (): Promise<Accounts["supabase"]> => (loaded ??= await import("./supabase")).supabase;

/** A session kept in this browser, or one arriving in the address from a magic link. */
export function mayBeSignedIn(): boolean {
  if (!syncConfigured()) return false;
  if (loaded) return true;
  if (/[#&](access_token|error_description)=/.test(window.location.hash)) return true;
  try {
    return Object.keys(localStorage).some((k) => /^sb-.+-auth-token/.test(k));
  } catch {
    return false; // no storage, no session kept
  }
}

/**
 * Currently signed-in user id, or null. From the session this browser holds:
 * asking the server each time cost a request per counted play, and answered
 * "signed out" whenever the connection dropped. Row security checks the token
 * on every write either way.
 */
export async function currentUserId(): Promise<string | null> {
  if (!mayBeSignedIn()) return null;
  try {
    const { data } = await (await accounts()).auth.getSession();
    return data?.session?.user?.id ?? null;
  } catch {
    return null;
  }
}

/** Those waiting to hear who signs in, until there is a client to ask. */
const waiting = new Set<() => void>();
const tellWaiting = () => [...waiting].forEach((listen) => listen());

/** Send a magic-link email. Returns true if the request was accepted. */
export async function signInWithEmail(email: string): Promise<boolean> {
  if (!syncConfigured()) return false;
  try {
    const client = await accounts();
    // The link may be opened in another tab; this one hears of it through the client.
    tellWaiting();
    const { error } = await client.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin },
    });
    return !error;
  } catch {
    return false;
  }
}

export async function signOut(): Promise<void> {
  if (!mayBeSignedIn()) return;
  try {
    await (await accounts()).auth.signOut();
  } catch {
    /* noop */
  }
}

/** Listen for auth state changes; returns an unsubscribe fn. */
export function onAuthChange(fn: (userId: string | null) => void): () => void {
  if (!syncConfigured()) return () => {};
  let gone = false;
  let off = () => {};
  const listen = () => {
    waiting.delete(listen);
    accounts()
      .then((client) => {
        if (gone) return;
        const { data } = client.auth.onAuthStateChange((_event, session) => fn(session?.user?.id ?? null));
        off = () => data.subscription.unsubscribe();
      })
      .catch(() => {
        if (!gone) waiting.add(listen); // no connection: the next chance tries again
      });
  };
  // Signed in from another tab, or back on a connection after the client
  // couldn't be fetched.
  const maybe = () => {
    if (waiting.has(listen) && mayBeSignedIn()) listen();
  };
  if (mayBeSignedIn()) listen();
  else waiting.add(listen);
  window.addEventListener("storage", maybe);
  window.addEventListener("online", maybe);
  return () => {
    gone = true;
    waiting.delete(listen);
    window.removeEventListener("storage", maybe);
    window.removeEventListener("online", maybe);
    off();
  };
}

// ── The collection, both ways ──────────────────────────────────────
//
// The rules live in lib/sync-merge.ts. In short: this device keeps the BASE,
// what the server held when it last looked, so a record missing from one side
// can be told apart as removed or not yet added. Nothing is ever sent before
// a pull has succeeded, because a push without one can't tell an empty device
// from a listener who deleted everything.

/**
 * The client-side `supabase` proxy carries no generated Database generic, so
 * `.from("favorites").insert(...)` resolves to a `never` payload. The table
 * shapes are defined by schema.sql, not codegen, so we cast the builder once
 * here rather than fight phantom types. (Server-side saves go through
 * supabaseAdmin() which compiles cleanly.)
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const table = (name: string) => loaded!.supabase.from(name) as any;

const BASE_KEY = "pulsar_sync_base_v1";
/** The server hands out this many rows at most, whatever is asked for. */
const PAGE = 1000;
/** Ids in one delete: they travel in the URL. */
const IDS = 80;
const ROWS = 400;

function readBase(user: string): SyncBase | null {
  try {
    const b = JSON.parse(localStorage.getItem(BASE_KEY) ?? "null") as SyncBase | null;
    if (!b || b.user !== user || !Array.isArray(b.favorites) || !Array.isArray(b.crates)) return null;
    // Without the lists it was made from, it would read as "everything was deleted".
    return collectionIntact() ? b : null;
  } catch {
    return null;
  }
}

function saveBase(base: SyncBase): void {
  try {
    localStorage.setItem(BASE_KEY, JSON.stringify(base));
  } catch {
    /* storage full: the next sync starts from the older base, or a union */
  }
}

/** One sync at a time, across tabs too: they share the base. */
let queue: Promise<unknown> = Promise.resolve();
function alone<T>(work: () => Promise<T>): Promise<T> {
  const run = () =>
    typeof navigator !== "undefined" && navigator.locks
      ? (navigator.locks.request("pulsar-sync", work) as Promise<T>)
      : work();
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}

/** Split a list into fixed-size batches (Supabase payload safety). */
function chunked<T>(arr: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

interface Answer<T> {
  data: T[] | null;
  error: { message: string } | null;
  count?: number | null;
}

/**
 * Every row of a query. The client reports failure in the answer, never by
 * throwing, and stops at a page: both used to read as "nothing there".
 */
async function every<T>(page: (from: number, to: number) => PromiseLike<Answer<T>>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error, count } = await page(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error(error.message);
    if (!data) throw new Error("no answer");
    rows.push(...data);
    if (!data.length || (typeof count === "number" && rows.length >= count)) return rows;
  }
}

async function sent(what: string, request: PromiseLike<{ error: { message: string } | null }>): Promise<void> {
  const { error } = await request;
  if (error) throw new Error(`${what}: ${error.message}`);
}

/** What the server holds. Throws when it couldn't all be read. */
async function pull(user: string): Promise<Collection> {
  const [favs, crateRows] = await Promise.all([
    every<{ release: Release }>((from, to) =>
      table("favorites")
        .select("release", { count: "exact" })
        .eq("user_id", user)
        .order("added_at", { ascending: false })
        .order("id")
        .range(from, to)
    ),
    every<{ id: string; name: string }>((from, to) =>
      table("crates")
        .select("id, name", { count: "exact" })
        .eq("user_id", user)
        .order("created_at", { ascending: true })
        .order("id")
        .range(from, to)
    ),
  ]);
  const crates: Crate[] = crateRows.map((c) => ({ id: c.id, name: c.name, releases: [] }));
  const byId = new Map(crates.map((c) => [c.id, c]));
  for (const some of chunked(crates, IDS)) {
    const items = await every<{ crate_id: string; release: Release }>((from, to) =>
      table("crate_items")
        .select("crate_id, release", { count: "exact" })
        .in("crate_id", some.map((c) => c.id))
        .order("added_at", { ascending: false })
        .order("id")
        .range(from, to)
    );
    for (const i of items) byId.get(i.crate_id)?.releases.push(i.release);
  }
  return { favorites: favs.map((r) => r.release), crates };
}

/**
 * Rows in the order they are shown. The server only knows order by time, and
 * a batch written together shares one, so each gets its own millisecond.
 */
const inOrder = (releases: readonly Release[], owner: Record<string, string>) => {
  const now = Date.now();
  return releases.map((release, i) => ({ ...owner, release, added_at: new Date(now - i).toISOString() }));
};

/** Send what changed here since `base`, noting each piece as it lands. */
async function send(user: string, base: SyncBase): Promise<void> {
  const local = { favorites: getFavorites(), crates: getCrates() };
  const { favorites, crates } = changesSince(base, local);
  const land = (step: () => void) => {
    step();
    saveBase(base);
  };

  for (const some of chunked(inOrder(favorites.add, { user_id: user }), ROWS)) {
    await sent("favorites", table("favorites").upsert(some, { onConflict: "user_id,release_id" })); // needs migration 0004
    land(() => base.favorites.unshift(...some.map((r) => r.release.id)));
  }
  for (const some of chunked(favorites.remove, IDS)) {
    await sent("favorites", table("favorites").delete().eq("user_id", user).in("release_id", some));
    const gone = new Set(some);
    land(() => (base.favorites = base.favorites.filter((id) => !gone.has(id))));
  }

  // One at a time, so each new crate is known by its own id even when two
  // share a name. The server makes the id: ours isn't a uuid.
  const fill = [...crates.fill];
  for (const crate of crates.create) {
    const { data, error } = (await table("crates")
      .insert({ user_id: user, name: crate.name })
      .select("id")
      .single()) as { data: { id: string } | null; error: { message: string } | null };
    if (error || !data) throw new Error(`crates: ${error?.message ?? "no id"}`);
    land(() => base.crates.push({ id: data.id, local: crate.id, name: crate.name, releases: [] }));
    if (crate.releases.length) fill.push({ id: data.id, crate, remove: [] });
  }
  for (const { id, name } of crates.rename) {
    await sent("crates", table("crates").update({ name }).eq("id", id).eq("user_id", user));
    land(() => (base.crates.find((b) => b.id === id)!.name = name));
  }
  for (const { id, crate, remove } of fill) {
    for (const some of chunked(inOrder(crate.releases, { crate_id: id }), ROWS))
      await sent("crate_items", table("crate_items").upsert(some, { onConflict: "crate_id,release_id" })); // 0004 again
    for (const some of chunked(remove, IDS))
      await sent("crate_items", table("crate_items").delete().eq("crate_id", id).in("release_id", some));
    land(() => (base.crates.find((b) => b.id === id)!.releases = crate.releases.map((r) => r.id)));
  }
  // Last, so records that moved out of a crate are safe before it goes.
  for (const some of chunked(crates.remove, IDS)) {
    await sent("crates", table("crates").delete().eq("user_id", user).in("id", some));
    const gone = new Set(some);
    land(() => (base.crates = base.crates.filter((b) => !gone.has(b.id))));
  }
}

const quietly = async (what: string, work: () => Promise<void>): Promise<boolean> => {
  try {
    await work();
    return true;
  } catch (err) {
    console.warn(`[sync] ${what} didn't finish; this device keeps its copy:`, err instanceof Error ? err.message : err);
    return false;
  }
};

async function both(user: string): Promise<void> {
  const remote = await pull(user);
  // Read after the wait, so a record saved meanwhile is part of the merge.
  const known = readBase(user);
  const local = { favorites: getFavorites(), crates: getCrates() };
  const { favorites, crates, base } = mergeCollections(local, remote, known);
  if (JSON.stringify({ favorites, crates }) !== JSON.stringify(local) && !replaceCollection(favorites, crates))
    throw new Error("this browser's storage is full");
  const next = { user, ...base };
  saveBase(next);
  await send(user, next);
}

/** Pull, merge, and send back what the server lacks. False when it couldn't. */
export async function syncCollection(user: string): Promise<boolean> {
  if (!syncConfigured()) return false;
  return alone(() => quietly("sync", async () => void (await accounts(), await both(user))));
}

/** Send what changed on this device. Pulls first if this device never has. */
export async function pushCollection(user: string): Promise<boolean> {
  if (!syncConfigured()) return false;
  return alone(() =>
    quietly("push", async () => {
      await accounts();
      const base = readBase(user);
      return base ? send(user, base) : both(user);
    })
  );
}

/** Record a listen for the taste/daily-mix history (best-effort). */
export async function recordListen(userId: string, release: Release): Promise<void> {
  if (!syncConfigured()) return;
  try {
    await accounts();
    await table("listen_history").insert({ user_id: userId, release });
  } catch {
    /* non-fatal */
  }
}
