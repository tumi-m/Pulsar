"use client";

import { useEffect, useRef, useState } from "react";
import type { Cassette } from "@/lib/orbit/cassette";
import { loadWithRetry } from "@/lib/lazyPanel";
import { useReducedMotion } from "@/lib/motion";
import { EVERY, Pace, steps, THIRTY } from "@/lib/orbit/pace";
import { handheld, welcome } from "@/lib/orbit/page";

/**
 * The tape on its own page. A photograph of it is there from the first paint;
 * the live one takes its place once the page is idle, turns its reels while the
 * tape plays and leans toward the pointer. Decoration: the keys beside it do
 * everything.
 */
export function TapeStage({ slug, index, plastic, playing }: { slug: string; index: number; plastic: string; playing: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<{ deck: Cassette; wake: () => void } | null>(null);
  const on = useRef(playing);
  const [ready, setReady] = useState(false);
  const reduced = useReducedMotion();

  useEffect(() => {
    on.current = playing;
    live.current?.deck.setPlaying(playing);
    live.current?.wake();
  }, [playing]);

  useEffect(() => {
    const el = stage.current;
    const into = host.current;
    if (!el || !into || reduced || !welcome()) return;
    let gone = false;
    const undo: (() => void)[] = [];
    const begin = async () => {
      const label = new Image();
      label.src = `/tapes/${slug}-label.webp`;
      const [mod] = await Promise.all([loadWithRetry(() => import("@/lib/orbit/cassette"), null), label.decode().catch(() => null)]);
      if (gone || !mod || !label.naturalWidth) return;
      // Its own canvas each time: a disposed one cannot be drawn on again.
      const canvas = document.createElement("canvas");
      let deck: Cassette;
      const hand = handheld();
      const pace = new Pace(steps(Math.min(window.devicePixelRatio || 1, 2), 1));
      try {
        deck = new mod.Cassette(canvas, pace.dpr);
      } catch {
        return; // No WebGL: the photograph stays.
      }
      canvas.style.cssText = "width:100%;height:100%;display:block";
      into.append(canvas);
      undo.push(() => {
        deck.dispose();
        canvas.remove();
      });
      deck.show(index, plastic, label);
      deck.setPlaying(on.current);
      const s = { raf: 0, seen: true, touched: 0 };
      const root = document.documentElement;
      const frame = (now: number) => {
        s.raf = 0;
        if (!s.seen || document.hidden || root.hasAttribute("data-overlay")) return;
        s.raf = requestAnimationFrame(frame);
        // While a phone's page is moving, the page has all of it.
        if (hand && root.hasAttribute("data-scrolling")) return pace.rest();
        // Drifting is slow enough for thirty frames a second. Turning reels aren't, where there is the power for more.
        const took = pace.due(now, (on.current && !hand) || now - s.touched < 1500 ? EVERY : THIRTY);
        if (!took) return;
        if (pace.verdict() === "fewer") deck.setDpr(pace.dpr);
        deck.tick(Math.min(0.05, took / 1000));
        deck.render();
      };
      const wake = () => {
        if (s.raf || gone) return;
        pace.rest();
        s.raf = requestAnimationFrame(frame);
      };
      const fit = () => {
        deck.resize(el.clientWidth, el.clientHeight);
        deck.render();
      };
      fit();
      const ro = new ResizeObserver(fit);
      ro.observe(el);
      const io = new IntersectionObserver((e) => {
        s.seen = e[e.length - 1].isIntersecting;
        wake();
      });
      io.observe(el);
      const mo = new MutationObserver(wake);
      mo.observe(root, { attributeFilter: ["data-overlay"] });
      const move = (e: PointerEvent) => {
        if (e.pointerType !== "mouse") return;
        const b = el.getBoundingClientRect();
        s.touched = performance.now();
        deck.lean(Math.max(-1, Math.min(1, ((e.clientX - b.left) / b.width) * 2 - 1)), Math.max(-1, Math.min(1, 1 - ((e.clientY - b.top) / b.height) * 2)));
        wake();
      };
      const leave = () => deck.lean(0, 0);
      const lost = (e: Event) => {
        e.preventDefault();
        setReady(false);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerleave", leave);
      canvas.addEventListener("webglcontextlost", lost);
      document.addEventListener("visibilitychange", wake);
      undo.push(
        () => cancelAnimationFrame(s.raf),
        () => ro.disconnect(),
        () => io.disconnect(),
        () => mo.disconnect(),
        () => el.removeEventListener("pointermove", move),
        () => el.removeEventListener("pointerleave", leave),
        () => document.removeEventListener("visibilitychange", wake)
      );
      live.current = { deck, wake };
      setReady(true);
    };
    const idle = window.requestIdleCallback ? window.requestIdleCallback(() => void begin(), { timeout: 1500 }) : window.setTimeout(() => void begin(), 400);
    undo.push(() => (window.cancelIdleCallback ? window.cancelIdleCallback(idle) : window.clearTimeout(idle)));
    return () => {
      gone = true;
      live.current = null;
      setReady(false);
      undo.reverse().forEach((f) => f());
    };
  }, [slug, index, plastic, reduced]);

  return (
    <div ref={stage} className="tape-stage" data-ready={ready || undefined} aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/tapes/${slug}.avif`} alt="" width={760} height={540} fetchPriority="high" draggable={false} className="tape-photo" />
      <div ref={host} className="tape-live" />
    </div>
  );
}
