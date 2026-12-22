/**
 * Groove: a needle in a record, seen from the wax.
 *
 * The cut is what a cutter leaves: a right-angled V, each wall pushed about by
 * a channel of its own, so ripples run from the lip to the bottom. It is made
 * from the song that is on. Bass swings both walls together, the middle works
 * them separately, treble combs them, and a kick drives the cutter deeper. A
 * second is SPEED long, so what is coming is what you are about to hear, and it
 * is under the needle when you hear it. The cuts either side are the turns
 * before and after, 1.8 seconds away, as they are on a record.
 *
 * The diamond is a cone with a ball for a tip. It never reaches the bottom: it
 * rides on two points, one on each wall, and sinks when the walls part.
 */
import * as THREE from "three";
import { Spring } from "@/lib/beat/spring";
import type { Score } from "@/lib/beat/analyse";
import { STEP } from "@/lib/beat/analyse";
import { clamp, damp, DUSK, duskUniforms, mix, NOISE, paintDusk, ROUND, scrap, sequence, smooth, TAU, type Act, type Feed, type Look, type View } from "./kit";

const SPEED = 2.5;
/** Seconds round, at 33⅓. */
const TURN = 1.8;
const PITCH = 1.26;
/** Half as wide as a quiet cut is at the top; and, being a right angle, as deep. */
const HALF = 0.4;
/** How much of it there is, before and after the needle, and how many turns each side. */
const AHEAD = 36;
const BEHIND = 9;
const SIDE = 11;
/** The world falls away, so there is a horizon to come over. */
const [BEND, DROP] = [-0.0055, 0.0022];

/** The diamond: how round its point, half its angle, and how wide it gets. */
const BALL = 0.25;
const LEAN = (27.5 * Math.PI) / 180;
const SHANK = 0.84;
/** From the middle of the ball down to where the cone would come to a point, and up to where it stops being one. */
const APEX = BALL / Math.sin(LEAN);
const NECK = SHANK / Math.tan(LEAN);

/** Whole turns in ROUND, so the quiet song's groove joins its own beginning. */
const w = (perSecond: number) => ((Math.round((perSecond * ROUND) / TAU) * TAU) / ROUND).toFixed(6);
/** How a kick opens the cut, `d` steps of the score after it: quickly, and then not so quickly shut. */
const swell = (d: number) => Math.exp(-d * d * (d < 0 ? 0.0135 : 0.0028));
/** The two walls. `edges` below asks the same thing for the needle. */
const CUT = /* glsl */ `
uniform sampler2D uSong; uniform float uAt, uLen, uRound;
vec4 song(float t){ float x = uRound > 0.5 ? fract(t / uLen) : t / uLen; vec4 s = texture2D(uSong, vec2(clamp(x, 0.0005, 0.9995), 0.5));
  // Before it starts and after it ends the spiral is bare.
  return uRound > 0.5 ? s : s * smoothstep(-0.02, 0.05, t) * smoothstep(uLen + 0.02, uLen - 0.05, t); }
float when(float z, float turn){ return uAt - z / ${SPEED.toFixed(2)} + turn * ${TURN.toFixed(2)}; }
/** Where the left lip and the right lip are, from the middle of their turn. \`fine\` is how much of the treble there is any point in drawing. */
vec2 lips(float t, float turn, float fine){ vec4 s = song(t); float k = turn * 1.7;
  float both = s.r * (0.07 * sin(t * ${w(4.4)} + k) + 0.03 * sin(t * ${w(8.1)} + 1.3 * sin(t * ${w(2.1)}) + k * 2.0));
  vec2 mid = s.g * (0.014 * sin(t * ${w(12.8)} + 1.5 * sin(t * ${w(5.2)} + k) + vec2(k, k + 1.9)) + 0.006 * sin(t * ${w(22.3)} + 1.8 * sin(t * ${w(8.7)} + vec2(0.0, 2.2)) + k));
  vec2 top = s.b * fine * (0.0042 * sin(t * ${w(43)} + 2.2 * sin(t * ${w(15.5)} + vec2(0.0, 1.4) + k)) + 0.0026 * sin(t * ${w(67)} + 2.4 * sin(t * ${w(24)} + vec2(2.0, 0.3))));
  float half_ = ${HALF.toFixed(2)} * (0.88 + 0.1 * s.r + 0.26 * s.a); return both + vec2(-half_, half_) + mid + top; }
float fineAt(float z){ return smoothstep(15.0, 5.0, -z); }
`;

