import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  PREVIEW_CACHE_MAX,
  _cachedIds,
  _resetPreviewCache,
  cachePreview,
  getCachedPreview,
  pendingPreview,
  prefetchPreview,
  previewLookupUrl,
} from "@/lib/previewCache";

const rel = (id: string) => ({ id, artist: `A ${id}`, title: `T ${id}` });
const ok = (previewUrl: string | null) => new Response(JSON.stringify({ previewUrl }), { status: 200 });

beforeEach(() => _resetPreviewCache());
afterEach(() => {
  _resetPreviewCache();
  delete (navigator as unknown as { connection?: unknown }).connection;
  vi.restoreAllMocks();
});

describe("the LRU", () => {
  it("keeps 30, evicting the least recently used", () => {
    expect(PREVIEW_CACHE_MAX).toBe(30);
    for (let i = 0; i < 30; i++) cachePreview(`r${i}`, `u${i}`);
    // Touch r0 so r1 is now the oldest.
    expect(getCachedPreview("r0")).toBe("u0");
    cachePreview("r30", "u30");
    expect(_cachedIds()).toHaveLength(30);
    expect(getCachedPreview("r1")).toBeUndefined();
    expect(getCachedPreview("r0")).toBe("u0");
    expect(getCachedPreview("r30")).toBe("u30");
  });

  it("re-caching an id refreshes it rather than duplicating it", () => {
    cachePreview("a", "u1");
    cachePreview("b", "u2");
    cachePreview("a", "u3");
    expect(_cachedIds()).toEqual(["b", "a"]);
    expect(getCachedPreview("a")).toBe("u3");
  });
});

describe("prefetch", () => {
  it("looks the preview up through the same endpoint play() uses and caches the hit", async () => {
    const fetcher = vi.fn(async () => ok("https://audio.example/x.m4a"));
    await prefetchPreview(rel("x"), fetcher as unknown as typeof fetch);
    expect(fetcher).toHaveBeenCalledWith(previewLookupUrl(rel("x")), { signal: expect.any(AbortSignal) });
    expect(previewLookupUrl(rel("x"))).toBe("/api/preview?artist=A%20x&title=T%20x");
    expect(getCachedPreview("x")).toBe("https://audio.example/x.m4a");
  });

  it("is skipped under Save-Data", () => {
    Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true });
    const fetcher = vi.fn(async () => ok("u"));
    expect(prefetchPreview(rel("x"), fetcher as unknown as typeof fetch)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("is skipped when already cached, and shares a lookup already in flight", async () => {
    cachePreview("c", "u");
    const fetcher = vi.fn(async () => ok("v"));
    expect(prefetchPreview(rel("c"), fetcher as unknown as typeof fetch)).toBeNull();
    const a = prefetchPreview(rel("d"), fetcher as unknown as typeof fetch);
    const b = prefetchPreview(rel("d"), fetcher as unknown as typeof fetch);
    expect(b).toBe(a);
    await a;
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("exposes the lookup in flight, so a press can join it, and forgets it once it lands", async () => {
    let land: (r: Response) => void = () => {};
    const fetcher = vi.fn(() => new Promise<Response>((r) => (land = r)));
    expect(pendingPreview("p")).toBeUndefined();
    const p = prefetchPreview(rel("p"), fetcher as unknown as typeof fetch);
    expect(pendingPreview("p")).toBe(p);
    land(ok("https://audio.example/p.m4a"));
    expect(await pendingPreview("p")).toBe("https://audio.example/p.m4a");
    expect(pendingPreview("p")).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("never caches a miss or a failure", async () => {
    await prefetchPreview(rel("m"), (async () => ok(null)) as unknown as typeof fetch);
    await prefetchPreview(rel("n"), (async () => new Response("", { status: 502 })) as unknown as typeof fetch);
    await prefetchPreview(rel("o"), (async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch);
    expect(_cachedIds()).toEqual([]);
  });
});
