import { describe, expect, it } from "vitest";
import { alike, artistFit, CLOSE, EDITION, fit, holds, pick, SAME, titleFit, VERSION } from "@/lib/identity";

/** Pairs a catalogue really puts side by side, and what a person says to each. */
const WHO: [want: string, got: string, fit: number][] = [
  ["ABBA", "Black Sabbath", 0],
  ["Nas", "Jonas Brothers", 0],
  ["Nas", "Marianas Trench", 0],
  ["Air", "Fairuz", 0],
  ["Air", "On Air", 0],
  ["Air", "Air Supply", 0],
  ["Air", "Air & Beth Hirsch", 2],
  ["Prince", "Prince Royce", 0],
  ["Prince", "Prince & The Revolution", 2],
  ["Prince & The Revolution", "Prince", 2],
  ["Queen", "Queen Naija", 0],
  ["Queen", "Queen & David Bowie", 2],
  ["Queen", "ARTI Queen", 0],
  ["Johnny Cash", "The Ghost of Johnny Cash", 0],
  ["Electric Light Orchestra", "ELO Part II", 0],
  ["Earth, Wind & Fire", "Earth Wind and Fire", 3],
  ["The Notorious B.I.G.", "Notorious BIG", 3],
  ["Jay-Z", "JAŸ-Z", 3],
  ["Jay-Z & Kanye West", "Kanye West & JAY-Z", 3],
  ["Jimi Hendrix", "The Jimi Hendrix Experience", 1],
  ["David Bowie", "David Bowie Experience", 1],
  ["Simon & Garfunkel", "Simon and Garfunkel", 3],
  ["Tyler, The Creator", "Tyler, The Creator", 3],
  ["The The", "The The", 3],
  ["The The", "The Perrys", 0],
  ["P!nk", "Pink", 3],
  ["AC/DC", "ACDC", 3],
  ["Kanye West", "Kanye West, JAY-Z & Rihanna", 2],
  ["宇多田ヒカル", "宇多田ヒカル", 3],
  ["Utada Hikaru", "Hikaru Utada", 3],
  ["Sugarhill Gang", "The Sugarhill Gang", 3],
  ["Incredible Bongo Band", "Michael Viner's Incredible Bongo Band", 1],
  ["Mø", "MØ", 3],
  ["Burna Boy", "Wizkid & Burna Boy", 1],
  ["The Police", "Juan Enrique Rabling & Police", 1],
  ["Kanye West & Jay-Z", "Jay-Z", 1],
  ["!!!", "!!!", 3],
  ["Chic", "Pimp Chic!", 0],
  ["Bob Marley & The Wailers", "Bob Marley", 2],
  ["Kool & The Gang", "Kool and the Gang", 3],
  ["Beyoncé", "Beyoncé feat. JAY-Z", 2],
  ["Derek and the Dominos", "Derek & The Dominos", 3],
  ["Queen", "Queen (Band)", 3],
  ["Burna Boy Official", "Burna Boy", 3],
  ["Burna Boy", "", 0],
  ["Tame Impala", "Various Artists", 0],
];
const WHAT: [want: string, got: string, fit: number][] = [
  ["Donda", "Donda 2", 0],
  ["Donda", "Donda (Deluxe)", 3],
  ["Donda", "Donda Deluxe", 3],
  ["Hello", "Hello - Single", 4],
  ["Hello", "Hello (Live) - Single", 1],
  ["Led Zeppelin", "Led Zeppelin II", 0],
  ["Led Zeppelin II", "Led Zeppelin II (Remastered)", 3],
  ["Home", "Home Again", 0],
  ["Greatest Hits", "Greatest Hits II", 0],
  ["What's The Story Morning Glory", "(What's the Story) Morning Glory?", 4],
  ["Morning Glory", "(What's The Story) Morning Glory? [Deluxe Remastered Edition]", 2],
  ["1989", "1989 (Taylor's Version) [Deluxe]", 1],
  ["1989 (Taylor's Version)", "1989 (Taylor's Version)", 4],
  ["1989 (Taylor's Version)", "1989", 1],
  ["÷", "÷ (Deluxe)", 3],
  ["÷", "x", 0],
  ["( )", "( )", 4],
  ["( )", "( ) (2022 Remaster)", 3],
  ["x", "x (Wembley Edition)", 3],
  ["Another Brick in the Wall, Pt. 2", "Another Brick In The Wall (Part II)", 4],
  ["Another Brick in the Wall, Pt. 2", "Another Brick in the Wall, Pt. 1", 0],
  ["Funky Drummer", "Funky Drummer (Pt. 1 & 2)", 2],
  ["Funky Drummer", "Funky Drummer (Bonus Beat Reprise)", 1],
  ["Space Oddity", "Space Oddity (2019 Mix)", 3],
  ["Love Story", "Love Story (Pop Mix) - Single", 1],
  ["Good Times", 'Good Times (Original 12" Mix; 2006 Remaster)', 3],
  ["Heroes", '"Heroes" (2017 Remaster)', 3],
  ["The Beatles", "The Beatles (The White Album)", 2],
  ["Legend", "Legend – The Best Of Bob Marley & The Wailers", 2],
  ["MTV Unplugged in New York", "MTV Unplugged In New York (Live Acoustic)", 4],
  ["Closer", "Closer (feat. Halsey)", 4],
  ["Closer", "Closer (feat. Halsey) [Remixes] - EP", 1],
  ["Juicy", "Juicy (2005 Remaster)", 3],
  ["Could You Be Loved", "Could You Be Loved (with LP Giobbi) - Single", 2],
  ["Doo Wop (That Thing)", "Doo Wop", 2],
  ["Doo Wop (That Thing)", "Doo Wop That Thing", 4],
  ["Vulindlela", "Vuli Ndlela", 4],
  ["i", "i - Single", 4],
  ["MM..FOOD", "MM...FOOD?", 4],
  ["good kid, m.A.A.d city", "good kid, m.A.A.d city (Deluxe Version)", 3],
  ["Selected Ambient Works Volume II", "Selected Ambient Works Vol. 2", 4],
  ["Selected Ambient Works Volume II", "Selected Ambient Works 85-92", 0],
  ["Weezer", "Weezer (Green Album)", 2],
  ["Weezer (Blue Album)", "Weezer (Green Album)", 0],
  ["Chandelier", "Chandelier (Piano Version)", 1],
  ["Waterloo", "Waterloo (Swedish Version)", 1],
  ["Crazy in Love", "Crazy in Love (Remix)", 1],
  ["Power", "Fight the Power", 0],
  ["The Queen Is Dead", "Queen Is Dead", 4],
  ["Paranoid", "Paranoid (2012 - Remaster)", 3],
  ["봄날", "봄날", 4],
  ["봄날", "Spring Day", 0],
  ["Changes", "Changes (1998 Greatest Hits) [Edit] [feat. Talent]", 2],
  ["One", "One (Songs Of Surrender)", 2],
  ["Seal", "Seal [1991]", 3],
  ["Seal", "Seal: Best 1991-2004 (Deluxe Version)", 2],
  ["Gangnam Style", "Gangnam Style (강남스타일)", 2],
  ["Love Story (Taylor's Version)", "Love Story (Taylor's Version) [Elvira Remix]", 1],
  ["Love Story (Taylor's Version)", "Love Story (Taylor’s Version)", 4],
  ["Every Breath You Take", "Every Breath You Take (Demo)", 1],
  ["Bully", "Donda", 0],
  ["Donda", "Donda Vol 2", 0],
  ["Donda", "", 0],
  ["", "Donda", 0],
  ["Café del Mar", "Cafe Del Mar", 4],
  ["夜に駆ける", "夜に駆ける", 4],
  ["Come Together", "Come Together - Remastered 2009", 3],
  ["Heroes", "Heroes (German Single Version) [2017 Remastered Version]", 1],
  ["GNX", "GNX - Single", 4],
  ["Power", "Power Trip", 0],
  ["The Miseducation of Lauryn Hill", "The Miseducation of Lauryn Hill Unplugged", 0],
  ["Chill Drives", "Chill Drives, Vol. 2", 0],
  ["Next to Me", "x", 0],
];

