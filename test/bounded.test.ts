import { afterEach, describe, expect, it, vi } from "vitest";
import { _forgetFailed, bounded } from "@/lib/bounded";
import { _resetMusicbrainz, musicbrainz, paceUnderCache, Unanswered } from "@/lib/musicbrainz";

/** Somebody who takes the request and never says a word. */
const never: typeof fetch = (input, init) => {
  const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
  return new Promise((_, no) => signal?.addEventListener("abort", () => no(signal.reason), { once: true }));
};

afterEach(_forgetFailed);

describe("a request without a limit", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is given one, as Next's refresh in the background comes with none", async () => {
    const init = { signal: undefined, headers: { Accept: "application/json" }, next: { revalidate: 300 } };
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const sent = vi.fn(never);
    // Not kept, as it isn't a 200, and nothing for Next to print a page about.
    expect((await bounded(sent, 30)("https://catalogue.example/", init)).status).toBe(504);
    // The next visitor isn't held up to find out the same.
    for (let i = 0; i < 3; i++) expect((await bounded(sent, 60_000)("https://catalogue.example/more", init)).status).toBe(504);
    expect(sent).toHaveBeenCalledTimes(1);
    // Somebody who is waiting for an answer is still let through.
    await expect(bounded(sent)("https://catalogue.example/", { signal: AbortSignal.timeout(20) })).rejects.toMatchObject({ name: "TimeoutError" });
    expect(said.mock.calls).toEqual([[expect.stringMatching(/^\[refresh\] catalogue\.example wouldn't say/)]]);
    said.mockRestore();
  });

  it("keeps the one it has, and everything else it was sent with", async () => {
    const seen = vi.fn(async (_i: RequestInfo | URL, _init?: RequestInit) => new Response("ok"));
    const { signal } = new AbortController();
    await bounded(seen)("https://catalogue.example/", { signal, method: "POST", body: "x" });
    expect(seen.mock.calls[0][1]).toEqual({ signal, method: "POST", body: "x" });
    expect(seen.mock.calls[0][1]!.signal).toBe(signal);
  });

  it("can still be called off by whoever made it", async () => {
    const ctl = new AbortController();
    const going = bounded(never, 60_000)(new Request("https://catalogue.example/", { signal: ctl.signal }));
    ctl.abort(new Error("changed my mind"));
    await expect(going).rejects.toThrow("changed my mind");
  });
});

describe("MusicBrainz's turns, under the cache", () => {
  /** Next, as far as this goes: it keeps what was a 200, and asks what is underneath it for the rest. */
  const cache = (under: typeof fetch): typeof fetch => {
    const kept = new Map<string, string>();
    return async (input, init) => {
      const had = kept.get(String(input));
      if (had) return new Response(had);
      const res = await under(input, init);
      if (res.status === 200) kept.set(String(input), await res.clone().text());
      return res;
    };
  };
  afterEach(() => (vi.useRealTimers(), vi.unstubAllGlobals(), _resetMusicbrainz()));

  it("aren't taken by an answer that was kept", async () => {
    vi.useFakeTimers();
    const left = vi.fn(async () => Response.json({ ok: 1 }));
    vi.stubGlobal("fetch", cache(paceUnderCache(left)));
    const from = Date.now();
    await musicbrainz("known", from + 8_000);
    // Everybody else's questions, for the next few seconds.
    const others = Array.from({ length: 8 }, (_, i) => musicbrainz(`other${i}`, from + 20_000));
    await vi.advanceTimersByTimeAsync(1);
    let at = -1;
    void musicbrainz("known", from + 8_000).then(() => (at = Date.now() - from));
    await vi.advanceTimersByTimeAsync(1);
    expect(at).toBeLessThan(5);
    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all(others);
    expect(left).toHaveBeenCalledTimes(9);
  });

  it("are for whoever is waiting, and not for a refresh", async () => {
    vi.useFakeTimers();
    const left = vi.fn(async () => Response.json({ ok: 1 }));
    const under = paceUnderCache(left);
    vi.stubGlobal("fetch", under);
    const refresh = async () => (await bounded(under)("https://musicbrainz.org/ws/2/old")).status;
    expect(await refresh()).toBe(200);
    expect(left).toHaveBeenCalledTimes(1);
    const asked = Array.from({ length: 4 }, (_, i) => musicbrainz(`x${i}`, Date.now() + 9_000));
    await vi.advanceTimersByTimeAsync(1);
    expect(await refresh()).toBe(504);
    await vi.advanceTimersByTimeAsync(4_000);
    await Promise.all(asked);
    expect(left).toHaveBeenCalledTimes(5);
    // Which was nobody's fault, so it isn't left alone for a minute.
    await vi.advanceTimersByTimeAsync(9_000);
    expect(await refresh()).toBe(200);
  });

  it("still say at once that there isn't one in time", async () => {
    vi.stubGlobal("fetch", paceUnderCache(async () => Response.json({})));
    const until = Date.now() + 500;
    const all = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => musicbrainz(`y${i}`, until)));
    expect(all.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled", "fulfilled", "rejected", "rejected"]);
    expect((all[5] as PromiseRejectedResult).reason).toBeInstanceOf(Unanswered);
  });
});

it("is put in before Next puts its cache around fetch, or says so", async () => {
  const { register } = await import("@/instrumentation");
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  const was = globalThis.fetch;
  register();
  expect(globalThis.fetch).not.toBe(was);
  expect(said).not.toHaveBeenCalled();
  const patched = Symbol.for("next-patch");
  (globalThis as { [k: symbol]: unknown })[patched] = true;
  register();
  expect(said).toHaveBeenCalledOnce();
  delete (globalThis as { [k: symbol]: unknown })[patched];
  globalThis.fetch = was;
  _resetMusicbrainz();
  said.mockRestore();
});
