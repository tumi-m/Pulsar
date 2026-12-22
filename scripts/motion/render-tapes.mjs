/**
 * Photographs Pulsar's own mixtapes (lib/mixtapes.ts), one picture each, for
 * public/tapes/<slug>.avif: the cassette from the home sky, with its name
 * written on the label by hand. The flat label is saved beside it, for the live
 * one on the tape's own page (lib/orbit/cassette.ts).
 *
 *   node scripts/motion/render-tapes.mjs [slug …]
 *   node scripts/motion/render-tapes.mjs blank
 *
 * `blank` photographs four with nothing written on them, for tapes people make
 * themselves, and prints where on each the writing goes (lib/tapes.ts).
 *
 * The handwriting is "Covered By Your Grace" (SIL Open Font License), fetched
 * from Google Fonts here and nowhere else: the page only ever gets a picture.
 * FONT=<file.woff2> uses a copy on disk. PLAYWRIGHT names another Playwright.
 */
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import sharp from "sharp";

const require = createRequire(import.meta.url);
const root = new URL("../..", import.meta.url).pathname;
const { chromium } = process.env.PLAYWRIGHT ? require(process.env.PLAYWRIGHT) : require("@playwright/test");

async function handwriting() {
  if (process.env.FONT) return readFileSync(process.env.FONT);
  const css = await (await fetch("https://fonts.googleapis.com/css2?family=Covered+By+Your+Grace", { headers: { "user-agent": "Mozilla/5.0 Chrome/120" } })).text();
  const url = [...css.matchAll(/url\((https:[^)]+)\)/g)].at(-1)[1];
  return Buffer.from(await (await fetch(url)).arrayBuffer());
}

const scene = /* ts */ `
import { Cassette, FRAME } from "@/lib/orbit/cassette";
import { LABEL, SLOT } from "@/lib/orbit/textures";
import { MIXTAPES } from "@/lib/mixtapes";
import { sequence } from "@/lib/sleeve";

const deck = new Cassette(document.querySelector("canvas")!, 2, true);
deck.resize(FRAME.w, FRAME.h);
const STRIPES = [["#e8765c", "#f0a35e", "#f3cf7a"], ["#5b56a6", "#8f86d8", "#c9b8ee"], ["#2f7f86", "#6fb6b8", "#cfe3d4"], ["#a83f62", "#e58fb0", "#f4c8b8"]];
/** A blank tape's label: ruled lines, three stripes, and somebody's writing. */
function write(c: HTMLCanvasElement, title: string, i: number) {
  const ctx = c.getContext("2d")!; const P = LABEL.px; const w = c.width; const h = c.height;
  const rnd = sequence(31 + i * 7);
  ctx.save(); ctx.clearRect(0, 0, w, h); ctx.beginPath(); ctx.roundRect(0, 0, w, h, 0.22 * P); ctx.clip();
  ctx.fillStyle = "#f7eedb"; ctx.fillRect(0, 0, w, h);
  const [a, b, d] = STRIPES[i % STRIPES.length];
  const foot = 0.26 * P;
  [[d, 0], [b, 1], [a, 2]].forEach(([col, k]) => { ctx.fillStyle = col as string; ctx.fillRect(0, h - 3 * foot + (k as number) * foot, w, foot + 1); });
  ctx.fillStyle = a; ctx.beginPath(); ctx.roundRect(0.34 * P, 0.32 * P, 0.74 * P, 0.74 * P, 0.12 * P); ctx.fill();
  ctx.fillStyle = "#fffaf0"; ctx.font = "800 " + 0.56 * P + "px Archivo, Arial, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic"; ctx.fillText("A", 0.71 * P, 0.9 * P);
  ctx.fillStyle = "rgba(70, 86, 160, 0.34)"; ctx.fillRect(1.3 * P, 1.08 * P, w - 1.64 * P, 2.5);
  // The paper stays plain round the window.
  const sx = w / 2 - ((SLOT.w + 0.36) / 2) * P, sy = h / 2 - SLOT.y * P - ((SLOT.h + 0.36) / 2) * P;
  ctx.fillStyle = "#f7eedb"; ctx.beginPath(); ctx.roundRect(sx, sy, (SLOT.w + 0.36) * P, (SLOT.h + 0.36) * P, ((SLOT.h + 0.36) / 2) * P); ctx.fill();
  if (!title) return void ctx.restore();
  // Written, not set: a felt pen, a little uphill, never quite on the line.
  const room = w - 1.9 * P; let px = 1.12 * P;
  ctx.textAlign = "left";
  do { ctx.font = px + "px Hand"; px -= 2; } while (ctx.measureText(title).width > room);
  ctx.translate(1.42 * P, 1.0 * P); ctx.rotate(-0.012 - rnd() * 0.012);
  let x = 0; ctx.fillStyle = "#23264f";
  for (const word of title.split(" ")) { ctx.globalAlpha = 0.9 + rnd() * 0.1; ctx.fillText(word, x, (rnd() - 0.5) * 0.07 * P); x += ctx.measureText(word + " ").width; }
  ctx.restore();
  ctx.save(); ctx.globalAlpha = 1;
  for (let k = 0; k < 900; k++) { ctx.fillStyle = rnd() < 0.5 ? "rgba(70,40,10,0.05)" : "rgba(255,255,255,0.09)"; ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 5, 1); }
  ctx.restore();
}

(window as any).slugs = MIXTAPES.map((t) => t.slug);
(window as any).shoot = async (slug: string) => {
  await document.fonts.load("60px Hand");
  const i = MIXTAPES.findIndex((t) => t.slug === slug);
  const label = document.createElement("canvas"); label.width = LABEL.w * LABEL.px; label.height = Math.round(LABEL.h * LABEL.px);
  write(label, MIXTAPES[i].title, i);
  deck.show(i, MIXTAPES[i].plastic, label); deck.render();
  return [deck.renderer.domElement.toDataURL("image/png"), label.toDataURL("image/png")];
};
const BLANK = [[0, "#8a78c8"], [3, "#6fb6b8"], [5, "#d9806b"], [6, "#5f6fb0"]] as const;
(window as any).blank = (k: number) => {
  const [lean, plastic] = BLANK[k];
  const label = document.createElement("canvas"); label.width = LABEL.w * LABEL.px; label.height = Math.round(LABEL.h * LABEL.px);
  write(label, "", k);
  deck.show(lean, plastic, label); deck.render();
  // Where the line starts, and a unit along it and down it, in the picture's own pixels.
  const { tape, camera } = deck as any; tape.group.updateMatrixWorld(true);
  tape.front.geometry.computeBoundingBox(); const box = tape.front.geometry.boundingBox;
  const at = (x: number, y: number) => {
    const p = box.min.clone().set(box.min.x + (x / LABEL.w) * (box.max.x - box.min.x), box.max.y - (y / LABEL.h) * (box.max.y - box.min.y), box.max.z).applyMatrix4(tape.front.matrixWorld).project(camera);
    return [((p.x + 1) / 2) * FRAME.w, ((1 - p.y) / 2) * FRAME.h];
  };
  const o = at(1.42, 1.0), x = at(8.76, 1.0), y = at(1.42, 2.0), r = (n: number) => Math.round(n * 1000) / 1000;
  return [deck.renderer.domElement.toDataURL("image/png"), [(x[0] - o[0]) / 7.34, (x[1] - o[1]) / 7.34, y[0] - o[0], y[1] - o[1], o[0], o[1]].map(r)];
};
`;

