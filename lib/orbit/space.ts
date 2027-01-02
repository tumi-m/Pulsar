/**
 * The space behind Clips: one record after another hanging in weather made of
 * their own covers. Swiping moves you down through it, so the one you leave
 * tips away overhead while the next comes up to meet you.
 *
 * It is one canvas behind the whole feed rather than one per clip. The page
 * tells it where the feed has been scrolled to, in clips, and what is playing;
 * it keeps only the few things near enough to be seen.
 */
import * as THREE from "three";
import { canvas, colourTexture, plain } from "./textures";
import { sleeveFor } from "@/lib/sleeve";
import type { Moment } from "@/lib/beat/ear";
import { Spring } from "@/lib/beat/spring";
import { buildSleeve, buildTape, SMALL, type Drifter } from "./things";
import { discGeometry, vinylMaterial } from "./vinyl";
import type { SkyColours } from "./index";
import { handheld } from "./page";

/** What hangs at one stop of the feed. */
export interface Stop {
  key: string;
  kind: "record" | "tape" | "pair" | "secret";
  /** For a pair, the one that plays first. */
  a: Drifter;
  b?: Drifter;
}

const damp = (from: number, to: number, rate: number, dt: number) => to + (from - to) * Math.exp(-rate * dt);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smooth = (t: number) => t * t * (3 - 2 * t);

// ── Weather ──────────────────────────────────────────────────────

interface Mood {
  tex: THREE.DataTexture;
  /** Its brightest colour, its ground, and the one that isn't either. */
  sun: THREE.Color;
  low: THREE.Color;
  cool: THREE.Color;
}

/** A cover seen through fog: its colours, where they are, and nothing else. */
function moodOf(px: Uint8ClampedArray | null, spare: readonly string[]): Mood {
  const n = SMALL * SMALL;
  let f = new Float32Array(n * 3);
  if (px) for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) f[i * 3 + k] = px[i * 4 + k] / 255;
  else {
    const c = spare.map((h) => new THREE.Color(h).convertLinearToSRGB().toArray());
    for (let i = 0; i < n; i++) {
      const x = i % SMALL;
      const y = Math.floor(i / SMALL);
      const at = Math.sin(x * 0.17 + y * 0.09) + Math.sin(y * 0.21 - x * 0.06) + 2;
      const j = Math.min(c.length - 2, Math.floor((at / 4) * (c.length - 1)));
      const t = (at / 4) * (c.length - 1) - j;
      for (let k = 0; k < 3; k++) f[i * 3 + k] = c[j][k] * (1 - t) + c[j + 1][k] * t;
    }
  }
  // The colours, before the fog: a light one, a ground, and the furthest from the ground.
  const hsl = { h: 0, s: 0, l: 0 };
  const c = new THREE.Color();
  const sum = [0, 0, 0];
  let best = -1;
  let second = -1;
  const sun = new THREE.Color("#ffd9bd");
  const cool = new THREE.Color("#a99bff");
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) sum[k] += f[i * 3 + k] / n;
  for (let i = 0; i < n; i += 3) {
    c.setRGB(f[i * 3], f[i * 3 + 1], f[i * 3 + 2]).getHSL(hsl);
    const s = hsl.s * (1 - Math.abs(hsl.l - 0.62) * 1.6);
    if (s > best) {
      best = s;
      sun.setHSL(hsl.h, Math.min(0.95, hsl.s * 1.1), Math.max(0.68, hsl.l), THREE.SRGBColorSpace);
    }
    const d = Math.hypot(f[i * 3] - sum[0], f[i * 3 + 1] - sum[1], f[i * 3 + 2] - sum[2]) * (0.3 + hsl.s);
    if (d > second) {
      second = d;
      cool.setHSL(hsl.h, Math.min(0.9, hsl.s), Math.max(0.6, hsl.l), THREE.SRGBColorSpace);
    }
  }
  const low = new THREE.Color().setRGB(sum[0], sum[1], sum[2], THREE.SRGBColorSpace);
  low.getHSL(hsl, THREE.SRGBColorSpace);
  low.setHSL(hsl.h, Math.min(0.9, hsl.s * 1.5), clamp(hsl.l, 0.34, 0.6), THREE.SRGBColorSpace);

  // The fog. Three passes of a box are as good as a Gaussian.
  const R = 4;
  for (let pass = 0; pass < 3; pass++)
    for (const [along, across] of [[1, SMALL], [SMALL, 1]]) {
      const out = new Float32Array(n * 3);
      for (let line = 0; line < SMALL; line++)
        for (let at = 0; at < SMALL; at++)
          for (let k = 0; k < 3; k++) {
            let v = 0;
            for (let o = -R; o <= R; o++) v += f[(line * across + clamp(at + o, 0, SMALL - 1) * along) * 3 + k];
            out[(line * across + at * along) * 3 + k] = v / (R * 2 + 1);
          }
      f = out;
    }
  // It is always the same evening: a cover with little colour of its own takes
  // the dusk's, so grey card never makes grey weather.
  const [deep, rose, peach] = ["#2c1d62", "#b0588f", "#ffb999"].map((h) => new THREE.Color(h).convertLinearToSRGB().toArray());
  for (let i = 0; i < n; i++) {
    const p = i * 3;
    const l = f[p] * 0.3 + f[p + 1] * 0.59 + f[p + 2] * 0.11;
    const chroma = Math.max(f[p], f[p + 1], f[p + 2]) - Math.min(f[p], f[p + 1], f[p + 2]);
    const w = clamp(1.05 - chroma / 0.3, 0.26, 0.94);
    const t = clamp(l * 2.1, 0, 2);
    for (let k = 0; k < 3; k++) {
      const dusk = t < 1 ? deep[k] + (rose[k] - deep[k]) * t : rose[k] + (peach[k] - rose[k]) * (t - 1);
      f[p + k] += (dusk - f[p + k]) * w;
    }
  }
  const data = new Uint16Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) data[i * 4 + k] = THREE.DataUtils.toHalfFloat(f[i * 3 + k]);
    data[i * 4 + 3] = THREE.DataUtils.toHalfFloat(1);
  }
  const tex = new THREE.DataTexture(data, SMALL, SMALL, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.MirroredRepeatWrapping;
  tex.needsUpdate = true;
  return { tex, sun, low, cool };
}

