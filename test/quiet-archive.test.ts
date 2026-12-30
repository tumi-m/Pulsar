import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/search/route";
import { _forgetQuiet } from "@/lib/supabase";

/** An archive that takes the question and never answers it. */
const never = (_: unknown, init?: RequestInit) => new Promise<Response>((_ok, no) => init?.signal?.addEventListener("abort", () => no(init.signal!.reason), { once: true }));
let ask = vi.fn(never);
const search = async () => {
  const from = Date.now();
  const res = await GET(new NextRequest("https://pulsar.example/api/search?q=velvet"));
  return { status: res.status, ms: Date.now() - from };
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  // The server's side of it: a browser asks the archive for itself, and waits.
  vi.stubGlobal("window", undefined);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://archive.example");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.spyOn(console, "error").mockImplementation(() => {});
  _forgetQuiet();
  ask = vi.fn(never);
  vi.stubGlobal("fetch", (...a: Parameters<typeof never>) => ask(...a));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const waited = async () => {
  const going = search();
  await vi.advanceTimersByTimeAsync(5_000);
  return going;
};

it("is waited for twice, and then everybody is told at once until it is back", async () => {
  expect(await waited()).toEqual({ status: 502, ms: 5_000 });
  expect(await waited()).toEqual({ status: 502, ms: 5_000 });
  for (let i = 0; i < 20; i++) expect(await search()).toEqual({ status: 502, ms: 0 });
  expect(ask).toHaveBeenCalledTimes(2);

  // Ten seconds on, one goes to see. The others don't wait for it.
  await vi.advanceTimersByTimeAsync(10_000);
  const scout = search();
  await vi.advanceTimersByTimeAsync(10);
  expect(await search()).toEqual({ status: 502, ms: 0 });
  expect(ask).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(5_000);
  expect((await scout).status).toBe(502);

  // And when it finds somebody in, it is open to all.
  ask = vi.fn(async () => Response.json([]));
  await vi.advanceTimersByTimeAsync(10_000);
  for (let i = 0; i < 5; i++) expect((await search()).status).toBe(200);
  expect(ask).toHaveBeenCalledTimes(5);
});

it("isn't given up on for one lost answer, or for an error it gave itself", async () => {
  await waited();
  ask = vi.fn(async () => Response.json({ message: "no" }, { status: 500 }));
  expect((await search()).status).toBe(502);
  ask = vi.fn(never);
  await waited();
  ask = vi.fn(async () => Response.json([]));
  expect((await search()).status).toBe(200);
});
