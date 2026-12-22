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