/** What black wax and diamond have around them. Few lights, small and strong: gloss is what it reflects. */
const LAMPS = /* glsl */ `
uniform vec3 uApex, uHot; uniform float uHeat;
vec3 lamps(vec3 r, float rough){
  float y = max(r.y, 0.0); float soft = 1.0 / (1.0 + rough * 9.0);
  // Evening straight ahead: a band of it, brightest where the sun went down.
  float ahead = max(dot(normalize(vec3(r.x, 0.0, r.z)), normalize(vec3(-0.12, 0.0, -1.0))), 0.0);
  vec3 c = mix(uLow, uSun, 0.45 * ahead) * exp(-pow(y * mix(5.2, 3.6, rough), 1.4)) * (0.12 + 1.35 * pow(ahead, 5.0));
  c += mix(uMid, uTop, smoothstep(0.1, 0.8, y)) * 0.55 * (0.4 + 0.6 * ahead);
  // Two long lamps: one over the left shoulder, one low down on the right.
  float a = length(vec2(dot(r, normalize(vec3(0.35, -0.2, 0.9))) * 0.45, dot(r, normalize(vec3(0.55, 0.83, -0.03))) - 0.1)); c += vec3(1.0, 0.94, 0.88) * 7.5 * soft * smoothstep(0.17 + rough, 0.09, a) * smoothstep(0.1, 0.75, dot(r, vec3(-0.8, 0.5, 0.2)));
  float b = length(vec2(dot(r, vec3(0.0, 1.0, 0.0)) - 0.34, (dot(r, normalize(vec3(0.6, 0.0, 0.8))) - 0.2) * 0.4)); c += uCool * 3.4 * soft * smoothstep(0.15 + rough, 0.02, b) * step(0.0, r.x);
  return c * smoothstep(-0.12 - rough, 0.02, r.y); }
const float K = ${(Math.tan(LEAN) ** 2).toFixed(5)}, NECK = ${NECK.toFixed(4)}, SHANK = ${SHANK.toFixed(3)};
/** Where a line meets the diamond, from outside. \`o\` is from the point the cone would come to. */
float meet(vec3 o, vec3 d, out vec3 n){
  float a = d.x * d.x + d.z * d.z - K * d.y * d.y, b = o.x * d.x + o.z * d.z - K * o.y * d.y, c = o.x * o.x + o.z * o.z - K * o.y * o.y, q = b * b - a * c, t = -1.0;
  if (q > 0.0) { q = sqrt(q); float u = (-b - q) / a, v = (-b + q) / a; float lo = min(u, v), hi = max(u, v); float yl = o.y + d.y * lo, yh = o.y + d.y * hi; t = lo > 0.0 && yl > 0.3 && yl < NECK ? lo : hi > 0.0 && yh > 0.3 && yh < NECK ? hi : -1.0; }
  if (t > 0.0) { vec3 p = o + d * t; n = normalize(vec3(p.x, -K * p.y, p.z)); return t; }
  a = d.x * d.x + d.z * d.z; b = o.x * d.x + o.z * d.z; c = o.x * o.x + o.z * o.z - SHANK * SHANK; q = b * b - a * c;
  if (q > 0.0) { t = (-b - sqrt(q)) / a; vec3 p = o + d * t; if (t > 0.0 && p.y >= NECK) { n = normalize(vec3(p.x, 0.0, p.z)); return t; } }
  return -1.0; }
`;

const VERT = /* glsl */ `
${CUT}
attribute vec4 aC; varying vec4 vC; varying vec3 vW; varying float vZ; varying vec2 vWide;
// aC: which turn, which lip (0 left, 1 right), how far down (0 lip, 1 bottom), and 1 for the land between two cuts.
void main(){ float z = position.z; vec2 l = lips(when(z, aC.x), aC.x, fineAt(z)); float half_ = (l.y - l.x) * 0.5;
  vec3 p = vec3(aC.x * ${PITCH.toFixed(2)} + mix(aC.y < 0.5 ? l.x : l.y, (l.x + l.y) * 0.5, aC.z), -half_ * aC.z, z);
  vC = vec4(position.x, aC.y, aC.z, aC.w); vWide = vec2(half_, position.y); vZ = z; float f = min(z, 0.0); p.x += f * f * ${BEND.toFixed(5)}; p.y -= f * f * ${DROP.toFixed(5)};
  vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const FRAG = /* glsl */ `
