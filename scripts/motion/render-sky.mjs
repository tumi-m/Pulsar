/**
 * Draws the nebula every page hangs in: two cloud masks and three tiles of stars,
 * into public/sky. The clouds are alpha only; app/styles/sky.css pours the
 * chosen sky's colours through them, so seven skies share two small files.
 *
 *   node scripts/motion/render-sky.mjs
 */
import sharp from "sharp";
import { writeFileSync, mkdirSync } from "node:fs";

const OUT = new URL("../../public/sky/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Value noise, five octaves, sampled through itself so it curls like smoke. */
function smoke(seed) {
  const N = 256;
  const rnd = random(seed);
  const grid = Float32Array.from({ length: N * N }, rnd);
  const at = (x, y) => grid[(((y % N) + N) % N) * N + (((x % N) + N) % N)];
  const s = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const noise = (x, y) => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const u = s(x - i);
    const v = s(y - j);
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  };
  const fbm = (x, y) => {
    let sum = 0;
    let amp = 0.5;
    for (let o = 0; o < 6; o++) {
      sum += noise(x, y) * amp;
      x = x * 2.03 + 17.1;
      y = y * 2.03 + 9.2;
      amp *= 0.5;
    }
    return sum;
  };
  return (x, y) => {
    const qx = fbm(x, y);
    const qy = fbm(x + 5.2, y + 1.3);
    const rx = fbm(x + 2.6 * qx + 1.7, y + 2.6 * qy + 9.2);
    const ry = fbm(x + 2.6 * qx + 8.3, y + 2.6 * qy + 2.8);
    return { v: fbm(x + 2.4 * rx, y + 2.4 * ry), r: rx };
  };
}

async function cloud(name, seed, { w, h, scale, lo, hi, gamma, shape }) {
  const f = smoke(seed);
  const rnd = random(seed + 1);
  const px = Buffer.alloc(w * h * 4, 255);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const v = y / h;
      const n = f((u * w) / h * scale, v * scale);
      let a = Math.min(1, Math.max(0, (n.v - lo) / (hi - lo))) ** gamma;
      a *= 0.55 + 0.9 * n.r;
      // Nothing reaches the edge: it drifts, and an edge would show.
      const edge = Math.min(u, 1 - u, v, 1 - v) / 0.16;
      const k = Math.min(1, Math.max(0, edge));
      a *= k * k * (3 - 2 * k) * shape(u, v);
      px[(y * w + x) * 4 + 3] = Math.max(0, Math.min(255, Math.round(a * 255 + rnd() - 0.5)));
    }
  const file = `${OUT}${name}.webp`;
  const info = await sharp(px, { raw: { width: w, height: h, channels: 4 } }).blur(1.3).webp({ quality: 30, alphaQuality: 100, effort: 6 }).toFile(file);
  console.log(name, `${Math.round(info.size / 1024)} kB`);
}

const bump = (u, v, x, y, rx, ry) => Math.exp(-(((u - x) / rx) ** 2 + ((v - y) / ry) ** 2));
// A band of dust from the lower left to the upper right, like the one overhead.
await cloud("cloud-a", 21, {
  w: 760, h: 520, scale: 2.3, lo: 0.3, hi: 0.66, gamma: 1.2,
  shape: (u, v) => { const d = (v - (0.82 - u * 0.66)) / 0.3; return 0.25 + 0.95 * Math.exp(-d * d); },
});
// Two bright knots in it.
await cloud("cloud-b", 88, {
  w: 620, h: 520, scale: 2, lo: 0.36, hi: 0.7, gamma: 1.3,
  shape: (u, v) => 1.15 * bump(u, v, 0.74, 0.3, 0.26, 0.24) + 0.95 * bump(u, v, 0.24, 0.66, 0.26, 0.24),
});

/**
 * Stars, in three tiles whose sizes have nothing to do with one another, so the
 * sky never lines up with itself: a dust of faint ones, a scatter you can count,
 * and a handful of bright ones, of which only the brightest have a glow.
 */
function stars(name, size, count, seed, { r: [lo, hi], a: [dim, lit], glow = 0 }) {
  const rnd = random(seed);
  // Cooler and hotter, as they are: a few amber, most white, some blue.
  const tint = () => { const t = rnd(); return t < 0.14 ? "#ffc9a3" : t < 0.3 ? "#ffe9d2" : t < 0.74 ? "#fff" : t < 0.9 ? "#dfe4ff" : "#b9c6ff"; };
  const at = [];
  // Real ones clump, but two bright ones side by side look like a mistake.
  while (at.length < count) {
    const p = [rnd() * size, rnd() * size];
    if (count > 60 || at.every(([x, y]) => Math.hypot(x - p[0], y - p[1]) > size / Math.sqrt(count) / 1.7)) at.push(p);
  }
  let dots = "";
  let hues = "";
  at.forEach(([x, y], i) => {
    const k = rnd() ** 2.6;
    const r = lo + (hi - lo) * k;
    const c = tint();
    if (i < glow) {
      hues += `<radialGradient id="g${i}"><stop stop-color="${c}" stop-opacity=".5"/><stop offset=".25" stop-color="${c}" stop-opacity=".13"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
      dots += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(hi * (5 + rnd() * 5)).toFixed(1)}" fill="url(#g${i})"/>`;
    }
    dots += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(i < glow ? hi : r).toFixed(2)}" fill="${c}" opacity="${(i < glow ? 1 : dim + (lit - dim) * rnd()).toFixed(2)}"/>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><defs>${hues}</defs>${dots}</svg>`;
  writeFileSync(`${OUT}${name}.svg`, svg);
  console.log(name, `${(svg.length / 1024).toFixed(1)} kB`);
}
stars("stars-faint", 1130, 190, 5, { r: [0.35, 0.7], a: [0.14, 0.5] });
stars("stars-some", 1490, 58, 17, { r: [0.6, 1.05], a: [0.35, 0.8] });
stars("stars-bright", 1870, 11, 29, { r: [1, 1.5], a: [0.7, 0.95], glow: 4 });
