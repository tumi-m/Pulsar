/**
 * Photographs what slides out from behind a cover on the wall
 * (components/PhysicalMedia.tsx) for public/objects: a cassette in four
 * plastics and its hub on its own, so it can turn, a CD, a floppy and a USB
 * stick. All face on, under the light the mixtapes have. The record is drawn by
 * render-card-skies.mjs.
 *
 *   npm run motion:objects [-- name …]     PLAYWRIGHT names another Playwright
 */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import sharp from "sharp";

const require = createRequire(import.meta.url);
const root = new URL("../..", import.meta.url).pathname;
const { chromium } = process.env.PLAYWRIGHT ? require(process.env.PLAYWRIGHT) : require("@playwright/test");

const scene = /* ts */ `
import * as THREE from "three";
import { Cassette } from "@/lib/orbit/cassette";
import { plate, rounded, ring, screw } from "@/lib/orbit/parts";
import { LABEL, SLOT, brushedTexture } from "@/lib/orbit/textures";
import { buildTape } from "@/lib/orbit/things";
import { sequence } from "@/lib/sleeve";

// The mixtapes' room and lamps, seen flat instead of in perspective.
const deck = new Cassette(document.querySelector("canvas")!, 2, true) as any;
const { scene, renderer } = deck;
const PLASTICS = ["#f1b7a4", "#8f86d8", "#e9e0f2", "#6fb6b8"];
const INKS = [["#e8765c", "#f0a35e", "#f3cf7a"], ["#5b56a6", "#8f86d8", "#c9b8ee"], ["#a83f62", "#e58fb0", "#f4c8b8"], ["#2f7f86", "#6fb6b8", "#cfe3d4"]];

function shoot(thing: THREE.Object3D, w: number, h: number, px: number) {
  const cam = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 1, 100);
  cam.position.z = 30;
  renderer.setSize(px, Math.round((px * h) / w), false);
  scene.add(thing);
  renderer.render(scene, cam);
  scene.remove(thing);
  return renderer.domElement.toDataURL("image/png");
}
const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); return o; };
const plastic = (color: string, more = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.2, ...more });

/** The label nobody has written on yet. */
function blank(c: HTMLCanvasElement, inks: string[], seed: number) {
  const ctx = c.getContext("2d")!; const P = LABEL.px; const w = c.width, h = c.height; const rnd = sequence(seed);
  ctx.fillStyle = "#f7eedb"; ctx.fillRect(0, 0, w, h);
  const foot = 0.26 * P;
  inks.slice().reverse().forEach((col, k) => { ctx.fillStyle = col; ctx.fillRect(0, h - 3 * foot + k * foot, w, foot + 1); });
  ctx.fillStyle = inks[0]; ctx.beginPath(); ctx.roundRect(0.34 * P, 0.32 * P, 0.74 * P, 0.74 * P, 0.12 * P); ctx.fill();
  ctx.fillStyle = "#fffaf0"; ctx.font = "800 " + 0.56 * P + "px Archivo, Arial, sans-serif"; ctx.textAlign = "center"; ctx.fillText("A", 0.71 * P, 0.9 * P);
  ctx.fillStyle = "rgba(70, 86, 160, 0.34)"; ctx.fillRect(1.3 * P, 1.08 * P, w - 1.64 * P, 2.5);
  const sx = w / 2 - ((SLOT.w + 0.36) / 2) * P, sy = h / 2 - SLOT.y * P - ((SLOT.h + 0.36) / 2) * P;
  ctx.fillStyle = "#f7eedb"; ctx.beginPath(); ctx.roundRect(sx, sy, (SLOT.w + 0.36) * P, (SLOT.h + 0.36) * P, ((SLOT.h + 0.36) / 2) * P); ctx.fill();
  for (let k = 0; k < 900; k++) { ctx.fillStyle = rnd() < 0.5 ? "rgba(70,40,10,0.05)" : "rgba(255,255,255,0.09)"; ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 5, 1); }
}

const things: Record<string, () => string> = {};
PLASTICS.forEach((p, i) => {
  things["cassette-" + (i + 1)] = () => {
    const t = buildTape(null, p, () => {});
    const map = (t.front.material as THREE.MeshPhysicalMaterial).map!;
    blank(map.image as HTMLCanvasElement, INKS[i], 5 + i); map.anisotropy = 16; map.needsUpdate = true;
    t.reels.forEach((r) => (r.children[0].visible = false));
    return shoot(t.group, 10.2, 6.6, 520);
  };
});
// The same tape for the share cards and the crate video, larger, in the colour
// its record has in the app. Whoever uses it writes on the label.
const ACCENTS = ["#ffab8f", "#a99bff", "#ffdf9e", "#8fe6e0", "#ff6f91"];
const PRINT = [["#8f4fa0", "#ef7c92", "#f6bd8c"], ["#e8765c", "#f0a35e", "#f3cf7a"], ["#5b56a6", "#8f86d8", "#c9b8ee"], ["#a83f62", "#e58fb0", "#f4c8b8"], ["#2f7f86", "#6fb6b8", "#cfe3d4"]];
ACCENTS.forEach((p, i) => {
  things["cards/tape-" + i] = () => {
    const t = buildTape(null, p, () => {});
    const map = (t.front.material as THREE.MeshPhysicalMaterial).map!;
    blank(map.image as HTMLCanvasElement, PRINT[i], 15 + i); map.anisotropy = 16; map.needsUpdate = true;
    t.reels.forEach((r, k) => { r.rotation.z = 0.2 + k * 0.6; });
    return shoot(t.group, 10.2, 6.6, 680);
  };
});
things["cards/tape-video"] = () => {
  const t = buildTape(null, ACCENTS[0], () => {});
  const map = (t.front.material as THREE.MeshPhysicalMaterial).map!;
  blank(map.image as HTMLCanvasElement, PRINT[0], 15); map.anisotropy = 16; map.needsUpdate = true;
  t.reels.forEach((r) => (r.visible = false));
  return shoot(t.group, 10.2, 6.6, 680);
};
// Its working parts, for the video to wind: a full reel of tape, a hub, and the
// light on the window over them.
things["cards/pack"] = () => {
  const r = buildTape(null, PLASTICS[0], () => {}).reels[0]; r.removeFromParent(); r.position.set(0, 0, 0); r.children[0].visible = false;
  return shoot(r, 4.5, 4.5, 240);
};
things["cards/pane"] = () => {
  const t = buildTape(null, PLASTICS[0], () => {});
  t.group.children.forEach((c) => (c.visible = c.renderOrder === 2));
  const g = new THREE.Group(); t.group.position.y = -(LABEL.y + SLOT.y); g.add(t.group);
  return shoot(g, SLOT.w, SLOT.h, 440);
};
things["cards/hub"] = () => things.hub();
things.hub = () => {
  const t = buildTape(null, PLASTICS[0], () => {});
  const r = t.reels[1]; r.removeFromParent(); r.position.set(0, 0, 0); r.children[1].visible = false;
  return shoot(r, 2, 2, 112);
};
things.floppy = () => {
  const g = new THREE.Group();
  // Its corner is cut, so it only goes in one way round.
  const s = new THREE.Shape(); s.moveTo(-4.26, -4.7); s.lineTo(4.26, -4.7); s.quadraticCurveTo(4.5, -4.7, 4.5, -4.46); s.lineTo(4.5, 4.1); s.lineTo(3.9, 4.7); s.lineTo(-4.26, 4.7); s.quadraticCurveTo(-4.5, 4.7, -4.5, 4.46); s.lineTo(-4.5, -4.46); s.quadraticCurveTo(-4.5, -4.7, -4.26, -4.7);
  const body = new THREE.ExtrudeGeometry(s, { depth: 0.3, bevelThickness: 0.09, bevelSize: 0.12, bevelOffset: -0.12, bevelSegments: 4 });
  g.add(mesh(body, plastic("#6a5fb4"), 0, 0, -0.3));
  const well = plastic("#4c4390", { clearcoat: 0.2 });
  g.add(mesh(plate(5.9, 3.0, 0.12, 0.05, { bevel: 0.02 }), well, 0.35, 3.05, 0.1));
  const steel = new THREE.MeshPhysicalMaterial({ color: "#efeaf8", map: brushedTexture(), metalness: 0.42, roughness: 0.36 });
  const shut = new THREE.Shape(); shut.moveTo(-2.35, -1.4); shut.lineTo(2.35, -1.4); shut.lineTo(2.35, 1.4); shut.lineTo(-2.35, 1.4); shut.closePath();
  const hole = new THREE.Path(); hole.moveTo(0.55, -0.95); hole.lineTo(1.6, -0.95); hole.lineTo(1.6, 1.05); hole.lineTo(0.55, 1.05); hole.closePath(); shut.holes = [hole];
  g.add(mesh(new THREE.ExtrudeGeometry(shut, { depth: 0.08, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2 }), steel, -0.1, 3.05, 0.16));
  // The label, ruled for whoever saved something on it.
  const c = document.createElement("canvas"); c.width = 1000; c.height = 720; const x = c.getContext("2d")!;
  x.fillStyle = "#f7eedb"; x.fillRect(0, 0, 1000, 720); x.fillStyle = "#e8765c"; x.fillRect(0, 0, 1000, 92); x.fillStyle = "#f0a35e"; x.fillRect(0, 92, 1000, 34); x.fillStyle = "#f3cf7a"; x.fillRect(0, 126, 1000, 34);
  x.fillStyle = "rgba(70,86,160,.34)"; for (let k = 0; k < 5; k++) x.fillRect(56, 252 + k * 92, 888, 4);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 16;
  g.add(mesh(new THREE.PlaneGeometry(6.7, 4.7), new THREE.MeshPhysicalMaterial({ map, roughness: 0.66 }), 0, -1.75, 0.095));
  for (const sx of [-1, 1]) g.add(mesh(new THREE.PlaneGeometry(0.6, 0.6), new THREE.MeshBasicMaterial({ color: "#241d44" }), sx * 3.95, -4.1, 0.1));
  // Shutter first, as it goes in: to the right.
  g.rotation.z = -Math.PI / 2;
  return shoot(g, 9.7, 9.3, 460);
};
things.usb = () => {
  const g = new THREE.Group();
  const steel = new THREE.MeshPhysicalMaterial({ color: "#efeaf8", map: brushedTexture(), metalness: 0.42, roughness: 0.34 });
  const plug = rounded(2.9, 2.1, 0.12) as THREE.Shape;
  plug.holes = [0.48, -0.48].map((y) => rounded(0.52, 0.42, 0.04, 0.35, y, new THREE.Path()) as THREE.Path);
  g.add(mesh(new THREE.ExtrudeGeometry(plug, { depth: 0.5, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 3 }), steel, 3.35, 0, -0.3));
  g.add(mesh(new THREE.PlaneGeometry(2.6, 1.8), new THREE.MeshBasicMaterial({ color: "#2b2448" }), 3.35, 0, -0.2));
  const body = new THREE.ExtrudeGeometry(rounded(6.6, 2.8, 0.8) as THREE.Shape, { depth: 0.6, bevelThickness: 0.17, bevelSize: 0.15, bevelSegments: 8, curveSegments: 24 });
  g.add(mesh(body, plastic("#f1b7a4"), -1.4, 0, -0.3));
  g.add(mesh(plate(4.3, 1.7, 0.24, 0.05, { bevel: 0.02 }), new THREE.MeshPhysicalMaterial({ color: "#f7eedb", roughness: 0.66 }), -1.2, 0, 0.66));
  g.add(mesh(new THREE.CircleGeometry(0.17, 32), new THREE.MeshBasicMaterial({ color: "#8fe6e0" }), 1.5, 0, 0.75));
  return shoot(g, 10, 3.5, 420);
};
/** The side that is read: a mirror with the light broken up in it. */
things.cd = () => {
  const N = 760, R = N / 2; const c = document.createElement("canvas"); c.width = c.height = N; const x = c.getContext("2d")!;
  const img = x.createImageData(N, N); const d = img.data;
  const hue = (t: number) => { const f = (k: number) => 0.5 + 0.5 * Math.cos(6.283 * (t - k)); return [f(0.0), f(0.33), f(0.66)]; };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const X = (i + 0.5 - R) / R, Y = (j + 0.5 - R) / R; const r = Math.hypot(X, Y); if (r > 1) continue; const a = Math.atan2(Y, X); const k = (j * N + i) * 4;
    let v: number[]; let al = 1;
    // Two fans of colour across from each other, and white where each is brightest.
    const fan = (at: number, wide: number) => Math.exp(-Math.pow(Math.atan2(Math.sin(a - at), Math.cos(a - at)) / wide, 2));
    const s = fan(-0.62, 0.42) + fan(-0.62 + Math.PI, 0.42) + 0.6 * (fan(0.95, 0.3) + fan(0.95 + Math.PI, 0.3));
    const w = fan(-0.62, 0.09) + fan(-0.62 + Math.PI, 0.09);
    const side = Math.sin(a * 2 + 1.24);
    const [hr, hg, hb] = hue(r * 1.55 + side * 0.34 + 0.12);
    const base = 0.5 + 0.12 * Math.cos(2 * a + 1.24);
    if (r > 0.37 && r < 0.985) v = [hr, hg, hb].map((q, n) => base * [0.86, 0.82, 0.98][n] + (q - 0.32) * 0.62 * Math.min(1, s) + w * 0.42);
    else if (r > 0.33) v = [0.7, 0.67, 0.78].map((q) => q + w * 0.3);
    else if (r > 0.125) { v = [0.86, 0.83, 0.94].map((q) => q + w * 0.2 - (Math.abs(r - 0.235) < 0.012 ? 0.22 : 0)); al = 0.42; }
    else continue;
    if (r > 0.97) v = v.map((q) => q + 0.12);
    const edge = Math.min(1, (1 - r) * R, (r - 0.125) * R);
    for (let n = 0; n < 3; n++) d[k + n] = Math.max(0, Math.min(255, v[n] * 255));
    d[k + 3] = 255 * al * Math.max(0, edge);
  }
  x.putImageData(img, 0, 0);
  return c.toDataURL("image/png");
};
(window as any).names = Object.keys(things);
(window as any).shoot = (n: string) => things[n]();
`;

