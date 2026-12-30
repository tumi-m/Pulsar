import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sampleLinks } from "@/lib/lookup/samples";
import { _resetMusicbrainz } from "@/lib/musicbrainz";
import { sameRecord, sameTaker } from "@/lib/samples-match";

const rel = (artist: string, title: string, direction = "forward") => ({ type: "samples material", direction, recording: { id: title, title, "artist-credit": [{ name: artist }] } });

beforeEach(_resetMusicbrainz);
afterEach(() => vi.unstubAllGlobals());

// Every pair here was on a page twice: the book's name for it, and MusicBrainz's.
it.each([
  ["James Brown", "Funky Drummer", "James Brown", "Funky Drummer, Part 1"],
  ["The Isley Brothers", "Footsteps in the Dark", "The Isley Brothers", "Footsteps in the Dark, Parts 1 & 2"],
  ["The Isley Brothers", "That Lady, Pts. 1 & 2", "The Isley Brothers", "That Lady, Part 1"],
  ["Ray Charles", "I Got a Woman", "Ray Charles", "I’ve Got a Woman"],
  ["The Escorts", "I Can't Stand (To See You Cry)", "The Escorts", "I Can’t Stand to See You Cry"],
  ["Junior Walker & the All Stars", "Shoot Your Shot", "Jr. Walker & the All Stars", "Shoot Your Shot"],
  ["Tom Tom Club", "Genius of Love", "Tom Tom Club", "Genius of Love (extended mix)"],
  ["N.W.A", "F*** tha Police", "N.W.A", "Fuck tha Police"],
])("%s – %s is %s – %s", (a, t, b, u) => {
  expect(sameRecord({ artist: a, title: t }, { artist: b, title: u })).toBe(true);
  expect(sameRecord({ artist: b, title: u }, { artist: a, title: t })).toBe(true);
});

it.each([
  ["Pink Floyd", "Another Brick in the Wall, Pt. 1", "Pink Floyd", "Another Brick in the Wall, Pt. 2"],
  ["James Brown", "Funky Drummer", "James Brown", "Funky President"],
  ["James Brown", "Funky Drummer", "Clyde Stubblefield", "Funky Drummer"],
  ["Kanye West", "Bound 2", "Kanye West", "Bound"],
  ["N.W.A", "F*** tha Police", "N.W.A", "Funk tha Party"],
])("%s – %s isn't %s – %s", (a, t, b, u) => expect(sameRecord({ artist: a, title: t }, { artist: b, title: u })).toBe(false));

it("keeps a remix that took something apart from the song that didn't", () => {
  expect(sameTaker({ artist: "Ice Cube", title: "Check Yo Self (The Message Remix)" }, { artist: "Ice Cube", title: "Check Yo Self" })).toBe(false);
  expect(sameTaker({ artist: "Ice Cube", title: "Check Yo Self" }, { artist: "Ice Cube", title: "Check Yo Self (album version)" })).toBe(true);
});

it("a page has each source once, by the book's name for it", async () => {
  vi.stubGlobal("fetch", async (url: string) =>
    String(url).includes("query=")
      ? Response.json({ recordings: [{ id: "one", title: "Mama Said Knock You Out", "artist-credit": [{ name: "LL Cool J" }], releases: [{ id: "a" }] }] })
      : Response.json({ relations: [rel("James Brown", "Funky Drummer, Part 1"), rel("Chicago Gangsters", "Gangster Boogie"), rel("James Brown", "Funky Drummer (Bonus Beat Reprise)")] })
  );
  const { samples } = await sampleLinks("LL Cool J", "Mama Said Knock You Out");
  const taken = samples.filter((s) => s.role === "samples").map((s) => s.title);
  expect(taken.filter((t) => t.startsWith("Funky Drummer"))).toEqual(["Funky Drummer"]);
  expect(taken).toContain("Gangster Boogie");
});
