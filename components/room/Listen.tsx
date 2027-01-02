"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as Press } from "react";
import { Play } from "lucide-react";
import { usePlayerActions, usePlayerState } from "@/components/player/PlayerProvider";
import { useReducedMotion } from "@/lib/motion";
import type { ActName, Mark } from "@/lib/room";
import { ACTS, isAct } from "@/lib/room/words";
import { serviceLabel } from "@/lib/connect/store";
import type { Release } from "@/lib/types";
import { useRoom } from "./useRoom";

const KEEP = "pulsar_room";
const noSubscribe = () => () => {};
/** The scene in the address, or the one they left on. */
const first = (): ActName => {
  const asked = new URLSearchParams(location.search).get("scene");
  if (isAct(asked)) return asked;
  try {
    const kept = localStorage.getItem(KEEP);
    return isAct(kept) ? kept : "current";
  } catch {
    return "current";
  }
};

/** The words leave after this long with nothing touched, and come back at a touch. */
const QUIET_MS = 6000;

export function Listen({ pool }: { pool: readonly Release[] }) {
  const start = useSyncExternalStore<ActName | null>(noSubscribe, first, () => null);
  const [picked, setPicked] = useState<ActName | null>(null);
  const act = picked ?? start ?? "current";
  const reduced = Boolean(useReducedMotion());
  const canvas = useRef<HTMLCanvasElement>(null);
  const names = useRef<HTMLDivElement>(null);
  const { current, playing, service } = usePlayerState();
  const { playFrom } = usePlayerActions();

  const longest = useRef(0);
  const inside = useRef(false);
  const [opened, setOpened] = useState(false);
  // The names of the layers ride beside them. Sixty times a second, so not through React.
  const onMarks = useCallback((marks: Mark[]) => {
    const el = names.current;
    if (!el) return;
    const by = new Map(marks.map((m) => [m.name, m]));
    const kids = Array.from(el.children) as HTMLElement[];
    const wide = el.clientWidth;
    // All of them or none: half a list is a puzzle.
    const all = Math.min(...kids.map((c) => by.get(c.dataset.name!)?.show ?? 0));
    if (all > 0.5 !== inside.current) setOpened((inside.current = all > 0.5));
    // With room for it they stand in a line, clear of the player, each at the end of a rule from its layer.
    const line = by.get("edge");
    // On a phone, down the right-hand edge, where the player has stood aside for them.
    if (wide < 768 && !longest.current) longest.current = Math.max(...kids.map((c) => c.offsetWidth - 22));
    const column = wide < 768 ? wide - longest.current - 18 : line && wide >= 900 ? Math.min(line.x, wide - 120) : 0;
    for (const c of kids) {
      const m = by.get(c.dataset.name!);
      c.style.opacity = m ? String(all) : "0";
      if (!m) continue;
      const x = column ? Math.min(m.x, column - 18) : Math.min(m.x, wide - c.offsetWidth - 10);
      c.style.setProperty("--rule", `${column ? Math.max(18, Math.round(column - x)) : 16}px`);
      c.style.transform = `translate3d(${Math.round(x * 2) / 2}px, ${Math.round((m.y - 12) * 2) / 2}px, 0)`;
    }
  }, []);
  const room = useRoom(canvas, act, reduced, onMarks);

  const show = useCallback((id: ActName) => {
    setPicked(id);
    try {
      localStorage.setItem(KEEP, id);
    } catch {
      // No storage: it opens on the first one next time.
    }
  }, []);

  // ── Quiet ──
  const [quiet, setQuiet] = useState(false);
  const timer = useRef(0);
  const stir = useCallback(() => {
    setQuiet(false);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setQuiet(true), QUIET_MS);
  }, []);
  useEffect(() => {
    const t = timer;
    t.current = window.setTimeout(() => setQuiet(true), QUIET_MS * 2);
    return () => window.clearTimeout(t.current);
  }, []);

  // Only once there is something to listen to: until then the words are the way in.
  const still = quiet && playing && !reduced;

  // The scene sits above the words on a phone, and has the page to itself when they go.
  const said = useRef<HTMLDivElement>(null);
  const acts = useRef<HTMLDivElement>(null);
  const { foot } = room;
  useEffect(() => {
    const measure = () => {
      const el = said.current;
      if (!el) return;
      const keys = window.innerHeight - (acts.current?.getBoundingClientRect().top ?? window.innerHeight);
      const bar = Math.max(0, window.innerHeight - (acts.current?.getBoundingClientRect().bottom ?? window.innerHeight) - 14);
      const narrow = window.innerWidth < 768;
      el.parentElement?.style.setProperty("--words", `${Math.round(window.innerHeight - el.getBoundingClientRect().top)}px`);
      foot(narrow ? (still ? bar : window.innerHeight - el.getBoundingClientRect().top - 12) : still ? bar * 0.7 : keys, narrow ? (act === "current" && opened ? -0.085 * window.innerWidth : 0) : still ? 0 : Math.max(0, 0.13 * (window.innerWidth - 600)));
    };
    measure();
    const late = window.setTimeout(measure, 480);
    const ro = new ResizeObserver(measure);
    if (said.current) ro.observe(said.current);
    window.addEventListener("resize", measure);
    return () => {
      window.clearTimeout(late);
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [foot, still, act, current, opened, service]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || document.documentElement.hasAttribute("data-overlay")) return;
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) return;
      const n = Number(e.key);
      if (n >= 1 && n <= ACTS.length) {
        show(ACTS[n - 1].id);
        stir();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show, stir]);

  // ── A hand on it ──
  const hand = useRef<{ id: number; x: number; y: number; from: [number, number]; vx: number; vy: number; at: number } | null>(null);
  const glide = useRef(0);
  const down = (e: Press) => {
    if (e.button) return;
    cancelAnimationFrame(glide.current);
    e.currentTarget.setPointerCapture(e.pointerId);
    hand.current = { id: e.pointerId, x: e.clientX, y: e.clientY, from: [e.clientX, e.clientY], vx: 0, vy: 0, at: e.timeStamp };
    stir();
  };
  const move = (e: Press) => {
    const h = hand.current;
    if (!h || h.id !== e.pointerId) return;
    const [dx, dy] = [e.clientX - h.x, e.clientY - h.y];
    const dt = Math.max(1, e.timeStamp - h.at);
    h.vx += ((dx / dt) * 16 - h.vx) * 0.4;
    h.vy += ((dy / dt) * 16 - h.vy) * 0.4;
    h.x = e.clientX;
    h.y = e.clientY;
    h.at = e.timeStamp;
    room.drag(dx, dy);
  };
  const up = (e: Press) => {
    const h = hand.current;
    if (!h || h.id !== e.pointerId) return;
    hand.current = null;
    stir();
    if (Math.hypot(e.clientX - h.from[0], e.clientY - h.from[1]) < 6) return room.tap(e.clientX, e.clientY);
    // Let go of while moving, it carries on, and slows.
    if (reduced || e.timeStamp - h.at > 60) return;
    let [vx, vy] = [h.vx, h.vy];
    const on = () => {
      vx *= 0.94;
      vy *= 0.94;
      room.drag(vx, vy);
      if (Math.hypot(vx, vy) > 0.15) glide.current = requestAnimationFrame(on);
    };
    glide.current = requestAnimationFrame(on);
  };
  useEffect(() => () => cancelAnimationFrame(glide.current), []);

  const words = ACTS.find((a) => a.id === act)!;
  const play = () => {
    const i = Math.floor(Math.random() * pool.length);
    playFrom({ source: "grid", label: "LISTENING ROOM", items: pool, mode: "cont" }, i);
  };

  return (
    <div className="room on-bar" data-quiet={still ? "" : undefined} data-bar={current ? "" : undefined} data-ready={start ? "" : undefined} onPointerMove={stir} onFocusCapture={stir}>
      <canvas ref={canvas} className="room-view" data-on={room.state === "live" ? "" : undefined} aria-hidden="true" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => (hand.current = null)} />
      {room.state === "flat" && (
        <picture key={act}>
          <source media="(min-width: 768px) and (max-aspect-ratio: 85/100)" srcSet={`/room/${act}-tall.webp`} />
          <img src={`/room/${act}-wide.webp`} alt="" className="room-still" />
        </picture>
      )}
      <div ref={names} className="room-names" aria-hidden="true" hidden={room.state !== "live"}>
        {["Electrons", "Switches", "Numbers", "Sound", "Core", "Music"].map((n) => (
          <span key={n} data-name={n} style={{ opacity: 0 }}>
            {n}
          </span>
        ))}
      </div>

      <div ref={said} className="room-words" aria-live="polite">
        <h1 key={act} className="room-title font-wide">
          {words.title}
        </h1>
        <p key={`${act}-says`} className="room-says">
          {words.says}
        </p>
        {service && playing ? (
          <p className="room-hint">{serviceLabel(service)} keeps its sound to itself, so this drifts instead of following the beat.</p>
        ) : (
          room.state === "live" && !reduced && <p className="room-hint">{(opened && words.open) || words.hint}</p>
        )}
      </div>

      <div className="room-keys">
        <div ref={acts} role="group" aria-label="Scene" className="room-acts">
          {ACTS.map((a) => (
            <button key={a.id} type="button" aria-pressed={act === a.id} onClick={() => show(a.id)} className="pick press-key room-act">
              {a.name}
            </button>
          ))}
        </div>
        {/* With a record on, the bar has the key. */}
        {!current && (
          <button type="button" onClick={play} className="play-key press-key room-play">
            <Play size={17} fill="currentColor" strokeWidth={0} aria-hidden />
            Put a record on
          </button>
        )}
      </div>
    </div>
  );
}
