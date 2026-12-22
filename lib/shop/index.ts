/**
 * Your crate, with a key that switches the gravity off (/experience).
 *
 * With it on, the crate stands on the label of a record the size of a room and
 * its sleeves stand in it: a finger along the tops opens a gap, a tap pulls one
 * out. With it off the crate comes up off the ground, the sleeves climb out of
 * it and hang about, and they can be thrown. They knock into each other when
 * the physics chunk (components/three/Knocks.tsx, rapier) is there to say so,
 * and until then, or without it, they drift through on springs of the same kind.
 *
 * Nothing here draws or listens: React owns the canvas and calls step().
 */
import * as THREE from "three";
import type { Moment } from "@/lib/beat/ear";
import { Spring } from "@/lib/beat/spring";
import type { SkyColours } from "@/lib/orbit";
import { colourTexture, canvas as sheet } from "@/lib/orbit/textures";
import { buildSleeve, type Drifter } from "@/lib/orbit/things";
import { discGeometry, vinylMaterial } from "@/lib/orbit/vinyl";
import { clamp, damp, lookOf, Sky, smooth, TAU, type Look } from "@/lib/room/kit";
import { sequence } from "@/lib/sleeve";
import { buildCrate, buildShade } from "./crate";
import { adrift, CRATE, flight, FLOOR, G, HOVER, lean, slot, standing, thrown, type Patch, type V3 } from "./places";

/** Something with a place and a speed. `free`: others may knock it. */
export interface Loose {
  p: THREE.Vector3;
  v: THREE.Vector3;
  q: THREE.Quaternion;
  w: THREE.Vector3;
  free: boolean;
}
/** Moves everything loose on by `dt`, knocking them together on the way. */
export type Knock = (all: readonly Loose[], crate: THREE.Object3D, dt: number) => void;

type Mode = "crate" | "adrift" | "held" | "flying";
interface Sleeve extends Loose {
  who: Drifter;
  group: THREE.Group;
  front: THREE.Mesh;
  inks: { m: THREE.MeshStandardMaterial; base: THREE.Color }[];
  mode: Mode;
  /** Seconds before it does what it has been told. */
  wait: number;
  /** Out of the crate, along it: 0 standing, 1 clear. */
  rise: Spring;
  /** Knocked by its neighbours. */
  sway: Spring;
  home: { p: THREE.Vector3; q: THREE.Quaternion };
  phase: V3;
  weight: number;
  light: number;
  /** A flight back to the crate: where from, how long it takes, how long it has been. */
  from: { p: V3; q: THREE.Quaternion; t: number; at: number } | null;
  cover: HTMLCanvasElement | null;
  slip: { group: THREE.Group; wax: THREE.ShaderMaterial; label: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>; out: Spring; turn: number } | null;
}

export interface Frame {
  w: number;
  h: number;
  /** Pixels at the foot and the head of the window with words and keys on them. */
  foot: number;
  head: number;
  /** The words and the keys themselves, in pixels, for sleeves to stay off. */
  keep: readonly { x: number; y: number; w: number; h: number }[];
}
export interface ShopOptions {
  /** A phone: fewer pixels in everything. */
  light: boolean;
  /** Nothing moves: every change is a cut. */
  still: boolean;
}

/** Clear of the crate, a sleeve has risen this far. */
const CLEAR = CRATE.h + 0.12;
const DEG = Math.PI / 180;
const X = new THREE.Vector3(1, 0, 0);
const WAVE = 5.2;

/** The camera, on the end of an arm. */
interface Arm {
  yaw: number;
  pitch: number;
  far: number;
  y: number;
  z: number;
  fov: number;
  /** How far to the right of the middle it stands, as a share of the window: clear of the words. */
  aside: number;
}

/** What turns `from` into `to`, as an axis times an angle. */
const twist = (from: THREE.Quaternion, to: THREE.Quaternion, out: THREE.Vector3, tmp: THREE.Quaternion) => {
  tmp.copy(from).invert().premultiply(to);
  if (tmp.w < 0) tmp.set(-tmp.x, -tmp.y, -tmp.z, -tmp.w);
  const s = Math.hypot(tmp.x, tmp.y, tmp.z);
  const a = 2 * Math.atan2(s, tmp.w);
  return out.set(tmp.x, tmp.y, tmp.z).multiplyScalar(s > 1e-5 ? a / s : 2);
};

export class Shop {
  readonly scene = new THREE.Group();
  readonly sky = new Sky();
  private knock: Knock | null = null;
  readonly loose: Sleeve[] = [];
  readonly crate: THREE.Group;
  gravity = true;
  held: number | null = null;
  private playing: string | null = null;