/**
 * The weather itself. It is fog: nothing in it is smaller than a thumb, so it is
 * worked out for one pixel in many and stretched, and nobody can tell. At the
 * screen's own size it was most of what a phone had to do.
 */
const FOG_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uA;
uniform sampler2D uB;
uniform float uMix;
uniform float uTime;
uniform float uPos;
uniform float uAspect;
uniform vec3 uNight;
uniform vec3 uMid;
uniform vec3 uLow;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return noise(p) * 0.55 + noise(p * 2.1 + 7.3) * 0.28 + noise(p * 4.3 + 19.1) * 0.17; }
vec3 soft(sampler2D t, vec2 uv) {
  // Smooth between texels, so the fog has no facets.
  vec2 s = uv * ${SMALL}.0 - 0.5;
  vec2 i = floor(s), f = fract(s);
  f = f * f * (3.0 - 2.0 * f);
  return texture2D(t, (i + f + 0.5) / ${SMALL}.0).rgb;
}
vec3 weather(sampler2D t, vec2 p, float w) {
  vec2 flow = vec2(fbm(p * 0.9 + vec2(uTime * 0.021, 3.0)), fbm(p * 0.9 + vec2(8.0, uTime * 0.017)));
  vec2 q = p * 0.42 + 0.5 + (flow - 0.5) * 1.15;
  vec3 c = soft(t, q);
  float a = 0.6 + uTime * 0.02;
  vec2 r = mat2(cos(a), -sin(a), sin(a), cos(a)) * p * 0.3 + 0.5 + (flow.yx - 0.5) * 0.8;
  c = mix(c, soft(t, r), 0.42);
  // Bring the colour up without touching how light it is.
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = max(vec3(0.0), l + (c - l) * 1.5);
  // Thick where the noise is, thin where the night shows through.
  float cloud = fbm(p * 1.35 + flow * 1.1 + vec2(0.0, w * 1.6 - uTime * 0.012));
  float dens = smoothstep(0.24, 0.78, cloud);
  // White sleeves make a lit fog, not a white page: the words are over it.
  c = c / (1.0 + max(0.0, l - 0.36) * 1.3);
  // Every cover's weather blows through the same evening: dusk low down, and
  // its colours on the clouds.
  float dusk = smoothstep(0.75, -0.75, p.y);
  vec3 air = mix(uNight, uMid, 0.18 + 0.5 * dusk);
  float veil = fbm(p * 0.8 - flow * 0.7 + 31.0);
  air = mix(air, uLow, smoothstep(0.42, 0.9, veil) * (0.18 + 0.34 * dusk));
  return mix(air * (0.8 + 0.5 * c), mix(c, uLow, 0.1), 0.14 + 0.74 * dens);
}
void main() {
  vec2 p = vec2((vUv.x - 0.5) * uAspect, vUv.y - 0.5) * 2.0;
  float k = smoothstep(0.0, 1.0, clamp(uMix + (vUv.y - 0.5) * -0.5 * (1.0 - abs(uMix * 2.0 - 1.0)), 0.0, 1.0));
  // Between two covers it is both their weathers; otherwise only the one is worked out.
  vec3 c = k < 0.999 ? weather(uA, p, uPos) : vec3(0.0);
  if (k > 0.001) c = mix(c, weather(uB, p, uPos), k);
  gl_FragColor = vec4(c, 1.0);
}`;
/** …and what is in front of it, as sharp as the screen is. */
const SKY_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uFog;
uniform float uTime;
uniform float uLevel;
uniform float uPos;
uniform float uAspect;
uniform vec2 uHeart;
uniform vec3 uNight;
uniform float uWide;
uniform float uLift;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main() {
  vec2 p = vec2((vUv.x - 0.5) * uAspect, vUv.y - 0.5) * 2.0;
  vec3 c = texture2D(uFog, vUv).rgb;
  // The light behind the record.
  vec2 h = p - uHeart;
  float halo = exp(-dot(h, h) * 1.7);
  c *= 0.8 + halo * (0.5 + uLevel * 0.34);
  // Night at the top for the tabs, and at the foot for the words.
  float foot = smoothstep(-0.12, -0.92, p.y);
  float head = smoothstep(0.62, 1.04, p.y);
  float mid = 1.0 - smoothstep(0.55, 1.5, abs(p.x)) * uWide;
  c = mix(c, uNight * 0.86, foot * (0.5 + 0.26 * mid) + head * 0.42);
  c *= 1.0 - smoothstep(0.75, 2.4, length(p * vec2(0.8, 0.66))) * 0.45;
  // Stars, where it is dark enough to see them.
  vec2 g = p * 15.0 + vec2(0.0, -uPos * 3.2);
  vec2 id = floor(g);
  float s = hash(id);
  vec2 o = fract(g) - 0.5 - (vec2(hash(id + 3.1), hash(id + 9.7)) - 0.5) * 0.7;
  float star = step(0.93, s) * exp(-dot(o, o) * (130.0 + 420.0 * hash(id + 5.0))) * (0.6 + 0.4 * sin(uTime * (0.5 + s) + s * 90.0));
  float dark = 1.0 - smoothstep(0.16, 0.55, dot(c, vec3(0.333)));
  c += star * dark * vec3(1.0, 0.95, 0.9) * 0.85;
  // Grain: film, not noise. It also hides the steps in a slow gradient.
  float gr = hash(gl_FragCoord.xy + fract(uTime) * 0.0) - 0.5;
  c += gr * 0.028;
  // What the sheet of grain over the page does to the dark, where there is no sheet.
  c = mix(c, vec3(1.0, 0.96, 0.92), uLift);
  gl_FragColor = vec4(c, 1.0);
}`;
const FULL_VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const MOTE_VERT = /* glsl */ `
attribute float aS;
uniform float uTime; uniform float uPos; uniform float uScale; uniform float uLevel; uniform float uKick;
varying float vA;
void main() {
  vec3 p = position;
  // They pass at their own distance's rate, which is what makes it a space.
  p.y = mod(p.y + uPos * 9.0 + uTime * (0.05 + aS * 0.05) + 11.0, 22.0) - 11.0;
  p.x += sin(uTime * 0.2 + aS * 40.0) * 0.4;
  // A kick is a push of air: it moves what is near the record most.
  p.xy += normalize(p.xy + 0.001) * uKick * 0.8 * exp(-length(p.xy) * 0.22) * (0.5 + aS);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp((0.03 + aS * aS * 0.13) * uScale / -mv.z, 1.0, 22.0);
  vA = (0.25 + 0.6 * fract(aS * 31.0)) * (0.7 + uLevel * 0.6) * smoothstep(11.0, 8.0, abs(p.y));
}`;
const MOTE_FRAG = /* glsl */ `
precision mediump float; varying float vA; uniform vec3 uC;
void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = pow(max(0.0, 1.0 - d), 2.0) * vA; gl_FragColor = vec4(uC * a, a * 0.4); }`;

