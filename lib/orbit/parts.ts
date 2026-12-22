/** Shapes the machine is built from. A unit is a centimetre. */
import * as THREE from "three";
import { mergeGeometries, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export function rounded(w: number, h: number, r: number, x = 0, y = 0, path: THREE.Path = new THREE.Shape()): THREE.Path {
  const l = x - w / 2;
  const b = y - h / 2;
  path.moveTo(l + r, b);
  path.lineTo(l + w - r, b);
  path.absarc(l + w - r, b + r, r, -Math.PI / 2, 0, false);
  path.lineTo(l + w, b + h - r);
  path.absarc(l + w - r, b + h - r, r, 0, Math.PI / 2, false);
  path.lineTo(l + r, b + h);
  path.absarc(l + r, b + h - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(l, b + r);
  path.absarc(l + r, b + r, r, Math.PI, Math.PI * 1.5, false);
  return path;
}

interface PlateOptions {
  bevel?: number;
  holes?: THREE.Path[];
  /** Facets round a corner. */
  round?: number;
  bevels?: number;
}

/**
 * A slab with rounded corners and rolled edges, its back at z = 0. Every edge
 * on the machine is rolled: it is the thin bright line along an edge that says
 * a thing is solid.
 */
export function plate(w: number, h: number, r: number, depth: number, { bevel = 0.08, holes = [], round = 14, bevels = 4 }: PlateOptions = {}): THREE.BufferGeometry {
  const shape = rounded(w, h, r) as THREE.Shape;
  shape.holes = holes;
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, depth - bevel * 2),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: bevels,
    curveSegments: round,
  });
  g.translate(0, 0, bevel);
  return toCreasedNormals(g, 0.55);
}

/** A body of revolution, its axis along z. `profile` is [radius, height] from the rim in. */
export function turned(profile: [number, number][], segments = 96): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(Math.max(r, 0.0001), z)), segments);
  g.rotateX(Math.PI / 2);
  return toCreasedNormals(g, 0.6);
}

/** A flat ring whose texture runs round it (u) and from its hub to its rim (v). */
export function ring(r0: number, r1: number, segments = 96): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    for (const [r, v] of [[r0, 0], [r1, 1]]) {
      pos.push(Math.cos(a) * r, Math.sin(a) * r, 0);
      uv.push(i / segments, v);
      nor.push(0, 0, 1);
    }
    if (i < segments) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** A small countersunk cross-head screw, facing z. */
export function screw(r: number): { head: THREE.BufferGeometry; slot: THREE.BufferGeometry } {
  const head = turned([[r * 1.12, -0.02], [r * 1.12, 0], [r, 0.012], [r * 0.9, 0.035], [r * 0.5, 0.05], [0, 0.052]], 32);
  const a = new THREE.BoxGeometry(r * 1.1, r * 0.24, 0.02);
  const b = new THREE.BoxGeometry(r * 0.24, r * 1.1, 0.02);
  const slot = mergeGeometries([a, b])!;
  slot.translate(0, 0, 0.045);
  slot.rotateZ(0.5);
  return { head, slot };
}

/** Knurling: a ring of fine ridges round a knob. */
export function knurl(r: number, depth: number, count: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const steps = count * 4;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const k = i % 4 < 2 ? r : r - 0.035;
    const x = Math.cos(a) * k;
    const y = Math.sin(a) * k;
    if (i) shape.lineTo(x, y);
    else shape.moveTo(x, y);
  }
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
}
