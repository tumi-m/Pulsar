"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Machine, MachinePart } from "@/lib/machine";
import type { Release } from "@/lib/types";
import { emit } from "@/lib/events";
import { loadWithRetry } from "@/lib/lazyPanel";
import { useReducedMotion } from "@/lib/motion";
import { usePlayerActions, usePlayerState, useTransport } from "../player/PlayerProvider";
import "./machine.css";

/** The posters in public/machine are drawn at this shape too, so the canvas lands exactly on top. */
const SCALE = 0.95;

function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const paintOf = (el: Element) => {
  const css = getComputedStyle(el);
  const rgb = (name: string) => `rgb(${css.getPropertyValue(name).trim().split(/\s+/).join(",")})`;
  return { body: rgb("--housing-rgb"), ink: rgb("--housing-ink-rgb") };
};

/** Whether to fetch the 3D at all: not on data saver, not on a machine that will struggle. */
function welcome(): boolean {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number };
  return !nav.connection?.saveData && !(nav.deviceMemory && nav.deviceMemory <= 2);
}

/** After the page has settled, and only once it is on screen. */
function whenIdle(el: Element, run: () => void): () => void {
  let idle = 0;
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    idle = window.requestIdleCallback ? window.requestIdleCallback(run, { timeout: 2500 }) : window.setTimeout(run, 600);
  });
  io.observe(el);
  return () => {
    io.disconnect();
    if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
    else window.clearTimeout(idle);
  };
}

/** Follows the song for the machine. Its own component: the clock ticks and nothing else should render. */
function Wire({ machine, wake, fallback }: { machine: Machine; wake: () => void; fallback: Release }) {
  const { current, playing } = usePlayerState();
  const { progress, elapsed } = useTransport();
  const reduced = useReducedMotion();
  const tape = current ?? fallback;
  useEffect(() => {
    void machine.load({ title: tape.title, artist: tape.artist, genre: tape.genre }, !reduced).then(wake);
  }, [machine, tape.title, tape.artist, tape.genre, reduced, wake]);
  useEffect(() => {
    machine.setPlaying(playing && !reduced);
    wake();
  }, [machine, playing, reduced, wake]);
  const time = clock(elapsed);
  useEffect(() => {
    machine.setProgress(current ? progress : 0);
    machine.setReadout({ title: tape.title, clock: current ? time : "0:00", playing, progress: current ? progress : 0 });
    wake();
  }, [machine, current, progress, time, playing, tape.title, wake]);
  return null;
}

/**
 * The player on the painted plate: a picture of it first, in the chosen
 * finish, then the thing itself in the same place, which can be turned, and
 * whose keys work. Everything it does is also done by ordinary buttons beside
 * it, so it is hidden from assistive tech rather than described to it.
 */
