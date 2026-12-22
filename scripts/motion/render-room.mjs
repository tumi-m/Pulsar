#!/usr/bin/env node
/**
 * Photographs and films the listening room (lib/room) with the music bed.
 *
 *   PLAYWRIGHT=$(npm root -g)/playwright node scripts/motion/render-room.mjs stills
 *       public/room/<scene>-{wide,tall}.webp: what a machine with no graphics chip gets.
 *   … film <scene> <out.mp4> [WxH] [fps] [seconds]
 *       A seamless loop: the bed is 24 seconds round and so is everything here.
 *       The Current film shuts the player at the join, so it opens every time round.
 *
 * Every frame is stepped, not played, so a slow machine draws the same film.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");
const sharp = require("sharp");
const { build } = require("esbuild");
const [mode = "stills", scene = "current", out = "motion/out/current-loop.mp4", size = "1080x1350", fpsText = "30", secs = "24"] = process.argv.slice(2);

const js = (
  await build({
    stdin: { contents: `import { Room } from "@/lib/room"; import { scoreOf } from "@/lib/beat/score"; Object.assign(window, { Room, scoreOf });`, resolveDir: root, loader: "ts" },
    bundle: true, write: false, format: "iife", minify: true, alias: { "@": root },
  })
).outputFiles[0].text;
const css = readFileSync(resolve(root, "app/styles/sky.css"), "utf8");
const block = css.match(/\[data-sky="nebula"\]\s*\{([^}]*)\}/)[1];
const sky = Object.fromEntries([...block.matchAll(/--sky-(\w+):\s*(#[0-9a-f]{6})/g)].map(([, k, v]) => [k, v]));

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
async function open(w, h, act, song) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on("pageerror", (e) => console.error(e.message));
  await page.route("http://room/**", (r) => {
    const { pathname } = new URL(r.request().url());
    if (pathname === "/") return r.fulfill({ contentType: "text/html", body: `<style>@font-face{font-family:Archivo;src:url(/a.woff2);font-weight:400 900}@font-face{font-family:Archivo;src:url(/w.woff2);font-weight:300;font-stretch:125%}html,body{margin:0;height:100%;background:#000}canvas{position:absolute;inset:0;width:100vw;height:100vh}</style><canvas></canvas><b style="font:800 20px Archivo;opacity:0">x</b><i style="font:300 20px Archivo;font-stretch:125%;opacity:0">x</i>` });
    const file = { "/a.woff2": ["public/fonts/archivo-500.woff2", "font/woff2"], "/w.woff2": ["public/fonts/archivo-wide-300.woff2", "font/woff2"], "/bed.mp3": ["public/sfx/recap-bed.mp3", "audio/mpeg"] }[pathname];
    return file ? r.fulfill({ contentType: file[1], body: readFileSync(resolve(root, file[0])) }) : r.fulfill({ status: 404 });
  });
  await page.goto("http://room/");
  await page.evaluate(() => document.fonts.ready);
  await page.addScriptTag({ content: js });
  await page.evaluate(
    async ({ w, h, act, sky, song }) => {
      const room = (window.room = new window.Room(document.querySelector("canvas"), sky, act, { dpr: 1, light: false, preserve: true }));
      room.resize(w, h);
      if (song) while (!window.scoreOf("/bed.mp3")) await new Promise((r) => setTimeout(r, 40));
      window.t = 0;
      window.go = (to, dt) => {
        while (window.t < to - 1e-6) {
          const d = Math.min(dt, to - window.t);
          window.t += d;
          room.tick(song ? { url: "/bed.mp3", at: window.t % 24, running: true, lag: 0 } : null, d);
        }
      };
    },
    { w, h, act, sky, song }
  );
  return page;
}

if (mode === "stills") {
  mkdirSync(resolve(root, "public/room"), { recursive: true });
  const at = { current: 5.35, groove: 5.2, sand: 6, fourth: 6 };
  await Promise.all(
    Object.entries(at).flatMap(([act, t]) =>
      [["wide", 1600, 1000], ["tall", 860, 1720]].map(async ([name, w, h]) => {
        const page = await open(w, h, act, true);
        await page.evaluate((t) => (window.go(t, 1 / 60), window.room.render()), t);
        const png = await page.screenshot();
        await sharp(png).webp({ quality: 80, effort: 6 }).toFile(resolve(root, `public/room/${act}-${name}.webp`));
        await page.close();
      })
    )
  );
} else {
  const [w, h] = size.split("x").map(Number);
  const fps = Number(fpsText);
  const total = Math.round(fps * Number(secs));
  const dir = resolve(root, `motion/out/.${scene}-frames`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const lanes = 4;
  await Promise.all(
    Array.from({ length: lanes }, async (_, lane) => {
      const page = await open(w, h, scene, true);
      const from = Math.floor((total * lane) / lanes);
      const to = Math.floor((total * (lane + 1)) / lanes);
      // Once round first, so springs and sand are where the last frame leaves them.
      await page.evaluate(({ to }) => { window.room.film = true; window.go(to, 1 / 60); }, { to: 24 + from / fps });
      for (let i = from; i < to; i++) {
        await page.evaluate((t) => (window.go(t, 1 / 60), window.room.render()), 24 + i / fps);
        writeFileSync(resolve(dir, `${String(i).padStart(5, "0")}.jpg`), await page.screenshot({ type: "jpeg", quality: 96 }));
        if (lane === 0 && i % 30 === 0) console.log(`${i - from}/${to - from}`);
      }
      await page.close();
    })
  );
  const run = spawnSync("ffmpeg", ["-v", "error", "-y", "-framerate", String(fps), "-i", `${dir}/%05d.jpg`, "-i", resolve(root, "public/sfx/recap-bed.mp3"), "-t", secs, "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", resolve(root, out)], { stdio: "inherit" });
  if (run.status) process.exit(run.status);
  rmSync(dir, { recursive: true, force: true });
  console.log(out);
}
await browser.close();
