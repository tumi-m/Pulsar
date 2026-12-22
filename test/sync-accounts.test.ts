import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The account client is sixty kilobytes. It is fetched for people with an
 * account, and for nobody else.
 */
const world = vi.hoisted(() => ({ fetched: 0, tell: [] as ((e: string, s: unknown) => void)[], session: null as unknown }));

const client = () => {
  world.fetched++;
  return {
    supabase: {
      auth: {
        getSession: async () => ({ data: { session: world.session } }),
        signInWithOtp: async () => ({ error: null }),
        signOut: async () => ({}),
        onAuthStateChange: (fn: (e: string, s: unknown) => void) => {
          world.tell.push(fn);
          fn("INITIAL_SESSION", world.session);
          return { data: { subscription: { unsubscribe: () => (world.tell = world.tell.filter((f) => f !== fn)) } } };
        },
      },
    },
  };
};
const KEY = "sb-x-auth-token";
const me = { user: { id: "u1" } };

beforeEach(() => {
  vi.resetModules();
  vi.doMock("@/lib/supabase", client);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "k");
  Object.assign(world, { fetched: 0, tell: [], session: null });
  localStorage.clear();
  window.location.hash = "";
});
afterEach(() => vi.unstubAllEnvs());

describe("the account client", () => {
  it("stays on the shelf for a visitor with no account", async () => {
    const { currentUserId, onAuthChange, signOut } = await import("@/lib/sync");
    const heard = vi.fn();
    onAuthChange(heard);
    expect(await currentUserId()).toBeNull();
    await signOut();
    expect(world.fetched).toBe(0);
    expect(heard).not.toHaveBeenCalled();
  });

  it("is fetched for a session kept here, and says who it is", async () => {
    localStorage.setItem(KEY, "{}");
    world.session = me;
    const { currentUserId, onAuthChange } = await import("@/lib/sync");
    const heard = vi.fn();
    const off = onAuthChange(heard);
    await vi.waitFor(() => expect(heard).toHaveBeenCalledWith("u1"));
    expect(await currentUserId()).toBe("u1");
    expect(world.fetched).toBe(1);
    off();
    expect(world.tell).toHaveLength(0);
  });

  it("is fetched to read the link in the email", async () => {
    window.location.hash = "#access_token=abc&type=magiclink";
    world.session = me;
    const { onAuthChange } = await import("@/lib/sync");
    const heard = vi.fn();
    onAuthChange(heard);
    await vi.waitFor(() => expect(heard).toHaveBeenCalledWith("u1"));
  });

  it("hears a sign-in asked for here, or finished in another tab", async () => {
    const { onAuthChange, signInWithEmail } = await import("@/lib/sync");
    const heard = vi.fn();
    onAuthChange(heard);
    expect(await signInWithEmail("someone@example.com")).toBe(true);
    await vi.waitFor(() => expect(world.tell).toHaveLength(1));
    world.tell[0]("SIGNED_IN", me);
    expect(heard).toHaveBeenLastCalledWith("u1");

    vi.resetModules();
    Object.assign(world, { fetched: 0, tell: [], session: me });
    const again = await import("@/lib/sync");
    const elsewhere = vi.fn();
    again.onAuthChange(elsewhere);
    expect(world.fetched).toBe(0);
    localStorage.setItem(KEY, "{}");
    window.dispatchEvent(new StorageEvent("storage", { key: KEY }));
    await vi.waitFor(() => expect(elsewhere).toHaveBeenCalledWith("u1"));
  });
});
