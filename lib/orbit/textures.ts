/**
 * Everything printed on the machine or its tape is drawn here on 2D canvases:
 * the label, the readout, the legends, and the grain of paint and metal.
 */
import * as THREE from "three";
import { sequence, sleeveFor, sleeveImage } from "@/lib/sleeve";

type Ctx = CanvasRenderingContext2D;

export function canvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!];
}

/** One that is read back. Kept by the processor: asked of the graphics chip, every frame waits for the answer. */
export function readable(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d", { willReadFrequently: true })!];
}

/**
 * White, for a thing whose picture hasn't come yet. A material that gains a
 * picture is a different shader, and making one stops everything: with this it
 * has had one all along.
 */
let white: THREE.CanvasTexture | null = null;
export function plain(): THREE.Texture {
  if (white) return white;
  const [c, x] = canvas(1, 1);
  x.fillStyle = "#fff";
  x.fillRect(0, 0, 1, 1);
  return (white = colourTexture(c, 1));
}

export function colourTexture(c: HTMLCanvasElement, anisotropy = 8): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

/** The page's own typeface, whatever next/font called it. */
let face = "";
const family = () => (face ||= getComputedStyle(document.body).fontFamily || "Archivo, sans-serif");

/** Canvas has width names, not percentages; they map onto the font's width axis. */
type Width = "ultra-condensed" | "extra-condensed" | "condensed" | "semi-condensed" | "normal" | "semi-expanded" | "expanded";
const type = (ctx: Ctx, px: number, weight: number, width: Width = "normal") => {
  ctx.font = `${weight} ${width} ${px}px ${family()}`;
};

