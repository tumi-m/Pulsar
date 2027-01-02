"use client";

import { useEffect, type RefObject } from "react";
import { Spring } from "@/lib/beat/spring";

/**
 * Weight, for the interface. Three rules:
 *   - a thing keeps going the way it was going until something stops it;
 *   - what is thrown falls;
 *   - what is hit rings, and stops.
 * Paths are worked out up front where they can be and handed to the browser as
 * keyframes, so they keep time while the page is busy.
 */

const still = (): boolean => {
  try {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  } catch {
    return false;
  }
};

export interface Flight {
  /** Where it is at each of `at` (0..1 of the way through time). */
  points: { at: number; x: number; y: number }[];
  ms: number;
}

/**
 * From here to (dx, dy) under gravity, y down. It rises `lift` above whichever
 * end is higher, and takes as long as falling takes: only a very long throw is
 * hurried, by pulling harder.
 */
export function throwPath(dx: number, dy: number, lift: number, { g = 3400, longest = 0.82, samples = 30 } = {}): Flight {
  const top = Math.min(0, dy) - Math.max(1, lift);
  const time = (pull: number) => [Math.sqrt((-2 * top) / pull), Math.sqrt((2 * (dy - top)) / pull)];
  let [up, down] = time(g);
  if (up + down > longest) [up, down] = time(g * ((up + down) / longest) ** 2);
  const total = up + down;
  const pull = (-2 * top) / (up * up);
  const points = Array.from({ length: samples + 1 }, (_, i) => {
    const t = (i / samples) * total;
    return { at: i / samples, x: (dx * t) / total, y: -pull * up * t + 0.5 * pull * t * t };
  });
  return { points, ms: Math.round(total * 1000) };
}

/** What a knock does afterwards: 0 at rest, 1 at about its furthest. */
export function ring(hz: number, damp: number, { samples = 32, until = 0.012 } = {}): { points: number[]; ms: number } {
  const s = new Spring(hz, damp);
  s.hit(1);
  const secs = -Math.log(until) / (damp * hz * Math.PI * 2);
  const points = [0];
  for (let i = 1; i <= samples; i++) points.push(s.step(secs / samples));
  points[samples] = 0;
  return { points, ms: Math.round(secs * 1000) };
}

/** Knock an element: it gives by `px` downwards, and rings. Uses `translate`, so it leaves `transform` alone. */
export function knock(el: Element, px: number, delay = 0): void {
  if (still() || typeof el.animate !== "function") return;
  const r = ring(4.4, 0.24);
  el.animate(
    r.points.map((v) => ({ translate: `0 ${(v * px).toFixed(2)}px`, scale: `${(1 + v * 0.05).toFixed(4)} ${(1 - v * 0.09).toFixed(4)}` })),
    { duration: r.ms, delay }
  );
}

/**
 * A platter: the motor pulls it up to speed, and it coasts when it is let go.
 * The turning itself is a CSS animation on `el` or its ::after; this only sets
 * how fast it runs.
 */
export function usePlatter(ref: RefObject<Element | null>, running: boolean): void {
  useEffect(() => {
    let raf = 0;
    let last = 0;
    let rate = 0;
    let turn: Animation;
    const goal = running ? 1 : 0;
    // With the next frame: asked for its animations now, the browser has to work
    // out everything the same press has changed, and then work it out again.
    const start = (now: number) => {
      const found = ref.current?.getAnimations?.({ subtree: true }).find((a) => a instanceof CSSAnimation);
      if (!found) return;
      turn = found;
      rate = turn.playState === "paused" ? 0 : turn.playbackRate;
      if (running) {
        turn.playbackRate = Math.max(rate, 0.001);
        turn.play();
      }
      step(now);
    };
    const step = (now: number) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      // A direct drive takes hold quicker than bearings give up.
      rate += (goal - rate) * (1 - Math.exp(-dt / (running ? 0.28 : 0.62)));
      if (Math.abs(goal - rate) < 0.012) {
        if (running) turn.playbackRate = 1;
        else turn.pause();
        return;
      }
      turn.playbackRate = rate;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(start);
    return () => cancelAnimationFrame(raf);
  }, [ref, running]);
}

const MOST = 6.5;

/**
 * The sleeve under the pointer leans to face it, and swings back when it goes.
 * One listener for a whole wall: it writes --lean-x and --lean-y on `.tile`s
 * that CSS has marked as hovered, and runs only while one is moving.
 */
export function useLean(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const wall = ref.current;
    if (!wall || !window.matchMedia?.("(hover: hover)").matches) return;
    const moving = new Map<HTMLElement, { x: Spring; y: Spring; tx: number; ty: number }>();
    let raf = 0;
    let last = 0;
    const step = (now: number) => {
      raf = 0;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      for (const [el, m] of moving) {
        m.x.step(dt, m.tx);
        m.y.step(dt, m.ty);
        const rest = !m.tx && !m.ty && Math.abs(m.x.x) + Math.abs(m.y.x) < 0.05 && Math.abs(m.x.v) + Math.abs(m.y.v) < 0.4;
        if (rest || !el.isConnected) {
          el.removeAttribute("data-lean");
          el.style.removeProperty("--lean-x");
          el.style.removeProperty("--lean-y");
          moving.delete(el);
          continue;
        }
        el.style.setProperty("--lean-x", `${m.x.x.toFixed(2)}deg`);
        el.style.setProperty("--lean-y", `${m.y.x.toFixed(2)}deg`);
        el.setAttribute("data-lean", "");
      }
      if (moving.size) raf = requestAnimationFrame(step);
      else last = 0;
    };
    const wake = () => {
      if (!raf && moving.size) raf = requestAnimationFrame(step);
    };
    const letGo = (but?: Element | null) => {
      for (const [el, m] of moving) if (el !== but) m.tx = m.ty = 0;
      wake();
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch" || still()) return;
      const el = (e.target as Element | null)?.closest?.<HTMLElement>(".tile[data-hover]");
      letGo(el);
      if (!el) return;
      const b = el.getBoundingClientRect();
      const m = moving.get(el) ?? { x: new Spring(2.6, 0.42), y: new Spring(2.6, 0.42), tx: 0, ty: 0 };
      m.ty = ((e.clientX - b.left) / b.width - 0.5) * 2 * MOST;
      m.tx = -((e.clientY - b.top) / b.height - 0.5) * 2 * MOST;
      moving.set(el, m);
      wake();
    };
    const onLeave = () => letGo();
    wall.addEventListener("pointermove", onMove, { passive: true });
    wall.addEventListener("pointerleave", onLeave);
    return () => {
      wall.removeEventListener("pointermove", onMove);
      wall.removeEventListener("pointerleave", onLeave);
      cancelAnimationFrame(raf);
    };
  }, [ref]);
}
