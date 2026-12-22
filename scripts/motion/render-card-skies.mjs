/**
 * npm run motion:card-skies: the pictures share cards and the crate video are
 * drawn on, and the ones a link to the site is shown with (public/social).
 *
 * The site's own night sky with the planet record rising at its foot, taken
 * from the same stylesheet and pictures the pages use, flattened to JPEG
 * because Satori can place nothing newer. Run it after motion:sky.
 */
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");
const root = fileURLToPath(new URL("../../", import.meta.url));
const data = (f, type) => `data:${type};base64,${readFileSync(`${root}public/sky/${f}`).toString("base64")}`;
const css = readFileSync(`${root}app/styles/sky.css`, "utf8");
const nebula = Object.fromEntries([...css.match(/\[data-sky="nebula"\]\s*\{([^}]*)\}/)[1].matchAll(/--sky-(\w+):\s*(#[0-9a-f]{6})/g)].map(([, k, v]) => [k, v]));

const page = (planet, { size, dusk }, over = "") => `<style>
html,body{margin:0;height:100%;overflow:hidden;background:#0c0a1d}
div{position:absolute;inset:0}
.dusk{background:linear-gradient(180deg, ${nebula.top} 0%, ${nebula.mid} ${dusk - 34}%, ${nebula.low} ${dusk}%, ${nebula.mid} ${dusk + 22}%)}
.cloud{-webkit-mask:url(${data("cloud-a.webp", "image/webp")}) center/cover;opacity:.55;background:linear-gradient(110deg,${nebula.cool},${nebula.mid} 45%,${nebula.low})}
.cloud.b{-webkit-mask-image:url(${data("cloud-b.webp", "image/webp")});opacity:.3;background:linear-gradient(200deg,${nebula.sun},${nebula.low} 40%,${nebula.mid})}
.stars{background:url(${data("stars-bright.svg", "image/svg+xml")}) 40px -90px,url(${data("stars-some.svg", "image/svg+xml")}) -120px 60px,url(${data("stars-faint.svg", "image/svg+xml")});opacity:.8;-webkit-mask-image:linear-gradient(180deg,#000 40%,transparent 72%)}
.planet{background:url(${data(planet, "image/avif")}) center bottom/${size} no-repeat}
</style><div class="dusk"></div><div class="cloud"></div><div class="cloud b"></div><div class="stars"></div><div class="planet"></div>${over}`;

const browser = await chromium.launch();
mkdirSync(`${root}public/cards`, { recursive: true });
for (const [name, width, height, planet, place, over] of [
  ["crate", 1080, 1350, "planet-nebula-wide.avif", { size: "2000px auto", dusk: 76 }],
  ["video", 1080, 1920, "planet-nebula-wide.avif", { size: "2400px auto", dusk: 79 }],
  // Wide enough to show the record's near side, which is further from the sun.
  ["title", 1920, 1080, "planet-nebula-wide.avif", { size: "2300px auto", dusk: 66 }, '<div style="background:linear-gradient(180deg,transparent 78%,rgb(12 10 29/.72))"></div>'],
]) {
  const p = await browser.newPage({ viewport: { width, height } });
  await p.setContent(page(planet, place, over), { waitUntil: "load" });
  await p.waitForTimeout(300);
  const jpg = await sharp(await p.screenshot()).jpeg({ quality: 76, mozjpeg: true }).toBuffer();
  writeFileSync(`${root}public/cards/sky-${name}.jpg`, jpg);
  console.log(name, `${Math.round(jpg.length / 1024)} kB`);
  await p.close();
}

// A record to slide out of a sleeve: its grooves and the light across them. The
// label is drawn, and turned, by whoever uses it.
const p = await browser.newPage({ viewport: { width: 760, height: 760 } });
await p.setContent(`<style>html,body{margin:0;background:transparent}</style><canvas width="760" height="760"></canvas>`);
await p.evaluate(() => {
  const c = document.querySelector("canvas").getContext("2d");
  const R = 380;
  c.translate(R, R);
  c.fillStyle = "#110d18";
  c.beginPath();
  c.arc(0, 0, R - 1, 0, 7);
  c.fill();
  // Grooves, with a dark band where one song ends and the next begins.
  let r = R - 12;
  const breaks = [320, 262, 214, 176];
  while (r > 138) {
    const near = breaks.some((b) => Math.abs(b - r) < 3);
    c.strokeStyle = near ? "rgba(0,0,0,.55)" : `rgba(255,240,235,${0.03 + 0.05 * Math.abs(Math.sin(r * 1.7) * Math.cos(r * 0.61))})`;
    c.lineWidth = near ? 2 : 1;
    c.beginPath();
    c.arc(0, 0, r, 0, 7);
    c.stroke();
    r -= 2.1;
  }
  // The light: two soft wedges, opposite one another.
  const light = c.createConicGradient(-0.5, 0, 0);
  for (const [at, col] of [[0, "0"], [0.03, ".12"], [0.058, ".38"], [0.066, ".56"], [0.074, ".38"], [0.1, ".12"], [0.13, "0"], [0.36, "0"], [0.4, ".1"], [0.44, "0"], [0.5, "0"], [0.53, ".11"], [0.558, ".34"], [0.566, ".5"], [0.574, ".34"], [0.6, ".11"], [0.63, "0"], [0.86, "0"], [0.9, ".1"], [0.94, "0"], [1, "0"]]) light.addColorStop(at, `rgba(255,205,190,${col})`);
  c.fillStyle = light;
  c.beginPath();
  c.arc(0, 0, R - 8, 0, Math.PI * 2);
  c.moveTo(136, 0);
  c.arc(0, 0, 136, 0, Math.PI * 2);
  c.fill("evenodd");
  // Its edge, rounded: a hair of light all the way round.
  const rim = c.createConicGradient(-0.5, 0, 0);
  for (const [at, a] of [[0, 0.3], [0.07, 0.75], [0.2, 0.3], [0.45, 0.24], [0.57, 0.66], [0.7, 0.24], [1, 0.3]]) rim.addColorStop(at, `rgba(255,216,206,${a})`);
  c.strokeStyle = rim;
  c.lineWidth = 2.4;
  c.beginPath();
  c.arc(0, 0, R - 2.4, 0, 7);
  c.stroke();
});
const disc = await sharp(await p.screenshot({ omitBackground: true })).webp({ quality: 78 }).toBuffer();
writeFileSync(`${root}public/cards/vinyl.webp`, disc);
console.log("vinyl", `${Math.round(disc.length / 1024)} kB`);

// Links: 1200 by 630, the site's name or a tape's, and the tape itself.
const font = (f) => `data:font/woff2;base64,${readFileSync(`${root}public/fonts/${f}.woff2`).toString("base64")}`;
const tapeImage = (slug) => data(`../tapes/${slug}.avif`, "image/avif");
const words = `<style>
@font-face{font-family:Wide;src:url(${font("archivo-wide-300")})}
@font-face{font-family:Text;src:url(${font("archivo-500")})}
.w{color:#fff1dc;font-family:Text;text-shadow:0 2px 40px rgb(12 10 29/.5)} h1{font:300 var(--n)/1.02 Wide;letter-spacing:-.025em;margin:0} p{font-size:31px;line-height:1.35;margin:22px 0 0;opacity:.86}
img{position:absolute;filter:drop-shadow(0 34px 44px rgb(8 4 24/.5))}</style>`;
const home = `${words}<div class="w" style="top:96px;text-align:center;--n:148px"><h1>Pulsar</h1><p>A sky full of records</p></div>
<img src="${tapeImage("cassette-weather")}" style="width:330px;left:44px;top:236px;transform:rotate(-13deg)"><img src="${tapeImage("three-in-the-morning")}" style="width:270px;right:62px;top:52px;transform:rotate(11deg)">`;
const mixtapes = [...readFileSync(`${root}lib/mixtapes.ts`, "utf8").matchAll(/^ {2}tape\("([^"]+)", "([^"]+)", "([^"]+)"/gm)];
const tape = ([, slug, title, line]) => `${words}<div class="w" style="left:72px;right:560px;display:flex;flex-direction:column;justify-content:center;padding-bottom:70px;--n:${title.length > 20 ? 66 : title.length > 14 ? 76 : 88}px"><h1>${title}</h1><p style="font-size:27px">${line}</p></div>
<img src="${tapeImage(slug)}" style="width:560px;right:34px;top:86px;transform:rotate(5deg)">`;
mkdirSync(`${root}public/social`, { recursive: true });
for (const [name, over] of [["pulsar", home], ...mixtapes.map((m) => [m[1], tape(m)])]) {
  const p = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await p.setContent(page("planet-nebula-wide.avif", { size: "1500px auto", dusk: 72 }, over), { waitUntil: "load" });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(200);
  const jpg = await sharp(await p.screenshot()).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
  writeFileSync(`${root}public/social/${name}.jpg`, jpg);
  console.log(name, `${Math.round(jpg.length / 1024)} KB`);
  await p.close();
}
await browser.close();
