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
import { collectionIntact, crateName, getCrates, getFavorites, replaceCollection, type Crate } from "./collection";
import { changesSince, mergeCollections, refusal, type Collection, type SyncBase } from "./sync-merge";
import { pack, unpack, type Packed } from "./wire";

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

/** A last push gets this long before signing out goes ahead without it. */
const PARTING_MS = 6_000;

/**
 * Signing out takes the collection off this browser: the next person to use it
 * isn't them. What the account hasn't got yet is kept here, out of sight, for
 * when they are back (lib/shelf).
 */
export async function signOut(): Promise<void> {
  if (!mayBeSignedIn()) return;
  try {
    const { auth } = await accounts();
    const user = (await auth.getSession()).data.session?.user?.id;
    if (user) await Promise.race([pushCollection(user), new Promise((r) => setTimeout(r, PARTING_MS))]);
    await auth.signOut();
    // Offline, the account library may keep the session, and then nobody has left.
    if (user && !(await auth.getSession()).data.session) {
      // Whether or not their collection ever got as far as being theirs here.
      (await import("./connect/store")).leaveServices();
      (await import("./shelf")).putAway(user);
    }
  } catch (err) {
    console.warn("[sync] signing out didn't finish:", err instanceof Error ? err.message : err);
  }
}

/**
 * Make sure of two things: that the one signed in is `user`, in whatever tab
 * they did it, and that the collection in this browser is theirs.
 */
