"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ExternalLink, Pause, Play, Plus, Undo2 } from "lucide-react";
import { CrateFlip } from "@/components/crate/CrateFlip";
import { usePlayerActions, usePlayerState } from "@/components/player/PlayerProvider";
import type { Crate3DProps } from "@/components/three/Crate3D";
import { loadCrate3D } from "@/components/three/lazy";
import { getCrates, getFavorites } from "@/lib/collection";
import { request } from "@/lib/events";
import { loadWithRetry } from "@/lib/lazyPanel";
import { useReducedMotion } from "@/lib/motion";
import { drifter, welcome } from "@/lib/orbit/page";
import type { QueueInit } from "@/lib/queue";
import { pileOf, type Pile } from "@/lib/shop/places";
import type { Release } from "@/lib/types";
import { useAtHome } from "@/lib/useAtHome";

/** Its chunk didn't come: say so, and the flat crate comes up. */
function Failed({ onFail }: Pick<Crate3DProps, "onFail">) {
  useEffect(onFail, [onFail]);
  return null;
}
const Crate3D = dynamic<Crate3DProps>(() => loadWithRetry(() => loadCrate3D().then((m) => m.Crate3D), Failed as never, [1200, 4000]), { ssr: false });

/** As many as the crate holds. */
const MOST = 24;
const MOST_PHONE = 16;
/** Long enough to see that it is a crate, before it lets go of them. */
const HOLD_ON = 1300;
const QUIET_MS = 7000;

const year = (r: Release) => (/^\d{4}/.exec(r.release_date ?? "")?.[0] ?? "").replace(/^0+$/, "");

