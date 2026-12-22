/**
 * Current: a pocket player lifted apart in the air, with what goes on inside it
 * running from the bottom to the top.
 *
 * Electrons leave the batteries by the contacts at their flat ends, rise to
 * the four corners of the board, run in along its copper, climb through the switches, the numbers those switches hold and the sound those
 * numbers stand for, meet in the core, drive the speaker, and go back down the
 * leads to where they began. They never leave: what comes out is only the push
 * they gave the air.
 *
 * Each kick in the song is a surge. Because the song is known ahead of time it
 * sets off CLIMB seconds early and is in the speaker as the drum lands.
 */
import * as THREE from "three";
import { Spring } from "@/lib/beat/spring";
import { BANDS, STEP } from "@/lib/beat/analyse";
import { cap, plate, ring, rounded, turned } from "@/lib/orbit/parts";
import { canvas, colourTexture, grainTexture } from "@/lib/orbit/textures";
import { clamp, damp, mix, ROUND, scrap, sequence, smooth, TAU, type Act, type Feed, type Look, type View } from "./kit";

/** Where each part of the way round begins, 0 to 1. */
const COPPER = 0.12;
const VIA = 0.28;
const CORE = 0.55;
const COIL = 0.64;
/** Seconds from the board to the speaker. */
const CLIMB = 1.5;
const SURGES = 8;
const PATHS = 14;
const POINTS = 160;

/** Heights when it is open, and when it is shut. */
const OPEN = { shell: -3.62, board: -2.7, switches: -1.76, numbers: -0.78, sound: 0.1, core: 1.08, driver: 2.12, top: 2.95 };
const SHUT = { shell: -0.42, board: -0.2, switches: -0.12, numbers: -0.09, sound: -0.06, core: -0.02, driver: 0.02, top: 0.12 };
type Layer = keyof typeof OPEN;
const LAYERS = Object.keys(OPEN) as Layer[];

const BODY = { w: 5, d: 3.5, deep: 0.2 };
/** A battery: how thick, and how high its middle lies in the case. The board has to close over it. */
const CELL = { r: 0.3, y: -0.13, z: 0.62, end: 1.36 };
/** How big the core is. */
const HEART = 0.43;
const BOARD = { w: 4.4, d: 3, px: 340 };

/** A wire, or a run of copper: any stretch of a path, as a tube. */
const WIRE_VERT = /* glsl */ `
uniform sampler2D uPath; uniform float uFrom, uTo, uR, uLead;
attribute float aPath; attribute vec3 aOff;
varying vec3 vN, vV; varying float vS;
vec3 at(float s){ float x = clamp(s, 0.0, 1.0) * ${(POINTS - 1).toFixed(1)}; int i = int(x); int p = int(aPath + 0.5);
  return mix(texelFetch(uPath, ivec2(i, p), 0).xyz, texelFetch(uPath, ivec2(min(i + 1, ${POINTS - 1}), p), 0).xyz, fract(x)); }
void main(){
  float s = mix(uFrom, uTo, uv.x); vS = s;
  vec3 a = at(s); vec3 t = normalize(at(min(uTo, s + 0.012)) - at(max(uFrom, s - 0.012)) + 1e-5);
  // A lead goes up and out and never round, so round is always square to it: nothing to turn over halfway.
  vec3 u = normalize(cross(t, uLead > 0.5 ? vec3(-a.z, 0.0, a.x) : abs(t.y) > 0.9 ? vec3(1,0,0) : vec3(0,1,0))); vec3 v = cross(t, u);
  float k = uv.y * 6.28318; vec3 n = u * cos(k) + v * sin(k);
  vec4 mv = modelViewMatrix * vec4(a + aOff + n * uR, 1.0);
  vN = normalize(normalMatrix * n); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`;
const WIRE_FRAG = /* glsl */ `
uniform vec3 uBody, uHot, uKey, uCool; uniform float uLit, uIdle; uniform vec2 uSurge[${SURGES}];
varying vec3 vN, vV; varying float vS;
void main(){
  vec3 n = normalize(vN), v = normalize(vV); float f = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  float up = n.y * 0.5 + 0.5;
  vec3 c = uBody * (0.16 + 0.75 * up) * mix(uCool, uKey, up) + f * mix(uCool, vec3(1.0), 0.4) * 0.5;
  c += vec3(1.0) * pow(max(dot(reflect(-v, n), normalize(vec3(-0.35, 0.85, 0.4))), 0.0), 40.0) * 0.8;
  float g = uIdle; for (int i = 0; i < ${SURGES}; i++){ float d = vS - uSurge[i].x; g += uSurge[i].y * exp(-d * d * (d > 0.0 ? 1600.0 : 260.0)); }
  gl_FragColor = vec4(c * uLit + uHot * g, 1.0); }`;

const GRAIN_VERT = /* glsl */ `
uniform sampler2D uPath; uniform float uFlow, uScale, uIdle; uniform vec2 uSurge[${SURGES}];
attribute float aPath, aAt, aRnd; attribute vec3 aOff;
varying float vA; varying float vHot;
void main(){
  float s = fract(aAt + uFlow); float x = s * ${(POINTS - 1).toFixed(1)}; int i = int(x); int p = int(aPath + 0.5);
  vec3 a = mix(texelFetch(uPath, ivec2(i, p), 0).xyz, texelFetch(uPath, ivec2(min(i + 1, ${POINTS - 1}), p), 0).xyz, fract(x));
  float g = 0.0; for (int k = 0; k < ${SURGES}; k++){ float d = s - uSurge[k].x; g += uSurge[k].y * exp(-d * d * (d > 0.0 ? 1500.0 : 240.0)); }
  // Loose in the climb, held to the metal everywhere else.
  float free = smoothstep(${VIA.toFixed(2)}, 0.34, s) * smoothstep(${CORE.toFixed(2)}, 0.48, s);
  float ang = aRnd * 6.283 + s * 34.0;
  a += vec3(cos(ang), 0.0, sin(ang)) * free * (0.025 + 0.03 * g) * (0.4 + aRnd) + aOff * step(${COIL.toFixed(2)}, s);
  vec4 mv = modelViewMatrix * vec4(a, 1.0); gl_Position = projectionMatrix * mv;
  float r = (0.024 + 0.022 * aRnd) * (1.0 + g * (s < ${VIA.toFixed(2)} ? 0.25 : 1.1));
  gl_PointSize = clamp(r * uScale / -mv.z, 1.5, 60.0);
  vHot = g; vA = (uIdle + g * 1.3) * (0.55 + 0.45 * aRnd) * smoothstep(0.0, 0.012, s) * smoothstep(1.0, 0.985, s); }`;
const GRAIN_FRAG = /* glsl */ `
uniform vec3 uHot, uCoolHot; varying float vA; varying float vHot;
void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-r * r * 5.0) - 0.0068; if (a <= 0.0) discard;
  vec3 c = mix(uCoolHot, uHot, clamp(vHot * 1.6, 0.0, 1.0)); gl_FragColor = vec4((c * 2.2 + vec3(1.0, 0.9, 0.8) * exp(-r * r * 26.0) * 3.0) * a * vA, 1.0); }`;

/** How far off each electron is, for the lens (finish.ts): light alone leaves no depth, and they went as soft as the sky behind them. */
const GRAIN_FAR = `void main(){ if (length(gl_PointCoord - 0.5) > 0.3) discard; gl_FragColor = vec4(0.0); }`;

/** Ones and noughts, drawn from their shapes so they are sharp at any size. */
const DIGITS = /* glsl */ `
uniform sampler2D uBits; uniform float uRoll, uFresh; uniform vec3 uInk, uHot; varying vec2 vUv;
const vec2 GRID = vec2(12.0, 9.0);
float line(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
void main(){
  vec2 g = vec2(vUv.x, 1.0 - vUv.y) * GRID; g.y += uRoll; vec2 id = floor(g); vec2 p = fract(g) - 0.5; p.y = -p.y; p.x *= 0.82;
  float row = id.y; float edge = smoothstep(0.0, 1.0, (g.y - uRoll)) * smoothstep(0.0, 1.5, GRID.y - (g.y - uRoll));
  float bit = step(0.5, texelFetch(uBits, ivec2(int(id.x), int(row)), 0).r);
  float zero = abs(length(p * vec2(1.55, 1.0)) - 0.3) ; float one = min(line(p, vec2(0.02, -0.3), vec2(0.02, 0.3)), min(line(p, vec2(0.02, 0.3), vec2(-0.12, 0.19)), line(p, vec2(-0.11, -0.3), vec2(0.15, -0.3))));
  float d = mix(zero, one, bit); float aa = fwidth(g.y) * 0.9; float ink = smoothstep(0.062 + aa, 0.062 - aa * 0.4, d);
  float age = (row - uRoll) / GRID.y; float heat = exp(-max(age, 0.0) * 9.0) * uFresh;
  vec3 c = mix(uInk * mix(0.32, 0.95, bit), uHot * 2.4, heat * mix(0.35, 1.0, bit)); float a = ink * edge * mix(0.45, 1.0, bit) * mix(1.0, 0.4, age);
  // What the light leaves on the glass round a lit figure.
  a = max(a, 0.0); vec3 halo = uHot * exp(-d * d * 60.0) * heat * 0.22 * bit * edge;
  gl_FragColor = vec4(c * a + halo, a); }`;

