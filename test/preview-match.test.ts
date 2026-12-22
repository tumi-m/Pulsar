import { describe, it, expect } from "vitest";
import {
  isCompilation,
  artistMatches,
  titleCloseness,
  candidateAcceptable,
  pickPreview,
  previewCaching,
  previewGoodFor,
  PREVIEW_GOOD_FOR,
  titleNear,
} from "@/lib/preview-match";

/**
 * The bug these pin down: every result in a Selector search for "dreamy
 * chillwave for a late-night drive" was a "Various Artists" compilation, and
 * every one of them showed "No preview available".
 *
 * The preview resolver required the candidate track's artist to match the
 * release's artist. On a compilation the store credits each TRACK to its actual
 * performer, so the comparison was always "Tame Impala" vs "Various Artists" —
 * false, every time, for every candidate. No compilation could ever play.
 */

describe("isCompilation", () => {
  it("recognises the ways stores credit a compilation", () => {
    for (const s of ["Various Artists", "various artists", "Various Artist", "VA", "V.A.", "Various", "  Compilation  "]) {
      expect(isCompilation(s), s).toBe(true);
    }
  });

  it("does not mistake a real artist for one", () => {
    for (const s of ["Various Production", "Vampire Weekend", "Va Va Voom", "Toro y Moi", ""]) {
      expect(isCompilation(s), s).toBe(false);
    }
  });
});

describe("the original failure", () => {
  it("rejected every real performer on a compilation", () => {
    // This is what shipped: the guard could never pass.
    for (const performer of ["Tame Impala", "Washed Out", "Toro y Moi", "Ariana Grande"]) {
      expect(artistMatches(performer, "Various Artists"), performer).toBe(false);
    }
  });

  it("now accepts them when the ALBUM is the one we asked for", () => {
    expect(
      candidateAcceptable({
        wantedArtist: "Various Artists",
        wantedTitle: "Chill Drives",
        candidateArtist: "Tame Impala",
        candidateAlbum: "Chill Drives",
      })
    ).toBe(true);
  });

  it("still refuses a track from a DIFFERENT album", () => {
    // Dropping the artist check must not become "accept anything".
    expect(
      candidateAcceptable({
        wantedArtist: "Various Artists",
        wantedTitle: "Chill Drives",
        candidateArtist: "Tame Impala",
        candidateAlbum: "Currents",
      })
    ).toBe(false);
  });
});

describe("compilation series", () => {
  it("refuses another volume of the same series", () => {
    expect(
      candidateAcceptable({
        wantedArtist: "Various Artists",
        wantedTitle: "Chill Drives",
        candidateArtist: "Tame Impala",
        candidateAlbum: "Chill Drives, Vol. 2",
      })
    ).toBe(false);
  });

  it("still accepts an edition of the same record", () => {
    expect(
      candidateAcceptable({
        wantedArtist: "Various Artists",
        wantedTitle: "Chill Drives",
        candidateArtist: "Tame Impala",
        candidateAlbum: "Chill Drives (Deluxe)",
      })
    ).toBe(true);
  });
});

describe("normal releases are unaffected", () => {
  it("still requires the artist to match", () => {
    expect(
      candidateAcceptable({
        wantedArtist: "Burial",
        wantedTitle: "Untrue",
        candidateArtist: "Some Other Act",
        candidateAlbum: "Untrue",
      })
    ).toBe(false);
  });

  it("accepts the right artist", () => {
    expect(
      candidateAcceptable({
        wantedArtist: "Burial",
        wantedTitle: "Untrue",
        candidateArtist: "Burial",
        candidateAlbum: "Untrue",
      })
    ).toBe(true);
  });

  it("tolerates featured-artist credits", () => {
    expect(artistMatches("Beyoncé feat. Jay-Z", "Beyoncé")).toBe(true);
  });
});

