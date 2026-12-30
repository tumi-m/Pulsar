/**
 * Pulsar — two copies of a collection, made into one.
 *
 * With only two copies there is no telling "added over there" from "removed
 * over here", so the choice is between losing records and bringing back ones
 * the listener took out. A third thing settles it: the BASE, what the server
 * held the last time this device looked. An item one side lacks is a removal
 * if it was in the base, and an addition if it wasn't.
 *
 * Without a base (a first sign-in on this device, or another listener's) the
 * answer is a plain union, and nothing is ever lost.
 *
 * Pure: no storage, no network. lib/sync.ts does those.
 */

import type { Crate } from "./collection";
import type { Release } from "./types";

/** A crate as the server had it, and which crate on this device it is. */
export interface BaseCrate {
  /** The server's id for it. */
  id: string;
  /** This device's id for it; null means it is to be taken off the server. */
  local: string | null;
  name: string;
  /** Record ids, in order. */
  releases: string[];
  /**
   * Asked for, and the answer hasn't come. The id is ours and is written down
   * before asking, so that asking again can't make a second one.
   */
  making?: true;
}

/** What the server held when this device last heard. */
export interface SyncBase {
  user: string;
  favorites: string[];
  crates: BaseCrate[];
}

export interface Collection {
  favorites: Release[];
  crates: Crate[];
}

/** One of each record, and none without an id: the server can hold neither. */
const once = (list: readonly Release[]) => {
  const seen = new Set<string>();
  return list.filter((r) => typeof r?.id === "string" && r.id !== "" && !seen.has(r.id) && seen.add(r.id));
};
const ids = (list: readonly Release[]) => list.map((r) => r.id);
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const named = (s: string) => s.trim().toLowerCase();

/**
 * One list from two. When only one side has changed, that side is the answer,
 * order and all; when both have, this device's order comes first.
 */
function mergeList(mine: readonly Release[], theirs: readonly Release[], base?: readonly string[]): Release[] {
  const local = once(mine);
  const remote = once(theirs);
  if (base && same(ids(local), base)) return remote;
  if (base && same(ids(remote), base)) return local;
  const was = new Set(base);
  const there = new Set(ids(remote));
  const here = new Set(ids(local));
  return [
    ...local.filter((r) => there.has(r.id) || !was.has(r.id)),
    ...remote.filter((r) => !here.has(r.id) && !was.has(r.id)),
  ];
}

/**
 * The merged collection, and the server's half of it as the next base.
 * What is still to be sent is then the difference between the two.
 */
export function mergeCollections(
  local: Collection,
  remote: Collection,
  base: SyncBase | null = null
): Collection & { base: Omit<SyncBase, "user"> } {
  const favorites = mergeList(local.favorites, remote.favorites, base?.favorites);

  const crates: Crate[] = [];
  const links: BaseCrate[] = [];
  const placed = new Map<string, Crate>(); // a crate here → its merged copy
  const place = (c: Crate, name: string, releases: Release[]) => {
    const merged = { ...c, name, releases };
    placed.set(c.id, merged);
    return merged;
  };
  const known = new Map((base?.crates ?? []).filter((b) => b.local).map((b) => [b.id, b]));
  const linkedHere = new Set([...known.values()].map((b) => b.local));
  const arrived: Crate[] = [];

  for (const r of remote.crates) {
    const was = known.get(r.id);
    const link: BaseCrate = { id: r.id, local: null, name: r.name, releases: ids(r.releases) };
    links.push(link);

    if (was) {
      const here = local.crates.find((c) => c.id === was.local);
      if (here) {
        // A name changed here is the newer wish; otherwise theirs stands.
        const name = here.name !== was.name ? here.name : r.name;
        place(here, name, mergeList(here.releases, r.releases, was.releases));
        link.local = here.id;
        continue;
      }
      // Deleted here. It stays deleted unless someone has added to it since.
      const before = new Set(was.releases);
      if (!r.releases.some((x) => !before.has(x.id))) continue;
      arrived.push({ id: r.id, name: r.name, releases: [...r.releases] });
      link.local = r.id;
      continue;
    }

    // Never met: a crate here by the same name is the same crate.
    const twin = local.crates.find((c) => !linkedHere.has(c.id) && !placed.has(c.id) && named(c.name) === named(r.name));
    if (twin) {
      place(twin, twin.name, mergeList(twin.releases, r.releases));
      link.local = twin.id;
      continue;
    }
    // The server can hold one crate twice (two tabs signing in at once used to
    // do it). The copies become one, and the spare is left to be taken off.
    const double = [...placed.values(), ...arrived].find((c) => named(c.name) === named(r.name));
    if (double) {
      double.releases = mergeList(double.releases, r.releases);
      continue;
    }
    arrived.push({ id: r.id, name: r.name, releases: [...r.releases] });
    link.local = r.id;
  }

  const onServer = new Set(remote.crates.map((c) => c.id));
  for (const c of local.crates) {
    const merged = placed.get(c.id);
    if (merged) {
      crates.push(merged);
      continue;
    }
    const was = [...known.values()].find((b) => b.local === c.id);
    // Asked for once and not there: it is asked for again, by the same id.
    if (was?.making && !onServer.has(was.id)) links.push(was);
    else if (was && !onServer.has(was.id)) {
      // Deleted on another device. Records added here since are a reason to keep it.
      const before = new Set(was.releases);
      if (!c.releases.some((x) => !before.has(x.id))) continue;
    }
    // The empty crate every new device starts with isn't one the listener made.
    if (c.id === "default" && !was && !c.releases.length && remote.crates.length) continue;
    crates.push({ ...c, releases: [...c.releases] });
  }
  crates.push(...arrived);

  return { favorites, crates, base: { favorites: ids(remote.favorites), crates: links } };
}

/** What has to be sent so the server matches this device. */
export interface Changes {
  favorites: { add: Release[]; remove: string[] };
  crates: {
    /** On this device only: to be made there. With an id if it has been asked for before. */
    create: { crate: Crate; id?: string }[];
    rename: { id: string; name: string }[];
    /** Whole crates whose records or order changed. */
    fill: { id: string; crate: Crate; remove: string[] }[];
    /** Server ids. */
    remove: string[];
  };
}

export function changesSince(base: Omit<SyncBase, "user">, local: Collection): Changes {
  const favorites = once(local.favorites);
  const favHere = new Set(ids(favorites));
  const favThere = new Set(base.favorites);
  const out: Changes = {
    favorites: {
      add: favorites.filter((r) => !favThere.has(r.id)),
      remove: base.favorites.filter((id) => !favHere.has(id)),
    },
    crates: { create: [], rename: [], fill: [], remove: [] },
  };
  const byLocal = new Map(base.crates.filter((b) => b.local).map((b) => [b.local, b]));
  for (const c of local.crates) {
    const b = byLocal.get(c.id);
    if (!b || b.making) {
      out.crates.create.push({ crate: { ...c, releases: once(c.releases) }, ...(b ? { id: b.id } : {}) });
      continue;
    }
    if (b.name !== c.name) out.crates.rename.push({ id: b.id, name: c.name });
    const releases = once(c.releases);
    const now = ids(releases);
    if (!same(now, b.releases)) {
      const here = new Set(now);
      out.crates.fill.push({ id: b.id, crate: { ...c, releases }, remove: b.releases.filter((id) => !here.has(id)) });
    }
  }
  const here = new Set(local.crates.map((c) => c.id));
  out.crates.remove = base.crates.filter((b) => !b.local || !here.has(b.local)).map((b) => b.id);
  return out;
}
