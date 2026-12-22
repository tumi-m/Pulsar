/** What the four scenes in the listening room share: one sky, one light, one sense of time. */
import * as THREE from "three";
import type { Hit, Score } from "@/lib/beat/analyse";
import type { Moment } from "@/lib/beat/ear";
import type { SkyColours } from "@/lib/orbit";

/** Seconds the slow things take to come round. Everything unhurried turns a whole number of times in it, so a film of it can loop. */
export const ROUND = 24;

export interface Feed {
  moment: Moment;
  /** The whole song, if it has been worked out. */
  score: Score | null;
  /** Seconds into the song; or, with nothing on, seconds since the room opened. */
  at: number;
  dt: number;
  time: number;
  /** 0 to 1 through ROUND. */
  round: number;
  /** Being filmed for a loop. */
  film?: boolean;
  /** Strikes from `from` to `to` seconds from now, soonest last. */
  hits(from: number, to: number): readonly Hit[];
}

/** Where the camera sits for a scene, on the end of an arm. */
export interface View {
  at: [number, number, number];
  /** Radians round and up. */
  yaw: number;
  pitch: number;
  /** Half the height, and half the width, that must be in frame at the target. */
  high: number;
  wide: number;
  fov: number;
  /** How far a hand can turn it, each way. */
  yaws: number;
  pitches: [number, number];
  /** The sky behind it: where the horizon is (-1 the foot of the frame, 1 the top), how lit, and how bright over all. */
  sky: [number, number, number];
  /** Which evening it is: where in the clouds, how many of them, how many stars, and whether the galaxy is up. */
  place: [number, number, number, number];
  /** What is sharp, and how fast sharpness goes: a far-off point as a share of the height of the picture. */
  lens?: { on: [number, number, number]; wide: number };
}

export interface Act {
  readonly group: THREE.Group;
  /** `aspect` is wide over high. */
  view(aspect: number): View;
  step(f: Feed): void;
  /** A hand across the glass, in radians. Returns true if the scene took it and the camera should stay. */
  drag?(dx: number, dy: number): boolean;
  /** Something was tapped, at this ray. */
  tap?(ray: THREE.Raycaster): void;
  paint(look: Look): void;
  /** Where the words on the page point to, by name. */
  readonly marks?: ReadonlyMap<string, THREE.Object3D>;
  dispose(): void;
}

export interface Look {
  top: THREE.Color;
  mid: THREE.Color;
  low: THREE.Color;
  sun: THREE.Color;
  cool: THREE.Color;
}
export const lookOf = (s: SkyColours): Look => ({
  top: new THREE.Color(s.top),
  mid: new THREE.Color(s.mid),
  low: new THREE.Color(s.low),
  sun: new THREE.Color(s.sun),
  cool: new THREE.Color(s.cool),
});

