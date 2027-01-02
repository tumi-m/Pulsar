"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { usePlayerActions } from "@/components/player/PlayerProvider";
import { loadWithRetry } from "@/lib/lazyPanel";
import { EVERY, Pace, steps, THIRTY } from "@/lib/orbit/pace";
import { asked, handheld, insisted, skyOf, welcome } from "@/lib/orbit/page";
import type { ActName, Mark, Room } from "@/lib/room";

export interface RoomHandle {
  /** `pending` until we know; `flat` when this machine gets the photographs. */
  state: "pending" | "live" | "flat";
  drag(dx: number, dy: number): void;
  tap(x: number, y: number): void;
  /** How much of the foot of the page is spoken for, and how far to stand aside from the words on the left, in pixels. */
  foot(px: number, left?: number): void;
}

/** The live room behind the page (lib/room), and what keeps it going. */
export function useRoom(canvas: RefObject<HTMLCanvasElement | null>, act: ActName, still: boolean, onMarks: (m: Mark[]) => void): RoomHandle {
  const [state, setState] = useState<RoomHandle["state"]>("pending");
  const { getSound } = usePlayerActions();
  const live = useRef<Room | null>(null);
  const want = useRef({ act, still, onMarks, foot: 0, left: 0 });
  const loop = useRef({ raf: 0, pace: new Pace([1]), hand: false, touched: 0 });

  const wake = useCallback(() => {
    const l = loop.current;
    if (l.raf || document.hidden || !live.current) return;
    l.pace.rest();
    const frame = (now: number) => {
      l.raf = 0;
      const r = live.current;
      if (!r) return;
      // A phone draws it thirty times a second, unless there is a hand on it: one that
      // runs hot after a minute of sixty gives you neither.
      const took = l.pace.due(now, l.hand && now - l.touched > 1500 ? THIRTY : EVERY);
      if (!took) {
        l.raf = requestAnimationFrame(frame);
        return;
      }
      // It can't keep up: fewer pixels, then fewer still. If even that isn't
      // enough, a photograph of it is better than a slide show.
      const verdict = l.pace.verdict();
      if (verdict === "fewer") r.resize(r.renderer.domElement.clientWidth, r.renderer.domElement.clientHeight, l.pace.dpr);
      else if (verdict === "beaten" && !insisted()) {
        live.current = null;
        r.dispose();
        return setState("flat");
      }
      r.tick(getSound(), Math.min(0.05, took / 1000), Math.min(0.5, took / 1000));
      r.render();
      want.current.onMarks(r.marks());
      if (!want.current.still && !document.hidden) l.raf = requestAnimationFrame(frame);
    };
    l.raf = requestAnimationFrame(frame);
  }, [getSound]);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    let gone = false;
    const undo: (() => void)[] = [];
    const l = loop.current;
    void (async () => {
      await Promise.resolve();
      if (!welcome()) return setState("flat");
      const [mod] = await Promise.all([loadWithRetry(() => import("@/lib/room"), null), document.fonts?.ready]);
      if (gone) return;
      if (!mod) return setState("flat");
      const small = Math.min(window.innerWidth, window.innerHeight) < 700;
      // Everything here is soft or moving: past about two and a half million, more pixels only cost.
      l.hand = handheld();
      const finest = asked() === "low" ? 0.5 : Math.min(window.devicePixelRatio || 1, l.hand ? 1.5 : 2, Math.sqrt(2.6e6 / Math.max(1, cv.clientWidth * cv.clientHeight)));
      l.pace = new Pace(steps(finest, 0.75));
      let r: Room;
      try {
        r = new mod.Room(cv, skyOf(), want.current.act, { dpr: l.pace.dpr, light: small, still: want.current.still });
      } catch {
        return setState("flat"); // No WebGL here.
      }
      live.current = r;
      const fit = () => {
        r.resize(cv.clientWidth, cv.clientHeight, l.pace.dpr);
        r.setFoot(want.current.foot, want.current.left);
        if (want.current.still) {
          r.tick(null, 0);
          r.render();
          want.current.onMarks(r.marks());
        } else wake();
      };
      fit();
      const ro = new ResizeObserver(fit);
      ro.observe(cv);
      const recolour = () => {
        r.setSky(skyOf());
        wake();
      };
      const lost = (e: Event) => {
        e.preventDefault();
        live.current = null;
        r.dispose();
        setState("flat");
      };
      document.addEventListener("visibilitychange", wake);
      window.addEventListener("pulsar-theme-change", recolour);
      cv.addEventListener("webglcontextlost", lost);
      undo.push(
        () => ro.disconnect(),
        () => document.removeEventListener("visibilitychange", wake),
        () => window.removeEventListener("pulsar-theme-change", recolour),
        () => cv.removeEventListener("webglcontextlost", lost)
      );
      setState("live");
      wake();
    })();
    return () => {
      gone = true;
      undo.forEach((f) => f());
      cancelAnimationFrame(l.raf);
      l.raf = 0;
      live.current?.dispose();
      live.current = null;
    };
  }, [canvas, wake]);

  useEffect(() => {
    Object.assign(want.current, { act, still, onMarks });
    live.current?.show(act);
    wake();
  }, [act, still, onMarks, wake]);

  const does = useMemo(
    () => ({
      drag(dx: number, dy: number) {
        loop.current.touched = performance.now();
        live.current?.drag(dx, dy);
        wake();
      },
      foot(px: number, left = 0) {
        Object.assign(want.current, { foot: px, left });
        live.current?.setFoot(px, left);
        if (want.current.still) wake();
      },
      tap(x: number, y: number) {
        live.current?.tap(x, y);
        wake();
      },
    }),
    [wake]
  );
  return useMemo(() => ({ state, ...does }), [state, does]);
}
