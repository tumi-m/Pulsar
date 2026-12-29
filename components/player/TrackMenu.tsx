"use client";

import type { MouseEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Album, Disc3, LayoutGrid, ListMusic, Orbit, Radio, RadioTower, Repeat1, Shuffle, Sparkles, X } from "lucide-react";
import { serviceLabel } from "@/lib/connect/store";
import { emit, request } from "@/lib/events";
import { useSong } from "@/lib/heard";
import { baseId, said } from "@/lib/queue";
import { startStation, useStation } from "@/lib/station/store";
import type { Release } from "@/lib/types";
import { useAtHome } from "@/lib/useAtHome";
import { afterClose } from "@/lib/useBackClose";
import { CrateIcon } from "../CrateIcon";
import { PLATFORMS } from "../platforms";
import { MenuRow } from "../ui/MenuRow";
import { usePlayerActions, usePlayerState } from "./PlayerProvider";

/**
 * Is anything listening for "Show on the wall"? The grid answers it (scrolls to
 * the tile and pulses it), and holds `html[data-show-in-grid]` for as long as
 * it is mounted: the bar is on every page and the wall only on one. Read when
 * the menu renders, which is after a press.
 */
const gridListens = () => document.documentElement.hasAttribute("data-show-in-grid");

/**
 * What else can be done with what is playing. Over the bar on a desk it is all
 * of it; behind the full-screen player's "More" (`brief`) it is what has no key
 * of its own there.
 */
export function TrackMenu({
  current,
  inCrate,
  brief = false,
  close,
  leave,
  onQueue,
  onVisualise,
}: {
  current: Release;
  inCrate: boolean;
  brief?: boolean;
  close: () => void;
  /** Put away what the menu is in, for the rows that go somewhere else. */
  leave?: () => void;
  onQueue?: (e: MouseEvent) => void;
  onVisualise?: (e: MouseEvent) => void;
}) {
  const { shuffle, mode, queue, service } = usePlayerState();
  const actions = usePlayerActions();
  const atHome = useAtHome();
  const path = usePathname();
  const router = useRouter();
  const onStation = queue?.source === "station";
  const then = (act: () => void) => () => {
    close();
    act();
  };
  const away = (act: () => void) => () => {
    close();
    if (!leave) return act();
    leave();
    afterClose(act);
  };

  return (
    <>
      {!brief && <MenuHeader current={current} />}

      {!brief && (
        <MenuRow
          icon={<ListMusic size={15} />}
          tone="bg-aqua/15 text-aqua"
          label={`See what is coming up${queue?.upNext ? `. Next: ${queue.upNext.title} by ${queue.upNext.artist}` : ""}`}
          onClick={(e) => {
            close();
            onQueue?.(e);
          }}
        >
          <span className="block truncate">
            Up next
            {queue?.canNext && <span className="text-ink/70">: {queue.upNext ? queue.upNext.title : "a shuffle pick"}</span>}
          </span>
        </MenuRow>
      )}

      {(!brief || inCrate) && (
        <MenuRow icon={<CrateIcon size={15} filled={inCrate} />} tone="bg-peach/15 text-peach" onClick={then(() => request("pulsar-crate-picker", current))}>
          {inCrate ? "Change its crate" : "Add to crate"}
        </MenuRow>
      )}

      <MenuRow icon={<Radio size={15} />} tone="bg-peach/20 text-peach" onClick={then(() => request("pulsar-open-services", null))}>
        {service ? `Listening with ${serviceLabel(service)}` : "Hear the whole song"}
      </MenuRow>

      <MenuRow icon={<RadioTower size={15} />} tone="bg-aqua/15 text-aqua" onClick={then(() => startStation(current, actions))}>
        {onStation ? "Start again from this one" : "Start a station from this"}
      </MenuRow>

      {!brief && !onStation && (
        <MenuRow icon={<Shuffle size={15} />} tone="bg-butter/15 text-butter" pressed={shuffle} onClick={actions.toggleShuffle}>
          Shuffle
        </MenuRow>
      )}

      {!brief && (
        <MenuRow
          icon={<Repeat1 size={15} />}
          tone="bg-aqua/15 text-aqua"
          pressed={mode === "loop"}
          onClick={() => actions.setMode(mode === "loop" ? "cont" : "loop")}
        >
          Repeat this one
        </MenuRow>
      )}

      {!brief && (
        <MenuRow
          icon={<Sparkles size={15} />}
          tone="bg-peach/20 text-peach"
          onClick={(e) => {
            // The analyser is built inside the press; the visualiser opens once the menu has left.
            actions.ensureGraph();
            onVisualise?.(e);
            close();
          }}
        >
          Visualise
        </MenuRow>
      )}

      {path !== "/listen" && (
        <MenuRow icon={<Orbit size={15} />} tone="bg-lilac/20 text-lilac" onClick={away(() => router.push("/listen"))}>
          Look inside it, in the listening room
        </MenuRow>
      )}

      <MenuRow
        icon={<Album size={15} />}
        tone="bg-lilac/20 text-lilac"
        onClick={away(() => {
          // A song's id is `${albumId}#${n}`: without its tail this opens the
          // album, not the song as a record.
          const albumId = baseId(current.id);
          const target = albumId !== current.id ? { ...current, id: albumId } : current;
          atHome(() => request("pulsar-open-release", target));
        })}
      >
        Full album
      </MenuRow>

      <MenuRow icon={<Disc3 size={15} />} tone="bg-peach/15 text-peach" onClick={away(() => atHome(() => request("pulsar-open-discography", current)))}>
        <span className="block truncate">{current.artist}&rsquo;s discography</span>
      </MenuRow>

      {gridListens() && (
        <MenuRow icon={<LayoutGrid size={15} />} tone="bg-white/10 text-ink/80" onClick={away(() => emit("pulsar-show-in-grid", { id: baseId(current.id) }))}>
          Show on the wall
        </MenuRow>
      )}

      <MenuRow icon={<X size={15} />} tone="bg-white/10 text-ink/70" onClick={away(actions.stop)}>
        Stop and put it away
      </MenuRow>
    </>
  );
}

