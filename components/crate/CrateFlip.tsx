"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as Press } from "react";
import { Pause, Play } from "lucide-react";
import { Artwork } from "@/components/Artwork";
import { usePlayerActions, type QueueInit } from "@/components/player/PlayerProvider";
import { Spring } from "@/lib/beat/spring";
import { useReducedMotion } from "@/lib/motion";
import { useTrackState } from "@/lib/playerStore";
import { playSfx } from "@/lib/sfx";
import type { Release } from "@/lib/types";
import "./crate-flip.css";

/** How far a hand travels to flip one record, in pixels. */
const PER = 74;
/** Records drawn behind the one that is up, and lying forward in front of it. */
const BEHIND = 9;
const AHEAD = 1;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const ease = (t: number) => t * t * (3 - 2 * t);

/** Where a sleeve stands when it is `d` behind the one that is up; before zero it has been flipped forward. */
export function stand(d: number): { lean: number; z: number; y: number; shade: number } {
  // The first gap is wide enough to see into: that's the hand holding it open.
  if (d >= 0) return { lean: 7 + Math.min(d, 1) * 5 + d * 0.35, z: -Math.min(d, 1) * 34 - Math.max(0, d - 1) * 19, y: 0, shade: 1 - Math.min(0.66, d * 0.085) };
  // Going over: slowly off the pile, quickly through the top, and down in front of it.
  const t = clamp(-d, 0, 1);
  return { lean: 7 - ease(t) * 86, z: 24 * t, y: 96 * t * t * t, shade: 1 - t * 0.45 };
}

/**
 * The crate itself: sleeves standing in it, and a hand to flip them with. Pull
 * towards you and let go, and it runs on through the crate, slows, and settles
 * on a record. Everything moves outside React; React hears which record is up.
 */
