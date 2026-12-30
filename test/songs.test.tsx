import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/songs/route";
import { SongResults } from "@/components/SongResults";
import { songTitle } from "@/lib/identity";
import { findSongs, tidy } from "@/lib/lookup/songs";
import { useSongSearch, type SongSearch } from "@/lib/useSongSearch";

/** The sample search beyond Pulsar's own records: any song, by a few words. */

const itunes = (...songs: [string, string, string?][]) => ({
  results: songs.map(([artistName, trackName, collectionName]) => ({ artistName, trackName, collectionName, releaseDate: "1994-08-08T07:00:00Z", artworkUrl100: "https://a.mzstatic.com/x/100x100bb.jpg" })),
});
const deezer = (...songs: [string, string][]) => ({ data: songs.map(([name, title]) => ({ title, artist: { name }, album: { title: "LP", cover_medium: "https://e.dzcdn.net/c.jpg" } })) });
const web = (reply: (url: URL) => unknown) =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const r = reply(new URL(String(input), "http://pulsar.test"));
    return r instanceof Response ? r : Response.json(r);
  });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("one line a song", () => {
  it("drops the edition from the title, and nothing that is part of it", () => {
    expect(songTitle("Juicy (2005 Remaster)")).toBe("Juicy");
    expect(songTitle("Juicy - Remastered 2015")).toBe("Juicy");
    expect(songTitle("Heroes - 2017 Remaster")).toBe("Heroes");
    expect(songTitle("Run This Town (feat. Rihanna & Kanye West)")).toBe("Run This Town");
    expect(songTitle("(I Can't Get No) Satisfaction")).toBe("(I Can't Get No) Satisfaction");
    expect(songTitle("I Want You (She's So Heavy) [2019 Mix]")).toBe("I Want You (She's So Heavy)");
    expect(songTitle("Safe From Harm (feat. Shara Nelson) [2012 Mix/Master]")).toBe("Safe From Harm");
    expect(songTitle("Disorder (2019 Digital Master)")).toBe("Disorder");
    expect(songTitle("Scenario (feat. Busta Rhymes, Dinco D & Charlie Brown) (LP Mix)")).toBe("Scenario");
    expect(songTitle("Ms. Jackson (Radio Mix)")).toBe("Ms. Jackson");
    expect(songTitle("Sungba (feat. Burna Boy) [Remix]")).toBe("Sungba [Remix]");
    expect(songTitle("Blank Space (Taylor's Version)")).toBe("Blank Space (Taylor's Version)");
    expect(songTitle("99 Problems")).toBe("99 Problems");
  });

  it("puts editions and credits together, and leaves out karaoke", () => {
    const got = tidy([
      { artist: "The Notorious B.I.G.", title: "Juicy (2005 Remaster)" },
      { artist: "The Karaoke Channel", title: "Juicy" },
      { artist: "Party Band", title: "Juicy", album: "A Tribute to Biggie" },
      { artist: "The Notorious B.I.G., Diddy", title: "Juicy" },
      { artist: "Doja Cat", title: "Juicy" },
      { artist: "", title: "Juicy" },
    ]);
    expect(got.map((s) => `${s.artist}: ${s.title}`)).toEqual(["The Notorious B.I.G.: Juicy", "Doja Cat: Juicy"]);
  });
});

