"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { usePlayerActions, usePlayerState } from "@/components/player/PlayerProvider";
import type { Clip } from "@/lib/clips/feed";
import { loadWithRetry } from "@/lib/lazyPanel";
import { Ear } from "@/lib/beat/ear";
import { EVERY, Pace, steps, THIRTY } from "@/lib/orbit/pace";
import { drifter, handheld, insisted, skyOf, welcome } from "@/lib/orbit/page";
import type { Space, Stop } from "@/lib/orbit/space";
import { hash } from "@/lib/sleeve";

/** What hangs in the space for a clip. One record in three comes with its cassette. */
export function stopOf(c: Clip): Stop {
  if (c.kind === "flip") return { key: c.key, kind: "pair", a: drifter(c.source), b: drifter(c.release) };
  if (c.kind === "guess") return { key: c.key, kind: "secret", a: drifter(c.release) };
  return { key: c.key, kind: hash(c.key) % 3 === 0 ? "tape" : "record", a: drifter(c.release) };
}

export interface SpaceHandle {
  /** `pending` until we know; `flat` when this machine gets the plain version. */
  state: "pending" | "live" | "flat";
  pos(v: number): void;
  half(i: number, half: number): void;
  tell(i: number): void;
  lean(x: number, y: number): void;
  scrub(dx: number): void;
  /** Called straight after every frame, while the canvas still holds it. */
  watch(fn: ((canvas: HTMLCanvasElement) => void) | null): void;
}

/** The live space behind the feed (lib/orbit/space.ts), and what keeps it going. */
export function useSpace(canvas: RefObject<HTMLCanvasElement | null>, clips: readonly Clip[], still: boolean): SpaceHandle {
  const [state, setState] = useState<SpaceHandle["state"]>("pending");
  const { playing } = usePlayerState();
  const { getSound } = usePlayerActions();
  // A sleeve is at the top of its swing about a twentieth of a second after it is knocked.
  const [ear] = useState(() => new Ear(0.06));
  const live = useRef<Space | null>(null);
  const want = useRef({ pos: 0, playing: false, still, halves: new Map<number, number>(), told: new Set<number>() });
  const loop = useRef({ raf: 0, pace: new Pace([1]), hand: false, touched: 0 });
  const watcher = useRef<((c: HTMLCanvasElement) => void) | null>(null);

  const wake = useCallback(() => {
    const l = loop.current;
    if (l.raf || document.hidden || !live.current) return;
    l.pace.rest();
    const frame = (now: number) => {
      l.raf = 0;
      const s = live.current;
      if (!s) return;
      // All it can for a swipe or a hand on the record. For a song, a phone gives it thirty a second.
      const busy = now - l.touched < (l.hand ? 700 : 1500) || watcher.current || (want.current.playing && !l.hand);
      const took = l.pace.due(now, busy ? EVERY : THIRTY);
      if (!took) {
        l.raf = requestAnimationFrame(frame);
        return;
      }
      // It can't keep up: fewer pixels. If that isn't enough the plain version is
      // the better one, because its sleeve moves with the finger.
      const verdict = l.pace.verdict();
      if (verdict === "fewer") s.setDpr(l.pace.dpr);
      else if (verdict === "beaten" && !insisted()) {
        live.current = null;
        s.dispose();
        return setState("flat");
      }
      s.hear(ear.read(getSound(), took / 1000));
      const more = s.tick(Math.min(0.05, took / 1000));
      s.render();
      if (canvas.current) watcher.current?.(canvas.current);
      if (more && !want.current.still && !document.hidden) l.raf = requestAnimationFrame(frame);
    };
    l.raf = requestAnimationFrame(frame);
  }, [canvas, ear, getSound]);

  const stops = useMemo(() => clips.map(stopOf), [clips]);
  const stopsRef = useRef(stops);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    let gone = false;
    const undo: (() => void)[] = [];
    void (async () => {
      await Promise.resolve();
      if (!welcome()) return setState("flat");
      const mod = await loadWithRetry(() => import("@/lib/orbit/space"), null);
      if (gone) return;
      if (!mod) return setState("flat");
      const small = Math.min(window.innerWidth, window.innerHeight) < 700;
      const l = loop.current;
      l.hand = handheld();
      l.pace = new Pace(steps(Math.min(window.devicePixelRatio || 1, l.hand ? 1.75 : 2), 0.75));
      let s: Space;
      try {
        s = new mod.Space(cv, skyOf(), { dpr: l.pace.dpr, light: small, still: want.current.still });
      } catch {
        return setState("flat"); // No WebGL here.
      }
      undo.push(() => s.dispose());
      s.resize(cv.clientWidth, cv.clientHeight);
      s.set(stopsRef.current);
      await s.prepare();
      if (gone) return;
      live.current = s;
      const w = want.current;
      const fit = () => {
        s.resize(cv.clientWidth, cv.clientHeight);
        s.tick(0);
        s.render();
      };
      // They may have changed while it was getting ready.
      s.set(stopsRef.current);
      s.setPos(w.pos);
      s.setPlaying(w.playing);
      w.halves.forEach((h, i) => s.setHalf(i, h));
      w.told.forEach((i) => s.tell(i));
      fit();
      const ro = new ResizeObserver(fit);
      ro.observe(cv);
      const again = () => wake();
      const recolour = () => {
        s.setSky(skyOf());
        wake();
      };
      const lost = (e: Event) => {
        e.preventDefault();
        setState("flat");
      };
      document.addEventListener("visibilitychange", again);
      window.addEventListener("pulsar-theme-change", recolour);
      cv.addEventListener("webglcontextlost", lost);
      // Covers arrive when they arrive, and somebody who wants no motion still wants those.
      const poll = w.still ? window.setInterval(wake, 700) : 0;
      undo.push(
        () => ro.disconnect(),
        () => window.clearInterval(poll),
        () => document.removeEventListener("visibilitychange", again),
        () => window.removeEventListener("pulsar-theme-change", recolour),
        () => cv.removeEventListener("webglcontextlost", lost)
      );
      setState("live");
      wake();
    })();
    const l = loop.current;
    return () => {
      gone = true;
      undo.forEach((f) => f());
      cancelAnimationFrame(l.raf);
      l.raf = 0;
      live.current = null;
    };
  }, [canvas, wake]);

  useEffect(() => {
    want.current.halves.clear();
    want.current.told.clear();
    stopsRef.current = stops;
    live.current?.set(stops);
    wake();
  }, [stops, wake]);
  useEffect(() => {
    want.current.playing = playing;
    live.current?.setPlaying(playing);
    wake();
  }, [playing, wake]);

  const does = useMemo(() => {
    const touch = () => {
      loop.current.touched = performance.now();
      wake();
    };
    return {
      pos(v: number) {
        want.current.pos = v;
        live.current?.setPos(v);
        touch();
      },
      half(i: number, h: number) {
        want.current.halves.set(i, h);
        live.current?.setHalf(i, h);
        touch();
      },
      tell(i: number) {
        want.current.told.add(i);
        live.current?.tell(i);
        touch();
      },
      lean(x: number, y: number) {
        if (want.current.still) return;
        live.current?.lean(x, y);
        touch();
      },
      scrub(dx: number) {
        live.current?.scrub(dx);
        touch();
      },
      watch(fn: ((c: HTMLCanvasElement) => void) | null) {
        watcher.current = fn;
        touch();
      },
    };
  }, [wake]);
  return useMemo(() => ({ state, ...does }), [state, does]);
}
