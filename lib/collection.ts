/**
 * Pulsar — Collection
 *
 * localStorage store for the floating dock:
 *  • Favorites — a single "loved" list that just adds on.
 *  • Crates — MANY named crates (like playlists). A release can live in
 *    several crates; each is its own list you can build, browse and export.
 *
 * Backward-compatible shims (getPlaylist/inPlaylist/togglePlaylist/…) keep the
 * older single-playlist callers working — they operate across all crates, or
 * on the first ("active") crate.
 */

import type { Release } from "./types";
import { emit, request } from "./events";

const FAV_KEY = "pulsar_favorites_v1";
const PLAY_KEY = "pulsar_playlist_v1"; // legacy single playlist (migrated once)
const CRATES_KEY = "pulsar_crates_v2";

export interface Crate {
  id: string;
  name: string;
  releases: Release[];
}

function read(key: string): Release[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/** True when the write landed — the quest signals below only report real saves. */
function write(key: string, list: Release[]): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(list));
    window.dispatchEvent(new CustomEvent("pulsar-collection-change"));
    return true;
  } catch {
    return notKept();
  }
}

/** Never "Added to My Crate" about something that wasn't. */
function notKept(): false {
  request("pulsar-toast", "That couldn’t be kept: this browser has no room left for it, or won’t let sites keep anything.");
  return false;
}

/**
 * Another tab has changed something. Unheard, a heart that was empty here and
 * full there took the record out of the favourites when it was pressed.
 * Marked, so that only the tab it was done in sends it on (SyncBridge).
 */
export const ELSEWHERE = "elsewhere";
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key === null || e.key === FAV_KEY || e.key === CRATES_KEY) window.dispatchEvent(new CustomEvent("pulsar-collection-change", { detail: ELSEWHERE }));
  });

// ── Favorites (single list) ──────────────────────────────────────
export const getFavorites = () => read(FAV_KEY);

export function isFavorite(id: string): boolean {
  return read(FAV_KEY).some((r) => r.id === id);
}

export function toggleFavorite(release: Release): boolean {
  const list = read(FAV_KEY);
  const idx = list.findIndex((r) => r.id === release.id);
  if (idx >= 0) {
    list.splice(idx, 1);
    return !write(FAV_KEY, list);
  }
  list.unshift(release);
  // The listener's own act, so the quest engine hears it. Every favourite
  // added anywhere comes through here; the sync writes storage directly and,
  // rightly, doesn't.
  if (!write(FAV_KEY, list)) return false;
  emit("pulsar-favorited", release);
  return true;
}

/** Take a record out of the favorites. The answer puts it back in its place. */
export function removeFavorite(releaseId: string): Undo {
  const list = read(FAV_KEY);
  const at = list.findIndex((r) => r.id === releaseId);
  if (at < 0) return () => {};
  const [gone] = list.splice(at, 1);
  write(FAV_KEY, list);
  return () => {
    const now = read(FAV_KEY);
    if (now.some((r) => r.id === releaseId)) return;
    now.splice(at, 0, gone);
    write(FAV_KEY, now);
  };
}

// ── Crates (many named lists) ────────────────────────────────────
/** As long as a crate's name may be, here and in the database. */
const NAME_MOST = 200;
export const crateName = (s: string): string => (s.length <= NAME_MOST ? s : [...s].slice(0, NAME_MOST / 2).join("").trim());

let idSeq = 0;
function newId(): string {
  idSeq += 1;
  return `crate-${Date.now().toString(36)}-${idSeq.toString(36)}`;
}

function readCrates(): Crate[] {
  try {
    const raw = localStorage.getItem(CRATES_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr as Crate[];
      // An explicitly-invalid value (not an array) falls through to migration;
      // an EMPTY array is returned as-is — it means the user deleted their
      // crates, and re-running the legacy migration would resurrect them.
    } else {
      // No v2 key at all: first run — migrate the legacy single playlist into
      // a default crate and PERSIST it so this runs exactly once.
      const legacy = read(PLAY_KEY);
      const migrated: Crate[] = [{ id: "default", name: "My Crate", releases: legacy }];
      try {
        localStorage.setItem(CRATES_KEY, JSON.stringify(migrated));
      } catch {
        /* storage full/blocked — migration stays in-memory, harmless */
      }
      return migrated;
    }
  } catch {
    /* fall through to default */
  }
  // Unparsable v2 value: don't resurrect legacy data over a corrupted real
  // crate list — return the default crate and let the next write repair it.
  return [{ id: "default", name: "My Crate", releases: [] }];
}

