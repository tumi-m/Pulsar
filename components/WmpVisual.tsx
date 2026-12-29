"use client";

import { useEffect, useRef } from "react";
import type { Release } from "@/lib/types";
import { usePlayer } from "./player/PlayerProvider";
import { AudioEngine } from "@/lib/audio-engine";
import { paletteOf, FALLBACK_PALETTE, type Palette } from "@/lib/palette";

export type WmpMode = "bars" | "waves" | "ambience";

/** Linear blend of two normalised RGB triples. */
const mixRgb = (
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  m: number
): [number, number, number] => [
  a[0] + (b[0] - a[0]) * m,
  a[1] + (b[1] - a[1]) * m,
  a[2] + (b[2] - a[2]) * m,
];

/**
 * What a media player used to show you: bars and waves, in this record's
 * colours and at this hour.
 *
 *   bars     — spectrum analyser: rounded columns, falling caps, and the same
 *              again in the floor.
 *   waves    — oscilloscope: glowing multi-trace waveform.
 *   ambience — flowing plasma bands that pulse with the low end.
 *
 * Canvas 2D (cheap, universally supported). Reads the SHARED player analyser,
 * so it reacts to whatever is playing. Pauses when hidden and caps to ~30fps on
 * touch devices to stay easy on phone batteries.
 */
