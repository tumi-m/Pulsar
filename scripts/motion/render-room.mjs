#!/usr/bin/env node
/**
 * Photographs and films the listening room (lib/room) with the music bed.
 *
 *   PLAYWRIGHT=$(npm root -g)/playwright node scripts/motion/render-room.mjs stills
 *       public/room/<scene>-{wide,tall}.webp: what a machine with no graphics chip gets.
 *   … film <scene> <out.mp4> [WxH] [fps] [seconds] [moments]  (LANES=4 browsers; RESUME=1 to go on with a stopped one)
 *       A seamless loop: the bed is 24 seconds round and so is everything here.
 *       The Current film shuts the player at the join, so it opens every time round.
 *
 * Every frame is stepped, not played, so a slow machine draws the same film.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");
const sharp = require("sharp");
const { build } = require("esbuild");
const [mode = "stills", scene = "current", out = "motion/out/current-loop.mp4", size = "1080x1350", fpsText = "30", secs = "24", moments = "4"] = process.argv.slice(2);

const js = (
  await build({
    stdin: { contents: `import { Room } from "@/lib/room"; import { scoreOf } from "@/lib/beat/score"; import * as current from "./scripts/motion/current-film"; Object.assign(window, { Room, scoreOf, films: { current } });`, resolveDir: root, loader: "ts" },
    bundle: true, write: false, format: "iife", minify: true, alias: { "@": root },
  })
).outputFiles[0].text;
const css = readFileSync(resolve(root, "app/styles/sky.css"), "utf8");
const block = css.match(/\[data-sky="nebula"\]\s*\{([^}]*)\}/)[1];
const sky = Object.fromEntries([...block.matchAll(/--sky-(\w+):\s*(#[0-9a-f]{6})/g)].map(([, k, v]) => [k, v]));

// A browser each: the pages of one share a single graphics process, and that is one core.
const launch = () => chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
async function open(w, h, act, song) {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on("pageerror", (e) => console.error(e.message));
  await page.route("http://room/**", (r) => {
    const { pathname } = new URL(r.request().url());
    if (pathname === "/") return r.fulfill({ contentType: "text/html", body: `<style>@font-face{font-family:Archivo;src:url(/a.woff2);font-weight:400 900}@font-face{font-family:Archivo;src:url(/w.woff2);font-weight:300;font-stretch:125%}@font-face{font-family:Wide;src:url(/w.woff2);font-weight:300}html,body{margin:0;height:100%;background:#000}canvas{position:absolute;inset:0;width:100vw;height:100vh}</style><canvas></canvas><s style="font:300 20px Wide;opacity:0">x</s><b style="font:800 20px Archivo;opacity:0">x</b><i style="font:300 20px Archivo;font-stretch:125%;opacity:0">x</i>` });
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
      // One frame of film: a few moments with the shutter open, each a part of a
      // pixel over from the last, laid on one plate. Quick things blur, edges don't step.
      const plate = new OffscreenCanvas(w, h);
      const ink = plate.getContext("2d");
      window.shoot = async ({ t, shutter, moments: least }) => {
        const moments = window.films[act]?.opened(t % 24, h, least) ?? least;
        window.films[act]?.dress(room.act, t % 24);
        for (let k = 0; k < moments; k++) {
          window.go(t + (k / moments) * shutter, 1 / 60);
          const v = window.room.camera.view;
          v.offsetX += ((k + 0.5) / moments - 0.5) * (moments > 1);
          v.offsetY += (((k * 0.618) % 1) - 0.5) * (moments > 1);
          window.room.camera.updateProjectionMatrix();
          window.room.render();
          ink.globalAlpha = 1 / (k + 1);
          ink.drawImage(document.querySelector("canvas"), 0, 0);
        }
        ink.globalAlpha = 1;
        window.films[act]?.caption(ink, w, h, t % 24);
        const bytes = new Uint8Array(await (await plate.convertToBlob({ type: "image/jpeg", quality: 0.97 })).arrayBuffer());
        let s = "";
        for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
        return btoa(s);
      };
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
  return Object.assign(page, { done: () => browser.close() });
}

/** In the page: this is a film from here. A scene with a film of its own brings its camera. */
function roll(to) {
  const { room, films } = window;
  room.film = true;
  const own = films[room.name];
  if (own) {
    const view = room.act.view.bind(room.act);
    room.act.view = (aspect) => own.shot(window.t % 24, view(aspect));
  }
  window.go(to, 1 / 60);
}

