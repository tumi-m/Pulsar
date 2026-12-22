/**
 * Groove: down in the canyon of a record, looking the way the needle is going.
 *
 * The walls are cut from the song that is on: they swing with its bass, ripple
 * with its middle, are combed fine by its treble and open wide at each kick. A
 * second is SPEED long, so what is coming down the groove is what you are about
 * to hear, and it is under the needle when you hear it. The canyons either side
 * are the turns before and after, 1.8 seconds away, as they are on a record.
 */
import * as THREE from "three";
import { Spring } from "@/lib/beat/spring";
import type { Score } from "@/lib/beat/analyse";
import { STEP } from "@/lib/beat/analyse";
import { turned } from "@/lib/orbit/parts";
import { clamp, damp, DUSK, duskUniforms, NOISE, paintDusk, scrap, sequence, TAU, type Act, type Feed, type Look, type View } from "./kit";

const SPEED = 4.6;
/** Seconds round, at 33⅓. */
const TURN = 1.8;
const PITCH = 1.7;
const HALF = 0.6;
const DEEP = 0.62;
/** How much of it there is, before and after the needle. */
const AHEAD = 34;
const BEHIND = 9;

/** The cut itself. The needle asks the same thing, in `cut` below. */
const CUT = /* glsl */ `
uniform sampler2D uSong; uniform float uAt, uLen, uRound;
vec4 song(float t){ float x = uRound > 0.5 ? fract(t / uLen) : t / uLen; vec4 s = texture2D(uSong, vec2(clamp(x, 0.0005, 0.9995), 0.5));
  // Before it starts and after it ends the spiral is bare.
  return uRound > 0.5 ? s : s * smoothstep(-0.02, 0.05, t) * smoothstep(uLen + 0.02, uLen - 0.05, t); }
/** x: where the middle is. y: half as wide as it is at the top. */
vec2 way(float t, float turn){ vec4 s = song(t); float k = turn * 1.7;
  float c = s.r * 0.22 * sin(t * 10.5 + k) + s.r * 0.06 * sin(t * 19.0 + k * 2.0) + s.g * 0.05 * sin(t * 31.0 + k);
  return vec2(c, ${HALF.toFixed(2)} * (0.84 + 0.1 * s.r + 0.24 * s.a) + s.g * 0.02 * sin(t * 27.0 + 1.0)); }
/** One turn's cut at this place. z: how far across it, -1 to 1 at its edges. */
vec2 oneCut(vec2 p, float turn){
  float x = p.x - turn * ${PITCH.toFixed(2)}; float t = uAt - p.y / ${SPEED.toFixed(2)} + turn * ${TURN.toFixed(2)};
  vec2 w = way(t, turn); float d = (x - w.x) / w.y; float a = abs(d);
  // Fine combing on the walls, a different one each side: that is the stereo.
  float comb = song(t).b * 0.03 * sin(t * ${(TAU * 13).toFixed(3)} + (d < 0.0 ? 0.0 : 1.9)) * smoothstep(0.05, 0.4, a) * smoothstep(0.98, 0.6, a);
  // An edge a cutter left: sharp, but not a line.
  float v = 1.0 - a + comb; v = v > 0.06 ? v : v > -0.06 ? (v + 0.06) * (v + 0.06) / 0.24 : 0.0;
  return vec2(-${DEEP.toFixed(2)} * (w.y / ${HALF.toFixed(2)}) * min(v, 0.95), d); }
/** x: how deep. y: how far across the nearest cut. */
vec2 cut2(vec2 p){ float k = p.x / ${PITCH.toFixed(2)}; float turn = floor(k + 0.5); vec2 a = oneCut(p, turn); vec2 b = oneCut(p, turn + (k > turn ? 1.0 : -1.0));
  // A loud turn can run into the next. They were both cut.
  return a.x < b.x || (a.x == b.x && abs(a.y) < abs(b.y)) ? a : b; }
float cutAt(vec2 p){ return cut2(p).x; }
`;

const VERT = /* glsl */ `
${CUT}
uniform float uBend; varying vec2 vG; varying vec3 vW; varying float vH;
void main(){ vG = vec2(position.x, position.z); vH = cutAt(vG); vec3 p = vec3(position.x, vH, position.z);
  float z = min(p.z, 0.0); p.x += z * z * uBend; p.y -= z * z * 0.0018; vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FRAG = /* glsl */ `
