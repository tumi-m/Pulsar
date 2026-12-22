/**
 * Fourth: a record with four dimensions.
 *
 * The surface of a ball in our space can't be covered in circles that never
 * cross. The surface of a ball in four dimensions can (Heinz Hopf, 1931), and
 * each circle is linked once through every other. These are sixty of them, in
 * three rings of rings, turned in four dimensions and only then cast into ours,
 * the way a globe is cast onto a map. That cast turns circles into circles, so
 * each is found exactly, from three of its points, and drawn round.
 *
 * On a kick they are shoved through a turn our space has no room for. A light
 * runs along every one at the same speed in four dimensions; it looks uneven in
 * ours because that is where the map stretches.
 */
import * as THREE from "three";
import { BANDS } from "@/lib/beat/analyse";
import { Spring } from "@/lib/beat/spring";
import { clamp, damp, mix, scrap, smooth, TAU, type Act, type Feed, type Look, type View } from "./kit";

/** The three rings of rings: how far out in 4D, how many circles, and how much of the way round they go (so you can see in). */
const SHELLS = [
  { e: 0.27, n: 12, arc: 1, from: 0 },
  { e: 0.56, n: 19, arc: 0.74, from: 0.05 },
  { e: 0.86, n: 25, arc: 0.6, from: 0.12 },
];
const THICK = 0.036;
/** Where it is looked at from, and what is across and up from there. */
const [YAW, PITCH] = [0.5, 0.62];
const RIGHT = new THREE.Vector3(Math.cos(YAW), 0, -Math.sin(YAW));
const UP = new THREE.Vector3(-Math.sin(YAW) * Math.sin(PITCH), Math.cos(PITCH), -Math.cos(YAW) * Math.sin(PITCH));

/** A turn that keeps the family of circles a family: a unit quaternion, or a pair of complex numbers. */
type Q = [number, number, number, number];
const mul = (a: Q, b: Q): Q => [
  a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
  a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
  a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
];
/** `v` is an axis times half an angle. */
const exp = (x: number, y: number, z: number): Q => {
  const h = Math.hypot(x, y, z);
  const s = h < 1e-6 ? 1 : Math.sin(h) / h;
  return [Math.cos(h), x * s, y * s, z * s];
};

const HEAD = /* glsl */ `
attribute vec4 iMid; attribute vec4 iU; attribute vec4 iV; attribute vec3 iTint;
varying vec2 vRun; varying vec3 vTint; varying float vLoud, vIn; uniform mat4 uBack;
`;
const NORMAL = /* glsl */ `
float th = position.x * 6.2831853, ro = position.y * 6.2831853; vec3 rad = iU.xyz * cos(th) + iV.xyz * sin(th), up = cross(iU.xyz, iV.xyz);
vec3 objectNormal = rad * cos(ro) + up * sin(ro);
`;
const PLACE = /* glsl */ `
vec3 on = iMid.xyz + rad * iMid.w; vec3 transformed = on + objectNormal * iU.w;
#ifdef TINTED
  // Back up into four dimensions, to ask how far along its circle this is.
  float k = dot(on, on); vec4 q = uBack * (vec4(2.0 * on.x, 2.0 * on.z, 2.0 * on.y, k - 1.0) / (k + 1.0)); vRun = q.xy / max(length(q.xy), 1e-4); vTint = iTint; vLoud = iV.w; vIn = cos(ro);
#endif
`;

export class Fourth implements Act {
  readonly group = new THREE.Group();
  private mat: THREE.MeshPhysicalMaterial;
  private rings: { a: [number, number]; phase: number; shell: number; band: number }[] = [];
  private geo = new THREE.InstancedBufferGeometry();
  private mid: THREE.InstancedBufferAttribute;
  private u: THREE.InstancedBufferAttribute;
  private v: THREE.InstancedBufferAttribute;
  private tint: THREE.InstancedBufferAttribute;
  /** What the hand and the drums have added to the slow turn, and how fast it is going. */
  private off: Q = [1, 0, 0, 0];
  private speed: [number, number, number] = [0, 0, 0];
  private band = new Float32Array(BANDS);
  private swell = new Spring(2.3, 0.32);
  private touched = 0;
  /** Where the middle of it is, and how far it goes from there: it opens to one side. */
  private mean = new THREE.Vector3();
  private half = [2.2, 2.2];
  private side = 1;
  private uni = { uBack: { value: new THREE.Matrix4() }, uRun: { value: 0 }, uKick: { value: 0 }, uHot: { value: new THREE.Color() } };