const out = await build({ stdin: { contents: scene, resolveDir: root, loader: "ts" }, bundle: true, write: false, format: "iife", minify: true, alias: { "@": root.replace(/\/$/, "") } });
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
page.on("pageerror", (e) => console.error(e.message));
await page.setContent("<canvas></canvas>");
await page.addScriptTag({ content: out.outputFiles[0].text });
const names = await page.evaluate(() => window.names);
const only = process.argv.slice(2);
mkdirSync(`${root}public/objects`, { recursive: true });
for (const name of only.length ? only : names) {
  const url = await page.evaluate((x) => window.shoot(x), name);
  const photo = sharp(Buffer.from(url.split(",")[1], "base64"));
  const { width } = await photo.metadata();
  // Satori, which draws the share cards, reads PNG and not WebP.
  const png = /^cards\/tape-\d/.test(name);
  const sized = photo.resize(Math.min(width, name === "hub" ? 112 : name.startsWith("cards/") ? 1240 : 560));
  const pic = await (png ? sized.png({ palette: true, quality: 90, effort: 9 }) : sized.webp({ quality: 82, effort: 6 })).toBuffer();
  writeFileSync(`${root}public/${name.startsWith("cards/") ? name : `objects/${name}`}.${png ? "png" : "webp"}`, pic);
  console.log(name, `${(pic.length / 1024).toFixed(1)} kB`);
}
await browser.close();