${CUT}
${NOISE}
uniform vec3 uTop, uMid, uLow, uSun, uCool;
${LAMPS}
varying vec4 vC; varying vec3 vW; varying float vZ; varying vec2 vWide;
void main(){
  vec3 eye = cameraPosition - vW; float far = length(eye); vec3 v = eye / far;
  bool land = vC.w > 0.5; float right = step(0.5, vC.y), turn = floor(vC.x + 0.5); float down = land ? 0.0 : clamp(vC.z, 0.0, 1.0);
  // A wall leans one way and turns with its own channel; how it turns is the whole of what you see.
  float fine = fineAt(vZ), e = 0.0022 + far * 0.00042; float t = when(vZ, turn); vec2 s = (lips(t - e, turn, fine) - lips(t + e, turn, fine)) / (2.0 * e * ${SPEED.toFixed(2)});
  vec3 wall = right > 0.5 ? vec3(-1.0, 1.0, s.y) : vec3(1.0, 1.0, -s.x);
  // Wax, not glass: the lip is turned over a little, and the bottom has the cutter's own roundness.
  float w = 0.016 + far * 0.0008; float from = land ? min(vWide.y, 1.0 - vWide.y) * 0.45 : down * vWide.x * 1.41; float over = 0.5 * (1.0 - smoothstep(0.0, w, from));
  vec2 q = vec2(vW.x, vZ - mod(uAt, 48.0) * ${SPEED.toFixed(2)}); vec3 n;
  if (land) { float r = step(vWide.y, 0.5); vec3 lipN = vec3(r > 0.5 ? -1.0 : 1.0, 1.0, 0.0); n = mix(vec3(0.0, 1.0, 0.0), normalize(lipN), over); }
  else { n = mix(normalize(wall), vec3(0.0, 1.0, 0.0), max(over, 0.8 * smoothstep(0.9, 1.0, down))); }
  // Up close: the drag of the cutter along the walls; wiping, dust and a needle or two before this one, on the lands.
  float near = 1.0 / (1.0 + far * far * 0.012); float rough;
  if (land) { float rub = n21(q * vec2(70.0, 6.0)) - 0.5, orange = fbm(q * 3.2) - 0.45; n.xz += vec2(rub * 0.02 + orange * 0.02, orange * 0.028) * near; float sc = smoothstep(0.984, 1.0, n21(vec2(q.x * 0.9 + q.y * 0.42, q.y * 0.5 - q.x * 0.2) * vec2(36.0, 1.1))) * near; n.x += sc * 0.3; rough = 0.02 + 0.045 * fbm(q * 1.1 + 3.0) + sc * 0.08; }
  else { float dragged = n21(vec2(down * 34.0 + right * 50.0, q.y * 1.4)) - 0.5; n.y += dragged * 0.05 * near; n.z += (n21(vec2(q.y * 46.0, down * 3.0 + right * 9.0)) - 0.5) * 0.05 * near * (0.3 + song(t).b); rough = 0.03 + 0.03 * n21(vec2(down * 20.0, q.y * 3.0)); }
  float lean = min(vZ, 0.0) * 2.0; n.z += lean * (${DROP.toFixed(5)} * n.y - ${BEND.toFixed(5)} * n.x); n = normalize(n);
  float nv = max(dot(n, v), 0.0); if (dot(n, v) < 0.0) n = normalize(n + v * (0.02 - dot(n, v)));
  vec3 r = reflect(-v, n); float f = 0.043 + 0.957 * pow(1.0 - nv, 5.0);
  // From down in it, the other wall is in the way.
  float lip = down / max(2.0 - down, 0.05); float side = right > 0.5 ? -r.x : r.x; float open = land ? 1.0 : smoothstep(-0.14, 0.12, r.y - max(side, 0.0) * lip) * (1.0 - 0.55 * down * down);
  vec3 c = lamps(r, rough) * f * open;
  // What does get down there gets there by bouncing.
  if (!land) { vec3 other = reflect(r, normalize(vec3(right > 0.5 ? 1.0 : -1.0, 1.0, right > 0.5 ? -s.x : s.y))); c += lamps(other, 0.12) * f * 0.35 * (1.0 - open) * (1.0 - 0.6 * down); }
  // Black, with the least violet in it.
  c += (vec3(0.0052, 0.0042, 0.0088) + uCool * 0.004 * max(n.x, 0.0)) * (land ? 1.0 : 1.0 - 0.7 * down);
  // The edge: the brightest thing on a record.
  float edge = land ? min(vWide.y, 1.0 - vWide.y) * 0.45 : from; float lit = exp(-pow(edge / (0.0042 + far * 0.0009), 2.0)); bool leftLip = land ? vWide.y > 0.5 : right < 0.5; c += (leftLip ? uCool * 0.3 : mix(uSun, uLow, 0.3) * 0.62) * lit * (0.55 + 0.45 * n21(vec2(q.y * 2.6, turn))) / (1.0 + far * 0.03);
  // The needle, in the wax; and the light it gives.
  vec3 o = vW - uApex, m; float near_ = exp(-length(vW.xz - uApex.xz) * 0.35);
  float hit = meet(o, r, m); if (hit > 0.0) { float y = (o + r * hit).y; vec3 g = lamps(reflect(r, m), 0.05) * 0.4 + mix(uLow, uSun, 0.5) * 0.1 + uHot * uHeat * 1.5 * exp(-y * 1.5); c = mix(c, g * f * open + c * 0.12, land ? 0.94 : 0.8); }
  // Lamp behind the left shoulder: the diamond stands in it.
  vec3 l = normalize(vec3(-0.66, 0.6, 0.36)); hit = meet(o + n * 0.01, l, m); float shade = hit > 0.0 ? smoothstep(0.0, 0.55, abs(dot(m, l))) : 0.0; c *= 1.0 - 0.62 * shade;
  // Where it touches: dark all round, and dark under.
  vec3 ball = uApex + vec3(0.0, ${APEX.toFixed(4)}, 0.0); vec3 to = ball - vW; float d = length(to); float gap = max(d - ${BALL.toFixed(3)}, 0.0); c *= 1.0 - 0.8 * exp(-gap * 9.0);
  vec3 h = normalize(to / d + v); float hot = uHeat * (1.0 / (1.0 + d * d * 5.0)); c += uHot * hot * (0.1 * max(dot(n, to / d), 0.0) + 1.6 * pow(max(dot(n, h), 0.0), 70.0)) * (1.0 - 0.5 * down) + uHot * uHeat * 0.9 * exp(-gap * 26.0) * step(0.05, down);
  float haze = 1.0 - exp(-pow(max(-vZ - 3.0, 0.0) * 0.052, 1.8)); c = mix(c, mix(uLow, uSun, 0.32) * 0.72, haze);
  gl_FragColor = vec4(c, 1.0); }`;

const STONE_VERT = `varying vec3 vN, vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }`;
/** Diamond, but bending light a good deal less than one does: a real one would show you only sky, and you want to see it is clear. */
const STONE_FRAG = /* glsl */ `
${CUT}
${NOISE}
${DUSK}
${LAMPS}
varying vec3 vN, vW;
vec3 out_(vec3 p, vec3 d){ vec3 air = mix(uLow, uSun, 0.32) * 0.72; vec3 sky = dusk(d, 0.04) * 0.5 + lamps(d, 0.02) * 0.42; if (d.y > -0.012) return sky;
  // The record, on the far side of the stone.
  vec3 w = p + uApex; vec2 q = w.xz + d.xz * (max(w.y, 0.02) / -d.y); float turn = floor(q.x / ${PITCH.toFixed(2)} + 0.5); vec2 l = lips(when(q.y, turn), turn, 0.0); float x = q.x - turn * ${PITCH.toFixed(2)}; float far = length(q - w.xz), soft = 0.012 + far * 0.006;
  float in_ = smoothstep(l.x - soft, l.x + soft, x) * smoothstep(l.y + soft, l.y - soft, x); float f = 0.043 + 0.957 * pow(1.0 + max(d.y, -1.0), 5.0); vec3 up = reflect(d, vec3(0.0, 1.0, 0.0));
  vec3 c = mix(lamps(up, 0.04) * f, air * 0.12 * smoothstep(0.0, 0.3, x), in_) + 0.005; float e1 = (x - l.x) / soft * 0.7, e2 = (x - l.y) / soft * 0.7; c += uCool * 0.3 * exp(-e1 * e1) + mix(uSun, uLow, 0.3) * 0.6 * exp(-e2 * e2);
  return mix(sky, c, exp(-pow(max(-q.y - 3.0, 0.0) * 0.052, 1.8))); }
