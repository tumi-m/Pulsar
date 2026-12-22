/**
 * Pulsar's cassette player, in three dimensions.
 *
 * Nothing here is a model someone made elsewhere: the shell, the keys, the
 * tape and its reels are built in code, one unit to the centimetre, so the
 * paint follows the finish, the label carries the record and the reels wind
 * with the song. It draws only when something moved (see `tick`), and loads
 * only on pages that show it, after they are up.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { knurl, plate, ring, rounded, screw, turned } from "./parts";
import { glareMaterial, shadowMaterial, studio } from "./studio";
import {
  brushedTexture,
  canvas as newCanvas,
  colourTexture,
  drawBlank,
  drawLabel,
  drawLcd,
  glyphLegend,
  grainTexture,
  LABEL,
  LCD,
  loadArt,
  SLOT,
  wordLegend,
  woundTexture,
  type Glyph,
  type Readout,
  type TapeInfo,
} from "./textures";

export type { TapeInfo, Readout } from "./textures";
export type MachinePart = "prev" | "play" | "next" | "eject" | "tape";

/** Overall size. */
const W = 15.2;
const H = 9.2;
/** The door's centre, and the tape's behind it. */
const DOOR = { x: -1.74, y: 0, w: 10.82, h: 7.9 };
const TAPE_Y = 0.42;
const KEY_H = 0.92;
const HUB = 2.125;
const HUB_R = 0.93;
const PACK_R = 2.34;

export interface Paint {
  body: string;
  ink: string;
}

export interface Pose {
  yaw: number;
  pitch: number;
  roll: number;
}
/** Three quarters from above and the left: the face to read, and the keys to press. */
export const RESTING: Pose = { yaw: -0.4, pitch: 0.33, roll: 0.035 };

const damp = (from: number, to: number, rate: number, dt: number) => to + (from - to) * Math.exp(-rate * dt);
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
/** Progress through one part of a longer move. */
const span = (t: number, from: number, to: number) => ease(clamp01((t - from) / (to - from)));

interface Side {
  canvas: HTMLCanvasElement;
  map: THREE.CanvasTexture;
}

export interface MachineOptions {
  dpr: number;
  paint: Paint;
  /** Follow the pointer and turn with a drag. Off for a still. */
  still?: boolean;
  /** Kept readable after drawing, for saving a picture of it. */
  preserve?: boolean;
}

export class Machine {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(20, 1, 10, 120);
  private body = new THREE.Group();
  private door = new THREE.Group();
  private tape = new THREE.Group();
  private reels: [THREE.Object3D, THREE.Object3D];
  private packs: [THREE.Mesh, THREE.Mesh];
  private spindles: THREE.Object3D[] = [];
  private keys = new Map<string, { mesh: THREE.Object3D; down: number; rest: number }>();
  private sides: [Side, Side];
  private front: 0 | 1 = 0;
  private lcd: { ctx: CanvasRenderingContext2D; map: THREE.CanvasTexture };
  private lamp: THREE.MeshStandardMaterial;
  private paint: THREE.MeshPhysicalMaterial;
  private brand: THREE.MeshBasicMaterial;
  private glare: THREE.ShaderMaterial;
  private legends: THREE.Mesh[] = [];
  private env: THREE.Texture | null = null;
  private disposed = false;
  private still: boolean;

  private playing = false;
  private progress = 0.06;
  private shownProgress = 0.06;
  private speed = 0;
  private aim = { x: 0, y: 0 };
  private at = { x: 0, y: 0 };
  private turn = { x: 0, y: 0 };
  private held = false;
  private base: Pose = RESTING;
  /** Seconds into a change of tape, or null. */
  private swap: { t: number } | null = null;
  private loaded: string | null = null;
  private pick = new THREE.Raycaster();
  private hot: { mesh: THREE.Object3D; part: MachinePart }[] = [];
  private readout: Readout = { title: "", clock: "0:00", playing: false, progress: 0 };
  private dirty = true;