describe("is that them", () => {
  it.each(WHO)("%s, and %s: %i", (want, got, n) => expect(artistFit(want, got)).toBe(n));
});
describe("is that it", () => {
  it.each(WHAT)("%s, and %s: %i", (want, got, n) => expect(titleFit(want, got)).toBe(n));
});

describe("the best of what there is", () => {
  const best = (artist: string, title: string, from: [string, string][], least?: number) => pick(from, { artist, title }, ([a, t]) => ({ artist: a, title: t }), least)?.join(" – ") ?? null;

  it("is the record itself before an edition, and an edition before a longer name", () => {
    expect(best("Kanye West", "Donda", [["Kanye West", "Donda 2"], ["Kanye West", "Donda Deluxe"], ["Kanye West", "Donda"]])).toBe("Kanye West – Donda");
    expect(best("Kanye West", "Donda", [["Kanye West", "Donda Deluxe"]])).toBe("Kanye West – Donda Deluxe");
  });
  it("is the album before the EP Apple files under the same name", () => {
    expect(best("Hikaru Utada", "First Love", [["Hikaru Utada", "First Love - EP"], ["Hikaru Utada", "First Love"]])).toBe("Hikaru Utada – First Love");
    expect(best("Hikaru Utada", "First Love - EP", [["Hikaru Utada", "First Love"], ["Hikaru Utada", "First Love - EP"]])).toBe("Hikaru Utada – First Love");
  });
  it("isn't a live take unless that will do", () => {
    expect(best("Adele", "Hello", [["Adele", "Hello (Live)"]])).toBeNull();
    expect(best("Adele", "Hello", [["Adele", "Hello (Live)"]], VERSION)).toBe("Adele – Hello (Live)");
  });
  it("is never somebody else's, or somebody else being them", () => {
    expect(best("Kanye West", "Donda", [["Other", "Donda"]])).toBeNull();
    expect(best("Adele", "Hello", [["Karaoke Hits", "Hello (Made Famous by Adele)"], ["Hello Adele Tribute", "Hello"], ["Adele Karaoke", "Hello"]])).toBeNull();
    expect(fit({ artist: "David Bowie", title: "Heroes" }, { artist: "David Bowie Experience", title: "Heroes (Medley of Hits)" })).toBe(0);
  });
  it("is found whichever way round it is asked", () => {
    for (const [a, b, n] of WHAT) if (n === SAME || n === EDITION) expect(titleFit(b, a), `${b} | ${a}`).toBe(n);
    expect(alike({ artist: "Adele", title: "Hello (Live)" }, { artist: "Adele", title: "Hello" })).toBe(true);
    expect(CLOSE).toBeLessThan(EDITION);
  });
  it("doesn't take for ever over a name somebody made up to be slow", () => {
    const t0 = Date.now();
    for (const nasty of ["(".repeat(5_000), "a - ".repeat(5_000), `${"[(".repeat(2_000)}x${")]".repeat(2_000)}`, `${" feat. ".repeat(3_000)}`, "'s ".repeat(4_000)]) {
      titleFit(nasty, `${nasty}x`);
      artistFit(nasty, `${nasty}x`);
    }
    expect(Date.now() - t0).toBeLessThan(500);
  });
});

describe("a name in a longer line", () => {
  it("is there in whole words", () => {
    expect(holds("Adele - Hello (Official Music Video)", "Hello")).toBe(true);
    expect(holds("Othello, Act One", "Hello")).toBe(false);
    expect(holds("The Notorious B.I.G. - Juicy", "Notorious BIG")).toBe(true);
    expect(holds("anything", "")).toBe(false);
  });
});