export function CrateRoom({ ours }: { ours: readonly Release[] }) {
  const [pile, setPile] = useState<Pile | null>(null);
  const [state, setState] = useState<"pending" | "live" | "flat">("pending");
  const [on, setOn] = useState(true);
  const [held, setHeld] = useState<number | null>(null);
  const [touched, setTouched] = useState<number | null>(null);
  const [moved, setMoved] = useState(0);
  // Not until the page is up: the server can't know, and has already written what the keys say.
  const still = Boolean(useReducedMotion()) && pile !== null;
  const { current, playing } = usePlayerState();
  const { playFrom, toggle } = usePlayerActions();
  const open = useAtHome();

  // Read once: what is in the crate is what was in it when you came in.
  useEffect(() => {
    let gone = false;
    void Promise.resolve().then(() => {
      if (gone) return;
      const most = Math.min(window.innerWidth, window.innerHeight) < 700 ? MOST_PHONE : MOST;
      setPile(pileOf({ crates: getCrates(), favorites: getFavorites() }, new URLSearchParams(location.search).get("crate"), ours, most));
      if (!welcome()) setState("flat");
    });
    return () => {
      gone = true;
    };
  }, [ours]);

  // ── The gravity ──
  const letGo = useRef(0);
  const ready = useCallback(() => {
    setState("live");
    // Nothing moves by itself for somebody who asked for that; it opens with them already up.
    if (!still) letGo.current = window.setTimeout(() => setOn(false), HOLD_ON);
  }, [still]);
  useEffect(() => () => window.clearTimeout(letGo.current), []);
  const flip = () => {
    window.clearTimeout(letGo.current);
    setOn((g) => !g);
  };
  // For somebody who asked for no motion it starts already let go.
  const [told, setTold] = useState(false);
  if (still && !told) {
    setTold(true);
    setOn(false);
  }
  const fail = useCallback(() => {
    setState("flat");
    setHeld(null);
  }, []);
  const pick = useCallback((i: number | null) => {
    // Somebody has started on it: don't pull it out from under them.
    window.clearTimeout(letGo.current);
    setHeld(i);
  }, []);

  // ── The words, and what is under them ──
  const words = useRef<HTMLDivElement>(null);
  const keys = useRef<HTMLDivElement>(null);
  const resting = useRef<{ foot: number; keep: { x: number; y: number; w: number; h: number }[] }>({ foot: 0, keep: [] });
  /** How much of the foot is words, over what the keys and the bar take. */
  const tall = useRef(0);
  const busy = held !== null;
  const frame = useCallback(() => {
    const head = Math.min(60, window.innerHeight * 0.075);
    return { ...resting.current, head };
  }, []);
  useEffect(() => {
    const measure = () => {
      const [a, b] = [words.current?.getBoundingClientRect(), keys.current?.getBoundingClientRect()];
      if (!a || !b) return;
      const [w, h] = [window.innerWidth, window.innerHeight];
      const narrow = w < 768;
      // A record's words are other words, and nothing needs to move over for them: only for the bar, when it comes.
      if (!busy) tall.current = narrow ? Math.max(0, b.top - a.top) + 6 : 0;
      const foot = h - b.top + tall.current;
      const was = resting.current;
      if (Math.abs(was.foot - foot) < 3 && was.keep.length) return;
      const box = (r: DOMRect) => ({ x: r.left, y: r.top, w: r.width, h: h - r.top });
      resting.current = { foot, keep: [{ x: 0, y: 0, w, h: 64 }, ...(narrow ? [{ x: 0, y: h - foot, w, h: foot }] : [box(a), box(b)])] };
      setMoved((n) => n + 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const el of [words.current, keys.current]) if (el) ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [busy, state, current, pile]);

  const items = useMemo(() => pile?.items ?? [], [pile]);
  const who = useMemo(() => items.map(drifter), [items]);
  const queue: QueueInit = { source: "crate", label: (pile?.name ?? "crate").toUpperCase(), items, mode: "cont" };
  const record = items[held ?? touched ?? -1] ?? null;
  const isOn = held !== null && current?.id === items[held]?.id;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (held === null || e.metaKey || e.ctrlKey || e.altKey || document.documentElement.hasAttribute("data-overlay")) return;
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [role=slider], [contenteditable]")) return;
      const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (by) pick((held + by + items.length) % items.length);
      else if (e.key === "Escape") pick(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [held, items.length, pick]);

  // ── Quiet ──
  const [quiet, setQuiet] = useState(false);
  const timer = useRef(0);
  const stir = useCallback(() => {
    setQuiet(false);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setQuiet(true), QUIET_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const about = record && [record.artist, year(record)].filter(Boolean).join(", ");
  const n = items.length;
  const says = !pile
    ? ""
    : state === "flat"
      ? `${n} ${n === 1 ? "record" : "records"}${pile.own ? "" : " to start you off"}. Flip through them, and open the one you stop at.`
      : `${pile.own ? "" : "Yours is empty, so these are ours. "}${
          on ? "Run a finger along the tops, and tap one to pull it out." : still ? "Tap one to bring it close." : "Nothing is holding these down. Throw one, or tap it to bring it close."
        }`;

  return (
    <div className="room shop" data-quiet={quiet && playing && !busy && !still && state === "live" ? "" : undefined} data-bar={current ? "" : undefined} data-flat={state === "flat" ? "" : undefined} onPointerMove={stir} onPointerDown={stir} onFocusCapture={stir}>
      {pile && state !== "flat" && n > 0 && (
        <Crate3D who={who} name={pile.own ? pile.name : "Pulsar"} still={still} gravity={on} held={held} playing={playing ? (current?.id ?? null) : null} frame={frame} moved={moved} onReady={ready} onFail={fail} onPick={pick} onTouch={setTouched} />
      )}

      <div ref={words} className="room-words" aria-live="polite">
        <h1 key={record?.id ?? "crate"} className="room-title font-wide">
          {record ? record.clean_title || record.title : (pile?.name ?? "Your crate")}
        </h1>
        <p key={record ? `${record.id}-by` : `${on}`} className="room-says">
          {record ? about : says}
        </p>
      </div>

      {state === "flat" && n > 0 && (
        <div className="shop-flat">
          <CrateFlip whole items={items} queue={queue} onOpen={(r) => open(() => request("pulsar-open-release", r))} />
        </div>
      )}

      {/* The scene can't be reached without a pointer. This can: each one comes up to be looked at as you get to it. */}
      {state === "live" && (
        <ul className="sr-only" aria-label={`Records in ${pile?.name}`}>
          {items.map((r, i) => (
            <li key={r.id}>
              <button type="button" aria-pressed={held === i} onFocus={(e) => e.currentTarget.matches(":focus-visible") && pick(i)} onClick={() => pick(i)}>
                {r.title} by {r.artist}
              </button>
            </li>
          ))}
        </ul>
      )}

      {state !== "flat" && (
        <div ref={keys} className="room-keys" data-held={busy ? "" : undefined}>
          {held !== null && items[held] ? (
            <>
              <button type="button" onClick={() => pick(null)} className="deck-key press-key shop-key">
                <Undo2 size={17} aria-hidden />
                Put back
              </button>
              {!pile?.own && (
                <button type="button" onClick={() => request("pulsar-crate-picker", items[held])} className="deck-key press-key shop-key">
                  <Plus size={18} aria-hidden />
                  Add to crate
                </button>
              )}
              <button type="button" onClick={() => open(() => request("pulsar-open-release", items[held]))} className="deck-key press-key shop-key">
                <ExternalLink size={16} aria-hidden />
                Open
              </button>
              <button type="button" onClick={() => (isOn ? toggle() : playFrom(queue, held))} className="play-key press-key shop-key">
                {isOn && playing ? <Pause size={17} fill="currentColor" strokeWidth={0} aria-hidden /> : <Play size={17} fill="currentColor" strokeWidth={0} aria-hidden />}
                {isOn && playing ? "Pause" : "Play"}
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={flip} disabled={state !== "live"} className="deck-key press-key shop-key">
                {on ? <ArrowUp size={18} aria-hidden /> : <ArrowDown size={18} aria-hidden />}
                {on ? "Switch gravity off" : "Switch gravity on"}
              </button>
              {/* With a record on, the bar has the key. */}
              {!current && (
                <button type="button" onClick={() => playFrom(queue, 0)} disabled={!n} className="play-key press-key shop-key">
                  <Play size={17} fill="currentColor" strokeWidth={0} aria-hidden />
                  Play all
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
