/**
 * The listening room: one scene at a time, full screen, moved by the song that
 * is on. This holds what they share (sky, light, camera, finish) and hands each
 * one the music (lib/beat). See LOOKDEV.md for what each is meant to look like.
 */
import * as THREE from "three";
import { Spring } from "@/lib/beat/spring";
import { after, Ear, type Sound } from "@/lib/beat/ear";
import { scoreOf } from "@/lib/beat/score";
import type { Hit, Score } from "@/lib/beat/analyse";
import type { SkyColours } from "@/lib/orbit";
import { Finish } from "./finish";
import { clamp, damp, lookOf, reflections, ROUND, smooth, Sky, TAU, type Act, type Feed, type Look, type View } from "./kit";
import { breath, heartbeat } from "./quiet";
import { Current } from "./current";
import { Groove } from "./groove";
import { Sand } from "./sand";
import { Fourth } from "./fourth";

export type ActName = "current" | "groove" | "sand" | "fourth";

export interface RoomOptions {
  dpr: number;
  /** Fewer grains and no soft shadows: phones. */
  light: boolean;
  /** Nobody wants it moving: one picture, and that is all. */
  still?: boolean;
  preserve?: boolean;
}

export interface Mark {
  name: string;
  x: number;
  y: number;
  /** 0 to 1: how much it should show. */
  show: number;
}

const MAKE: Record<ActName, (o: { light: boolean }) => Act> = {
  current: (o) => new Current(o),
  groove: (o) => new Groove(o),
  sand: (o) => new Sand(o),
  fourth: (o) => new Fourth(o),
};

export class Room {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(26, 1, 0.1, 200);
  private finish: Finish;
  private sky = new Sky();
  private look: Look;
  private env: THREE.Texture | null = null;
  private key = new THREE.DirectionalLight("#fff", 1.7);
  private rimWarm = new THREE.DirectionalLight("#fff", 1.9);
  private rimCool = new THREE.DirectionalLight("#fff", 1.5);
  private act: Act;
  private name: ActName;
  private next: ActName | null = null;
  /** 1 shown, 0 dark: scenes change through the dark, like slides. */
  private shown = 0;
  private ear = new Ear(0.02);
  private time = 0;
  private quietAt = 0;
  private w = 1;
  private h = 1;
  private yaw = 0;
  private pitch = 0;
  private toYaw = 0;
  private toPitch = 0;
  private arm = 0;
  private bump = new Spring(2.6, 0.5);
  private feed: Feed;
  private view: View;
  private ray = new THREE.Raycaster();
  private v = new THREE.Vector3();
  disposed = false;