function writeCrates(crates: Crate[]): boolean {
  try {
    localStorage.setItem(CRATES_KEY, JSON.stringify(crates));
    window.dispatchEvent(new CustomEvent("pulsar-collection-change"));
    return true;
  } catch {
    return notKept();
  }
}

export function getCrates(): Crate[] {
  return readCrates();
}

/**
 * No two crates share a name. A crate's name is how an export finds the
 * playlist it made last time: with two "Crate 3"s, exporting the second one
 * replaced the first one's songs on the listener's account.
 */
function freeName(want: string, crates: readonly Crate[]): string {
  const taken = new Set(crates.map((c) => c.name.toLowerCase()));
  let free = want;
  for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${want} ${n}`;
  return free;
}

/** An empty crate. Without a name it takes the next number going. */
export function createCrate(name = ""): Crate {
  const crates = readCrates();
  const taken = new Set(crates.map((c) => c.name.toLowerCase()));
  let n = crates.length + 1;
  while (taken.has(`crate ${n}`)) n++;
  const crate: Crate = { id: newId(), name: freeName(crateName(name.trim()) || `Crate ${n}`, crates), releases: [] };
  crates.push(crate);
  writeCrates(crates);
  return crate;
}

export function renameCrate(id: string, name: string): void {
  const crates = readCrates();
  const c = crates.find((x) => x.id === id);
  const want = crateName((name || "").trim());
  if (c && want && want !== c.name) {
    c.name = freeName(want, crates.filter((x) => x !== c));
    writeCrates(crates);
  }
}

/** Puts back what was taken away. */
export type Undo = () => void;

/** Delete a crate. The answer puts it back where it was. */
export function deleteCrate(id: string): Undo {
  const before = readCrates();
  const at = before.findIndex((c) => c.id === id);
  const crates = before.filter((c) => c.id !== id);
  writeCrates(crates.length ? crates : [{ id: "default", name: "My Crate", releases: [] }]);
  return () => {
    const now = readCrates();
    if (at < 0 || now.some((c) => c.id === id)) return;
    // The empty stand-in made when the last crate went steps aside again.
    const rest = crates.length ? now : now.filter((c) => c.id !== "default" || c.releases.length);
    rest.splice(at, 0, { ...before[at], name: freeName(before[at].name, rest) });
    writeCrates(rest);
  };
}

/**
 * Take back a crate that was made for them out of `made`. What they have put in
 * it since is theirs, and stays, in the crate: the answer is how many that is.
 */
export function takeBackCrate(id: string, made: readonly Release[]): number {
  const crates = readCrates();
  const crate = crates.find((c) => c.id === id);
  if (!crate) return 0;
  const given = new Set(made.map((r) => r.id));
  const theirs = crate.releases.filter((r) => !given.has(r.id));
  if (!theirs.length) deleteCrate(id);
  else {
    crate.releases = theirs;
    writeCrates(crates);
  }
  return theirs.length;
}

export function inCrate(crateId: string, releaseId: string): boolean {
  return readCrates().find((c) => c.id === crateId)?.releases.some((r) => r.id === releaseId) ?? false;
}

const LAST_KEY = "pulsar_last_crate";

/**
 * Where a record goes when nobody says: the crate the last one went into, or the
 * first. Having none at all is a legitimate state (a sync can leave them so),
 * and then there is one.
 */
export function openCrate(): Crate {
  const crates = readCrates();
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST_KEY);
  } catch {}
  return crates.find((c) => c.id === last) ?? crates[0] ?? createCrate("My Crate");
}

/** Is this release saved in ANY crate? (drives the tile "in crate" indicator) */
export function inAnyCrate(releaseId: string): boolean {
  return readCrates().some((c) => c.releases.some((r) => r.id === releaseId));
}

/** Which crates contain this release. */
export function cratesWith(releaseId: string): string[] {
  return readCrates().filter((c) => c.releases.some((r) => r.id === releaseId)).map((c) => c.id);
}

export function toggleInCrate(crateId: string, release: Release): boolean {
  const crates = readCrates();
  const crate = crates.find((c) => c.id === crateId);
  if (!crate) return false;
  const idx = crate.releases.findIndex((r) => r.id === release.id);
  if (idx >= 0) {
    crate.releases.splice(idx, 1);
    return !writeCrates(crates);
  }
  crate.releases.unshift(release);
  // Every user-initiated crate add funnels through here — the picker, a new
  // crate's first record, the one-tap add and the Selector's "crate all" (via
  // togglePlaylist) — so this is the one place it's announced, once per add.
  // The sync (lib/sync-merge → SyncBridge) bypasses it on purpose:
  // records arriving from another device aren't the listener acting now.
  if (!writeCrates(crates)) return false;
  emit("pulsar-crate-added", release);
  try {
    localStorage.setItem(LAST_KEY, crateId);
  } catch {}
  return true;
}

/**
 * Bring a playlist in as a crate, in its own order. A crate that already has
 * the name takes what it lacks, so doing it twice doesn't make two. No
 * "added to crate" is announced: nobody picked these records one by one.
 * `added` is null when it couldn't be kept.
 */
export function importCrate(name: string, releases: readonly Release[]): { crate: Crate; added: number | null } {
  const crates = readCrates();
  const label = crateName((name || "").trim()) || "New Crate";
  let crate = crates.find((c) => c.name.toLowerCase() === label.toLowerCase());
  if (!crate) crates.push((crate = { id: newId(), name: label, releases: [] }));
  const have = new Set(crate.releases.map((r) => r.id));
  const fresh = releases.filter((r) => !have.has(r.id) && have.add(r.id));
  crate.releases.push(...fresh);
  return { crate, added: writeCrates(crates) ? fresh.length : null };
}

/** A new crate with these in it, in this order. A name that is taken gets a number after it. */
export function newCrate(name: string, releases: readonly Release[]): Crate {
  const crates = readCrates();
  const free = freeName((name || "").trim().slice(0, 60) || "New Crate", crates);
  const seen = new Set<string>();
  const crate: Crate = { id: newId(), name: free, releases: releases.filter((r) => !seen.has(r.id) && seen.add(r.id)) };
  writeCrates([...crates, crate]);
  return crate;
}

/** Take a record out of a crate. The answer puts it back in its place. */
export function removeFromCrate(crateId: string, releaseId: string): Undo {
  const crates = readCrates();
  const crate = crates.find((c) => c.id === crateId);
  const at = crate?.releases.findIndex((r) => r.id === releaseId) ?? -1;
  if (!crate || at < 0) return () => {};
  const [gone] = crate.releases.splice(at, 1);
  writeCrates(crates);
  return () => {
    const now = readCrates();
    const back = now.find((c) => c.id === crateId);
    if (!back || back.releases.some((r) => r.id === releaseId)) return;
    back.releases.splice(at, 0, gone);
    writeCrates(now);
  };
}

/** Put a crate in this order. Anything in it that isn't named goes last, as it was. The answer puts the old order back. */
export function arrangeCrate(crateId: string, ids: readonly string[]): Undo {
  const crates = readCrates();
  const crate = crates.find((c) => c.id === crateId);
  if (!crate) return () => {};
  const before = crate.releases.map((r) => r.id);
  const place = new Map(ids.map((id, i) => [id, i]));
  const at = (id: string) => place.get(id) ?? ids.length;
  const releases = [...crate.releases].sort((a, b) => at(a.id) - at(b.id));
  if (releases.every((r, i) => r.id === before[i])) return () => {};
  crate.releases = releases;
  writeCrates(crates);
  return () => void arrangeCrate(crateId, before);
}

// ── Backward-compatible playlist shims ───────────────────────────
/** All releases across every crate (deduped) — used by the recommender. */
export function getPlaylist(): Release[] {
  const seen = new Set<string>();
  const out: Release[] = [];
  for (const c of readCrates()) {
    for (const r of c.releases) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        out.push(r);
      }
    }
  }
  return out;
}

export const inPlaylist = (id: string) => inAnyCrate(id);

/**
 * One tap, on a key that is lit when the record is in any crate: so it comes
 * out of whichever it is in, and otherwise goes in the one they are filling.
 */
export function togglePlaylist(release: Release): boolean {
  if (!inAnyCrate(release.id)) return toggleInCrate(openCrate().id, release);
  removeFromPlaylist(release.id);
  return inAnyCrate(release.id);
}

/** Remove a release from every crate. The answer puts it back in each, in its place. */
export function removeFromPlaylist(id: string): Undo {
  const undo = cratesWith(id).map((crate) => removeFromCrate(crate, id));
  return () => undo.forEach((back) => back());
}

/** Put a whole synced collection in place, saying so once. Never announces a favourite or an add. */
export function replaceCollection(favorites: Release[], crates: Crate[]): boolean {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(favorites));
    localStorage.setItem(CRATES_KEY, JSON.stringify(crates));
    window.dispatchEvent(new CustomEvent("pulsar-collection-change"));
    return true;
  } catch {
    return false;
  }
}

/**
 * Are both lists really there? A missing or unreadable one reads as empty
 * everywhere else, which is right for showing it and wrong for syncing it: an
 * empty list says "the listener removed everything".
 */
export function collectionIntact(): boolean {
  try {
    return [FAV_KEY, CRATES_KEY].every((k) => Array.isArray(JSON.parse(localStorage.getItem(k) ?? "null")));
  } catch {
    return false;
  }
}
