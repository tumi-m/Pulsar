"use client";

import { ListStart } from "lucide-react";
import { request } from "@/lib/events";
import { baseId } from "@/lib/queue";
import type { Release } from "@/lib/types";
import { usePlayerActions, usePlayerState } from "./PlayerProvider";

/** Say it is next, for anybody watching the bar. */
export function askedFor(release: Release, became: "playing" | "next" | "on"): void {
  if (became === "next") request("pulsar-toast", `${release.title} is next`);
  if (became === "on") request("pulsar-toast", `${release.title} is already on`);
}

/** Hear this after what is on. Only there while something else is. */
export function PlayNextKey({ release, className = "deck-key h-11 min-w-11 px-3.5 sm:px-4", legend = "" }: { release: Release; className?: string; legend?: string }) {
  const { playNext } = usePlayerActions();
  const { current } = usePlayerState();
  if (!current || baseId(current.id) === release.id) return null;
  return (
    <button
      type="button"
      onClick={() => askedFor(release, playNext(release))}
      aria-label={`Play ${release.title} next`}
      title="Play it after what is on"
      className={`press-key flex items-center justify-center gap-2 ${className}`}
    >
      <ListStart size={17} aria-hidden />
      <span className={`key-legend ${legend}`}>Next</span>
    </button>
  );
}