if (mode === "frames") {
  // frames <scene> <out-%s.jpg> <WxH> <t,t,t>: single frames of the film, to look at.
  const [w, h] = size.split("x").map(Number);
  await Promise.all(
    fpsText.split(",").map(async (t) => {
      const page = await open(w, h, scene, true);
      await page.evaluate(roll, 24 + Number(t));
      writeFileSync(resolve(root, out.replace("%s", t)), Buffer.from(await page.evaluate((t) => window.shoot(t), { t: 24 + Number(t), shutter: 0.4 / 30, moments: Number(process.env.MOMENTS ?? 1) }), "base64"));
      await page.done();
    })
  );
} else if (mode === "stills") {
  mkdirSync(resolve(root, "public/room"), { recursive: true });
  const at = { current: 5.35, groove: 5.2, sand: 6, fourth: 6 };
  await Promise.all(
    Object.entries(at).flatMap(([act, t]) =>
      [["wide", 1600, 1000], ["tall", 860, 1720]].map(async ([name, w, h]) => {
        const page = await open(w, h, act, true);
        await page.evaluate((t) => (window.go(t, 1 / 60), window.room.render()), t);
        const png = await page.screenshot();
        await sharp(png).webp({ quality: 80, effort: 6 }).toFile(resolve(root, `public/room/${act}-${name}.webp`));
        await page.done();
      })
    )
  );
} else {
  const [w, h] = size.split("x").map(Number);
  const fps = Number(fpsText);
  const total = Math.round(fps * Number(secs));
  const dir = resolve(root, `motion/out/.${scene}-frames`);
  // RESUME=1 keeps the frames there are, from the same film stopped half way.
  if (!process.env.RESUME) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const file = (i) => resolve(dir, `${String(i).padStart(5, "0")}.jpg`);
  const left = Array.from({ length: total }, (_, i) => i).filter((i) => !existsSync(file(i)));
  // Shared out by what they cost: a frame where everything moves takes more exposures.
  const asker = await open(64, 64, scene, false);
  const cost = await asker.evaluate(({ left, fps, h, least }) => left.map((i) => window.films[window.room.name]?.opened(i / fps, h, least) ?? least), { left, fps, h, least: Number(moments) });
  await asker.done();
  const all = cost.reduce((a, b) => a + b, 0);
  const lanes = Number(process.env.LANES ?? 4);
  const shares = Array.from({ length: lanes }, () => []);
  let sum = 0;
  left.forEach((i, k) => (shares[Math.min(lanes - 1, Math.floor((sum / all) * lanes))].push(i), (sum += cost[k])));
  await Promise.all(
    shares.filter((s) => s.length).map(async (share, lane) => {
      const page = await open(w, h, scene, true);
      // Once round first, so springs and sand are where the last frame leaves them.
      await page.evaluate(roll, 24 + share[0] / fps);
      for (const [n, i] of share.entries()) {
        const shot = await page.evaluate((t) => window.shoot(t), { t: 24 + i / fps, shutter: 0.4 / fps, moments: Number(moments) });
        writeFileSync(file(i), Buffer.from(shot, "base64"));
        if (lane === 0 && n % 20 === 0) console.log(`${n}/${share.length}`);
      }
      await page.done();
    })
  );
  const run = spawnSync("ffmpeg", ["-v", "error", "-y", "-framerate", String(fps), "-i", `${dir}/%05d.jpg`, "-i", resolve(root, "public/sfx/recap-bed.mp3"), "-t", secs, "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", resolve(root, out)], { stdio: "inherit" });
  if (run.status) process.exit(run.status);
  // The frames stay till the next film: delete a few and RESUME=1 to shoot only those again.
  console.log(out);
}
