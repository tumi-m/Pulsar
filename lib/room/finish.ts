/**
 * From light to picture: the glow round what shines, a soft shoulder so
 * highlights roll off like film, a little vignette, and grain, which is also
 * what keeps a dark sky from breaking into bands.
 *
 * The glow is a pyramid, down by halves and back up, so it is wide and costs
 * about as much as one more look at the frame.
 */
import * as THREE from "three";

const VERT = `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const DOWN = `varying vec2 vUv; uniform sampler2D uMap; uniform vec2 uPx; uniform float uFirst;
vec3 tap(vec2 o){ vec3 c = texture2D(uMap, vUv + o * uPx).rgb;
  // One very bright speck mustn't flash the whole glow.
  if (uFirst > 0.5) { c = min(c, vec3(24.0)); float l = max(c.r, max(c.g, c.b)); c *= smoothstep(1.05, 2.6, l); c /= 1.0 + 0.12 * l; }
  return c; }
void main(){
  vec3 c = tap(vec2(0.0)) * 0.125 + (tap(vec2(-1,-1)) + tap(vec2(1,-1)) + tap(vec2(-1,1)) + tap(vec2(1,1))) * 0.125;
  c += (tap(vec2(-2,0)) + tap(vec2(2,0)) + tap(vec2(0,-2)) + tap(vec2(0,2))) * 0.0625 + (tap(vec2(-2,-2)) + tap(vec2(2,-2)) + tap(vec2(-2,2)) + tap(vec2(2,2))) * 0.03125;
  gl_FragColor = vec4(c, 1.0); }`;
const UP = `varying vec2 vUv; uniform sampler2D uMap; uniform vec2 uPx; uniform float uGain;
void main(){ vec3 c = texture2D(uMap, vUv).rgb * 4.0;
  c += (texture2D(uMap, vUv + vec2(1,0)*uPx).rgb + texture2D(uMap, vUv - vec2(1,0)*uPx).rgb + texture2D(uMap, vUv + vec2(0,1)*uPx).rgb + texture2D(uMap, vUv - vec2(0,1)*uPx).rgb) * 2.0;
  c += texture2D(uMap, vUv + uPx).rgb + texture2D(uMap, vUv - uPx).rgb + texture2D(uMap, vUv + vec2(1,-1)*uPx).rgb + texture2D(uMap, vUv + vec2(-1,1)*uPx).rgb;
  gl_FragColor = vec4(c / 16.0 * uGain, 1.0); }`;
const LAST = `varying vec2 vUv; uniform sampler2D uMap, uGlow; uniform float uGrain, uBloom, uSeed, uDim; uniform vec2 uSize;
float h(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main(){
  vec3 c = texture2D(uMap, vUv).rgb + texture2D(uGlow, vUv).rgb * uBloom;
  vec2 q = vUv - 0.5; c *= 1.0 - dot(q, q) * 0.62;
  c *= uDim;
  // Straight up to about 0.6, then a long shoulder; colour kept as it goes.
  vec3 x = max(c, 0.0); float l = max(x.r, max(x.g, x.b));
  float t = l < 0.6 ? l : 0.6 + 0.4 * (1.0 - exp(-(l - 0.6) / 0.62));
  c = x * (t / max(l, 1e-4)); c = mix(c, vec3(t), smoothstep(1.6, 7.0, l) * 0.8);
  c = mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  vec2 g = floor(vUv * uSize); float n = h(g + uSeed) + h(g * 1.31 + uSeed + 17.0) - 1.0;
  c += n * uGrain * (0.6 + 0.4 * (1.0 - t));
  gl_FragColor = vec4(c, 1.0); }`;

export class Finish {
  private main: THREE.WebGLRenderTarget;
  private steps: THREE.WebGLRenderTarget[] = [];
  private quad: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private stage = new THREE.Scene();
  private eye = new THREE.Camera();
  private down: THREE.ShaderMaterial;
  private up: THREE.ShaderMaterial;
  readonly last: THREE.ShaderMaterial;
  private frame = 0;

  constructor(samples: number) {
    const half = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.main = new THREE.WebGLRenderTarget(4, 4, { ...half, samples });
    for (let i = 0; i < 5; i++) this.steps.push(new THREE.WebGLRenderTarget(4, 4, { ...half, depthBuffer: false }));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const make = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, add = false) =>
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...(add ? { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true } : {}) });
    this.down = make(DOWN, { uMap: { value: null }, uPx: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
    this.up = make(UP, { uMap: { value: null }, uPx: { value: new THREE.Vector2() }, uGain: { value: 1 } }, true);
    this.last = make(LAST, { uMap: { value: null }, uGlow: { value: null }, uGrain: { value: 0.022 }, uBloom: { value: 0.42 }, uSeed: { value: 0 }, uDim: { value: 1 }, uSize: { value: new THREE.Vector2() } });
    this.quad = new THREE.Mesh(g, this.down);
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
  }

  resize(w: number, h: number) {
    this.main.setSize(w, h);
    this.steps.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
    this.last.uniforms.uSize.value.set(w, h);
  }

  render(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    r.setRenderTarget(this.main);
    r.render(scene, camera);
    const pass = (m: THREE.ShaderMaterial, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget | null) => {
      m.uniforms.uMap.value = from.texture;
      m.uniforms.uPx?.value.set(1 / from.width, 1 / from.height);
      this.quad.material = m;
      r.setRenderTarget(to);
      r.render(this.stage, this.eye);
    };
    const auto = r.autoClear;
    r.autoClear = false;
    this.steps.forEach((t, i) => {
      this.down.uniforms.uFirst.value = i ? 0 : 1;
      pass(this.down, i ? this.steps[i - 1] : this.main, t);
    });
    for (let i = this.steps.length - 1; i > 0; i--) {
      this.up.uniforms.uGain.value = 0.85;
      pass(this.up, this.steps[i], this.steps[i - 1]);
    }
    this.last.uniforms.uGlow.value = this.steps[0].texture;
    // Grain at the rate film ran, not the screen's.
    this.last.uniforms.uSeed.value = (this.frame++ % 61) * 3.7;
    pass(this.last, this.main, null);
    r.autoClear = auto;
  }

  dispose() {
    this.main.dispose();
    this.steps.forEach((t) => t.dispose());
    this.quad.geometry.dispose();
    [this.down, this.up, this.last].forEach((m) => m.dispose());
  }
}
