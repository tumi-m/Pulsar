"use client";

import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as Press } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { PerformanceMonitor } from "@react-three/drei";
import type { PerspectiveCamera } from "three";
import { usePlayerActions } from "@/components/player/PlayerProvider";
import { Ear } from "@/lib/beat/ear";
import type { Drifter } from "@/lib/orbit/things";
import { asked, insisted, skyOf } from "@/lib/orbit/page";
import { lookOf, reflections } from "@/lib/room/kit";
import { playSfx } from "@/lib/sfx";
import { Shop, type Frame } from "@/lib/shop";
import { dprCap, firstTier, slower, type Tier } from "@/lib/three/quality";
import { ChunkBoundary } from "./ChunkBoundary";
import { loadFinish, loadKnocks } from "./lazy";

const Finish = lazy(loadFinish);
const Knocks = lazy(loadKnocks);

/** Further than this and it is a drag, in pixels. */
const DRAG = 7;
/** However slow the covers are, it opens after this long. */
const PATIENCE = 1500;

export interface Crate3DProps {
  who: readonly Drifter[];
  name: string;
  still: boolean;
  gravity: boolean;
  /** Which one is held up to be looked at. */
  held: number | null;
  /** The id of the record that is playing. */
  playing: string | null;
  /** What on the window has words or keys on it. Asked for whenever its size may have changed. */
  frame: () => Omit<Frame, "w" | "h">;
  /** Goes up when the words move. */
  moved: number;
  onReady(): void;
  /** It can't be drawn here, or not fast enough to be worth it. */
  onFail(): void;
  onPick(i: number | null): void;
  /** A finger is on this one, in the crate. */
  onTouch(i: number | null): void;
}

/** The scene, and what keeps it going. */
function Stage({ who, name, still, frame, moved, gravity, held, playing, onReady, onShop }: Omit<Crate3DProps, "onFail" | "onPick" | "onTouch"> & { onShop: (s: Shop | null) => void }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const { getSound } = usePlayerActions();
  const [shop, setShop] = useState<Shop | null>(null);
  const ear = useMemo(() => new Ear(0.03), []);

  useEffect(() => {
    let live: Shop | null = null;
    let gone = false;
    // The name is burned into the wood in the page's own letters.
    void Promise.resolve(document.fonts?.ready).then(() => {
      if (gone) return;
      live = new Shop(who, name, skyOf(), { light: Math.min(window.innerWidth, window.innerHeight) < 700, still });
      live.onChange(invalidate);
      setShop(live);
      onShop(live);
    });
    return () => {
      gone = true;
      onShop(null);
      live?.dispose();
    };
  }, [who, name, still, onShop, invalidate]);

  // The light in the room, which is the chosen sky's.
  useEffect(() => {
    if (!shop) return;
    const relight = () => {
      const sky = skyOf();
      shop.setSky(sky);
      scene.environment?.dispose();
      scene.environment = reflections(gl, lookOf(sky));
      scene.environmentIntensity = 0.5;
      invalidate();
    };
    relight();
    window.addEventListener("pulsar-theme-change", relight);
    return () => {
      window.removeEventListener("pulsar-theme-change", relight);
      scene.environment?.dispose();
      scene.environment = null;
    };
  }, [shop, gl, scene, invalidate]);

  useEffect(() => {
    if (!shop) return;
    shop.fit(camera, { w: size.width, h: size.height, ...frame() });
    invalidate();
  }, [shop, camera, size, frame, moved, invalidate]);
  useEffect(() => shop?.setGravity(gravity), [shop, gravity]);
  useEffect(() => shop?.pick(held), [shop, held]);
  useEffect(() => shop?.setPlaying(playing), [shop, playing]);

  // Open on dressed sleeves, not blank ones; but not late.
  const waited = useRef(0);
  const opened = useRef(false);
  useFrame((_, dt) => {
    if (!shop) return;
    const d = Math.min(0.05, dt);
    shop.step(d, ear.read(getSound(), d));
    if (shop.thud) {
      playSfx("drop");
      shop.thud = 0;
    }
    if (opened.current) return;
    waited.current += dt * 1000;
    if (still || shop.dressed || waited.current > PATIENCE) {
      opened.current = true;
      onReady();
    }
  });

  return shop ? (
    <>
      <primitive object={shop.scene} />
      {!still && (
        <ChunkBoundary>
          <Suspense fallback={null}>
            <Knocks shop={shop} />
          </Suspense>
        </ChunkBoundary>
      )}
    </>
  ) : null;
}

interface Hand {
  id: number;
  x: number;
  y: number;
  from: [number, number];
  /** What it came down on. */
  on: { i: number; crated: boolean } | null;
  moved: boolean;
}

