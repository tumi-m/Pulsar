"use client";

import { request } from "@/lib/events";
import type { Release } from "@/lib/types";
import { Artwork } from "./Artwork";
import { usePlayerActions } from "./player/PlayerProvider";

/**
 * What everybody else is playing, before the tapes and the wall: names most
 * people know, one press from sounding. The wall could always be put in this
 * order, but only by somebody who had opened the filters to look.
 */
export function PlayedShelf({ releases }: { releases: Release[] }) {
  const { playFrom } = usePlayerActions();
  // On a day the charts don't answer there is nothing to say.
  if (releases.length < 6) return null;
  return (
    <section aria-labelledby="played" className="mx-auto max-w-[1720px] pt-8 md:pt-12">
      <div className="flex items-baseline justify-between gap-4 px-4 md:px-7">
        <h2 id="played" className="font-wide text-[25px] font-light tracking-[-0.03em]">
          Most played now
        </h2>
        <button type="button" onClick={() => request("pulsar-show-wall", "streamed")} className="reach panel-link text-[14px]">
          See all
        </button>
      </div>
      <ul className="played-shelf">
        {releases.map((r, i) => (
          <li key={r.id}>
            <button
              type="button"
              aria-label={`${r.artist} — ${r.title}. Open album`}
              onClick={() => {
                playFrom({ source: "grid", label: "MOST PLAYED", items: releases }, i);
                request("pulsar-open-release", r);
              }}
              className="played-key"
            >
              <span className="played-cover">
                <Artwork src={r.artwork_url} artist={r.artist} title={r.title} genre={r.genre} sizes="(max-width: 767px) 40vw, 180px" />
              </span>
              <span aria-hidden className="tile-cap">
                <span>{r.title}</span> <span className="tile-who">{r.artist}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