  private look: Look;
  private key = new THREE.DirectionalLight("#fff3e6", 2.1);
  private warm = new THREE.DirectionalLight("#fff", 2.2);
  private cool = new THREE.DirectionalLight("#fff", 1.2);
  private floor: THREE.ShaderMaterial;
  private label: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private spin = new THREE.Group();
  private shade = buildShade();
  private motes: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private camera: THREE.PerspectiveCamera | null = null;
  private frame: Frame = { w: 1, h: 1, foot: 0, head: 0, keep: [] };
  private arm: Arm | null = null;
  private time = 0;
  private turn = 0;
  private speed = 0;
  private level = 0;
  private flare = new Spring(2.6, 0.6);
  private waves: { age: number; strength: number }[] = [];
  private high = new Spring(0.34, 0.72);
  private fallen = 0;
  private rock = { x: new Spring(0.42, 0.42), z: new Spring(0.36, 0.38) };
  /** The finger in the crate: which sleeve, and how far the gap has opened. */
  private at: number | null = null;
  private finger = 0;
  private open = 0;
  private hand: { i: number; to: THREE.Vector3; far: number } | null = null;
  private aimed = new THREE.Vector2();
  private aim = new THREE.Vector2();
  private yaw = { to: 0, is: 0 };
  private pitch = { to: 0, is: 0 };
  private foot = 0;
  private falling = 0;
  /** How many there is sky for: the rest stay in the crate, loose in it. */
  private room = 0;
  /** Seconds since the gravity was last switched. */
  private since = 9;
  private ray = new THREE.Raycaster();
  /** Something landed, this hard, since it was last asked. */
  thud = 0;
  private changed: () => void = () => {};
  private bare = 0;
  /** Every sleeve has something printed on it. */
  get dressed() {
    return this.bare <= 0;
  }

  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private c = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private r = new THREE.Quaternion();