/** Where what is playing comes from: "A station from X", "Latest, 3 of 700". */
export function Whence({ className }: { className?: string }) {
  const { queue } = usePlayerState();
  return (
    <p className={`truncate ${className ?? ""}`}>
      {!queue ? "Preview" : queue.source === "station" ? `A station from ${queue.label}` : `${said(queue.label)}, ${queue.pos} of ${queue.len}`}
    </p>
  );
}

/** Which song of the record this is and what to listen for in it, or why a station chose it. */
export function useAbout(current: Release): { song?: string; more?: string } {
  const { queue, service } = usePlayerState();
  const station = useStation();
  const heard = useSong(current.id);
  if (queue?.source === "station") {
    const why = station.why[current.id];
    if (why) return { more: why };
    if (station.state === "on") return {};
    return { more: station.state === "asking" ? "Choosing what comes next." : "Nobody answered about what comes next. It will ask again." };
  }
  // A service plays the record from the top, so which song the preview is of stops being true.
  if (service || current.type === "single" || !heard) return {};
  return { song: heard.title, more: heard.hear };
}

/** Nobody has thirty seconds of it: where it can be heard instead. */
export function Elsewhere({ release }: { release: Release }) {
  const links = PLATFORMS.filter((p) => ["spotify", "apple_music", "youtube_music"].includes(p.key) && release[p.key]);
  if (!links.length) return null;
  return (
    <span className="mt-2 flex gap-2">
      {links.map(({ key, label, Icon }) => (
        <a key={key} href={release[key]!} target="_blank" rel="noopener noreferrer" aria-label={`Hear it on ${label}`} className="deck-key press-key flex h-11 w-11 items-center justify-center">
          <Icon />
        </a>
      ))}
    </span>
  );
}

function MenuHeader({ current }: { current: Release }) {
  const { song, more } = useAbout(current);
  const { error, loading } = usePlayerState();
  if (error && !loading)
    return (
      <div className="px-5 pb-2.5 pt-4">
        <p className="text-[15px] font-medium leading-snug text-butter">{error}</p>
        <Elsewhere release={current} />
      </div>
    );
  return (
    <div className={`px-5 pt-4 ${song || more ? "pb-2" : "pb-1.5"}`}>
      <Whence className="text-[13px] text-ink/65" />
      {song && <p className="mt-1 text-[15px] leading-snug text-ink">{song}</p>}
      {more && <p className={`${song ? "mt-0.5 text-[14px] text-ink/75" : "mt-1 text-[14.5px] text-ink/90"} text-pretty leading-snug`}>{more}</p>}
    </div>
  );
}
