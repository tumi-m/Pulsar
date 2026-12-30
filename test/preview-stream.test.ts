import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Safari asks for `bytes=0-1` before it will play a sound, and gives up on a
 * server that answers with the whole file. The preview route did.
 */

const SOUND = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
const SRC = "https://audio-ssl.itunes.apple.com/preview.m4a";

beforeEach(() => {
  vi.resetModules(); // fresh rate-limit buckets
});
afterEach(() => vi.restoreAllMocks());

const ask = async (range?: string, src = SRC) => {
  const { GET } = await import("@/app/api/preview/stream/route");
  return GET(new NextRequest(`https://pulsar.example/api/preview/stream?src=${encodeURIComponent(src)}`, { headers: range ? { range } : {} }));
};
const bytes = async (r: Response) => new Uint8Array(await r.arrayBuffer());

/** A catalogue that knows ranges, or one that doesn't. */
function catalogue(ranges: boolean) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    const range = new Headers(init?.headers).get("range");
    const m = ranges && range ? /bytes=(\d+)-(\d*)/.exec(range) : null;
    if (!m) return new Response(SOUND, { headers: { "content-length": "1000" } });
    const [from, to] = [Number(m[1]), m[2] ? Number(m[2]) : 999];
    return new Response(SOUND.slice(from, to + 1), { status: 206, headers: { "content-range": `bytes ${from}-${to}/1000`, "content-length": String(to - from + 1) } });
  });
}

describe("/api/preview/stream", () => {
  it.each([true, false])("answers the first two bytes, when the catalogue knows ranges: %s", async (knows) => {
    catalogue(knows);
    const res = await ask("bytes=0-1");
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 0-1/1000");
    expect(res.headers.get("content-length")).toBe("2");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect([...(await bytes(res))]).toEqual([0, 1]);
  });

  it("answers an open range, and the end of the file", async () => {
    catalogue(false);
    expect((await bytes(await ask("bytes=990-"))).length).toBe(10);
    const tail = await ask("bytes=-5");
    expect(tail.headers.get("content-range")).toBe("bytes 995-999/1000");
  });

  it("says so when there are no such bytes", async () => {
    catalogue(false);
    const res = await ask("bytes=5000-");
    expect(res.status).toBe(416);
    expect(res.headers.get("content-range")).toBe("bytes */1000");
  });

  it("sends all of it when all of it is asked for, and only that is kept by the edge", async () => {
    catalogue(true);
    const whole = await ask();
    expect(whole.status).toBe(200);
    expect(whole.headers.get("cdn-cache-control")).toContain("max-age");
    expect((await bytes(whole)).length).toBe(1000);
    expect((await ask("bytes=0-1")).headers.get("cdn-cache-control")).toBeNull();
  });

  it("does not keep a failure", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("no", { status: 403 }));
    const gone = await ask();
    expect(gone.status).toBe(502);
    expect(gone.headers.get("cache-control")).toBe("no-store");
    expect((await ask(undefined, "https://evil.example/a.mp3")).status).toBe(403);
  });

  // It used to be followed first and looked at afterwards.
  it("never knocks at a door an allowed host sends it to, unless that is allowed too", async () => {
    const asked: string[] = [];
    const to: Record<string, string> = { [SRC]: "https://is1-ssl.mzstatic.com/a.m4a", "https://is1-ssl.mzstatic.com/a.m4a": "/b.m4a" };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      asked.push(String(url));
      const location = to[String(url)];
      if (location && init?.redirect !== "manual") throw new Error("it went by itself");
      return location ? new Response(null, { status: 302, headers: { location } }) : new Response(SOUND);
    });
    expect((await ask()).status).toBe(200);
    expect(asked).toEqual([SRC, "https://is1-ssl.mzstatic.com/a.m4a", "https://is1-ssl.mzstatic.com/b.m4a"]);
    for (const inside of ["http://169.254.169.254/latest", "https://evil.example/a.mp3", "http://is1-ssl.mzstatic.com/a.m4a"]) {
      to[SRC] = inside;
      expect((await ask()).status).toBe(403);
      expect(asked).not.toContain(inside);
    }
    to[SRC] = SRC;
    expect((await ask()).status).toBe(502);
  });
});

describe("fetchBegun", () => {
  it("gives up on an answer that doesn't start, and not on one that takes its time", async () => {
    const { fetchBegun } = await import("@/lib/fetch-headers");
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_url, init) =>
        new Promise((resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
          if (String(_url).includes("quick")) resolve(new Response(new ReadableStream({ start: (c) => void setTimeout(() => (c.enqueue(SOUND), c.close()), 60) })));
        })
    );
    await expect(fetchBegun("https://x/never", 20)).rejects.toThrow("No answer in time");
    expect((await bytes(await fetchBegun("https://x/quick", 20))).length).toBe(1000);
  });
});