float leave(vec3 o, vec3 d, out vec3 n){
  float a = d.x * d.x + d.z * d.z - K * d.y * d.y, b = o.x * d.x + o.z * d.z - K * o.y * d.y, c = o.x * o.x + o.z * o.z - K * o.y * o.y; float q = sqrt(max(b * b - a * c, 0.0)); float h = -(b + (b < 0.0 ? -q : q)); float u = abs(a) > 1e-4 ? h / a : -1.0, v = abs(h) > 1e-6 ? c / h : -1.0; float t = 1e3;
  vec3 p1 = o + d * u, p2 = o + d * v;
  // Out is where it is going outwards; where it came in is not a way out.
  if (u > 1e-4 && p1.y > 0.0 && dot(vec3(p1.x, -K * p1.y, p1.z), d) > 0.0) t = u; if (v > 1e-4 && v < t && p2.y > 0.0 && dot(vec3(p2.x, -K * p2.y, p2.z), d) > 0.0) t = v; if (t > 60.0) { n = vec3(0.0, 1.0, 0.0); return 60.0; } vec3 p = o + d * t; n = normalize(vec3(p.x, -K * p.y, p.z)); return t; }
vec3 through(vec3 o, vec3 d, float ior){ vec3 c = vec3(0.0); float left = 1.0;
  for (int i = 0; i < BOUNCES; i++) { vec3 n; float t = leave(o, d, n); vec3 p = o + d * t;
    // Up through the shank: glue, and the end of the tube, a long way off and mostly dark.
    if (p.y > NECK * 2.1 || t > 59.0) { float up = clamp(1.4 - length(p.xz) * 0.5, 0.0, 1.0); c += left * mix(uTop * 0.5 + vec3(0.02), mix(uLow, uSun, 0.5) * 0.5, up * 0.35); left = 0.0; break; }
    float in_ = dot(d, n); vec3 e = refract(d, -n, ior); float f = dot(e, e) < 0.01 ? 1.0 : 0.06 + 0.94 * pow(1.0 - max(dot(e, n), 0.0), 5.0);
    if (f < 1.0) c += left * (1.0 - f) * out_(p, e); left *= f * 0.97; d = d - 2.0 * in_ * n; o = p; }
  return c + left * dusk(d, 0.3) * 0.3; }