export async function shelfFor(user: string): Promise<void> {
  const [client, shelf] = await Promise.all([accounts(), import("./shelf")]);
  await sureItIs(user, client);
  shelf.claimShelf(user);
}
async function sureItIs(user: string, client = loaded!.supabase): Promise<void> {
  const { data } = await client.auth.getSession();
  if (data.session?.user?.id !== user) throw new Error("somebody else is signed in");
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

const BASE_KEY = "pulsar_sync_base_v1"; // lib/shelf has it too
/** The server hands out this many rows at most, whatever is asked for. */
const PAGE = 1000;
/** Ids in one delete: they travel in the URL. */
const IDS = 80;
/** Records in one write, about a hundred kilobytes: a poor connection gets it there inside the limit (lib/supabase). */
const ROWS = 100;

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
  error: Failure | null;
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

interface Failure {
  message: string;
  /** Postgres's own, when it was Postgres that said no. */
  code?: string;
}

/** The database looked at what was sent and won't have it. Asking again won't change that. */
class Refused extends Error {
  constructor(message: string, readonly full: boolean) {
    super(message);
  }
}
/** It isn't there, or isn't theirs any more. */
class Denied extends Error {}

/** Only with the key of the one it is for: somebody else may have signed in since the last. */
async function sent(user: string, what: string, request: PromiseLike<{ error: Failure | null }>): Promise<void> {
  await sureItIs(user);
  const { error } = await request;
  if (!error) return;
  const code = error.code ?? "";
  const said = `${what}: ${error.message}`;
  if (/^(22|54|23502|23514)/.test(code)) throw new Refused(said, code.startsWith("54"));
  if (/^(42501|23503)$/.test(code)) throw new Denied(said);
  throw new Error(said);
}

/** What is in this browser, with no name longer than the server takes. */
const here = (): Collection => ({ favorites: getFavorites(), crates: getCrates().map((c) => ({ ...c, name: crateName(c.name) })) });

/** A record as it was kept: in full, before what can be worked out was left out (lib/wire). */
const kept = (r: Release | Packed): Release => ("spotify" in r && !("l" in r) ? (r as Release) : unpack(r as Packed));

/** What the server holds, and the latest time on any of it. Throws when it couldn't all be read. */
async function pull(user: string): Promise<Collection & { clock: number }> {
  const [favs, crateRows] = await Promise.all([
    every<{ release: Release; added_at: string }>((from, to) =>
      table("favorites")
        .select("release, added_at", { count: "exact" })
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
  let clock = favs.reduce((t, r) => Math.max(t, Date.parse(r.added_at) || 0), 0);
  for (const some of chunked(crates, IDS)) {
    const items = await every<{ crate_id: string; release: Release; added_at: string }>((from, to) =>
      table("crate_items")
        .select("crate_id, release, added_at", { count: "exact" })
        .in("crate_id", some.map((c) => c.id))
        .order("added_at", { ascending: false })
        .order("id")
        .range(from, to)
    );
    for (const i of items) {
      byId.get(i.crate_id)?.releases.push(kept(i.release));
      clock = Math.max(clock, Date.parse(i.added_at) || 0);
    }
  }
  return { favorites: favs.map((r) => kept(r.release)), crates, clock };
}

/**
 * Rows in the order they are shown. The server only knows order by time, and
 * a batch written together shares one, so each gets its own millisecond. And all
 * of them come after whatever is known to be there: a phone two minutes slow
 * filed what was just added underneath what was there before.
 * Six search links in Japanese are six kilobytes, and nothing the record doesn't say.
 */
const inOrder = (base: SyncBase, releases: readonly Release[], owner: Record<string, string>) => {
  const top = Math.max(Date.now(), (base.clock ?? 0) + releases.length);
  if (releases.length) base.clock = top;
  return releases.map((release, i) => ({ ...owner, release: pack(release), added_at: new Date(top - i).toISOString() }));
};

/** Send rows a hundred at a time, and find the ones the database won't have by halves. */
async function put<T>(user: string, name: string, rows: readonly T[], onConflict: string, land: (some: readonly T[]) => void, refuse: (some: readonly T[]) => void): Promise<void> {
  const part = async (some: readonly T[]): Promise<void> => {
    try {
      await sent(user, name, table(name).upsert(some, { onConflict }));
      land(some);
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      // A full account is full for every one of them.
      if (some.length === 1 || err.full) return refuse(some);
      const half = Math.ceil(some.length / 2);
      await part(some.slice(0, half));
      await part(some.slice(half));
    }
  };
  for (const some of chunked(rows, ROWS)) await part(some);
}

/** Send what changed here since `base`, noting each piece as it goes and as it lands. */
async function send(user: string, base: SyncBase): Promise<void> {
  const { favorites, crates } = changesSince(base, here());
  const land = (step: () => void) => {
    step();
    saveBase(base);
  };
  const refuse = (...keys: string[]) => land(() => (base.refused = [...new Set([...(base.refused ?? []), ...keys])]));
  type Row = { release: Pick<Release, "id"> };
  const idsOf = (rows: readonly Row[]) => rows.map((r) => r.release.id);

  if (favorites.add.length) land(() => (base.sending = [...new Set([...(base.sending ?? []), ...favorites.add.map((r) => r.id)])]));
  await put(
    user,
    "favorites",
    inOrder(base, favorites.add, { user_id: user }),
    "user_id,release_id",
    (some) => land(() => base.favorites.unshift(...idsOf(some))),
    (some) => refuse(...idsOf(some).map((id) => refusal(null, id)))
  );
  for (const some of chunked(favorites.remove, IDS)) {
    await sent(user, "favorites", table("favorites").delete().eq("user_id", user).in("release_id", some));
    const gone = new Set(some);
    land(() => (base.favorites = base.favorites.filter((id) => !gone.has(id))));
  }
  if (base.sending) land(() => delete base.sending);

  // One at a time, and each written down before it is asked for. An answer can
  // be lost when the crate was made, and asking again has to find that one.
  const fill = [...crates.fill];
  for (const { crate, id: asked } of crates.create) {
    const id = asked ?? crypto.randomUUID();
    const at = (): SyncBase["crates"][number] => base.crates.find((b) => b.id === id)!;
    if (!asked) land(() => base.crates.push({ id, local: crate.id, name: crate.name, releases: [], making: true }));
    try {
      await sent(user, "crates", table("crates").upsert({ id, user_id: user, name: crate.name }, { onConflict: "id" }));
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      refuse(refusal(crate.id));
      continue;
    }
    land(() => (delete at().making, (at().name = crate.name)));
    if (crate.releases.length) fill.push({ id, crate, add: crate.releases, remove: [], whole: true });
  }
  for (const { id, name } of crates.rename) {
    await sent(user, "crates", table("crates").update({ name }).eq("id", id).eq("user_id", user));
    land(() => (base.crates.find((b) => b.id === id)!.name = name));
  }
  for (const { id, crate, add, remove, whole } of fill) {
    const at = base.crates.find((b) => b.id === id)!;
    if (add.length) land(() => (at.sending = [...new Set([...(at.sending ?? []), ...add.map((r) => r.id)])]));
    const lost = new Set<string>();
    await put(user, "crate_items", inOrder(base, whole ? crate.releases : add, { crate_id: id }), "crate_id,release_id", () => {}, (some) => {
      idsOf(some).forEach((r) => lost.add(r));
      refuse(...idsOf(some).map((r) => refusal(crate.id, r)));
    });
    for (const some of chunked(remove, IDS)) await sent(user, "crate_items", table("crate_items").delete().eq("crate_id", id).in("release_id", some));
    land(() => {
      at.releases = crate.releases.map((r) => r.id).filter((r) => !lost.has(r));
      delete at.sending;
    });
  }
  // Last, so records that moved out of a crate are safe before it goes.
  for (const some of chunked(crates.remove, IDS)) {
    await sent(user, "crates", table("crates").delete().eq("user_id", user).in("id", some));
    const gone = new Set(some);
    land(() => (base.crates = base.crates.filter((b) => !gone.has(b.id))));
  }
}

// ── What to say about it ───────────────────────────────────────────

export interface SyncStatus {
  /** `failed`: the last try didn't get through, and there will be another. */
  state: "waiting" | "done" | "failed";
  /** Records and crates the account won't take. They are still here. */
  refused: number;
}
let status: SyncStatus = { state: "waiting", refused: 0 };
const hearing = new Set<() => void>();
const tell = (next: SyncStatus) => {
  if (next.state === status.state && next.refused === status.refused) return;
  status = next;
  hearing.forEach((fn) => fn());
};
export const syncStatus = (): SyncStatus => status;
export function onSyncStatus(fn: () => void): () => void {
  hearing.add(fn);
  return () => void hearing.delete(fn);
}

const quietly = async (what: string, user: string, work: () => Promise<void>): Promise<boolean> => {
  try {
    await work();
    tell({ state: "done", refused: readBase(user)?.refused?.length ?? 0 });
    return true;
  } catch (err) {
    console.warn(`[sync] ${what} didn't finish; this device keeps its copy:`, err instanceof Error ? err.message : err);
    tell({ ...status, state: "failed" });
    return false;
  }
};

async function both(user: string): Promise<void> {
  const remote = await pull(user);
  // Asked with somebody else's key, every table looks empty, and that would
  // read as "everything was deleted".
  await shelfFor(user);
  // Read after the wait, so a record saved meanwhile is part of the merge.
  const known = readBase(user);
  const local = here();
  const { favorites, crates, base } = mergeCollections(local, remote, known);
  if (JSON.stringify({ favorites, crates }) !== JSON.stringify(local) && !replaceCollection(favorites, crates))
    throw new Error("this browser's storage is full");
  const next = { user, ...base, clock: Math.max(remote.clock, known?.clock ?? 0) };
  saveBase(next);
  await send(user, next);
}

/** Pull, merge, and send back what the server lacks. False when it couldn't. */
export async function syncCollection(user: string): Promise<boolean> {
  if (!syncConfigured()) return false;
  return alone(() => quietly("sync", user, async () => (await shelfFor(user), await both(user))));
}

/** Send what changed on this device. Pulls first if this device never has. */
export async function pushCollection(user: string): Promise<boolean> {
  if (!syncConfigured()) return false;
  return alone(() =>
    quietly("push", user, async () => {
      await shelfFor(user);
      const base = readBase(user);
      // An order can only be written over what is there now.
      if (!base || changesSince(base, here()).crates.fill.some((f) => f.whole)) return both(user);
      return send(user, base).catch((err) => {
        // A crate that has gone from the server since, say: look again, and merge.
        if (err instanceof Denied) return both(user);
        throw err;
      });
    })
  );
}
