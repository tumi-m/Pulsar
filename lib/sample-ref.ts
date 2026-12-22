import type { SampleTiming } from "./samples-media";

/** How a connected record relates to the song being looked at. */
export type RelationRole =
  | "samples"
  | "sampledBy"
  | "covers"
  | "coveredBy"
  | "remixOf"
  | "remixedBy";

/** One connection, as /api/samples returns it. */
export interface SampleRef {
  role: RelationRole;
  title: string;
  artist: string | null;
  year: string | null;
  /** Replayed or sung again rather than lifted from the master. */
  partial: boolean;
  /**
   * Where it lands and where it was taken from, when somebody has published
   * that. `inSong` is always the record that TAKES and `inSource` the record it
   * takes from, whichever of the two is on screen.
   */
  timing: SampleTiming | null;
  description: string;
  /** MusicBrainz recording id, for the chain traversal and the cover. */
  mbid?: string | null;
}

/** The other record's part in it, from this one's side: "it samples …". */
export const ROLE_SAID: Record<RelationRole, string> = {
  samples: "it samples",
  sampledBy: "sampled by",
  covers: "it covers",
  coveredBy: "covered by",
  remixOf: "it remixes",
  remixedBy: "remixed as",
};
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, "0")}`;

/** One connection as a line of plain words, for the Selector to go by. */
export const sampleSaid = (s: SampleRef): string =>
  `${ROLE_SAID[s.role]} ${s.title}${s.artist ? ` by ${s.artist}` : ""}${s.year ? ` (${s.year})` : ""}${s.partial ? ", replayed" : ""}${s.timing ? `, heard at ${clock(s.timing.inSong)} and taken from ${clock(s.timing.inSource)}` : ""}`;