  constructor(target: HTMLCanvasElement, options: MachineOptions) {
    this.still = Boolean(options.still);
    const r = new THREE.WebGLRenderer({ canvas: target, antialias: true, alpha: true, powerPreference: "low-power", preserveDrawingBuffer: options.preserve });
    r.setPixelRatio(options.dpr);
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.setClearColor(0, 0);
    this.renderer = r;

    // ── Materials ──
    const grain = grainTexture();
    grain.repeat.set(0.8, 0.8);
    const brushed = brushedTexture();
    brushed.repeat.set(0.09, 0.5);
    this.paint = new THREE.MeshPhysicalMaterial({ color: options.paint.body, roughness: 0.5, metalness: 0.12, clearcoat: 0.75, clearcoatRoughness: 0.24, bumpMap: grain, bumpScale: 0.22 });
    const alu = new THREE.MeshPhysicalMaterial({ color: "#cfd3d7", metalness: 1, roughness: 0.42, roughnessMap: brushed });
    const satin = new THREE.MeshPhysicalMaterial({ color: "#dde0e4", metalness: 0.45, roughness: 0.44, clearcoat: 0.35, clearcoatRoughness: 0.3 });
    const chrome = new THREE.MeshPhysicalMaterial({ color: "#e8eaec", metalness: 1, roughness: 0.2 });
    const spun = new THREE.MeshPhysicalMaterial({ color: "#dfe2e5", metalness: 1, roughness: 0.34, anisotropy: 0.85 });
    const black = new THREE.MeshPhysicalMaterial({ color: "#101114", roughness: 0.62, bumpMap: grain, bumpScale: 0.6 });
    const well = new THREE.MeshStandardMaterial({ color: "#08090b", roughness: 0.9 });
    const dark = new THREE.MeshStandardMaterial({ color: "#17181b", roughness: 0.55, metalness: 0.5 });
    const smoke = new THREE.MeshPhysicalMaterial({ color: "#23262b", roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.2, bumpMap: grain, bumpScale: 0.25 });
    const orange = new THREE.MeshPhysicalMaterial({ color: "#ff5410", roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.22, bumpMap: grain, bumpScale: 0.25 });
    const hubs = new THREE.MeshPhysicalMaterial({ color: "#f2ede2", roughness: 0.42, clearcoat: 0.3, clearcoatRoughness: 0.3 });
    const glassy = (level: number) =>
      new THREE.MeshPhysicalMaterial({ color: "#000000", roughness: 0.04, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, envMapIntensity: level });

    const add = (g: THREE.BufferGeometry, m: THREE.Material, to: THREE.Object3D, x = 0, y = 0, z = 0, shadow = true) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = shadow;
      to.add(mesh);
      return mesh;
    };
    const { body, door, tape } = this;

    // ── Shell: two painted halves closed round an aluminium band ──
    const doorway = () => rounded(DOOR.w + 0.14, DOOR.h + 0.14, 0.62, DOOR.x, DOOR.y, new THREE.Path());
    add(plate(W, H, 1.05, 1.28, { bevel: 0.2, bevels: 7, round: 20, holes: [doorway()] }), this.paint, body, 0, 0, 0.24);
    add(plate(W, H, 1.05, 1.26, { bevel: 0.2, bevels: 7, round: 20 }), this.paint, body, 0, 0, -1.52);
    add(plate(W - 0.02, H - 0.02, 1.04, 0.5, { bevel: 0.05, bevels: 3, round: 20 }), chrome, body, 0, 0, -0.26);
    add(plate(DOOR.w + 0.1, DOOR.h + 0.1, 0.6, 0.05, { bevel: 0 }), well, body, DOOR.x, DOOR.y, 0.14);

    // Drive spindles, waiting in the well.
    for (const s of [-1, 1]) {
      const g = new THREE.Group();
      g.position.set(DOOR.x + s * HUB, TAPE_Y + SLOT.y, 0.2);
      add(turned([[0.34, 0], [0.34, 0.9], [0.28, 1.0], [0, 1.02]], 40), spun, g);
      for (let i = 0; i < 3; i++) {
        const fin = add(new THREE.BoxGeometry(0.1, 0.46, 0.8), dark, g, 0, 0, 0.5);
        fin.rotation.z = (i * Math.PI) / 3;
      }
      body.add(g);
      this.spindles.push(g);
    }

