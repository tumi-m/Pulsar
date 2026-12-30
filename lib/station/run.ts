import { finder } from "../dig/context";
import { slim } from "../dig/talk";
import { on } from "../events";
import { recordKey } from "../identity";
import { isOffline, within } from "../net";
import { buildTaste } from "../quests/client";
import type { Release } from "../types";
import { setStation, type StationPlayer } from "./store";
import type { Fate, StationAsk, StationReply } from "./types";

/**
 * Keeps a station going: asks for the next handful while there are still a
 * couple to come, tells the chooser what was skipped and what was loved, and
 * when two in a row are skipped throws away the rest and asks again.
 */

/** Ask when this few are left. */
const LOW = 2;
/** Skipped, if they left before this much of it. */
const HEARD = 0.6;
const SOUR = 2;
const WAIT_MS = 40_000;
const AGAIN_MS = [3_000, 12_000, 40_000];

let stop: (() => void) | null = null;

export function run(seed: Release, player: StationPlayer): void {
  stop?.();
  const over = new AbortController();
  let songs: Release[] = [seed];
  let at = 0;
  let asking: AbortController | null = null;
  /** The music has run out, and is waiting for the next one. */
  let dry = false;
  let sour = 0;
  let failed = 0;
  let again: ReturnType<typeof setTimeout> | undefined;
  /** What became of each, by id. Null: it had nothing to play. */
  const fates = new Map<string, Fate | null>();
  const why: Record<string, string> = {};
  const find = finder(() => songs);

  const end = () => {
    over.abort();
    clearTimeout(again);
    offs.forEach((off) => off());
    if (stop === end) stop = null;
  };

  /** `afresh`: what was coming is no good either. */
  const ask = async (afresh = false) => {
    if (asking && !afresh) return;
    asking?.abort();
    clearTimeout(again);
    const mine = (asking = new AbortController());
    setStation({ state: "asking" });
    const taste = buildTaste();
    const body: StationAsk = {
      seed: slim(seed),
      played: songs.slice(1, at + 1).flatMap((r, i) => {
        const how = fates.get(r.id);
        // The one that is on hasn't been judged yet; it still can't come again.
        return how === null ? [] : [{ artist: r.artist, title: r.title, how: how ?? (i + 1 === at ? "heard" : "skipped") }];
      }),
      coming: afresh ? [] : songs.slice(at + 1).map(({ artist, title }) => ({ artist, title })),
      taste: { genres: taste.genres, moods: taste.moods },
      now: new Date().toLocaleString("en-GB", { weekday: "long", hour: "numeric", minute: "2-digit", hour12: true }),
    };
    try {
      const res = await fetch("/api/station", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: within(WAIT_MS, AbortSignal.any([over.signal, mine.signal])) });
      if (!res.ok) throw new Error(String(res.status));
      const got = (await res.json()) as StationReply;
      if (over.signal.aborted || mine.signal.aborted) return;
      const kept = afresh ? songs.slice(0, at + 1) : songs;
      // What was thrown away may come round again; what was played may not.
      const seen = new Set(kept.map((r) => recordKey(r.artist, r.title)));
      const fresh: Release[] = [];
      for (const s of got.songs) {
        const r = find({ release: s.release });
        const key = r && recordKey(r.artist, r.title);
        if (!r || !key || seen.has(key)) continue;
        seen.add(key);
        fresh.push(r);
        if (s.why) why[r.id] = s.why;
        else delete why[r.id];
      }
      if (!fresh.length) throw new Error("nothing new");
      songs = [...kept, ...fresh];
      failed = 0;
      asking = null;
      setStation({ state: "on", why: { ...why } });
      // They have put something else on since.
      if (!player.keepOn({ source: "station", label: seed.title, items: songs }, "station")) return end();
      if (dry) {
        dry = false;
        player.next();
      }
    } catch {
      if (over.signal.aborted || mine.signal.aborted) return;
      asking = null;
      setStation({ state: "lost" });
      const wait = AGAIN_MS[failed++];
      if (wait && !isOffline()) again = setTimeout(() => void ask(afresh), wait);
    }
  };

  const offs = [
    on("pulsar-track-skip", ({ from, to, dir, source, far }) => {
      if (source !== "station" || !to) return;
      if (from && from.id !== seed.id && dir === 1 && fates.get(from.id) !== "loved") {
        const how = far === null ? null : far >= HEARD ? "heard" : "skipped";
        fates.set(from.id, how);
        if (how) sour = how === "skipped" ? sour + 1 : 0;
      }
      const i = songs.findIndex((r) => r.id === to.id);
      if (i >= 0) at = i;
      if (sour >= SOUR) {
        sour = 0;
        void ask(true);
      } else if (songs.length - 1 - at <= LOW) void ask();
    }),
    on("pulsar-favorited", (r) => {
      if (songs.some((s) => s.id === r.id)) fates.set(r.id, "loved");
    }),
    on("pulsar-queue-end", ({ source }) => {
      if (source !== "station") return;
      dry = true;
      void ask();
    }),
  ];
  const back = () => {
    if (failed) {
      failed = 0;
      void ask();
    }
  };
  window.addEventListener("online", back);
  offs.push(() => window.removeEventListener("online", back));
  stop = end;
  void ask();
}

/** Tests only. */
export const _stopStation = (): void => stop?.();
