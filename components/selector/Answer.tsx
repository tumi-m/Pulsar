"use client";

import { Check, CornerDownRight, Disc3, Loader2, Minus, Pause, Play, RadioTower, RotateCw } from "lucide-react";
import { memo, useMemo, useState } from "react";
import { CrateIcon } from "@/components/CrateIcon";
import { Artwork } from "@/components/Artwork";
import { usePlayerActions } from "@/components/player/PlayerProvider";
import { NamedTape } from "@/components/mixtapes/NamedTape";
import { TapeLoader } from "@/components/TapeLoader";
import { newCrate } from "@/lib/collection";
import type { Deed, Exchange, Pick, PickSet } from "@/lib/dig/talk";
import { request } from "@/lib/events";
import { useTrackState } from "@/lib/playerStore";
import type { QueueInit } from "@/lib/queue";
import type { Release } from "@/lib/types";
import { useCollectionMember } from "@/lib/useCollectionState";

/** The model sometimes sets type we don't use, or reads a number out. */
export const plain = (s: string) =>
  s
    .replace(/\*\*|__|`|^#+\s*/gm, "")
    .replace(/\b\d{1,4}\|(?=\S)/g, "")
    .replace(/\s*[[(#]\s*\d{1,4}\s*[\])]/g, (m) => (/^\s*\((19|20)\d\d\)$/.test(m) ? m : ""));

const PLACE = { clips: "Clips", mixtapes: "Mixtapes", samples: "Samples", room: "the Listening room", quests: "Quests", crates: "your crates" } as const;

export interface AnswerActions {
  onAsk: (text: string) => void;
  /** Ask the last one over. */
  onAgain: () => void;
  onOpen: (r: Release) => void;
  /** The crates' panel, on this one when it is about one. */
  onOpenCrate: (crate?: string) => void;
  onUndo: (id: number, deed: Deed) => void;
}

/**
 * One question and everything that came of it: what it looked up, what it
 * said, the records it put on the counter and what it did. Memoised, since a
 * finished answer never changes while the next is being written.
 */
export const Answer = memo(function Answer({ x, last, on }: { x: Exchange; last: boolean; on: AnswerActions }) {
  const going = x.how === null;
  return (
    <article className="dig-turn" aria-busy={going} data-last={last || undefined}>
      <div className="dig-asked">
        {x.picture && (
          // eslint-disable-next-line @next/next/no-img-element -- a data: address, already small
          <img src={x.picture} alt="The picture you sent" />
        )}
        {x.text && <p>{x.text}</p>}
      </div>

      {going && !x.reply && <Working x={x} />}
      {x.reply && <Reply text={x.reply} going={going} />}
      {x.how === "cut" && <p className="dig-note">It was cut off there.</p>}
      {x.how === "stopped" && <p className="dig-note">Stopped.</p>}
      {/* Up here, by the bad news: under the records it was off the screen. */}
      {last && !going && x.again && (
        <button type="button" className="dig-again deck-key press-key" onClick={on.onAgain}>
          <RotateCw size={15} aria-hidden />
          Try again
        </button>
      )}
      {x.deeds.map((d, i) => (
        <Done key={i} deed={d} onUndo={() => on.onUndo(x.id, d)} onOpenCrate={() => on.onOpenCrate(d.act.kind === "crate" ? d.act.crateId : undefined)} />
      ))}
      {x.sets.map((s, i) => (
        <Counter key={i} set={s} taped={x.deeds.some((d) => d.act.kind === "crate")} on={on} />
      ))}
      {!going && x.lookups > 0 && <Lookups x={x} />}
      {last && !going && x.next.length > 0 && (
        <div className="dig-next">
          {x.next.map((n) => (
            <button key={n} type="button" className="deck-key press-key" onClick={() => on.onAsk(n)}>
              <CornerDownRight size={15} aria-hidden />
              {n}
            </button>
          ))}
        </div>
      )}
    </article>
  );
});

/** What it is doing, as it does it. */
function Working({ x }: { x: Exchange }) {
  const doing = x.steps.filter((s) => s.state === "on");
  const words = doing.length ? null : x.thinking ? "Thinking it over" : x.steps.length ? "Choosing" : x.picture ? "Looking at it" : "Listening";
  return (
    <div className="dig-working" role="status">
      <TapeLoader className="h-12 w-24 flex-none" />
      <ul>
        {x.steps.slice(-5).map((s) => (
          <Step key={s.id} state={s.state} text={s.text} />
        ))}
        {words && (
          <li className="dig-step" data-state="on">
            {words}…
          </li>
        )}
      </ul>
    </div>
  );
}

function Step({ state, text }: { state: "on" | "done" | "none"; text: string }) {
  return (
    <li className="dig-step" data-state={state}>
      {state === "on" ? <Disc3 size={16} strokeWidth={1.7} className="dig-spin" aria-hidden /> : state === "done" ? <Check size={16} aria-hidden /> : <Minus size={16} aria-hidden />}
      {text}
      {state === "none" && <span className="sr-only">: nothing found</span>}
    </li>
  );
}

/** Word by word, each fading up once as it arrives. */
function Reply({ text, going }: { text: string; going: boolean }) {
  // Cut after the spaces, so a word still being written keeps its place.
  const words = useMemo(() => plain(text).trim().split(/(?<=\s)/), [text]);
  return (
    <p className="dig-reply" data-going={going || undefined}>
      {words.map((w, i) => (
        <span key={i}>{w}</span>
      ))}
    </p>
  );
}

function Lookups({ x }: { x: Exchange }) {
  const [open, setOpen] = useState(false);
  const n = x.steps.length;
  if (!n) return null;
  return (
    <div className="dig-lookups">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Looked up {n === 1 ? "one thing" : `${n} things`} in {Math.max(1, Math.round(x.ms / 1000))} s
      </button>
      {open && (
        <ul>
          {x.steps.map((s) => (
            <Step key={s.id} state={s.state} text={s.text} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Done({ deed, onUndo, onOpenCrate }: { deed: Deed; onUndo: () => void; onOpenCrate: () => void }) {
  const { act } = deed;
  if (act.kind === "open") return <p className="dig-done">Opened {PLACE[act.place]}</p>;
  const n = act.records.length;
  if (act.kind === "play")
    return (
      <p className="dig-done">
        <Play size={15} fill="currentColor" strokeWidth={0} aria-hidden />
        Playing {n === 1 ? act.records[0].title : `${n} records`}
      </p>
    );
  if (act.kind === "station")
    return (
      <p className="dig-done">
        <RadioTower size={15} aria-hidden />
        On now: a station from {act.records[0].title}
      </p>
    );
  return <Tape name={act.name} records={act.records} onUndo={onUndo} onOpenCrate={onOpenCrate} />;
}

/** A crate it made, as what it is: a tape with a name on it. */
function Tape({ name, records, onUndo, onOpenCrate }: { name: string; records: Release[]; onUndo: () => void; onOpenCrate: () => void }) {
  const { playFrom } = usePlayerActions();
  return (
    <section className="dig-tape" aria-label={name}>
      <NamedTape name={name} />
      <div>
        <h3>{name}</h3>
        <p>
          {records.length} {records.length === 1 ? "record" : "records"}, kept in your crates
        </p>
        <div className="dig-tape-keys">
          <button type="button" className="play-key press-key" onClick={() => playFrom({ source: "selector", label: "SELECTOR", items: records }, 0)}>
            <Play size={14} fill="currentColor" strokeWidth={0} aria-hidden />
            Play it
          </button>
          <button type="button" className="deck-key press-key" onClick={onOpenCrate}>
            Open crate
          </button>
          <button type="button" className="deck-key press-key" onClick={onUndo}>
            Undo
          </button>
        </div>
      </div>
    </section>
  );
}

/** A set of records on the counter: the first pick stands up front, unless it is a long list. */
function Counter({ set, taped, on }: { set: PickSet; taped: boolean; on: AnswerActions }) {
  const { playFrom } = usePlayerActions();
  const [crate, setCrate] = useState<string | null>(null);
  const items = useMemo(() => set.picks.map((p) => p.release), [set]);
  const queue = useMemo<QueueInit>(() => ({ source: "selector", label: "SELECTOR", items }), [items]);
  const lead = set.picks.length <= 9;
  return (
    <section className="dig-set" aria-label={set.title ?? "Records"}>
      {/* A tape has said all this already. */}
      {!taped && (set.title || items.length > 1) && (
        <header>
          <h3>{set.title ?? `${items.length} records`}</h3>
          {items.length > 1 && (
            <>
              <button type="button" className="deck-key press-key" onClick={() => playFrom(queue, 0)}>
                <Play size={14} fill="currentColor" strokeWidth={0} aria-hidden />
                Play all
              </button>
              {crate ? (
                <button type="button" className="deck-key press-key" onClick={() => on.onOpenCrate(crate)}>
                  <CrateIcon size={16} filled className="text-peach" />
                  Open crate
                </button>
              ) : (
                <button type="button" className="deck-key press-key" onClick={() => setCrate(newCrate(set.title ?? "From the Selector", items).id)}>
                  <CrateIcon size={16} />
                  Keep as a crate
                </button>
              )}
            </>
          )}
        </header>
      )}
      <ol data-front={(lead && items.length > 1) || undefined} data-one={items.length === 1 || undefined}>
        {set.picks.map((p, i) => (
          <Row key={p.release.id} pick={p} index={i} queue={queue} lead={lead && i === 0} onOpen={on.onOpen} />
        ))}
      </ol>
    </section>
  );
}

const Row = memo(function Row({ pick, index, queue, lead, onOpen }: { pick: Pick; index: number; queue: QueueInit; lead: boolean; onOpen: (r: Release) => void }) {
  const r = pick.release;
  const state = useTrackState(r.id);
  const { playFrom, toggle } = usePlayerActions();
  const { inList } = useCollectionMember(r.id);
  const year = r.release_date.startsWith("1900") ? "" : r.release_date.slice(0, 4);
  return (
    <li className="dig-row" data-lead={lead || undefined} data-state={state ?? undefined} style={{ "--i": Math.min(index, 12) } as React.CSSProperties}>
      <button type="button" className="dig-sleeve" onClick={() => (state ? toggle() : playFrom(queue, index))} aria-label={state === "playing" ? `Pause ${r.title}` : `Play a preview of ${r.title}`} aria-busy={state === "loading" || undefined}>
        <i className="dig-disc" aria-hidden />
        <span className="dig-art">
          <Artwork src={r.artwork_url} artist={r.artist} title={r.title} genre={r.genre} sizes={lead ? "(min-width: 1024px) 260px, 132px" : "72px"} />
        </span>
        <span className="dig-play on-art" aria-hidden>
          {state === "loading" ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" /> : state === "playing" ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} className="ml-0.5" fill="currentColor" strokeWidth={0} />}
        </span>
      </button>
      <div className="dig-words">
        <button type="button" onClick={() => onOpen(r)} aria-label={`Open ${r.title} by ${r.artist}`}>
          <b>{r.title}</b>
          <small>
            {r.artist}
            {year && <span>{year}</span>}
          </small>
        </button>
        {pick.why && <p>{plain(pick.why)}</p>}
      </div>
      <button type="button" className="panel-key dig-keep" aria-label={`Add ${r.title} to a crate`} onClick={() => request("pulsar-crate-picker", r)}>
        <CrateIcon size={19} filled={inList} className={inList ? "text-peach" : ""} />
      </button>
    </li>
  );
});