${CUT}
${NOISE}
${DUSK}
uniform float uBend, uHeat; uniform vec3 uTip, uHot; varying vec2 vG; varying vec3 vW;
/** What black wax shows of the room: tight, bright and mostly nothing. */
vec3 gloss(vec3 r, float rough, float up){
  float k = mix(90.0, 10.0, clamp(rough * 2.2, 0.0, 1.0)); float dim = mix(1.0, 0.3, clamp(rough * 2.2, 0.0, 1.0));
  vec3 c = uCool * 5.0 * dim * pow(max(dot(r, normalize(vec3(-0.8, 0.55, -0.25))), 0.0), k * 0.35);
  c += mix(uSun, uLow, mix(0.2, 0.85, up)) * 7.0 * dim * pow(max(dot(r, normalize(vec3(0.66, 0.36, -0.66))), 0.0), mix(k * 0.4, 30.0, up)) * mix(1.0, 0.16, up);
  c += mix(uCool, uLow, 0.45) * 3.4 * dim * exp(-pow((r.y - 0.82) * mix(30.0, 9.0, rough * 2.0), 2.0)) * smoothstep(-0.9, 0.2, r.x) * mix(1.0, 0.16, up);
  // The last of the sun along the horizon, straight ahead.
  c += mix(uSun, uLow, mix(0.35, 0.75, up)) * mix(2.6, 0.7, up) * exp(-pow(max(r.y, 0.0) * mix(6.5, 10.0, up), 1.3)) * pow(max(dot(r, normalize(vec3(0.25, 0.0, -1.0))), 0.0), mix(6.0, 26.0, up)); return c + mix(uMid * 0.12 * (1.0 - r.y), mix(uMid, uLow, exp(-max(r.y, 0.0) * 5.0)) * 0.34 * exp(-max(r.y, 0.0) * 2.2), up); }
