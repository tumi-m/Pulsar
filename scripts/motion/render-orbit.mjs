/**
 * Photographs the home page's planet-sized record in every sky, for
 * public/sky/planet-<sky>-<wide|tall>.avif: what the page shows before the live
 * one (or instead of it, where there is no WebGL).
 *
 *   node scripts/motion/render-orbit.mjs [sky …]
 *
 * It uses the same scene (lib/orbit) with nobody drifting round it and a blank
 * label (the page lays today's cover on it: .hero-label in app/styles/chrome.css), and the colours in app/styles/sky.css. The camera frames by height, so
 * one wide and one tall picture fit every window at `auto 100%`.
 */
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import sharp from "sharp";

const require = createRequire(import.meta.url);
const root = new URL("../..", import.meta.url).pathname;
const { chromium } = process.env.PLAYWRIGHT ? require(process.env.PLAYWRIGHT) : require("@playwright/test");

const css = readFileSync(`${root}app/styles/sky.css`, "utf8");
const skies = {};
for (const [, id, body] of css.matchAll(/\[data-sky="([a-z]+)"\]\s*\{([^}]*)\}/g))
  if (body.includes("--sky-top")) skies[id] = Object.fromEntries([...body.matchAll(/--sky-(\w+):\s*(#[0-9a-f]{6})/g)].map(([, k, v]) => [k, v]));
const only = process.argv.slice(2);

const out = await build({
  stdin: { contents: `import { Orbit } from "@/lib/orbit"; window.Orbit = Orbit;`, resolveDir: root, loader: "ts" },
  bundle: true, write: false, format: "iife", minify: true, alias: { "@": root.replace(/\/$/, "") },
});
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
mkdirSync(`${root}public/sky`, { recursive: true });
await Promise.all([["wide", 2000, 900], ["tall", 760, 900]].map(async ([shape, w, h]) => {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.setContent(`<style>html,body{margin:0;background:transparent}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas>`);
  await page.addScriptTag({ content: out.outputFiles[0].text });
  for (const [id, sky] of Object.entries(skies)) {
    if (only.length && !only.includes(id)) continue;
    await page.evaluate(({ sky, w, h }) => {
      const o = (window.o ??= new window.Orbit(document.querySelector("canvas"), sky, { dpr: 1, still: true, preserve: true }));
      o.setSky(sky);
      o.resize(w, h);
      o.tick(0);
      o.render();
    }, { sky, w, h });
    const png = await page.screenshot({ omitBackground: true });
    // Where there is no graphics chip this is the record, so its grooves have to hold.
    const avif = await sharp(png).avif({ quality: 44, effort: 5 }).toBuffer();
    writeFileSync(`${root}public/sky/planet-${id}-${shape}.avif`, avif);
    console.log(id, shape, `${Math.round(avif.length / 1024)} kB`);
  }
  await page.close();
}));
await browser.close();
