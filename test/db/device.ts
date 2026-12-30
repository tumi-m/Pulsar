import { AsyncLocalStorage } from "node:async_hooks";
import { vi } from "vitest";
import type { Release } from "@/lib/types";
import { key, sql, URL_ } from "./stand";

/** A browser's storage, one for each device. */
class Shelf implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key = (i: number) => [...this.m.keys()][i] ?? null;
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => {
    this.m.set(k, String(v));
    // Object.keys(localStorage) is how a kept session is looked for.
    Object.defineProperty(this, k, { value: v, enumerable: true, configurable: true });
  };
  removeItem = (k: string) => {
    this.m.delete(k);
    delete (this as Record<string, unknown>)[k];
  };
  clear = () => [...this.m.keys()].forEach(this.removeItem);
}

export type Device = {
  user: string;
  sync: typeof import("@/lib/sync");
  shelf: typeof import("@/lib/collection");
  quests: typeof import("@/lib/quests/store");
  questSync: typeof import("@/lib/quests/sync");
  /** Do something on this device, with its storage. */
  on: <T>(what: () => T) => T;
  /** Somebody signs in on it. */
  as: (user: string) => void;
};

/** Whose storage it is follows the work, so two devices can be half way through something at once. */
const using = new AsyncLocalStorage<Shelf>();
const mine = () => using.getStore() ?? new Shelf();
const storage = new Proxy({} as Shelf, {
  get: (_, k) => (mine() as unknown as Record<PropertyKey, unknown>)[k],
  ownKeys: () => Reflect.ownKeys(mine()).filter((k) => typeof k === "string" && mine().getItem(k) !== null),
  getOwnPropertyDescriptor: (_, k) => Reflect.getOwnPropertyDescriptor(mine(), k),
});

export const person = (user: string) => sql(`insert into auth.users (id) values ('${user}') on conflict do nothing`);

/**
 * Somebody's phone, or their laptop: its own storage, its own copy of the app,
 * signed in as `user`.
 */
export async function device(user: string): Promise<Device> {
  const shelf = new Shelf();
  const at = Math.floor(Date.now() / 1000) + 3600;
  const as = (user: string) => shelf.setItem("sb-127-auth-token", JSON.stringify({ access_token: key("authenticated", user), refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: at, user: { id: user } }));
  as(user);
  const events = new EventTarget();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL_);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", key("anon"));
  vi.stubGlobal("window", Object.assign(events, { location: { hash: "", origin: "http://x", href: "http://x/" }, localStorage: storage }));
  vi.stubGlobal("localStorage", storage);
  // Without one the account library takes this for a server, and keeps no session.
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  vi.resetModules();
  // Everything that waits, waits a tenth as long.
  vi.doMock("@/lib/net", async (real) => {
    const net = await real<typeof import("@/lib/net")>();
    return { ...net, within: (ms: number, also?: AbortSignal | null) => net.within(ms / 10, also) };
  });
  const [sync, collection, quests, questSync] = await using.run(shelf, () => Promise.all([import("@/lib/sync"), import("@/lib/collection"), import("@/lib/quests/store"), import("@/lib/quests/sync")]));
  return {
    user,
    sync,
    shelf: collection,
    quests,
    questSync,
    on: (what) => using.run(shelf, what),
    as,
  };
}

export const record = (id: string): Release =>
  ({ id, artist: `Artist ${id}`, title: `Title ${id}`, type: "album", tags: [], artwork_url: "https://x/y.jpg", release_date: "2001-01-01" }) as unknown as Release;