const CORE_FRAG = /* glsl */ `
uniform vec3 uHot, uCool, uSun; uniform float uGlow, uRound; varying vec3 vN, vV, vP, vE;
float h(vec3 p){ p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f); return mix(mix(mix(h(i), h(i+vec3(1,0,0)), f.x), mix(h(i+vec3(0,1,0)), h(i+vec3(1,1,0)), f.x), f.y), mix(mix(h(i+vec3(0,0,1)), h(i+vec3(1,0,1)), f.x), mix(h(i+vec3(0,1,1)), h(i+vec3(1,1,1)), f.x), f.y), f.z); }
void main(){ vec3 n = normalize(vN), v = normalize(vV); float nv = max(dot(n, v), 0.0); float a = uRound * 6.28318; vec3 turn = vec3(cos(a), sin(a), cos(a + 2.0)) * 1.6;
  // A glass ball with weather in it: walk through, front to back, and add up what glows.
  vec3 p = vP / RADIUS, d = refract(normalize(vP - vE), normalize(vP), 0.72); float far = -2.0 * dot(p, d); vec3 sum = vec3(0.0); float k = far / STEPS; p += d * k * 0.5;
  for (float i = 0.0; i < STEPS; i++) { float r = length(p); vec3 q = p * 2.3 + turn; q += (n3(q * 1.7 + 5.0) - 0.5) * 1.3; float c = n3(q) * 0.65 + n3(q * 2.3 + 3.0) * 0.35;
    // Threads of it, reaching from the middle for the glass; and the middle.
    float thread = pow(1.0 - abs(c - 0.5) * 2.0, 11.0) * smoothstep(1.0, 0.3, r); float heart = exp(-r * r * 11.0);
    sum += k * (mix(uHot, uCool, smoothstep(0.45, 1.0, r)) * thread * (1.5 + 3.4 * uGlow) + mix(uHot, uSun, 0.6) * heart * (3.0 + 7.0 * uGlow) + uHot * 0.12 * (1.0 - r)); p += d * k; }
  vec3 body = sum + uHot * 0.05; body += mix(uCool, vec3(1.0), 0.4) * pow(1.0 - nv, 3.2) * 1.5;
  body += vec3(1.0) * smoothstep(0.93, 0.965, dot(reflect(-v, n), normalize(vec3(-0.35, 0.85, 0.4)))) * 1.6 + uCool * 0.8 * smoothstep(0.86, 0.97, dot(reflect(-v, n), normalize(vec3(-0.9, -0.1, 0.35))));
  gl_FragColor = vec4(body, 1.0); }`;

/** Seconds a sound can be seen for after it has left. */
const LASTS = 2.5;
const PAST = 100;
/** The horn: every sound still in the air, oldest at the rim, in one piece of silk. */
const HORN_VERT = /* glsl */ `
uniform sampler2D uPast; uniform float uAt, uRound; varying float vAge, vA, vLoud, vKick; varying vec3 vN, vV;
vec4 past(float age, int row){ float x = clamp(age / ${LASTS.toFixed(1)}, 0.0, 1.0) * ${(PAST - 1).toFixed(1)}; int i = int(x); return mix(texelFetch(uPast, ivec2(i, row), 0), texelFetch(uPast, ivec2(min(i + 1, ${PAST - 1}), row), 0), fract(x)); }
vec3 silk(float a, float age){
  float t = age / ${LASTS.toFixed(1)}; float s = 1.0 - pow(1.0 - t, 1.5), k = 1.0 - s;
  // Up out of the grille, out, and over: the line of a gramophone's horn.
  vec2 p = k * k * k * vec2(0.86, -0.12) + 3.0 * k * k * s * vec2(0.88, 0.95) + 3.0 * k * s * s * vec2(1.15, 1.85) + s * s * s * vec2(2.95, 1.62);
  vec4 low = past(age, 0), high = past(age, 1), more = past(age, 2); float turn = uRound * 6.28318, b = uAt - age;
  // Folds, like cloth or a flower, deeper towards the rim; and on them the song's own shape at the moment it left.
  float fold = sin(a * 5.0 + turn * 2.0 + s * 1.6) * 0.6 + sin(a * 8.0 - turn * 3.0 - s * 2.2) * 0.4; float grown = s * s;
  float w = low.x * sin(a * 3.0 + b * 1.309) + low.y * sin(a * 7.0 - b * 1.8326) + low.z * sin(a * 12.0 + b * 2.0944) + (low.w * sin(a * 17.0 - b * 1.0472) + 0.5 * (high.x * sin(a * 24.0 + b * 2.618) + high.y * sin(a * 37.0))) * (1.0 - 0.65 * s);
  float out_ = fold * 0.2 * grown + w * (0.012 + 0.055 * s) + more.y * 0.13 * (0.5 + s); vec2 dir = normalize(vec2(1.0 - 0.55 * s, 0.25 + s));
  p += dir * out_; return vec3(cos(a) * p.x, p.y, sin(a) * p.x); }
void main(){ float a = uv.x * 6.28318, age = uv.y * uv.y * ${LASTS.toFixed(1)}; vec3 p = silk(a, age), da = silk(a + 0.012, age) - p, dt = silk(a, age + 0.012) - p;
  vec4 more = past(age, 2); vAge = age; vA = a; vLoud = more.x; vKick = more.y; vN = normalMatrix * normalize(cross(da, dt)); vec4 mv = modelViewMatrix * vec4(p, 1.0); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`;
const HORN_FRAG = /* glsl */ `
uniform float uAt; uniform vec3 uHot, uCool, uSun; varying float vAge, vA, vLoud, vKick; varying vec3 vN, vV;
void main(){ float t = vAge / ${LASTS.toFixed(1)}; float facing = abs(dot(normalize(vN), normalize(vV)));
  // Silk is brightest where you look along it.
  float sheen = 0.07 + 0.2 * exp(-vAge * 2.6) + 0.75 * pow(1.0 - facing, 2.6);
  // Threads across it, twenty a second, each leaving with a moment of the song and keeping its place in it.
  float b = (uAt - vAge) * 20.0, fw = fwidth(b); float line = smoothstep(0.5 - 0.09 - fw * 1.2, 0.5, abs(fract(b) - 0.5)) * (1.0 - smoothstep(0.35, 0.9, fw)); float c = vA * 57.2958 * 0.8, cw = fwidth(c); float warp = smoothstep(0.5 - 0.06 - cw * 1.2, 0.5, abs(fract(c) - 0.5)) * (1.0 - smoothstep(0.3, 0.8, cw));
  float loud = 0.14 + 1.05 * vLoud * vLoud + 1.7 * vKick; float a = (sheen + line * (0.16 + 0.55 * vLoud) + warp * 0.05) * loud;
  a *= smoothstep(0.0, 0.16, vAge) * pow(1.0 - t, 1.25) * smoothstep(1.0, 0.8, t);
  vec3 col = mix(mix(uHot, uSun, 0.35), mix(uHot, uCool, 0.55), smoothstep(0.04, 0.38, t)); col = mix(col, uCool, smoothstep(0.3, 0.8, t)); gl_FragColor = vec4(col * a * 1.5, 1.0); }`;

const PLAIN_VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const LIT_VERT = `varying vec3 vN, vV, vP, vE; void main(){ vP = position; vE = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`;

/** Lying down: parts are cut in the plane of the screen. */
const flat = (g: THREE.BufferGeometry) => g.rotateX(-Math.PI / 2);
const std = (color: THREE.ColorRepresentation, roughness: number, metalness = 0, more: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...more });

export class Current implements Act {
  readonly group = new THREE.Group();
  readonly marks = new Map<string, THREE.Object3D>();
  private tilt = new THREE.Group();
  private layer = {} as Record<Layer, THREE.Group>;
  private rnd = sequence(19);
  private open = 0;
  private wantOpen = true;
  private clock = 0;
  private path: THREE.DataTexture;
  private shape: Float32Array;
  private surges = Array.from({ length: SURGES }, () => new THREE.Vector2(-9, 0));
  private grains: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private wires: THREE.ShaderMaterial[] = [];
  private gates!: THREE.InstancedMesh;
  private lit = new Float32Array(144);
  private blades!: THREE.InstancedMesh;
  private digits!: THREE.ShaderMaterial;
  private bits = new Uint8Array(12 * 10);
  private bitMap = new THREE.DataTexture(this.bits, 12, 10, THREE.RedFormat, THREE.UnsignedByteType);
  private core!: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private halo!: THREE.Group;
  private cone!: THREE.Group;
  private horn!: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private past = new Float32Array(PAST * 3 * 4);
  private pastMap = new THREE.DataTexture(this.past, PAST, 3, THREE.RGBAFormat, THREE.FloatType);
  private lamp = new THREE.PointLight("#fff", 0, 4.2, 1.7);
  private meter!: THREE.ShaderMaterial;
  /** The name on the board, on or off: the film leaves it off while its own words are there. */
  printed!: (on: boolean) => void;
  private dye: { mat: THREE.MeshStandardMaterial; of: (l: Look) => THREE.Color }[] = [];
  private push = new Spring(4.2, 0.34);
  private hop = new Spring(1.7, 0.3);
  private coreHit = new Spring(3, 0.5);
  private m = new THREE.Matrix4();
  private c = new THREE.Color();
  private hot = new THREE.Color(1, 0.36, 0.2);
  private glint = new THREE.Color();
  private grain = grainTexture(256, 5);

