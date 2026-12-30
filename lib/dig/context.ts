import { getCrates, getFavorites } from "../collection";
import { recordKey } from "../identity";
import { buildTaste } from "../quests/client";
import { buildList, parse, type Parsed } from "../selector";
import type { Release } from "../types";
import { anyShelf, getShelf } from "./shelf";
import { slim, type Exchange, type ShelfAnswer } from "./talk";
import { IN_ASKED_CRATE, IN_CRATE, type DigAsk, type DigEnd, type DigRecord } from "./types";

/**
 * The page's half of a question: who is asking, which of the records named in
 * the answer it holds already, and what to say when there is no answer.
 * Loaded with the panel.
 */

const FRESH = 160;

/** What the Selector may know about them. Only sent with a question they asked. */
export function whoIsAsking(playing: Release | null, crate?: string): Partial<DigAsk> {
  const taste = buildTaste();
  const newest = [...getShelf()].sort((a, b) => (a.release_date < b.release_date ? 1 : -1)).slice(0, FRESH);
  return {
    ...(playing ? { playing: slim(playing) } : {}),
    ...(crate ? { crate } : {}),
    crates: getCrates()
      .filter((c) => c.releases.length)
      // The one being asked about is never one of those left out.
      .sort((a, b) => Number(b.name === crate) - Number(a.name === crate))
      .slice(0, 12)
      .map((c) => {
        const most = c.name === crate ? IN_ASKED_CRATE : IN_CRATE;
        return { name: c.name, records: c.releases.slice(0, most).map(slim), ...(c.releases.length > most ? { all: c.releases.length } : {}) };
      }),
    loved: getFavorites().slice(0, 40).map(slim),
    taste: { genres: taste.genres, moods: taste.moods },
    fresh: newest.map(slim),
    now: new Date().toLocaleString("en-GB", { weekday: "long", hour: "numeric", minute: "2-digit", hour12: true }),
  };
}

/**
 * The page's own copy of a record the server names. Hearts, crates and the
 * player all go by a record's id, and the wall's copy may have come from
 * somewhere else than the server's.
 */
export function finder(also: () => readonly Release[]): (r: DigRecord) => Release | null {
  return ({ release, id }) => {
    const held = [...also(), ...getShelf(), ...getCrates().flatMap((c) => c.releases), ...getFavorites()];
    if (id) return held.find((r) => r.id === id) ?? null;
    if (!release) return null;
    const key = recordKey(release.artist, release.title);
    return held.find((r) => recordKey(r.artist, r.title) === key) ?? release;
  };
}

const DECADE: Record<string, string> = { "200": "the 2000s", "201": "the 2010s", "202": "the 2020s" };
const listed = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** A follow-up keeps what it doesn't replace: "older" after "house" is older house. */
export function carry(questions: readonly string[]): Parsed {
  return questions.map(parse).reduce((held, now) => ({
    moods: now.moods.length ? now.moods : held.moods,
    genres: now.genres.length ? now.genres : held.genres,
    decades: now.decades.length ? now.decades : held.decades,
    freeText: now.genres.length || now.moods.length ? now.freeText : `${held.freeText} ${now.freeText}`,
  }));
}

const WHY: Partial<Record<DigEnd, string>> = {
  busy: "That’s a lot of questions for one hour, so this one is matched by keyword.",
  crowded: "Everybody is asking the Selector something at once, so this one is matched by keyword.",
  failed: "The Selector can’t be reached right now, so this is matched by keyword.",
};

/** Matched by the words alone, with no model at all. */
export async function byKeyword(question: string, before: readonly Exchange[], { how, picture }: { how: DigEnd; picture: boolean }): Promise<ShelfAnswer> {
  if (picture && !question) return { reply: how === "off" ? "There’s nobody here who can look at a picture. Tell me about it instead." : "I couldn’t look at that just now. Try again in a moment, or tell me about it instead.", sets: [] };
  const asked = carry([...before.slice(-4).map((x) => x.text), question].filter(Boolean));
  const found = buildList([...(await anyShelf())], asked, 12);
  const heard = [...asked.moods, ...asked.genres.map((g) => g.toLowerCase()), ...asked.decades.map((d) => DECADE[d] ?? `the ${d.slice(2)}0s`)];
  const why = WHY[how] ? `${WHY[how]} ` : "";
  if (!found.length) return { reply: `${why}Nothing on the shelf matches that. Try a mood, a genre or a decade.`, sets: [], next: ["dreamy, late at night", "90s hip-hop", "euphoric house"] };
  return { reply: `${why}${heard.length ? `Going by ${listed(heard)}, here’s what’s on the shelf.` : "Here’s what’s on the shelf for those words."}`, sets: [{ picks: found.map((release) => ({ release })) }] };
}

