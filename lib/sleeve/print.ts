/**
 * A printed sleeve, words and all, on a canvas: what a texture, a clip or a
 * video frame needs. It follows components/sleeve.css measure for measure, so
 * a record is the same object wherever it turns up.
 */
import { sleeveFor, type Sleeve } from "./index";

type Ctx = CanvasRenderingContext2D;
type Width = "ultra-condensed" | "extra-condensed" | "condensed" | "semi-condensed" | "normal" | "semi-expanded" | "expanded";

let face = "";
/** The page's own typeface, whatever next/font called it. */
const family = () => (face ||= getComputedStyle(document.body).fontFamily || "Archivo, sans-serif");
const set = (ctx: Ctx, px: number, weight: number, width: Width, spacing = 0) => {
  ctx.font = `${weight} ${width} ${px}px ${family()}`;
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${(px * spacing).toFixed(2)}px`;
};

function wrap(ctx: Ctx, text: string, room: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > room) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

function clip(ctx: Ctx, text: string, room: number): string {
  if (ctx.measureText(text).width <= room) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > room) out = out.slice(0, -1).trimEnd();
  return `${out}…`;
}

function words(ctx: Ctx, s: Sleeve, size: number, artist: string, title: string) {
  const q = size / 100;
  const { ink } = s;
  const left = 6.5 * q;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = ink.type;

  if (s.setting === "poster") {
    const px = s.size * q;
    set(ctx, px, 850, "condensed", -0.035);
    const lead = (100 - 14) / s.prints;
    for (let i = 0; i < s.prints; i++) {
      ctx.fillStyle = [ink.type, ink.a, ink.c, ink.b][i % 4];
      // Capitals sit on their own line; the space is shared out evenly between the prints.
      ctx.fillText(title, 5 * q, (11 + lead * (i + 0.5)) * q + px * 0.35);
    }
    ctx.fillStyle = ink.type;
    set(ctx, 4.3 * q, 600, "normal");
    ctx.fillText(clip(ctx, artist, 87 * q), left, 7.6 * q);
    return;
  }

  if (s.setting === "swiss") {
    const top = (s.words === "top" ? 5.6 : 73) * q;
    const px = s.size * q;
    set(ctx, px, 700, "normal", -0.012);
    wrap(ctx, title, 43.5 * q).forEach((l, i) => ctx.fillText(l, left, top + px * (0.86 + i * 1.04)));
    set(ctx, 5.4 * q, 500, "normal");
    wrap(ctx, artist, 40 * q).slice(0, 4).forEach((l, i) => ctx.fillText(l, 54 * q, top + 5.4 * q * (0.92 + i * 1.15)));
    return;
  }

  const px = s.size * q;
  const narrow = s.setting === "narrow";
  const lead = narrow ? 0.88 : 0.93;
  set(ctx, px, 800, narrow ? "extra-condensed" : "semi-expanded", narrow ? -0.015 : -0.025);
  const lines = wrap(ctx, title, 87.5 * q);
  const top = s.words === "top" ? 5.6 * q : size - 5.2 * q - lines.length * px * lead;
  lines.forEach((l, i) => ctx.fillText(l, left, top + px * (0.8 + i * lead)));
  set(ctx, 4.3 * q, 600, "normal");
  ctx.fillText(clip(ctx, artist, 87 * q), left, ((s.words === "top" ? 24.3 : 71) + 4.1) * q);
}

const picture = (src: string) =>
  new Promise<HTMLImageElement | null>((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = src;
  });

/** Prints the sleeve onto a square of canvas. */
export async function printSleeve(ctx: Ctx, size: number, artist: string, title: string, genre?: string | null): Promise<void> {
  const s = sleeveFor(artist, title, genre);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1000 1000">${s.art}</svg>`;
  const img = s.picture ? await picture(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`) : null;
  ctx.fillStyle = s.ink.stock;
  ctx.fillRect(0, 0, size, size);
  if (img) ctx.drawImage(img, 0, 0, size, size);
  // A record named after whoever made it says so once.
  words(ctx, s, size, artist.trim().toLowerCase() === title.trim().toLowerCase() ? "" : artist, title);
  // The fold down the spine.
  const fold = ctx.createLinearGradient(0, 0, size * 0.04, 0);
  fold.addColorStop(0, "rgba(0,0,0,0.16)");
  fold.addColorStop(0.3, "rgba(255,255,255,0.2)");
  fold.addColorStop(0.6, "rgba(0,0,0,0.1)");
  fold.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = fold;
  ctx.fillRect(0, 0, size * 0.04, size);
}
