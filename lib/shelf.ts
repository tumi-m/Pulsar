"use client";

/**
 * Whose collection is in this browser.
 *
 * It used to be nobody's in particular: whoever signed in next had it merged
 * into their account, and the last person's hearts and crates with it. Now a
 * collection belongs to the first account it was signed in with. Somebody else
 * signing in gets their own, and the first one's is put away until they are
 * back; what is safely on the server isn't kept here at all. A collection made
 * with nobody signed in is still taken along by whoever signs in first.
 *
 * Loaded when an account is (lib/sync): nobody without one needs it.
 */

import { getCrates, getFavorites, replaceCollection, type Crate } from "./collection";
import { leaveServices } from "./connect/store";
import { mergeQuestStates } from "./quests/merge";
import { getQuestState, replaceQuestState, type QuestState } from "./quests/store";
import { changesSince, mergeCollections, nothingIn, type SyncBase } from "./sync-merge";
import { pack, unpack, type Packed } from "./wire";

export const BASE_KEY = "pulsar_sync_base_v1";
const OWNER_KEY = "pulsar_owner_v1";
const KEPT = "pulsar_kept_v1:";

const NO_QUESTS = { version: 0, active: [], progress: {}, badges: [] } as unknown as QuestState;
const bare = (): Crate[] => [{ id: "default", name: "My Crate", releases: [] }];

interface Kept {
  favorites: Packed[];
  crates: (Omit<Crate, "releases"> & { releases: Packed[] })[];
  base: SyncBase | null;
  quests: QuestState;
}

function parsed<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}

/** Before there were owners there was the base, which says whose it is. */
export const shelfOwner = (): string | null => localStorage.getItem(OWNER_KEY) ?? parsed<SyncBase>(BASE_KEY)?.user ?? null;

/** Take a listener's collection off this browser. What the server hasn't got is kept for them. */
export function putAway(owner: string): void {
  if (shelfOwner() !== owner) return;
  const [favorites, crates, quests] = [getFavorites(), getCrates(), getQuestState()];
  const base = parsed<SyncBase>(BASE_KEY);
  const sent = base?.user === owner && !base.refused?.length && nothingIn(changesSince(base, { favorites, crates }));
  const kept: Kept = {
    favorites: sent ? [] : favorites.map(pack),
    crates: sent ? [] : crates.map((c) => ({ ...c, releases: c.releases.map(pack) })),
    base: sent ? null : base,
    quests,
  };
  // Moved and not copied: there may be no room for two.
  if (!replaceCollection([], bare())) throw new Error("this browser's storage can't be written to");
  try {
    if (!sent || quests.active.length || quests.badges.length || quests.dropped?.length) localStorage.setItem(KEPT + owner, JSON.stringify(kept));
  } catch (why) {
    replaceCollection(favorites, crates);
    throw why;
  }
  replaceQuestState(NO_QUESTS);
  localStorage.removeItem(BASE_KEY);
  localStorage.removeItem(OWNER_KEY);
  leaveServices();
}

/** See to it that what is on the shelf is `user`'s. Only to be asked when they are the one signed in. */
export function claimShelf(user: string): void {
  const owner = shelfOwner();
  if (owner && owner !== user) putAway(owner);
  const kept = owner === user ? null : parsed<Kept>(KEPT + user);
  if (kept) {
    // Theirs, and with it whatever was collected here with nobody signed in.
    const theirs = { favorites: kept.favorites.map(unpack), crates: kept.crates.map((c) => ({ ...c, releases: c.releases.map(unpack) })) };
    const { favorites, crates } = mergeCollections(theirs, { favorites: getFavorites(), crates: getCrates() });
    if (!replaceCollection(favorites, crates)) throw new Error("this browser's storage is full");
    if (kept.base) localStorage.setItem(BASE_KEY, JSON.stringify(kept.base));
    replaceQuestState(mergeQuestStates(kept.quests, getQuestState()));
    localStorage.removeItem(KEPT + user);
  }
  if (localStorage.getItem(OWNER_KEY) !== user) localStorage.setItem(OWNER_KEY, user);
}
