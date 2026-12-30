import { afterEach, describe, expect, it, vi } from "vitest";
import { bounded } from "@/lib/bounded";

/** Somebody who takes the request and never says a word. */
const never: typeof fetch = (input, init) => {
  const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
  return new Promise((_, no) => signal?.addEventListener("abort", () => no(signal.reason), { once: true }));
};

describe("a request without a limit", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is given one, as Next's refresh in the background comes with none", async () => {
    const init = { signal: undefined, headers: { Accept: "application/json" }, next: { revalidate: 300 } };
    await expect(bounded(never, 30)("https://catalogue.example/", init)).rejects.toMatchObject({ name: "TimeoutError" });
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
  said.mockRestore();
});
