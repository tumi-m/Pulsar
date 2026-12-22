"use client";

import { useEffect, useRef } from "react";
import { CuboidCollider, CylinderCollider, Physics, RigidBody, useRapier, type RapierRigidBody } from "@react-three/rapier";
import type { Shop } from "@/lib/shop";
import { CARD, CRATE, FLOOR } from "@/lib/shop/places";

/**
 * Sleeves that hit each other (lazy: this is the only module that imports
 * rapier, and with it about 2 MB of wasm).
 *
 * There is no gravity in here. lib/shop decides how fast everything would like
 * to be going; this moves it, and changes its mind where two of them meet. The
 * crate, the ones in it and the one you are holding go where they are put and
 * push the rest aside.
 */
const HALF = CRATE.wall / 2;
const LOOSE = 0;
const PLACED = 2;

function World({ shop }: { shop: Shop }) {
  const { step } = useRapier();
  const bodies = useRef<(RapierRigidBody | null)[]>([]);
  const crate = useRef<RapierRigidBody>(null);

  useEffect(() => {
    const free: (boolean | undefined)[] = [];
    shop.setKnock((all, box, dt) => {
      const c = crate.current;
      c?.setNextKinematicTranslation(box.position);
      c?.setNextKinematicRotation(box.quaternion);
      all.forEach((s, i) => {
        const b = bodies.current[i];
        if (!b) return;
        if (free[i] !== s.free) {
          free[i] = s.free;
          b.setBodyType(s.free ? LOOSE : PLACED, true);
          b.setTranslation(s.p, true);
          b.setRotation(s.q, true);
        }
        if (s.free) {
          b.setLinvel(s.v, true);
          b.setAngvel(s.w, true);
        } else {
          b.setNextKinematicTranslation(s.p);
          b.setNextKinematicRotation(s.q);
        }
      });
      step(dt);
      all.forEach((s, i) => {
        const b = bodies.current[i];
        if (!b || !s.free) return;
        s.p.copy(b.translation());
        s.q.copy(b.rotation());
        s.v.copy(b.linvel());
        s.w.copy(b.angvel());
      });
    });
    return () => shop.setKnock(null);
  }, [shop, step]);

  const { w, d, h, wall } = CRATE;
  return (
    <>
      <RigidBody type="fixed" colliders={false}>
        <CylinderCollider args={[0.05, FLOOR.r]} position={[0, -0.05, 0]} restitution={0.3} />
      </RigidBody>
      <RigidBody ref={crate} type="kinematicPosition" colliders={false}>
        <CuboidCollider args={[w / 2 + wall, HALF, d / 2 + wall]} position={[0, -HALF, 0]} />
        {[1, -1].map((s) => (
          <CuboidCollider key={`z${s}`} args={[w / 2 + wall, h / 2, HALF]} position={[0, h / 2, s * (d / 2 + HALF)]} />
        ))}
        {[1, -1].map((s) => (
          <CuboidCollider key={`x${s}`} args={[HALF, h / 2, d / 2]} position={[s * (w / 2 + HALF), h / 2, 0]} />
        ))}
      </RigidBody>
      {shop.loose.map((_, i) => (
        <RigidBody
          key={i}
          ref={(b) => {
            bodies.current[i] = b;
          }}
          type="kinematicPosition"
          colliders={false}
          // Thrown hard, a card this thin would be through another between two frames.
          ccd
        >
          <CuboidCollider args={[0.5, 0.5, CARD / 2 + 0.006]} restitution={0.42} friction={0.25} />
        </RigidBody>
      ))}
    </>
  );
}

export default function Knocks({ shop }: { shop: Shop }) {
  return (
    // Paused: Shop.step() says when it moves, so everything in the scene keeps one clock.
    <Physics paused gravity={[0, 0, 0]} timeStep="vary" colliders={false}>
      <World shop={shop} />
    </Physics>
  );
}
