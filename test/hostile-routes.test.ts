import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readBody } from "@/lib/body";

/** Routes given what they shouldn't be: too much, the wrong kind, or an answer from somewhere that has gone wrong. */

type Handler = (req: NextRequest) => Promise<Response>;
const at = (path: string, init?: RequestInit) => new NextRequest(new Request(`https://pulsar.example${path}`, init));
const post = (path: string, body: BodyInit) => at(path, { method: "POST", body, headers: { "content-type": "application/json" }, duplex: "half" } as RequestInit);

beforeEach(() => vi.resetModules());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A body that never ends, and how much of it was taken. */
const endless = () => {
  const taken = { bytes: 0 };
  const stream = new ReadableStream<Uint8Array>({
    pull(out) {
      taken.bytes += 65_536;
      if (taken.bytes > 1 << 28) out.error(new Error("they took all of it"));
      else out.enqueue(new Uint8Array(65_536).fill(32));
    },
  });
  return { stream, taken };
};

describe("what a visitor sends", () => {
  it("is dropped the moment it is too much, whatever length it said it was", async () => {
    const { stream, taken } = endless();
    expect(await readBody(post("/", stream), 100_000)).toBeNull();
    expect(taken.bytes).toBeLessThan(400_000);
  });

  it("comes through whole when it is within bounds, in any language", async () => {
    expect(await readBody(post("/", "Björk, 宇多田ヒカル"), 100)).toBe("Björk, 宇多田ヒカル");
    expect(await readBody(at("/"), 100)).toBe("");
  });

  it.each([
    ["dig", 413],
    ["station", 400],
    ["card", 413],
    ["quests/generate", 413],
    ["quests/hint", 413],
    ["youtube-token", 400],
  ])("too much for /api/%s is a %i, and not an error", async (route, status) => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "id");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
    const { POST } = (await import(`@/app/api/${route}/route`)) as { POST: Handler };
    const { stream, taken } = endless();
    expect((await POST(post(`/api/${route}`, stream))).status).toBe(status);
    expect(taken.bytes).toBeLessThan(12_000_000);
  });

  it.each(["null", "[]", '"x"', "{", "", '{"code":1,"verifier":{},"redirectUri":[]}'])("%s is no reason for a sign-in to fall over", async (body) => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "id");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
    const { POST } = (await import("@/app/api/youtube-token/route")) as { POST: Handler };
    expect((await POST(post("/api/youtube-token", body))).status).toBe(400);
  });
});

describe("what a catalogue sends back", () => {
  it("is never an SVG in a cover's clothes: that is a page with scripts in it, served as our own", async () => {
    vi.doMock("@/lib/covers", () => ({
      coversFor: async function* () {
        yield "https://a.example/evil";
        yield "https://a.example/good";
        return { sure: true };
      },
    }));
    vi.stubGlobal("fetch", async (u: string) =>
      u.endsWith("evil") ? new Response("<svg onload=alert(1)>", { headers: { "content-type": "image/svg+xml" } }) : new Response("jpeg", { headers: { "content-type": "image/jpeg" } })
    );
    const { GET } = (await import("@/app/api/artwork/route")) as { GET: Handler };
    const res = await GET(at("/api/artwork?artist=A&title=B"));
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("isn't passed on as a preview when it is far too long to be one", async () => {
    const { GET } = (await import("@/app/api/preview/stream/route")) as { GET: Handler };
    const ask = (headers = {}) => GET(at(`/api/preview/stream?src=${encodeURIComponent("https://audio-ssl.itunes.apple.com/x.m4a")}`, { headers }));
    // It says so.
    vi.stubGlobal("fetch", async () => new Response("x", { headers: { "content-length": "900000000" } }));
    expect((await ask()).status).toBe(502);
    // It doesn't say, and goes on.
    const one = endless();
    vi.stubGlobal("fetch", async () => new Response(one.stream));
    await expect((await ask()).arrayBuffer()).rejects.toThrow();
    expect(one.taken.bytes).toBeLessThan(8_000_000);
    const two = endless();
    vi.stubGlobal("fetch", async () => new Response(two.stream));
    expect((await ask({ range: "bytes=0-1" })).status).toBe(502);
    expect(two.taken.bytes).toBeLessThan(8_000_000);
  });

  it("being nothing at all isn't the same as there being no album", async () => {
    const { GET } = (await import("@/app/api/parent/route")) as { GET: Handler };
    vi.stubGlobal("fetch", async () => new Response("down", { status: 500 }));
    const down = await GET(at("/api/parent?artist=Nas&title=One+Love"));
    expect([down.status, down.headers.get("cache-control")]).toEqual([502, "no-store"]);
    vi.stubGlobal("fetch", async () => Response.json({ results: [] }));
    const none = await GET(at("/api/parent?artist=Nas&title=One+Love"));
    expect([none.status, await none.json()]).toEqual([200, { album: null }]);
  });
});

describe("the archive's own routes", () => {
  const archive = (error: { message: string } | null) => {
    const q: Record<string, unknown> = {};
    for (const k of ["select", "order", "limit", "eq", "in", "or"]) q[k] = () => q;
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: error ? null : [], error, count: 0 }).then(ok);
    vi.doMock("@supabase/supabase-js", () => ({ createClient: () => ({ from: () => q }) }));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://secret-project.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "k");
  };

  it("know a mood or a day there isn't from an archive that is down", async () => {
    archive(null);
    const { GET } = (await import("@/app/api/releases/route")) as { GET: Handler };
    for (const bad of ["date=yesterday", "date=2026-02-31", "date=2026-1-1", "mood=grumpy"]) expect((await GET(at(`/api/releases?${bad}`))).status, bad).toBe(400);
    for (const good of ["", "date=2024-02-29", "mood=raw&limit=5", "limit=-3", "limit=1e9", "today=true"]) expect((await GET(at(`/api/releases?${good}`))).status, good).toBe(200);
  });

  it("say that it is down, don't let that be kept, and don't tell strangers why", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    archive({ message: 'password authentication failed for user "postgres" at secret-project' });
    const releases = await ((await import("@/app/api/releases/route")) as { GET: Handler }).GET(at("/api/releases"));
    expect([releases.status, releases.headers.get("cache-control")]).toEqual([502, "no-store"]);
    const { GET } = (await import("@/app/api/health/route")) as unknown as { GET: () => Promise<Response> };
    const said = await (await GET()).text();
    expect(JSON.parse(said)).toMatchObject({ status: "degraded", supabase: true });
    expect(said).not.toMatch(/secret-project|password|postgres/);
  });
});
