/**
 * The home page's sky: a record the size of a planet, turning, with a ring of
 * dust round it and sleeves, singles and cassettes drifting past.
 *
 * Everything is built in code and coloured by the chosen sky (app/styles/
 * sky.css). The canvas is clear where there is nothing, so the page's own
 * gradient and stars are what it hangs in. Each thing has a place it drifts
 * about rather than an orbit it follows: the picture stays composed, and
 * nothing ever crosses the words.
 */
import * as THREE from "three";
import { discGeometry, vinylMaterial } from "./vinyl";
import type { Moment } from "@/lib/beat/ear";
import { Spring } from "@/lib/beat/spring";
import { buildSleeve, buildTape, dressed, type Drifter } from "./things";
import { colourTexture, plain } from "./textures";
import { sequence } from "@/lib/sleeve";

export type { Drifter } from "./things";

export interface SkyColours {
  top: string;
  mid: string;
  low: string;
  sun: string;
  cool: string;
}

interface Place {
  kind: "sleeve" | "record" | "tape";
  /** Home, in the scene's units: the big record is ten across the middle. */
  at: [number, number, number];
  size: number;
  /** Resting turn, in radians. */
  turn: [number, number, number];
}

/**
 * Wide screens: the words are in the middle of the sky, so the middle is left
 * empty, and so is the strip the menu is in. Near ones first: a narrow window
 * has room for only those.
 */
const WIDE: Place[] = [
  { kind: "record", at: [-9.3, 2.5, 0.6], size: 3.5, turn: [0.1, 0.5, 0.15] },
  { kind: "sleeve", at: [10.1, 2.9, 0.4], size: 3.3, turn: [-0.04, -0.52, -0.12] },
  { kind: "tape", at: [-8.3, -2.5, 5.4], size: 2.6, turn: [-0.42, 0.42, 0.26] },
  { kind: "tape", at: [12.8, 7.9, -7.5], size: 2.9, turn: [0.32, -0.5, 0.34] },
  { kind: "sleeve", at: [-13.6, 8.4, -10], size: 2.7, turn: [0.3, 0.35, -0.32] },
  { kind: "record", at: [13.9, -0.7, -9.5], size: 2.3, turn: [0.1, -0.5, 0.2] },
];
/** Tall ones: the words are at the top, the things below and beside the record. */
const TALL: Place[] = [
  { kind: "record", at: [-2.9, -1, 1.2], size: 2.6, turn: [0.1, 0.42, 0.14] },
  { kind: "tape", at: [3.5, -0.6, -1.5], size: 2.5, turn: [0.3, -0.42, 0.3] },
  { kind: "sleeve", at: [3.2, -2, 4], size: 1.9, turn: [-0.2, -0.42, -0.16] },
  { kind: "sleeve", at: [-7.4, 9.6, -10], size: 2, turn: [0.2, 0.5, -0.26] },
  { kind: "sleeve", at: [6.6, 8.6, -12], size: 1.9, turn: [0.2, -0.5, 0.3] },
];

const PLASTICS = ["#f1b7a4", "#8f86d8", "#e9e0f2", "#6fb6b8"];
const damp = (from: number, to: number, rate: number, dt: number) => to + (from - to) * Math.exp(-rate * dt);
const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

interface Thing {
  place: Place;
  who: Drifter;
  root: THREE.Group;
  body: THREE.Group;
  front: THREE.Mesh;
  reels: THREE.Object3D[];
  disc: THREE.ShaderMaterial | null;
  phase: [number, number, number];
  /** 0 to 1: under the pointer. */
  near: number;
  /** How it rides what the music sends out: along its way from the record, and tipping. */
  bob: Spring;
  tip: Spring;
  /** Slower to move and slower to stop, the bigger it is. */
  weight: number;
}

/** A kick, on its way out across the dust and past everything adrift. */
interface Wave {
  age: number;
  strength: number;
}
/** How fast one travels, in the scene's centimetres a second, and how many can be out at once. */
const WAVE = 26;
const WAVES = 4;