export function WmpVisual({
  release,
  mode,
  className = "",
}: {
  release: Release | null;
  mode: WmpMode;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number>(0);
  const player = usePlayer();

  // Refs so the render loop never rebuilds on play/pause.
  const modeRef = useRef<WmpMode>(mode);
  const getSoundRef = useRef(player.getSound);
  const playingRef = useRef(player.playing);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  // Album-art colours, so Bars/Waves/Ambience are tinted by the record itself
  // rather than a fixed scheme.
  const paletteRef = useRef<Palette>(FALLBACK_PALETTE);
  useEffect(() => {
    let cancelled = false;
    paletteRef.current = FALLBACK_PALETTE;
    if (!release) return;
    void paletteOf(release).then((p) => {
      if (!cancelled) paletteRef.current = p;
    });
    return () => {
      cancelled = true;
    };
  }, [release]);
  useEffect(() => {
    getSoundRef.current = player.getSound;
    playingRef.current = player.playing;
  }, [player.getSound, player.playing]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const touch = window.matchMedia("(pointer: coarse)").matches;
    const DPR = Math.min(window.devicePixelRatio || 1, touch ? 1.5 : 2);

    let w = 0;
    let h = 0;
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      w = Math.max(1, Math.round(r.width));
      h = Math.max(1, Math.round(r.height));
      canvas.width = Math.round(w * DPR);
      canvas.height = Math.round(h * DPR);
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    // ── analysis ──────────────────────────────────────
    // Shared engine: the song's own beats and bands (lib/beat), on every device.
    const BANDS = touch ? 32 : 48;
    const engine = new AudioEngine({ bands: BANDS });
    const peaks = new Float32Array(BANDS); // falling peak caps
    let af = engine.update(null, 0.016, false);
    let t = 0;

    // ── drawing ───────────────────────────────────────
    const css = (c: readonly [number, number, number], a = 1) => `rgba(${(c[0] * 255) | 0},${(c[1] * 255) | 0},${(c[2] * 255) | 0},${a})`;
    const drawBars = () => {
      const pal = paletteRef.current;
      const floor = h * 0.68; // bars sit above a reflective "floor"
      const gap = Math.max(2, w / BANDS / 3.4);
      const bw = (w - gap * (BANDS + 1)) / BANDS;
      const round = Math.min(bw / 2, 7);
      // One ramp for the lot, the cover's own two colours going up into cream.
      const ramp = ctx.createLinearGradient(0, floor, 0, 0);
      ramp.addColorStop(0, css(pal.primary));
      ramp.addColorStop(0.62, css(pal.accent));
      ramp.addColorStop(1, "rgb(251,238,222)");
      ctx.fillStyle = ramp;

      for (let i = 0; i < BANDS; i++) {
        // The engine already applies fast-attack / slow-release smoothing.
        const v = Math.max(0, Math.min(1, af.bands[i]));
        peaks[i] = Math.max(peaks[i] - 0.006, v);

        const x = gap + i * (bw + gap);
        const barH = Math.max(bw, v * floor * 0.8);
        ctx.beginPath();
        ctx.roundRect(x, floor - barH, bw, barH, round);
        ctx.fill();
        // Where it was a moment ago, on its way down.
        ctx.globalAlpha = 0.75;
        ctx.beginPath();
        ctx.roundRect(x, Math.max(2, floor - peaks[i] * floor * 0.8 - 8), bw, 3, 1.5);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // The same again in the floor, going under.
      const under = h - floor;
      const sink = ctx.createLinearGradient(0, floor, 0, h);
      sink.addColorStop(0, css(pal.primary, 0.26));
      sink.addColorStop(1, css(pal.primary, 0));
      ctx.fillStyle = sink;
      ctx.beginPath();
      for (let i = 0; i < BANDS; i++) {
        const v = Math.max(0, Math.min(1, af.bands[i]));
        ctx.roundRect(gap + i * (bw + gap), floor + 5, bw, Math.max(bw, v * under), round);
      }
      ctx.fill();
    };

    const drawWaves = () => {
      const live = !af.isSynthetic;
      const pal = paletteRef.current;
      const traces = [
        { c: css(pal.accent), off: 0, amp: 1 },
        { c: css(pal.primary), off: 0.14, amp: 0.72 },
        { c: css(mixRgb(pal.primary, pal.accent, 0.5)), off: 0.28, amp: 0.5 },
      ];
      const mid = h / 2;

      for (const tr of traces) {
        ctx.beginPath();
        ctx.strokeStyle = tr.c;
        ctx.lineWidth = 2.5;
        ctx.lineCap = "round";
        ctx.shadowColor = tr.c;
        ctx.shadowBlur = touch ? 0 : 10; // glow is costly on phones
        const N = touch ? 96 : 192;
        for (let i = 0; i <= N; i++) {
          const p = i / N;
          let v: number;
          if (live) {
            // Reconstruct a plausible waveform from the band energies: the
            // shared engine exposes spectrum, not time-domain samples.
            const b = af.bands[Math.floor(p * (af.bands.length - 1))];
            v = Math.sin(p * Math.PI * 12 + t * 6) * (0.25 + b * 1.5);
          } else {
            v = Math.sin(p * Math.PI * 4 + t * 2) * 0.25;
          }
          const y = mid + v * tr.amp * (h * 0.34) * Math.sin(Math.PI * p) +
            Math.sin(p * Math.PI * 2 + t + tr.off * 10) * 6;
          const x = p * w;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
    };

    const drawAmbience = () => {
      // Low-end drives the pulse; flowing translucent bands.
      const bass = af.bass;
      const pal = paletteRef.current;
      const bands = touch ? 5 : 8;
      for (let i = 0; i < bands; i++) {
        const p = i / bands;
        const c = mixRgb(pal.primary, pal.accent, (p + t * 0.06) % 1);
        ctx.fillStyle = `rgba(${(c[0] * 255) | 0},${(c[1] * 255) | 0},${(c[2] * 255) | 0},${0.10 + bass * 0.18})`;
        ctx.beginPath();
        const amp = h * (0.10 + bass * 0.24);
        const yBase = h * (0.18 + p * 0.66);
        ctx.moveTo(0, h);
        for (let x = 0; x <= w; x += 12) {
          const y =
            yBase +
            Math.sin(x / (110 + i * 26) + t * (0.7 + p)) * amp +
            Math.sin(x / 47 - t * 1.2) * amp * 0.28;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(w, h);
        ctx.closePath();
        ctx.fill();
      }
    };

    const minFrameMs = touch ? 33 : 0;
    let last = 0;
    let lastFrame = 0;
    let running = false;

    const frame = (now?: number) => {
      if (document.hidden) {
        running = false;
        return;
      }
      rafRef.current = requestAnimationFrame(frame);
      const ms = now ?? 0;
      if (minFrameMs && ms - last < minFrameMs) return;
      last = ms;
      t += 0.016;

      af = engine.update(getSoundRef.current?.() ?? null, ms > 0 ? Math.min(0.1, (ms - lastFrame) / 1000) : 0.016, playingRef.current);
      lastFrame = ms;
      t = af.time;

      // The night the rest of Pulsar is in, with the record's light low in it.
      ctx.fillStyle = "#120e2a";
      ctx.fillRect(0, 0, w, h);
      const glow = ctx.createRadialGradient(w / 2, h * 1.05, 0, w / 2, h * 1.05, Math.max(w, h) * 0.75);
      glow.addColorStop(0, css(paletteRef.current.primary, 0.3 + af.bass * 0.16));
      glow.addColorStop(0.55, css(paletteRef.current.accent, 0.08));
      glow.addColorStop(1, css(paletteRef.current.accent, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      const m = modeRef.current;
      if (m === "bars") drawBars();
      else if (m === "waves") drawWaves();
      else drawAmbience();
    };

    const start = () => {
      if (running || document.hidden) return;
      running = true;
      last = 0;
      rafRef.current = requestAnimationFrame(frame);
    };
    const onVis = () => {
      if (document.hidden) {
        cancelAnimationFrame(rafRef.current);
        running = false;
      } else start();
    };
    document.addEventListener("visibilitychange", onVis);
    start();

    return () => {
      cancelAnimationFrame(rafRef.current);
      running = false;
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [release]);

  return <canvas ref={canvasRef} className={className} />;
}
