import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSampleLookup } from "@/lib/useSampleLookup";
import { knownSamples } from "@/lib/samples-known";

/** /api/samples, answering when the test says so. */
function server() {
  const waiting: { url: string; answer: (body: unknown, status?: number) => void; drop: () => void }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(
    (url) =>
      new Promise((ok, no) =>
        waiting.push({
          url: String(url),
          answer: (body, status = 200) => ok(Response.json(body, { status })),
          drop: () => no(new TypeError("fetch failed")),
        })
      )
  );
  return waiting;
}
const extra = { role: "coveredBy", title: "Stronger (live)", artist: "Somebody", year: "2010", partial: false, timing: null, description: "" };

afterEach(() => vi.restoreAllMocks());

describe("useSampleLookup", () => {
  it("opens a hand-checked song at once, and adds the rest when it comes", async () => {
    const asked = server();
    const opened = vi.fn();
    const { result } = renderHook(() => useSampleLookup(opened));
    act(() => void result.current.lookup("Kanye West", "Stronger"));
    const known = knownSamples("Kanye West", "Stronger");
    expect(known.length).toBeGreaterThan(0);
    expect(result.current.viewing?.samples).toEqual(known);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(result.current.isLooking("Kanye West", "Stronger")).toBe(true);
    await act(async () => asked[0].answer({ samples: [...known, extra], whole: true }));
    await waitFor(() => expect(result.current.viewing?.samples).toHaveLength(known.length + 1));
    expect(result.current.looking).toBeNull();
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("doesn't open again what has been closed, or swap in an older song's answer", async () => {
    const asked = server();
    const { result } = renderHook(() => useSampleLookup());
    act(() => void result.current.lookup("Kanye West", "Stronger"));
    act(() => result.current.close());
    await act(async () => asked[0].answer({ samples: [...knownSamples("Kanye West", "Stronger"), extra], whole: true }));
    expect(result.current.viewing).toBeNull();

    act(() => void result.current.lookup("Unknown Artist", "First"));
    act(() => void result.current.lookup("Unknown Artist", "Second"));
    await act(async () => asked[2].answer({ samples: [extra], whole: true }));
    await act(async () => asked[1].answer({ samples: [extra, extra], whole: true }));
    expect(result.current.viewing).toMatchObject({ subject: { title: "Second" }, samples: [extra] });
  });

  it("tells an undocumented song from a question nobody answered", async () => {
    const asked = server();
    const { result } = renderHook(() => useSampleLookup());
    const miss = async (reply: (r: (typeof asked)[number]) => void) => {
      act(() => void result.current.lookup("Unknown Artist", "Song"));
      await act(async () => reply(asked[asked.length - 1]));
      await waitFor(() => expect(result.current.looking).toBeNull());
      return result.current.miss?.why;
    };
    expect(await miss((r) => r.answer({ samples: [], whole: true }))).toBe("none");
    expect(await miss((r) => r.answer({ samples: [], whole: false }))).toBe("lost");
    expect(await miss((r) => r.answer({ error: "busy" }, 429))).toBe("lost");
    expect(await miss((r) => r.drop())).toBe("lost");
  });

  it("leaves a known song open when the connection drops", async () => {
    const asked = server();
    const { result } = renderHook(() => useSampleLookup());
    act(() => void result.current.lookup("Kanye West", "Stronger"));
    await act(async () => asked[0].drop());
    await waitFor(() => expect(result.current.looking).toBeNull());
    expect(result.current.viewing?.samples.length).toBeGreaterThan(0);
    expect(result.current.miss).toBeNull();
  });
});
