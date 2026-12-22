/**
 * Sand: Ernst Chladni's plate, 1787, with the song where the violin bow was.
 *
 * A square of brass, blacked so the sand shows, shaken at its middle. Where it
 * moves, grains are thrown; where it is still, they are left. Nobody tells them
 * the figure: each is thrown by the plate beneath it, falls, and is thrown
 * again until it lands somewhere quiet. The higher the song's voice, the finer
 * the figure, and the louder it is the harder it shakes.
 *
 * The figures are the ones a plate driven at its centre can make: even both ways.
 */
import * as THREE from "three";
import { Spring } from "@/lib/beat/spring";
import { BANDS } from "@/lib/beat/analyse";
import { clamp, damp, DUSK, duskUniforms, NOISE, paintDusk, scrap, sequence, smooth, TAU, type Act, type Feed, type Look, type View } from "./kit";

/** Half the plate's side. */
const S = 2.2;
/** Coarse to fine. */
const FIGURES: [number, number][] = [[4, 2], [4, 0], [6, 2], [6, 4], [8, 2], [8, 4], [10, 2], [8, 6], [10, 4]];
const GRID = 192;
const HEAP = 256;
const G = 9.5;

const PLATE_VERT = /* glsl */ `
varying vec3 vW; varying vec2 vP; varying vec3 vN; varying float vSide;
void main(){ vec3 p = position; vP = p.xz; vSide = abs(normal.y); vN = normal; vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const PLATE_FRAG = /* glsl */ `
${NOISE}
${DUSK}
uniform vec2 uA, uB; uniform float uMix, uAmp; uniform sampler2D uHeap; uniform vec3 uKey; varying vec3 vW; varying vec2 vP; varying vec3 vN; varying float vSide;
const float PI = 3.14159265;
vec2 slope(vec2 m, vec2 p){ vec2 q = (p / ${S.toFixed(2)} * 0.5 + 0.5) * PI; float k = PI / ${(S * 2).toFixed(2)} * 0.5;
  return -k * vec2(m.x * sin(m.x * q.x) * cos(m.y * q.y) + m.y * sin(m.y * q.x) * cos(m.x * q.y), m.y * cos(m.x * q.x) * sin(m.y * q.y) + m.x * cos(m.y * q.x) * sin(m.x * q.y)); }