  constructor(
    canvas: HTMLCanvasElement,
    sky: SkyColours,
    first: ActName,
    private o: RoomOptions
  ) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance", preserveDrawingBuffer: o.preserve });
    this.renderer = r;
    r.setPixelRatio(1);
    r.toneMapping = THREE.NoToneMapping;
    r.outputColorSpace = THREE.LinearSRGBColorSpace; // Finish does the last step.
    r.shadowMap.enabled = !o.light;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.finish = new Finish(o.light ? 2 : 4, !o.light);
    this.scene.add(this.sky.mesh, this.key, this.key.target, this.rimWarm, this.rimCool);
    this.key.position.set(-5, 11, 5);
    this.rimWarm.position.set(7, 1.5, -6);
    this.rimCool.position.set(-8, 2, -2.5);
    if (!o.light) {
      this.key.castShadow = true;
      this.key.shadow.mapSize.set(2048, 2048);
      this.key.shadow.radius = 7;
      this.key.shadow.bias = -0.0004;
      this.key.shadow.normalBias = 0.02;
      const c = this.key.shadow.camera;
      c.left = c.bottom = -5.5;
      c.right = c.top = 5.5;
      c.near = 2;
      c.far = 26;
    }
    this.look = lookOf(sky);
    this.name = first;
    this.act = MAKE[first](o);
    this.scene.add(this.act.group);
    this.setSky(sky);
    this.view = this.act.view(1);
    this.feed = { moment: this.ear.now, score: null, at: 0, dt: 0, time: 0, round: 0, hits: (a, b) => this.strikes(a, b) };
    if (o.still) this.shown = 1;
  }

  setSky(s: SkyColours) {
    this.look = lookOf(s);
    this.sky.paint(this.look);
    this.env?.dispose();
    this.env = reflections(this.renderer, this.look);
    this.scene.environment = this.env;
    this.scene.environmentIntensity = 0.5;
    const w = new THREE.Color("#fff3e6");
    this.key.color.copy(w);
    this.rimWarm.color.copy(this.look.sun).lerp(this.look.low, 0.35);
    this.rimCool.color.copy(this.look.cool);
    this.act.paint(this.look);
  }

  get showing(): ActName {
    return this.next ?? this.name;
  }

  show(name: ActName) {
    if (name === this.showing) return;
    this.next = name === this.name ? null : name;
    if (this.o.still) this.change();
  }
  private change() {
    if (!this.next) return;
    this.scene.remove(this.act.group);
    this.act.dispose();
    this.name = this.next;
    this.next = null;
    this.act = MAKE[this.name](this.o);
    this.act.paint(this.look);
    this.scene.add(this.act.group);
    this.yaw = this.toYaw = this.pitch = this.toPitch = 0;
    this.arm = 0;
  }

  resize(w: number, h: number, dpr = this.o.dpr) {
    this.o.dpr = dpr;
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.renderer.setSize(Math.round(this.w * dpr), Math.round(this.h * dpr), false);
    this.finish.resize(Math.round(this.w * dpr), Math.round(this.h * dpr));
    this.camera.aspect = this.w / this.h;
    this.arm = 0;
  }

  /** How much of the foot of the page is spoken for, in pixels, and how far to stand aside for words on the left (or, less than nothing, on the right). */
  setFoot(px: number, left = 0) {
    this.toFoot = clamp(px, 0, this.h * 0.55);
    this.toLeft = clamp(left, -this.w * 0.2, this.w * 0.2);
    if (this.o.still || !this.arm) [this.foot, this.left] = [this.toFoot, this.toLeft];
  }
  /** The name of the site and its keys, over the top of it. */
  private get head() {
    return Math.min(52, this.h * 0.07);
  }
  /** Being filmed for a loop (scripts/motion/render-room.mjs): what only happens once has to happen every time round. */
  film = false;
  private foot = 0;
  private toFoot = 0;
  private left = 0;
  private toLeft = 0;

  /** A hand across the glass, in pixels. */
  drag(dx: number, dy: number) {
    const k = 3.4 / Math.min(this.w, this.h);
    if (this.act.drag?.(dx * k, dy * k)) return;
    this.toYaw = clamp(this.toYaw - dx * k, -this.view.yaws, this.view.yaws);
    this.toPitch = clamp(this.toPitch + dy * k * 0.7, this.view.pitches[0], this.view.pitches[1]);
  }
  tap(x: number, y: number) {
    this.ray.setFromCamera(new THREE.Vector2((x / this.w) * 2 - 1, 1 - (y / this.h) * 2), this.camera);
    this.act.tap?.(this.ray);
  }

  private strikes(from: number, to: number): readonly Hit[] {
    const { score, at } = this.feed;
    if (!score) return [];
    // The quiet score goes round, so what is nearly due may be at its start.
    const list = score.kicks;
    const a = after(list, at + from);
    const b = after(list, at + to);
    const out = list.slice(a, b).map((k) => ({ t: k.t - at, strength: k.strength }));
    if (this.quiet && list.length)
      for (const k of list) {
        for (const by of [-ROUND, ROUND]) {
          const t = k.t + by - at;
          if (t > from && t <= to) out.push({ t, strength: k.strength });
        }
      }
    return out;
  }
  private quiet = true;

  /** `sound` is what the player says is on; null when it is saying nothing. `past` is how long it has really been, if `dt` was cut short. */
  tick(sound: Sound | null, dt: number, past = dt) {
    const f = this.feed;
    this.time += dt;
    f.dt = dt;
    f.time = this.time;
    f.round = (this.time / ROUND) % 1;
    f.film = this.film;
    const on = Boolean(sound?.running);
    const score = on && sound!.url ? scoreOf(sound!.url) : null;
    this.quiet = !on || !score;
    if (score) {
      f.moment = this.ear.read(sound, dt);
      f.score = score;
      f.at = f.moment.at;
    } else {
      this.quietAt = (this.quietAt + dt) % ROUND;
      f.score = on ? breath() : heartbeat();
      f.moment = this.ear.recite(f.score, this.quietAt, dt);
      f.at = this.quietAt;
    }
    if (this.next && this.shown < 0.01) this.change();
    // By the clock on the wall: a slow machine mustn't sit in the dark.
    this.shown = this.o.still ? 1 : clamp(this.shown + (this.next ? -past * 3.2 : past * 1.5));
    this.act.step(f);

    // ── Camera ──
    this.foot = damp(this.foot, this.toFoot, 3, dt);
    this.left = damp(this.left, this.toLeft, 2.2, dt);
    const clear = this.h - this.foot - this.head;
    const aspect = this.w / this.h;
    const v = this.act.view(this.w / clear);
    const first = this.arm === 0;
    this.camera.fov = v.fov;
    const half = Math.tan((v.fov * Math.PI) / 360);
    // Standing aside for the words leaves less room on the other side.
    const arm = Math.max((v.high / half) * (this.h / clear), ((v.wide / half / aspect) * this.w) / (this.w - Math.abs(this.left) * 2));
    this.arm = first ? arm : damp(this.arm, arm, 3, dt);
    if (first) this.view = v;
    else {
      const k = 1 - Math.exp(-3 * dt);
      this.view = { ...v, at: v.at.map((n, i) => this.view.at[i] + (n - this.view.at[i]) * k) as View["at"], yaw: this.view.yaw + (v.yaw - this.view.yaw) * k, pitch: this.view.pitch + (v.pitch - this.view.pitch) * k };
    }
    // It holds still the way a person does, which is not quite.
    const a = f.round * TAU;
    this.yaw = damp(this.yaw, this.toYaw, 7, dt);
    this.pitch = damp(this.pitch, this.toPitch, 7, dt);
    if (f.moment.kick > 0.3) this.bump.hit(f.moment.kick * 0.006);
    this.bump.step(dt);
    const yaw = this.view.yaw + this.yaw + Math.sin(a) * 0.05 + Math.sin(a * 3 + 1) * 0.012;
    const pitch = this.view.pitch + this.pitch + Math.sin(a * 2 + 0.7) * 0.018;
    const d = this.arm * (1 - this.bump.x) * (1 + (1 - smooth(this.shown)) * 0.05);
    const t = this.v.set(...this.view.at);
    this.camera.position.set(t.x + Math.sin(yaw) * Math.cos(pitch) * d, t.y + Math.sin(pitch) * d, t.z + Math.cos(yaw) * Math.cos(pitch) * d);
    this.camera.lookAt(t);
    this.camera.near = Math.max(0.05, d * 0.04);
    this.camera.far = d * 6 + 40;
    this.camera.setViewOffset(this.w, this.h, -this.left, (this.foot - this.head) / 2, this.w, this.h);
    this.camera.updateMatrixWorld();

    const u = this.sky.mesh.material.uniforms;
    u.uAspect.value = aspect;
    u.uRound.value = f.round;
    const [line, glow, all] = v.sky;
    u.uLine.value = first ? line : damp(u.uLine.value, line, 3, dt);
    u.uGlow.value = first ? glow : damp(u.uGlow.value, glow, 3, dt);
    u.uGlowAll.value = first ? all : damp(u.uGlowAll.value, all, 3, dt);
    (u.uPlace.value as THREE.Vector4).set(...v.place);
    u.uFlare.value = damp(u.uFlare.value, f.moment.bass * 0.5 + f.moment.kick, f.moment.kick ? 60 : 5, dt);
    (u.uLook.value as THREE.Vector2).set(yaw * 0.55, (pitch - 0.3) * -0.6);
    this.finish.last.uniforms.uDim.value = smooth(this.shown);
  }

  /** Where the scene's named parts are on the page, in pixels. */
  marks(): Mark[] {
    const out: Mark[] = [];
    this.act.marks?.forEach((o, name) => {
      o.getWorldPosition(this.v).project(this.camera);
      out.push({ name, x: (this.v.x * 0.5 + 0.5) * this.w, y: (0.5 - this.v.y * 0.5) * this.h, show: (o.userData.show ?? 1) * smooth(this.shown) });
    });
    return out;
  }

  render() {
    const { lens, at } = this.view;
    this.finish.render(this.renderer, this.scene, this.camera, this.v.set(...(lens?.on ?? at)).distanceTo(this.camera.position), lens?.wide ?? 0);
  }

  dispose() {
    this.disposed = true;
    this.act.dispose();
    this.env?.dispose();
    this.finish.dispose();
    this.sky.mesh.geometry.dispose();
    this.sky.mesh.material.dispose();
    this.renderer.dispose();
  }
}
export type { Score };
