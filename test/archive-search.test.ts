import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The archive's own search: found, nothing found, and nobody home are three answers. */
describe("/api/search", () => {
  const ask = async (q: string) => (await import("@/app/api/search/route")).GET(new NextRequest(`https://pulsar.example/api/search?q=${encodeURIComponent(q)}`));
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://archive.example");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("says so when the archive doesn't answer, and nobody keeps that", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "down" }), { status: 500 })));
    const res = await ask("radiohead");
    expect(res.status).toBe(502);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("answers with what it has, or with nothing", async () => {
    let rows: unknown[] = [{ id: "1", artist: "Radiohead", title: "Kid A" }];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(rows), { status: 200, headers: { "content-type": "application/json" } })));
    expect((await (await ask("radiohead")).json()).count).toBe(1);
    rows = [];
    const none = await ask("radiohead");
    expect([none.status, (await none.json()).count]).toEqual([200, 0]);
  });

  it("has nothing, rather than a fault, where no archive is set up", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect((await ask("radiohead")).status).toBe(200);
  });
});
