/**
 * The room the machine is photographed in: a big soft light overhead, a strip
 * down one side, a dim wall behind the camera. Only reflections see it.
 */
import * as THREE from "three";

export function studio(renderer: THREE.WebGLRenderer, paint: THREE.Color): THREE.Texture {
  const scene = new THREE.Scene();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const flat = new THREE.PlaneGeometry(1, 1);
  const made: THREE.Material[] = [];
  const lit = (level: number, tint: THREE.ColorRepresentation = "#ffffff") => {
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(level), side: THREE.DoubleSide });
    made.push(m);
    return m;
  };
  const room = new THREE.Mesh(box, lit(0.2, "#eef1f6"));
  room.scale.set(44, 30, 44);
  scene.add(room);
  const panel = (w: number, h: number, level: number, at: [number, number, number], tint?: string) => {
    const m = new THREE.Mesh(flat, lit(level, tint));
    m.scale.set(w, h, 1);
    m.position.set(...at);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  // Overhead bank, split so its reflection has an edge to read.
  panel(13, 6, 11, [-4, 13, 4], "#fff6ea");
  panel(5, 6, 6, [9, 13, 3], "#fff6ea");
  // A tall sheet up behind the camera: the front face grades from it, top to bottom.
  panel(22, 7, 2.6, [-6, 12, 17], "#fffaf2");
  // The long strip that draws a highlight down the left edges.
  panel(2.4, 20, 12, [-18, 2, 5]);
  // A cool rim from behind on the right, and a dim fill beside the lens.
  panel(3, 16, 5, [17, 3, -6], "#dbe8ff");
  panel(12, 10, 0.75, [14, -2, 15], "#e6eeff");
  // Black flags: metal looks like metal because of what is black in it.
  panel(6, 18, 0.01, [-12, 1, 15]);
  panel(5, 18, 0.01, [19, 0, 5]);
  // The surface it floats over throws a little of its own colour up.
  const floor = new THREE.Mesh(flat, lit(0.4, new THREE.Color(paint).lerp(new THREE.Color("#9a948c"), 0.6)));
  floor.scale.set(44, 44, 1);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -13;
  scene.add(floor);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const map = pmrem.fromScene(scene, 0.018).texture;
  pmrem.dispose();
  made.forEach((m) => m.dispose());
  box.dispose();
  flat.dispose();
  return map;
}

/**
 * The soft shadow on the wall behind: a rounded box blurred by a gaussian,
 * worked out exactly in the shader rather than sampled from a map (after Evan
 * Wallace), so it has no banding, no texture and no edge.
 */
export function shadowMaterial(half: THREE.Vector2, corner: number, sigma: number, opacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { half_: { value: half }, corner: { value: corner }, sigma: { value: sigma }, opacity: { value: opacity } },
    vertexShader: "varying vec2 p; void main(){ p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `
      varying vec2 p;
      uniform vec2 half_; uniform float corner, sigma, opacity;
      float gauss(float x, float s){ return exp(-(x * x) / (2.0 * s * s)) / (2.5066283 * s); }
      vec2 erf2(vec2 x){ vec2 s = sign(x), a = abs(x); x = 1.0 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a; x *= x; return s - s / (x * x); }
      float row(float x, float y, float s, float c, vec2 h){
        float d = min(h.y - c - abs(y), 0.0);
        float curved = h.x - c + sqrt(max(0.0, c * c - d * d));
        vec2 i = 0.5 + 0.5 * erf2((x + vec2(-curved, curved)) * (0.70710678 / s));
        return i.y - i.x;
      }
      float hash(vec2 q){ return fract(sin(dot(q, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        float lo = p.y - half_.y, hi = p.y + half_.y;
        float a = clamp(-3.0 * sigma, lo, hi), b = clamp(3.0 * sigma, lo, hi);
        float st = (b - a) / 8.0, y = a + st * 0.5, v = 0.0;
        for (int i = 0; i < 8; i++){ v += row(p.x, p.y - y, sigma, corner, half_) * gauss(y, sigma) * st; y += st; }
        gl_FragColor = vec4(vec3(0.01, 0.012, 0.03), v * opacity + (hash(gl_FragCoord.xy) - 0.5) / 255.0);
      }`,
  });
}

/** The window's own reflection: two soft slanting bands that slide as the machine turns. */
export function glareMaterial(level: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { slide: { value: 0 }, level: { value: level } },
    vertexShader: "varying vec2 p; void main(){ p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `
      varying vec2 p; uniform float slide, level;
      float band(float x, float a, float b, float soft){ return smoothstep(a - soft, a + soft, x) * (1.0 - smoothstep(b - soft, b + soft, x)); }
      void main(){
        float x = p.x + p.y * 0.55 + slide;
        float v = band(x, -4.6, -1.5, 0.5) * 0.8 + band(x, -0.9, -0.2, 0.3) * 0.45;
        v *= 0.35 + 0.65 * smoothstep(-2.6, 3.0, p.y);
        gl_FragColor = vec4(vec3(1.0, 0.985, 0.95) * v * level, 1.0);
      }`,
  });
}
