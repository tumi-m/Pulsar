"use client";

import type { FoundSong } from "./lookup/songs";
import { useFound, type Finding } from "./useFound";

export type SongSearch = { songs: FoundSong[] } & Pick<Finding<FoundSong>, "state" | "again">;

/** Every song there is, for the words typed so far. */
export function useSongSearch(query: string): SongSearch {
  const { found, state, again } = useFound<FoundSong>("/api/songs", "songs", query);
  return { songs: found, state, again };
}
