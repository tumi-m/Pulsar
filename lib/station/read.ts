import { line, weights } from "../dig/ask";
import type { Fate, StationAsk } from "./types";

/** Played songs it is told about: the last few hours. */
const REMEMBERED = 80;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const FATES: readonly Fate[] = ["heard", "skipped", "loved"];

function named(v: unknown): { artist: string; title: string } | null {
  if (!isObject(v)) return null;
  const r = { artist: line(v.artist, 120), title: line(v.title, 160) };
  return r.artist && r.title ? r : null;
}

export function readStation(body: unknown): StationAsk | null {
  if (!isObject(body)) return null;
  const seed = named(body.seed);
  if (!seed || !isObject(body.seed)) return null;
  const year = line(body.seed.year, 4);
  const genre = line(body.seed.genre, 40);
  const list = (v: unknown, most: number) => (Array.isArray(v) ? v.slice(-most) : []);
  return {
    seed: { ...seed, ...(/^\d{4}$/.test(year) && year !== "1900" ? { year } : {}), ...(genre ? { genre } : {}) },
    played: list(body.played, REMEMBERED).flatMap((p) => {
      const r = named(p);
      return r ? [{ ...r, how: FATES.find((f) => f === (p as Record<string, unknown>).how) ?? "heard" }] : [];
    }),
    coming: list(body.coming, 20).flatMap((p) => named(p) ?? []),
    taste: isObject(body.taste) ? { genres: weights(body.taste.genres), moods: weights(body.taste.moods) } : undefined,
    now: line(body.now, 40) || undefined,
  };
}