const DUST_VERT = /* glsl */ `
attribute float aR;
attribute float aA;
attribute float aY;
attribute float aS;
attribute float aC;
uniform float uTime;
uniform float uScale;
uniform float uLevel;
uniform float uOpen;
uniform float uHigh;
/** Each kick on its way out: how far it has got, in records, and how hard it was. */
uniform vec2 uWave[${WAVES}];
uniform vec3 uSun;
uniform vec3 uCool;
uniform vec3 uMid;
varying vec3 vC;
varying float vA;
void main() {
  // Nearer dust goes round faster, as it would.
  float a = aA + uTime * 0.16 * pow(aR, -1.5);
  vec3 p = vec3(cos(a) * aR, aY + sin(a * 3.0 + aC * 40.0) * 0.012, sin(a) * aR);
  p.xz *= mix(0.6, 1.0, uOpen);
  // The dust is thrown up and out as each one passes under it, and settles.
  float lift = 0.0;
  for (int i = 0; i < ${WAVES}; i++) {
    float d = uWave[i].x - aR;
    // A steep front with a trough behind it.
    lift += uWave[i].y * exp(-d * d * (d > 0.0 ? 22.0 : 90.0)) * cos(d * 7.0) * (0.55 + 0.9 * fract(aC * 23.0));
  }
  p.y += lift * 0.075;
  p.xz *= 1.0 + lift * 0.03;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aS * uScale * (1.0 + uLevel * 0.2 + max(0.0, lift) * 0.5) / -mv.z, 1.0, 34.0);
  // Hats and strings are in the glitter: a few grains at a time catch the light.
  float tw = 0.72 + 0.28 * sin(uTime * (0.6 + aC * 1.7) + aC * 60.0) + uHigh * 0.7 * step(0.8, fract(aC * 41.0 + floor(uTime * 9.0) * 0.37));
  vC = aC < 0.6 ? mix(uSun, vec3(1.0), 0.72) : aC < 0.8 ? mix(uCool, vec3(1.0), 0.66) : mix(uMid, vec3(1.0), 0.6);
  vA = tw * uOpen * (0.35 + 0.65 * fract(aC * 17.0)) * smoothstep(1.02, 1.09, aR) * (1.0 - smoothstep(1.55, 2.1, aR));
}`;
const DUST_FRAG = /* glsl */ `
precision mediump float;
varying vec3 vC;
varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = pow(max(0.0, 1.0 - d), 1.8) * vA;
  // Never brighter than it is solid: a picture of this can't hold that, and the
  // still one (scripts/motion/render-orbit.mjs) has to match.
  gl_FragColor = vec4(vC * a, a);
}`;

