/**
 * Fourth: a record with four dimensions.
 *
 * The surface of a ball in our space can't be covered in circles that never
 * cross. The surface of a ball in four dimensions can (Heinz Hopf, 1931), and
 * each circle is linked once through every other. That is what this is: a few
 * hundred of those circles, all the same size, turned in four dimensions and
 * only then cast into three, the way a globe is cast onto a map. They look
 * bigger as they come round because that is where the map stretches.
 *
 * Bands of the spectrum lie on it from the middle out. A kick gives it a shove
 * through two planes at once, which is a thing only four dimensions have room for.
 */
import * as THREE from "three";
import { BANDS } from "@/lib/beat/analyse";
import { clamp, damp, DUSK, duskUniforms, paintDusk, scrap, TAU, type Act, type Feed, type Look, type View } from "./kit";

const VERT = /* glsl */ `
uniform mat4 uTurn; uniform float uBand[${BANDS}]; uniform float uWide, uRun, uKick; uniform vec2 uSize;
attribute vec4 aF; // latitude, longitude, band, chance
varying float vX, vE, vD, vS, vFade; varying vec3 vC, vP, vT;
vec4 on(float a){ float e = aF.x; return uTurn * vec4(cos(e) * cos(a), cos(e) * sin(a), sin(e) * cos(a + aF.y), sin(e) * sin(a + aF.y)); }
vec3 cast_(vec4 q){ return q.xyz / max(1.0 - q.w, 0.02); }
void main(){
  float a = position.x * 6.2831853; vec4 q = on(a); vec3 p = cast_(q); vec3 t = cast_(on(a + 0.02)) - cast_(on(a - 0.02));
  int b = int(aF.z); float e = uBand[b]; vE = e; vS = a;
  // As thick as each other in four dimensions; the map does the rest.
  float k = 1.0 / max(1.0 - q.w, 0.02); float wide = uWide * (0.4 + 1.1 * e) * min(k, 4.0);
  // Where the map runs away to nowhere, they thin to a thread and are gone.
  float near = smoothstep(3.5, 1.9, sqrt((1.0 + q.w) / max(1.0 - q.w, 1e-4))); wide *= near;
  vec4 mv = modelViewMatrix * vec4(p, 1.0); vec3 tv = normalize(mat3(modelViewMatrix) * t + 1e-6); vec3 v = normalize(-mv.xyz); vec3 s = normalize(cross(tv, v));
  // Never thinner than a pixel, only fainter.
  float px = 2.0 * -mv.z / (projectionMatrix[1][1] * uSize.y); float w = max(wide, px * 0.75); vFade = min(1.0, wide / w); if (near <= 0.0) w = 0.0;
  mv.xyz += s * position.y * w; vX = position.y; vP = -mv.xyz; vT = tv; vD = length(p); vC = vec3(aF.y / 6.2831853, aF.x, aF.w);
  gl_Position = projectionMatrix * mv; }`;
const FRAG = /* glsl */ `
${DUSK}
uniform float uRun, uKick, uGlow, uMidst; uniform vec3 uHot; varying float vX, vE, vD, vS, vFade; varying vec3 vC, vP, vT;
vec3 tone(float t){ vec3 a = uSun, b = uLow, c = uCool, d = mix(uCool, vec3(0.12, 0.7, 0.72), 0.5), e = mix(uSun, vec3(1.0, 0.9, 0.75), 0.6); t = fract(t) * 5.0;
  vec3 k = mix(a, b, smoothstep(0.0, 1.0, t)); k = mix(k, c, smoothstep(1.0, 2.0, t)); k = mix(k, d, smoothstep(2.0, 3.0, t)); k = mix(k, e, smoothstep(3.0, 4.0, t)); return mix(k, a, smoothstep(4.0, 5.0, t)); }
void main(){
  float z = sqrt(max(1.0 - vX * vX, 0.0)); vec3 v = normalize(vP); vec3 s = normalize(cross(normalize(vT), v)); vec3 n = normalize(s * vX + v * z);
  // Into the room's own axes, so the light stays put as you go round it.
  vec3 nw = normalize((vec4(n, 0.0) * viewMatrix).xyz), vw = normalize((vec4(v, 0.0) * viewMatrix).xyz);
  vec3 base = tone(vC.x + 0.04 * sin(vC.y * 3.0)); float f = 0.05 + 0.95 * pow(1.0 - z, 4.0);
  base = base * base * 0.55 + base * 0.45; vec3 c = base * (0.03 + 0.2 * max(nw.y * 0.5 + 0.5, 0.0) + 0.55 * max(dot(nw, normalize(vec3(-0.4, 0.8, 0.45))), 0.0)); c += dusk(reflect(-vw, nw), 0.25) * f * 0.7;
  // The sound runs along each circle, lit where it is.
  float r = fract((vS / 6.2831853) - uRun + vC.x * 2.0 + vC.y * 0.25); float comet = exp(-r * 7.0) + exp(-(1.0 - r) * 60.0);
  c += mix(base, uHot, 0.35) * (vE * vE * (0.35 + 2.6 * comet) + uKick * comet * 1.3) * uGlow;
  // Air between you and the far side of it; and it shades itself toward the middle.
  c *= 0.42 + 0.58 * smoothstep(0.35, 1.5, vD); float back = smoothstep(uMidst - 1.6, uMidst + 2.6, length(vP)); c = mix(c, mix(uMid, uLow, 0.35) * 0.32, back * 0.72);
  float a = vFade * smoothstep(1.0, 0.86, abs(vX));
  gl_FragColor = vec4(c, a); }`;