// ── Things ───────────────────────────────────────────────────────

/** The front of a shop's plain sleeve: card, a hole, a white label with nobody's name on it. */
function plainSleeve(size: number): HTMLCanvasElement {
  const [c, x] = canvas(size, size);
  const s = size / 512;
  const g = x.createLinearGradient(0, 0, size, size);
  g.addColorStop(0, "#f7ecdc");
  g.addColorStop(1, "#e4d3c0");
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  // Fibres in the card, and the ring a record wears into it.
  for (let i = 0; i < 1500; i++) {
    const a = Math.sin(i * 127.1) * 43758.5453;
    const b = Math.sin(i * 311.7) * 24634.6345;
    x.fillStyle = i % 3 ? "rgb(120 84 60 / 0.05)" : "rgb(255 255 255 / 0.16)";
    x.fillRect((a - Math.floor(a)) * size, (b - Math.floor(b)) * size, 5 * s, 1.1 * s);
  }
  x.strokeStyle = "rgb(120 84 60 / 0.13)";
  x.lineWidth = 7 * s;
  x.beginPath();
  x.arc(size / 2, size / 2, 236 * s, 0, 7);
  x.stroke();
  // Through the hole: wax, then the label.
  const mid = size / 2;
  x.fillStyle = "#130c24";
  x.beginPath();
  x.arc(mid, mid, 122 * s, 0, 7);
  x.fill();
  x.strokeStyle = "rgb(255 255 255 / 0.1)";
  x.lineWidth = 1 * s;
  for (let r = 104; r < 121; r += 3) {
    x.beginPath();
    x.arc(mid, mid, r * s, 0, 7);
    x.stroke();
  }
  x.fillStyle = "#fffaf1";
  x.beginPath();
  x.arc(mid, mid, 100 * s, 0, 7);
  x.fill();
  x.fillStyle = "#1c1238";
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.font = `340 ${132 * s}px ${getComputedStyle(document.body).fontFamily}`;
  x.fillText("?", mid, mid + 6 * s);
  const edge = x.createRadialGradient(mid, mid, 112 * s, mid, mid, 130 * s);
  edge.addColorStop(0, "rgb(0 0 0 / 0)");
  edge.addColorStop(0.62, "rgb(20 8 20 / 0.36)");
  edge.addColorStop(1, "rgb(0 0 0 / 0)");
  x.fillStyle = edge;
  x.fillRect(0, 0, size, size);
  return c;
}

