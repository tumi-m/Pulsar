"use client";

import { RadioTower } from "lucide-react";
import { startStation, useStation } from "@/lib/station/store";
import type { Release } from "@/lib/types";
import { usePlayerActions, usePlayerState } from "./PlayerProvider";

/** Start from this record and go on from there. */
export function StationKey({ release, className = "deck-key h-11 min-w-11 px-3.5 sm:px-4", legend = "" }: { release: Release; className?: string; legend?: string }) {
  const actions = usePlayerActions();
  const { queue } = usePlayerState();
  const { seed } = useStation();
  const on = queue?.source === "station" && seed?.id === release.id;
  return (
    <button
      type="button"
      onClick={() => startStation(release, actions)}
      aria-label={on ? `Start the station from ${release.title} again` : `Start a station from ${release.title}`}
      title={on ? "On now. Press for a different run of songs" : "Start a station: this, then whatever ought to come next"}
      className={`press-key flex items-center justify-center gap-2 ${className}`}
    >
      <RadioTower size={17} className={on ? "text-aqua" : ""} aria-hidden />
      <span className={`key-legend ${legend}`}>{on ? "On air" : "Station"}</span>
    </button>
  );
}