type Plane = [number, number];
/** One turn in one plane of four. */
function turn(m: THREE.Matrix4, [a, b]: Plane, by: number, tmp: THREE.Matrix4) {
  const e = tmp.identity().elements;
  const [c, s] = [Math.cos(by), Math.sin(by)];
  e[a * 5] = e[b * 5] = c;
  e[a * 4 + b] = s;
  e[b * 4 + a] = -s;
  m.premultiply(tmp);
}
const PLANES: Plane[] = [[0, 3], [1, 2], [1, 3], [0, 2], [2, 3], [0, 1]];
/** What it does when nobody touches it, in radians a second. */
const REST = [0.17, 0.11, 0.0, 0.0, 0.07, 0.0];

export class Fourth implements Act {
  readonly group = new THREE.Group();
  private mat: THREE.ShaderMaterial;
  private state = new THREE.Matrix4();
  private tmp = new THREE.Matrix4();
  private speed = REST.map((v) => v);
  private band = new Float32Array(BANDS);
  private run = 0;
  private side = 1;

  constructor(o: { light: boolean }) {
    const lat = o.light ? 14 : 20;
    const lon = o.light ? 26 : 34;
    const seg = o.light ? 110 : 170;
    const g = new THREE.InstancedBufferGeometry();
    const pos = new Float32Array((seg + 1) * 6);
    const idx: number[] = [];
    for (let i = 0; i <= seg; i++) {
      pos.set([i / seg, -1, 0, i / seg, 1, 0], i * 6);
      if (i < seg) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    const f = new Float32Array(lat * lon * 4);
    let k = 0;
    for (let i = 0; i < lat; i++) {
      const p = (i + 0.5) / lat;
      // A slice taken out, further round on each shell, so you can see in.
      const from = p * 1.5;
      for (let j = 0; j < lon; j++) f.set([0.16 + p * 1.2, from + (j / lon) * TAU * 0.7, Math.min(BANDS - 1, Math.floor(p * BANDS)), ((i * 7 + j * 13) % 17) / 17], k++ * 4);
    }
    g.setAttribute("aF", new THREE.InstancedBufferAttribute(f, 4));
    g.instanceCount = k;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.DoubleSide,
      transparent: true,
      alphaToCoverage: true,
      uniforms: { ...duskUniforms(), uTurn: { value: this.state }, uBand: { value: this.band }, uWide: { value: o.light ? 0.0135 : 0.0115 }, uRun: { value: 0 }, uKick: { value: 0 }, uGlow: { value: 1 }, uMidst: { value: 10 }, uHot: { value: new THREE.Color() }, uSize: { value: new THREE.Vector2(1, 1) } },
    });
    const m = new THREE.Mesh(g, this.mat);
    m.frustumCulled = false;
    m.onBeforeRender = (r, _s, cam) => {
      this.mat.uniforms.uMidst.value = cam.position.length();
      const t = r.getRenderTarget();
      this.mat.uniforms.uSize.value.set(t ? t.width : r.domElement.width, t ? t.height : r.domElement.height);
    };
    this.group.add(m);
    turn(this.state, [0, 3], 0.6, this.tmp);
    turn(this.state, [1, 2], 0.9, this.tmp);
  }

  paint(l: Look) {
    paintDusk(this.mat.uniforms, l);
    this.mat.uniforms.uHot.value.copy(l.sun).lerp(new THREE.Color(1, 0.3, 0.12), 0.4);
  }
  view(aspect: number): View {
    return { at: [0, 0, 0], yaw: 0.4, pitch: 0.32, high: aspect < 0.85 ? 3.6 : 3.1, wide: 2.9, fov: 30, yaws: 3, pitches: [-0.6, 0.8], sky: [-0.55, 0.4, 0.6] };
  }
  /** A hand turns it through the fourth dimension, and it goes on turning when let go. */
  drag(dx: number, dy: number) {
    this.speed[0] = clamp(this.speed[0] + dx * 5, -5, 5);
    this.speed[2] = clamp(this.speed[2] - dy * 5, -5, 5);
    return true;
  }
  step({ moment: m, dt }: Feed) {
    if (m.beat >= 0) this.side = m.beat % 2 ? -1 : 1;
    if (m.kick) {
      // Both planes at once: a shove, and a twist one way and then the other.
      this.speed[0] += m.kick * 0.85;
      this.speed[1] += m.kick * 0.65;
      this.speed[4] += m.kick * 0.5 * this.side;
    }
    for (let i = 0; i < 6; i++) {
      this.speed[i] = damp(this.speed[i], REST[i] * (0.6 + m.level * 0.9), 2.1, dt);
      if (this.speed[i]) turn(this.state, PLANES[i], this.speed[i] * dt, this.tmp);
    }
    for (let b = 0; b < BANDS; b++) {
      const v = m.bands ? m.bands[b] / 255 : 0;
      this.band[b] = damp(this.band[b], v * v, v * v > this.band[b] ? 34 : 6, dt);
    }
    this.run = (this.run + dt * (0.1 + m.level * 0.22)) % 1;
    const u = this.mat.uniforms;
    u.uRun.value = this.run;
    u.uKick.value = damp(u.uKick.value, m.kick, m.kick ? 80 : 6, dt);
  }
  dispose() {
    scrap(this.group);
  }
}
