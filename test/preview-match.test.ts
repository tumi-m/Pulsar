import { describe, it, expect } from "vitest";
import { isCompilation, pickPreview, previewCaching, previewGoodFor, PREVIEW_GOOD_FOR } from "@/lib/preview-match";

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

describe("a compilation", () => {
  const plays = (artist: string, album: string) => pickPreview([{ artist, album }], { artist: "Various Artists", title: "Chill Drives" }, (c) => ({ ...c, track: "Let It Happen", url: "https://x/y.m4a" })) !== null;

  it("plays a track by whoever is on it", () => {
    for (const performer of ["Tame Impala", "Washed Out", "Toro y Moi"]) expect(plays(performer, "Chill Drives"), performer).toBe(true);
    expect(plays("Tame Impala", "Chill Drives (Deluxe)")).toBe(true);
  });
  it("and not from another album, or another volume of it", () => {
    expect(plays("Tame Impala", "Currents")).toBe(false);
    expect(plays("Tame Impala", "Chill Drives, Vol. 2")).toBe(false);
  });
});

describe("the wrong song by the right artist", () => {
  const pick = (artist: string, title: string, found: [artist: string, album: string, track: string][]) =>
    pickPreview(found, { artist, title }, ([a, al, t]) => ({ artist: a, album: al, track: t, url: "https://x/y.m4a" }))?.hit[2] ?? null;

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
  });

  it("needs the right artist, and minds who else is in the credit", () => {
    expect(pick("Burial", "Untrue", [["Some Other Act", "Untrue", "Archangel"]])).toBeNull();
    expect(pick("Beyoncé feat. Jay-Z", "Crazy in Love", [["Beyoncé", "Dangerously in Love", "Crazy in Love"]])).toBe("Crazy in Love");
  });

  it("takes the song as it was made before a remix or a live one, and says whether it did", () => {
    const from: [string, string, string][] = [["Adele", "Hello (Remixes)", "Hello (Dance Mix)"], ["Adele", "Live in New York", "Hello (Live)"], ["Adele", "25", "Hello"]];
    expect(pick("Adele", "Hello", from)).toBe("Hello");
    const sure = (rows: typeof from) => pickPreview(rows, { artist: "Adele", title: "Hello" }, ([a, al, t]) => ({ artist: a, album: al, track: t, url: "https://x/y.m4a" }))?.sure ?? 0;
    expect(sure(from)).toBeGreaterThan(sure(from.slice(0, 2)));
  });

  it("skips a match with nothing to play", () => {
    expect(pickPreview([{ url: undefined }, { url: "https://x/2" }], { artist: "Air", title: "Talkie Walkie" }, (c) => ({ artist: "Air", album: "Talkie Walkie", track: "Venus", url: c.url }))?.hit.url).toBe("https://x/2");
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