describe("titleCloseness", () => {
  it("scores exact above partial above unrelated", () => {
    expect(titleCloseness("Chill Drives", "Chill Drives")).toBe(2);
    expect(titleCloseness("Chill Drives (Deluxe)", "Chill Drives")).toBe(2);
    expect(titleCloseness("Chill Drives, Vol. 2", "Chill Drives")).toBe(1);
    expect(titleCloseness("Pop Drive", "Chill Drives")).toBe(0);
  });
});

describe("the wrong song by the right artist", () => {
  const pick = (artist: string, title: string, found: [artist: string, album: string, track: string][]) =>
    pickPreview(found, { artist, title }, ([a, al, t]) => ({ artist: a, album: al, track: t, url: "https://x/y.m4a" }))?.[2] ?? null;

  it("plays nothing rather than another of their records", () => {
    expect(pick("Burial", "Untrue", [["Burial", "Rival Dealer", "Come Down to Us"]])).toBeNull();
  });

  it("takes any track of the album asked for", () => {
    expect(pick("Burial", "Untrue", [["Burial", "Rival Dealer", "Hiders"], ["Burial", "Untrue", "Archangel"]])).toBe("Archangel");
  });

  it("prefers the album's own track to a song of that name somewhere else", () => {
    expect(pick("Air", "Moon Safari", [["Air", "Best Of", "Moon Safari"], ["Air", "Moon Safari", "La femme d'argent"]])).toBe("La femme d'argent");
  });

  it("keeps volumes, sequels and compilations apart", () => {
    expect(pick("Kanye West", "Donda", [["Kanye West", "Donda 2", "True Love"]])).toBeNull();
    expect(pick("Various Artists", "Chill Drives", [["Tame Impala", "Chill Drives, Vol. 2", "Let It Happen"]])).toBeNull();
    expect(titleNear("Come Together - Remastered 2009", "Come Together")).toBe(1);
    expect(titleNear("Heroes - 2017 Remaster", "Heroes")).toBe(1);
  });

  it("does not find a one-letter name inside every other", () => {
    expect(titleNear("Next to Me", "x")).toBe(0);
    expect(titleNear("x (Deluxe)", "x")).toBe(2);
  });

  it("can match a name that is only signs", () => {
    expect(titleNear("( )", "( )")).toBe(2);
    expect(titleNear("÷ (Deluxe)", "÷")).toBe(2);
  });

  it("skips a match with nothing to play", () => {
    expect(pickPreview([{ url: undefined }, { url: "https://x/2" }], { artist: "Air", title: "Talkie Walkie" }, (c) => ({ artist: "Air", album: "Talkie Walkie", track: "Venus", url: c.url }))?.url).toBe("https://x/2");
  });
});

describe("how long an address works for", () => {
  const now = 1_767_000_000_000;
  const signed = (inSeconds: number) => `https://cdnt-preview.dzcdn.net/api/1/1/a.mp3?hdnea=exp=${now / 1000 + inSeconds}~acl=/api/1/1/a.mp3*~data=user_id=0~hmac=1234567890`;

  it("is as long as its signature says, less a minute", () => {
    expect(previewGoodFor([signed(900)], now)).toBe(840);
  });
  it("is the shortest of an album's", () => {
    expect(previewGoodFor([signed(900), null, signed(300)], now)).toBe(240);
  });
  it("is nothing once it has run out, and then it isn't kept", () => {
    expect(previewGoodFor([signed(-10)], now)).toBe(0);
    expect(previewCaching(0)).toEqual({ "Cache-Control": "no-store" });
  });
  it("is a day for one that isn't signed, and minutes for a Deezer one that doesn't say", () => {
    expect(previewGoodFor(["https://audio-ssl.itunes.apple.com/a/b/mzaf_1.plus.aac.p.m4a"], now)).toBe(PREVIEW_GOOD_FOR);
    expect(previewGoodFor(["https://cdns-preview-1.dzcdn.net/stream/c-1.mp3"], now)).toBe(300);
  });
});