const out = await build({ stdin: { contents: scene, resolveDir: root, loader: "ts" }, bundle: true, write: false, format: "iife", minify: true, alias: { "@": root.replace(/\/$/, "") } });
const font = (await handwriting()).toString("base64");
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
page.on("pageerror", (e) => console.error(e.message));
await page.setContent(`<style>@font-face{font-family:Hand;src:url(data:font/woff2;base64,${font})}</style><canvas></canvas>`);
await page.addScriptTag({ content: out.outputFiles[0].text });
const slugs = await page.evaluate(() => window.slugs);
const only = process.argv.slice(2);
mkdirSync(`${root}public/tapes`, { recursive: true });
if (only[0] === "blank") {
  for (let k = 0; k < 4; k++) {
    const [photo, at] = await page.evaluate((x) => window.blank(x), k);
    const a = await sharp(Buffer.from(photo.split(",")[1], "base64")).resize(760).avif({ quality: 52, effort: 6 }).toBuffer();
    writeFileSync(`${root}public/tapes/blank-${k}.avif`, a);
    console.log(`  [${at.join(", ")}],`, `// ${Math.round(a.length / 1024)} kB`);
  }
  slugs.length = 0;
  only.length = 0;
}
for (const slug of only.length ? only : slugs) {
  const [photo, label] = (await page.evaluate((x) => window.shoot(x), slug)).map((u) => sharp(Buffer.from(u.split(",")[1], "base64")));
  const a = await photo.resize(760).avif({ quality: 52, effort: 6 }).toBuffer();
  const b = await label.resize(960).webp({ quality: 82, effort: 6 }).toBuffer();
  writeFileSync(`${root}public/tapes/${slug}.avif`, a);
  writeFileSync(`${root}public/tapes/${slug}-label.webp`, b);
  console.log(slug, `${Math.round(a.length / 1024)} + ${Math.round(b.length / 1024)} kB`);
}
await browser.close();