/** Text set to fit: narrower letters first, then smaller ones, then an ellipsis. */
function fitText(ctx: Ctx, text: string, x: number, y: number, room: number, px: number, weight: number, widths: Width[]) {
  let size = px;
  let chosen = widths[widths.length - 1];
  for (const w of widths) {
    type(ctx, size, weight, w);
    if (ctx.measureText(text).width <= room) {
      chosen = w;
      break;
    }
  }
  type(ctx, size, weight, chosen);
  while (size > px * 0.62 && ctx.measureText(text).width > room) type(ctx, (size -= 1), weight, chosen);
  let out = text;
  while (out.length > 1 && ctx.measureText(out === text ? out : `${out}…`).width > room) out = out.slice(0, -1).trimEnd();
  ctx.fillText(out === text ? out : `${out}…`, x, y);
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export interface TapeInfo {
  title: string;
  artist: string;
  genre?: string | null;
}

/** Pixels per machine unit on the label. A unit is a centimetre; `y` is how far its middle is above the shell's. */
export const LABEL = { w: 9.1, h: 4.55, px: 140, y: 0.665 };
/** The hole in the label for the hubs and the tape, in the label's own units, from its centre. */
export const SLOT = { w: 7, h: 2.2, y: -0.33 };

/** The sleeve art a tape carries on its label, decoded. Resolves null if the browser won't draw it. */
export function loadArt(tape: TapeInfo): Promise<HTMLImageElement | null> {
  return new Promise((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sleeveImage(sleeveFor(tape.artist, tape.title, tape.genre)))}`;
  });
}

/** A cassette's paper label: the title in hand-set type, a band of the record's own sleeve under it. */
export function drawLabel(c: HTMLCanvasElement, tape: TapeInfo, art: HTMLImageElement | null) {
  const ctx = c.getContext("2d")!;
  const { ink } = sleeveFor(tape.artist, tape.title, tape.genre);
  const P = LABEL.px;
  const W = c.width;
  const H = c.height;
  const paper = "#f6ecd6";
  const print = "#1d1712";
  ctx.clearRect(0, 0, W, H);
  roundRect(ctx, 0, 0, W, H, 0.22 * P);
  ctx.save();
  ctx.clip();
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);

  // The title strip.
  const pad = 0.34 * P;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = ink.stock === "#f3e4c8" || ink.stock === "#f4f1ea" || ink.stock === "#ead5b7" ? ink.a : ink.stock;
  roundRect(ctx, pad, 0.3 * P, 0.78 * P, 0.78 * P, 0.12 * P);
  ctx.fill();
  ctx.fillStyle = "#fffaf0";
  type(ctx, 0.62 * P, 850, "expanded");
  ctx.textAlign = "center";
  ctx.fillText("A", pad + 0.39 * P, 0.92 * P);
  ctx.textAlign = "left";
  ctx.fillStyle = print;
  fitText(ctx, tape.title, pad + 1.02 * P, 0.74 * P, W - pad * 2 - 1.02 * P, 0.6 * P, 800, ["expanded", "normal", "condensed", "extra-condensed"]);
  ctx.globalAlpha = 0.72;
  fitText(ctx, tape.artist, pad + 1.04 * P, 1.08 * P, W - pad * 2 - 2.6 * P, 0.27 * P, 600, ["normal", "condensed"]);
  ctx.globalAlpha = 1;
  // Ruled lines, the ones you write on.
  ctx.fillStyle = "rgba(60, 90, 160, 0.28)";
  ctx.fillRect(pad, 1.24 * P, W - pad * 2, 2);

  // The band: a strip of the sleeve, bled off three edges.
  const top = 1.42 * P;
  ctx.fillStyle = ink.stock;
  ctx.fillRect(0, top, W, H - top);
  if (art) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, W, H - top);
    ctx.clip();
    const s = W * 1.02;
    ctx.drawImage(art, (W - s) / 2, top + (H - top - s) / 2, s, s);
    ctx.restore();
  }
  // A plain margin round the hubs, so the window reads whatever is behind it.
  const sx = W / 2 - ((SLOT.w + 0.36) / 2) * P;
  const sy = H / 2 - SLOT.y * P - ((SLOT.h + 0.36) / 2) * P;
  ctx.fillStyle = paper;
  roundRect(ctx, sx, sy, (SLOT.w + 0.36) * P, (SLOT.h + 0.36) * P, ((SLOT.h + 0.36) / 2) * P);
  ctx.fill();
  // Fibres and wear: paper is never one flat value.
  const rnd = sequence(7);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = rnd() < 0.5 ? "rgba(70, 40, 10, 0.05)" : "rgba(255, 255, 255, 0.09)";
    ctx.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 5, 1);
  }
  ctx.restore();
}

/** A new tape: ruled lines and three stripes, nothing written on it. */
export function drawBlank(c: HTMLCanvasElement) {
  const ctx = c.getContext("2d")!;
  const P = LABEL.px;
  ctx.fillStyle = "#f6ecd6";
  ctx.fillRect(0, 0, c.width, c.height);
  ["#ff5f1f", "#ffc816", "#1ba68e"].forEach((colour, i) => {
    ctx.fillStyle = colour;
    ctx.fillRect(0, c.height - (0.78 - i * 0.26) * P, c.width, 0.26 * P + 1);
  });
  ctx.fillStyle = "rgba(60, 90, 160, 0.28)";
  for (const y of [0.76, 1.24]) ctx.fillRect(0.34 * P, y * P, c.width - 0.68 * P, 2);
}

/** What the window throws back: two soft bars of light, leaning. */
export function glareTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(512, 160);
  const bar = (x: number, w: number, a: number) => {
    const g = ctx.createLinearGradient(x, 0, x + w, w * 0.42);
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(0.3, `rgba(255,255,255,${a})`);
    g.addColorStop(0.62, `rgba(255,255,255,${a * 0.7})`);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 160);
  };
  bar(150, 110, 0.34);
  bar(290, 42, 0.2);
  const top = ctx.createLinearGradient(0, 0, 0, 60);
  top.addColorStop(0, "rgba(255,255,255,0.22)");
  top.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, 512, 160);
  return colourTexture(c, 8);
}

export const LCD = { w: 420, h: 236 };

export interface Readout {
  title: string;
  clock: string;
  playing: boolean;
  /** 0 to 1 through the song. */
  progress: number;
}

/** The readout: time in big figures, the title under it, a bar that fills. */
export function drawLcd(ctx: Ctx, r: Readout) {
  const { w, h } = LCD;
  const on = "#a8f5cd";
  const off = "rgba(168, 245, 205, 0.09)";
  const mono = getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim() || "monospace";
  ctx.fillStyle = "#04100b";
  ctx.fillRect(0, 0, w, h);
  ctx.textBaseline = "alphabetic";
  ctx.font = `500 98px ${mono}, monospace`;
  ctx.textAlign = "right";
  // The unlit segments show faintly behind the figures, as they do on glass.
  ctx.fillStyle = off;
  ctx.fillText("88:88", w - 26, 118);
  ctx.fillStyle = on;
  ctx.fillText(r.clock.padStart(5, " "), w - 26, 118);
  ctx.textAlign = "left";
  // Play, or pause.
  ctx.beginPath();
  if (r.playing) {
    ctx.moveTo(28, 58);
    ctx.lineTo(28, 98);
    ctx.lineTo(62, 78);
    ctx.closePath();
  } else {
    ctx.rect(28, 58, 11, 40);
    ctx.rect(49, 58, 11, 40);
  }
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.rect(26, 130, w - 52, 46);
  ctx.clip();
  ctx.font = `500 32px ${mono}, monospace`;
  ctx.fillText(r.title, 26, 165);
  ctx.restore();
  const cells = 24;
  const cw = (w - 52) / cells;
  for (let i = 0; i < cells; i++) {
    ctx.fillStyle = i < Math.round(r.progress * cells) ? on : off;
    ctx.fillRect(26 + i * cw, 194, cw - 4, 16);
  }
}

/** One word or mark, printed straight on the paint. */
export function legend(draw: (ctx: Ctx, w: number, h: number) => void, w: number, h: number): THREE.CanvasTexture {
  const [c, ctx] = canvas(w, h);
  draw(ctx, w, h);
  return colourTexture(c, 16);
}

export function wordLegend(text: string, colour: string, px = 150, weight = 800, width: Width = "expanded"): { map: THREE.CanvasTexture; ratio: number } {
  const [, probe] = canvas(1, 1);
  type(probe, px, weight, width);
  probe.letterSpacing = `${-0.02 * px}px`;
  const w = Math.ceil(probe.measureText(text).width) + 8;
  const h = Math.ceil(px * 1.3);
  const map = legend((ctx) => {
    type(ctx, px, weight, width);
    ctx.letterSpacing = `${-0.02 * px}px`;
    ctx.fillStyle = colour;
    ctx.textBaseline = "middle";
    ctx.fillText(text, 4, h / 2);
  }, w, h);
  return { map, ratio: w / h };
}

export type Glyph = "prev" | "play" | "next" | "eject";
export function glyphLegend(kind: Glyph, colour: string): THREE.CanvasTexture {
  return legend((ctx, w) => {
    ctx.fillStyle = colour;
    ctx.translate(w / 2, w / 2);
    const tri = (x: number, dir: 1 | -1, s = 30) => {
      ctx.beginPath();
      ctx.moveTo(x - (dir * s) / 1.9, -s);
      ctx.lineTo(x + dir * s * 0.95, 0);
      ctx.lineTo(x - (dir * s) / 1.9, s);
      ctx.closePath();
      ctx.lineJoin = "round";
      ctx.fill();
    };
    if (kind === "play") tri(-2, 1, 40);
    if (kind === "next") (tri(-22, 1), tri(20, 1), ctx.fillRect(46, -30, 8, 60));
    if (kind === "prev") (tri(22, -1), tri(-20, -1), ctx.fillRect(-54, -30, 8, 60));
    if (kind === "eject") {
      ctx.beginPath();
      ctx.moveTo(-36, 6);
      ctx.lineTo(0, -34);
      ctx.lineTo(36, 6);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(-36, 18, 72, 11);
    }
  }, 128, 128);
}

/** Fine powder-coat grain, as a height map. Tiles. */
export function grainTexture(size = 256, seed = 3): THREE.CanvasTexture {
  const [c, ctx] = canvas(size, size);
  const img = ctx.createImageData(size, size);
  const rnd = sequence(seed);
  const a = Float32Array.from({ length: size * size }, () => rnd());
  // One wrap-around blur: single-pixel noise sparkles as the machine turns.
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let s = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s += a[((y + j + size) % size) * size + ((x + i + size) % size)] * (i || j ? 1 : 3);
      const v = (s / 11) * 255;
      const k = (y * size + x) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = v;
      img.data[k + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Long straight scratches, the way sheet aluminium leaves the mill. Tiles. */
export function brushedTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(512, 128);
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, 512, 128);
  const rnd = sequence(11);
  for (let i = 0; i < 1500; i++) {
    const v = Math.floor(70 + rnd() * 130);
    const x = rnd() * 512;
    const w = 60 + rnd() * 260;
    const y = rnd() * 128;
    ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
    ctx.fillRect(x, y, w, 0.8);
    ctx.fillRect(x - 512, y, w, 0.8);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Wound tape seen edge-on: thousands of turns, a few of them proud. A strip from hub to rim. */
export function woundTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(4, 512);
  const rnd = sequence(23);
  for (let y = 0; y < 512; y++) {
    const v = 0.5 + (rnd() - 0.5) * 0.35 + 0.16 * Math.sin(y * 0.09) * Math.sin(y * 0.023);
    ctx.fillStyle = `rgb(${Math.round(84 + v * 44)},${Math.round(48 + v * 28)},${Math.round(26 + v * 16)})`;
    ctx.fillRect(0, y, 4, 1);
  }
  return colourTexture(c);
}
