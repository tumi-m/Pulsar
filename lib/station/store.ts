import { useSyncExternalStore } from "react";
import type { PlayerActions } from "@/components/player/PlayerProvider";
import { request } from "../events";
import type { Release } from "../types";

/**
 * The station that is on: what it started from, and why each song follows the
 * last. Small, because the player's bar reads it on every page; the part that
 * asks for songs (./run) loads when one is started.
 */

export interface StationNow {
  seed: Release | null;
  /** asking: choosing what comes next. lost: nobody answered. */
  state: "asking" | "on" | "lost";
  /** By record id. */
  why: Readonly<Record<string, string>>;
}

const OFF: StationNow = { seed: null, state: "on", why: {} };
let now = OFF;
const listeners = new Set<() => void>();

export const stationNow = () => now;
export function setStation(next: Partial<StationNow>): void {
  now = { ...now, ...next };
  listeners.forEach((fn) => fn());
}
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
export const useStation = (): StationNow => useSyncExternalStore(subscribe, stationNow, () => OFF);

export type StationPlayer = Pick<PlayerActions, "keepOn" | "playFrom" | "next">;

/**
 * Start a station from a record. If it is the one playing it plays on, and what
 * comes after it is all that changes. Called in the tap, so sound is allowed.
 */
export function startStation(seed: Release, player: StationPlayer): void {
  const queue = { source: "station" as const, label: seed.title, items: [seed], mode: "cont" as const };
  setStation({ seed, state: "asking", why: {} });
  if (!player.keepOn(queue)) player.playFrom(queue, 0);
  import("./run").then(
    (m) => m.run(seed, player),
    () => {
      setStation({ state: "lost" });
      request("pulsar-toast", "The station didn’t load. Try it again in a moment.");
    }
  );
}

/** Tests only. */
export function _resetStation(): void {
  now = OFF;
  listeners.clear();
}
