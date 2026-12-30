import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { cleanUrl, newsIn } from "@/lib/supabase";

beforeEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
});
afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
});

describe("cleanUrl", () => {
  const set = (v: string) => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = v;
  };

  it("returns '' when no URL is set", () => {
    expect(cleanUrl()).toBe("");
  });

  it("reduces a bare origin", () => {
    set("https://abcdefgh.supabase.co");
    expect(cleanUrl()).toBe("https://abcdefgh.supabase.co");
  });

  it("strips a trailing slash", () => {
    set("https://abcdefgh.supabase.co/");
    expect(cleanUrl()).toBe("https://abcdefgh.supabase.co");
  });

  it("strips the full /rest/v1/ REST endpoint", () => {
    set("https://abcdefgh.supabase.co/rest/v1/");
    expect(cleanUrl()).toBe("https://abcdefgh.supabase.co");
    set("https://abcdefgh.supabase.co/rest/v1/releases");
    expect(cleanUrl()).toBe("https://abcdefgh.supabase.co");
  });

  it("drops any path, query and trailing slash via URL parsing", () => {
    set("https://abcdefgh.supabase.co/some/path?x=1");
    expect(cleanUrl()).toBe("https://abcdefgh.supabase.co");
  });

  it("trims surrounding whitespace", () => {
    set("  https://abcdefgh.supabase.co  ");
    expect(cleanUrl()).toBe("https://abcdefgh.supabase.co");
  });

  it("falls back to regex trimming for an unparseable URL", () => {
    set("not a url at all");
    expect(cleanUrl()).toBe("not a url at all");
    set("https://example.supabase.co/rest/v1");
    // Still parseable → origin; the regex path is only for non-URLs.
    expect(cleanUrl()).toBe("https://example.supabase.co");
  });
});

describe("what tonight's copy adds to the one we keep", () => {
  const tonight = {
    artist: "Burial",
    title: "Untrue",
    type: "album" as const,
    artwork_url: "https://example.test/new.jpg",
    release_date: "2007-11-05",
    genre: "Electronic",
    spotify: null,
    apple_music: "https://music.example/untrue",
    tidal: null,
    soundcloud: null,
    youtube_music: null,
  };
  const kept = { ...tonight, id: "x", tags: ["night bus"], mood: "tender" as const, curator_note: "Rain on a bus window." };
  const news = (r: object, k: object = {}) => newsIn({ ...tonight, ...r }, { ...kept, ...k } as never, "2026-12-30");

  it("is nothing when nothing has changed, so nothing is written", () => {
    expect(news({})).toEqual({});
  });

  it("is only what is different, and never the words", () => {
    expect(news({ genre: "Dubstep", tags: ["electronic"], mood: "raw", curator_note: "Another." })).toEqual({ genre: "Dubstep" });
  });

  it("is never a blank in place of something", () => {
    expect(news({ genre: undefined, artwork_url: "", apple_music: null })).toEqual({});
  });

  it("moves a date back and not forward, once the record is out", () => {
    expect(news({ release_date: "2018-11-16" })).toEqual({});
    expect(news({ release_date: "2007-11-01" })).toEqual({ release_date: "2007-11-01" });
  });

  it("lets one that isn't out yet be put back, or brought forward", () => {
    expect(news({ release_date: "2027-03-01" }, { release_date: "2027-02-01" })).toEqual({ release_date: "2027-03-01" });
    expect(news({ release_date: "2027-01-15" }, { release_date: "2027-02-01" })).toEqual({ release_date: "2027-01-15" });
  });
});