  constructor(o: { light: boolean }) {
    const seg = o.light ? 110 : 180;
    const sides = o.light ? 8 : 12;
    const pos = new Float32Array((seg + 1) * (sides + 1) * 3);
    const idx: number[] = [];
    for (let i = 0; i <= seg; i++)
      for (let j = 0; j <= sides; j++) {
        const k = i * (sides + 1) + j;
        pos.set([i / seg, j / sides, 0], k * 3);
        if (i < seg && j < sides) idx.push(k, k + sides + 1, k + 1, k + 1, k + sides + 1, k + sides + 2);
      }
    this.geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.geo.setIndex(idx);
    SHELLS.forEach((s, shell) => {
      for (let j = 0; j < s.n; j++) {
        const phase = (s.from + (j / s.n) * s.arc) * TAU;
        this.rings.push({ a: [Math.cos(s.e), Math.sin(s.e)], phase, shell, band: Math.floor(((shell + j / s.n) / SHELLS.length) * BANDS) });
      }
    });
    const n = this.rings.length;
    const make = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage);
    [this.mid, this.u, this.v, this.tint] = [make(4), make(4), make(4), make(3)];
    this.geo.setAttribute("iMid", this.mid);
    this.geo.setAttribute("iU", this.u);
    this.geo.setAttribute("iV", this.v);
    this.geo.setAttribute("iTint", this.tint);
    this.geo.instanceCount = n;

