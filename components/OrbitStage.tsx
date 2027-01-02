"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Drifter, Orbit } from "@/lib/orbit";
import type { Release } from "@/lib/types";
import { emit } from "@/lib/events";
import { loadWithRetry } from "@/lib/lazyPanel";
import { useReducedMotion } from "@/lib/motion";
import { EVERY, Pace, steps, THIRTY } from "@/lib/orbit/pace";
import { drifter, handheld, skyOf, welcome } from "@/lib/orbit/page";
import { Ear } from "@/lib/beat/ear";
import { Artwork } from "./Artwork";
import { usePlayerActions, usePlayerState } from "./player/PlayerProvider";


/**
 * The live sky over the home page (lib/orbit). A picture of the same record is
 * there from the first paint; this fades in on top of it once the page is idle.
 *
 * What it answers to: the pointer (it leans, and whatever drifts under the
 * pointer turns to face you), a press (a sleeve opens, the big record plays), a
 * sideways drag (you spin the record), the scroll, and the music. Everything it
 * does has an ordinary button elsewhere on the page, so it is hidden from
 * assistive tech rather than described to it.
 */
export function OrbitStage({ record, around }: { record: Release; around: readonly Release[] }) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tag = useRef<HTMLSpanElement>(null);
  const [orbit, setOrbit] = useState<Orbit | null>(null);
  const [ready, setReady] = useState(false);
  const reduced = useReducedMotion();
  const actions = usePlayerActions();
  const { current, playing } = usePlayerState();
  const { getSound } = actions;

  const live = useRef<Orbit | null>(null);
  const shown = useRef(false);
  const loop = useRef({ raf: 0, pace: new Pace([1]), hand: false, seen: true, touched: 0, scrolled: 0, frozen: false });
  // The wave leaves the record as the drum lands.
  const [ear] = useState(() => new Ear(0.035));
  const still = useRef(reduced);

  const wake = useCallback(() => {
    const l = loop.current;
    if (l.raf || !l.seen || document.hidden || !live.current) return;
    l.pace.rest();
    const frame = (now: number) => {
      l.raf = 0;
      const o = live.current;
      if (!o) return;
      const held = document.documentElement.hasAttribute("data-overlay");
      // While a phone's page is moving, the page has all of the phone: the sky
      // goes by as the picture it was, and carries on when the finger stops.
      if (l.hand && now - l.scrolled < 160) {
        l.pace.rest();
        l.raf = requestAnimationFrame(frame);
        return;
      }
      // Things adrift don't need more than thirty frames a second; a hand does, and so does a drum where there is the power for it.
      const took = l.pace.due(now, now - l.touched < 1600 || (ear.now.running && !l.hand) ? EVERY : THIRTY);
      if (!took) {
        l.raf = requestAnimationFrame(frame);
        return;
      }
      // If it can't keep up, first fewer pixels, then no movement of its own.
      const verdict = l.pace.verdict();
      if (verdict === "fewer") o.setDpr(l.pace.dpr);
      else if (verdict === "beaten") l.frozen = true;
      const dt = Math.min(0.05, took / 1000);
      o.hear(ear.read(getSound(), took / 1000));
      const again = o.tick(dt);
      o.render();
      const rest = still.current || held || (l.frozen && now - l.touched > 1600);
      if (again && !rest && l.seen && !document.hidden) l.raf = requestAnimationFrame(frame);
    };
    l.raf = requestAnimationFrame(frame);
  }, [ear, getSound]);
  useEffect(() => {
    still.current = reduced;
  });

  useEffect(() => {
    const el = stage.current;
    const cv = canvas.current;
    if (!el || !cv || !welcome() || typeof IntersectionObserver === "undefined") return;
    let gone = false;
    const undo: (() => void)[] = [];
    const begin = async () => {
      const mod = await loadWithRetry(() => import("@/lib/orbit"), null);
      if (gone || !mod) return;
      const small = Math.min(window.innerWidth, window.innerHeight) < 700;
      const l = loop.current;
      l.hand = handheld();
      l.pace = new Pace(steps(Math.min(window.devicePixelRatio || 1, l.hand ? 1.5 : 2), 1));
      let o: Orbit;
      try {
        o = new mod.Orbit(cv, skyOf(), { dpr: l.pace.dpr, light: small, still: Boolean(still.current) });
      } catch {
        return; // No WebGL: the picture stays.
      }
      live.current = o;
      const fit = () => {
        o.resize(el.clientWidth, el.clientHeight);
        // Nothing is shown before everything is in it.
        if (!shown.current) return;
        // At once: setting a canvas's size clears it.
        o.tick(0);
        o.render();
      };
      fit();
      const ro = new ResizeObserver(fit);
      ro.observe(el);
      const io = new IntersectionObserver(
        (entries) => {
          const e = entries[entries.length - 1];
          // A sliver of it at the top of a phone isn't worth drawing all of it for.
          l.seen = e.isIntersecting && (!l.hand || e.intersectionRatio > 0.15);
          wake();
        },
        { threshold: [0, 0.15] }
      );
      io.observe(el);
      const again = () => wake();
      const recolour = () => {
        o.setSky(skyOf());
        wake();
      };
      const scrolled = () => {
        if (!l.seen) return;
        if (l.hand) l.scrolled = performance.now();
        else o.setScroll(window.scrollY / Math.max(1, el.clientHeight));
        wake();
      };
      const lost = (e: Event) => {
        e.preventDefault();
        setReady(false);
      };
      document.addEventListener("visibilitychange", again);
      window.addEventListener("pulsar-theme-change", recolour);
      window.addEventListener("scroll", scrolled, { passive: true });
      cv.addEventListener("webglcontextlost", lost);
      // A sheet closing over it lets it move again.
      const mo = new MutationObserver(again);
      mo.observe(document.documentElement, { attributeFilter: ["data-overlay"] });
      undo.push(
        () => ro.disconnect(),
        () => io.disconnect(),
        () => mo.disconnect(),
        () => document.removeEventListener("visibilitychange", again),
        () => window.removeEventListener("pulsar-theme-change", recolour),
        () => window.removeEventListener("scroll", scrolled),
        () => cv.removeEventListener("webglcontextlost", lost)
      );
      scrolled();
      setOrbit(o);
    };
    const idle = window.requestIdleCallback
      ? window.requestIdleCallback(() => void begin(), { timeout: 2000 })
      : window.setTimeout(() => void begin(), 500);
    undo.push(() => (window.cancelIdleCallback ? window.cancelIdleCallback(idle) : window.clearTimeout(idle)));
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

  // The big record is whatever is playing; until something is, it is today's.
  const centre = current ?? record;
  useEffect(() => {
    if (!orbit) return;
    let on = true;
    void orbit
      .load(drifter(record), around.map(drifter))
      .then(() => orbit.prepare())
      .then(() => {
        if (!on) return;
        shown.current = true;
        wake();
        setReady(true);
      });
    return () => {
      on = false;
    };
  }, [orbit, record, around, wake]);
  useEffect(() => {
    if (!orbit || !ready) return;
    void orbit.setLabel(drifter(centre)).then(wake);
    // Only the record it shows matters, not the object that carries it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orbit, ready, centre.id, wake]);
  useEffect(() => {
    orbit?.setPlaying(playing);
    wake();
  }, [orbit, playing, wake]);

  const at = (e: { clientX: number; clientY: number }) => {
    const b = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - b.left) / b.width) * 2 - 1, y: 1 - ((e.clientY - b.top) / b.height) * 2, px: e.clientX - b.left, py: e.clientY - b.top, w: b.width };
  };
  const touch = () => {
    loop.current.touched = performance.now();
    wake();
  };
  const say = (what: Drifter | "record" | null, p?: { px: number; py: number; w: number }) => {
    const el = tag.current;
    if (!el) return;
    el.toggleAttribute("data-on", Boolean(what) && what !== "record");
    if (!what || what === "record" || !p) return;
    el.textContent = `${what.title}, ${what.artist}`;
    const left = Math.max(8, Math.min(p.w - 268, p.px - 60));
    el.style.transform = `translate(${left}px, ${Math.max(70, p.py - 52)}px)`;
  };
  const grip = useRef<{ x: number; y: number; what: Drifter | "record" | null; moved: boolean } | null>(null);

  const act = (what: Drifter | "record") => {
    if (what === "record") return current ? actions.toggle() : actions.play(record);
    const r = around.find((x) => x.id === what.id);
    if (r) emit("pulsar-open-release", r);
  };

  return (
    <div ref={stage} className="hero-stage" data-ready={ready || undefined} aria-hidden>
      <span className="hero-still">
        {/* The one for the chosen sky is picked by CSS, before any script runs. */}
        <span className="hero-poster" />
        {/* The picture's label is blank: the record on it is laid over. Once the
            live one is up, there is nothing under it to dress. */}
        <span className="hero-label" data-turning={playing || undefined}>
          <span className="hero-label-face">
            <Artwork src={centre.artwork_url} artist={centre.artist} title={centre.sleeve_title ?? centre.title} genre={centre.genre} sizes="420px" />
          </span>
          <span className="hero-label-hole" />
        </span>
      </span>
      <canvas
        ref={canvas}
        className="hero-canvas"
        onPointerMove={(e) => {
          if (!orbit) return;
          const p = at(e);
          const g = grip.current;
          if (g) {
            const dx = e.clientX - g.x;
            if (!g.moved && Math.hypot(dx, e.clientY - g.y) < 6) return;
            g.moved = true;
            orbit.scratch(dx / p.w);
            g.x = e.clientX;
            g.y = e.clientY;
          } else if (e.pointerType === "mouse") {
            if (!reduced) orbit.lean(p.x, p.y);
            const what = orbit.under(p.x, p.y);
            e.currentTarget.style.cursor = what === "record" ? "grab" : what ? "pointer" : "";
            say(what, p);
          }
          touch();
        }}
        onPointerLeave={() => {
          orbit?.leave();
          say(null);
          if (orbit) touch();
        }}
        onPointerDown={(e) => {
          if (!orbit || e.button !== 0) return;
          const p = at(e);
          const what = orbit.under(p.x, p.y);
          if (!what) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          grip.current = { x: e.clientX, y: e.clientY, what, moved: false };
          touch();
        }}
        onPointerUp={(e) => {
          const g = grip.current;
          grip.current = null;
          if (e.pointerType !== "mouse") orbit?.leave();
          if (g?.what && !g.moved) act(g.what);
        }}
        onPointerCancel={() => {
          grip.current = null;
          orbit?.leave();
        }}
      />
      <span ref={tag} className="hero-tag" />
    </div>
  );
}