interface Piece {
  who: Drifter;
  root: THREE.Group;
  /** Turns over to show its other side. */
  body: THREE.Group;
  disc: THREE.Mesh | null;
  wax: THREE.ShaderMaterial | null;
  label: THREE.Mesh | null;
  tape: THREE.Group | null;
  reels: THREE.Object3D[];
  out: number;
}
interface Hung {
  stop: Stop;
  at: number;
  root: THREE.Group;
  pieces: Piece[];
  mood: Mood[];
  /** 0 the first of a pair in front, 1 the second. */
  half: number;
  toHalf: number;
  /** A secret told: 0 to 1. */
  told: number;
  toTold: number;
  spin: number;
  seed: number;
}

export interface SpaceOptions {
  dpr: number;
  still?: boolean;
  preserve?: boolean;
  light?: boolean;
}

const VIEW = 10;
/** How far out of its sleeve a record waits. */
const REST = 0.28;
const FOV = 30;

export class Space {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 1, 80);
  private backdrop: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** The weather, drawn small before everything else. */
  private fog = new THREE.Scene();
  private small = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
  /** One of everything that can hang here, never shown: while it is kept, so are its shaders. */
  private spare: THREE.Group | null = null;
  private motes: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private key = new THREE.DirectionalLight("#fff", 0.95);
  private rim = new THREE.DirectionalLight("#fff", 2.4);
  private env: THREE.Texture | null = null;
  private stops: readonly Stop[] = [];
  private hung = new Map<number, Hung>();
  private blank: Mood;
  private sky: SkyColours;
  private still: boolean;
  private light: boolean;
  private aspect = 1;
  /** A phone on its side: no height to put the words under it, so they go beside it. */
  private lying = false;

  private time = 0;
  private pos = 0;
  private playing = false;
  private run = 0;
  private level = 0;
  private heard: Moment | null = null;
  /** The clip in front, on its springs: toward you on a kick, tipping one way and then the other, and its tape a little after. */
  private lunge = new Spring(3.1, 0.3);
  private tip = new Spring(1.9, 0.26);
  private nod = new Spring(2.3, 0.3);
  private dangle = new Spring(1.5, 0.18);
  private flare = new Spring(3, 0.6);
  private side = 1;
  private push = 0;
  private aim = { x: 0, y: 0 };
  private at = { x: 0, y: 0 };
  private dirty = true;
  private disposed = false;

  constructor(target: HTMLCanvasElement, sky: SkyColours, o: SpaceOptions) {
    this.sky = sky;
    this.still = Boolean(o.still);
    this.light = Boolean(o.light);
    const r = new THREE.WebGLRenderer({ canvas: target, antialias: true, alpha: false, powerPreference: "low-power", preserveDrawingBuffer: o.preserve });
    r.setPixelRatio(o.dpr);
    r.toneMapping = THREE.NoToneMapping;
    // Asking how each shader turned out means waiting for it.
    r.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
    this.renderer = r;
    this.blank = moodOf(null, [sky.top, sky.mid, sky.low, sky.mid, sky.top]);

    const uniforms = {
      uA: { value: this.blank.tex }, uB: { value: this.blank.tex }, uMix: { value: 0 }, uTime: { value: 0 }, uLevel: { value: 0 }, uPos: { value: 0 },
      uAspect: { value: 1 }, uHeart: { value: new THREE.Vector2(0, 0.25) }, uWide: { value: 0 }, uLift: { value: handheld() ? 0.0275 : 0 }, uFog: { value: this.small.texture },
      uNight: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uLow: { value: new THREE.Color() },
    };
    const flat = (fragmentShader: string) => new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ vertexShader: FULL_VERT, fragmentShader, depthTest: false, depthWrite: false, uniforms }));
    this.backdrop = flat(SKY_FRAG);
    const fog = flat(FOG_FRAG);
    fog.frustumCulled = false;
    this.fog.add(fog);
    this.setSky(sky);
    this.backdrop.renderOrder = -10;
    this.backdrop.frustumCulled = false;

    const count = this.light ? 90 : 170;
    const g = new THREE.BufferGeometry();
    const rnd = (i: number, k: number) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
    g.setAttribute("position", new THREE.Float32BufferAttribute(Float32Array.from({ length: count * 3 }, (_, i) => {
      const n = Math.floor(i / 3);
      return i % 3 === 0 ? (rnd(n, 1) - 0.5) * 22 : i % 3 === 1 ? rnd(n, 2) * 22 : rnd(n, 3) * 14 - 8;
    }), 3));
    g.setAttribute("aS", new THREE.Float32BufferAttribute(Float32Array.from({ length: count }, (_, i) => rnd(i, 4)), 1));
    this.motes = new THREE.Points(g, new THREE.ShaderMaterial({
      vertexShader: MOTE_VERT, fragmentShader: MOTE_FRAG, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uKick: { value: 0 }, uTime: { value: 0 }, uPos: { value: 0 }, uScale: { value: 1 }, uLevel: { value: 0 }, uC: { value: new THREE.Color("#ffe9d8") } },
    }));
    this.motes.frustumCulled = false;

    this.key.position.set(-5, 7, 12);
    this.rim.position.set(6, 5, -8);
    this.scene.add(this.backdrop, this.motes, this.key, this.rim);
    this.scene.environment = this.env = this.room();
    this.scene.environmentIntensity = 0.52;
  }

  /** What card, plastic and lacquer reflect: a big soft window up and to the left. */
  private room(): THREE.Texture {
    const room = new THREE.Scene();
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(20, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `varying vec3 vP; uniform vec3 a,b; void main(){
          vec3 k = mix(b, a, smoothstep(-0.4, 0.8, vP.y));
          k += vec3(1.0,0.97,0.94) * 5.0 * smoothstep(0.8,0.95,dot(vP, normalize(vec3(-0.6,0.7,0.62))));
          k += vec3(0.95,0.95,1.0) * 1.4 * smoothstep(0.45,0.95,dot(vP, normalize(vec3(0.2,0.2,1.0))));
          gl_FragColor = vec4(k, 1.0); }`,
        uniforms: { a: { value: new THREE.Color("#8d82c4") }, b: { value: new THREE.Color("#6b4a63") } },
      })
    );
    room.add(dome);
    const pm = new THREE.PMREMGenerator(this.renderer);
    const t = pm.fromScene(room, 0.03).texture;
    pm.dispose();
    dome.geometry.dispose();
    (dome.material as THREE.Material).dispose();
    return t;
  }

  setSky(sky: SkyColours) {
    this.sky = sky;
    const u = this.backdrop.material.uniforms;
    // The shader works in display colour, as the page's own gradients do.
    const c = (v: string, k: number) => new THREE.Color(v).convertLinearToSRGB().multiplyScalar(k);
    u.uNight.value = c(sky.top, 0.72);
    u.uMid.value = c(sky.mid, 0.92);
    u.uLow.value = c(sky.low, 0.86);
    this.dirty = true;
  }

  /**
   * Everything's shaders, made ahead and off the page's own time where the
   * browser can. Made when they were first wanted, the first tape to come up
   * the feed stopped the swipe that brought it.
   */
  async prepare(): Promise<void> {
    const nobody = { title: "", artist: "" };
    const disc = new THREE.Mesh(discGeometry(112), vinylMaterial(96));
    const label = new THREE.Mesh(new THREE.CircleGeometry(0.335, 8), new THREE.MeshStandardMaterial({ map: plain() }));
    const hole = new THREE.Mesh(label.geometry, new THREE.MeshBasicMaterial());
    this.spare = new THREE.Group().add(buildSleeve(nobody, 8, () => {}).group, buildTape(null, "#f4ead9", () => {}).group, disc, label, hole);
    const made = (what: THREE.Object3D, on: THREE.Scene) => this.renderer.compileAsync(what, this.camera, on);
    await Promise.race([
      Promise.all([made(this.fog, this.fog), made(this.scene, this.scene), made(this.spare, this.scene)]).catch(() => null),
      new Promise((r) => setTimeout(r, 4000)),
    ]);
  }

  // ── What hangs in it ───────────────────────────────────────

  set(stops: readonly Stop[]) {
    if (stops === this.stops) return;
    for (const h of this.hung.values()) this.drop(h);
    this.hung.clear();
    this.stops = stops;
    this.near();
  }

  private near() {
    const from = Math.floor(this.pos) - 1;
    const to = Math.ceil(this.pos) + 1;
    for (const [i, h] of this.hung)
      if (i < from - 1 || i > to + 1) {
        this.drop(h);
        this.hung.delete(i);
      }
    for (let i = Math.max(0, from); i <= Math.min(this.stops.length - 1, to); i++) if (!this.hung.has(i)) this.hung.set(i, this.hang(this.stops[i], i));
  }

  private piece(h: Hung, who: Drifter, index: number): Piece {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    const size = this.light ? 640 : 900;
    let label: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null = null;
    const s = buildSleeve(who, size, (cover, px) => {
      if (this.disposed || h.root.userData.gone) return;
      this.dirty = true;
      // A cover the browser won't let us read still shows; the weather stays the sky's.
      if (px) {
        h.mood[index]?.tex.dispose();
        h.mood[index] = moodOf(px, []);
      }
      if (label && label.material.map === plain()) {
        const [c, y] = canvas(256, 256);
        y.drawImage(cover, 0, 0, 256, 256);
        label.material.map = colourTexture(c, 8);
        label.material.color.set("#ffffff");
      }
      const m = h.mood[index];
      if (m && p.wax) this.wax(p.wax, m);
    });
    body.add(s.group);
    const p: Piece = { who, root, body, disc: null, wax: null, label: null, tape: null, reels: [], out: 0 };
    if (h.stop.kind === "secret") {
      // Its cover is on the other side.
      const front = new THREE.Mesh((s.front as THREE.Mesh).geometry, new THREE.MeshPhysicalMaterial({ map: colourTexture(plainSleeve(size), 8), roughness: 0.8 }));
      s.front.rotation.y = Math.PI;
      s.front.position.z = -0.0127;
      front.position.z = 0.0127;
      s.group.children[2].visible = false;
      s.group.add(front);
    }
    if (h.stop.kind === "tape") {
      const t = buildTape(who, ["#f1b7a4", "#b3a9f2", "#f4ead9", "#8fd0cf"][h.at % 4], () => (this.dirty = true));
      t.group.scale.setScalar(0.047);
      p.tape = new THREE.Group();
      p.tape.add(t.group);
      p.reels = t.reels;
      body.add(p.tape);
    } else {
      const wax = vinylMaterial(96);
      const disc = new THREE.Mesh(discGeometry(112), wax);
      disc.scale.setScalar(0.487);
      const { ink } = sleeveFor(who.artist, who.title, who.genre);
      label = new THREE.Mesh(new THREE.CircleGeometry(0.335, 64), new THREE.MeshStandardMaterial({ map: plain(), color: ink.stock, roughness: 0.6 }));
      label.position.z = 0.006;
      const hole = new THREE.Mesh(new THREE.CircleGeometry(0.022, 24), new THREE.MeshBasicMaterial({ color: "#0c0818" }));
      hole.position.z = 0.012;
      disc.add(label, hole);
      body.add(disc);
      p.disc = disc;
      p.wax = wax;
      p.label = label;
      this.wax(wax, h.mood[index]);
    }
    h.root.add(root);
    return p;
  }

  private wax(m: THREE.ShaderMaterial, mood: Mood) {
    const u = m.uniforms;
    const sky = this.sky;
    u.uLow.value = mood.low.clone().multiplyScalar(0.55);
    u.uTop.value = new THREE.Color(sky.mid).multiplyScalar(1.1);
    u.uWax.value = new THREE.Color("#0c0916");
    u.uReach.value = 0.62;
    u.uGraze.value = 0;
    (u.uLightDir.value as THREE.Vector3[])[0].set(-0.7, 0.75, 0.75);
    (u.uLightDir.value as THREE.Vector3[])[1].set(0.8, 0.5, 0.5);
    (u.uLightDir.value as THREE.Vector3[])[2].set(0.4, -0.7, 0.8);
    u.uLightColour.value = [new THREE.Color("#fff3e6").multiplyScalar(0.85), mood.sun.clone().multiplyScalar(0.9), mood.cool.clone().multiplyScalar(0.5)];
    u.uHaze.value = mood.low.clone();
    u.uHazeNear.value = 40;
    u.uHazeFar.value = 90;
  }

  private hang(stop: Stop, at: number): Hung {
    const root = new THREE.Group();
    this.scene.add(root);
    const seed = Math.abs(Math.sin(at * 91.7 + 3)) % 1;
    const inks = (d: Drifter) => {
      const { ink } = sleeveFor(d.artist, d.title, d.genre);
      return [ink.stock, ink.a, ink.b, ink.stock];
    };
    const h: Hung = { stop, at, root, pieces: [], mood: [], half: 0, toHalf: 0, told: 0, toTold: 0, spin: 0, seed };
    h.mood.push(moodOf(null, inks(stop.a)));
    if (stop.b) h.mood.push(moodOf(null, inks(stop.b)));
    h.pieces.push(this.piece(h, stop.a, 0));
    if (stop.b) h.pieces.push(this.piece(h, stop.b, 1));
    this.dirty = true;
    return h;
  }

  private drop(h: Hung) {
    h.root.userData.gone = true;
    h.root.removeFromParent();
    h.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.material) return;
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        (mat as THREE.MeshStandardMaterial).map?.dispose?.();
        mat.dispose();
      }
    });
    for (const m of h.mood) m.tex.dispose();
  }

  // ── What moves it ──────────────────────────────────────────

  /** Where the feed is, in clips: 3.5 is halfway from the fourth to the fifth. */
  setPos(v: number) {
    if (v === this.pos) return;
    this.pos = clamp(v, 0, Math.max(0, this.stops.length - 1));
    this.near();
    this.dirty = true;
  }
  setPlaying(on: boolean) {
    this.playing = on;
    this.dirty = true;
  }
  /** What the music is doing this frame (lib/beat/ear.ts). */
  hear(m: Moment | null) {
    this.heard = m;
  }
  /** Which of a pair is up. */
  setHalf(i: number, half: number) {
    const h = this.hung.get(i);
    if (h) h.toHalf = half;
    this.dirty = true;
  }
  /** Turn a plain sleeve over. */
  tell(i: number, on = true) {
    const h = this.hung.get(i);
    if (h) h.toTold = on ? 1 : 0;
    this.dirty = true;
  }
  lean(x: number, y: number) {
    this.aim = { x, y };
  }
  /** A hand on the record, in canvas widths. */
  scrub(dx: number) {
    this.push = clamp(this.push + dx * 30, -16, 16);
    this.dirty = true;
  }
  setDpr(dpr: number) {
    this.renderer.setPixelRatio(dpr);
  }
  resize(w: number, h: number) {
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.small.setSize(Math.ceil(w / 3), Math.ceil(h / 3));
    this.aspect = w / h;
    this.lying = h <= 500 && w > h;
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    this.motes.material.uniforms.uScale.value = (h * this.renderer.getPixelRatio()) / (2 * Math.tan((FOV * Math.PI) / 360));
    this.dirty = true;
  }

  private pose() {
    const tall = this.aspect < 0.8;
    const wide = VIEW * this.aspect;
    // On a phone it fills the width; on a desk it leaves the words their room.
    const size = tall ? Math.min(wide * 0.72, 4.6) : this.lying ? 5.7 : 4.75;
    // `.clip-play` in clips.css sits on this point.
    const cy = tall ? 1.15 : this.lying ? -0.3 : 0.87;
    const cx = this.lying ? -0.23 * wide : 0;
    const dist = VIEW / 2 / Math.tan((FOV * Math.PI) / 360);
    this.camera.position.set(this.at.x * 0.5, this.at.y * 0.35, dist);
    this.camera.lookAt(0, 0, 0);
    const t = this.still ? 0 : this.time;
    const u = this.backdrop.material.uniforms;
    u.uHeart.value.set((cx / VIEW) * 2, (cy / VIEW) * 2);
    u.uAspect.value = this.aspect;
    u.uWide.value = tall ? 0 : 1;
    u.uPos.value = this.pos;
    this.motes.material.uniforms.uPos.value = this.pos;

    for (const [i, h] of this.hung) {
      const off = this.pos - i;
      const far = Math.min(1.6, Math.abs(off));
      h.root.visible = far < 1.45;
      if (!h.root.visible) continue;
      const lone = h.pieces.length === 1;
      h.root.position.set(cx + Math.sin(off * 1.6) * 1.1 * (h.seed > 0.5 ? 1 : -1), cy + off * VIEW * 1.18, -far * far * 3.4);
      h.root.rotation.set(-off * 0.95, off * 0.5 * (h.seed > 0.5 ? 1 : -1), off * 0.22);
      h.root.scale.setScalar(size * (lone ? 1 : 0.86));
      // Only what is in front of you is being played.
      const mine = 1 - smooth(clamp(Math.abs(off) * 2, 0, 1));
      h.pieces.forEach((p, k) => {
        const ph = h.seed * 6.3 + k * 2.1;
        // In the middle until it plays; then over a little, for the record coming out.
        if (lone) p.root.position.set(0.15 * (smooth(REST) - smooth(p.out)), Math.sin(t * 0.62 + ph) * 0.022, 0);
        else {
          // The two pass round each other: what was behind comes forward.
          const a = (h.half + k) * Math.PI;
          const front = (Math.cos(a) + 1) / 2;
          const swing = Math.sin(a) * (k ? -1 : 1);
          p.root.position.set(-0.22 + (1 - front) * 0.4 + swing * 0.52 - 0.1 * smooth(p.out) * front, -0.07 + (1 - front) * 0.3 + Math.sin(t * 0.62 + ph) * 0.02, (front - 1) * 0.8);
          p.root.scale.setScalar(0.88 + front * 0.12);
        }
        p.root.scale.multiplyScalar(1);
        const behind = lone ? 0 : 1 - (Math.cos((h.half + k) * Math.PI) + 1) / 2;
        p.body.rotation.set(
          0.05 + Math.sin(t * 0.47 + ph) * 0.05 - this.at.y * 0.16 + this.nod.x * mine,
          (h.seed > 0.5 ? -0.24 : 0.2) + Math.sin(t * 0.39 + ph * 1.7) * 0.13 + this.at.x * 0.3 - behind * 0.25 + smooth(h.told) * Math.PI * (h.stop.kind === "secret" ? 1 : 0),
          (h.seed - 0.5) * 0.12 + Math.sin(t * 0.31 + ph) * 0.02 + behind * 0.1 + this.tip.x * mine * (1 - behind)
        );
        p.body.position.z = this.lunge.x * mine * (1 - behind) * 2.4;
        p.body.scale.setScalar(1 + this.lunge.x * mine * (1 - behind) * 0.5);
        const flip = h.stop.kind === "secret" ? Math.cos(smooth(h.told) * Math.PI) : 1;
        if (p.disc) {
          p.disc.position.set((0.05 + 0.34 * smooth(p.out)) * (flip < 0 ? -1 : 1), 0, 0);
          p.disc.rotation.y = flip < 0 ? Math.PI : 0;
          p.disc.visible = h.stop.kind !== "secret" || h.told > 0.5;
          if (p.label) p.label.rotation.z = -h.spin;
          if (p.wax) p.wax.uniforms.uTurn.value = h.spin;
        }
        if (p.tape) {
          p.tape.position.set(0.33 + 0.08 * smooth(p.out), -0.36 + Math.sin(t * 0.8 + ph + 1) * 0.018, 0.26);
          p.tape.rotation.set(-0.08 + Math.sin(t * 0.5 + ph) * 0.05, -0.1 + Math.sin(t * 0.44 + ph) * 0.1, -0.13 + Math.sin(t * 0.36) * 0.03 + this.dangle.x * mine);
          p.tape.position.y += this.lunge.x * mine * 0.5;
        }
      });
    }
    this.weather();
  }

  /** The two skies nearest, and how far between them we are. */
  private weather() {
    const u = this.backdrop.material.uniforms;
    const i = Math.floor(this.pos);
    const mood = (n: number): [Mood, Mood, number] => {
      const h = this.hung.get(n);
      if (!h) return [this.blank, this.blank, 0];
      return [h.mood[0], h.mood[1] ?? h.mood[0], h.half];
    };
    const [a, a2, half] = mood(i);
    const [b] = mood(Math.min(this.stops.length - 1, i + 1));
    const f = this.pos - i;
    // A pair changes the weather between its own two covers while it is up.
    if (f < 0.02) {
      u.uA.value = a.tex;
      u.uB.value = a2.tex;
      u.uMix.value = half;
    } else {
      const from = half > 0.5 ? a2 : a;
      u.uA.value = from.tex;
      u.uB.value = b.tex;
      u.uMix.value = f;
    }
    const here = f < 0.5 ? (half > 0.5 ? a2 : a) : b;
    this.key.color.copy(new THREE.Color("#fff6ec")).lerp(here.sun, 0.16);
    this.rim.color.lerp(here.sun, 0.08);
    this.motes.material.uniforms.uC.value.copy(here.sun).convertLinearToSRGB().lerp(new THREE.Color(1, 1, 1), 0.45);
  }

  /** Move on by `dt`. False when there is nothing new to draw. */
  tick(dt: number): boolean {
    if (this.disposed) return false;
    const now = Math.round(this.pos);
    if (this.still) {
      const d = this.dirty;
      this.dirty = false;
      for (const h of this.hung.values()) {
        h.half = h.toHalf;
        h.told = h.toTold;
        for (const p of h.pieces) p.out = 1;
      }
      if (d) this.pose();
      return d;
    }
    this.time += dt;
    // Up to speed in a third of a second, down over about one, as a deck does.
    const m = this.heard;
    // It turns when there is sound, not when somebody has asked for it.
    const on = m ? m.running : this.playing;
    this.run = damp(this.run, on ? 1 : 0, on ? 7 : 2.6, dt);
    this.push = damp(this.push, 0, 3.4, dt);
    this.level = damp(this.level, m?.level ?? 0, (m?.level ?? 0) > this.level ? 30 : 5, dt);
    if (m) {
      if (m.beat >= 0) this.side = m.beat % 2 ? -1 : 1;
      // What was struck; or, in a song nobody strikes, a softer push on the pulse.
      const push = Math.max(m.kick, m.beat >= 0 ? (m.beat === 0 ? 0.42 : 0.26) * m.level : 0);
      if (push > 0.1) {
        this.lunge.hit(push * 0.062);
        this.nod.hit(-push * 0.034);
        this.tip.hit(push * 0.03 * this.side);
        this.dangle.hit(push * 0.09 * this.side);
        this.flare.hit(push * 0.75);
      }
      if (m.snap > 0.35) this.dangle.hit(-m.snap * 0.03 * this.side);
    }
    for (const s of [this.lunge, this.nod, this.tip, this.dangle, this.flare]) s.step(dt);
    this.at.x = damp(this.at.x, this.aim.x, 4, dt);
    this.at.y = damp(this.at.y, this.aim.y, 4, dt);
    for (const [i, h] of this.hung) {
      const here = i === now;
      // 33⅓ turns a minute.
      h.spin += ((here ? this.run * 3.49 : 0) + (here ? this.push : 0) + 0.05) * dt;
      h.half = damp(h.half, h.toHalf, 3.6, dt);
      h.told = damp(h.told, h.toTold, 4.2, dt);
      h.pieces.forEach((p, k) => {
        const up = here && this.playing && (h.pieces.length === 1 || k === h.toHalf) && (h.stop.kind !== "secret" || h.toTold > 0);
        p.out = damp(p.out, up ? 1 : here ? REST : 0, 3.2, dt);
        for (const r of p.reels) r.rotation.z -= dt * ((here ? this.run * 2.1 : 0) + (here ? this.push * 0.5 : 0) + 0.04);
      });
    }
    this.backdrop.material.uniforms.uTime.value = this.time;
    this.backdrop.material.uniforms.uLevel.value = Math.max(0, this.level * 0.5 + this.flare.x);
    this.motes.material.uniforms.uTime.value = this.time;
    this.motes.material.uniforms.uLevel.value = this.level;
    this.motes.material.uniforms.uKick.value = this.flare.x;
    this.pose();
    this.dirty = false;
    return true;
  }

  render() {
    if (this.disposed) return;
    this.renderer.setRenderTarget(this.small);
    this.renderer.render(this.fog, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.small.dispose();
    for (const g of [this.fog, this.spare])
      g?.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        for (const mat of Array.isArray(m) ? m : m ? [m] : []) mat.dispose();
      });
    for (const h of this.hung.values()) this.drop(h);
    this.hung.clear();
    this.blank.tex.dispose();
    this.env?.dispose();
    this.backdrop.material.dispose();
    this.motes.material.dispose();
    this.renderer.dispose();
  }
}
