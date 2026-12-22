/**
 * A record, lit the way records are: the grooves run round it, so every light
 * smears into a bright wedge from the label to the rim, and the wedges stay put
 * while the record turns under them.
 */
import * as THREE from "three";

export interface VinylLight {
  dir: THREE.Vector3;
  colour: THREE.Color;
}

const VERT = /* glsl */ `
varying vec2 vP;
varying vec3 vW;
varying vec3 vX;
varying vec3 vY;
varying vec3 vN;
void main() {
  vP = position.xy;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vX = normalize(mat3(modelMatrix) * vec3(1.0, 0.0, 0.0));
  vY = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));
  vN = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */ `
precision highp float;
varying vec2 vP;
varying vec3 vW;
varying vec3 vX;
varying vec3 vY;
varying vec3 vN;
uniform float uTurn;
uniform float uGrooves;
uniform float uLevel;
uniform float uReach;
uniform float uGraze;
uniform float uHazeNear;
uniform float uHazeFar;
uniform vec3 uHaze;
uniform vec3 uWax;
uniform vec3 uLow;
uniform vec3 uTop;
uniform vec3 uLightDir[3];
uniform vec3 uLightColour[3];

float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float noise(float x) { float i = floor(x); float f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash(i), hash(i + 1.0), f); }

void main() {
  float r = length(vP);
  if (r > 1.0) discard;
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = normalize(vN);
  if (dot(N, V) < 0.0) N = -N;
  vec2 u = vP / max(r, 1e-4);
  vec3 radial = normalize(vX * u.x + vY * u.y);
  vec3 T = normalize(-vX * u.y + vY * u.x);
  float px = fwidth(r);
  float NdV = max(dot(N, V), 0.02);

  // Where the needle goes: a smooth lead-in, five songs of different lengths
  // with a hair's gap between, a run-out by the label.
  float play = smoothstep(0.375, 0.38, r) * (1.0 - smoothstep(0.968, 0.972, r));
  float gap = 0.0;
  for (int i = 0; i < 4; i++) {
    float at = i == 0 ? 0.503 : i == 1 ? 0.587 : i == 2 ? 0.742 : 0.839;
    gap = max(gap, 1.0 - smoothstep(0.0007, 0.0007 + max(px, 0.0011), abs(r - at)));
  }
  play *= 1.0 - gap * 0.7;

  // Loud and quiet passages show as slightly different greys; they turn with it.
  float a = atan(vP.y, vP.x) + uTurn;
  float band = noise(r * 64.0) * 0.5 + noise(r * 190.0 + 7.0) * 0.3 + noise(r * 23.0 + 3.0) * 0.4;
  float g = r * uGrooves;
  float fine = 1.0 - smoothstep(0.18, 0.62, fwidth(g));
  float groove = sin(g * 6.28318) * fine;
  float warp = sin(a * 2.0 + r * 5.0) * 0.012 + sin(a + 1.7) * 0.01;

  vec3 colour = uWax * (0.55 + 0.5 * band) * (0.8 + 0.2 * groove);
  // Sky in the surface, more of it the flatter you look. The grooves break most of it up.
  float fres = (0.04 + 0.96 * pow(1.0 - NdV, 5.0)) * mix(0.8, 0.17, play);
  vec3 R = reflect(-V, N);
  vec3 sky = mix(uLow, uTop, smoothstep(-0.02, 0.62, R.y));
  colour += sky * fres * (0.4 + 0.25 * band);

  vec3 over = normalize(vec3(uLightDir[0].x, 0.0, uLightDir[0].z) + 1e-4);
  float ahead = dot(radial, over) * r;
  // Lying flat, it blazes on the far side, throws a little of it back at you
  // on the near side, and is black to the left and right.
  float side = 0.2 + 0.8 * smoothstep(-0.05, 0.62, ahead) + 0.34 * smoothstep(-0.3, -0.8, ahead);

  for (int i = 0; i < 3; i++) {
    vec3 L = normalize(uLightDir[i]);
    vec3 H = normalize(L + V);
    float t = dot(T, H) + warp;
    // Across the groove: a narrow wedge. Along the radius: nearly the whole of it.
    float wide = mix(0.026, 0.074, band) * (1.0 + uLevel * 0.55);
    float wedge = exp(-(t * t) / (wide * wide));
    float halo = exp(-(t * t) / 0.034) * 0.085;
    float across = dot(radial, H) - groove * 0.24;
    float reach = exp(-(across * across) / uReach);
    float lit = (wedge * (0.5 + 0.8 * band) + halo) * reach * play;
    // The run-out and the gaps are flat wax: they only mirror.
    float mirror = pow(max(dot(N, H), 0.0), 220.0) * (1.0 - play) * 1.4;
    // Grooves are a grating, faintly.
    vec3 grating = 0.5 + 0.5 * cos(6.28318 * (vec3(0.0, 0.33, 0.67) + t * 2.6 + r * 1.7));
    lit *= mix(1.0, (0.16 + 1.5 * pow(1.0 - NdV, 2.6)) * side, uGraze);
    colour += uLightColour[i] * (lit * mix(vec3(1.0), grating, 0.22) + mirror) * (1.0 + uLevel * 0.5);
  }

  // A rolled edge, lit on the side the light is on.
  float rim = smoothstep(0.993 - px, 0.996, r) * (1.0 - smoothstep(0.999, 1.0, r));
  float lee = smoothstep(-0.35, 0.75, dot(radial, over));
  colour += (sky * 0.7 + uLightColour[0] * 0.5) * rim * mix(0.1, 1.0, lee);

  float haze = smoothstep(uHazeNear, uHazeFar, distance(cameraPosition, vW));
  colour = mix(colour, uHaze, haze);
  float alpha = 1.0 - smoothstep(1.0 - px * 1.4, 1.0, r);
  gl_FragColor = vec4(colour, alpha);
  #include <colorspace_fragment>
}`;

export function vinylMaterial(grooves: number, wax: THREE.ColorRepresentation = "#0b0912"): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTurn: { value: 0 },
      uGrooves: { value: grooves },
      uLevel: { value: 0 },
      uReach: { value: 0.62 },
      uGraze: { value: 0 },
      uHazeNear: { value: 1e5 },
      uHazeFar: { value: 1e6 },
      uHaze: { value: new THREE.Color() },
      uWax: { value: new THREE.Color(wax) },
      uLow: { value: new THREE.Color() },
      uTop: { value: new THREE.Color() },
      uLightDir: { value: [new THREE.Vector3(0, 0.3, -1), new THREE.Vector3(-1, 0.6, 0.4), new THREE.Vector3(1, 0.5, 0.6)] },
      uLightColour: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] },
    },
  });
}

/** A flat disc of radius 1. */
export const discGeometry = (segments = 160) => new THREE.CircleGeometry(1, segments);