describe("findSongs", () => {
  it("asks iTunes, with a year and a sleeve big enough to look at", async () => {
    const f = web(() => itunes(["Nas", "The World Is Yours", "Illmatic"]));
    expect(await findSongs("world is yours")).toEqual([{ artist: "Nas", title: "The World Is Yours", year: "1994", artwork: "https://a.mzstatic.com/x/300x300bb.jpg" }]);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("asks Deezer when iTunes is down or has nothing", async () => {
    web((u) => (u.host.includes("itunes") ? new Response("", { status: 503 }) : deezer(["Nas", "Halftime"])));
    expect((await findSongs("halftime"))!.map((s) => s.title)).toEqual(["Halftime"]);
    web((u) => (u.host.includes("itunes") ? itunes() : deezer(["Nas", "Halftime"])));
    expect((await findSongs("halftime"))!.map((s) => s.title)).toEqual(["Halftime"]);
  });

  it("tells nothing found from nobody answering", async () => {
    web((u) => (u.host.includes("itunes") ? itunes() : deezer()));
    expect(await findSongs("zzyx")).toEqual([]);
    web(() => new Response("", { status: 503 }));
    expect(await findSongs("zzyx")).toBeNull();
  });
});

describe("/api/songs", () => {
  const ask = (q: string) => GET(new NextRequest(`https://pulsar.example/api/songs?q=${encodeURIComponent(q)}`));
  it("answers, and lets the answer be kept", async () => {
    web(() => itunes(["Nas", "Halftime"]));
    const r = await ask("  half   time ");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toMatch(/max-age=3600/);
    expect((await r.json()).songs).toHaveLength(1);
  });
  it("is a 502, never kept, when nobody answers; and asks nobody for one letter", async () => {
    const f = web(() => new Response("", { status: 500 }));
    const r = await ask("halftime");
    expect(r.status).toBe(502);
    expect(r.headers.get("cache-control")).toBe("no-store");
    f.mockClear();
    expect((await (await ask("h")).json()).songs).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("useSongSearch", () => {
  beforeEach(() => void vi.useFakeTimers());
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it("asks once the typing pauses, and only for what is there now", async () => {
    const f = web(() => ({ songs: [{ artist: "Nas", title: "Halftime" }] }));
    const { result, rerender } = renderHook(({ q }) => useSongSearch(q), { initialProps: { q: "h" } });
    expect(result.current.state).toBe("off");
    rerender({ q: "ha" });
    expect(result.current.state).toBe("looking");
    await wait(200);
    rerender({ q: "half" });
    await wait(400);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0][0])).toContain("q=half");
    expect(result.current).toMatchObject({ state: "done", songs: [{ title: "Halftime" }] });
    rerender({ q: "halft" });
    expect(result.current).toMatchObject({ state: "looking", songs: [] });
  });

  it("gives up on a search that never answers, and can ask again", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(
      (_, init) => new Promise<Response>((_ok, no) => init?.signal?.addEventListener("abort", () => no(new Error("aborted"))))
    );
    const { result } = renderHook(() => useSongSearch("halftime"));
    await wait(5000);
    expect(result.current.state).toBe("looking");
    await wait(9000);
    expect(result.current.state).toBe("lost");
    f.mockImplementation(async () => Response.json({ songs: [] }));
    act(() => result.current.again());
    expect(result.current.state).toBe("looking");
    await wait(400);
    expect(result.current.state).toBe("done");
  });
});

describe("what the search shows", () => {
  const found = (o: Partial<SongSearch>): SongSearch => ({ songs: [], state: "done", again: vi.fn(), ...o });
  const show = (f: SongSearch, matches: { artist: string; title: string }[] = [], onOpen = vi.fn()) => {
    render(<SongResults query="half" matches={matches} found={f} busy={() => false} onOpen={onOpen} />);
    return onOpen;
  };

  it("Pulsar's own first, then the rest, no song twice", () => {
    const onOpen = show(found({ songs: [{ artist: "nas", title: "Halftime" }, { artist: "Kinks", title: "Half Song", artwork: "/a.jpg" }] }), [{ artist: "Nas", title: "Halftime" }]);
    expect(screen.getByRole("heading", { name: "In Pulsar" })).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /Half Song/ }));
    expect(onOpen).toHaveBeenCalledWith("Kinks", "Half Song", "/a.jpg");
  });

  it("never says a song outside Pulsar has no samples: it hasn't looked", () => {
    show(found({ songs: [{ artist: "Kinks", title: "Half Song" }] }));
    expect(screen.queryByText("No samples yet")).toBeNull();
  });

  it("says when there is nothing, and when nobody answered", () => {
    show(found({}));
    expect(screen.getByRole("status")).toHaveTextContent(/No song called “half”/);
    cleanup();
    const f = found({ state: "lost" });
    show(f);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(f.again).toHaveBeenCalled();
  });
});