export function CrateFlip({
  items,
  queue,
  onOpen,
  whole = false,
}: {
  items: readonly Release[];
  queue: QueueInit;
  onOpen: (r: Release) => void;
  /** The page is this and nothing else, so a push up or down is meant for it too. */
  whole?: boolean;
}) {
  const reduced = Boolean(useReducedMotion());
  const [up, setUp] = useState(0);
  const at = Math.min(up, items.length - 1);
  const box = useRef<HTMLDivElement>(null);
  const s = useRef({ p: 0, v: 0, aim: 0, held: false, /* let go of at speed, and still running */ thrown: false, raf: 0, last: 0, sway: new Spring(2.1, 0.22), n: items.length, up: 0 });

  const draw = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const { p, sway } = s.current;
    for (const c of Array.from(el.children) as HTMLElement[]) {
      const d = Number(c.dataset.i) - p;
      const q = stand(d);
      // They are loose in there: the further back, the less a knock reaches.
      const loose = d > -0.5 ? sway.x / (1 + Math.max(0, d) * 0.55) : 0;
      c.style.transform = `translate3d(0, ${q.y.toFixed(2)}px, ${q.z.toFixed(2)}px) rotateX(${(q.lean + loose).toFixed(2)}deg)`;
      c.style.setProperty("--shade", q.shade.toFixed(3));
      c.style.visibility = d < -AHEAD - 0.5 || d > BEHIND + 0.5 ? "hidden" : "visible";
    }
  }, []);

  const wake = useCallback(() => {
    const m = s.current;
    if (m.raf) return;
    m.last = 0;
    const step = (now: number) => {
      m.raf = 0;
      const dt = m.last ? Math.min(0.04, (now - m.last) / 1000) : 1 / 60;
      m.last = now;
      const max = m.n - 1;
      if (!m.held) {
        // Friction while it runs, then the pile it is nearest to takes hold.
        // Only a hand can throw it: going by its speed alone, one step of the
        // wheel could look like a throw on a slow frame, and went two.
        const out = m.p < 0 || m.p > max;
        if (m.thrown && Math.abs(m.v) > 3.2 && !out) m.v *= Math.exp(-dt * 2.6);
        else {
          if (m.thrown) m.aim = clamp(Math.round(m.p + m.v * 0.12), 0, max);
          m.thrown = false;
          m.v += ((m.aim - m.p) * 210 - m.v * 22) * dt;
        }
        m.p += m.v * dt;
      }
      // Against the last one said, not the last frame: a hand moves it between frames.
      const near = clamp(Math.round(m.p), 0, max);
      if (near !== m.up) {
        // One lands on the pile: the rest feel it.
        m.sway.hit((near > m.up ? -1 : 1) * Math.min(5, 1.6 + Math.abs(m.v) * 0.25));
        playSfx("key");
        m.up = near;
        setUp(near);
      }
      m.sway.step(dt);
      draw();
      const still = !m.held && Math.abs(m.v) < 0.02 && Math.abs(m.p - m.aim) < 0.004 && Math.abs(m.sway.x) < 0.03 && Math.abs(m.sway.v) < 0.3;
      if (still) {
        m.p = m.aim;
        draw();
      } else m.raf = requestAnimationFrame(step);
    };
    m.raf = requestAnimationFrame(step);
  }, [draw]);

  const go = useCallback(
    (i: number) => {
      const m = s.current;
      m.aim = clamp(i, 0, m.n - 1);
      m.thrown = false;
      if (reduced) {
        m.p = m.aim;
        m.v = 0;
        setUp((m.up = m.aim));
        return draw();
      }
      // A push, so it sets off at once and doesn't creep out of its place.
      m.v = clamp((m.aim - m.p) * 7, -3.1, 3.1);
      wake();
    },
    [draw, reduced, wake]
  );

  useEffect(() => {
    const m = s.current;
    m.n = items.length;
    if (m.p > m.n - 1) {
      m.p = m.aim = m.up = Math.max(0, m.n - 1);
      m.v = 0;
    }
    draw();
  }, [items, at, draw]);
  useEffect(() => {
    const m = s.current;
    return () => {
      cancelAnimationFrame(m.raf);
      m.raf = 0;
    };
  }, []);

  // ── A hand ──
  /** How far along a hand is. Pulling one towards you is on to the next, as pushing the pile left is. */
  const along = (e: Press) => e.clientX - (whole ? e.clientY : 0);
  const hand = useRef<{ id: number; x: number; from: number; t: number; v: number } | null>(null);
  const down = (e: Press) => {
    if (e.button) return;
    const m = s.current;
    hand.current = { id: e.pointerId, x: along(e), from: along(e), t: e.timeStamp, v: 0 };
    m.held = true;
    m.thrown = false;
    m.v = 0;
  };
  const move = (e: Press) => {
    const h = hand.current;
    if (!h || h.id !== e.pointerId) return;
    const m = s.current;
    const x = along(e);
    if (Math.abs(x - h.from) > 6 && !e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
    const dx = h.x - x;
    const dt = Math.max(1, e.timeStamp - h.t) / 1000;
    h.v += (dx / PER / dt - h.v) * 0.45;
    h.x = x;
    h.t = e.timeStamp;
    // Past the ends it gives, and less the further it goes.
    const over = m.p < 0 || m.p > m.n - 1 ? 0.3 : 1;
    if (!reduced) m.p = clamp(m.p + (dx / PER) * over, -0.45, m.n - 0.55);
    wake();
  };
  const lift = (e: Press) => {
    const h = hand.current;
    if (!h || h.id !== e.pointerId) return;
    hand.current = null;
    const m = s.current;
    m.held = false;
    const far = h.from - along(e);
    if (Math.abs(far) < 6) {
      m.aim = Math.round(m.p);
      return wake();
    }
    if (reduced) return go(Math.round(m.p) + Math.sign(far));
    m.v = e.timeStamp - h.t > 70 ? 0 : clamp(h.v, -26, 26);
    m.thrown = Math.abs(m.v) > 3.2;
    m.aim = clamp(Math.round(m.p + m.v * 0.08), 0, m.n - 1);
    wake();
  };

  // A trackpad's sideways push flips too, and with nothing to scroll, a wheel.
  const push = useRef(0);
  useEffect(() => {
    const el = box.current?.closest(".flip-view");
    if (!el) return;
    const onWheel = (ev: Event) => {
      const e = ev as WheelEvent;
      const side = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (!side && !whole) return;
      e.preventDefault();
      push.current += (side ? e.deltaX : e.deltaY) * (e.deltaMode === 1 ? 32 : 1);
      if (Math.abs(push.current) < 40) return;
      go(s.current.aim + Math.sign(push.current));
      push.current = 0;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [go, whole]);

  const onKey = (e: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    // From where it is going, not where it has got to: two quick presses are two.
    const to = by ? s.current.aim + by : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    go(to);
  };

  const record = items[at];
  const actions = usePlayerActions();
  const track = useTrackState(record?.id ?? "");
  if (!record) return null;
  const from = Math.max(0, at - AHEAD - 1);
  return (
    <div className="flip">
      <div
        className="flip-view"
        data-whole={whole || undefined}
        role="slider"
        tabIndex={0}
        aria-label="Flip through the crate"
        aria-orientation="horizontal"
        aria-valuemin={1}
        aria-valuemax={items.length}
        aria-valuenow={at + 1}
        aria-valuetext={`${record.title}, ${record.artist}`}
        onKeyDown={onKey}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={lift}
        onPointerCancel={lift}
      >
        <div className="flip-crate">
          <div className="flip-wall" data-side="back" aria-hidden />
          <div className="flip-wall" data-side="left" aria-hidden />
          <div className="flip-wall" data-side="right" aria-hidden />
          <div ref={box} className="flip-pile">
          {items.slice(from, at + BEHIND + 2).map((r, k) => (
            <div
              key={r.id}
              data-i={from + k}
              className="flip-sleeve"
              onClick={() => {
                const d = from + k - at;
                if (d) go(from + k);
                else onOpen(r);
              }}
            >
              <span className="flip-face">
                <Artwork src={r.artwork_url} artist={r.artist} title={r.title} genre={r.genre} sizes="260px" />
              </span>
              <span className="flip-back" />
            </div>
          ))}
          </div>
          <div className="flip-wall" data-side="front" aria-hidden />
        </div>
      </div>
      <div className="flip-words">
        <button
          type="button"
          onClick={() => (track ? actions.toggle() : actions.playFrom(queue, at))}
          aria-label={track === "playing" ? `Pause ${record.title}` : `Play ${record.title}`}
          className="play-key press-key flex h-12 w-12 flex-shrink-0 items-center justify-center"
        >
          {track === "playing" ? <Pause size={18} fill="currentColor" strokeWidth={0} aria-hidden /> : <Play size={18} fill="currentColor" strokeWidth={0} className="ml-0.5" aria-hidden />}
        </button>
        <button type="button" onClick={() => onOpen(record)} className="min-w-0 flex-1 text-left">
          <span className="font-wide block truncate text-[18px] font-light leading-snug">{record.title}</span>
          <span className="block truncate text-[14px] text-ink/70">{record.artist}</span>
        </button>
        <span className="text-[14px] tabular-nums text-ink/60">
          {at + 1} of {items.length}
        </span>
      </div>
    </div>
  );
}