void main(){
  float z = vG.y; vec3 v = normalize(cameraPosition - vW); float far = length(cameraPosition - vW);
  float e = 0.005 + far * 0.0011; vec2 at = cut2(vG); float h = at.x;
  vec2 g = vec2(cutAt(vG + vec2(e, 0.0)) - cutAt(vG - vec2(e, 0.0)), cutAt(vG + vec2(0.0, e)) - cutAt(vG - vec2(0.0, e))) / (2.0 * e);
  // The song moves; the wax it is cut in moves with it.
  vec2 q = vec2(vG.x, vG.y - uAt * ${SPEED.toFixed(2)}); q.y = mod(q.y, 400.0); float fine = clamp(1.0 - far * 0.06, 0.0, 1.0);
  float land = smoothstep(0.96, 1.04, abs(at.y)); float rub = n21(q * vec2(44.0, 5.0)); float worn = fbm(q * 0.9);
  // Walls keep the marks of the cutter, along the groove; lands have been wiped, any old way.
  float drag_ = n21(vec2(at.y * 46.0, q.y * 1.1)) - 0.5; g.x += drag_ * 0.09 * (1.0 - land) * fine; g += (vec2(n21(q * vec2(60.0, 7.0)), n21(q * vec2(24.0, 5.0) + 9.0)) - 0.5) * 0.07 * land * fine;
  float sc = smoothstep(0.986, 1.0, n21(vec2(q.x * 3.0 + q.y * 0.6, q.y * 0.35) * vec2(24.0, 1.0))) * land * fine;
  float b = min(z, 0.0) * 2.0 * uBend; vec3 n = normalize(vec3(-g.x, 1.0, -g.y + b * g.x));
  vec3 r = reflect(-v, n); float nv = max(dot(n, v), 0.0); float f = 0.045 + 0.955 * pow(1.0 - nv, 5.0);
  float rough = mix(0.07 + 0.1 * rub, 0.16 + 0.16 * worn, land);
  // Less of the room reaches the bottom, and a wall in the way is a wall, not sky.
  float deep = clamp(-h / ${DEEP.toFixed(2)}, 0.0, 1.0); float open = mix(1.0, 0.08, smoothstep(0.1, 1.0, deep)); float shut = smoothstep(-0.05, 0.4, r.y + (1.0 - deep) * 0.4);
  vec3 c = gloss(r, rough, land) * (f * 0.95 + 0.055) * open * shut; c += vec3(0.0065, 0.005, 0.012) * open; c += sc * gloss(r, 0.35, 1.0) * 0.12;
  // The edge: the brightest thing on any record. One side has the lamp, the other the sun.
  float rim = exp(-pow((abs(at.y) - 0.985) / (0.03 + far * 0.0016), 2.0)) * (0.55 + 0.45 * n21(vec2(q.y * 5.0, 3.0))); c += (at.y < 0.0 ? mix(uSun, uLow, 0.25) * 0.85 : uCool * 0.8) * rim * 0.6;
  // Where the needle is, the wax is lit by it.
  vec3 to = uTip - vW; float d = length(to); float near = exp(-d * 2.6); c += uHot * uHeat * near * (0.12 + 1.1 * max(dot(n, to / max(d, 1e-3)), 0.0)) * 1.5;
  c += uHot * uHeat * 0.5 * exp(-d * 9.0);
  // Its shadow, away from the lamp.
  vec2 sh = (vW.xz - uTip.xz - vec2(0.34, -0.1)) * mat2(0.94, 0.34, -0.34, 0.94); c *= 1.0 - 0.6 * exp(-dot(sh * vec2(2.6, 5.0), sh * vec2(2.6, 5.0)));
  float haze = 1.0 - exp(-pow(max(-z - 4.0, 0.0) * 0.046, 1.9)); vec3 air = mix(uLow, uSun, 0.3) * 0.62; c = mix(c, air, haze * 0.96);
  gl_FragColor = vec4(c, 1.0); }`;

const STONE_VERT = `varying vec3 vN, vW, vO; void main(){ vO = position; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }`;
/** Diamond, near enough: hard facets, light that has bounced inside, and fire at the edges. */
const STONE_FRAG = /* glsl */ `
${DUSK}
uniform float uHeat; uniform vec3 uHot; varying vec3 vN, vW, vO;
void main(){ vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); vec3 v = normalize(cameraPosition - vW); if (dot(n, v) < 0.0) n = -n;
  float f = 0.17 + 0.83 * pow(1.0 - max(dot(n, v), 0.0), 5.0); vec3 c = dusk(reflect(-v, n), 0.0) * f;
  vec3 t = vec3(0.0); for (int i = 0; i < 3; i++){ float k = 0.40 + float(i) * 0.0045; vec3 r = refract(-v, n, k); r = reflect(r, normalize(vec3(sin(vO.x * 9.0 + float(i)), 1.4, cos(vO.z * 9.0)))); t[i] = dot(dusk(r, 0.05), vec3(0.34)); }
  t = mix(vec3(dot(t, vec3(0.34))) * mix(uCool, vec3(1.0, 0.93, 0.88), 0.6), t, 0.3); c += t * 0.75 * (1.0 - f); float low = smoothstep(0.75, 0.0, vO.y); c += uHot * low * low * uHeat * 2.2; gl_FragColor = vec4(c + 0.012, 1.0); }`;

const DUST_VERT = /* glsl */ `
${CUT}
uniform float uScale, uBend, uGo; attribute vec4 aD; varying float vL; varying vec2 vR; varying float vF; varying float vT;
void main(){ float run = ${(AHEAD + BEHIND).toFixed(1)}; vec2 p = vec2(aD.x, mod(aD.y + uGo, run) - ${AHEAD.toFixed(1)}); float h = cutAt(p); vec3 w = vec3(p.x, h + 0.008, p.y); float z = min(w.z, 0.0); w.x += z * z * uBend; w.y -= z * z * 0.0018;
  vec4 mv = viewMatrix * modelMatrix * vec4(w, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(aD.z * uScale / -mv.z, 1.0, 40.0);
  vL = (0.35 + 0.65 * smoothstep(-0.5, 0.0, h)) * exp(-pow(max(-p.y - 3.0, 0.0) * 0.07, 1.7)) * smoothstep(0.0, 1.5, run - ${AHEAD.toFixed(1)} - p.y); vR = vec2(cos(aD.w), sin(aD.w)); vF = step(5.4, aD.w); vT = fract(aD.w * 7.0); }`;
const DUST_FRAG = `uniform vec3 uSun, uCool; varying float vL; varying vec2 vR; varying float vF; varying float vT; void main(){ vec2 p = gl_PointCoord * 2.0 - 1.0; p = mat2(vR.x, -vR.y, vR.y, vR.x) * p; float d = vF > 0.5 ? max(abs(p.y + sin(p.x * 3.0) * 0.25) * 9.0, abs(p.x) * 1.05) : length(p * vec2(1.0, 1.0 + vT)) * 1.15; float a = smoothstep(1.0, 0.55, d); if (a < 0.02) discard; gl_FragColor = vec4(mix(uSun, uCool, vT) * (0.35 + 0.65 * (0.5 - 0.5 * p.y)) * vL, a * 0.85); }`;

export class Groove implements Act {
  readonly group = new THREE.Group();
  private wax: THREE.ShaderMaterial;
  private stone: THREE.ShaderMaterial;
  private dust: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private arm = new THREE.Group();
  private map: THREE.DataTexture | null = null;
  private of: Score | null = null;
  private song = { uSong: { value: null as THREE.Texture | null }, uAt: { value: 0 }, uLen: { value: 1 }, uRound: { value: 0 } };
  private bend = { value: -0.0065 };
  private heat = { value: 0 };
  private hot = { value: new THREE.Color() };
  private tip = { value: new THREE.Vector3() };
  private hop = new Spring(5.5, 0.35);
  private yawing = new Spring(3.2, 0.4);
  private x = 0;
  private side = 0;
  private go = 0;

  constructor(o: { light: boolean }) {
    // Close-set rows near the needle, long ones far away.
    const across = o.light ? 260 : 420;
    const along = o.light ? 300 : 560;
    const wide = 15;
    const pos = new Float32Array((across + 1) * (along + 1) * 3);
    for (let j = 0; j <= along; j++) {
      const k = j / along;
      const z = BEHIND - (BEHIND + AHEAD) * (0.42 * k + 0.58 * k * k);
      for (let i = 0; i <= across; i++) {
        const u = (i / across) * 2 - 1;
        pos.set([wide * (0.5 * u + 0.5 * u * u * u) - 0.6, 0, z], (j * (across + 1) + i) * 3);
      }
    }
    const idx: number[] = [];
    for (let j = 0; j < along; j++)
      for (let i = 0; i < across; i++) {
        const a = j * (across + 1) + i;
        idx.push(a, a + 1, a + across + 1, a + 1, a + across + 2, a + across + 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    this.wax = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, uniforms: { ...this.song, ...duskUniforms(), uBend: this.bend, uHeat: this.heat, uHot: this.hot, uTip: this.tip } });
    const land = new THREE.Mesh(g, this.wax);
    land.frustumCulled = false;
    this.group.add(land);

    // A brilliant-cut point in a collar, on the end of an aluminium tube.
    this.stone = new THREE.ShaderMaterial({ vertexShader: STONE_VERT, fragmentShader: STONE_FRAG, side: THREE.DoubleSide, uniforms: { ...duskUniforms(), uHeat: this.heat, uHot: this.hot } });
    const cut = new THREE.LatheGeometry([[0.012, 0], [0.05, 0.05], [0.2, 0.36], [0.27, 0.6], [0.27, 0.78]].map(([r, y]) => new THREE.Vector2(r, y)), 9).toNonIndexed();
    const gem = new THREE.Mesh(cut, this.stone);
    const collar = new THREE.Mesh(turned([[0.2, 0.68], [0.31, 0.68], [0.33, 0.71], [0.33, 0.86], [0.31, 0.9], [0.01, 0.9]], 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: "#e9bd7c", roughness: 0.22, metalness: 1 }));
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.12, 14, 40).translate(0, 6.9, 0), new THREE.MeshStandardMaterial({ color: "#d9d2dc", roughness: 0.26, metalness: 1 }));
    tube.position.y = 0.76;
    tube.rotation.set(-1.08, 0, 0.62, "ZXY");
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.165, 0.42, 40), new THREE.MeshStandardMaterial({ color: "#ff9378", roughness: 0.35 }));
    cuff.position.y = 2.3;
    tube.add(cuff);
    this.arm.add(gem, collar, tube);
    for (const p of [gem, collar, tube]) {
      p.scale.setScalar(0.74);
      p.position.multiplyScalar(0.74);
    }
    this.group.add(this.arm);

    const n = o.light ? 260 : 520;
    const rnd = sequence(12);
    const d = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) d.set([(rnd() + rnd() - 1) * 9 - 0.6, rnd() * (AHEAD + BEHIND), 0.012 + rnd() ** 3 * 0.055, rnd() * TAU], i * 4);
    const dg = new THREE.BufferGeometry();
    dg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    dg.setAttribute("aD", new THREE.BufferAttribute(d, 4));
    const du = duskUniforms();
    this.dust = new THREE.Points(dg, new THREE.ShaderMaterial({ vertexShader: DUST_VERT, fragmentShader: DUST_FRAG, transparent: true, depthWrite: false, uniforms: { ...this.song, ...du, uBend: this.bend, uScale: { value: 1 }, uGo: { value: 0 } } }));
    this.dust.frustumCulled = false;
    this.dust.onBeforeRender = (r, _s, cam) => {
      const t = r.getRenderTarget();
      this.dust.material.uniforms.uScale.value = (t ? t.height : r.domElement.height) / Math.tan(((cam as THREE.PerspectiveCamera).fov * Math.PI) / 360);
    };
    this.group.add(this.dust);
  }

  /** The song, as something a shader can look things up in. */
  private press(s: Score) {
    if (s === this.of) return;
    this.of = s;
    const n = Math.min(4096, s.frames);
    const px = new Uint8Array(n * 4);
    // Unhurried: a wall that jumps between frames is noise, not music.
    const soft = (v: Float32Array, i: number, w: number) => {
      let sum = 0;
      for (let k = -w; k <= w; k++) sum += v[clamp(i + k, 0, v.length - 1)];
      return sum / (w * 2 + 1);
    };
    for (let i = 0; i < n; i++) {
      px[i * 4] = 255 * soft(s.bass, i, 7);
      px[i * 4 + 1] = 255 * soft(s.mid, i, 6);
      px[i * 4 + 2] = 255 * soft(s.high, i, 4);
    }
    for (const k of s.kicks) {
      const at = k.t / STEP;
      for (let i = Math.max(0, Math.floor(at - 12)); i < Math.min(n, at + 26); i++) {
        const d = i - at;
        px[i * 4 + 3] = Math.max(px[i * 4 + 3], 255 * k.strength * Math.exp(-d * d * (d < 0 ? 0.045 : 0.008)));
      }
    }
    this.map?.dispose();
    this.map = new THREE.DataTexture(px, n, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    this.map.wrapS = THREE.ClampToEdgeWrapping;
    this.map.needsUpdate = true;
    this.song.uSong.value = this.map;
    this.song.uLen.value = n * STEP;
  }

  paint(l: Look) {
    paintDusk(this.wax.uniforms, l);
    paintDusk(this.stone.uniforms, l);
    paintDusk(this.dust.material.uniforms, l);
    this.hot.value.copy(l.sun).lerp(new THREE.Color(1, 0.22, 0.08), 0.5);
  }

  view(aspect: number): View {
    const tall = aspect < 0.85;
    return {
      at: [-0.1 + this.x * 0.3 + this.side, tall ? 0.35 : 0.2, tall ? -1.6 : -1.1],
      yaw: tall ? -0.2 : -0.34,
      pitch: tall ? 0.44 : 0.33,
      high: tall ? 2.4 : 1.55,
      wide: 1.5,
      fov: 38,
      yaws: 0.75,
      pitches: [-0.17, 0.6],
      sky: [tall ? 0.42 : 0.52, 0.8, 0.95],
      place: [7.3, 1.15, 0.35, 0],
    };
  }

  step(f: Feed) {
    const { moment: m, score, at, dt } = f;
    if (score) this.press(score);
    const round = !m.known || !score || score.duration === 24;
    this.song.uAt.value = at;
    this.song.uRound.value = round ? 1 : 0;
    this.go = (this.go + dt * SPEED) % (AHEAD + BEHIND);
    this.dust.material.uniforms.uGo.value = this.go;
    if (!score) return;
    // The needle is where the groove is: the same sum the shader does.
    const read = (v: Float32Array) => {
      let s = 0;
      const i = Math.round(at / STEP);
      for (let k = -7; k <= 7; k++) s += v[clamp(i + k, 0, v.length - 1)];
      return s / 15;
    };
    const [b, g] = [read(score.bass), read(score.mid)];
    const x = b * 0.22 * Math.sin(at * 10.5) + b * 0.06 * Math.sin(at * 19) + g * 0.05 * Math.sin(at * 31);
    const v = dt ? (x - this.x) / dt : 0;
    this.x = x;
    this.side = damp(this.side, 0, 2, dt);
    if (m.kick) this.hop.hit(m.kick * 0.035);
    this.yawing.step(dt, clamp(v * 0.05, -0.16, 0.16));
    this.hop.step(dt);
    const y = -DEEP * 0.93 * (0.84 + 0.1 * b) + 0.02 + this.hop.x;
    this.arm.position.set(x, y, 0);
    this.arm.rotation.set(-0.06 - this.hop.x * 0.6, 0, -this.yawing.x);
    this.tip.value.set(x, y + 0.06, 0);
    this.heat.value = damp(this.heat.value, 0.22 + m.level * 0.7 + m.kick * 1.3, m.kick ? 60 : 7, dt);
  }

  dispose() {
    this.map?.dispose();
    scrap(this.group);
  }
}