  constructor(private o: { light: boolean }) {
    this.group.add(this.tilt);
    // Adrift, not on a stand: it leans back and to one side.
    this.tilt.rotation.set(0.13, 0, -0.15);
    for (const name of LAYERS) {
      const g = (this.layer[name] = new THREE.Group());
      this.tilt.add(g);
    }
    this.shape = this.ways();
    this.path = new THREE.DataTexture(new Float32Array(POINTS * PATHS * 4), POINTS, PATHS, THREE.RGBAFormat, THREE.FloatType);
    this.bitMap.minFilter = this.bitMap.magFilter = THREE.NearestFilter;
    this.shell();
    this.board();
    this.switches();
    this.numbers();
    this.sound();
    this.middle();
    this.driver();
    this.top();
    this.grains = this.electrons();
    this.leads();
    this.waves();
    this.tilt.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && (m.material as THREE.Material).type === "MeshStandardMaterial" && !(m.material as THREE.Material).transparent) m.castShadow = m.receiveShadow = true;
    });
    const mark = (name: string, on: Layer, x: number, y: number, z: number) => {
      const p = new THREE.Object3D();
      p.position.set(x, y, z);
      this.layer[on].add(p);
      this.marks.set(name, p);
    };
    mark("Electrons", "shell", 1.78, 0.1, CELL.z);
    mark("Switches", "switches", 1.25, 0, -0.5);
    mark("Numbers", "numbers", 1.06, 0, -0.4);
    mark("Sound", "sound", 0.9, 0, -0.35);
    mark("Core", "core", 1.04, 0.05, -0.3);
    mark("Music", "top", 2.5, 1.55, -0.6);
    // Clear of everything, the leads too: where the names stand in a line.
    mark("edge", "sound", 3.55, 0, -0.6);
    this.lay();
  }

  // ── The way round ───────────────────────────────────────────

  /** Every path at its open height; `w` is which layer's height it is measured from. */
  private ways(): Float32Array {
    const out = new Float32Array(POINTS * PATHS * 4);
    const v = new THREE.Vector3();
    for (let i = 0; i < PATHS; i++) {
      const side = i < PATHS / 2 ? -1 : 1;
      const k = i % (PATHS / 2);
      const back = k < 4 ? -1 : 1;
      const z0 = back < 0 ? -1.17 + k * 0.1 : 0.97 + (k - 4) * 0.1;
      const z1 = -0.69 + k * 0.23;
      const via: [number, number] = [side * 0.98, z1];
      // Out along the copper, one corner of forty-five degrees, in to the hole.
      const bend = Math.abs(z1 - z0);
      const x1 = side * (1.62 - (back < 0 ? 3 - k : k - 4) * 0.1);
      const copper = [new THREE.Vector3(side * 2.02, 0, z0), new THREE.Vector3(x1, 0, z0), new THREE.Vector3(x1 - side * Math.min(bend, 0.62), 0, bend > 0.62 ? z0 + Math.sign(z1 - z0) * 0.62 : z1), new THREE.Vector3(via[0], 0, z1)];
      const run = new THREE.CurvePath<THREE.Vector3>();
      for (let j = 1; j < copper.length; j++) if (copper[j].distanceTo(copper[j - 1]) > 1e-3) run.add(new THREE.LineCurve3(copper[j - 1], copper[j]));
      const a = Math.atan2(via[1], via[0]);
      const lean = (r: number, by: number): [number, number] => [Math.cos(a + by) * r, Math.sin(a + by) * r];
      // Up through each plate in turn, drawing in.
      const p = OPEN;
      const [s1, s2] = [lean(0.98, 0.0), lean(0.8, 0.18)];
      const [n1, c1] = [lean(0.56, 0.5), lean(0.13, 1.1)];
      const climb = new THREE.CatmullRomCurve3(
        [
          new THREE.Vector3(via[0], p.board, via[1]),
          new THREE.Vector3(mix(via[0], s1[0], 0.8), (p.board + p.switches) / 2, mix(via[1], s1[1], 0.8)),
          new THREE.Vector3(s1[0], p.switches, s1[1]),
          new THREE.Vector3(s2[0], p.numbers, s2[1]),
          new THREE.Vector3(n1[0], p.sound, n1[1]),
          new THREE.Vector3(c1[0], p.core - 0.12, c1[1]),
          new THREE.Vector3(0, p.core, 0),
        ],
        false,
        "centripetal"
      );
      const coil = new THREE.CatmullRomCurve3([new THREE.Vector3(0, p.core, 0), new THREE.Vector3(Math.cos(a) * 0.1, p.core + 0.36, Math.sin(a) * 0.1), new THREE.Vector3(Math.cos(a) * 0.3, p.driver - 0.22, Math.sin(a) * 0.3), new THREE.Vector3(side * 0.86, p.driver - 0.06, back * 0.42)]);
      const home = new THREE.CatmullRomCurve3(
        [
          new THREE.Vector3(side * 0.86, p.driver - 0.06, back * 0.42),
          new THREE.Vector3(side * 1.55, p.driver - 0.08, back * 0.72),
          new THREE.Vector3(side * 2.72, p.core - 0.4, back * 1.2),
          new THREE.Vector3(side * 2.98, p.numbers - 0.2, back * 1.34),
          new THREE.Vector3(side * 2.62, p.board + 0.32, back * 1.22),
          new THREE.Vector3(side * 2.12, p.board + 0.05, back * 1.07),
        ],
        false,
        "centripetal"
      );
      // Off the flat end, up the contact, and across the gap to its own pad.
      const lip = p.shell + 0.36;
      const off = new THREE.CatmullRomCurve3(
        [
          new THREE.Vector3(side * (CELL.end - 0.02), p.shell + CELL.y, side * CELL.z),
          new THREE.Vector3(side * 1.6, p.shell + CELL.y + 0.02, side * CELL.z + (k - 3) * 0.03),
          new THREE.Vector3(side * 1.67, p.shell + CELL.y + 0.14, side * CELL.z + (k - 3) * 0.05),
          new THREE.Vector3(side * 1.67, lip, side * CELL.z + (k - 3) * 0.055),
          new THREE.Vector3(side * 1.86, mix(lip, p.board, 0.5), mix(side * CELL.z, z0, 0.6)),
          new THREE.Vector3(side * 2.02, p.board + 0.045, z0),
        ],
        false,
        "centripetal"
      );
      for (let j = 0; j < POINTS; j++) {
        const s = j / (POINTS - 1);
        if (s < COPPER) off.getPointAt(s / COPPER, v);
        else if (s < VIA) v.copy(run.getPointAt((s - COPPER) / (VIA - COPPER))).setY(p.board + 0.045);
        else if (s < CORE) climb.getPointAt((s - VIA) / (CORE - VIA), v);
        else if (s < COIL) coil.getPointAt((s - CORE) / (COIL - CORE), v);
        else home.getPointAt(Math.min(1, (s - COIL) / (1 - COIL)), v);
        out.set([v.x, v.y, v.z, 1], (i * POINTS + j) * 4);
      }
    }
    return out;
  }

  /** Puts every layer, and the way through them, where the lid says. */
  private lay() {
    const at = {} as Record<Layer, number>;
    // From both ends in: what has furthest to go leaves first, so nothing is ever pushed through what is over it.
    LAYERS.forEach((name, i) => {
      const late = Math.min(i, LAYERS.length - 1 - i) * 0.09;
      const t = smooth(clamp((this.open - late) / (1 - 0.3)));
      at[name] = mix(SHUT[name], OPEN[name], t);
    });
    const bob = this.hop.x;
    for (const [i, name] of LAYERS.entries()) this.layer[name].position.y = at[name] + bob * (i / LAYERS.length - 0.35) * 0.9 * this.open;
    const to = this.path.image.data as unknown as Float32Array;
    const knots = LAYERS.map((n) => [OPEN[n], this.layer[n].position.y] as const);
    for (let i = 0; i < to.length; i += 4) {
      const y = this.shape[i + 1];
      let k = 1;
      while (k < knots.length - 1 && y > knots[k][0]) k++;
      const [a, b] = [knots[k - 1], knots[k]];
      to[i] = this.shape[i];
      to[i + 1] = b[1] + ((y - b[0]) * (b[1] - a[1])) / (b[0] - a[0]);
      to[i + 2] = this.shape[i + 2];
    }
    // The leads fold away as it shuts.
    const tuck = 1 - this.open;
    if (tuck > 0)
      for (let p = 0; p < PATHS; p++)
        for (let j = Math.floor(COIL * POINTS); j < POINTS; j++) {
          const k = (p * POINTS + j) * 4;
          to[k] = mix(to[k], Math.sign(to[k]) * Math.min(Math.abs(to[k]), 2.05), smooth(tuck * 1.4));
        }
    this.path.needsUpdate = true;
  }

  // ── The parts ───────────────────────────────────────────────

  private plastic(of: (l: Look) => THREE.Color, rough = 0.42): THREE.MeshStandardMaterial {
    const mat = std("#fff", rough, 0, { bumpMap: this.grain, bumpScale: 0.12 });
    this.dye.push({ mat, of });
    return mat;
  }
  private put(on: Layer, g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    this.layer[on].add(mesh);
    return mesh;
  }

  private shell() {
    const cream = this.plastic(() => new THREE.Color("#d9c0a4"));
    const wall = rounded(BODY.w - 0.22, BODY.d - 0.22, 0.44, 0, 0, new THREE.Path());
    this.put("shell", flat(plate(BODY.w, BODY.d, 0.55, 0.62 + BODY.deep, { bevel: 0.06, holes: [wall] })), cream, 0, -0.32 - BODY.deep, 0);
    this.put("shell", flat(plate(BODY.w - 0.12, BODY.d - 0.12, 0.5, 0.12, { bevel: 0.04 })), cream, 0, -0.34 - BODY.deep, 0);
    // The tongue the lid snaps over, and what is let into the end: a socket for headphones, one for power.
    const tongue = rounded(BODY.w - 0.24, BODY.d - 0.24, 0.43, 0, 0, new THREE.Path());
    this.put("shell", flat(plate(BODY.w - 0.12, BODY.d - 0.12, 0.49, 0.12, { bevel: 0.015, holes: [tongue] })), this.plastic(() => new THREE.Color("#bfa58b"), 0.5), 0, 0.24, 0);
    const gilt = std("#e6b978", 0.24, 1);
    const pit = std("#0a0712", 0.7);
    const jack = this.put("shell", turned([[0.075, -0.03], [0.075, 0.012], [0.09, 0.022], [0.115, 0.02], [0.125, 0.004], [0.125, -0.03]], 48), gilt, BODY.w / 2 - 0.004, -0.04, 0.72);
    jack.rotation.y = Math.PI / 2;
    const well = this.put("shell", new THREE.CircleGeometry(0.078, 32), pit, BODY.w / 2 + 0.002, -0.04, 0.72);
    well.rotation.y = Math.PI / 2;
    const port = this.put("shell", new THREE.ShapeGeometry(rounded(0.36, 0.13, 0.064) as THREE.Shape, 12), pit, BODY.w / 2 + 0.002, -0.04, 0.12);
    port.rotation.y = Math.PI / 2;
    const lip = this.put("shell", plate(0.42, 0.19, 0.093, 0.03, { bevel: 0.008, holes: [rounded(0.35, 0.12, 0.059, 0, 0, new THREE.Path())] }), gilt, BODY.w / 2 - 0.012, -0.04, 0.12);
    lip.rotation.y = Math.PI / 2;
    // Two cells in the bottom, where it all starts.
    const steel = std("#d8d4d2", 0.24, 1);
    const tip = std("#e9c98d", 0.3, 1);
    [["#ff9d83", -0.62], ["#8b7ff0", 0.62]].forEach(([colour, z], i) => {
      const cell = new THREE.Group();
      const thin = CELL.r / 0.394;
      cell.scale.set(thin, thin, 1);
      const can = new THREE.Mesh(turned([[0.02, -1.36], [0.36, -1.36], [0.385, -1.33], [0.385, 1.27], [0.36, 1.31], [0.2, 1.32], [0.16, 1.34], [0.15, 1.42], [0.02, 1.43]], 48), steel);
      const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.392, 0.392, 2.42, 48, 1, true).rotateX(Math.PI / 2), std(colour as string, 0.36, 0.15, { map: this.sleeveOf(i) }));
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.394, 0.394, 0.4, 48, 1, true).rotateX(Math.PI / 2), tip);
      wrap.position.z = -0.05;
      // Rolled over so its printing can be read from here.
      wrap.rotation.z = i ? -1.05 : 1.05;
      band.position.z = 0.98;
      cell.add(can, wrap, band);
      cell.rotation.y = i ? -Math.PI / 2 : Math.PI / 2;
      cell.position.set(0, CELL.y, z as number);
      this.layer.shell.add(cell);
    });
    // Standing in the corners: what the screws go into.
    for (const x of [-1, 1]) for (const z of [-1, 1]) this.put("shell", new THREE.CylinderGeometry(0.14, 0.17, 0.5 + BODY.deep, 20), cream, x * 2.05, -BODY.deep / 2, z * 1.32);
    // Contacts: a coil against each flat end, on a tab the current climbs.
    const turns = Array.from({ length: 90 }, (_, i) => {
      const t = i / 89;
      const [a, r] = [t * TAU * 3.6, mix(0.1, 0.19, t)];
      return new THREE.Vector3(mix(0, 1.6 - CELL.end, t), Math.sin(a) * r, Math.cos(a) * r);
    });
    const coil = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(turns), 180, 0.0135, 8);
    for (const x of [-1, 1]) {
      const spring = this.put("shell", coil, tip, x * CELL.end, CELL.y, x * CELL.z);
      if (x < 0) spring.rotation.y = Math.PI;
      const tab = this.put("shell", plate(0.46, 0.76, 0.07, 0.022, { bevel: 0.008 }), tip, x * 1.62, -0.03, x * CELL.z);
      tab.rotation.y = Math.PI / 2;
    }
  }
  private sleeveOf(i: number): THREE.CanvasTexture {
    const [c, g] = canvas(1024, 512);
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 1024, 512);
    g.fillStyle = "rgba(20,12,40,0.82)";
    g.font = `800 150px Archivo, sans-serif`;
    g.textBaseline = "middle";
    g.save();
    g.translate(512, 256);
    g.rotate(Math.PI / 2);
    g.scale(0.76, 1);
    g.textAlign = "center";
    g.fillText("1.5 V", 0, 0);
    g.font = `600 44px Archivo, sans-serif`;
    g.fillText(i ? "NIGHT CELL" : "DAY CELL", 0, 110);
    g.restore();
    for (let k = 0; k < 500; k++) {
      g.fillStyle = `rgba(${this.rnd() > 0.5 ? "255,255,255" : "40,20,40"},${this.rnd() * 0.12})`;
      g.fillRect(this.rnd() * 1024, this.rnd() * 512, 1 + this.rnd() * 26, 1);
    }
    return colourTexture(c);
  }

  private board() {
    const P = BOARD.px;
    const [W, H] = [Math.round(BOARD.w * P), Math.round(BOARD.d * P)];
    const [c, g] = canvas(W, H);
    const [mc, mg] = canvas(W, H); // Metal: red is nothing, green roughness, blue metal.
    const X = (x: number) => W / 2 + x * P;
    const Y = (z: number) => H / 2 + z * P;
    g.fillStyle = "#1a1038";
    g.fillRect(0, 0, W, H);
    mg.fillStyle = "rgb(0,120,0)";
    mg.fillRect(0, 0, W, H);
    // The weave of the board under the lacquer.
    for (let x = 0; x < W; x += 7) {
      g.fillStyle = x % 14 ? "rgba(120,90,220,0.035)" : "rgba(0,0,0,0.06)";
      g.fillRect(x, 0, 3, H);
    }
    for (let y = 0; y < H; y += 7) {
      g.fillStyle = y % 14 ? "rgba(120,90,220,0.03)" : "rgba(0,0,0,0.06)";
      g.fillRect(0, y, W, 3);
    }
    const track = (pts: [number, number][], w: number, colour: string) => {
      g.strokeStyle = colour;
      g.lineWidth = w * P;
      g.lineJoin = g.lineCap = "round";
      g.beginPath();
      pts.forEach(([x, z], i) => (i ? g.lineTo(X(x), Y(z)) : g.moveTo(X(x), Y(z))));
      g.stroke();
    };
    const hole = (x: number, z: number, r: number) => {
      for (const [ctx, a] of [[g, "#e2b56e"], [mg, "rgb(0,70,255)"]] as const) {
        ctx.fillStyle = a;
        ctx.beginPath();
        ctx.arc(X(x), Y(z), r * P, 0, TAU);
        ctx.fill();
      }
      g.fillStyle = "#0a0616";
      g.beginPath();
      g.arc(X(x), Y(z), r * P * 0.45, 0, TAU);
      g.fill();
    };
    const pad = (x: number, z: number, w: number, h: number) => {
      for (const [ctx, a] of [[g, "#dcae68"], [mg, "rgb(0,80,255)"]] as const) {
        ctx.fillStyle = a;
        ctx.fillRect(X(x - w / 2), Y(z - h / 2), w * P, h * P);
      }
    };
    // Other people's business: ordinary tracks in the spaces.
    const rnd = sequence(41);
    for (let k = 0; k < 46; k++) {
      let x = -2 + rnd() * 4;
      let z = -1.36 + rnd() * 2.72;
      if (Math.abs(x) < 1.7 && Math.abs(z) < 0.9) continue;
      const pts: [number, number][] = [[x, z]];
      for (let j = 0; j < 3; j++) {
        const len = 0.12 + rnd() * 0.5;
        const d = Math.floor(rnd() * 8) * (Math.PI / 4);
        x = clamp(x + Math.cos(d) * len, -2.08, 2.08);
        z = clamp(z + Math.sin(d) * len, -1.4, 1.4);
        pts.push([x, z]);
      }
      track(pts, 0.022, "#33226b");
      hole(pts[0][0], pts[0][1], 0.026);
      hole(x, z, 0.026);
    }
    // Ground pour in the middle, cross-hatched, with the way up round it.
    g.save();
    g.beginPath();
    g.rect(X(-0.72), Y(-0.86), 1.44 * P, 1.72 * P);
    g.clip();
    g.fillStyle = "#241550";
    g.fillRect(X(-0.72), Y(-0.86), 1.44 * P, 1.72 * P);
    g.strokeStyle = "#3b2a7a";
    g.lineWidth = 3;
    for (let k = -40; k < 80; k++) {
      g.beginPath();
      g.moveTo(X(-1) + k * 22, Y(-1));
      g.lineTo(X(-1) + k * 22 + 800, Y(-1) + 800);
      g.moveTo(X(-1) + k * 22, Y(1));
      g.lineTo(X(-1) + k * 22 + 800, Y(1) - 800);
      g.stroke();
    }
    g.restore();
    // The copper the current takes: exactly where the electrons are.
    for (let i = 0; i < PATHS; i++) {
      const pts: [number, number][] = [];
      for (let j = Math.ceil(COPPER * (POINTS - 1)); j < Math.floor(VIA * (POINTS - 1)); j++) {
        const k = (i * POINTS + j) * 4;
        pts.push([this.shape[k], this.shape[k + 2]]);
      }
      const side = i < PATHS / 2 ? -1 : 1;
      const k = i % (PATHS / 2);
      pts.push([side * 0.98, -0.69 + k * 0.23]);
      track(pts, 0.052, "#0e0823");
      track(pts, 0.034, "#a4603f");
      hole(side * 0.98, -0.69 + k * 0.23, 0.052);
    }
    for (const x of [-1, 1]) for (const z of [-1, 1]) for (let k = 0; k < 4; k++) pad(x * 2.02, z * 1.02 + (k - 1.5) * 0.1, 0.16, 0.06);
    // Printing.
    const [bx, by, bw, bh] = [X(-0.46), Y(1.08), 1.1 * P, 0.34 * P].map(Math.round);
    const [bare, b] = canvas(bw, bh);
    b.drawImage(c, bx, by, bw, bh, 0, 0, bw, bh);
    const name = () => {
      g.fillStyle = "rgba(251,238,222,0.86)";
      g.textAlign = "start";
      g.font = `800 ${0.15 * P}px Archivo, sans-serif`;
      g.fillText("PULSAR", X(-0.42), Y(1.36));
      g.font = `500 ${0.07 * P}px Archivo, sans-serif`;
      g.fillText("SIDE A  ·  REV 4", X(-0.42), Y(1.2));
    };
    name();
    g.textAlign = "center";
    for (const [t, x, z] of [["C1", -1.42, -1.28], ["C2", 1.42, -1.28], ["R7", -0.74, -1.02], ["Q3", 0.76, -1.02], ["+", -1.88, -1.32], ["+", 1.88, 1.42], ["–", 1.88, -1.32], ["–", -1.88, 1.42]] as const) g.fillText(t, X(x), Y(z));
    const map = colourTexture(c, 16);
    let on = true;
    this.printed = (want) => {
      if (want === on) return;
      on = want;
      if (on) name();
      else g.drawImage(bare, bx, by);
      map.needsUpdate = true;
    };
    const rough = new THREE.CanvasTexture(mc);
    rough.anisotropy = 8;
    const mat = std("#fff", 1, 1, { map, roughnessMap: rough, metalnessMap: rough });
    const edge = std("#c9a56a", 0.6);
    this.put("board", flat(plate(BOARD.w, BOARD.d, 0.2, 0.07, { bevel: 0.012 })), edge, 0, -0.04, 0);
    const skin = new THREE.ShapeGeometry(rounded(BOARD.w - 0.03, BOARD.d - 0.03, 0.19) as THREE.Shape, 16);
    const [sp, su] = [skin.attributes.position, skin.attributes.uv];
    for (let i = 0; i < sp.count; i++) su.setXY(i, sp.getX(i) / BOARD.w + 0.5, sp.getY(i) / BOARD.d + 0.5);
    const face = this.put("board", flat(skin), mat, 0, 0.0315, 0);
    face.receiveShadow = true;

    // What stands on it.
    const epoxy = std("#17131f", 0.62, 0, { bumpMap: this.grain, bumpScale: 0.6 });
    const leg = std("#cfcad0", 0.3, 1);
    const chip = (x: number, z: number, w: number, d: number, legs: number, name: string) => {
      this.put("board", flat(plate(w, d, 0.03, 0.12, { bevel: 0.02 })), epoxy, x, 0.055, z);
      const pins = new THREE.InstancedMesh(new THREE.BoxGeometry(0.032, 0.05, 0.1), leg, legs * 2);
      for (let k = 0; k < legs * 2; k++) {
        const s = k < legs ? -1 : 1;
        pins.setMatrixAt(k, this.m.makeTranslation(x + ((k % legs) - (legs - 1) / 2) * (w / legs), 0.056, z + s * (d / 2 + 0.035)));
      }
      pins.castShadow = true;
      this.layer.board.add(pins);
      const [lc, l] = canvas(256, Math.round((256 * d) / w));
      l.fillStyle = "rgba(225,215,235,0.7)";
      l.font = "700 46px Archivo, sans-serif";
      l.fillText(name, 26, lc.height / 2 + 4);
      l.font = "500 28px Archivo, sans-serif";
      l.fillText("33⅓", 26, lc.height / 2 + 40);
      l.beginPath();
      l.arc(228, 28, 9, 0, TAU);
      l.fill();
      this.put("board", flat(new THREE.PlaneGeometry(w * 0.96, d * 0.96)), new THREE.MeshBasicMaterial({ map: colourTexture(lc), transparent: true, depthWrite: false, opacity: 0.55 }), x, 0.178, z);
    };
    chip(0.02, -1.2, 0.72, 0.36, 7, "PSR-808");
    chip(1.2, 1.2, 0.46, 0.3, 5, "A-440");
    const can = (x: number, z: number, r: number, h: number, colour: string) => {
      this.put("board", turned([[0.01, 0], [r * 1.02, 0], [r * 1.04, 0.03], [r * 0.98, 0.06], [r, 0.09], [r, h - 0.03], [r * 0.94, h], [r * 0.2, h - 0.012], [0.01, h - 0.012]], 40).rotateX(-Math.PI / 2), std("#dcd7da", 0.28, 1), x, 0.03, z);
      this.put("board", new THREE.CylinderGeometry(r * 1.015, r * 1.015, h * 0.72, 40, 1, true), std(colour, 0.4), x, 0.03 + h * 0.5, z);
    };
    can(-1.42, -1.1, 0.13, 0.36, "#ff9d83");
    can(1.42, -1.1, 0.13, 0.36, "#8b7ff0");
    can(-1.14, 1.2, 0.1, 0.28, "#ffdf9e");
    this.put("board", flat(plate(0.44, 0.17, 0.085, 0.13, { bevel: 0.03 })), std("#d9d4d8", 0.22, 1), -0.62, 0.05, -1.24);
    const small = new THREE.InstancedMesh(new THREE.BoxGeometry(0.13, 0.055, 0.07), std("#b98d63", 0.55), 16);
    const ends = new THREE.InstancedMesh(new THREE.BoxGeometry(0.034, 0.058, 0.074), leg, 32);
    const spots: [number, number, number][] = [[-0.45, -0.98, 0], [-0.25, -0.98, 0], [0.32, -0.95, 0], [0.55, -0.98, 0], [0.66, -1.2, 1], [0.8, -1.2, 1], [-1.7, -0.75, 1], [1.72, -0.75, 1], [-1.72, 0.66, 1], [1.7, 0.66, 1], [-0.74, 1.12, 0], [-0.74, 1.28, 0], [0.7, 1.12, 0], [0.7, 1.3, 0], [0.42, 1.0, 1], [-0.94, -1.1, 1]];
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    spots.forEach(([x, z, r], i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (r * Math.PI) / 2 + (this.rnd() - 0.5) * 0.06);
      small.setMatrixAt(i, this.m.compose(new THREE.Vector3(x, 0.06, z), q, one));
      small.setColorAt(i, this.c.set(i % 3 ? "#b98d63" : "#2a2430"));
      for (const s of [0, 1]) ends.setMatrixAt(i * 2 + s, this.m.compose(new THREE.Vector3((s - 0.5) * 0.112, 0, 0).applyQuaternion(q).add(new THREE.Vector3(x, 0.06, z)), q, one));
    });
    this.layer.board.add(small, ends);
    // Where the leads plug in.
    const plug = this.plastic(() => new THREE.Color("#d9c6ae"), 0.5);
    for (const x of [-1, 1]) for (const z of [-1, 1]) this.put("board", flat(plate(0.2, 0.44, 0.04, 0.17, { bevel: 0.025 })), plug, x * 2.1, 0.03, z * 1.05);
    const boot = std("#2a2238", 0.6);
    for (const x of [-1, 1])
      for (const z of [-1, 1]) {
        const b = this.put("board", new THREE.CylinderGeometry(0.047, 0.07, 0.22, 20).translate(0, 0.11, 0), boot, x * 2.13, 0.06, z * 1.073);
        b.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(x * 0.5, 0.13, z * 0.15).normalize());
      }
    this.meter = new THREE.ShaderMaterial();
  }

  private glass(on: Layer, w: number, tint: string, face = 0.13) {
    const g = flat(plate(w, w, 0.16, 0.06, { bevel: 0.012 }));
    const mat = std(tint, 0.07, 0, { transparent: true, opacity: face, envMapIntensity: 1.7, depthWrite: false });
    const side = std(tint, 0.15, 0, { transparent: true, opacity: 0.62, envMapIntensity: 1.6, depthWrite: false, emissive: tint, emissiveIntensity: 0.16 });
    const m = new THREE.Mesh(g, [mat, side]);
    // Rolled edges and walls are cut after the two faces.
    m.position.y = -0.03;
    m.renderOrder = 10 + LAYERS.indexOf(on) * 4;
    this.layer[on].add(m);
  }

  private switches() {
    // Bare silicon: mirror-flat, the colour of whatever is beside it.
    const [c, g] = canvas(1024, 1024);
    g.fillStyle = "#6d6382";
    g.fillRect(0, 0, 1024, 1024);
    const rnd = sequence(77);
    const tone = ["#8a6a86", "#59609a", "#9a7466", "#4c4874", "#7d78a8", "#a98a6a"];
    // Blocks of memory, in banks, and the untidy logic between.
    const cut = (x: number, y: number, w: number, h: number, d: number) => {
      if (d > 0 && Math.max(w, h) > 130) {
        const k = 0.35 + rnd() * 0.3;
        if (w > h) {
          cut(x, y, w * k - 4, h, d - 1);
          cut(x + w * k + 4, y, w * (1 - k) - 4, h, d - 1);
        } else {
          cut(x, y, w, h * k - 4, d - 1);
          cut(x, y + h * k + 4, w, h * (1 - k) - 4, d - 1);
        }
        return;
      }
      g.fillStyle = tone[Math.floor(rnd() * tone.length)];
      g.fillRect(x, y, w, h);
      if (rnd() < 0.55) {
        g.fillStyle = "rgba(20,12,44,0.5)";
        const s = 5 + Math.floor(rnd() * 4);
        for (let yy = y + 3; yy < y + h - 3; yy += s) g.fillRect(x + 3, yy, w - 6, 1.6);
        for (let xx = x + 3; xx < x + w - 3; xx += s * 4) g.fillRect(xx, y + 3, 2, h - 6);
      } else
        for (let k = 0; k < (w * h) / 60; k++) {
          g.fillStyle = rnd() < 0.5 ? "rgba(255,225,190,0.2)" : "rgba(16,10,40,0.42)";
          g.fillRect(x + rnd() * (w - 12), y + Math.floor((rnd() * h) / 8) * 8, 3 + rnd() * 12, 3);
        }
    };
    cut(64, 64, 896, 896, 6);
    for (let k = 0; k < 30; k++)
      for (const [x, y] of [[70 + k * 30, 22], [70 + k * 30, 980], [22, 70 + k * 30], [980, 70 + k * 30]]) {
        g.fillStyle = "#f0c98a";
        g.fillRect(x, y, 20, 20);
      }
    const die = std("#fff", 0.2, 0.92, { map: colourTexture(c, 16), envMapIntensity: 1.35 });
    const body = std("#3c3560", 0.3, 0.8);
    this.put("switches", flat(plate(2.5, 2.5, 0.08, 0.08, { bevel: 0.015 })), body, 0, -0.045, 0);
    this.put("switches", flat(new THREE.PlaneGeometry(2.46, 2.46)), die, 0, 0.037, 0);
    // Twelve by twelve of its millions, big enough to see: each one is up or down.
    const geo = flat(plate(0.11, 0.11, 0.022, 0.09, { bevel: 0.018, round: 4, bevels: 2 }));
    this.gates = new THREE.InstancedMesh(geo, std("#fff", 0.34, 0.25), 144);
    this.gates.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.gates.castShadow = true;
    for (let i = 0; i < 144; i++) this.gates.setColorAt(i, this.c.set("#443a6c"));
    // Lit from inside rather than by us, when on.
    (this.gates.material as THREE.MeshStandardMaterial).onBeforeCompile = (s) => {
      s.fragmentShader = s.fragmentShader.replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n totalEmissiveRadiance += max(vColor.rgb - 0.5, 0.0) * 1.0;");
    };
    this.gates.frustumCulled = false;
    this.layer.switches.add(this.gates);
  }

  private numbers() {
    this.glass("numbers", 2.12, "#b9b2ff");
    this.digits = new THREE.ShaderMaterial({
      vertexShader: PLAIN_VERT,
      fragmentShader: DIGITS,
      uniforms: { uBits: { value: this.bitMap }, uRoll: { value: 0 }, uFresh: { value: 1 }, uInk: { value: new THREE.Color("#fbeede") }, uHot: { value: this.hot } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    const m = this.put("numbers", flat(new THREE.PlaneGeometry(1.92, 1.84)), this.digits, 0, 0.034, 0);
    m.renderOrder = 10 + LAYERS.indexOf("numbers") * 4 + 1;
  }

  private sound() {
    this.glass("sound", 1.8, "#ffd2c4", 0.1);
    const g = new THREE.CapsuleGeometry(0.5, 1, 4, 10);
    this.blades = new THREE.InstancedMesh(g, std("#fff", 0.35, 0, { envMapIntensity: 1.1 }), 27 * 3);
    this.blades.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < 81; i++) this.blades.setColorAt(i, this.c.set("#fff"));
    (this.blades.material as THREE.MeshStandardMaterial).onBeforeCompile = (s) => {
      s.fragmentShader = s.fragmentShader.replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n totalEmissiveRadiance += max(vColor.rgb - 0.55, 0.0) * 1.1;");
    };
    this.blades.frustumCulled = false;
    this.blades.castShadow = true;
    this.layer.sound.add(this.blades);
  }

  private middle() {
    this.core = new THREE.Mesh(
      new THREE.SphereGeometry(HEART, 72, 48),
      new THREE.ShaderMaterial({ defines: { STEPS: this.o.light ? "9.0" : "16.0", RADIUS: HEART.toFixed(3) }, vertexShader: LIT_VERT, fragmentShader: CORE_FRAG, uniforms: { uHot: { value: this.hot }, uCool: { value: new THREE.Color() }, uSun: { value: new THREE.Color() }, uGlow: { value: 0 }, uRound: { value: 0 } } })
    );
    // It is what lights the rest.
    this.layer.core.add(this.core, this.lamp);
    // A record round it, the way a planet has rings; and what holds it.
    this.halo = new THREE.Group();
    const wax = ring(0.62, 1.04, 160);
    const [c, g] = canvas(8, 256);
    const rnd = sequence(8);
    for (let y = 0; y < 256; y++) {
      const v = y < 14 || y > 246 ? 46 : 14 + rnd() * 26 + (y % 47 < 2 ? 34 : 0);
      g.fillStyle = `rgb(${v * 1.05},${v * 0.92},${v * 1.25})`;
      g.fillRect(0, y, 8, 1);
    }
    const disc = new THREE.Mesh(wax, std("#fff", 0.24, 0.55, { map: colourTexture(c, 16), side: THREE.DoubleSide, envMapIntensity: 1.5 }));
    const gold = std("#e6b978", 0.22, 1);
    const inner = new THREE.Mesh(new THREE.TorusGeometry(0.61, 0.015, 12, 96), gold);
    const outer = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.012, 12, 160), gold);
    this.halo.add(disc, inner, outer);
    this.halo.rotation.x = -Math.PI / 2 + 0.3;
    this.layer.core.add(this.halo);
  }

  private driver() {
    const iron = std("#2a2638", 0.42, 0.75);
    const gold = std("#e6b978", 0.26, 1);
    const up = (g: THREE.BufferGeometry) => g.rotateX(-Math.PI / 2);
    // Magnet, basket and rim stay; the cone and what winds round it move.
    this.put("driver", up(turned([[0.01, -0.36], [0.5, -0.36], [0.54, -0.33], [0.54, -0.2], [0.5, -0.17], [0.01, -0.17]])), iron);
    this.put("driver", up(turned([[0.01, -0.17], [0.58, -0.17], [0.6, -0.155], [0.6, -0.12], [0.58, -0.105], [0.01, -0.105]])), gold);
    this.put("driver", up(turned([[1.0, 0.13], [1.2, 0.13], [1.22, 0.15], [1.22, 0.19], [1.19, 0.21], [1.02, 0.21], [1.0, 0.19], [1.0, 0.13]], 128)), iron);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + 0.26;
      const s = this.put("driver", new THREE.BoxGeometry(0.62, 0.035, 0.13), iron, Math.cos(a) * 0.8, 0.02, Math.sin(a) * 0.8);
      s.rotation.set(0, -a, 0.42, "YZX");
      const screw = this.put("driver", up(turned([[0.05, 0], [0.045, 0.02], [0.01, 0.028]], 16)), gold, Math.cos(a) * 1.11, 0.21, Math.sin(a) * 1.11);
      screw.castShadow = false;
    }
    // Four tags on the rim, and a bead of solder on each: where the leads begin.
    const solder = std("#e4dfe6", 0.2, 1);
    for (const x of [-1, 1])
      for (const z of [-1, 1]) {
        const tag = this.put("driver", new THREE.BoxGeometry(0.34, 0.022, 0.13), gold, x * 0.93, -0.095, z * 0.455);
        tag.rotation.y = -x * z * Math.atan2(0.3, 0.69);
        this.put("driver", new THREE.SphereGeometry(0.072, 24, 16).scale(1.25, 0.72, 1), solder, x * 0.88, -0.07, z * 0.43);
      }
    this.cone = new THREE.Group();
    const [c, g] = canvas(8, 512);
    const rnd = sequence(3);
    for (let y = 0; y < 512; y++) {
      const v = 62 + rnd() * 16 + 12 * Math.sin(y * 0.42);
      g.fillStyle = `rgb(${v},${v * 0.86},${v * 1.18})`;
      g.fillRect(0, y, 8, 1);
    }
    const paper = std("#fff", 0.88, 0, { map: colourTexture(c), side: THREE.DoubleSide });
    this.cone.add(
      new THREE.Mesh(up(turned([[0.3, -0.12], [0.42, -0.06], [0.58, 0.02], [0.74, 0.09], [0.86, 0.13]], 128)), paper),
      // The rubber it hangs in.
      new THREE.Mesh(up(turned([[0.86, 0.13], [0.89, 0.165], [0.93, 0.18], [0.97, 0.165], [1.0, 0.15]], 128)), std("#1b1624", 0.55, 0, { side: THREE.DoubleSide })),
      new THREE.Mesh(up(turned([[0.31, -0.115], [0.27, -0.03], [0.18, 0.035], [0.08, 0.06], [0.01, 0.064]], 64)), std("#ffb59a", 0.3, 0.25)),
      new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.16, 48, 6, true).translate(0, -0.17, 0), std("#c97a4e", 0.3, 0.9))
    );
    this.layer.driver.add(this.cone);
  }

  private top() {
    const cream = this.plastic(() => new THREE.Color("#dcc6aa"));
    const round = (x: number, z: number, r: number) => {
      const p = new THREE.Path();
      p.absarc(x, -z, r, 0, TAU, true);
      return p;
    };
    const slot = rounded(0.42, 1.7, 0.21, -1.9, 0, new THREE.Path());
    const keys = [-0.62, 0, 0.62];
    const holes = [round(0, 0, 1.24), slot, ...keys.map((z) => rounded(0.52, 0.36, 0.13, 1.86, -z, new THREE.Path()))];
    this.put("top", flat(plate(BODY.w, BODY.d, 0.55, 0.3, { bevel: 0.07, holes, bevels: 6 })), cream, 0, -0.15, 0);
    // Shut line, trim, grille.
    const trim = std("#e6b978", 0.24, 1);
    this.put("top", new THREE.TorusGeometry(1.24, 0.028, 14, 160).rotateX(Math.PI / 2), trim, 0, 0.145, 0);
    const [c, g] = canvas(1024, 1024);
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 1024, 1024);
    g.globalCompositeOperation = "destination-out";
    const step = 27;
    for (let y = -20; y < 45; y++)
      for (let x = -20; x < 45; x++) {
        const px = 512 + (x - 12 + (y & 1) * 0.5) * step;
        const py = 512 + (y - 12) * step * 0.866;
        if (Math.hypot(px - 512, py - 512) > 480) continue;
        g.beginPath();
        g.arc(px, py, 8.6, 0, TAU);
        g.fill();
      }
    const mesh = colourTexture(c, 16);
    const grille = new THREE.SphereGeometry(4.2, 96, 24, 0, TAU, 0, Math.asin(1.23 / 4.2)).translate(0, -Math.sqrt(4.2 ** 2 - 1.23 ** 2), 0);
    const [p, uv] = [grille.attributes.position, grille.attributes.uv];
    for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / 2.46, 0.5 - p.getZ(i) / 2.46);
    const steel = std("#cdb9c6", 0.3, 1, { map: mesh, alphaTest: 0.5, side: THREE.DoubleSide, alphaToCoverage: true });
    this.put("top", grille, steel, 0, 0.0, 0);
    // The dial: what the song is doing, on a strip of glass.
    this.meter = new THREE.ShaderMaterial({
      vertexShader: PLAIN_VERT,
      fragmentShader: `varying vec2 vUv; uniform float uL; uniform vec3 uHot, uCool, uSun; void main(){ vec2 p = vUv; float k = p.y * 14.0; float i = floor(k); vec2 q = abs(vec2(p.x - 0.5, fract(k) - 0.5)); float seg = smoothstep(0.31, 0.29, q.x) * smoothstep(0.36, 0.3, q.y); float on = smoothstep(i / 14.0, i / 14.0 + 0.05, uL); vec3 c = mix(uCool, uSun, smoothstep(4.0, 9.0, i)); c = mix(c, uHot, step(10.5, i)); gl_FragColor = vec4(vec3(0.012, 0.008, 0.03) + c * seg * mix(0.045, 1.5, on), 1.0); }`,
      uniforms: { uL: { value: 0 }, uHot: { value: this.hot }, uCool: { value: new THREE.Color("#8fe6e0") }, uSun: { value: new THREE.Color("#ffcf8a") } },
    });
    this.put("top", flat(new THREE.PlaneGeometry(0.42, 1.7)), this.meter, -1.9, 0.06, 0);
    const pane = this.put("top", flat(plate(0.4, 1.68, 0.2, 0.05, { bevel: 0.015 })), std("#ffffff", 0.05, 0, { transparent: true, opacity: 0.1, envMapIntensity: 1.6 }), -1.9, 0.09, 0);
    pane.renderOrder = 60;
    [["#ff9b80", 0], ["#fbeede", 1], ["#a99bff", 2]].forEach(([colour, i]) => {
      const z = keys[i as number];
      this.put("top", cap(0.47, 0.31, 0.12, 0.3, 0.075, 0.028), std(colour as string, 0.4, 0, { bumpMap: this.grain, bumpScale: 0.12 }), 1.86, -0.02, z);
      const [kc, k] = canvas(128, 128);
      k.fillStyle = k.strokeStyle = "rgba(48,24,48,0.78)";
      k.lineJoin = "round";
      k.lineWidth = 10;
      const tri = (x: number) => {
        k.beginPath();
        k.moveTo(x, 36);
        k.lineTo(x + 46, 64);
        k.lineTo(x, 92);
        k.closePath();
        k.fill();
        k.stroke();
      };
      if (i === 0) tri(44);
      else if (i === 1) for (const x of [40, 72]) k.fillRect(x, 32, 17, 64);
      else for (const x of [22, 66]) tri(x);
      this.put("top", flat(new THREE.PlaneGeometry(0.17, 0.17)), new THREE.MeshBasicMaterial({ map: colourTexture(kc), transparent: true, depthWrite: false }), 1.86, 0.262, z).renderOrder = 5;
    });
    const [lc, l] = canvas(512, 96);
    l.fillStyle = "rgba(52,28,50,0.94)";
    l.font = "300 64px Archivo, sans-serif";
    l.fontStretch = "expanded";
    l.fillText("Pulsar", 8, 68);
    this.put("top", flat(new THREE.PlaneGeometry(1.28, 0.24)), new THREE.MeshBasicMaterial({ map: colourTexture(lc), transparent: true, depthWrite: false }), -1.3, 0.152, 1.47).renderOrder = 5;
    for (const x of [-1, 1]) for (const z of [-1, 1]) this.put("top", turned([[0.075, 0], [0.07, 0.012], [0.01, 0.018]], 20).rotateX(-Math.PI / 2), std("#b9b0b8", 0.3, 1), x * 2.2, 0.148, z * 1.46);
  }

  private wire(from: number, to: number, r: number, paths: number[], body: THREE.ColorRepresentation, idle: number, off = 0): THREE.Mesh {
    const g = new THREE.InstancedBufferGeometry();
    const base = new THREE.PlaneGeometry(1, 1, 90, r > 0.02 ? 10 : 5);
    g.index = base.index;
    g.setAttribute("position", base.attributes.position);
    g.setAttribute("uv", base.attributes.uv);
    g.instanceCount = paths.length;
    g.setAttribute("aPath", new THREE.InstancedBufferAttribute(Float32Array.from(paths), 1));
    g.setAttribute("aOff", new THREE.InstancedBufferAttribute(Float32Array.from(paths.flatMap(() => [0, off, 0])), 3));
    const mat = new THREE.ShaderMaterial({
      vertexShader: WIRE_VERT,
      fragmentShader: WIRE_FRAG,
      side: THREE.DoubleSide,
      uniforms: { uPath: { value: this.path }, uFrom: { value: from }, uTo: { value: to }, uR: { value: r }, uLead: { value: r > 0.03 ? 1 : 0 }, uBody: { value: new THREE.Color(body) }, uHot: { value: this.hot }, uKey: { value: new THREE.Color("#ffeedd") }, uCool: { value: new THREE.Color() }, uLit: { value: 1 }, uIdle: { value: idle }, uSurge: { value: this.surges } },
    });
    this.wires.push(mat);
    const m = new THREE.Mesh(g, mat);
    m.frustumCulled = false;
    this.tilt.add(m);
    return m;
  }

  private leads() {
    const all = Array.from({ length: PATHS }, (_, i) => i);
    // From the battery to the board, copper, then glass fibre up through the layers, then the insulated leads home.
    this.wire(COPPER * 0.45, COPPER, 0.0055, all, "#8f86c8", 0.05);
    this.wire(COPPER, VIA, 0.013, all, "#8a4a2e", 0.02, -0.018);
    this.wire(VIA, CORE - 0.02, 0.0055, all, "#8f86c8", 0.05);
    this.wire(COIL, 1, 0.042, [0, 7], "#ff9378", 0);
    this.wire(COIL, 1, 0.042, [4, 11], "#8d80f5", 0);
  }

  private electrons(): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
    const per = this.o.light ? 90 : 150;
    const n = per * PATHS;
    const g = new THREE.BufferGeometry();
    const at = new Float32Array(n);
    const path = new Float32Array(n);
    const rnd = new Float32Array(n);
    const off = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      path[i] = i % PATHS;
      at[i] = (Math.floor(i / PATHS) + this.rnd() * 0.8) / per;
      rnd[i] = this.rnd();
      // On the lead's skin, all the way round it, since fourteen paths share four leads.
      const a = this.rnd() * TAU;
      off[i * 3] = Math.cos(a) * 0.052;
      off[i * 3 + 1] = Math.sin(a) * 0.052;
      off[i * 3 + 2] = Math.sin(a * 2) * 0.03;
    }
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute("aAt", new THREE.BufferAttribute(at, 1));
    g.setAttribute("aPath", new THREE.BufferAttribute(path, 1));
    g.setAttribute("aRnd", new THREE.BufferAttribute(rnd, 1));
    g.setAttribute("aOff", new THREE.BufferAttribute(off, 3));
    const p = new THREE.Points(
      g,
      new THREE.ShaderMaterial({ vertexShader: GRAIN_VERT, fragmentShader: GRAIN_FRAG, uniforms: { uPath: { value: this.path }, uFlow: { value: 0 }, uScale: { value: 1 }, uIdle: { value: 0.3 }, uSurge: { value: this.surges }, uHot: { value: this.hot }, uCoolHot: { value: this.glint } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    p.frustumCulled = false;
    p.renderOrder = 50;
    p.onBeforeRender = (r, _s, cam) => {
      const t = r.getRenderTarget();
      p.material.uniforms.uScale.value = ((t ? t.height : r.domElement.height) * 2) / (2 * Math.tan((((cam as THREE.PerspectiveCamera).fov ?? 26) * Math.PI) / 360));
    };
    this.tilt.add(p);
    if (!this.o.light) {
      const far = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: GRAIN_VERT, fragmentShader: GRAIN_FAR, uniforms: p.material.uniforms, transparent: true, colorWrite: false }));
      far.frustumCulled = false;
      far.renderOrder = 60;
      this.tilt.add(far);
    }
    return p;
  }

  private waves() {
    const g = new THREE.PlaneGeometry(1, 1, this.o.light ? 160 : 288, this.o.light ? 70 : 130);
    this.horn = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({ vertexShader: HORN_VERT, fragmentShader: HORN_FRAG, uniforms: { uPast: { value: this.pastMap }, uAt: { value: 0 }, uRound: { value: 0 }, uHot: { value: this.hot }, uSun: { value: new THREE.Color() }, uCool: { value: new THREE.Color() } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })
    );
    this.horn.frustumCulled = false;
    this.horn.renderOrder = 55;
    this.horn.position.y = 0.16;
    this.layer.top.add(this.horn);
  }

  // ── What moves it ───────────────────────────────────────────

  paint(l: Look) {
    for (const { mat, of } of this.dye) mat.color.copy(of(l));
    this.hot.copy(l.sun).lerp(new THREE.Color(1, 0.22, 0.08), 0.62);
    this.glint.copy(l.cool).lerp(new THREE.Color("#ffffff"), 0.15);
    this.core.material.uniforms.uCool.value.copy(l.cool);
    this.core.material.uniforms.uSun.value.copy(l.sun);
    this.horn.material.uniforms.uCool.value.copy(l.cool);
    this.horn.material.uniforms.uSun.value.copy(l.sun);
    this.lamp.color.copy(this.hot).lerp(l.sun, 0.4);
    for (const w of this.wires) w.uniforms.uCool.value.copy(l.cool);
  }

  view(aspect: number): View {
    const o = smooth(this.open);
    const tall = aspect < 0.85;
    return {
      at: [0.1, mix(0.14, 0.2, o), 0],
      yaw: 0.5,
      pitch: mix(0.5, 0.2, o),
      high: mix(3, 5.6, o),
      wide: mix(3.3, tall ? 3.45 : 4.2, o),
      fov: 24,
      yaws: 1.5,
      pitches: [-0.3, 0.55],
      sky: [-0.42, 0.5, 0.72],
      place: [0, 0.8, 1, 0.35],
      lens: { on: [0.4, 0.6, 1.2], wide: 0.0028 },
    };
  }

  /** Lift the lid, or shut it. */
  tap() {
    this.wantOpen = !this.wantOpen;
  }
  setOpen(v: number) {
    this.open = v;
    this.wantOpen = v > 0.5;
  }

  step(f: Feed) {
    const { moment: m, score, at, dt } = f;
    this.clock += dt;
    // Filmed, it is shut at the join, so a loop of it opens every time round.
    if (f.film) this.open = clamp(Math.min((f.at - 0.8) / 1.9, (23.1 - f.at) / 1.6));
    // A breath before it opens, so you see what it is first.
    else if (this.clock > 1.1) this.open = clamp(this.open + (this.wantOpen ? dt / 1.9 : -dt / 1.5));

    // Each kick is on its way for CLIMB seconds, then goes back down the leads.
    const hits = f.hits(-1.4, CLIMB);
    for (let i = 0; i < SURGES; i++) {
      const h = hits[hits.length - 1 - i];
      if (!h) {
        this.surges[i].set(-9, 0);
        continue;
      }
      // From the board to the coil at one speed, and home at another.
      const left = h.t;
      const s = left >= 0 ? COIL * (1 - left / CLIMB) : COIL + ((1 - COIL) * -left) / 1.4;
      this.surges[i].set(s, h.strength * (left >= 0 ? 1 : Math.exp(left * 1.3)) * smooth(s * 26) * smooth((1 - s) * 12));
    }
    this.grains.material.uniforms.uFlow.value = (f.round * 9) % 1;
    this.grains.material.uniforms.uIdle.value = 0.16 + 0.24 * m.level;

    // The speaker is pushed as the drum lands, and the air with it.
    if (m.kick > 0) {
      this.push.hit(m.kick * 0.11);
      this.hop.hit(m.kick * 0.055);
    }
    this.push.step(dt);
    this.hop.step(dt);
    const buzz = Math.sin(f.time * 190) * m.mid * 0.004 * (dt ? 1 : 0);
    this.cone.position.y = this.push.x + buzz;
    if (hits.some((h) => Math.abs(h.t - CLIMB * (1 - CORE / COIL)) <= dt / 2 + 1e-4)) this.coreHit.hit(0.6);
    this.coreHit.step(dt);
    const u = this.core.material.uniforms;
    u.uGlow.value = clamp(0.12 + m.level * 0.25 + Math.max(0, this.coreHit.x) * 1.1, 0, 1.6);
    u.uRound.value = f.round;
    this.core.scale.setScalar(1 + this.coreHit.x * 0.12);
    this.lamp.intensity = 2.4 + 9 * u.uGlow.value;
    this.halo.rotation.z = f.round * TAU * 6;
    this.halo.rotation.x = -Math.PI / 2 + 0.3 + Math.sin(f.round * TAU * 3) * 0.06;
    this.meter.uniforms.uL.value = damp(this.meter.uniforms.uL.value, m.level * 0.96, m.level > this.meter.uniforms.uL.value ? 40 : 7, dt);

    this.think(f);
    this.pour(f);
    this.tilt.rotation.y = Math.sin(f.round * TAU) * 0.05;
    this.tilt.position.y = Math.sin(f.round * TAU * 2 + 1) * 0.05;
    this.lay();
    for (const [name, o] of this.marks) o.userData.show = name === "Music" ? smooth(this.open * 1.2) : smooth((this.open - 0.6) * 2.6);
  }

  /** The three layers that stand for each other: switches, the numbers they hold, the sound those are. */
  private think(f: Feed) {
    const { score, at, dt, moment: m } = f;
    // Switches change eight times a second, or thereabouts, on the song's own grid.
    const tick = Math.floor(at * 8 + 1e-6);
    let glow = 0;
    for (const s of this.surges) glow = Math.max(glow, s.y * Math.exp(-(((s.x - 0.36) * 16) ** 2)));
    for (let i = 0; i < 144; i++) {
      const x = i % 12;
      const y = Math.floor(i / 12);
      const n = Math.sin(((tick + ((x * 7 + y * 3) % 4)) % 192) * 12.9898 + i * 78.233) * 43758.5453;
      const on = n - Math.floor(n) < 0.16 + m.level * 0.5 ? 1 : 0;
      this.lit[i] = damp(this.lit[i], on, 16, dt);
      const k = this.lit[i];
      this.m.makeTranslation((x - 5.5) * 0.165, 0.035 + k * 0.05, (y - 5.5) * 0.165);
      this.gates.setMatrixAt(i, this.m);
      this.c.setRGB(0.09, 0.07, 0.17).lerp(new THREE.Color().copy(this.hot).multiplyScalar(0.95 + glow * 2.6).addScalar(0.18), k * (0.62 + glow * 0.38));
      this.gates.setColorAt(i, this.c);
    }
    this.gates.instanceMatrix.needsUpdate = true;
    if (this.gates.instanceColor) this.gates.instanceColor.needsUpdate = true;

    // Nine lines of twelve: how loud the song was, four times a second, written in twos.
    const rate = 4;
    const line = Math.floor(at * rate);
    const read = (v: Float32Array | undefined, t: number) => {
      if (!v || !score) return 0;
      const n = v.length;
      const i = Math.round(t / STEP);
      return v[((i % n) + n) % n];
    };
    for (let r = 0; r < 10; r++) {
      const t = (line - r + 1) / rate;
      const v = Math.round(clamp(read(score?.level, t) * 0.7 + read(score?.mid, t) * 0.29) * 4095);
      for (let b = 0; b < 12; b++) this.bits[r * 12 + b] = (v >> (11 - b)) & 1 ? 255 : 0;
    }
    this.bitMap.needsUpdate = true;
    this.digits.uniforms.uRoll.value = 1 - (at * rate - line);
    this.digits.uniforms.uFresh.value = 0.55 + m.level * 0.45;

    // And the sound: bass in front, voice in the middle, air behind; now is at the centre.
    const rows = [score?.high, score?.level, score?.bass];
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const gap = 0.06;
    const shift = (at / gap) % 1;
    for (let i = 0; i < 81; i++) {
      const row = Math.floor(i / 27);
      const k = (i % 27) - 13 - shift + 0.5;
      const t = at + (k + 0) * gap;
      const v = read(rows[row], t);
      const end = smooth((13.2 - Math.abs(k)) / 2.2);
      const near = Math.exp(-k * k * 0.5);
      const h = (0.03 + v * (row === 1 ? 0.62 : 0.4)) * (0.35 + 0.65 * end);
      p.set(k * 0.062, 0, (row - 1) * 0.42);
      s.set(0.026, h / 2, 0.026);
      this.blades.setMatrixAt(i, this.m.compose(p, q, s));
      this.c.set(row === 0 ? "#a99bff" : row === 1 ? "#fbeede" : "#ff9d83").multiplyScalar((0.55 + near * 1.5 * (0.4 + v)) * (0.25 + 0.75 * end));
      this.blades.setColorAt(i, this.c);
    }
    this.blades.instanceMatrix.needsUpdate = true;
    if (this.blades.instanceColor) this.blades.instanceColor.needsUpdate = true;
  }

  /** What the horn is made of: the last few seconds, every fortieth of one. Read back from the song each time, so nothing has to be kept. */
  private pour({ score: s, at, round, moment: m }: Feed) {
    const u = this.horn.material.uniforms;
    u.uAt.value = at;
    u.uRound.value = round;
    if (!s || !m.running && !s.frames) return;
    const n = s.frames;
    for (let i = 0; i < PAST; i++) {
      const x = (at - (i / (PAST - 1)) * LASTS) / STEP;
      // Before the song there was nothing; a round one was always going.
      const was = s.duration === ROUND || x >= 0;
      const f0 = ((Math.floor(x) % n) + n) % n;
      const f1 = (f0 + 1) % n;
      const k = x - Math.floor(x);
      for (let b = 0; b < 8; b++) {
        const v = (f: number) => (s.bands[(f * BANDS) + b * 3] + s.bands[f * BANDS + b * 3 + 1] + s.bands[f * BANDS + b * 3 + 2]) / 765;
        this.past[(b < 4 ? i : PAST + i) * 4 + (b % 4)] = was ? v(f0) + (v(f1) - v(f0)) * k : 0;
      }
      const o = (PAST * 2 + i) * 4;
      this.past[o] = was ? s.level[f0] + (s.level[f1] - s.level[f0]) * k : 0;
      let hit = 0;
      for (const h of s.kicks) {
        let d = x * STEP - h.t;
        if (s.duration === ROUND) d -= Math.round(d / ROUND) * ROUND;
        if (d > -0.09 && d < 0.3) hit = Math.max(hit, h.strength * Math.exp(-((d / (d < 0 ? 0.03 : 0.09)) ** 2)));
      }
      this.past[o + 1] = was ? hit : 0;
    }
    this.pastMap.needsUpdate = true;
  }

  dispose() {
    scrap(this.group);
    this.grain.dispose();
    this.path.dispose();
    this.pastMap.dispose();
    this.bitMap.dispose();
  }
}
