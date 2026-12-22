/**
 * Photographs the 3D player in every finish for public/machine/*.avif: the
 * picture the home page shows before (or instead of) the live one.
 *
 *   npm run build && node scripts/motion/render-machine.mjs
 *
 * It borrows the Archivo that next/font downloaded for the build (NEXT_DIR, by
 * default .next), and Playwright's Chromium (PLAYWRIGHT names another copy).
 *
 * The frame, scale and pose must match components/machine/MachineStage.tsx, or
 * the machine will jump when the canvas takes over.
 */
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import sharp from "sharp";

const require = createRequire(import.meta.url);
const root = new URL("../..", import.meta.url).pathname;
const { chromium } = process.env.PLAYWRIGHT ? require(process.env.PLAYWRIGHT) : require("@playwright/test");

const css = readFileSync(`${root}app/styles/finish.css`, "utf8");
const finishes = [...css.matchAll(/\[data-finish="([a-z0-9-]+)"\] \{\s*--housing-rgb: ([\d ]+);[^}]*--housing-ink-rgb: ([\d ]+);/g)].map(([, id, body, ink]) => ({ id, body: `rgb(${body.split(" ")})`, ink: `rgb(${ink.split(" ")})` }));

const out = await build({
  stdin: { contents: `import { Machine } from "@/lib/machine"; window.Machine = Machine;`, resolveDir: root, loader: "ts" },
  bundle: true, write: false, format: "iife", minify: true, alias: { "@": root.replace(/\/$/, "") },
});
const dir = `${process.env.NEXT_DIR ?? `${root}.next`}/static/`;
const faces = readdirSync(`${dir}css`).map((f) => readFileSync(`${dir}css/${f}`, "utf8")).join("");
const file = faces.match(/@font-face\{font-family:Archivo;[^}]*url\([^)]*\/([^/)]+\.p\.woff2)\)/)[1];
const font = readFileSync(`${dir}media/${file}`).toString("base64");
const html = `<!doctype html><meta charset="utf-8"><style>@font-face{font-family:Archivo;src:url(data:font/woff2;base64,${font});font-weight:100 900;font-stretch:62% 125%}body{margin:0;font-family:Archivo}</style><canvas id="c"></canvas><script>${out.outputFiles[0].text}</script>`;

const W = 960;
const H = 600;
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
await page.setContent(html);
mkdirSync(`${root}public/machine`, { recursive: true });
for (const f of finishes) {
  const png = await page.evaluate(async ({ f, W, H }) => {
    await Promise.all(["800 expanded 40px Archivo", "600 40px Archivo"].map((x) => document.fonts.load(x)));
    const old = document.getElementById("c");
    const c = old.cloneNode();
    old.replaceWith(c);
    const m = new window.Machine(c, { dpr: 2, paint: f, still: true, preserve: true });
    m.loadBlank();
    m.setReadout({ title: "", clock: "0:00", playing: false, progress: 0 });
    m.setProgress(0);
    m.resize(W, H, 0.95);
    m.tick(0);
    m.render();
    const url = c.toDataURL("image/png");
    m.dispose();
    return url;
  }, { f, W, H });
  const buf = await sharp(Buffer.from(png.split(",")[1], "base64")).resize(1240).avif({ quality: 62, effort: 6 }).toBuffer();
  writeFileSync(`${root}public/machine/${f.id}.avif`, buf);
  console.log(f.id, `${(buf.length / 1024).toFixed(0)} kB`);
}
await browser.close();