  constructor(
    who: readonly Drifter[],
    name: string,
    sky: SkyColours,
    private o: ShopOptions
  ) {
    this.look = lookOf(sky);
    this.crate = buildCrate(name);
    this.floor = vinylMaterial(170);
    const disc = new THREE.Mesh(discGeometry(180), this.floor);
    this.label = new THREE.Mesh(new THREE.CircleGeometry(FLOOR.label, 96), new THREE.MeshStandardMaterial({ map: colourTexture(this.print(name), 12), roughness: 0.7 }));
    this.label.position.z = 0.0008;
    this.label.receiveShadow = true;
    this.spin.add(this.label);
    const floor = new THREE.Group();
    floor.add(disc, this.spin);
    floor.scale.setScalar(FLOOR.r);
    floor.rotation.x = -Math.PI / 2;
    this.shade.position.y = 0.012;

    this.key.position.set(-3.4, 6.6, 5.2);
    this.warm.position.set(2.6, 2.2, -7);
    this.cool.position.set(-7, 1.6, -1);
    this.key.castShadow = true;
    this.key.shadow.mapSize.setScalar(1024);
    this.key.shadow.radius = o.light ? 3 : 4;
    this.key.shadow.bias = -0.0005;
    this.key.shadow.normalBias = 0.012;
    const s = this.key.shadow.camera;
    s.left = s.bottom = -2.4;
    s.right = s.top = 2.4;
    s.near = 2;
    s.far = 16;

    this.motes = this.dust(o.light ? 90 : 170);
    this.scene.add(this.sky.mesh, this.key, this.key.target, this.warm, this.cool, floor, this.shade, this.crate, this.motes);

    const rnd = sequence(29);
    this.bare = who.length;
    who.forEach((d, i) => {
      const s = buildSleeve(d, o.light ? 384 : 512, (c) => {
        const me = this.loose[i];
        if (!me) return;
        if (!me.cover) this.bare--;
        me.cover = c;
        // It has just been given its colours: remember them, for when it is in the shade.
        for (const k of me.inks) k.base = k.m.color.clone();
        if (me.slip) this.stick(me);
        this.changed();
      });
      s.group.traverse((x) => {
        if (x instanceof THREE.Mesh) x.castShadow = x.receiveShadow = true;
      });
      const inks = [...new Set((s.group.children as THREE.Mesh[]).map((x) => x.material as THREE.MeshStandardMaterial))].map((m) => ({ m, base: m.color.clone() }));
      this.loose.push({
        who: d, group: s.group, front: s.front, inks, mode: "crate", wait: 0,
        rise: new Spring(1.05, 0.78), sway: new Spring(2.4, 0.2),
        home: { p: new THREE.Vector3(), q: new THREE.Quaternion() },
        phase: [rnd() * TAU, rnd() * TAU, rnd() * TAU], weight: 0.8 + rnd() * 0.5, light: 1,
        p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), free: false,
        from: null, cover: null, slip: null,
      });
      this.scene.add(s.group);
    });
    this.setSky(sky);
    if (o.still) {
      this.gravity = false;
      this.high.x = HOVER;
    }
  }

  // ── What it is made of ─────────────────────────────────────

  /** The big record's label: whose crate this is, round and round. */
  private print(name: string): HTMLCanvasElement {
    const [c, ctx] = sheet(1024, 1024);
    const { low, sun } = this.look;
    const paper = new THREE.Color("#f6dcc6").lerp(low, 0.12).lerp(sun, 0.12);
    ctx.fillStyle = `#${paper.getHexString()}`;
    ctx.fillRect(0, 0, 1024, 1024);
    ctx.strokeStyle = "rgba(74,30,62,0.55)";
    for (const [r, w] of [[496, 3], [404, 1.5]]) {
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.arc(512, 512, r, 0, TAU);
      ctx.stroke();
    }
    ctx.fillStyle = "#4a1e3e";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 semi-expanded 40px ${getComputedStyle(document.body).fontFamily || "sans-serif"}`;
    // As many times round as fit, evenly.
    const words = `${name.toUpperCase()}   \u2022   33⅓   \u2022   PULSAR   \u2022   `;
    const letters = Array.from(words);
    const wide = letters.map((l) => ctx.measureText(l).width + 3);
    const once = wide.reduce((s, v) => s + v, 0);
    const times = Math.max(1, Math.round((TAU * 450) / once));
    const k = TAU / (once * times);
    let at = 0;
    for (let n = 0; n < times; n++)
      letters.forEach((l, i) => {
        const a = (at + wide[i] / 2) * k;
        ctx.save();
        ctx.translate(512 + Math.sin(a) * 450, 512 - Math.cos(a) * 450);
        ctx.rotate(a);
        ctx.fillText(l, 0, 0);
        ctx.restore();
        at += wide[i];
      });
    ctx.fillStyle = "#150c22";
    ctx.beginPath();
    ctx.arc(512, 512, 19, 0, TAU);
    ctx.fill();
    return c;
  }

  /** Dust in the light. It hangs when nothing pulls it, and comes down when something does. */
  private dust(n: number) {
    const rnd = sequence(5);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [(rnd() - 0.5) * 9, rnd() * 5, (rnd() - 0.6) * 8]).flat(), 3));
    g.setAttribute("aK", new THREE.Float32BufferAttribute(Array.from({ length: n * 2 }, rnd), 2));
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec2 aK; uniform float uTime, uFall, uPx; varying float vA; void main(){ vec3 p = position; p.y = mod(p.y - uFall * (0.6 + aK.x * 0.8), 5.0) - 0.1; p.x += sin(uTime * (0.11 + aK.x * 0.12) + aK.y * 40.0) * 0.3; p.z += cos(uTime * (0.09 + aK.y * 0.1) + aK.x * 40.0) * 0.3;
        vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp((0.012 + 0.02 * aK.x * aK.x) * uPx / -mv.z, 1.0, 12.0);
        vA = (0.25 + 0.75 * aK.y) * smoothstep(0.0, 0.35, p.y) * smoothstep(4.9, 4.2, p.y) * (0.6 + 0.4 * sin(uTime * (0.5 + aK.x) + aK.y * 60.0)); }`,
      fragmentShader: `uniform vec3 uInk; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(uInk * pow(max(0.0, 1.0 - d), 2.0) * vA * 0.8, 1.0);\n#include <colorspace_fragment>\n}`,
      uniforms: { uTime: { value: 0 }, uFall: { value: 0 }, uPx: { value: 1 }, uInk: { value: new THREE.Color() } },
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    return pts;
  }

  setSky(sky: SkyColours) {
    this.look = lookOf(sky);
    const { low, sun, cool, top, mid } = this.look;
    this.sky.paint(this.look);
    this.warm.color.copy(sun).lerp(low, 0.25);
    this.cool.color.copy(cool);
    this.motes.material.uniforms.uInk.value.copy(sun).lerp(new THREE.Color("#fff"), 0.4);
    this.wax(this.floor, true);
    for (const s of this.loose) if (s.slip) this.wax(s.slip.wax, false);
    this.floor.uniforms.uHaze.value.copy(mid).lerp(top, 0.3);
  }
  private wax(m: THREE.ShaderMaterial, flat: boolean) {
    const { low, sun, cool, top, mid } = this.look;
    const u = m.uniforms;
    u.uLow.value.copy(sun).multiplyScalar(0.7).lerp(low, 0.6);
    u.uTop.value.copy(top).multiplyScalar(1.3);
    u.uWax.value.set("#0a0910").lerp(this.b2.copy(top).multiplyScalar(0.16), 0.35);
    u.uReach.value = flat ? 0.5 : 0.62;
    u.uGraze.value = flat ? 1 : 0;
    const l = u.uLightDir.value as THREE.Vector3[];
    l[0].set(0.1, flat ? 0.4 : 0.6, flat ? -1 : -0.7);
    l[1].set(-1, 0.62, flat ? -0.1 : 0.5);
    l[2].set(1, 0.55, flat ? 0.05 : 0.7);
    u.uLightColour.value = [sun.clone().multiplyScalar(flat ? 1 : 0.9), cool.clone().multiplyScalar(0.6), low.clone().multiplyScalar(0.6)];
    u.uHaze.value.copy(mid);
  }
  private b2 = new THREE.Color();

  // ── The window ─────────────────────────────────────────────

  /** The window's shape, and which parts of it are spoken for. */
  fit(camera: THREE.PerspectiveCamera, frame: Frame) {
    const first = !this.camera;
    this.camera = camera;
    this.frame = frame;
    if (first) this.foot = frame.foot;
    if (first && !this.arm) this.arm = { ...this.want() };
    this.settle();
    if (first) for (const s of this.loose) this.put(s);
    this.motes.material.uniforms.uPx.value = frame.h / 2 / Math.tan((this.want().fov * DEG) / 2);
    this.cut();
  }

  private get tall() {
    return this.frame.w / this.frame.h < 0.85;
  }
  private want(): Arm {
    const { tall } = this;
    const { w, h, foot, head } = this.frame;
    const fov = tall ? 36 : 30;
    const half = Math.tan((fov * DEG) / 2);
    const clear = Math.max(0.3, (h - foot - head) / h);
    // Half of what must be in the picture, up and across.
    const [high, wide] = this.gravity ? [1.12, tall ? 0.98 : 1.7] : [1.9, tall ? 1.6 : 2.6];
    const far = Math.max(high / half / clear, wide / half / (w / h));
    const aside = w < 768 ? 0 : clamp((w - 600) / 6000, 0, 0.1);
    return this.gravity
      ? { yaw: tall ? 0.2 : 0.42, pitch: (tall ? 27 : 24) * DEG, far, y: 0.6, z: 0, fov, aside }
      : { yaw: 0.16, pitch: (tall ? 13 : 9.5) * DEG, far, y: tall ? 1.35 : 1.3, z: 0, fov, aside: aside * 0.35 };
  }

  /** Points the camera down an arm. */
  private point(arm: Arm, foot: number, cam: THREE.PerspectiveCamera) {
    const { w, h, head } = this.frame;
    const cp = Math.cos(arm.pitch);
    cam.fov = arm.fov;
    cam.aspect = w / h;
    cam.position.set(Math.sin(arm.yaw) * cp * arm.far, arm.y + Math.sin(arm.pitch) * arm.far, arm.z + Math.cos(arm.yaw) * cp * arm.far);
    cam.lookAt(0, arm.y, arm.z);
    cam.near = 0.3;
    cam.far = 60;
    cam.setViewOffset(w, h, -arm.aside * w, (foot - head) / 2, w, h);
    cam.updateMatrixWorld();
  }

  private scout = new THREE.PerspectiveCamera();
  /** Finds everybody a place to float, for this window. */
  private settle() {
    const { w, h, foot, keep } = this.frame;
    this.room = this.tall ? 7 : Math.round(clamp((w * h) / 92000, 8, 17));
    if (this.o.still && !this.gravity) this.loose.forEach((s, i) => s.mode !== "held" && (s.mode = i < this.room ? "adrift" : "crate"));
    const was = this.gravity;
    this.gravity = false;
    const arm = this.want();
    this.gravity = was;
    const cam = this.scout;
    this.point(arm, foot, cam);
    const half = Math.tan((arm.fov * DEG) / 2);
    const patches: Patch[] = keep.map((k) => ({ x: ((k.x + k.w / 2) / w) * 2 - 1, y: 1 - ((k.y + k.h / 2) / h) * 2, w: k.w / w, h: k.h / h }));
    // The crate itself, wherever that is on the window.
    const mid = this.a.set(0, HOVER + 0.7, 0).project(cam);
    const s = 1 / (arm.far * half);
    patches.push({ x: mid.x, y: mid.y, w: (0.86 * s) / (w / h), h: 0.8 * s });
    const near = Math.max(this.hold(cam).far + 0.9, arm.far * 0.72);
    const spots = adrift(this.loose.length, {
      aspect: w / h, half, near, far: Math.max(near + 2.5, arm.far * 1.45), keep: patches,
      clear: (p) => {
        const at = this.reach(cam, p.x, p.y, p.far, this.b);
        return Math.hypot(at.x, at.z) > FLOOR.r + 0.5 || at.y > 0.75;
      },
    });
    spots.forEach((p, i) => {
      const s = this.loose[i];
      this.reach(cam, p.x, p.y, p.far, s.home.p);
      s.home.q.copy(cam.quaternion).multiply(this.q.setFromEuler(new THREE.Euler(...p.turn)));
    });
  }
  /** The point `far` away along the line through (x, y) on the window. */
  private reach(cam: THREE.PerspectiveCamera, x: number, y: number, far: number, out: THREE.Vector3) {
    out.set(x, y, 0.5).unproject(cam).sub(cam.position);
    const ahead = this.c.set(0, 0, -1).applyQuaternion(cam.quaternion);
    return out.multiplyScalar(far / out.dot(ahead)).add(cam.position);
  }
  /** Where one is held up to be looked at: how far off, and where on the window. */
  private hold(cam: THREE.PerspectiveCamera): { far: number; x: number; y: number } {
    const { w, h, foot, head } = this.frame;
    const half = Math.tan((cam.fov * DEG) / 2);
    const clear = (h - foot - head) / h;
    const far = Math.max(1 / (2 * half * clear * 0.74), 1 / (2 * half * (w / h) * (this.tall ? 0.7 : 0.4)));
    // To the left, so its record has somewhere to come out.
    return { far, x: (-0.2 / (far * half)) * (h / w), y: (foot - head) / h };
  }

  /** Physics, once it has loaded; null when it goes. */
  setKnock(k: Knock | null) {
    this.knock = k;
  }
  /** Which of them is on, if any. */
  setPlaying(id: string | null) {
    this.playing = id;
    this.changed();
  }
  /** Told when there is something new to draw, for whoever only draws when there is. */
  onChange(f: () => void) {
    this.changed = f;
  }

  // ── What a hand does ───────────────────────────────────────

  setGravity(on: boolean) {
    if (on === this.gravity) return;
    this.gravity = on;
    this.at = null;
    this.hand = null;
    this.yaw.to = this.pitch.to = 0;
    if (this.o.still) {
      this.high.x = on ? 0 : HOVER;
      this.arm = { ...this.want() };
      this.loose.forEach((s, i) => s.mode !== "held" && (s.mode = on || i >= this.room ? "crate" : "adrift"));
      return this.cut();
    }
    this.fallen = 0;
    this.since = 0;
    if (on) this.high.v = 0;
    const up = this.loose.filter((s) => s.mode === "adrift").length;
    let k = 0;
    this.loose.forEach((s, i) => {
      if (i === this.held) return;
      // Out from the front, so each has a clear way up; back in from the back.
      if (!on) s.wait = 0.25 + i * 0.1;
      else if (s.mode === "adrift") s.wait = 0.08 + (up - ++k) * 0.075;
    });
  }

  /** Bring one close, or put back the one that is. */
  pick(i: number | null) {
    if (i === this.held || (i !== null && !this.loose[i])) return;
    const was = this.held === null ? null : this.loose[this.held];
    this.held = i;
    if (was) {
      was.wait = 0;
      if (this.o.still) was.mode = this.gravity || this.loose.indexOf(was) >= this.room ? "crate" : "adrift";
      else if (this.gravity) this.fly(was, this.loose.indexOf(was));
      else was.mode = "adrift";
    }
    if (i !== null) {
      const s = this.loose[i];
      s.wait = 0;
      s.from = null;
      if (s.mode !== "crate" || this.o.still) s.mode = "held";
      this.at = null;
    }
    this.cut();
  }

  /** What is under a point on the window, -1 to 1 each way. */
  under(x: number, y: number): { i: number; crated: boolean } | null {
    const cam = this.camera;
    if (!cam) return null;
    this.ray.setFromCamera(this.aimed.set(x, y), cam);
    // In a crate that hovers they can be got at one by one; landed, their tops are one long thing (below).
    const hit = this.ray.intersectObjects(this.loose.filter((s) => s.mode !== "crate" || !this.gravity).map((s) => s.group), true)[0];
    const i = hit ? this.loose.findIndex((s) => s.group === hit.object.parent) : -1;
    if (!this.gravity) return i < 0 ? null : { i, crated: this.loose[i].mode === "crate" };
    const crated = this.along();
    if (i >= 0 && (crated === null || this.loose[i].mode === "held" || hit.distance < cam.position.distanceTo(this.crate.position) - 0.8)) return { i, crated: false };
    return crated === null ? null : { i: crated, crated: true };
  }
  /**
   * Which sleeve in the crate the ray is over. Not the one it hits: they lean
   * out of the way of a finger, and the answer mustn't change because they did.
   */
  private along(): number | null {
    const n = this.loose.length;
    if (!n) return null;
    const o = this.ray.ray.origin;
    const d = this.ray.ray.direction;
    const half = CRATE.w / 2 + 0.06;
    // The tops of them, as one flat thing; then the face of the front one, and the crate's.
    const t = (this.crate.position.y + 0.99 - o.y) / d.y;
    const top = this.a.copy(o).addScaledVector(d, t);
    const [first, last] = [slot(0, n), slot(n - 1, n)];
    if (t > 0 && Math.abs(top.x) < half && top.z < first + 0.02 && top.z > last - 0.3) return clamp(Math.round((first - 0.13 - top.z) / Math.max(0.001, (first - last) / Math.max(1, n - 1))), 0, n - 1);
    const f = (first - o.z) / d.z;
    const face = this.a.copy(o).addScaledVector(d, f);
    return f > 0 && Math.abs(face.x) < half && face.y > 0 && face.y < 1.02 ? 0 : null;
  }
  /** A finger along the tops of them; null when it leaves. */
  touch(i: number | null) {
    if (i !== null && this.loose[i]?.mode !== "crate") return;
    if (this.at === null && i !== null && this.open < 0.05) this.finger = i;
    this.at = i;
  }
  get touched() {
    return this.at;
  }

  grab(i: number, x: number, y: number) {
    const s = this.loose[i];
    if (this.o.still || !this.camera || s.mode !== "adrift") return;
    const ahead = this.a.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    this.hand = { i, to: s.p.clone(), far: this.b.copy(s.p).sub(this.camera.position).dot(ahead) };
    this.drag(x, y);
  }
  drag(x: number, y: number) {
    if (this.hand && this.camera) this.reach(this.camera, x, y, this.hand.far, this.hand.to);
  }
  letGo() {
    this.hand = null;
  }
  get grabbed() {
    return this.hand !== null;
  }
  /** Walk round it, in pixels. */
  walk(dx: number, dy: number) {
    const k = 2.6 / Math.min(this.frame.w, this.frame.h);
    this.yaw.to = clamp(this.yaw.to - dx * k, -1.15, 1.15);
    this.pitch.to = clamp(this.pitch.to + dy * k * 0.7, this.gravity ? -0.24 : -0.12, 0.5);
    this.cut();
  }
  /** Where the pointer is, for things to turn a little towards. */
  aimAt(x: number, y: number) {
    this.aim.set(x, y);
  }

  // ── What moves it ──────────────────────────────────────────

  /** With nothing allowed to move, a change is simply made. */
  private cut() {
    if (!this.o.still || !this.camera) return;
    this.arm = { ...this.want() };
    this.yaw.is = this.yaw.to;
    this.pitch.is = this.pitch.to;
    this.point(this.reachArm(), this.frame.foot, this.camera);
    this.raise(0);
    for (const s of this.loose) this.put(s);
    this.changed();
  }
  /** Puts one where it is going. */
  private put(s: Sleeve) {
    const i = this.loose.indexOf(s);
    if (s.mode === "crate") {
      s.rise.x = s.rise.v = 0;
      this.stand(s, i, 0);
    } else if (s.mode === "held" && this.camera) this.shown(this.camera, s.p, s.q);
    else {
      s.p.copy(s.home.p);
      s.q.copy(s.home.q);
    }
    s.v.set(0, 0, 0);
    s.w.set(0, 0, 0);
  }
  private reachArm(): Arm {
    const a = this.arm!;
    return { ...a, yaw: a.yaw + this.yaw.is, pitch: Math.max(0.03, a.pitch + this.pitch.is) };
  }

  /** Standing in the crate, wherever the crate has got to. */
  private stand(s: Sleeve, i: number, dt: number) {
    const n = this.loose.length;
    const a = lean(i, n, this.open > 0.002 ? this.finger : null, this.open) + (dt ? s.sway.x : 0);
    const [x, y, z] = standing(slot(i, n), a, s.rise.x);
    this.b.copy(s.p);
    s.p.set(x, y, z).applyMatrix4(this.crate.matrixWorld);
    s.q.copy(this.crate.quaternion).multiply(this.q.setFromAxisAngle(X, a));
    if (dt) s.v.copy(s.p).sub(this.b).divideScalar(dt);
    s.free = false;
  }

  /** Sends one back to the crate, over the rim and down. */
  private fly(s: Sleeve, i: number) {
    const to = standing(slot(i, this.loose.length), lean(i, this.loose.length, null, 0));
    const p = s.p.toArray() as V3;
    s.mode = "flying";
    s.free = false;
    s.from = { p, q: s.q.clone(), t: flight(p, to), at: 0 };
  }

  /** Where the held one goes, facing whoever is looking. */
  private shown(cam: THREE.PerspectiveCamera, p: THREE.Vector3, q: THREE.Quaternion) {
    const h = this.hold(cam);
    // `y` is measured on the shifted window, so the middle of what's clear is there.
    this.reach(cam, h.x, h.y, h.far, p);
    q.copy(cam.quaternion);
  }

  private raise(dt: number) {
    const c = this.crate;
    if (!this.gravity) this.high.step(dt, HOVER);
    else if (dt && (this.high.x > 0 || this.fallen)) {
      // Down, and once or twice up again.
      this.fallen -= G * dt;
      this.high.x += this.fallen * dt;
      if (this.high.x <= 0) {
        const hard = -this.fallen;
        this.high.x = 0;
        this.fallen = hard > 0.7 ? hard * 0.24 : 0;
        if (hard > 0.7) {
          this.thud = Math.max(this.thud, Math.min(1, hard / 4));
          for (const s of this.loose) if (s.mode === "crate") s.sway.hit((0.02 + 0.02 * s.weight) * (hard / 4));
        }
      }
    }
    const up = clamp(this.high.x / HOVER);
    const t = this.time;
    // Off the ground it tips towards you, so you can see in.
    this.rock.x.step(dt, this.gravity ? 0 : 0.2 + Math.sin(t * 0.31) * 0.035);
    this.rock.z.step(dt, this.gravity ? 0 : -0.05 + Math.sin(t * 0.23 + 1) * 0.05);
    if (this.o.still) [this.rock.x.x, this.rock.z.x] = this.gravity ? [0, 0] : [0.2, -0.05];
    c.position.set(0, 0.052 + this.high.x + Math.sin(t * 0.43) * 0.035 * up * (this.o.still ? 0 : 1), 0);
    c.rotation.set(this.rock.x.x * up, 0, this.rock.z.x * up);
    c.updateMatrixWorld();
    const s = this.shade;
    s.scale.set(CRATE.w * (2.25 + up * 0.9), CRATE.d * (1.95 + up * 0.8), 1);
    s.material.opacity = 0.92 - up * 0.5;
  }

  step(dt: number, m: Moment) {
    const cam = this.camera;
    if (!cam || !this.arm) return;
    if (this.o.still) return this.paint(0);
    this.time += dt;

    // ── The music ──
    this.level = damp(this.level, m.running ? m.level : 0, 6, dt);
    if (m.kick > 0.25) {
      this.flare.hit(m.kick * 0.5);
      if (this.waves.length < 5) this.waves.push({ age: 0, strength: m.kick });
      this.high.v += this.gravity ? 0 : m.kick * 0.1;
    }
    this.flare.step(dt);
    for (const w of this.waves) w.age += dt;
    this.waves = this.waves.filter((w) => w.age < 2.6);
    this.speed = damp(this.speed, this.gravity ? 0 : m.running ? 0.85 : 0.14, 1.1, dt);
    this.turn = (this.turn + this.speed * dt) % TAU;
    this.falling += (this.gravity ? 0.16 : 0.004) * dt;

    // ── The camera ──
    const to = this.want();
    const arm = this.arm;
    // It lets them get on their way first.
    this.since += dt;
    const k = 1 - Math.exp(-(this.gravity ? 2.4 * smooth((this.since - 0.35) / 1.1) : 1.25 * smooth(this.since / 0.8)) * dt);
    for (const f of ["yaw", "pitch", "far", "y", "z", "fov", "aside"] as const) arm[f] += (to[f] - arm[f]) * k;
    this.yaw.is = damp(this.yaw.is, this.yaw.to + this.aim.x * 0.05, 6, dt);
    this.pitch.is = damp(this.pitch.is, this.pitch.to - this.aim.y * 0.03, 6, dt);
    this.foot = damp(this.foot, this.frame.foot, 4, dt);
    this.point(this.reachArm(), this.foot, cam);

    // ── The crate, and the finger in it ──
    this.raise(dt);
    this.open = damp(this.open, this.at === null ? 0 : 1, this.at === null ? 7 : 11, dt);
    if (this.at !== null) this.finger = damp(this.finger, this.at, 16, dt);

    this.loose.forEach((s, i) => this.drive(s, i, dt, cam));
    if (this.knock) this.knock(this.loose, this.crate, dt);
    else
      for (const s of this.loose)
        if (s.free) {
          s.p.addScaledVector(s.v, dt);
          const a = s.w.length();
          if (a > 1e-5) s.q.premultiply(this.q.setFromAxisAngle(this.a.copy(s.w).divideScalar(a), a * dt)).normalize();
        }
    this.paint(dt);
  }

  /** Works out how fast one should be going; the free ones are moved afterwards, all together. */
  private drive(s: Sleeve, i: number, dt: number, cam: THREE.PerspectiveCamera) {
    s.sway.step(dt);
    if (s.wait > 0 && (s.wait -= dt) <= 0) {
      s.wait = 0;
      if (this.gravity && s.mode === "adrift") this.fly(s, i);
    }
    const mine = i === this.held;

    if (s.mode === "flying") {
      const f = s.from!;
      f.at += dt;
      const n = this.loose.length;
      const a = lean(i, n, null, 0);
      const to = standing(slot(i, n), a);
      to[1] += this.crate.position.y;
      const [x, y, z] = thrown(f.p, to, f.t, f.at);
      this.b.copy(s.p);
      s.p.set(x, y, z);
      s.v.copy(s.p).sub(this.b).divideScalar(dt);
      s.q.copy(f.q).slerp(this.q.setFromAxisAngle(X, a), smooth(f.at / f.t / 0.72));
      if (f.at < f.t) return;
      // Home. It gives, and so do the ones it lands against.
      s.mode = "crate";
      s.from = null;
      s.rise.x = 0;
      s.rise.v = 0.55;
      this.thud = Math.max(this.thud, 0.5);
      this.loose.forEach((o, j) => {
        const d = Math.abs(i - j);
        if (o.mode === "crate" && d < 7) o.sway.hit(((j < i ? 1 : -1) * 0.034) / (1 + d * 0.8));
      });
      return;
    }

    if (s.mode === "crate") {
      const out = mine || (!this.gravity && s.wait === 0 && i < this.room);
      // With nothing to hold them, the ones that stay come up a little and ride there.
      const ride = this.gravity ? 0 : 0.05 + 0.13 * (1 + Math.sin(this.time * 0.35 + s.phase[0]) * 0.6);
      const on = s.who.id === this.playing;
      // The one under the finger comes up to meet it; the one that is playing stands a little proud.
      const near = clamp(1 - Math.abs(i - this.finger) * 1.6) * this.open;
      s.rise.step(dt, out ? 1.35 : near * 0.13 + (on ? 0.09 : 0) + ride);
      if (s.rise.x < 0) {
        s.rise.x = 0;
        s.rise.v *= -0.3;
      }
      this.stand(s, i, dt);
      if (!out || s.rise.x < CLEAR) return;
      s.mode = mine ? "held" : "adrift";
      s.v.multiplyScalar(0.42);
      s.w.set(0, 0, 0);
    }

    // ── In the air ──
    const held = s.mode === "held";
    const hand = this.hand?.i === i ? this.hand : null;
    s.free = !held;
    const [a, b, c] = s.phase;
    const t = this.time;
    let [hz, ease, turnHz] = [0.105, 0.62, 0.1];
    if (held) {
      this.shown(cam, this.a, this.r);
      // It turns a little to the pointer, as a thing in your hand does.
      this.r.multiply(this.q.setFromEuler(new THREE.Euler(-this.aim.y * 0.12 + Math.sin(t * 0.7) * 0.012, this.aim.x * 0.2 + Math.sin(t * 0.53) * 0.02, 0)));
      [hz, ease, turnHz] = [0.95, 0.9, 1.1];
    } else {
      this.a.copy(s.home.p);
      this.a.x += Math.sin(t * 0.13 + a) * 0.16;
      this.a.y += Math.sin(t * 0.17 + b) * 0.2;
      this.a.z += Math.sin(t * 0.11 + c) * 0.2;
      this.r.copy(s.home.q).multiply(this.q.setFromEuler(new THREE.Euler(Math.sin(t * 0.16 + c) * 0.1, Math.sin(t * 0.14 + a) * 0.18, Math.sin(t * 0.12 + b) * 0.08)));
      if (hand) {
        this.a.copy(hand.to);
        [hz, ease, turnHz] = [2.6, 0.9, 0.5];
      }
    }
    // Let go of, and not yet caught: it starts to drop.
    const dropping = s.free && this.gravity;
    if (dropping) {
      s.v.y -= G * 0.3 * dt;
      hz = 0.02;
    }
    const w0 = hz * TAU;
    // Eased in exactly, so a late frame can't throw it.
    const slow = Math.exp(-2 * ease * w0 * dt);
    this.b.copy(this.a).sub(s.p).multiplyScalar(w0 * w0 * dt);
    s.v.add(this.b).multiplyScalar(slow);
    const w1 = turnHz * TAU;
    twist(s.q, this.r, this.c, this.q);
    s.w.addScaledVector(this.c, w1 * w1 * dt).multiplyScalar(Math.exp(-2 * (held ? 0.9 : 0.5) * w1 * dt));

    if (s.free) {
      // Each kick goes out from the record, and lifts what it passes.
      const far = Math.hypot(s.p.x, s.p.z);
      for (const wave of this.waves) {
        const was = (wave.age - dt) * WAVE;
        if (was > far || wave.age * WAVE <= far) continue;
        const hit = (wave.strength * 0.5) / s.weight / (1 + far * 0.12);
        s.v.y += hit;
        s.v.x += (s.p.x / (far || 1)) * hit * 0.5;
        s.v.z += (s.p.z / (far || 1)) * hit * 0.5;
        s.w.x += hit * 0.5 * Math.sin(a * 7);
        s.w.z += hit * 0.5 * Math.cos(b * 7);
      }
    } else {
      s.p.addScaledVector(s.v, dt);
      const turn = s.w.length();
      if (turn > 1e-5) s.q.premultiply(this.q.setFromAxisAngle(this.c.copy(s.w).divideScalar(turn), turn * dt)).normalize();
    }
  }

  // ── What it looks like ─────────────────────────────────────

  private paint(dt: number) {
    const { still } = this.o;
    const some = this.held !== null;
    this.loose.forEach((s, i) => {
      s.group.position.copy(s.p);
      s.group.quaternion.copy(s.q);
      // With one held up, the rest stand in its shade.
      const light = some && i !== this.held ? 0.34 : 1;
      s.light = still ? light : damp(s.light, light, 5, dt);
      for (const k of s.inks) {
        k.m.color.copy(k.base).multiplyScalar(s.light);
        k.m.envMapIntensity = s.light;
      }
      this.record(s, i, dt);
    });

    this.spin.rotation.z = -this.turn;
    const f = this.floor.uniforms;
    f.uTurn.value = -this.turn;
    f.uLevel.value = this.level + Math.max(0, this.flare.x) * 0.6;
    const u = this.motes.material.uniforms;
    u.uTime.value = this.time;
    u.uFall.value = this.falling;

    // ── The sky turns with the camera ──
    const arm = this.reachArm();
    const s = this.sky.mesh.material.uniforms;
    const up = clamp(this.high.x / HOVER);
    s.uAspect.value = this.frame.w / this.frame.h;
    s.uRound.value = (this.time / 48) % 1;
    s.uLine.value = 0.62 - up * 0.5;
    s.uGlow.value = 0.6;
    s.uFlare.value = Math.max(0, this.flare.x) * 0.7 + this.level * 0.3;
    s.uGlowAll.value = 0.9;
    s.uPlace.value.set(5.2, 1, 1.15, 0.55);
    s.uLook.value.set(arm.yaw * 0.55, (arm.pitch - (this.gravity ? 24 : 9.5) * DEG) * -0.8);
  }

  /** The record itself, which comes out of the sleeve you are holding, and of the one that is on. */
  private record(s: Sleeve, i: number, dt: number) {
    const on = s.who.id !== undefined && s.who.id === this.playing;
    const out = i === this.held && s.mode === "held" ? 0.44 : on && s.mode === "adrift" ? 0.3 : 0;
    if (!s.slip) {
      if (!out) return;
      const wax = vinylMaterial(96);
      this.wax(wax, false);
      const group = new THREE.Group();
      const disc = new THREE.Mesh(discGeometry(120), wax);
      const label = new THREE.Mesh(new THREE.CircleGeometry(0.335, 64), new THREE.MeshStandardMaterial({ color: "#f3cdb4", roughness: 0.66 }));
      label.position.z = 0.004;
      const hole = new THREE.Mesh(new THREE.CircleGeometry(0.021, 24), new THREE.MeshBasicMaterial({ color: "#0c0818" }));
      hole.position.z = 0.006;
      label.add(hole);
      group.add(disc, label);
      group.scale.setScalar(0.478);
      s.group.add(group);
      s.slip = { group, wax, label, out: new Spring(0.8, 0.85), turn: 0 };
      this.stick(s);
    }
    const p = s.slip;
    if (this.o.still) p.out.x = out;
    else p.out.step(dt, out);
    p.group.visible = p.out.x > 0.004;
    p.group.position.x = p.out.x;
    if (on && dt) p.turn = (p.turn + dt * 3.49) % TAU;
    p.label.rotation.z = -p.turn;
    p.wax.uniforms.uTurn.value = -p.turn;
    p.wax.uniforms.uLevel.value = on ? this.level : 0;
  }
  /** Its label is the middle of its cover. */
  private stick(s: Sleeve) {
    if (!s.slip || !s.cover) return;
    const m = s.slip.label.material;
    m.map?.dispose();
    m.map = colourTexture(s.cover, 8);
    m.color.set("#ffffff");
    m.needsUpdate = true;
  }

  dispose() {
    this.knock = null;
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      for (const m of [mesh.material].flat()) {
        if (!m) continue;
        for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
        m.dispose();
      }
    });
    this.key.shadow.map?.dispose();
  }
}
