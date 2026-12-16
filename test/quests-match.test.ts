import { describe, it, expect } from "vitest";
import { matchable, releaseMatchesFilter, sameSong, songKey } from "@/lib/quests/match";
import type { Release } from "@/lib/types";

function rel(artist: string, title: string, extra: Partial<Release> = {}): Release {
  return {
    id: `t-${artist}-${title}`,
    artist,
    title,
    type: "album",
    artwork_url: "",
    release_date: "2007-11-05",
    genre: null,
    tags: [],
    mood: null,
    spotify: null,
    apple_music: null,
    tidal: null,
    soundcloud: null,
    youtube_music: null,
    boomplay: null,
    created_at: "2007-11-05T00:00:00Z",
    curator_note: null,
    ...extra,
  };
}

describe("songKey", () => {
  it("normalises artist and title the lib/match way", () => {
    expect(songKey("Burial", "Untrue")).toBe("burial::untrue");
    expect(songKey("The Notorious B.I.G.", "Juicy")).toBe("thenotoriousbig::juicy");
  });
  it("gives editions of one record the same key", () => {
    expect(songKey("Kanye West", "Donda (Deluxe Edition)")).toBe(songKey("kanye west", "Donda"));
    expect(songKey("Burial", "Untrue - Remastered")).toBe(songKey("Burial", "Untrue"));
  });
  it("keeps sequels apart", () => {
    expect(songKey("Kanye West", "Donda 2")).not.toBe(songKey("Kanye West", "Donda"));
  });
});

describe("sameSong", () => {
  it("needs artist AND title", () => {
    expect(sameSong({ artist: "Burial", title: "Untrue" }, { artist: "burial", title: "UNTRUE" })).toBe(true);
    expect(sameSong({ artist: "Burial", title: "Untrue" }, { artist: "Burial", title: "Kindred" })).toBe(false);
    expect(sameSong({ artist: "Burial", title: "Untrue" }, { artist: "Four Tet", title: "Untrue" })).toBe(false);
  });
  it("tolerates billing and edition suffixes, not sequels", () => {
    expect(sameSong({ artist: "Burna Boy", title: "Love, Damini" }, { artist: "Burna Boy & Wizkid", title: "Love, Damini (Deluxe)" })).toBe(true);
    expect(sameSong({ artist: "Kanye West", title: "Donda" }, { artist: "Kanye West", title: "Donda 2" })).toBe(false);
  });
});

describe("matchable", () => {
  it("is false when a name normalises to nothing, so a step naming it could never tick", () => {
    expect(matchable({ artist: "Burial", title: "Untrue" })).toBe(true);
    // Non-Latin scripts keep their letters (lib/match), so they still match.
    expect(matchable({ artist: "坂本龍一", title: "async" })).toBe(true);
    for (const title of ["- (Subtract)", "÷", "+", "(untitled)", "[ ]"]) {
      expect(matchable({ artist: "Ed Sheeran", title }), title).toBe(false);
      // The reason it matters: the record isn't even the same song as itself.
      expect(sameSong({ artist: "Ed Sheeran", title }, { artist: "Ed Sheeran", title })).toBe(false);
    }
    expect(matchable({ artist: "!!!", title: "Myth Takes" })).toBe(false);
  });
});

