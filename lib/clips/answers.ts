/**
 * What Clips can say about a record without asking anybody: what's on its
 * sleeve, what it was built from, and what sits near it on the shelf. The chat
 * answers its own chips from here, and falls back to here when there is no
 * model to ask.
 */
import { formatTimecode } from "@/lib/samples-media";
import type { Release } from "@/lib/types";
import { flipClip, similar, type Clip, type FlipSeed } from "./feed";

export type Topic = "about" | "like" | "samples";
export interface Answer {
  text: string;
  records: Release[];
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const yearOf = (r: Release) => (r.release_date.startsWith("1900") ? "" : r.release_date.slice(0, 4));
const stop = (s: string) => (/[.!?…”"]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** Songs on either side of this record in the sample catalogue. */
export function sampleFacts(r: Pick<Release, "artist" | "title">, flips: readonly FlipSeed[]): { from: FlipSeed[]; into: FlipSeed[] } {
  return {
    from: flips.filter((f) => same(f.title, r.title) && same(f.artist, r.artist)),
    into: flips.filter((f) => same(f.sourceTitle, r.title) && same(f.sourceArtist, r.artist)),
  };
}

/** Other songs built like this one: the same hands, the same source, about the same time. */
function kin(song: Release, source: Release, flips: readonly FlipSeed[]): FlipSeed[] {
  const year = Number(song.release_date.slice(0, 4));
  const names = new Set<string>();
  return flips
    .filter((f) => !same(f.title, song.title))
    .map((f) => ({ f, s: (same(f.artist, song.artist) ? 5 : 0) + (same(f.sourceArtist, source.artist) ? 4 : 0) - Math.abs(Number(f.year) - year) / 2 }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.f)
    .filter(({ artist }) => {
      const who = artist.toLowerCase();
      return !names.has(who) && names.add(who);
    })
    .slice(0, 3);
}

export function topicsFor(clip: Clip): { id: Topic; ask: string }[] {
  if (clip.kind === "flip")
    return [
      { id: "about", ask: "What did they take?" },
      { id: "samples", ask: "Who else used it?" },
      { id: "like", ask: "More like this" },
    ];
  return [
    { id: "about", ask: "What’s the story?" },
    { id: "like", ask: "More like this" },
    { id: "samples", ask: "Any samples?" },
  ];
}

export function answer(topic: Topic, clip: Clip, pool: readonly Release[], flips: readonly FlipSeed[]): Answer {
  const r = clip.release;
  if (topic === "like") {
    if (clip.kind === "flip") {
      const near = kin(clip.release, clip.source, flips);
      return { text: near.length ? `Out of the same crates: ${list(near.map((f) => `${f.title} by ${f.artist}, from ${f.sourceTitle}`))}.` : "Nothing else in the sample catalogue sits near it.", records: near.map((f) => flipClip(f).release) };
    }
    const near = similar(r, pool, 3);
    return near.length
      ? { text: `Try ${list(near.map((x) => `${x.title} by ${x.artist}`))}.`, records: near }
      : { text: "Nothing on the shelf sits close to this one.", records: [] };
  }
  if (clip.kind === "flip") {
    if (topic === "samples") {
      const others = flips.filter((f) => same(f.sourceTitle, clip.source.title) && same(f.sourceArtist, clip.source.artist) && !same(f.title, r.title)).slice(0, 4);
      return others.length
        ? { text: `${clip.source.title} also turns up in ${list(others.map((f) => `${f.title} by ${f.artist} (${f.year})`))}.`, records: others.map((f) => flipClip(f).release) }
        : { text: `In Pulsar’s catalogue, ${r.title} is the only song built on it. There may be others.`, records: [] };
    }
    const at = clip.at ? ` It’s ${formatTimecode(clip.at[1])} into ${clip.source.title}, and you hear it ${formatTimecode(clip.at[0])} into ${r.title}.` : "";
    return { text: `${clip.note ? stop(clip.note) : `${r.title} samples ${clip.source.title} by ${clip.source.artist}.`}${at}`, records: [] };
  }
  const { from, into } = sampleFacts(r, flips);
  if (topic === "samples") {
    const bits: string[] = [];
    if (from.length) bits.push(`${r.title} samples ${list(from.slice(0, 3).map((f) => `${f.sourceTitle} by ${f.sourceArtist}`))}.`);
    if (into.length) bits.push(`${list(into.slice(0, 3).map((f) => `${f.title} by ${f.artist}`))} ${into.length > 1 ? "were" : "was"} built from it.`);
    return {
      text: bits.join(" ") || "None that Pulsar knows of. Its catalogue covers famous samples, so that isn’t a promise.",
      records: [...from.slice(0, 3).map((f) => flipClip(f)).flatMap((c) => (c.kind === "flip" ? [c.source] : [])), ...into.slice(0, 3).map((f) => flipClip(f).release)],
    };
  }
  const facts = [yearOf(r) && `it came out in ${yearOf(r)}`, r.genre && `it’s filed under ${r.genre}`, r.mood && `the mood is ${r.mood.toLowerCase()}`].filter(Boolean) as string[];
  return { text: [r.curator_note && stop(r.curator_note), facts.length ? `${facts[0][0].toUpperCase()}${list(facts).slice(1)}.` : ""].filter(Boolean).join(" "), records: [] };
}

/** The nearest topic to a question in somebody's own words, or null. */
export function topicOf(question: string): Topic | null {
  const q = question.toLowerCase();
  if (/sampl|built|loop|interpolat|flip|took|taken|break\b/.test(q)) return "samples";
  if (/like this|similar|else|next|more|recommend|another/.test(q)) return "like";
  if (/what|who|when|story|about|why|year|genre|mood|made/.test(q)) return "about";
  return null;
}