void main(){
  vec3 v = normalize(cameraPosition - vW), n = normalize(vN), o = vW - uApex;
  // The mesh is flats; the stone isn't.
  float wide = length(o.xz); if (o.y > ${(APEX - BALL * Math.sin(LEAN)).toFixed(4)}) { bool cone = o.y < NECK; n = normalize(cone ? vec3(o.x / wide, -sqrt(K), o.z / wide) : vec3(o.x, 0.0, o.z)); o.xz *= (cone ? sqrt(K) * o.y : SHANK) / wide * 0.9995; }
  // Ground round and round on a wheel, and it shows if you are this close.
  float ring = n21(vec2(o.y * 60.0, 1.0)) - 0.5; vec3 g_ = normalize(n + vec3(0.0, ring * 0.03, 0.0));
  float f = 0.17 + 0.83 * pow(1.0 - max(dot(n, v), 0.0), 5.0); vec3 r = reflect(-v, g_); vec3 c = (dusk(r, 0.05) * 0.5 + lamps(r, 0.03)) * f;
  vec3 g;
#if BOUNCES > 2
  vec3 warm = through(o, refract(-v, n, 1.0 / 1.56), 1.56), blue = through(o, refract(-v, n, 1.0 / 1.572), 1.572); g = vec3(warm.r, mix(warm.g, blue.g, 0.5), blue.b);
#else
  g = through(o, refract(-v, n, 1.0 / 1.565), 1.565);
#endif
  // The longer light has been in it, the less of it there is: clear in the middle, dark where it turns away.
  g *= mix(0.42, 1.0, smoothstep(0.05, 0.62, dot(n, v)));
  c += g * (1.0 - f) * vec3(1.0, 0.985, 0.95);
  // The music gets in at the bottom and goes up.
  float up = max(o.y - ${(APEX - BALL).toFixed(3)}, 0.0); c += uHot * uHeat * (1.7 * exp(-up * 3.4) + 0.3 * exp(-up * 1.1)) * (0.55 + 0.45 * max(dot(n, v), 0.0));
  gl_FragColor = vec4(c, 1.0); }`;

const DUST_VERT = /* glsl */ `
uniform float uScale, uGo; attribute vec4 aD; varying float vS, vA; varying vec2 vQ;
void main(){ float z = mod(aD.y + uGo, ${(AHEAD + BEHIND).toFixed(1)}) - ${AHEAD.toFixed(1)}; vec3 p = vec3(aD.x, aD.z * 0.8, z);
#ifdef SHADE
  p += vec3(0.55, 0.0, -0.3) * aD.z * 1.6; p.y = 0.003;
#endif
  float f = min(z, 0.0); p.x += f * f * ${BEND.toFixed(5)}; p.y -= f * f * ${DROP.toFixed(5)}; vec4 mv = viewMatrix * modelMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv; float px = aD.z * 2.0 * uScale / -mv.z; gl_PointSize = clamp(px, 1.3, 60.0); vS = aD.w; vQ = vec2(cos(aD.w * 40.0), sin(aD.w * 40.0)); vA = min(1.0, px * px * 0.5) * smoothstep(-16.0, -6.0, z); }`;
const DUST_FRAG = /* glsl */ `
uniform vec3 uSun, uCool; varying float vS, vA; varying vec2 vQ;
void main(){ vec2 p = gl_PointCoord * 2.0 - 1.0; p.y = -p.y; vec2 q = mat2(vQ.x, -vQ.y, vQ.y, vQ.x) * p; float a = atan(q.y, q.x); float d = length(q * vec2(1.0, 1.0 + 0.9 * fract(vS * 13.0))) * (1.12 + 0.2 * sin(a * 3.0 + vS * 60.0) + 0.12 * sin(a * 7.0 + vS * 20.0)); float in_ = smoothstep(1.0, 0.8, d); if (in_ < 0.02) discard;
#ifdef SHADE
  gl_FragColor = vec4(0.0, 0.0, 0.0, in_ * vA * 0.75);
#else
  vec3 n = normalize(vec3(p, sqrt(max(1.0 - dot(p, p), 0.05)))); float k = max(dot(n, normalize(vec3(-0.5, 0.75, 0.4))), 0.0); vec3 c = mix(vec3(0.72, 0.64, 0.58), vec3(0.95, 0.9, 0.86), fract(vS * 7.0)) * (0.06 + 0.62 * k) + uCool * 0.12 * max(-n.x, 0.0) + uSun * 0.16 * max(n.y, 0.0); gl_FragColor = vec4(c, in_ * vA);
#endif
}`;

/** The end of an aluminium tube: pinched flat where the diamond goes through, round again by the time it leaves. */
function cantilever(): THREE.BufferGeometry {
  const [long, around] = [90, 72];
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= long; i++) {
    const s = (i / long) ** 1.7 * 26;
    const nose = Math.max(0.02, Math.sqrt(clamp(1 - (1 - clamp(s / 1.5)) ** 2, 0, 1)));
    const t = smooth((s - 2.6) / 3.4);
    const a = nose * mix(1.62, 1.15, t);
    const b = mix(0.3, 1.15, t) * Math.min(1, nose * 1.6);
    for (let j = 0; j <= around; j++) {
      const th = (j / around) * TAU;
      const p = mix(0.42, 1, t);
      const sq = (v: number) => Math.sign(v) * Math.abs(v) ** p;
      pos.push(sq(Math.cos(th)) * a, sq(Math.sin(th)) * b + mix(0, 0.7, t), 1.5 - s);
    }
  }
  for (let i = 0; i < long; i++)
    for (let j = 0; j < around; j++) {
      const k = i * (around + 1) + j;
      if (i) idx.push(k, k + around + 1, k + 1);
      idx.push(k + 1, k + around + 1, k + around + 2);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export class Groove implements Act {
  readonly group = new THREE.Group();
  private wax: THREE.ShaderMaterial;
  private stone: THREE.ShaderMaterial;
  private dust: THREE.ShaderMaterial[] = [];
  private lint: { mesh: THREE.Group; z: number; x: number }[] = [];
  private arm = new THREE.Group();
  private map: THREE.DataTexture | null = null;
  private of: Score | null = null;
  private song = { uSong: { value: null as THREE.Texture | null }, uAt: { value: 0 }, uLen: { value: 1 }, uRound: { value: 0 } };
  private lamp = { uHeat: { value: 0 }, uHot: { value: new THREE.Color() }, uApex: { value: new THREE.Vector3() } };
  private ride = new Spring(9, 0.55);
  private sway = 0;
  private go = 0;

  constructor(o: { light: boolean }) {
    // A row is the lips and bottoms of every turn: three points to a cut, so an edge is an edge.
    const rows: number[] = [];
    const step = o.light ? 0.05 : 0.026;
    for (let z = BEHIND; z > -AHEAD; z -= step * (1 + Math.max(0, Math.abs(z + 1) - 4) * 0.34)) rows.push(z);
    const pos: number[] = [];
    const code: number[] = [];
    const idx: number[] = [];
    // [turn, lip, down, land], and how far across the land.
    const ribs: [number, number, number, number, number, number][] = [];
    for (let k = -SIDE; k <= SIDE; k++) {
      ribs.push([k, 0, 0, 0, k, 0], [k, 0, 1, 0, k, 0], [k, 1, 1, 0, k, 0], [k, 1, 0, 0, k, 0]);
      if (k < SIDE) ribs.push([k, 1, 0, 1, k, 0], [k + 1, 0, 0, 1, k, 1]);
    }
    rows.forEach((z, j) => {
      ribs.forEach(([turn, lip, down, land, own, u], i) => {
        pos.push(own, u, z);
        code.push(turn, lip, down, land);
        // Left wall, right wall, land: pairs one to the next.
        const joined = i + 1 < ribs.length && ribs[i + 1][3] === land && (land ? u === 0 : lip === ribs[i + 1][1]);
        if (j && joined) {
          const a = (j - 1) * ribs.length + i;
          const b = j * ribs.length + i;
          idx.push(a, a + 1, b, a + 1, b + 1, b);
        }
      });
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aC", new THREE.Float32BufferAttribute(code, 4));
    g.setIndex(idx);
    this.wax = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, uniforms: { ...this.song, ...duskUniforms(), ...this.lamp } });
    const wax = new THREE.Mesh(g, this.wax);
    wax.frustumCulled = false;
    this.group.add(wax);

    // The diamond, from the middle of its ball.
    this.stone = new THREE.ShaderMaterial({ defines: { BOUNCES: o.light ? 2 : 4 }, vertexShader: STONE_VERT, fragmentShader: STONE_FRAG, uniforms: { ...this.song, ...duskUniforms(), ...this.lamp } });
    const shape: THREE.Vector2[] = [];
    for (let i = 0; i <= 20; i++) {
      const a = -Math.PI / 2 + (i / 20) * (Math.PI / 2 - LEAN);
      shape.push(new THREE.Vector2(Math.max(0.0001, Math.cos(a) * BALL), Math.sin(a) * BALL));
    }
    for (let i = 1; i <= 24; i++) {
      const y = mix(-Math.sin(LEAN) * BALL, NECK - APEX, i / 24);
      shape.push(new THREE.Vector2((y + APEX) * Math.tan(LEAN), y));
    }
    shape.push(new THREE.Vector2(SHANK, NECK - APEX + 0.02), new THREE.Vector2(SHANK, NECK - APEX + 3));
    const gem = new THREE.Mesh(new THREE.LatheGeometry(shape, 128), this.stone);
    const metal = new THREE.MeshPhysicalMaterial({ color: "#cfc8d4", roughness: 0.34, metalness: 1 });
    const glue = new THREE.MeshPhysicalMaterial({ color: "#7a3a17", roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.08, emissive: "#3a1604", emissiveIntensity: 0.5 });
    const tube = new THREE.Mesh(cantilever(), metal);
    const base = NECK - APEX + 1.95;
    tube.position.set(0, base + 0.28, 0);
    tube.rotation.set(0.24, -0.2, 0, "YXZ");
    // Glue finds its own shape: up the diamond, out along the tube.
    const bead: THREE.Vector2[] = [];
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * (Math.PI / 2);
      bead.push(new THREE.Vector2(SHANK - 0.01 + 0.36 * (1 - Math.cos(a)), base - 0.36 + 0.4 * Math.sin(a)));
    }
    const drop = new THREE.Mesh(new THREE.LatheGeometry(bead, 72), glue);
    drop.rotation.set(0.24, -0.2, 0, "YXZ");
    glue.side = THREE.DoubleSide;
    this.arm.add(gem, tube, drop);
    this.group.add(this.arm);

    // Dust lies on the lands; what falls in the cut the needle has had already.
    const rnd = sequence(12);
    const n = o.light ? 380 : 900;
    const d = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) d.set([(Math.floor((rnd() + rnd() - 1) * 7) + 0.5) * PITCH + (rnd() - 0.5) * (PITCH - HALF * 2.35), rnd() * (AHEAD + BEHIND), 0.004 + rnd() ** 7 * 0.03, rnd()], i * 4);
    const dg = new THREE.BufferGeometry();
    dg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    dg.setAttribute("aD", new THREE.BufferAttribute(d, 4));
    for (const shade of [true, false]) {
      const m = new THREE.ShaderMaterial({ defines: shade ? { SHADE: 1 } : {}, vertexShader: DUST_VERT, fragmentShader: DUST_FRAG, transparent: true, depthWrite: false, uniforms: { ...duskUniforms(), uScale: { value: 1 }, uGo: { value: 0 } } });
      const p = new THREE.Points(dg, m);
      p.frustumCulled = false;
      p.renderOrder = shade ? 1 : 3;
      p.onBeforeRender = (r, _s, cam) => {
        const t = r.getRenderTarget();
        m.uniforms.uScale.value = (t ? t.height : r.domElement.height) / 2 / Math.tan(((cam as THREE.PerspectiveCamera).fov * Math.PI) / 360);
      };
      this.dust.push(m);
      this.group.add(p);
    }
    // And lint: a few fibres, long enough to bridge a cut.
    const pale = new THREE.MeshStandardMaterial({ color: "#a99c98", roughness: 0.8 });
    const dark = new THREE.MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.55, depthWrite: false });
    for (let i = 0; i < (o.light ? 7 : 13); i++) {
      const [size, turn] = [0.25 + rnd() * 0.75, rnd() * TAU];
      // It goes the way it is going, and changes its mind slowly.
      let [way, curl, px, pz] = [turn, (rnd() - 0.5) * 1.6, 0, 0];
      const pts = Array.from({ length: 14 }, () => {
        curl = curl * 0.75 + (rnd() - 0.5) * 1.1;
        way += curl * 0.75;
        px += (Math.cos(way) * size) / 9;
        pz += (Math.sin(way) * size) / 9;
        return new THREE.Vector3(px, 0.01 + rnd() ** 2 * 0.07 * size, pz);
      });
      const f = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 72, 0.0042 + rnd() * 0.003, 6);
      const mesh = new THREE.Group();
      const shade = new THREE.Mesh(f, dark);
      shade.scale.y = 0.02;
      shade.position.set(0.03, 0.002, -0.015);
      shade.renderOrder = 2;
      mesh.add(new THREE.Mesh(f, pale), shade);
      this.lint.push({ mesh, z: rnd() * 24, x: (Math.floor((rnd() + rnd() - 1) * 5) + 0.5) * PITCH });
      this.group.add(mesh);
    }
  }

  /** The song, as something a shader can look things up in. */
  private press(s: Score) {
    if (s === this.of) return;
    this.of = s;
    const n = Math.min(4096, s.frames);
    const px = new Uint8Array(n * 4);
    // Unhurried: a wall that jumps between frames is noise, not music.
    const soft = (v: Float32Array, i: number, by: number) => {
      let sum = 0;
      for (let k = -by; k <= by; k++) sum += v[clamp(i + k, 0, v.length - 1)];
      return sum / (by * 2 + 1);
    };
    for (let i = 0; i < n; i++) {
      px[i * 4] = 255 * soft(s.bass, i, 7);
      px[i * 4 + 1] = 255 * soft(s.mid, i, 6);
      px[i * 4 + 2] = 255 * soft(s.high, i, 4);
    }
    for (const k of s.kicks) {
      const at = k.t / STEP;
      for (let i = Math.max(0, Math.floor(at - 22)); i < Math.min(n, at + 48); i++) {
        const d = i - at;
        px[i * 4 + 3] = Math.max(px[i * 4 + 3], 255 * k.strength * swell(d));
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
    for (const m of [this.wax, this.stone, ...this.dust]) paintDusk(m.uniforms, l);
    this.lamp.uHot.value.copy(l.sun).lerp(new THREE.Color(1, 0.22, 0.08), 0.5);
  }

  view(aspect: number): View {
    const tall = aspect < 0.85;
    return {
      at: [tall ? 0.15 : -0.35, tall ? 0.5 : 0.62, -0.3],
      yaw: tall ? -0.3 : -0.42,
      pitch: tall ? 0.36 : 0.235,
      high: tall ? 2.3 : 1.72,
      wide: tall ? 1.5 : 1.7,
      fov: 36,
      yaws: 0.8,
      pitches: [-0.12, 0.6],
      sky: [tall ? 0.42 : 0.52, 0.8, 0.95],
      place: [7.3, 1.15, 0.35, 0],
      lens: { on: [this.lamp.uApex.value.x, 0, 0.1], wide: 0.013 },
    };
  }

  /** The same sum the shader does, without the parts too fine to move a needle: where the middle is, and how wide. */
  private edges(s: Score, at: number): [number, number] {
    const read = (v: Float32Array) => {
      let sum = 0;
      const i = Math.round(at / STEP);
      for (let k = -7; k <= 7; k++) sum += v[clamp(i + k, 0, v.length - 1)];
      return sum / 15;
    };
    const b = read(s.bass);
    const [a1, a2, a3] = [4.4, 8.1, 2.1].map((v) => Number(w(v)));
    let kick = 0;
    for (const k of s.kicks) {
      const d = (at - k.t) / STEP;
      if (d > -22 && d < 48) kick = Math.max(kick, k.strength * swell(d));
    }
    return [b * (0.07 * Math.sin(at * a1) + 0.03 * Math.sin(at * a2 + 1.3 * Math.sin(at * a3))), HALF * (0.88 + 0.1 * b + 0.26 * kick)];
  }

  step(f: Feed) {
    const { moment: m, score, at, dt } = f;
    if (score) this.press(score);
    this.song.uAt.value = at;
    this.song.uRound.value = !m.known || !score || score.duration === ROUND ? 1 : 0;
    this.go = (this.go + dt * SPEED) % ((AHEAD + BEHIND) * 24);
    for (const d of this.dust) d.uniforms.uGo.value = this.go % (AHEAD + BEHIND);
    for (const l of this.lint) {
      const z = ((l.z + this.go) % 24) - 16;
      const n = Math.min(z, 0);
      l.mesh.position.set(l.x + n * n * BEND, -n * n * DROP, z);
      l.mesh.visible = z > -14;
    }
    if (!score) return;
    const [x, half] = this.edges(score, at);
    // A ball in a right angle sits its own radius times root two above the bottom. The rest of it is slower to move than its point.
    const y = -half + BALL * Math.SQRT2;
    this.ride.step(dt, y);
    this.sway = dt ? damp(this.sway, x, 5, dt) : x;
    const lift = Math.max(this.ride.x, y - 0.004);
    this.arm.position.set(x, lift, 0);
    this.arm.rotation.set(0, 0, clamp((x - this.sway) * 0.22, -0.03, 0.03));
    this.lamp.uApex.value.set(x, lift - APEX, 0);
    this.lamp.uHeat.value = damp(this.lamp.uHeat.value, 0.1 + m.level * 0.42 + m.kick * 1.15, m.kick ? 60 : 6, dt);
  }

  dispose() {
    this.map?.dispose();
    scrap(this.group);
  }
}