describe("releaseMatchesFilter", () => {
  const untrue = rel("Burial", "Untrue", {
    genre: "Electronic / UK Garage",
    tags: ["dubstep", "night bus", "2000s"],
    mood: "melancholic",
    release_date: "2007-11-05",
    label: "Hyperdub",
  });

  it("matches nothing with an empty filter", () => {
    expect(releaseMatchesFilter(untrue, {})).toBe(false);
    expect(releaseMatchesFilter(untrue, { genre: undefined, mood: undefined })).toBe(false);
    // Stored filters come back from JSON with nulls.
    expect(releaseMatchesFilter(untrue, { mood: null } as never)).toBe(false);
    expect(releaseMatchesFilter(rel("A", "B"), { mood: null } as never)).toBe(false);
  });

  describe("genre", () => {
    it("ignores case and punctuation: hip-hop finds Hip-Hop/Rap", () => {
      expect(releaseMatchesFilter(rel("A", "B", { genre: "Hip-Hop/Rap" }), { genre: "hip-hop" })).toBe(true);
      expect(releaseMatchesFilter(rel("A", "B", { genre: "Hip Hop" }), { genre: "HIP-HOP" })).toBe(true);
      expect(releaseMatchesFilter(rel("A", "B", { genre: "R&B / Neo-Soul" }), { genre: "r&b" })).toBe(true);
    });
    it("matches when the genre contains the filter", () => {
      expect(releaseMatchesFilter(untrue, { genre: "uk garage" })).toBe(true);
      expect(releaseMatchesFilter(untrue, { genre: "electronic" })).toBe(true);
    });
    it("falls back to tags when the genre is missing", () => {
      const noGenre = rel("A", "B", { genre: null, tags: ["Trip-Hop", "bristol"] });
      expect(releaseMatchesFilter(noGenre, { genre: "trip hop" })).toBe(true);
      expect(releaseMatchesFilter(untrue, { genre: "dubstep" })).toBe(true);
    });
    it("fails with no genre and no matching tag", () => {
      expect(releaseMatchesFilter(rel("A", "B", { genre: null, tags: [] }), { genre: "jazz" })).toBe(false);
      expect(releaseMatchesFilter(untrue, { genre: "jazz" })).toBe(false);
    });
    it("tolerates a release with no tags array", () => {
      const broken = rel("A", "B", { genre: "Jazz" });
      delete (broken as Partial<Release>).tags;
      expect(releaseMatchesFilter(broken, { genre: "jazz" })).toBe(true);
    });
    it("a filter genre of only punctuation matches nothing", () => {
      expect(releaseMatchesFilter(untrue, { genre: "" })).toBe(false);
      expect(releaseMatchesFilter(untrue, { genre: " -/ " })).toBe(false);
    });
  });

  describe("mood", () => {
    it("is exact", () => {
      expect(releaseMatchesFilter(untrue, { mood: "melancholic" })).toBe(true);
      expect(releaseMatchesFilter(untrue, { mood: "euphoric" })).toBe(false);
      expect(releaseMatchesFilter(rel("A", "B", { mood: null }), { mood: "melancholic" })).toBe(false);
    });
  });

  describe("decade", () => {
    const on = (date: string) => rel("A", "B", { release_date: date });
    it("covers decade..decade+9", () => {
      expect(releaseMatchesFilter(on("1990-01-01"), { decade: 1990 })).toBe(true);
      expect(releaseMatchesFilter(on("1999-12-31"), { decade: 1990 })).toBe(true);
      expect(releaseMatchesFilter(on("1995"), { decade: 1990 })).toBe(true);
    });
    it("excludes the years either side", () => {
      expect(releaseMatchesFilter(on("1989-12-31"), { decade: 1990 })).toBe(false);
      expect(releaseMatchesFilter(on("2000-01-01"), { decade: 1990 })).toBe(false);
      expect(releaseMatchesFilter(on("1989-06-01"), { decade: 1980 })).toBe(true);
    });
    it("fails on an unreadable date", () => {
      expect(releaseMatchesFilter(on(""), { decade: 1990 })).toBe(false);
      expect(releaseMatchesFilter(on("unknown"), { decade: 1990 })).toBe(false);
    });
  });

  describe("artist", () => {
    it("uses lib/match artistMatches (features and billing tolerated)", () => {
      expect(releaseMatchesFilter(rel("Burna Boy & Wizkid", "X"), { artist: "Burna Boy" })).toBe(true);
      expect(releaseMatchesFilter(rel("Beyoncé", "Lemonade"), { artist: "beyonce" })).toBe(true);
      expect(releaseMatchesFilter(untrue, { artist: "Four Tet" })).toBe(false);
      expect(releaseMatchesFilter(untrue, { artist: "" })).toBe(false);
    });
  });

  describe("label", () => {
    it("is case-insensitive equality", () => {
      expect(releaseMatchesFilter(untrue, { label: "hyperdub" })).toBe(true);
      expect(releaseMatchesFilter(untrue, { label: "  HYPERDUB " })).toBe(true);
      expect(releaseMatchesFilter(untrue, { label: "Hyper" })).toBe(false);
    });
    it("never matches a release without a label", () => {
      expect(releaseMatchesFilter(rel("A", "B", { label: null }), { label: "Warp" })).toBe(false);
      expect(releaseMatchesFilter(rel("A", "B"), { label: "Warp" })).toBe(false);
      expect(releaseMatchesFilter(rel("A", "B", { label: "" }), { label: "" })).toBe(false);
    });
  });

  it("needs every set field to match", () => {
    expect(releaseMatchesFilter(untrue, { genre: "electronic", decade: 2000, mood: "melancholic" })).toBe(true);
    expect(releaseMatchesFilter(untrue, { genre: "electronic", decade: 1990 })).toBe(false);
    expect(releaseMatchesFilter(untrue, { mood: "melancholic", label: "Warp" })).toBe(false);
  });
});