export const Crate3D = memo(function Crate3D({ onFail, onPick, onTouch, ...rest }: Crate3DProps) {
  const { still, held } = rest;
  const [{ tier, dpr }, setPace] = useState<{ tier: Tier; dpr: number }>(() => {
    const nav = navigator as Navigator & { deviceMemory?: number };
    if (asked() === "low") return { tier: "lite", dpr: 0.5 };
    const first = firstTier({ cores: nav.hardwareConcurrency, memory: nav.deviceMemory, phone: window.matchMedia("(pointer: coarse)").matches });
    return { tier: first, dpr: dprCap(first, window.devicePixelRatio) };
  });
  // It is made once, for good: with the finish, its own smoothing would be thrown away.
  const gl = useMemo(() => ({ antialias: tier === "lite", alpha: false, powerPreference: "high-performance" as const }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const lens = useMemo(() => ({ fov: 30, near: 0.3, far: 60 }), []);
  const box = useRef<HTMLDivElement>(null);
  const shop = useRef<Shop | null>(null);
  const [ready, setReady] = useState(false);
  const { onReady } = rest;
  const open = useCallback(() => {
    setReady(true);
    onReady();
  }, [onReady]);
  const onShop = useCallback((s: Shop | null) => {
    shop.current = s;
  }, []);

  const easier = () => {
    if (insisted()) return;
    const next = slower({ tier, dpr });
    // A slide show is worse than the flat one.
    if (next) setPace(next);
    else onFail();
  };

  // ── A hand on it ──
  const hand = useRef<Hand | null>(null);
  const [over, setOver] = useState<"sleeve" | "crate" | null>(null);
  /** From the page's pixels to the window's own, -1 to 1. */
  const at = (e: Press): [number, number] => {
    const r = box.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2];
  };
  const touch = (i: number | null) => {
    const s = shop.current;
    if (!s || s.touched === i) return;
    s.touch(i);
    onTouch(s.touched);
  };
  const down = (e: Press) => {
    const s = shop.current;
    if (!s || e.button || hand.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const on = s.under(...at(e));
    hand.current = { id: e.pointerId, x: e.clientX, y: e.clientY, from: [e.clientX, e.clientY], on, moved: false };
    // A mouse has already said which: the camera may have moved a hair since.
    if (on?.crated && held === null) touch(s.touched ?? on.i);
  };
  const move = (e: Press) => {
    const s = shop.current;
    if (!s || still) return;
    const p = at(e);
    if (e.pointerType === "mouse") s.aimAt(...p);
    const h = hand.current;
    if (!h) {
      if (e.pointerType !== "mouse") return;
      const on = s.under(...p);
      setOver(on ? (on.crated ? "crate" : "sleeve") : null);
      if (held === null) touch(on?.crated ? on.i : null);
      return;
    }
    if (h.id !== e.pointerId) return;
    const [dx, dy] = [e.clientX - h.x, e.clientY - h.y];
    h.x = e.clientX;
    h.y = e.clientY;
    if (!h.moved && Math.hypot(e.clientX - h.from[0], e.clientY - h.from[1]) < DRAG) return;
    if (!h.moved) {
      h.moved = true;
      if (h.on && !h.on.crated && h.on.i !== held) s.grab(h.on.i, ...p);
    }
    if (s.grabbed) s.drag(...p);
    else if (h.on?.crated && held === null) {
      const on = s.under(...p);
      touch(on?.crated ? on.i : null);
    } else s.walk(dx, dy);
  };
  const up = (e: Press) => {
    const s = shop.current;
    const h = hand.current;
    if (!s || !h || h.id !== e.pointerId) return;
    hand.current = null;
    if (s.grabbed) return s.letGo();
    // A finger lifted off the tops pulls out the one it was on.
    const i = h.on?.crated && held === null ? s.touched ?? (h.moved ? null : h.on.i) : h.moved ? undefined : h.on && h.on.i !== held ? h.on.i : null;
    touch(null);
    if (i !== undefined) onPick(i);
  };
  const cancel = () => {
    hand.current = null;
    shop.current?.letGo();
    touch(null);
  };

  return (
    <div
      ref={box}
      className="room-view"
      data-on={ready ? "" : undefined}
      data-over={over ?? undefined}
      aria-hidden="true"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      onPointerLeave={() => {
        if (hand.current) return;
        setOver(null);
        touch(null);
        shop.current?.aimAt(0, 0);
      }}
    >
      <Canvas flat shadows="percentage" dpr={dpr} frameloop={still ? "demand" : "always"} gl={gl} camera={lens} onCreated={({ gl: r }) => r.domElement.addEventListener("webglcontextlost", onFail)}>
        <PerformanceMonitor onDecline={easier} />
        <Stage {...rest} onReady={open} onShop={onShop} />
        {tier === "full" && (
          <ChunkBoundary>
            <Suspense fallback={null}>
              <Finish still={still} samples={4} />
            </Suspense>
          </ChunkBoundary>
        )}
      </Canvas>
    </div>
  );
});
export default Crate3D;