export function MachineStage({ record, className = "" }: { record: Release; className?: string }) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [machine, setMachine] = useState<Machine | null>(null);
  const [ready, setReady] = useState(false);
  const [hover, setHover] = useState<MachinePart | "body" | null>(null);
  const reduced = useReducedMotion();
  const actions = usePlayerActions();
  const { current } = usePlayerState();

  const loop = useRef({ raf: 0, last: 0, seen: true, touched: 0 });
  const live = useRef<Machine | null>(null);
  const wake = useCallback(() => {
    const l = loop.current;
    if (l.raf || !l.seen || document.hidden || !live.current) return;
    l.last = 0;
    const frame = (now: number) => {
      l.raf = 0;
      const m = live.current;
      if (!m) return;
      // Reels alone don't need more than thirty frames a second; a hand on it does.
      const gap = now - l.touched < 1500 ? 0 : 30;
      if (l.last && now - l.last < gap) {
        l.raf = requestAnimationFrame(frame);
        return;
      }
      const dt = l.last ? Math.min(0.05, (now - l.last) / 1000) : 1 / 60;
      l.last = now;
      const again = m.tick(dt);
      m.render();
      if (again && l.seen && !document.hidden) l.raf = requestAnimationFrame(frame);
    };
    l.raf = requestAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const el = stage.current;
    const cv = canvas.current;
    if (!el || !cv || !welcome() || typeof IntersectionObserver === "undefined") return;
    let gone = false;
    const undo: (() => void)[] = [];
    undo.push(
      whenIdle(el, async () => {
        const mod = await loadWithRetry(() => import("@/lib/machine"), null);
        if (gone || !mod) return;
        let m: Machine;
        try {
          m = new mod.Machine(cv, { dpr: Math.min(window.devicePixelRatio || 1, 2), paint: paintOf(document.documentElement) });
        } catch {
          return; // No WebGL: the picture stays.
        }
        live.current = m;
        const fit = () => {
          m.resize(el.clientWidth, el.clientHeight, SCALE);
          // At once: setting a canvas's size clears it.
          m.tick(0);
          m.render();
        };
        fit();
        const ro = new ResizeObserver(fit);
        ro.observe(el);
        const io = new IntersectionObserver((entries) => {
          loop.current.seen = entries[entries.length - 1].isIntersecting;
          wake();
        });
        io.observe(el);
        const shown = () => wake();
        document.addEventListener("visibilitychange", shown);
        const repaint = () => {
          m.setPaint(paintOf(document.documentElement));
          wake();
        };
        window.addEventListener("pulsar-theme-change", repaint);
        const lost = (e: Event) => {
          e.preventDefault();
          setReady(false);
        };
        cv.addEventListener("webglcontextlost", lost);
        undo.push(
          () => ro.disconnect(),
          () => io.disconnect(),
          () => document.removeEventListener("visibilitychange", shown),
          () => window.removeEventListener("pulsar-theme-change", repaint),
          () => cv.removeEventListener("webglcontextlost", lost)
        );
        setMachine(m);
      })
    );
    const l = loop.current;
    return () => {
      gone = true;
      undo.forEach((f) => f());
      cancelAnimationFrame(l.raf);
      l.raf = 0;
      live.current?.dispose();
      live.current = null;
    };
  }, [wake]);

  // Shown once it has something printed on its label.
  useEffect(() => {
    if (!machine) return;
    const t = window.setTimeout(() => setReady(true), 120);
    return () => window.clearTimeout(t);
  }, [machine]);

  const at = (e: { clientX: number; clientY: number }) => {
    const b = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - b.left) / b.width) * 2 - 1, y: 1 - ((e.clientY - b.top) / b.height) * 2 };
  };
  const touch = () => {
    loop.current.touched = performance.now();
    wake();
  };
  const grip = useRef<{ x: number; y: number; part: MachinePart | null; moved: boolean } | null>(null);

  const act = (part: MachinePart) => {
    if (part === "play") return current ? actions.toggle() : actions.play(record);
    if (part === "next") return actions.next();
    if (part === "prev") return actions.previous();
    emit("pulsar-open-release", current ?? record);
  };

  return (
    <div ref={stage} className={`machine-stage ${className}`} data-ready={ready || undefined} aria-hidden>
      {/* The one for the finish is chosen by CSS, before any script runs. */}
      <span className="machine-poster" />
      <canvas
        ref={canvas}
        className="machine-canvas"
        style={{ cursor: hover && hover !== "body" ? "pointer" : hover === "body" ? "grab" : undefined }}
        onPointerMove={(e) => {
          const m = machine;
          if (!m) return;
          const p = at(e);
          const g = grip.current;
          if (g) {
            const dx = e.clientX - g.x;
            const dy = e.clientY - g.y;
            if (!g.moved && Math.hypot(dx, dy) < 6) return;
            if (!g.moved && g.part) m.press(g.part, false);
            g.moved = true;
            m.drag(dx * 0.0055, e.pointerType === "mouse" ? dy * 0.004 : 0);
            g.x = e.clientX;
            g.y = e.clientY;
          } else if (e.pointerType === "mouse") {
            if (!reduced) m.lean(p.x, -p.y);
            const part = m.partAt(p.x, p.y);
            setHover(part ?? "body");
          }
          touch();
        }}
        onPointerLeave={() => {
          machine?.lean(0, 0);
          setHover(null);
          if (machine) touch();
        }}
        onPointerDown={(e) => {
          if (!machine || e.button !== 0) return;
          const p = at(e);
          const part = machine.partAt(p.x, p.y);
          e.currentTarget.setPointerCapture(e.pointerId);
          grip.current = { x: e.clientX, y: e.clientY, part, moved: false };
          if (part) machine.press(part, true);
          else machine.hold(true);
          machine.hold(true);
          touch();
        }}
        onPointerUp={() => {
          const g = grip.current;
          grip.current = null;
          if (!machine || !g) return;
          machine.hold(false);
          if (g.part) machine.press(g.part, false);
          if (g.part && !g.moved) act(g.part);
          touch();
        }}
        onPointerCancel={() => {
          const g = grip.current;
          grip.current = null;
          machine?.hold(false);
          if (g?.part) machine?.press(g.part, false);
          if (machine) touch();
        }}
      />
      {machine && <Wire machine={machine} wake={wake} fallback={record} />}
    </div>
  );
}
