import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The archive on a Node without a WebSocket of its own (20 and before), where the library refuses to start. */
describe("the archive's client", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://archive.example");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
    vi.stubGlobal("WebSocket", undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("reads and writes without a socket", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => (asked.push(String(u)), Response.json([]))));
    const { getReleases, supabaseAdmin } = await import("@/lib/supabase");
    expect(await getReleases({ limit: 3 })).toEqual([]);
    expect((await supabaseAdmin().from("releases").select("id").limit(1)).error).toBeNull();
    expect(asked).toHaveLength(2);
    expect(asked[0]).toContain("https://archive.example/rest/v1/releases");
  });

  it("finds one record by its id, and doesn't ask after an id that isn't its own", async () => {
    const asked: string[] = [];
    const id = "11bce2c5-3c57-4dd4-bc84-357ebcb51146";
    vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => (asked.push(decodeURIComponent(String(u))), Response.json(String(u).includes(id) ? [{ id, title: "Horror of the Zombies" }] : []))));
    const { getRelease } = await import("@/lib/supabase");
    expect((await getRelease(id))?.title).toBe("Horror of the Zombies");
    expect(asked[0]).toContain(`id=eq.${id}`);
    expect(asked[0]).not.toMatch(/limit=\d{2,}/);
    expect(await getRelease(id.replace("1", "2"))).toBeNull();
    // Postgres answers these with an error, and the live feed has to get its turn.
    for (const other of ["feed-1x9k2", "exp-4", "1 or 1=1"]) expect(await getRelease(other)).toBeNull();
    expect(asked).toHaveLength(2);
  });

  it("which the library alone won't do: if this passes one day, the stand-in can go", async () => {
    const { createClient } = await import("@supabase/supabase-js");
    expect(() => createClient("https://archive.example", "anon")).toThrow(/WebSocket/);
  });
});
