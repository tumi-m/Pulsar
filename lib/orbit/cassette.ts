/**
 * One of Pulsar's mixtapes, alone, close up: on its own page it hangs in the
 * dusk and its reels turn while it plays. scripts/motion/render-tapes.mjs
 * photographs the same scene, so the live tape takes over from its picture
 * without moving.
 */
import * as THREE from "three";
import { buildTape } from "./things";

export const FRAME = { w: 760, h: 540 };
/** Each one caught at its own moment of the same slow turn. */
const LEAN: [number, number, number][] = [
  [-0.24, 0.34, 0.09], [-0.18, -0.36, -0.08], [-0.3, 0.2, -0.05], [-0.2, -0.24, 0.12],
  [-0.12, 0.4, -0.03], [-0.32, -0.16, 0.05], [-0.22, 0.26, 0.14], [-0.14, -0.42, 0.02],
  [-0.28, 0.3, 0.01], [-0.2, -0.3, -0.13], [-0.1, 0.22, 0.07], [-0.3, -0.38, 0.06],
];
const damp = (from: number, to: number, rate: number, dt: number) => to + (from - to) * Math.exp(-rate * dt);

export class Cassette {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(24, FRAME.w / FRAME.h, 1, 100);
  private tape: ReturnType<typeof buildTape> | null = null;
  private rest: [number, number, number] = [0, 0, 0];
  private aim = { x: 0, y: 0 };
  private at = { x: 0, y: 0 };
  private spin = 0;
  private speed = 0;
  private playing = false;
  private time = 0;
  private float = 0;

  constructor(canvas: HTMLCanvasElement, dpr: number, preserve = false) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: preserve, powerPreference: "low-power" });
    r.setPixelRatio(dpr);
    r.setClearColor(0, 0);
    r.toneMapping = THREE.NoToneMapping;
    this.renderer = r;
    this.camera.position.set(0, 0, 32);

    // A dark room at dusk: a wide soft window above, a warm one low on the right.
    const room = new THREE.Scene();
    room.background = new THREE.Color("#3a2c66");
    const pane = (c: string, k: number, w: number, h: number, at: [number, number, number]) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide }));
      m.position.set(...at);
      m.lookAt(0, 0, 0);
      room.add(m);
    };
    pane("#ffffff", 5, 16, 7, [-5, 13, 7]);
    pane("#ffc09a", 4, 5, 14, [15, -2, 3]);
    pane("#a9b4ff", 2.4, 5, 16, [-16, 0, 2]);
    pane("#ffffff", 1.1, 22, 22, [0, 2, 20]);
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(room, 0.03).texture;
    this.scene.environmentIntensity = 0.62;
    pm.dispose();
    const key = new THREE.DirectionalLight("#fff4e6", 1.5);
    key.position.set(-6, 9, 12);
    const rim = new THREE.DirectionalLight("#ffb08a", 1.1);
    rim.position.set(12, -3, 4);
    this.scene.add(key, rim);
  }

  /** Put a tape in the frame. `label` is its whole paper label, already drawn. */
  show(index: number, plastic: string, label: CanvasImageSource & { width: number; height: number }) {
    if (this.tape) this.scene.remove(this.tape.group);
    const tape = buildTape(null, plastic, () => {});
    const map = (tape.front.material as THREE.MeshPhysicalMaterial).map!;
    const c = map.image as HTMLCanvasElement;
    c.getContext("2d")!.drawImage(label, 0, 0, c.width, c.height);
    map.anisotropy = 16;
    map.needsUpdate = true;
    tape.reels.forEach((q, k) => (q.rotation.z = index * 0.7 + k * 1.3));
    tape.group.scale.setScalar(1.28);
    this.rest = LEAN[index % LEAN.length];
    this.tape = tape;
    this.scene.add(tape.group);
    this.pose();
  }

  /** Fewer pixels, for a machine that is struggling. */
  setDpr(dpr: number) {
    this.renderer.setPixelRatio(dpr);
  }
  resize(w: number, h: number) {
    if (w && h) this.renderer.setSize(w, h, false);
  }
  setPlaying(on: boolean) {
    this.playing = on;
  }
  /** Where the pointer is, -1 to 1 each way. */
  lean(x: number, y: number) {
    this.aim = { x, y };
  }

  private pose() {
    const [x, y, z] = this.rest;
    const f = this.float;
    const t = this.time;
    this.tape?.group.rotation.set(x + (Math.sin(t * 0.7) * 0.05 - this.at.y * 0.22) * f, y + (Math.sin(t * 0.5) * 0.1 + this.at.x * 0.34) * f, z + Math.sin(t * 0.43) * 0.025 * f);
    if (this.tape) this.tape.group.position.y = Math.sin(t * 0.8) * 0.16 * f;
  }

  /** `dt` seconds on. It starts from the photograph's pose and drifts off it. */
  tick(dt: number) {
    this.time += dt;
    this.float = damp(this.float, 1, 1.1, dt);
    this.at.x = damp(this.at.x, this.aim.x, 4, dt);
    this.at.y = damp(this.at.y, this.aim.y, 4, dt);
    // A deck gets going at once and runs down slowly.
    this.speed = damp(this.speed, this.playing ? 1 : 0, this.playing ? 5 : 2.2, dt);
    this.spin = this.speed * dt * 2.1;
    // The fuller reel turns slower: the tape between them moves at one speed.
    this.tape?.reels.forEach((q, i) => (q.rotation.z += this.spin * (i ? 1 : 0.61)));
    this.pose();
  }
  render() {
    this.renderer.render(this.scene, this.camera);
  }
  dispose() {
    this.scene.environment?.dispose();
    this.renderer.dispose();
  }
}