    // ── The door: hinged along its foot, with a window ──
    door.position.set(DOOR.x, DOOR.y - DOOR.h / 2 + 0.1, 1.0);
    body.add(door);
    const leaf = new THREE.Group();
    leaf.position.set(0, DOOR.h / 2 - 0.1, 0);
    door.add(leaf);
    const pane = { w: 9.72, h: 5.94, y: TAPE_Y };
    const frame = add(plate(DOOR.w, DOOR.h, 0.56, 0.6, { bevel: 0.1, bevels: 5, round: 18, holes: [rounded(pane.w, pane.h, 0.36, 0, pane.y, new THREE.Path())] }), this.paint, leaf);
    frame.name = "door";
    // A fine bright lip round the window.
    add(plate(pane.w + 0.02, pane.h + 0.02, 0.37, 0.1, { bevel: 0.02, bevels: 2, round: 18, holes: [rounded(pane.w - 0.16, pane.h - 0.16, 0.29, 0, 0, new THREE.Path())] }), alu, leaf, 0, pane.y, 0.42);
    const glass = add(plate(pane.w - 0.1, pane.h - 0.1, 0.3, 0.02, { bevel: 0 }), glassy(0.95), leaf, 0, pane.y, 0.45, false);
    glass.renderOrder = 5;
    this.glare = glareMaterial(0.24);
    const sheen = add(new THREE.ShapeGeometry(rounded(pane.w - 0.1, pane.h - 0.1, 0.3) as THREE.Shape, 16), this.glare, leaf, 0, pane.y, 0.475, false);
    sheen.renderOrder = 6;