// How deep the powder lies here: what has landed, smoothed as a drift smooths itself.
float deep(vec2 p){ vec2 t = p / ${(S * 2).toFixed(2)} + 0.5; float o = 0.0042; return texture2D(uHeap, t).r * 0.36 + (texture2D(uHeap, t + vec2(o, 0.0)).r + texture2D(uHeap, t - vec2(o, 0.0)).r + texture2D(uHeap, t + vec2(0.0, o)).r + texture2D(uHeap, t - vec2(0.0, o)).r) * 0.16; }
void main(){
  vec3 v = normalize(cameraPosition - vW); vec3 c;
  float edge = max(abs(vP.x), abs(vP.y)); 
  if (vSide > 0.5) {
    vec2 g = mix(slope(uA, vP), slope(uB, vP), uMix) * uAmp;
    // Black paint: brushed on, then years of sand.
    float brush = n21(vP * vec2(5.0, 170.0)) + 0.5 * n21(vP * vec2(9.0, 340.0) + 3.0); float cloud = fbm(vP * 1.7 + 4.0); float grit = n21(vP * 160.0);
    vec3 n = normalize(vec3(-g.x + (grit - 0.5) * 0.02, 1.0, -g.y + (brush - 0.75) * 0.05));
    vec3 r = reflect(-v, n); float f = 0.05 + 0.95 * pow(1.0 - max(dot(n, v), 0.0), 5.0); float rough = 0.16 + 0.26 * cloud + 0.1 * brush;
    c = dusk(r, rough) * (f + 0.2) + vec3(0.012, 0.009, 0.02) * (0.7 + 0.6 * cloud); c += dusk(n, 1.0) * 0.01;
    // Worn through to the brass at the rim, and a ring where the bolt has turned.
    float wear = smoothstep(${(S - 0.09).toFixed(2)}, ${(S - 0.005).toFixed(3)}, edge + (n21(vP * 14.0) - 0.5) * 0.12 + (grit - 0.5) * 0.05); float rr = length(vP); wear *= smoothstep(0.42, 0.62, fbm(vP * 1.1 + 9.0)); wear = max(wear, 0.7 * smoothstep(0.03, 0.0, abs(rr - 0.21)) * step(0.45, n21(vP * 30.0)));
    float sc = smoothstep(0.988, 1.0, n21(vec2(vP.x * 0.8 + vP.y * 1.9, vP.y * 0.7 - vP.x) * vec2(60.0, 2.2))); wear = max(wear, sc * 0.5);
    vec3 brass = vec3(0.93, 0.64, 0.3) * (dusk(r, 0.32 + 0.2 * brush) * 0.72 + 0.03); c = mix(c, brass, clamp(wear, 0.0, 1.0));
    // What the nut and the washer keep the light from.
    vec2 lee = vP + uKey.xz / uKey.y * 0.09; c *= 1.0 - 0.72 * smoothstep(0.26, 0.12, length(lee)); c *= 1.0 - 0.5 * smoothstep(0.25, 0.17, rr);
    // The powder: too fine to see the grains of, except where they catch.
    float d = deep(vP), w = 0.02; vec2 up = vec2(deep(vP + vec2(w, 0.0)) - deep(vP - vec2(w, 0.0)), deep(vP + vec2(0.0, w)) - deep(vP - vec2(0.0, w))) / (2.0 * w);
    float g1 = n21(vP * 210.0), g2 = n21(vP * 95.0 + 5.0), g3 = h21(floor(vP * 420.0)); float lies = smoothstep(0.05, 0.34, d + (g1 - 0.5) * 0.2 + (g2 - 0.5) * 0.12);
    vec3 m = normalize(vec3(-up.x * 0.16 + (g1 - 0.5) * 0.9, 1.0, -up.y * 0.16 + (g2 - 0.5) * 0.9)); float shadow = smoothstep(0.16, -0.05, deep(vP + uKey.xz * 0.075) - d - 0.06);
    vec3 dust = mix(vec3(0.8, 0.71, 0.6), vec3(0.97, 0.91, 0.83), g3) * (0.09 + (0.35 + 0.65 * shadow) * 0.92 * max(dot(m, uKey), 0.0) + 0.3 * dusk(m, 1.0)); dust *= 0.72 + 0.4 * smoothstep(0.1, 0.6, d);
    c = mix(c, dust, lies * 0.96); c += vec3(0.1, 0.085, 0.08) * (0.1 * cloud + 0.2 * smoothstep(0.0, 0.2, d)) * (1.0 - lies);
  } else { vec3 n = normalize(vN); float streak = n21(vec2((vP.x + vP.y) * 60.0, vW.y * 220.0)); c = vec3(0.95, 0.67, 0.33) * (dusk(reflect(-v, n), 0.3 + 0.2 * streak) * 0.95 + 0.07); }
  gl_FragColor = vec4(c, 1.0); }`;

const GRAIN_VERT = /* glsl */ `
uniform float uScale; uniform vec3 uKey; attribute float aR; varying float vR; varying float vA; varying float vPx;
void main(){ vec4 mv = viewMatrix * modelMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; float r = 0.0027 + 0.0026 * fract(aR * 7.31) + 0.0036 * step(0.985, fract(aR * 3.7)); float px = r * 2.0 * uScale / -mv.z; vPx = px; vA = min(1.0, px * px / 1.5); vec4 near = projectionMatrix * vec4(mv.xy, mv.z + r * 2.2, 1.0); gl_Position.z = near.z / near.w * gl_Position.w; gl_PointSize = clamp(px, 1.3, 40.0); vR = aR; }`;
const GRAIN_FRAG = /* glsl */ `
${DUSK}
uniform vec3 uKey; varying float vR; varying float vA; varying float vPx;
void main(){ vec2 p = gl_PointCoord * 2.0 - 1.0; p.y = -p.y;
  // No two are round, and none of them the same way.
  float a = vR * 91.0; vec2 q = vec2(cos(a) * p.x - sin(a) * p.y, sin(a) * p.x + cos(a) * p.y); float d = length(q * vec2(1.0, 1.0 + 0.45 * fract(vR * 17.0))); if (vPx > 2.5 && d > 1.0) discard;
  float z = sqrt(max(1.0 - min(dot(p, p), 1.0), 0.0)); vec3 n = normalize((vec4(p, z, 0.0) * viewMatrix).xyz);
  float t = fract(vR * 5.13); vec3 base = t < 0.62 ? mix(vec3(0.82, 0.73, 0.62), vec3(0.96, 0.9, 0.82), t / 0.62) : t < 0.86 ? vec3(0.72, 0.5, 0.33) : t < 0.95 ? vec3(0.62, 0.4, 0.42) : vec3(0.16, 0.13, 0.16);
  vec3 c = base * (0.1 + 0.95 * max(dot(n, uKey), 0.0) + 0.32 * dusk(n, 1.0)); c += dusk(reflect(normalize(vec3(0.0, -0.4, -1.0)), n), 0.4) * 0.05; c += step(0.985, fract(vR * 29.0)) * 0.7;
  gl_FragColor = vec4(c, vA); }`;
const SHADE_VERT = /* glsl */ `
uniform float uScale; uniform vec3 uKey; uniform vec2 uA, uB; uniform float uMix, uAmp; attribute float aR; varying float vA;
void main(){ vec3 p = position; float h = max(p.y, 0.0); float out_ = step(${S.toFixed(2)}, max(abs(p.x), abs(p.z))); p.xz -= uKey.xz / uKey.y * (h + 0.012); p.y = 0.004; vec4 mv = viewMatrix * modelMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
  float r = 0.0048 + 0.0036 * fract(aR * 7.31) + h * 0.07; gl_PointSize = clamp(r * 2.0 * uScale / -mv.z, 1.5, 60.0); vA = 0.75 * (1.0 - out_) * (1.0 - step(${S.toFixed(2)}, max(abs(p.x), abs(p.z)))) * 0.00003 / (r * r); vA = min(vA, 0.34); }`;
const SHADE_FRAG = `varying float vA; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(0.03, 0.015, 0.05, vA * smoothstep(1.0, 0.2, r)); }`;

interface Figure {
  /** How far it moves, -1 to 1, on a grid. */
  far: Float32Array;
}
const made = new Map<number, Figure>();
function figure(i: number): Figure {
  const had = made.get(i);
  if (had) return had;
  const [m, n] = FIGURES[i];
  const far = new Float32Array(GRID * GRID);
  const cm = Float32Array.from({ length: GRID }, (_, k) => Math.cos((m * Math.PI * (k + 0.5)) / GRID));
  const cn = Float32Array.from({ length: GRID }, (_, k) => Math.cos((n * Math.PI * (k + 0.5)) / GRID));
  for (let z = 0; z < GRID; z++) for (let x = 0; x < GRID; x++) far[z * GRID + x] = 0.5 * (cm[x] * cn[z] + cn[x] * cm[z]);
  const f = { far };
  made.set(i, f);
  return f;
}

export class Sand implements Act {
  readonly group = new THREE.Group();
  private n: number;
  private pos: Float32Array;
  private vel: Float32Array;
  private geo = new THREE.BufferGeometry();
  private plate: THREE.ShaderMaterial;
  private grains: THREE.ShaderMaterial;
  private shade: THREE.ShaderMaterial;
  private heap = new Uint16Array(HEAP * HEAP);
  private heapPx = new Uint8Array(HEAP * HEAP);
  private heapMap: THREE.DataTexture;
  private rnd = sequence(5);
  /** From this figure to that one, and how far along. */
  private a = 2;
  private b = 2;
  private mix = 0;
  private held = 0;
  private amp = 0;
  private knock = new Spring(2.8, 0.45);
  private pitch = 0.35;
  private turnOf = 0;
  private rod = new THREE.Group();
  private bolt = new THREE.Group();

  constructor(o: { light: boolean }) {
    const n = (this.n = o.light ? 30000 : 82000);
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.pos[i * 3] = (this.rnd() * 2 - 1) * S * 0.98;
      this.pos[i * 3 + 2] = (this.rnd() * 2 - 1) * S * 0.98;
      this.pos[i * 3 + 1] = 0.006;
      r[i] = this.rnd();
    }
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aR", new THREE.BufferAttribute(r, 1));
    this.heapMap = new THREE.DataTexture(this.heapPx, HEAP, HEAP, THREE.RedFormat, THREE.UnsignedByteType);
    this.heapMap.minFilter = this.heapMap.magFilter = THREE.LinearFilter;
    const shape = { uA: { value: new THREE.Vector2() }, uB: { value: new THREE.Vector2() }, uMix: { value: 0 }, uAmp: { value: 0 } };
    const key = { value: new THREE.Vector3(-0.42, 0.72, 0.36).normalize() };
    const scale = { value: 1 };
    this.plate = new THREE.ShaderMaterial({ vertexShader: PLATE_VERT, fragmentShader: PLATE_FRAG, uniforms: { ...shape, ...duskUniforms(), uKey: key, uHeap: { value: this.heapMap } } });
    this.grains = new THREE.ShaderMaterial({ vertexShader: GRAIN_VERT, fragmentShader: GRAIN_FRAG, transparent: true, uniforms: { ...duskUniforms(), uScale: scale, uKey: key } });
    this.shade = new THREE.ShaderMaterial({ vertexShader: SHADE_VERT, fragmentShader: SHADE_FRAG, transparent: true, depthWrite: false, uniforms: { ...shape, uScale: scale, uKey: key } });

    // The plate: brass moves by hairs. What you see of it moving is in what it reflects.
    const top = new THREE.PlaneGeometry(S * 2, S * 2).rotateX(-Math.PI / 2);
    const face = new THREE.Mesh(top, this.plate);
    const wall: number[] = [];
    const nor: number[] = [];
    const steps = 1;
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]])
      for (let i = 0; i < steps; i++) {
        const p = (k: number, y: number) => {
          const u = ((k / steps) * 2 - 1) * S;
          return nx ? [nx * S, y, -nx * u] : [nz * u, y, nz * S];
        };
        const [q, w, e, t] = [p(i, -0.05), p(i + 1, -0.05), p(i, 0), p(i + 1, 0)];
        wall.push(...q, ...w, ...e, ...w, ...t, ...e);
        for (let k = 0; k < 6; k++) nor.push(nx, 0, nz);
      }
    const rim = new THREE.BufferGeometry();
    rim.setAttribute("position", new THREE.Float32BufferAttribute(wall, 3));
    rim.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    const sides = new THREE.Mesh(rim, this.plate);
    const under = new THREE.Mesh(new THREE.BoxGeometry(S * 2, 0.04, S * 2), new THREE.MeshStandardMaterial({ color: "#8a6236", roughness: 0.5, metalness: 1 }));
    under.position.y = -0.028;
    under.castShadow = true;
    this.group.add(face, sides, under);

    // What it stands on and is shaken by: a rod, out of a finned iron driver.
    const steel = new THREE.MeshStandardMaterial({ color: "#c9c3cf", roughness: 0.3, metalness: 1 });
    const brass = new THREE.MeshStandardMaterial({ color: "#b98a4c", roughness: 0.42, metalness: 1 });
    const iron = new THREE.MeshStandardMaterial({ color: "#2b2338", roughness: 0.55, metalness: 0.7 });
    const lathe = (p: [number, number][], m: THREE.Material, around = 96) => {
      const mesh = new THREE.Mesh(new THREE.LatheGeometry([...p].reverse().map(([r, y]) => new THREE.Vector2(r, y)), around), m);
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    };
    this.rod.add(
      lathe([[0, -0.052], [0.3, -0.052], [0.31, -0.062], [0.31, -0.1], [0.29, -0.115], [0.13, -0.13], [0.12, -0.2], [0.085, -0.215], [0.085, -1.62]], steel, 64),
      lathe([[0.16, -0.42], [0.175, -0.43], [0.175, -0.56], [0.16, -0.57], [0.086, -0.57]], brass, 48)
    );
    const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.09, 16).rotateZ(Math.PI / 2), steel);
    screw.position.set(-0.2, -0.495, 0);
    this.rod.add(screw);
    const fins: [number, number][] = [[0.1, -1.6], [0.2, -1.6], [0.23, -1.63], [0.3, -1.66], [0.82, -1.7], [0.9, -1.74]];
    for (let i = 0; i < 6; i++) fins.push([1.02, -1.79 - i * 0.12], [1.03, -1.81 - i * 0.12], [1.02, -1.84 - i * 0.12], [0.93, -1.855 - i * 0.12], [0.93, -1.895 - i * 0.12]);
    fins.push([1.06, -2.53], [1.08, -2.56], [1.08, -2.74], [1.05, -2.78], [0, -2.78]);
    const can = lathe(fins, iron, 128);
    const ring_ = lathe([[0.2, -1.6], [0.235, -1.585], [0.27, -1.6], [0.275, -1.65]], brass, 64);
    this.group.add(can, ring_, this.rod);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.3;
      const head = lathe([[0, 0.02], [0.03, 0.018], [0.036, 0.008], [0.036, -0.01]], steel, 16);
      head.position.set(Math.cos(a) * 0.62, -1.682, Math.sin(a) * 0.62);
      this.group.add(head);
    }
    // The nut: six sides, its corners turned off, on a washer, on a thread.
    const washer = lathe([[0.05, 0.016], [0.172, 0.016], [0.18, 0.011], [0.18, 0]], steel, 64);
    const flats: number[] = [];
    const [ap, hi, around] = [0.1, 0.095, 6];
    const at = (r: number, y: number, k: number): [number, number, number] => [Math.cos((k / around) * TAU) * r, y, Math.sin((k / around) * TAU) * r];
    const R = ap / Math.cos(Math.PI / 6);
    for (let k = 0; k < around; k++) {
      const mid = k + 0.5;
      // A side, dipping at its corners; the slope it was turned to; and the top.
      const [a, b2, m] = [at(R, hi - 0.018, k), at(R, hi - 0.018, k + 1), at(ap, hi - 0.004, mid)];
      const [a0, b0] = [at(R, 0.016, k), at(R, 0.016, k + 1)];
      const [ta, tm, tb] = [at(ap * 0.94, hi, k), at(ap * 0.94, hi, mid), at(ap * 0.94, hi, k + 1)];
      for (const t of [[a0, a, m], [a0, m, b0], [b0, m, b2], [a, ta, tm], [a, tm, m], [m, tm, tb], [m, tb, b2], [ta, [0, hi, 0], tm], [tm, [0, hi, 0], tb]] as [number, number, number][][]) flats.push(...t[0], ...t[1], ...t[2]);
    }
    const hex = new THREE.BufferGeometry();
    hex.setAttribute("position", new THREE.Float32BufferAttribute(flats, 3));
    hex.computeVertexNormals();
    const nut = new THREE.Mesh(hex, new THREE.MeshStandardMaterial({ color: "#d3a05c", roughness: 0.34, metalness: 1, side: THREE.DoubleSide }));
    nut.rotation.y = 0.4;
    nut.castShadow = true;
    const thread: [number, number][] = [[0, 0.168], [0.034, 0.168], [0.044, 0.16]];
    for (let y = 0.156; y > 0.09; y -= 0.011) thread.push([0.049, y], [0.041, y - 0.0055]);
    this.bolt.add(washer, nut, lathe(thread, steel, 32));
    this.group.add(this.bolt);

    const shades = new THREE.Points(this.geo, this.shade);
    const points = new THREE.Points(this.geo, this.grains);
    shades.frustumCulled = points.frustumCulled = false;
    shades.renderOrder = 1;
    points.renderOrder = 2;
    points.onBeforeRender = shades.onBeforeRender = (rr, _s, cam) => {
      const t = rr.getRenderTarget();
      scale.value = (t ? t.height : rr.domElement.height) / 2 / Math.tan(((cam as THREE.PerspectiveCamera).fov * Math.PI) / 360);
    };
    this.group.add(shades, points);
    // It has been going a while when you come in.
    this.a = this.b = 3;
    for (let i = 0; i < 260; i++) this.shake(1 / 60, 0.9, 1);
    this.held = 2;
  }

  paint(l: Look) {
    paintDusk(this.plate.uniforms, l);
    paintDusk(this.grains.uniforms, l);
  }
  view(aspect: number): View {
    const tall = aspect < 0.85;
    return { at: [0, tall ? -0.5 : -0.62, 0.1], yaw: tall ? 0.16 : 0.62, pitch: tall ? 0.7 : 0.4, high: 1.95, wide: tall ? 2.62 : 3.3, fov: 26, yaws: 3, pitches: [-0.26, 0.8], sky: [0.42, 0.5, 0.85], place: [18.9, 1, 0.8, 0], lens: { on: [0, 0, 0.5], wide: 0.009 } };
  }
  /** A tap brings it to the next figure. */
  tap() {
    this.to((this.b + 1) % FIGURES.length);
  }
  private to(i: number) {
    if (this.mix > 0 && this.mix < 1) return;
    this.a = this.b;
    this.b = i;
    this.mix = 0.0001;
    this.held = 0;
  }

  /** One moment for every grain. `amp` is how hard the plate throws. */
  private shake(dt: number, amp: number, kick: number) {
    const { pos, vel, n, heap } = this;
    const A = figure(this.a).far;
    const B = figure(this.b).far;
    const m = smooth(this.mix);
    const at = GRID / (S * 2);
    const hs = HEAP / (S * 2);
    let seed = (this.turnOf = (this.turnOf * 1664525 + 1013904223) >>> 0);
    const rnd = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 4294967296;
    };
    if (!seed) seed = 88172645;
    heap.fill(0);
    const often = 1 - Math.exp(-dt * 26);
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      let x = pos[k];
      let y = pos[k + 1];
      let z = pos[k + 2];
      if (vel[k + 1] === 0 && y < 0.2) {
        const gx = (x + S) * at;
        const gz = (z + S) * at;
        const xi = gx < 1 ? 1 : gx > GRID - 2 ? GRID - 2 : gx | 0;
        const zi = gz < 1 ? 1 : gz > GRID - 2 ? GRID - 2 : gz | 0;
        const c = zi * GRID + xi;
        const u = A[c] + (B[c] - A[c]) * m;
        const far = (u < 0 ? -u : u) * amp;
        // It leaves when the plate falls away faster than it does.
        if (far > 0.022 && rnd() < often) {
          const ux = A[c + 1] - A[c - 1] + (B[c + 1] - B[c - 1] - A[c + 1] + A[c - 1]) * m;
          const uz = A[c + GRID] - A[c - GRID] + (B[c + GRID] - B[c - GRID] - A[c + GRID] + A[c - GRID]) * m;
          const s = u < 0 ? 1 : -1;
          const j = far * (0.7 + kick * 0.5);
          vel[k] = (rnd() - 0.5) * 0.95 * j + s * ux * 4.2 * j;
          vel[k + 2] = (rnd() - 0.5) * 0.95 * j + s * uz * 4.2 * j;
          vel[k + 1] = 0.12 + (0.5 + rnd() * 1.1) * j * 1.15;
        } else {
          // At rest: on the others, if there are others.
          const h = (((z + S) * hs) | 0) * HEAP + (((x + S) * hs) | 0);
          const under = h >= 0 && h < heap.length ? heap[h]++ : 0;
          const lie = 0.003 + (under < 30 ? under : 30) * 0.0011;
          pos[k + 1] = y + (lie - y) * 0.35;
          continue;
        }
      }
      vel[k + 1] -= G * dt;
      x += vel[k] * dt;
      y += vel[k + 1] * dt;
      z += vel[k + 2] * dt;
      if (y > -0.01 && y < 0.09 && (i & 3)) {
        // At the rim most of a hop comes back: the edge swings hardest, and inwards.
        if (x > S - 0.012 || x < 0.012 - S) x = (x < 0 ? -1 : 1) * (S - 0.014);
        if (z > S - 0.012 || z < 0.012 - S) z = (z < 0 ? -1 : 1) * (S - 0.014);
      }
      const off = x < -S || x > S || z < -S || z > S;
      if (!off && y < 0.007 && vel[k + 1] < 0 && y > -0.12) {
        y = 0.007;
        vel[k] = vel[k + 1] = vel[k + 2] = 0;
      } else if (off && y < -3.4) {
        // Over the edge and gone. Somebody drops another pinch in the middle.
        const r = 0.25 + rnd() * 0.5;
        const a = rnd() * 6.283;
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
        y = 2.6 + rnd() * 1.4;
        vel[k] = (rnd() - 0.5) * 0.4;
        vel[k + 2] = (rnd() - 0.5) * 0.4;
        vel[k + 1] = -0.4;
      }
      pos[k] = x;
      pos[k + 1] = y;
      pos[k + 2] = z;
    }
  }

  step(f: Feed) {
    const { moment: m, dt } = f;
    // Where the tune is: the middle of what is sounding between about 130 Hz and 4 kHz.
    if (m.bands) {
      let sum = 0;
      let at = 0;
      for (let b = 5; b < Math.min(21, BANDS); b++) {
        const v = (m.bands[b] / 255) ** 4;
        sum += v;
        at += v * (b - 5);
      }
      if (sum > 0.01) this.pitch = damp(this.pitch, at / sum / 15, 0.9, dt);
    }
    this.held += dt;
    if (this.mix > 0 && this.mix < 1) this.mix = Math.min(1, this.mix + dt / 1.1);
    else if (this.held > 5 && (m.beat === 0 || (!m.bpm && this.held > 8))) {
      // On the bar, if the tune has gone somewhere; or if it has stayed put long enough.
      const want = clamp(Math.round((this.pitch - 0.14) * 1.75 * (FIGURES.length - 1)), 0, FIGURES.length - 1);
      const next = want !== this.b ? this.b + clamp(want - this.b, -2, 2) : this.held > 12 ? (this.b + 1) % FIGURES.length : this.b;
      if (next !== this.b) this.to(next);
    }
    if (m.kick) this.knock.hit(m.kick * 0.55);
    this.knock.step(dt);
    const loud = m.running ? 0.16 + m.level * 0.62 : 0;
    this.amp = damp(this.amp, loud, 9, dt);
    const changing = this.mix > 0 && this.mix < 1 ? 0.45 * Math.sin(this.mix * Math.PI) : 0;
    const amp = clamp(this.amp + Math.abs(this.knock.x) * 1.1 + changing, 0, 1.6);
    if (dt) this.shake(Math.min(dt, 1 / 30), amp, m.kick ? 1 : 0);
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    const keep = Math.exp(-dt * 7);
    for (let i = 0; i < this.heap.length; i++) this.heapPx[i] = Math.min(255, this.heapPx[i] * keep + this.heap[i] * 11 * (1 - keep) + 0.5);
    this.heapMap.needsUpdate = true;
    // Seen as a strobe would show it, slowed to where an eye can follow, and only in its reflections.
    const bend = Math.sin(f.time * 13) * amp * 0.05 + this.knock.x * 0.05;
    const u = this.plate.uniforms;
    (u.uA.value as THREE.Vector2).set(...FIGURES[this.a]);
    (u.uB.value as THREE.Vector2).set(...FIGURES[this.b]);
    u.uMix.value = smooth(this.mix);
    u.uAmp.value = bend;
  }

  dispose() {
    this.heapMap.dispose();
    scrap(this.group);
  }
}