    // Mother-of-pearl: a colour of its own, and a skin that has others.
    this.mat = new THREE.MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.3, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.16, iridescence: o.light ? 0 : 0.5, iridescenceIOR: 1.35, iridescenceThicknessRange: [180, 420], envMapIntensity: 1.1 });
    const bend = (s: { vertexShader: string; uniforms: Record<string, THREE.IUniform> }, flat: boolean) => {
      Object.assign(s.uniforms, this.uni);
      // The depth pass only asks for normals if there is something to push along them.
      s.vertexShader = HEAD + s.vertexShader.replace("#include <beginnormal_vertex>", flat ? "" : NORMAL).replace("#include <begin_vertex>", (flat ? NORMAL : "") + PLACE);
    };
    this.mat.onBeforeCompile = (s) => {
      bend(s, false);
      s.vertexShader = "#define TINTED\n" + s.vertexShader;
      s.fragmentShader =
        "varying vec2 vRun; varying vec3 vTint; varying float vLoud, vIn; uniform float uRun, uKick; uniform vec3 uHot;\n" +
        s.fragmentShader
          // The side of a circle that faces in sees less sky.
          .replace("#include <color_fragment>", "diffuseColor.rgb = vTint * (0.62 + 0.38 * smoothstep(-1.0, 0.7, vIn));")
          .replace(
            "#include <emissivemap_fragment>",
            /* glsl */ `
            float r = fract(atan(vRun.y, vRun.x) / 6.2831853 - uRun); float comet = exp(-(1.0 - r) * 9.0) * smoothstep(0.0, 0.03, 1.0 - r);
            totalEmissiveRadiance += mix(vTint, uHot, 0.55) * comet * (0.05 + 0.75 * vLoud + 0.95 * uKick);`
          );
    };
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depth.onBeforeCompile = (s) => bend(s, true);
    const m = new THREE.Mesh(this.geo, this.mat);
    m.customDepthMaterial = depth;
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    this.group.add(m);
    this.lay(0);
  }

  paint(l: Look) {
    // Round the ball below, so rings beside each other in colour are beside each other in truth.
    const stops = [l.sun, new THREE.Color("#ff8a7a").lerp(l.low, 0.4), l.low.clone().lerp(l.cool, 0.35), l.cool, new THREE.Color("#8fc6d2"), new THREE.Color("#ffe6c4")].map((c) => new THREE.Color().copy(c));
    const c = new THREE.Color();
    this.rings.forEach((r, i) => {
      const t = ((((r.phase / TAU) * 1.25 + r.shell * 0.1) % 1) + 1) % 1;
      const at = t * stops.length;
      c.copy(stops[Math.floor(at) % stops.length]).lerp(stops[(Math.floor(at) + 1) % stops.length], smooth(at % 1));
      this.tint.setXYZ(i, c.r, c.g, c.b);
    });
    this.tint.needsUpdate = true;
    this.uni.uHot.value.copy(l.sun).lerp(new THREE.Color(1, 0.32, 0.12), 0.4);
  }

  view(aspect: number): View {
    const tall = aspect < 0.85;
    return { at: [this.mean.x, this.mean.y, this.mean.z], yaw: YAW, pitch: PITCH, high: this.half[1] * 1.2, wide: this.half[0] * (tall ? 1.22 : 1.3), fov: 28, yaws: 3, pitches: [-0.6, 0.8], sky: [-1.25, 0.35, 0.66], place: [41.7, 0.55, 1.5, 1], lens: { on: [this.mean.x + Math.sin(YAW) * 0.8, this.mean.y + 0.5, this.mean.z + Math.cos(YAW) * 0.8], wide: 0.004 } };
  }

  /** A hand turns it through the fourth dimension, and it goes on turning when let go. */
  drag(dx: number, dy: number) {
    this.speed[0] = clamp(this.speed[0] - dy * 3.4, -3.4, 3.4);
    this.speed[1] = clamp(this.speed[1] + dx * 3.4, -3.4, 3.4);
    this.touched = 1.6;
    return true;
  }

  /** Find every circle for this moment of the slow turn. */
  private lay(round: number, follow = 1) {
    const a = round * TAU;
    // Tipping toward the point the map is cast from is what makes them open like a flower, and it stops short of going through it.
    const rest = mul(exp(0.27 * Math.sin(a) + 0.06 * Math.sin(3 * a), 0.23 * Math.cos(a * 2 + 0.6), 0), exp(0, 0, a));
    const q = mul(this.off, rest);
    // As it acts on a pair of complex numbers: p = (q0 + i q3), r = (q2 + i q1).
    const [p0, p1, r0, r1] = [q[0], q[3], q[2], q[1]];
    const turned = (c: number, s: number, at: number, ph: number, out: number[]) => {
      const [x0, x1, y0, y1] = [c * Math.cos(at), c * Math.sin(at), s * Math.cos(at + ph), s * Math.sin(at + ph)];
      // [ p  -r* ]
      // [ r   p* ]
      out[0] = p0 * x0 - p1 * x1 - (r0 * y0 + r1 * y1);
      out[1] = p0 * x1 + p1 * x0 - (r0 * y1 - r1 * y0);
      out[2] = r0 * x0 - r1 * x1 + (p0 * y0 + p1 * y1);
      out[3] = r0 * x1 + r1 * x0 + (p0 * y1 - p1 * y0);
    };
    // Its inverse, for the shader: columns of the 4 by 4 are where each axis goes; the inverse of a turn is its transpose.
    this.uni.uBack.value.set(p0, p1, r0, r1, -p1, p0, -r1, r0, -r0, r1, p0, -p1, -r1, -r0, p1, p0);
    const o: number[] = [];
    const three = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const [ab, ac, n, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.rings.forEach((g, i) => {
      for (let k = 0; k < 3; k++) {
        turned(g.a[0], g.a[1], (k / 3) * TAU + 0.3, g.phase, o);
        const w = 1 / Math.max(1e-4, 1 - o[3]);
        // The circle in the middle lies flat, like a record.
        three[k].set(o[0] * w, o[2] * w, o[1] * w);
      }
      ab.subVectors(three[1], three[0]);
      ac.subVectors(three[2], three[0]);
      n.crossVectors(ab, ac);
      const nn = Math.max(1e-9, n.lengthSq());
      c.copy(n).cross(ab).multiplyScalar(ac.lengthSq());
      c.add(ac.clone().cross(n).multiplyScalar(ab.lengthSq())).multiplyScalar(0.5 / nn);
      const size = c.length();
      const loud = this.band[g.band];
      // Where the map runs away to nowhere they get too big to see: out of the picture, thinner and gone.
      const seen = smooth(mix(1, 0, clamp((size - 4.5) / 4)));
      c.add(three[0]);
      this.mid.setXYZW(i, c.x, c.y, c.z, size);
      ab.subVectors(three[0], c).normalize();
      n.normalize();
      ac.crossVectors(n, ab);
      this.u.setXYZW(i, ab.x, ab.y, ab.z, THICK * (0.86 + 0.75 * loud) * (1 + this.swell.x) * seen);
      this.v.setXYZW(i, ac.x, ac.y, ac.z, loud);
    });
    // The camera frames what it can see all of: how far the circles go across the picture, and up it.
    let any = false;
    const box = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < this.rings.length; i++) {
      const size = this.mid.getW(i);
      if (size > 4) continue;
      any = true;
      c.fromBufferAttribute(this.mid, i);
      n.set(this.u.getX(i), this.u.getY(i), this.u.getZ(i)).cross(ac.set(this.v.getX(i), this.v.getY(i), this.v.getZ(i)));
      [RIGHT, UP].forEach((axis, k) => {
        const [m, r] = [c.dot(axis), size * Math.sqrt(Math.max(0, 1 - n.dot(axis) ** 2))];
        box[k * 2] = Math.min(box[k * 2], m - r);
        box[k * 2 + 1] = Math.max(box[k * 2 + 1], m + r);
      });
    }
    if (any) {
      n.copy(RIGHT).multiplyScalar((box[0] + box[1]) / 2).addScaledVector(UP, (box[2] + box[3]) / 2);
      this.mean.lerp(n, follow);
      this.half[0] = mix(this.half[0], clamp((box[1] - box[0]) / 2, 1.6, 4), follow);
      this.half[1] = mix(this.half[1], clamp((box[3] - box[2]) / 2, 1.6, 4), follow);
    }
    this.mid.needsUpdate = this.u.needsUpdate = this.v.needsUpdate = true;
  }

  step({ moment: m, dt, round }: Feed) {
    if (m.beat >= 0) this.side = m.beat % 2 ? -1 : 1;
    if (m.kick) {
      // Two turns at once, at right angles to each other in every direction there is.
      this.speed[0] += m.kick * 0.34 * this.side;
      this.speed[2] += m.kick * 0.5;
      this.swell.hit(m.kick * 0.16);
    }
    this.swell.step(dt);
    this.touched = Math.max(0, this.touched - dt);
    // It swings back to where it was going, unless a hand has just been at it.
    const q = this.off;
    const h = Math.acos(clamp(Math.abs(q[0]), 0, 1));
    const back = (q[0] < 0 ? -1 : 1) * (h < 1e-5 ? 1 : h / Math.sin(h)) * (this.touched ? 0 : 3.2);
    const slow = Math.exp(-dt * (this.touched ? 1.1 : 1.7));
    for (let i = 0; i < 3; i++) this.speed[i] = this.speed[i] * slow - q[i + 1] * back * dt;
    const to = mul(exp((this.speed[0] * dt) / 2, (this.speed[1] * dt) / 2, (this.speed[2] * dt) / 2), q);
    const len = Math.hypot(...to);
    this.off = to.map((v) => v / len) as Q;
    for (let b = 0; b < BANDS; b++) {
      const v = m.bands ? m.bands[b] / 255 : 0;
      this.band[b] = damp(this.band[b], v * v, v * v > this.band[b] ? 30 : 5.5, dt);
    }
    this.uni.uRun.value = (round * 6) % 1;
    this.uni.uKick.value = damp(this.uni.uKick.value, m.kick, m.kick ? 80 : 5, dt);
    this.lay(round, 1 - Math.exp(-dt * 1.6));
  }

  dispose() {
    scrap(this.group);
  }
}