    // ── The tape ──
    tape.position.set(DOOR.x, TAPE_Y, 0.62);
    body.add(tape);
    const slot = () => rounded(SLOT.w, SLOT.h, SLOT.h / 2 - 0.001, 0, SLOT.y, new THREE.Path());
    const half = plate(10.04, 6.38, 0.3, 0.42, { bevel: 0.07, holes: [slot()], round: 12 });
    add(half, smoke, tape);
    add(half, smoke, tape).rotation.y = Math.PI;
    // The thick foot where the heads reach in.
    for (const f of [1, -1]) {
      const foot = new THREE.Shape();
      foot.moveTo(-3.6, -3.19);
      foot.lineTo(3.6, -3.19);
      foot.lineTo(3.42, -2.7);
      foot.lineTo(-3.42, -2.7);
      const g = new THREE.ExtrudeGeometry(foot, { depth: 0.1, bevelThickness: 0.03, bevelSize: 0.03, bevelOffset: -0.03, bevelSegments: 2 });
      const m = add(g, smoke, tape, 0, 0, f > 0 ? 0.36 : -0.36);
      if (f < 0) m.rotation.y = Math.PI;
    }
    // Hubs, with their teeth, and the tape wound on them.
    const hubRing = turned([[HUB_R, -0.24], [HUB_R, 0.24], [HUB_R - 0.05, 0.28], [0.6, 0.28], [0.55, 0.23], [0.55, -0.23], [0.6, -0.28], [HUB_R - 0.05, -0.28], [HUB_R, -0.24]], 72);
    const teeth = mergeGeometries(
      Array.from({ length: 6 }, (_, i) => {
        const g = new THREE.BoxGeometry(0.12, 0.24, 0.42);
        g.translate(0, 0.46, 0);
        g.rotateZ((i * Math.PI) / 3);
        return g;
      })
    )!;
    const wound = new THREE.MeshPhysicalMaterial({ map: woundTexture(), roughness: 0.3, metalness: 0.35, anisotropy: 0.9, clearcoat: 0.15 });
    const packFace = ring(HUB_R - 0.01, PACK_R, 120);
    const make = (x: number): [THREE.Object3D, THREE.Mesh] => {
      const reel = new THREE.Group();
      reel.position.set(x, SLOT.y, 0);
      add(hubRing, hubs, reel);
      add(teeth, hubs, reel);
      // A clip in the hub, so a turning reel can be seen to turn.
      for (const f of [1, -1]) {
        const clip = add(new THREE.BoxGeometry(0.2, 0.3, 0.04), dark, reel, 0, f * 0.76, 0, false);
        clip.scale.z = 14.4;
      }
      tape.add(reel);
      const pack = new THREE.Mesh(packFace.clone(), wound);
      pack.position.set(x, SLOT.y, 0.17);
      pack.receiveShadow = true;
      tape.add(pack);
      const back = new THREE.Mesh(pack.geometry, wound);
      back.rotation.y = Math.PI;
      back.position.z = -0.34;
      pack.add(back);
      return [reel, pack];
    };
    const [r1, p1] = make(-HUB);
    const [r2, p2] = make(HUB);
    this.reels = [r1, r2];
    this.packs = [p1, p2];
    // Labels, and the clear window over the tape.
    const side = (f: 1 | -1): Side => {
      const [c] = newCanvas(LABEL.w * LABEL.px, LABEL.h * LABEL.px);
      const map = colourTexture(c, 16);
      const shape = rounded(LABEL.w, LABEL.h, 0.2) as THREE.Shape;
      shape.holes = [slot()];
      const g = new THREE.ShapeGeometry(shape, 24);
      const uv = g.getAttribute("uv");
      const pos = g.getAttribute("position");
      for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / LABEL.w + 0.5, pos.getY(i) / LABEL.h + 0.5);
      const paper = add(g, new THREE.MeshPhysicalMaterial({ map, roughness: 0.72 }), tape, 0, 0, f * 0.427);
      paper.castShadow = false;
      if (f < 0) paper.rotation.y = Math.PI;
      const clear = add(new THREE.ShapeGeometry(rounded(SLOT.w, SLOT.h, SLOT.h / 2 - 0.001, 0, SLOT.y) as THREE.Shape, 24), glassy(0.55), tape, 0, 0, f * 0.4, false);
      clear.renderOrder = 3;
      if (f < 0) clear.rotation.y = Math.PI;
      return { canvas: c, map };
    };
    this.sides = [side(1), side(-1)];
    const s1 = screw(0.13);
    for (const [x, y] of [[-4.68, 2.86], [4.68, 2.86], [-4.68, -2.86], [4.68, -2.86]])
      for (const f of [1, -1]) {
        const g = new THREE.Group();
        g.position.set(x, y, f * 0.41);
        if (f < 0) g.rotation.y = Math.PI;
        add(s1.head, alu, g, 0, 0, 0, false);
        add(s1.slot, well, g, 0, 0, 0, false);
        tape.add(g);
      }

    // ── Keys, along the top edge ──
    const keyY = H / 2;
    const bed = add(plate(9.5, 1.72, 0.3, 0.09, { bevel: 0.03 }), black, body, -2.05, keyY - 0.04, 0.16);
    bed.rotation.x = -Math.PI / 2;
    let x = -6.72;
    const keyDefs: { part: Glyph; w: number }[] = [
      { part: "prev", w: 2.02 },
      { part: "play", w: 3.1 },
      { part: "next", w: 2.02 },
      { part: "eject", w: 1.92 },
    ];
    for (const { part, w } of keyDefs) {
      const key = new THREE.Group();
      key.position.set(x + w / 2, keyY + 0.02, 0.16);
      key.rotation.x = -Math.PI / 2;
      const cap = add(plate(w - 0.07, 1.5, 0.17, KEY_H, { bevel: 0.1, bevels: 5 }), part === "play" ? orange : satin, key);
      // The mark is on the face you see, not the top you press.
      const mark = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), new THREE.MeshBasicMaterial({ map: glyphLegend(part, part === "play" ? "#2a0d02" : "#22262b"), transparent: true, depthWrite: false, toneMapped: false }));
      mark.rotation.x = Math.PI / 2;
      mark.position.set(0, -0.752, KEY_H * 0.53);
      key.add(mark);
      body.add(key);
      this.keys.set(part, { mesh: key, down: 0, rest: key.position.y });
      this.hot.push({ mesh: cap, part });
      x += w;
    }

    // ── The right-hand column: readout, lamp, wheel, name ──
    const cx = 5.62;
    add(plate(3.04, 1.98, 0.3, 0.12, { bevel: 0.05, bevels: 3 }), black, body, cx, 2.92, 1.46);
    const [lc, lctx] = newCanvas(LCD.w, LCD.h);
    this.lcd = { ctx: lctx, map: colourTexture(lc) };
    const face = new THREE.Mesh(new THREE.PlaneGeometry(2.72, 2.72 * (LCD.h / LCD.w)), new THREE.MeshBasicMaterial({ map: this.lcd.map, toneMapped: false }));
    face.position.set(cx, 2.92, 1.585);
    body.add(face);
    const cover = add(plate(2.9, 1.84, 0.24, 0.02, { bevel: 0 }), glassy(0.9), body, cx, 2.92, 1.592, false);
    cover.renderOrder = 4;

    const wheel = new THREE.Group();
    wheel.position.set(cx, 0.12, 1.5);
    add(turned([[1.42, 0], [1.42, 0.02], [1.38, 0.04], [0, 0.04]], 96), black, wheel);
    add(knurl(1.2, 0.5, 72), alu, wheel, 0, 0, 0.04);
    add(turned([[1.21, 0.5], [1.19, 0.58], [1.12, 0.63], [1.0, 0.64], [0.9, 0.6], [0, 0.54]], 128), spun, wheel);
    add(plate(0.09, 0.42, 0.04, 0.03, { bevel: 0.005 }), orange, wheel, 0, 0.94, 0.615, false);
    wheel.rotation.z = -0.7;
    body.add(wheel);

    this.lamp = new THREE.MeshStandardMaterial({ color: "#3a0e06", roughness: 0.3, emissive: "#ff2600", emissiveIntensity: 0 });
    add(turned([[0.13, 0], [0.13, 0.03], [0.09, 0.09], [0, 0.11]], 28), this.lamp, body, 6.78, 1.6, 1.51, false);

    this.brand = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2 });
    this.printLegends(options.paint.ink);

    const s2 = screw(0.15);
    for (const [sx, sy] of [[6.9, -4.02], [4.28, -4.02]]) {
      const g = new THREE.Group();
      g.position.set(sx, sy, 1.505);
      add(s2.head, alu, g, 0, 0, 0, false);
      add(s2.slot, well, g, 0, 0, 0, false);
      body.add(g);
    }

    // A headphone plug in the top, with its lead running off over the shoulder.
    const jack = new THREE.Group();
    jack.position.set(5.9, keyY, -0.5);
    add(turned([[0.44, 0], [0.44, 0.1], [0.36, 0.14], [0.2, 0.14]], 40), alu, jack).rotation.x = -Math.PI / 2;
    // A right-angle plug, so the lead leaves sideways.
    add(new THREE.CylinderGeometry(0.33, 0.35, 0.62, 32), black, jack, 0, 0.44, 0);
    add(new THREE.SphereGeometry(0.33, 32, 16), black, jack, 0, 0.75, 0);
    add(new THREE.CylinderGeometry(0.27, 0.33, 0.8, 32), black, jack, 0.4, 0.75, 0).rotation.z = -Math.PI / 2;
    add(new THREE.CylinderGeometry(0.15, 0.24, 0.6, 24), black, jack, 1.05, 0.75, 0).rotation.z = -Math.PI / 2;
    const lead = new THREE.CatmullRomCurve3([
      new THREE.Vector3(1.2, 0.75, 0),
      new THREE.Vector3(1.75, 0.74, 0),
      new THREE.Vector3(2.7, 0.3, -0.1),
      new THREE.Vector3(3.5, -1.3, -0.3),
      new THREE.Vector3(4.4, -3.3, -0.5),
      new THREE.Vector3(6.4, -4.4, -0.7),
      new THREE.Vector3(9.4, -3.9, -0.9),
      new THREE.Vector3(14, -4.8, -1),
    ]);
    add(new THREE.TubeGeometry(lead, 120, 0.1, 12), orange, jack);
    body.add(jack);

    this.hot.push({ mesh: frame, part: "tape" }, { mesh: glass, part: "tape" });

    // ── Light ──
    const key = new THREE.DirectionalLight("#fff4e6", 2.7);
    key.position.set(-7, 13, 15);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.radius = 5;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.03;
    Object.assign(key.shadow.camera, { left: -11, right: 11, top: 9, bottom: -9, near: 4, far: 36 });
    this.scene.add(key, key.target);

    const shade = new THREE.Mesh(new THREE.PlaneGeometry(40, 30), shadowMaterial(new THREE.Vector2(W * 0.46, H * 0.47), 1.4, 1.25, 0.62));
    shade.position.set(0.5, -1.7, -3.4);
    shade.renderOrder = -1;
    this.scene.add(shade, body);

    this.relight(options.paint.body);
    this.windTo(this.shownProgress);
    this.drawReadout();
    this.pose();
  }

  // ── What it shows ─────────────────────────────────────────

  setPaint(paint: Paint) {
    this.paint.color.set(paint.body);
    this.printLegends(paint.ink);
    this.relight(paint.body);
    this.dirty = true;
  }

  private relight(body: string) {
    this.env?.dispose();
    this.env = studio(this.renderer, new THREE.Color(body));
    this.scene.environment = this.env;
    this.scene.environmentIntensity = 1.05;
  }

  private printLegends(ink: string) {
    for (const m of this.legends) {
      m.removeFromParent();
      m.geometry.dispose();
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    this.legends = [];
    const print = (text: string, h: number, x: number, y: number, z: number, to: THREE.Object3D, weight = 800, align: "left" | "centre" = "left", opacity = 1) => {
      const { map, ratio } = wordLegend(text, ink, 150, weight, weight > 700 ? "expanded" : "semi-expanded");
      const w = h * ratio;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.brand.clone());
      (m.material as THREE.MeshBasicMaterial).map = map;
      (m.material as THREE.MeshBasicMaterial).opacity = opacity;
      m.position.set(align === "left" ? x + w / 2 : x, y, z);
      to.add(m);
      this.legends.push(m);
    };
    print("Pulsar", 0.98, 5.62, -2.42, 1.522, this.body, 850, "centre");
    print("Stereo cassette player", 0.27, 5.62, -3.06, 1.522, this.body, 600, "centre", 0.85);
    print("Tape", 0.27, 5.98, 1.6, 1.522, this.body, 600, "left", 0.85);
    const leaf = this.door.children[0];
    print("Side A", 0.3, -4.82, -3.24, 0.603, leaf, 700, "left", 0.9);
    print("Auto reverse", 0.3, 2.82, -3.24, 0.603, leaf, 600, "left", 0.9);
  }

  /** A tape nobody has written on yet, for the picture shown while this loads. */
  loadBlank() {
    for (const s of this.sides) drawBlank(s.canvas);
    for (const s of this.sides) s.map.needsUpdate = true;
    this.dirty = true;
  }

  /** Put a record in. The first one is simply there; the next is turned over to. */
  async load(tape: TapeInfo, animate = true) {
    const id = `${tape.artist}|${tape.title}`;
    if (this.loaded === id) return;
    const first = this.loaded === null;
    this.loaded = id;
    const [art] = await Promise.all([loadArt(tape), document.fonts?.ready]);
    if (this.disposed || this.loaded !== id) return;
    if (first || !animate || this.still) {
      this.swap = null;
      this.print(this.front, tape, art);
      this.tape.rotation.y = this.front ? Math.PI : 0;
    } else {
      // Over it goes: the new label is on the other side.
      const back = (1 - this.front) as 0 | 1;
      if (this.swap) this.front = back === 0 ? 1 : 0;
      this.print(back, tape, art);
      this.swap = { t: 0 };
    }
    this.dirty = true;
  }

  private print(side: 0 | 1, tape: TapeInfo, art: HTMLImageElement | null) {
    drawLabel(this.sides[side].canvas, tape, art);
    this.sides[side].map.needsUpdate = true;
  }

  setPlaying(on: boolean) {
    if (this.playing === on) return;
    this.playing = on;
    this.dirty = true;
  }

  /** How far through the song, 0 to 1. The tape crosses from one reel to the other with it. */
  setProgress(p: number) {
    this.progress = 0.05 + clamp01(p) * 0.9;
    if (this.still) this.shownProgress = this.progress;
  }

  setReadout(r: Readout) {
    const same = r.clock === this.readout.clock && r.title === this.readout.title && r.playing === this.readout.playing;
    this.readout = r;
    if (same) return;
    this.drawReadout();
    this.dirty = true;
  }
  private drawReadout() {
    drawLcd(this.lcd.ctx, this.readout);
    this.lcd.map.needsUpdate = true;
  }

  private windTo(p: number) {
    this.shownProgress = p;
    const full = PACK_R * PACK_R - HUB_R * HUB_R;
    const radii = [Math.sqrt(HUB_R * HUB_R + full * (1 - p)), Math.sqrt(HUB_R * HUB_R + full * p)];
    this.packs.forEach((pack, i) => {
      const pos = pack.geometry.getAttribute("position") as THREE.BufferAttribute;
      const uv = pack.geometry.getAttribute("uv") as THREE.BufferAttribute;
      const k = (radii[i] - HUB_R) / (PACK_R - HUB_R);
      for (let j = 1; j < pos.count; j += 2) {
        const a = (Math.floor(j / 2) / (pos.count / 2 - 1)) * Math.PI * 2;
        pos.setXY(j, Math.cos(a) * radii[i], Math.sin(a) * radii[i]);
        uv.setY(j, k);
      }
      pos.needsUpdate = uv.needsUpdate = true;
    });
    return radii;
  }

  // ── Hands on it ───────────────────────────────────────────

  /** Lean towards the pointer. Both from -1 to 1; zero to let go. */
  lean(x: number, y: number) {
    if (this.still) return;
    this.aim = { x, y };
    this.dirty = true;
  }
  /** Turned by hand, in radians; springs back when let go. */
  hold(on: boolean) {
    this.held = on;
    this.dirty = true;
  }
  drag(dx: number, dy: number) {
    this.turn.x = Math.max(-0.9, Math.min(0.9, this.turn.x + dx));
    this.turn.y = Math.max(-0.5, Math.min(0.6, this.turn.y + dy));
    this.dirty = true;
  }
  setPose(p: Pose) {
    this.base = p;
    this.pose();
    this.dirty = true;
  }

  /** What is under a point on the canvas, in clip space. */
  partAt(x: number, y: number): MachinePart | null {
    this.scene.updateMatrixWorld();
    this.pick.setFromCamera(new THREE.Vector2(x, y), this.camera);
    const hits = this.pick.intersectObjects(this.hot.map((h) => h.mesh), false);
    return hits.length ? this.hot.find((h) => h.mesh === hits[0].object)!.part : null;
  }

  press(part: MachinePart, down: boolean) {
    const key = this.keys.get(part);
    if (!key) return;
    key.down = down ? 1 : 0;
    this.dirty = true;
  }

  // ── Drawing ───────────────────────────────────────────────

  /** `scale` 1 fits the whole machine; more brings it closer. */
  resize(w: number, h: number, scale = 1, shift: [number, number] = [0, 0]) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    const tan = Math.tan((this.camera.fov * Math.PI) / 360);
    // Room for the keys and the headphone plug above, and the turned corners.
    const need = Math.max(12.6 / 2 / tan, 17.4 / 2 / tan / this.camera.aspect);
    this.camera.position.set(0, 0.3, need / scale + 1.5);
    this.camera.setViewOffset(w, h, -shift[0] * w, -shift[1] * h, w, h);
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  private pose() {
    this.body.rotation.set(this.base.pitch + this.turn.y + this.at.y * 0.1, this.base.yaw + this.turn.x + this.at.x * 0.16, this.base.roll, "XYZ");
    this.glare.uniforms.slide.value = (this.turn.x + this.at.x * 0.16) * 9 - (this.turn.y + this.at.y * 0.1) * 5;
  }

  /**
   * Move everything on by `dt` seconds. True while it needs another frame;
   * when it says false nothing on screen would change, so stop asking.
   */
  tick(dt: number): boolean {
    let moving = false;
    const settle = (from: number, to: number, rate: number) => {
      const v = damp(from, to, rate, dt);
      if (Math.abs(v - to) < 0.0006) return to;
      moving = true;
      return v;
    };
    this.at.x = settle(this.at.x, this.aim.x, 5);
    this.at.y = settle(this.at.y, this.aim.y, 5);
    if (!this.held) {
      this.turn.x = settle(this.turn.x, 0, 4);
      this.turn.y = settle(this.turn.y, 0, 4);
    }
    this.speed = settle(this.speed, this.playing ? 1 : 0, 6);
    if (Math.abs(this.shownProgress - this.progress) > 0.0004) this.windTo(settle(this.shownProgress, this.progress, 5));
    if (this.speed > 0) {
      moving = true;
      const full = PACK_R * PACK_R - HUB_R * HUB_R;
      const p = this.shownProgress;
      const radii = [Math.sqrt(HUB_R * HUB_R + full * (1 - p)), Math.sqrt(HUB_R * HUB_R + full * p)];
      this.reels.forEach((reel, i) => {
        // 4.76 cm of tape a second, whatever is wound on the reel.
        reel.rotation.z += (4.76 / radii[i]) * this.speed * dt;
        this.spindles[i].rotation.z = reel.rotation.z;
      });
    }
    this.lamp.emissiveIntensity = settle(this.lamp.emissiveIntensity, this.playing ? 1.5 : 0, 14);
    for (const [part, key] of this.keys) {
      // Play stays down while the tape runs, as a mechanical key does.
      const depth = Math.max(key.down, part === "play" && this.playing ? 0.72 : 0) * 0.3;
      key.mesh.position.y = key.rest - settle(key.rest - key.mesh.position.y, depth, 26);
    }
    if (this.swap) {
      moving = true;
      this.swap.t += dt;
      this.flip(this.swap.t / 1.55);
    }
    this.pose();
    const again = moving || this.dirty;
    this.dirty = false;
    return again;
  }

  /**
   * The tape rides up out of the open door, turns over in the air and goes
   * back. It leaves along the door's own slope, so it never passes through it,
   * and only turns once it is clear of the machine.
   */
  private flip(t: number) {
    const slope = 0.92;
    this.door.rotation.x = (span(t, 0, 0.2) - span(t, 0.84, 1)) * slope;
    const slide = (span(t, 0.1, 0.36) - span(t, 0.66, 0.9)) * 5.9;
    const clear = span(t, 0.26, 0.44) - span(t, 0.58, 0.76);
    const turn = span(t, 0.32, 0.7);
    this.tape.position.set(DOOR.x + clear * 0.9, TAPE_Y + slide * Math.cos(slope), 0.62 + slide * Math.sin(slope) + clear * 1.7);
    this.tape.rotation.set(clear * -0.1, (this.front + turn) * Math.PI, Math.sin(turn * Math.PI) * -0.1);
    if (t >= 1) {
      this.front = (1 - this.front) as 0 | 1;
      this.swap = null;
      this.door.rotation.x = 0;
      this.tape.position.set(DOOR.x, TAPE_Y, 0.62);
      this.tape.rotation.set(0, this.front * Math.PI, 0);
    }
  }

  render() {
    if (!this.disposed) this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    this.env?.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      for (const mat of [m.material].flat().filter(Boolean) as THREE.MeshPhysicalMaterial[]) {
        mat.map?.dispose();
        mat.bumpMap?.dispose();
        mat.roughnessMap?.dispose();
        mat.dispose();
      }
    });
    this.renderer.dispose();
  }
}
