"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { Experience3D } from "@/components/three/Experience3D";
import { BassLoader } from "@/components/three/BassLoader";
import { useHeldReadout } from "@/components/three/useHeldReadout";
import type { PerfSample } from "@/lib/perf-harness";
import type { Stage } from "@/lib/three/stage";
import type { FxTier } from "@/lib/three/quality";

/**
 * /experience — the Observatory route (P1).
 *
 * The immersive hero: capability gate → Bass loader → starfield, particle
 * wordmark, curtain reveal → "dig the crate" (the visitor's records drop
 * into a crate and can be flicked). The accessible 2D baseline is served
 * whenever the probe declines 3D. Nothing is lost either way.
 */

function Fallback() {
  return (
    <div className="fixed inset-0 flex flex-col items-center justify-center bg-deck px-6 text-center">
      <h1 className="font-wide text-[34px] font-light text-ink">A universe of music</h1>
      <p className="mt-3 max-w-sm text-[15px] leading-relaxed text-ink/75">
        This one is drawn live in 3D, and this device would rather not. Everything
        else is on the <Link href="/" className="text-peach underline underline-offset-4">home page</Link>.
      </p>
    </div>
  );
}

// Hoisted so Experience3D's memo holds: the HUD below updates several times a
// second and must not re-render the canvas each time.
const FALLBACK = <Fallback />;
const LOADER = <BassLoader />;

/** Pointer gestures for sighted visitors — visual only (see the caption below). */
const HINT: Partial<Record<Stage, string>> = {
  dropping: "Digging…",
  settled: "Drag a record to flick it, or tap to toss it",
  static: "Tap a record to read its label",
};

const still = () => () => {};

export default function ExperiencePage() {
  const [perf, setPerf] = useState<PerfSample | null>(null);
  const [stage, setStage] = useState<Stage>("opening");
  const [readout, onDig] = useHeldReadout();
  const [records, setRecords] = useState<string[]>([]);
  const [fx, setFx] = useState<FxTier | null>(null);
  const hud = useSyncExternalStore(still, () => new URLSearchParams(location.search).has("hud"), () => false);

  return (
    <>
      {/* a11y title — the 3D wordmark is decorative until it assembles */}
      <h1 className="sr-only">Pulsar: a universe of music</h1>
      {/* The canvas can't be focused or operated without a pointer, so what
          picking a record would tell you is here as text instead. */}
      {records.length ? (
        <ul className="sr-only" aria-label="Your records in the crate">
          {records.map((label, i) => (
            <li key={i}>{label}</li>
          ))}
        </ul>
      ) : null}

      <Experience3D
        fallback={FALLBACK}
        loader={LOADER}
        onPerf={setPerf}
        onStage={setStage}
        onDig={onDig}
        onRecords={setRecords}
        onFx={setFx}
      />

      {/* What the scene costs, for whoever is working on it: /experience?hud */}
      <div
        aria-hidden="true"
        data-three-hud=""
        data-stage={stage}
        data-fx={fx ?? ""}
        hidden={!hud}
        className="pointer-events-none fixed left-5 top-20 z-10 font-mono text-[13px] text-ink/70"
      >
        <p>{stage === "opening" ? "Observatory" : "Dig the crate"}</p>
        <p className="mt-1">
          {perf ? `${perf.fps} fps, ${perf.frameMs.toFixed(1)} ms${perf.overBudget ? ", over" : ""}` : "measuring"}
        </p>
        {fx ? <p className="mt-1">{fx === "full" ? "bloom" : "no bloom"}</p> : null}
      </div>

      <div className="pointer-events-none fixed inset-x-0 bottom-6 z-10 flex justify-center px-6">
        <div className="flex max-w-md flex-col items-center gap-2 text-center">
          {/* Announced: only a picked record's label. The stage hints are
              pointer instructions an AT user can't follow, so the visible
              caption (label, else hint) is hidden from AT instead. */}
          <p aria-live="polite" className="sr-only">
            {readout ?? ""}
          </p>
          {/* what is written on the record in your hand */}
          <p
            aria-hidden="true"
            data-three-caption=""
            className="min-h-[1.5rem] text-[16px] text-ink/85"
          >
            {readout ?? HINT[stage] ?? ""}
          </p>
        </div>
      </div>
    </>
  );
}
