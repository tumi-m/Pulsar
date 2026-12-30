import { act, render, screen } from "@testing-library/react";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as album } from "@/app/api/album/route";
import { GET as preview } from "@/app/api/preview/route";
import { heard, songOf, useSong } from "@/lib/heard";
import book from "@/lib/liner/book.json";
import { listenFor } from "@/lib/liner/book";
import { lower } from "@/lib/lower";

/** A record in the book with something to listen for, whatever the book holds. */
const [key, page] = Object.entries(book as unknown as Record<string, { listen: { song: string; line: string }[] }>).find(([k, p]) => p.listen.length > 1 && !k.startsWith("various"))!;
const { CATALOG } = await import("@/lib/catalog");
const { recordKey } = await import("@/lib/identity");
const record = CATALOG.find((r) => recordKey(r.artist, r.title) === key)!;
const ask = (get: (r: NextRequest) => Promise<Response>, path: string) => get(new NextRequest(`https://pulsar.example/api/${path}?artist=${encodeURIComponent(record.artist)}&title=${encodeURIComponent(record.title)}`));

afterEach(() => vi.unstubAllGlobals());

describe("which song it is", () => {
  it("goes with the preview of a record, and what to listen for in it", async () => {
    const first = page.listen[0];
    vi.stubGlobal("fetch", async () => Response.json({ results: [{ artistName: record.artist, trackName: `${first.song} (2019 Remaster)`, collectionName: record.title, previewUrl: "https://audio-ssl.itunes.apple.com/x.m4a" }] }));
    const got = await (await ask(preview, "preview")).json();
    expect(got).toMatchObject({ track: `${first.song} (2019 Remaster)`, hear: first.line });
    expect(got.song).not.toMatch(/remaster/i);
  });

  it("isn't said when the song and what was asked for are the same", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ results: [{ artistName: "Nobody Real", trackName: "Zzyx Road", collectionName: "Zzyx Road - Single", previewUrl: "https://audio-ssl.itunes.apple.com/x.m4a" }] }));
    const got = await (await preview(new NextRequest("https://pulsar.example/api/preview?artist=Nobody%20Real&title=Zzyx%20Road"))).json();
    expect(got.track).toBe("Zzyx Road");
    expect(got).not.toHaveProperty("song");
  });

  it("is in the track list, beside the songs that have something to listen for", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      String(url).includes("/lookup")
        ? Response.json({ results: [{ wrapperType: "track", kind: "song", trackNumber: 1, trackName: page.listen[1].song }, { wrapperType: "track", kind: "song", trackNumber: 2, trackName: "Something else entirely" }] })
        : Response.json({ results: [{ collectionId: 1, artistName: record.artist, collectionName: record.title }] })
    );
    const { tracks } = await (await ask(album, "album")).json();
    expect(tracks[0].hear).toBe(page.listen[1].line);
    expect(tracks[1]).not.toHaveProperty("hear");
    expect((await listenFor("Nobody Real", "Nothing"))("Any")).toBeUndefined();
  });

  it("is kept by the record's id, and whoever is showing it hears of it", () => {
    const Name = () => <p>{useSong("r1")?.title ?? "not yet"}</p>;
    render(<Name />);
    expect(screen.getByText("not yet")).toBeInTheDocument();
    act(() => heard("r1", { previewUrl: "x", song: "LUNCH", track: "LUNCH", hear: "Playful." }));
    expect(screen.getByText("LUNCH")).toBeInTheDocument();
    heard("r2", { previewUrl: "x", track: "The same" });
    heard("r3", null);
    expect([songOf("r2"), songOf("r3"), songOf(null)]).toEqual([null, null, null]);
  });

  it("carries on a sentence without taking a name's capital", () => {
    expect([lower("Playful synth rock"), lower("DJ Premier"), lower("Bleachers join; inspired"), lower("Lana Del Rey")]).toEqual(["playful synth rock", "DJ Premier", "bleachers join; inspired", "Lana Del Rey"]);
  });
});