export const TAU = Math.PI * 2;
export const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const smooth = (t: number) => {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
};
export const damp = (from: number, to: number, rate: number, dt: number) => to + (from - to) * Math.exp(-rate * dt);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** The same numbers every time. */
export function sequence(seed: number): () => number {
  let s = seed * 2654435761;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const NOISE = /* glsl */ `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n21(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; mat2 m = mat2(0.8,-0.6,0.6,0.8); for (int i = 0; i < 5; i++){ s += a * n21(p); p = m * p * 2.03 + 11.7; a *= 0.5; } return s; }
`;

/** The same room as `reflections`, asked one direction at a time: for things that shade themselves. `rough` 0 to 1. */
export const DUSK = /* glsl */ `
uniform vec3 uTop, uMid, uLow, uSun, uCool;
float pane(vec3 p, vec3 n, vec3 u, vec2 size, float soft){ vec3 v = normalize(cross(n, u)); float z = dot(p, n); if (z <= 0.0) return 0.0;
  vec2 q = abs(vec2(dot(p, normalize(cross(v, n))), dot(p, v)) / z) - size; return smoothstep(soft, -soft, max(q.x, q.y)); }
vec3 dusk(vec3 r, float rough){
  float y = r.y; vec3 k = mix(uMid, uTop, smoothstep(0.05, 0.9, y)); k = mix(uLow, k, smoothstep(-0.12 - rough * 0.2, 0.42 + rough * 0.2, y));
  k = mix(k, uTop * 0.45, smoothstep(0.0, -0.7, y)); k *= 0.9;
  float s = 0.1 + rough * 0.6; float dim = 1.0 / (1.0 + rough * 2.5);
  k += uSun * 3.4 * dim * pow(max(dot(r, normalize(vec3(0.35, 0.1, -1.0))), 0.0), mix(14.0, 4.0, rough));
  k += vec3(1.0, 0.96, 0.92) * 5.0 * dim * pane(r, normalize(vec3(-0.35, 1.0, 0.25)), vec3(1, 0, 0), vec2(0.75, 0.24), s);
  k += uCool * 3.0 * dim * pane(r, normalize(vec3(-1.0, 0.22, 0.35)), vec3(0, 1, 0), vec2(0.5, 0.28), s + 0.15);
  k += mix(uSun, uLow, 0.4) * 2.6 * dim * pane(r, normalize(vec3(1.0, 0.12, 0.2)), vec3(0, 1, 0), vec2(0.42, 0.3), s + 0.15);
  return k; }
`;
export const duskUniforms = (): Record<"uTop" | "uMid" | "uLow" | "uSun" | "uCool", { value: THREE.Color }> => ({ uTop: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uLow: { value: new THREE.Color() }, uSun: { value: new THREE.Color() }, uCool: { value: new THREE.Color() } });
export function paintDusk(u: Record<string, THREE.IUniform>, l: Look) {
  u.uTop.value.copy(l.top);
  u.uMid.value.copy(l.mid);
  u.uLow.value.copy(l.low);
  u.uSun.value.copy(l.sun);
  u.uCool.value.copy(l.cool);
}

/** The sky, behind everything: dark overhead, a lit horizon, cloud drifting through it. */
export class Sky {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = vec4(position.xy, 1.0, 1.0); }`,
        fragmentShader: `varying vec2 vP; uniform vec3 uTop, uMid, uLow, uSun, uCool; uniform float uAspect, uRound, uLine, uGlow, uFlare, uGlowAll; uniform vec2 uLook; uniform vec4 uPlace;
${NOISE}
// One size of star: a few to a patch of sky, most of them faint, and each its own colour.
vec3 stars(vec2 p, float cell, float some, float size, float a){
  vec2 g = p * cell, id = floor(g), o = vec2(h21(id + uPlace.x), h21(id + 7.7)) - 0.5; float r = length(fract(g) - 0.5 - o * 0.7) / cell;
  float has = step(1.0 - some, h21(id + 3.3)), big = pow(h21(id + 9.1), 9.0), hue = h21(id + 5.5); float s = size * (0.5 + big);
  float core = smoothstep(s, s * 0.25, r) * (0.22 + big * 2.4), air = big * 0.2 * exp(-r / (s * 1.7)) * smoothstep(0.3, 0.1, r * cell);
  return mix(mix(vec3(1.0, 0.8, 0.66), vec3(1.0, 0.97, 0.92), smoothstep(0.0, 0.3, hue)), vec3(0.72, 0.8, 1.0), smoothstep(0.6, 1.0, hue)) * has * (core + air) * (0.75 + 0.25 * sin(a * (3.0 + floor(hue * 9.0)) + hue * 40.0)); }
void main(){
  vec2 p = vec2(vP.x * uAspect, vP.y) + uLook; float y = p.y - uLine, a = uRound * 6.28318; vec2 s = vec2(uPlace.x, uPlace.x * 0.37);
  // Drifts on a circle, so it comes back to where it was.
  vec2 d = vec2(cos(a), sin(a)) * 0.35;
  float c = fbm(p * vec2(0.8, 1.25) + d + s + 3.1);
  vec3 k = mix(uMid, uTop, smoothstep(0.05, 1.25, y));
  k = mix(uLow, k, smoothstep(-0.02, 0.62, y + (c - 0.5) * 0.35));
  float band = exp(-pow(y * 3.2, 2.0)) * exp(-pow(p.x * 0.55, 2.0));
  k += uSun * band * uGlow * (0.55 + uFlare * 0.5);
  // The arm of a galaxy, where the night is deep enough for one.
  float along = dot(p, vec2(0.83, 0.56)) + 0.1, across = dot(p, vec2(-0.56, 0.83)) - 0.12 + (c - 0.5) * 0.5; float arm = exp(-across * across * 5.0) * uPlace.w;
  float lane = fbm(vec2(along * 2.2, across * 4.4) + s + 20.0); arm *= smoothstep(0.24, 0.72, lane) * (1.0 - 0.75 * exp(-pow((across + (lane - 0.5) * 0.35) * 7.0, 2.0)));
  k += (mix(uCool, uLow, smoothstep(-0.6, 0.9, along + (lane - 0.5))) * 0.34 + uSun * 0.05) * arm;
  float high = smoothstep(0.05, 0.75, y); vec3 st = stars(p, 9.0, 0.3 * uPlace.z, 0.0062, a) + stars(p + 3.7, 23.0, (0.16 + arm * 0.4) * uPlace.z, 0.0028, a);
  k += st * high;
  // Cloud: banks with the light under them, so the lower edge is the bright one.
  vec2 q = p * vec2(0.95, 2.3) - d * 1.2 + s * 1.3; float c2 = fbm(q + c * 1.5), lift = fbm(q + vec2(0.0, 0.2) + c * 1.5);
  float bank = smoothstep(0.47, 0.8, c2) * uPlace.y * smoothstep(1.25, 0.15, y); float edge = clamp((c2 - lift) * 3.2 + 0.32, 0.0, 1.0);
  vec3 lit = mix(uCool * 0.42 + uMid * 0.3, mix(uLow, uSun, 0.35) * 0.95, smoothstep(0.75, 0.05, y)); vec3 shade = mix(uMid, uTop, 0.45) * 0.8;
  k = mix(k, mix(shade, lit, edge), bank * (y > 0.0 ? 0.72 : 0.0) * smoothstep(0.0, 0.14, y));
  // Under the horizon, a sea of it, lying down: the farther the finer, tops catching what light there is.
  float under = smoothstep(0.03, -0.05, y + (c - 0.5) * 0.05); if (under > 0.0) {
    float z = 0.34 / (max(-y, 0.0) + 0.09); vec2 f = vec2(p.x * z * 1.15, z * 2.1) + d * 0.8 + s; float h = fbm(f), h2 = fbm(f + vec2(0.05, 0.24));
    float top = clamp((h2 - h) * 3.4 + 0.42, 0.0, 1.0) * smoothstep(0.28, 0.66, h); float far = exp(y * 2.6);
    vec3 deep = mix(uTop * 0.55, mix(uMid, uLow, 0.45), far * 0.8); vec3 sea = mix(deep, mix(mix(uCool, uLow, 0.45) * 0.55, mix(uLow, uSun, 0.4), far), top * (0.3 + 0.7 * far));
    k = mix(k, sea, under); }
  gl_FragColor = vec4(k * uGlowAll, 1.0);
  // Nothing, on the way to a finish; the last step, straight on to a screen.
  #include <colorspace_fragment>
}`,
        uniforms: {
          uTop: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uLow: { value: new THREE.Color() }, uSun: { value: new THREE.Color() }, uCool: { value: new THREE.Color() },
          uAspect: { value: 1 }, uRound: { value: 0 }, uLine: { value: -0.35 }, uGlow: { value: 0.6 }, uFlare: { value: 0 }, uLook: { value: new THREE.Vector2() }, uGlowAll: { value: 1 }, uPlace: { value: new THREE.Vector4(0, 1, 1, 0) },
        },
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
  }

  paint(l: Look) {
    const u = this.mesh.material.uniforms;
    u.uTop.value.copy(l.top);
    u.uMid.value.copy(l.mid);
    u.uLow.value.copy(l.low);
    u.uSun.value.copy(l.sun);
    u.uCool.value.copy(l.cool);
  }
}

/** The room as shiny things see it: the same dusk, a soft window overhead, a coloured gel each side. */
export function reflections(renderer: THREE.WebGLRenderer, l: Look): THREE.Texture {
  const room = new THREE.Scene();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(20, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `varying vec3 vP; uniform vec3 a,b,c,s,d;
float box(vec3 p, vec3 n, vec3 u, vec2 half_, float soft){ vec3 v = normalize(cross(n, u)); float z = dot(p, n); if (z <= 0.0) return 0.0; vec2 q = abs(vec2(dot(p, normalize(cross(v, n))), dot(p, v)) / z) - half_; return smoothstep(soft, 0.0, max(q.x, q.y)); }
void main(){
  float y = vP.y; vec3 k = mix(b, a, smoothstep(0.05, 0.9, y)); k = mix(c, k, smoothstep(-0.12, 0.42, y));
  k = mix(k, a * 0.45, smoothstep(0.0, -0.7, y)); k *= 0.9;
  k += s * 3.4 * pow(max(dot(vP, normalize(vec3(0.35,0.1,-1.0))),0.0), 10.0);
  // A long window overhead: the edge on every edge.
  k += vec3(1.0,0.96,0.92) * 5.5 * box(vP, normalize(vec3(-0.35,1.0,0.25)), vec3(1,0,0), vec2(0.75,0.24), 0.12);
  // Gels: lilac low on the left, warm low on the right.
  k += d * 3.0 * box(vP, normalize(vec3(-1.0,0.22,0.35)), vec3(0,1,0), vec2(0.5,0.28), 0.3);
  k += mix(s, c, 0.4) * 2.6 * box(vP, normalize(vec3(1.0,0.12,0.2)), vec3(0,1,0), vec2(0.42,0.3), 0.3);
  k += vec3(0.95,0.95,1.0) * 0.8 * smoothstep(0.6,0.95,dot(vP, normalize(vec3(0.2,0.35,1.0))));
  gl_FragColor = vec4(k, 1.0); }`,
      uniforms: { a: { value: l.top }, b: { value: l.mid }, c: { value: l.low }, s: { value: l.sun }, d: { value: l.cool } },
    })
  );
  room.add(dome);
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromScene(room, 0.015).texture;
  pm.dispose();
  dome.geometry.dispose();
  (dome.material as THREE.Material).dispose();
  return env;
}

/** Frees everything hung on a group. */
export function scrap(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
      const u = (mat as THREE.ShaderMaterial).uniforms;
      if (u) for (const v of Object.values(u)) if (v.value instanceof THREE.Texture) v.value.dispose();
      mat.dispose();
    }
  });
}
