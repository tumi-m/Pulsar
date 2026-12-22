import { getCrates, getFavorites } from "../collection";
import { WAIT, within } from "../net";
import { learnedProfile, loadProfile } from "../taste";
import type { Release } from "../types";
import { getQuestState, isQuest } from "./store";
import type { Quest, QuestFilter, QuestStep, TasteSummary } from "./types";

/**
 * The quests panel's side of the API: what it sends about the listener, and
 * what it says when an answer doesn't come. Loaded with the panel, never with
 * the page.
 */

const byWeight = <T extends string>(rec: Partial<Record<T, number>>) =>
  (Object.entries(rec) as [T, number][]).filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]);

/** The strongest few, scaled so the strongest is 1 (the API takes 0..1). */
function weights(rec: Partial<Record<string, number>>, max: number): Record<string, number> | undefined {
  const top = byWeight(rec).slice(0, max);
  if (!top.length) return undefined;
  const peak = top[0][1];
  return Object.fromEntries(top.map(([k, w]) => [k, Math.round((w / peak) * 100) / 100]));
}

/** What this listener likes, from the survey, their crates and their favourites. */
export function buildTaste(): TasteSummary {
  const favorites = getFavorites();
  const crated = new Map<string, Release>();
  for (const c of getCrates()) for (const r of c.releases) crated.set(r.id, r);
  const saved = [...crated.values()];
  const profile = learnedProfile(loadProfile(), favorites, saved);

  const artists = new Map<string, number>();
  for (const r of [...favorites, ...saved]) artists.set(r.artist, (artists.get(r.artist) ?? 0) + 1);

  const board = getQuestState();
  return {
    genres: profile ? weights(profile.genres, 8) : undefined,
    moods: profile ? weights(profile.moods, 6) : undefined,
    topArtists: [...artists].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([a]) => a),
    crated: saved.slice(-30).map(({ artist, title }) => ({ artist, title })),
    avoidTitles: [...board.active.map((q) => q.title), ...board.badges.map((b) => b.title)].slice(0, 10),
  };
}

/** "in 40 seconds", "in 3 hours": when a refused request may be tried again. */
export function retryIn(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "in a minute";
  const say = (n: number, unit: string) => `in ${n} ${unit}${n === 1 ? "" : "s"}`;
  if (seconds < 90) return say(Math.ceil(seconds), "second");
  if (seconds < 5400) return say(Math.ceil(seconds / 60), "minute");
  return say(Math.ceil(seconds / 3600), "hour");
}

export type QuestAnswer = { ok: true; quest: Quest } | { ok: false; message: string; cancelled?: boolean };

/** Ask the quest master for a personal quest. Never throws. */
export async function requestQuest(signal: AbortSignal): Promise<QuestAnswer> {
  try {
    const res = await fetch("/api/quests/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taste: buildTaste() }),
      signal: within(WAIT.long, signal),
    });
    if (res.status === 429) {
      return { ok: false, message: `That's enough digging for now. Try again ${retryIn(Number(res.headers.get("Retry-After")))}.` };
    }
    if (!res.ok) return { ok: false, message: "The quest didn't come through. Try again." };
    const quest: unknown = ((await res.json()) as { quest?: unknown } | null)?.quest;
    if (!isQuest(quest)) return { ok: false, message: "The quest didn't come through. Try again." };
    return { ok: true, quest };
  } catch {
    if (signal.aborted) return { ok: false, message: "", cancelled: true };
    return { ok: false, message: "Couldn't reach Pulsar. Check your connection and try again." };
  }
}

/** A nudge for one step: the quest master's, else the one written with the step. */
export async function requestHint(quest: Quest, step: QuestStep): Promise<string> {
  const written = step.hint ?? "";
  try {
    const res = await fetch("/api/quests/hint", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Only what the route reads: release snapshots carry far more.
      body: JSON.stringify({
        stepId: step.id,
        quest: {
          title: quest.title,
          steps: quest.steps.map((s) => ({
            id: s.id,
            kind: s.kind,
            label: s.label,
            ...("release" in s ? { release: { artist: s.release.artist, title: s.release.title } } : {}),
            ...("song" in s ? { song: { artist: s.song.artist, title: s.song.title } } : {}),
            ...("filter" in s ? { filter: s.filter, count: s.count } : {}),
          })),
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const hint: unknown = res.ok ? ((await res.json()) as { hint?: unknown } | null)?.hint : null;
    if (typeof hint === "string" && hint.trim()) return hint.trim();
  } catch {
    /* offline or slow: the written hint will do */
  }
  return written || "No hint for this one. Trust your ears.";
}

/** A step's filter as something to ask the Selector: "tender trip-hop records from the 1990s". */
export function filterPrompt(f: QuestFilter): string {
  const what = [f.mood, f.genre, "records"].filter(Boolean).join(" ");
  return [what, f.artist && `by ${f.artist}`, f.label && `on ${f.label}`, f.decade && `from the ${f.decade}s`]
    .filter(Boolean)
    .join(" ");
}
