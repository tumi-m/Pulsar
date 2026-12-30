import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Numbers } from "@/lib/dig/shop";
import { digTools } from "@/lib/dig/tools";
import { namedOutside } from "@/lib/lookup/records";
import { _resetMusicbrainz } from "@/lib/musicbrainz";

/** A record nobody would say anything about isn't a record that doesn't exist. */
const nothing = () => Response.json({ data: [], results: [], "release-groups": [], recordings: [] });
const world = (deezer: () => Response) => vi.stubGlobal("fetch", async (url: string) => (String(url).includes("deezer") ? deezer() : nothing()));

beforeEach(_resetMusicbrainz);
afterEach(() => (vi.unstubAllGlobals(), vi.unstubAllEnvs()));

it("says which of the two it was", async () => {
  world(nothing);
  expect(await namedOutside("Nobody Real", "Made Up", true)).toBeNull();
  for (const down of [() => new Response("", { status: 503 }), () => Response.json({ error: { code: 4 } })]) {
    world(down);
    await expect(namedOutside("Nobody Real", "Made Up", true)).rejects.toThrow(/didn't answer/);
  }
});

it("the Selector is told, so that it doesn't tell anybody there is no such record", async () => {
  const find = () => digTools(new Numbers(), () => {}).find((t) => t.name === "find_records")!.run({ names: [{ artist: "Nobody Real", title: "Made Up" }], search: "" } as never, { signal: new AbortController().signal } as never);
  world(nothing);
  expect(await find()).toMatchObject({ found: 0, not_found: ["Made Up by Nobody Real"] });
  world(() => new Response("", { status: 503 }));
  const got = await find();
  expect(got).toMatchObject({ found: 0, could_not_look_up: ["Made Up by Nobody Real"] });
  expect(got).not.toHaveProperty("not_found");
});

it("the back of a sleeve says it failed, and not that it has never heard of the record", async () => {
  vi.stubEnv("OLLAMA_BASE_URL", "http://localhost:11434");
  vi.doMock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn }));
  const { GET } = await import("@/app/api/liner/route");
  const end = async () => (await (await GET(new NextRequest("https://pulsar.example/api/liner?artist=Nobody%20Real&title=Made%20Up"))).text()).trim().split("\n").at(-1);
  world(nothing);
  expect(await end()).toContain('"unknown"');
  world(() => new Response("", { status: 503 }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await end()).toContain('"failed"');
});
