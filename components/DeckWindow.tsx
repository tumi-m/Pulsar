import type { Release } from "@/lib/types";
import { jcardAccent } from "@/lib/jcard";
import { Artwork } from "./Artwork";

/** What is loaded behind the plate's window: the sleeve, and from lg its tape. */
export function DeckWindow({ release }: { release: Release }) {
  return (
    <>
      <span className="deck-window-art block h-full aspect-square">
        <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} priority sizes="240px" />
      </span>
      <span className="tape hidden h-full w-[300px] lg:flex" aria-hidden style={{ ["--jcard-accent" as string]: jcardAccent(release.artist.toLowerCase()) }}>
        <span className="tape-label">
          <span className="font-narrow truncate text-[21px] font-extrabold leading-tight">{release.title}</span>
          <span className="truncate text-[13px] font-medium text-[#171310]/70">{release.artist}</span>
          <span className="jcard-window" />
        </span>
        <span className="tape-foot" />
      </span>
    </>
  );
}

/** Its size and shape, shared by the home plate's button and a record's own page. */
export const DECK_WINDOW = "deck-window hidden h-[212px] gap-2.5 text-left md:flex lg:h-[248px]";
