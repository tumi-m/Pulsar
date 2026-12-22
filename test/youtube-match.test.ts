import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bestHit, liveHit } from "@/lib/youtubeMatch";

/** A video is only offered when it is the song that was asked for. */
const hit = (title: string, channelTitle = "") => ({ snippet: { title, channelTitle } });

describe("a performance of a song", () => {
  it("is that song, played live, by them", () => {
    const hits = [hit("Portishead greatest moments live"), hit("Portishead - Roads (Official Video)"), hit("Roads - Portishead LIVE cover by a fan"), hit("Portishead - Roads (Live at Roseland NYC)")];
    expect(liveHit("Portishead", "Roads", hits)).toBe(hits[3]);
  });
  it("isn't the studio video, even when the song has the word in its name", () => {
    expect(liveHit("Oasis", "Live Forever", [hit("Oasis - Live Forever (Official Video)")])).toBeNull();
    expect(liveHit("Oasis", "Live Forever", [hit("Oasis - live forever, Live at Knebworth")])).not.toBeNull();
  });
  it("leaves the record itself to the other search", () => {
    const hits = [hit("Portishead - Roads (Live)"), hit("Roads", "Portishead - Topic")];
    expect(bestHit("Portishead", "Roads", hits)).toBe(hits[1]);
  });
});

describe("/api/ytvideo", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("YOUTUBE_API_KEY", "yt-test");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  it("lets one visitor have sixty searches an hour, and never says the record has no video when it stops", async () => {
    const youtube = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ items: [] }));
    const { GET } = await import("@/app/api/ytvideo/route");
    const ask = (ip: string) => GET(new NextRequest("https://pulsar.example/api/ytvideo?artist=Nobody&title=Nothing&kind=live", { headers: { "x-forwarded-for": ip } })).then((r) => r.json());
    for (let i = 0; i < 60; i++) expect((await ask("203.0.113.5")).reason).toBe("not-found");
    expect(await ask("203.0.113.5")).toEqual({ videoId: null, reason: "api-error" });
    expect(youtube).toHaveBeenCalledTimes(60);
    expect((await ask("203.0.113.6")).reason).toBe("not-found");
  });
});