const GLOW_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec3 uSun;
uniform vec3 uLow;
uniform float uLevel;
uniform float uOpen;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  // A sun just under the far edge: a tight core, a wide low haze.
  float core = exp(-dot(p * vec2(2.3, 9.5), p * vec2(2.3, 9.5)));
  float haze = exp(-dot(p * vec2(1.25, 3.1), p * vec2(1.25, 3.1)) * 1.5);
  float edge = (1.0 - smoothstep(0.72, 1.0, abs(p.x))) * (1.0 - smoothstep(0.72, 1.0, abs(p.y)));
  vec3 c = (uSun * core * (0.6 + uLevel * 0.4) + mix(uLow, uSun, 0.35) * haze * (0.2 + uLevel * 0.16)) * uOpen * edge;
  c = max(c, 0.0);
  // It takes away as much of the sky as it adds, so it glows and never burns out.
  gl_FragColor = vec4(c, 0.0);
  #include <colorspace_fragment>
  gl_FragColor.a = max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b));
  gl_FragColor.rgb += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
}`;
const UV_VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

/** Card on air: it gives easily and takes its time. */
const ride = (size: number) => {
  const weight = 0.7 + size * 0.11;
  return { bob: new Spring(1.5 / Math.sqrt(weight), 0.24), tip: new Spring(1.15 / Math.sqrt(weight), 0.2), weight };
};

export interface OrbitOptions {
  dpr: number;
  /** One frame, everything in place. */
  still?: boolean;
  preserve?: boolean;
  /** Fewer grains of dust and lighter textures. */
  light?: boolean;
}

/** Where the foot of it starts to go into the night, and where it has gone: of its height, from the top (.hero-still, chrome.css). */
const FOOT = [0.82, 0.99];
/** Drawn last over that strip, and takes away what is there by as much. */
function foot(): THREE.Mesh {
  const low = 1 - FOOT[0] * 2;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-1, low, 0, -1, -1, 0, 1, low, 0, 1, -1, 0], 3));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    vertexShader: "varying float vY; void main() { vY = 0.5 - position.y * 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: `varying float vY; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, clamp((${FOOT[1].toFixed(2)} - vY) / ${(FOOT[1] - FOOT[0]).toFixed(2)}, 0.0, 1.0)); }`,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.SrcAlphaFactor,
  }));
  m.frustumCulled = false;
  m.renderOrder = 99;
  return m;
}

export class Orbit {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 1, 90);
  private planet = new THREE.Group();
  private wax: THREE.ShaderMaterial;
  private label: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private dust: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private glow: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private env: THREE.Texture | null = null;
  private things: Thing[] = [];
  private rimLight = new THREE.DirectionalLight("#fff", 2);
  private fill = new THREE.DirectionalLight("#fff", 1.4);
  private sky: SkyColours;
  private tall = false;
  /** Wider windows have more sky at the sides to use. */
  private spread = 1;
  private who: Drifter[] = [];
  private still: boolean;
  private light: boolean;

  private time = 0;
  private open = 0;
  private playing = false;
  private speed = 0.12;
  private spin = 0;
  private push = 0;
  private level = 0;
  private high = 0;
  /** The light behind the record, thrown by each kick. */
  private flare = new Spring(2.6, 0.62);
  private waves: Wave[] = [];
  /** Which way the last beat tipped things. */
  private side = 1;
  private heard: Moment | null = null;
  /** Its own clock for drifting: a loud song carries things a little faster. */
  private drift = 0;
  private scroll = 0;
  private toScroll = 0;
  private aim = { x: 0, y: 0 };
  private at = { x: 0, y: 0 };
  private hovered: Thing | null = null;
  private pick = new THREE.Raycaster();
  private dirty = true;
  private disposed = false;
  private labelled = 0;

  constructor(target: HTMLCanvasElement, sky: SkyColours, o: OrbitOptions) {
    this.still = Boolean(o.still);
    this.light = Boolean(o.light);
    this.sky = sky;
    const r = new THREE.WebGLRenderer({ canvas: target, antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: "low-power", preserveDrawingBuffer: o.preserve });
    r.setPixelRatio(o.dpr);
    r.toneMapping = THREE.NoToneMapping;
    // Asking how each shader turned out means waiting for it.
    r.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
    r.setClearColor(0, 0);
    this.renderer = r;

    this.wax = vinylMaterial(230);
    const disc = new THREE.Mesh(discGeometry(220), this.wax);
    this.label = new THREE.Mesh(new THREE.CircleGeometry(0.325, 96), new THREE.MeshBasicMaterial({ map: plain(), color: "#f6d3bd" }));
    this.label.position.z = 0.002;
    // The hole, and a pressed ring round it.
    const hole = new THREE.Mesh(new THREE.CircleGeometry(0.0145, 32), new THREE.MeshBasicMaterial({ color: "#120b22" }));
    hole.position.z = 0.004;
    const spinning = new THREE.Group();
    spinning.name = "spin";
    spinning.add(this.label, hole);
    this.planet.add(disc, spinning);
    // Its face up.
    this.planet.rotation.x = -Math.PI / 2;

    const count = this.light ? 1500 : 3200;
    const rnd = sequence(11);
    const g = new THREE.BufferGeometry();
    const col = (n: number, f: () => number) => new THREE.Float32BufferAttribute(Float32Array.from({ length: n }, f), 1);
    g.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
    // Three rings with thin gaps between, like the ones round Saturn.
    g.setAttribute("aR", col(count, () => { const k = rnd(); const ringAt = k < 0.5 ? 1.18 : k < 0.82 ? 1.42 : 1.72; return ringAt + (rnd() + rnd() - 1) * (k < 0.5 ? 0.13 : 0.17); }));
    g.setAttribute("aA", col(count, () => rnd() * Math.PI * 2));
    g.setAttribute("aY", col(count, () => (rnd() + rnd() - 1) * 0.035));
    g.setAttribute("aS", col(count, () => (rnd() ** 5 * 3.4 + 0.55) * 0.1));
    g.setAttribute("aC", col(count, rnd));
    this.dust = new THREE.Points(g, new THREE.ShaderMaterial({
      vertexShader: DUST_VERT,
      fragmentShader: DUST_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uTime: { value: 0 }, uScale: { value: 1 }, uLevel: { value: 0 }, uHigh: { value: 0 }, uWave: { value: Array.from({ length: WAVES }, () => new THREE.Vector2(-9, 0)) }, uOpen: { value: 1 }, uSun: { value: new THREE.Color() }, uCool: { value: new THREE.Color() }, uMid: { value: new THREE.Color() } },
    }));
    this.dust.frustumCulled = false;

    this.glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      vertexShader: UV_VERT,
      fragmentShader: GLOW_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uSun: { value: new THREE.Color() }, uLow: { value: new THREE.Color() }, uLevel: { value: 0 }, uOpen: { value: 1 } },
    }));
    this.glow.renderOrder = -5;

    this.rimLight.position.set(2, 7, -14);
    this.fill.position.set(-5, 6, 16);
    this.scene.add(this.glow, this.planet, this.dust, this.rimLight, this.fill, foot());
    this.setSky(sky);
    if (this.still) this.open = 1;
  }

  // ── What is in it ──────────────────────────────────────────

  setSky(sky: SkyColours) {
    this.sky = sky;
    const c = (v: string) => new THREE.Color(v);
    const u = this.glow.material.uniforms;
    u.uSun.value = c(sky.sun);
    u.uLow.value = c(sky.low);
    const d = this.dust.material.uniforms;
    d.uSun.value = c(sky.sun).convertLinearToSRGB();
    d.uCool.value = c(sky.cool).convertLinearToSRGB();
    d.uMid.value = c(sky.low).convertLinearToSRGB();
    this.rimLight.color = c(sky.sun);
    this.fill.color = c("#ffffff").lerp(c(sky.cool), 0.22);
    this.scene.fog = new THREE.Fog(c(sky.mid), 27, 62);
    this.relight();
    this.paintWax(this.wax, true);
    for (const t of this.things) if (t.disc) this.paintWax(t.disc, false);
    this.dirty = true;
  }

  private paintWax(m: THREE.ShaderMaterial, planet: boolean) {
    const c = (v: string, k = 1) => new THREE.Color(v).multiplyScalar(k);
    const u = m.uniforms;
    u.uLow.value = c(this.sky.sun, 0.7).lerp(c(this.sky.low), 0.6);
    u.uTop.value = c(this.sky.top, 1.3);
    // Black, with only a breath of the sky in it.
    u.uWax.value = c("#0a0910").lerp(c(this.sky.top, 0.16), 0.35);
    u.uReach.value = planet ? 0.5 : 0.62;
    u.uGraze.value = planet ? 1 : 0;
    // The sun is behind the far edge, so its glint runs down the middle toward you.
    (u.uLightDir.value as THREE.Vector3[])[0].set(0.04, planet ? 0.34 : 0.6, planet ? -1 : -0.7);
    (u.uLightDir.value as THREE.Vector3[])[1].set(-1, 0.62, planet ? -0.1 : 0.5);
    (u.uLightDir.value as THREE.Vector3[])[2].set(1, 0.55, planet ? 0.05 : 0.7);
    u.uLightColour.value = [c(this.sky.sun, planet ? 1.05 : 0.9), c(this.sky.cool, 0.6), c(this.sky.low, 0.6)];
    u.uHaze.value = c(this.sky.mid);
    u.uHazeNear.value = 26;
    u.uHazeFar.value = 74;
  }

  /** The sky itself, as a room: what plastic and card reflect. */
  private relight() {
    const room = new THREE.Scene();
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(20, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `varying vec3 vP; uniform vec3 a,b,c,s; void main(){
          float y = vP.y; vec3 k = mix(b, a, smoothstep(0.05, 0.9, y)); k = mix(c, k, smoothstep(-0.12, 0.42, y));
          k = mix(k, a * 0.5, smoothstep(0.0, -0.7, y));
          k += s * 2.6 * pow(max(dot(vP, normalize(vec3(0.05,0.12,-1.0))),0.0), 14.0);
          k += vec3(1.0,0.97,0.94) * 4.2 * smoothstep(0.86,0.95,dot(vP, normalize(vec3(-0.5,0.75,0.6))));
          k += vec3(0.9,0.93,1.0) * 1.5 * smoothstep(0.55,0.95,dot(vP, normalize(vec3(0.3,0.25,1.0))));
          gl_FragColor = vec4(k, 1.0); }`,
        uniforms: { a: { value: new THREE.Color(this.sky.top) }, b: { value: new THREE.Color(this.sky.mid) }, c: { value: new THREE.Color(this.sky.low) }, s: { value: new THREE.Color(this.sky.sun) } },
      })
    );
    room.add(dome);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.env?.dispose();
    this.env = pmrem.fromScene(room, 0.02).texture;
    pmrem.dispose();
    dome.geometry.dispose();
    (dome.material as THREE.Material).dispose();
    this.scene.environment = this.env;
    this.scene.environmentIntensity = 0.62;
  }

  /** Its shaders, made ahead and off the page's own time where the browser can: otherwise the first frame stops the page until they are done. */
  async prepare(): Promise<void> {
    await Promise.race([this.renderer.compileAsync(this.scene, this.camera).catch(() => null), new Promise((r) => setTimeout(r, 4000))]);
  }

  /** The record on the planet's label, and who drifts round it. */
  async load(centre: Drifter, others: readonly Drifter[]) {
    this.who = [...others];
    this.arrange();
    await this.setLabel(centre);
  }

  async setLabel(d: Drifter) {
    const turn = ++this.labelled;
    await dressed(d, this.light ? 512 : 1024, false, (c) => {
      if (this.disposed || turn !== this.labelled) return;
      const m = this.label.material;
      m.map?.dispose();
      m.map = colourTexture(c, this.light ? 8 : 16);
      m.color.set("#ffffff");
      this.dirty = true;
    });
  }

  private arrange() {
    for (const t of this.things) t.root.removeFromParent();
    this.things = [];
    this.hovered = null;
    const rnd = sequence(5);
    const ready = () => (this.dirty = true);
    (this.tall ? TALL : WIDE).forEach((place, i) => {
      const who = this.who[i % Math.max(1, this.who.length)];
      if (!who) return;
      const root = new THREE.Group();
      const body = new THREE.Group();
      root.add(body);
      let front: THREE.Mesh;
      let reels: THREE.Object3D[] = [];
      let disc: THREE.ShaderMaterial | null = null;
      if (place.kind === "tape") {
        const t = buildTape(who, PLASTICS[i % PLASTICS.length], ready);
        t.group.scale.setScalar(place.size / 10);
        body.add(t.group);
        front = t.front;
        reels = t.reels;
      } else {
        const s = buildSleeve(who, this.light ? 384 : place.size > 3.5 ? 768 : 512, ready);
        s.group.scale.setScalar(place.size);
        body.add(s.group);
        front = s.front;
        if (place.kind === "record") {
          // Half out of its sleeve.
          disc = vinylMaterial(88);
          this.paintWax(disc, false);
          const d = new THREE.Mesh(discGeometry(96), disc);
          d.scale.setScalar(place.size * 0.485);
          d.position.set(place.size * 0.33, 0, 0);
          const lab = new THREE.Mesh(new THREE.CircleGeometry(0.33, 48), new THREE.MeshStandardMaterial({ color: PLASTICS[(i + 1) % PLASTICS.length], roughness: 0.7 }));
          lab.position.z = 0.004;
          const holeSmall = new THREE.Mesh(new THREE.CircleGeometry(0.03, 24), new THREE.MeshBasicMaterial({ color: "#0c0818" }));
          holeSmall.position.z = 0.006;
          d.add(lab, holeSmall);
          body.add(d);
        }
      }
      this.scene.add(root);
      this.things.push({ place, who, root, body, front, reels, disc, phase: [rnd() * 6.3, rnd() * 6.3, rnd() * 6.3], near: 0, ...ride(place.size) });
    });
    this.dirty = true;
  }

  // ── What moves it ──────────────────────────────────────────

  setPlaying(on: boolean) {
    this.playing = on;
    this.dirty = true;
  }
  /** What the music is doing this frame (lib/beat/ear.ts). */
  hear(m: Moment | null) {
    this.heard = m;
  }
  /** How far the page has been scrolled past it, 0 to 1. */
  setScroll(v: number) {
    this.toScroll = clamp01(v);
    this.dirty = true;
  }
  lean(x: number, y: number) {
    this.aim = { x, y };
  }
  /** A hand on the record: `dx` is how far it was pulled, in canvas widths. */
  scratch(dx: number) {
    this.push = Math.max(-9, Math.min(9, this.push + dx * 26));
    this.dirty = true;
  }

  /** What is under a point, in clip space: something drifting, the record itself, or sky. */
  under(x: number, y: number): Drifter | "record" | null {
    this.pick.setFromCamera(new THREE.Vector2(x, y), this.camera);
    const hit = this.pick.intersectObjects(this.things.map((t) => t.front), false)[0];
    this.hovered = (hit && this.things.find((t) => t.front === hit.object)) ?? null;
    this.dirty = true;
    if (this.hovered) return this.hovered.who;
    return this.pick.intersectObject(this.planet.children[0], false).length ? "record" : null;
  }
  leave() {
    this.hovered = null;
    this.aim = { x: 0, y: 0 };
  }

  /** Fewer pixels, for a machine that is struggling. */
  setDpr(dpr: number) {
    this.renderer.setPixelRatio(dpr);
  }

  resize(w: number, h: number) {
    if (!w || !h) return;
    const tall = w / h < 0.85;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = tall ? 40 : 32;
    this.camera.updateProjectionMatrix();
    this.dust.material.uniforms.uScale.value = (h * this.renderer.getPixelRatio()) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.spread = tall ? Math.min(1.25, Math.max(0.92, (w / h) / 0.51)) : Math.min(1.3, Math.max(0.74, (w / h) / 1.6));
    if (tall !== this.tall) {
      this.tall = tall;
      if (this.who.length) this.arrange();
    }
    this.dirty = true;
  }

  private place() {
    const e = this.still ? 1 : this.open;
    const k = this.scroll;
    const tall = this.tall;
    const R = tall ? 6.1 : 10.6;
    const down = tall ? -5.2 : -3.9;
    // The record is in the picture that was here before it, so it is simply there;
    // what drifts round it arrives.
    this.planet.scale.setScalar(R);
    this.planet.position.set(0, down, 0);
    this.planet.rotation.set(-Math.PI / 2 + (tall ? 0.16 : 0.05), 0, 0);
    const sp = this.planet.getObjectByName("spin")!;
    sp.rotation.z = -this.spin;
    this.dust.scale.setScalar(R);
    this.dust.position.copy(this.planet.position);
    this.dust.rotation.set(this.planet.rotation.x + Math.PI / 2, 0, tall ? 0.06 : 0.045);

    this.camera.position.set(this.at.x * 1.5, (tall ? 3.4 : 2.6) + this.at.y * 0.7 + k * 9, 27);
    this.camera.lookAt(this.at.x * 0.35, (tall ? 0.2 : 1.7) - k * 3.4, 0);

    const g = this.glow;
    g.position.set(0, this.planet.position.y + (tall ? 1.35 : 1.5), -R * 1.02);
    g.scale.set(R * (tall ? 5 : 4.4), R * (tall ? 2.6 : 1.9), 1);
    g.quaternion.copy(this.camera.quaternion);

    this.things.forEach((t, i) => {
      const [x, y, z] = t.place.at;
      const [a, b, c] = t.phase;
      const s = this.drift;
      const arrive = smooth(clamp01((e - 0.12 - i * 0.035) / 0.6));
      const out = 1 + (1 - arrive) * 0.75;
      const far = clamp01((z + 14) / 21);
      t.root.position.set(
        x * out * this.spread + Math.sin(s * 0.13 + a) * 0.36,
        y * (0.4 + 0.6 * out) - (1 - arrive) * 2 + Math.sin(s * 0.19 + b) * 0.42 + k * (6 + far * 15),
        z + Math.sin(s * 0.11 + c) * 0.5 - (1 - arrive) * 14
      );
      // Pushed the way the wave was going: up, and away from the record.
      const away = Math.hypot(x, z) || 1;
      t.root.position.x += (x / away) * t.bob.x * 0.4;
      t.root.position.y += t.bob.x;
      t.root.position.z += (z / away) * t.bob.x * 0.4;
      const near = smooth(t.near);
      const calm = 1 - near * 0.8;
      t.body.rotation.set(
        t.place.turn[0] * calm + Math.sin(s * 0.17 + c) * 0.13 * calm - k * 0.7 - t.bob.v * 0.018,
        t.place.turn[1] * calm + Math.sin(s * 0.15 + a) * 0.22 * calm,
        t.place.turn[2] * calm + Math.sin(s * 0.12 + b) * 0.09 * calm + t.tip.x
      );
      t.body.scale.setScalar((1 + near * 0.12) * (0.6 + 0.4 * arrive));
      t.body.position.z = near * 1.2;
      t.root.visible = arrive > 0.001 && (tall || this.spread > 0.86 || i < 5);
    });
  }

  /** Move everything on by `dt`. False when there is nothing new to draw. */
  tick(dt: number): boolean {
    if (this.disposed) return false;
    if (this.still) {
      const d = this.dirty;
      this.dirty = false;
      if (d) this.place();
      return d;
    }
    this.time += dt;
    this.open = Math.min(1, this.open + dt / 2.6);
    const m = this.heard;
    // The platter turns when there is sound, not when somebody has asked for it.
    const on = m ? m.running : this.playing;
    // 33⅓ is 3.49 radians a second; idling, it only drifts.
    this.speed = damp(this.speed, on ? 3.49 : 0.12, on ? 1.6 : 0.9, dt);
    this.push = damp(this.push, 0, 1.5, dt);
    this.spin += (this.speed * 0.42 + this.push) * dt;
    this.level = damp(this.level, m?.level ?? 0, (m?.level ?? 0) > this.level ? 30 : 5, dt);
    this.high = damp(this.high, m?.high ?? 0, 24, dt);
    this.drift += dt * (1 + this.level * 1.1);
    this.ripple(m, dt);
    this.scroll = damp(this.scroll, this.toScroll, 9, dt);
    this.at.x = damp(this.at.x, this.aim.x, 2.6, dt);
    this.at.y = damp(this.at.y, this.aim.y, 2.6, dt);
    this.wax.uniforms.uTurn.value = this.spin;
    this.wax.uniforms.uLevel.value = this.level;
    this.dust.material.uniforms.uTime.value = this.time + this.spin * 0.35;
    const u = this.dust.material.uniforms;
    u.uLevel.value = this.level;
    u.uHigh.value = this.high;
    const R = this.planet.scale.x || 1;
    for (let i = 0; i < WAVES; i++) {
      const w = this.waves[i];
      (u.uWave.value as THREE.Vector2[])[i].set(w ? 0.9 + (w.age * WAVE) / R / 2.2 : -9, w ? w.strength * Math.exp(-w.age * 1.5) : 0);
    }
    this.glow.material.uniforms.uLevel.value = Math.max(0, this.level * 0.45 + this.flare.x);
    this.rimLight.intensity = 2 + Math.max(0, this.flare.x) * 2.2;
    for (const t of this.things) {
      t.near = damp(t.near, t === this.hovered ? 1 : 0, 8, dt);
      for (const r of t.reels) r.rotation.z -= dt * (0.12 + (this.speed - 0.12) * 0.53);
      if (t.disc) t.disc.uniforms.uTurn.value = this.time * 0.3;
    }
    this.place();
    this.dirty = false;
    return true;
  }

  /** The kick leaves the record as a wave, and reaches each thing when it reaches it. */
  private ripple(m: Moment | null, dt: number) {
    // Where nothing is struck there is still a pulse, and it is softer.
    const push = m ? Math.max(m.kick, m.beat >= 0 ? (m.beat === 0 ? 0.5 : 0.3) * m.level : 0) : 0;
    if (m && m.beat >= 0) this.side = m.beat % 2 ? -1 : 1;
    if (push > 0.12 && (!this.waves[0] || this.waves[0].age > 0.09)) {
      this.waves.unshift({ age: 0, strength: push });
      this.waves.length = Math.min(this.waves.length, WAVES);
      this.flare.hit(push * 0.62);
    }
    const { x: cx, y: cy, z: cz } = this.planet.position;
    for (const w of this.waves) {
      const from = w.age * WAVE;
      w.age += dt;
      const to = w.age * WAVE;
      for (const t of this.things) {
        const [x, y, z] = t.place.at;
        // From the record's edge, not its middle.
        const d = Math.max(0, Math.hypot(x * this.spread - cx, y - cy, z - cz) - this.planet.scale.x * 0.8);
        if (d < from || d >= to) continue;
        const k = (w.strength * Math.exp(-d * 0.035)) / t.weight;
        t.bob.hit(k * 0.62);
        t.tip.hit(k * 0.075 * this.side * (x < 0 ? -1 : 1));
      }
    }
    while (this.waves.length && this.waves[this.waves.length - 1].age > 1.6) this.waves.pop();
    this.flare.step(dt);
    for (const t of this.things) {
      t.bob.step(dt);
      t.tip.step(dt);
    }
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) (mat as THREE.MeshStandardMaterial).map?.dispose?.();
      for (const mat of mats) mat.dispose();
    });
    this.env?.dispose();
    this.renderer.dispose();
  }
}
