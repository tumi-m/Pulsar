import { readFile } from "node:fs/promises";
import path from "node:path";

/** Pictures a card is made with, read once per process. Inlined, so the SVG needs nothing from anywhere. */
const kept = new Map<string, Promise<string>>();

function picture(file: string, type: "jpeg" | "png"): Promise<string> {
  let it = kept.get(file);
  if (!it) {
    it = readFile(path.join(process.cwd(), "public/cards", file)).then((b) => `data:image/${type};base64,${b.toString("base64")}`);
    // A missing picture is a deploy problem, not a permanent state.
    it.catch(() => kept.delete(file));
    kept.set(file, it);
  }
  return it;
}

/** The night a card is drawn on (scripts/motion/render-card-skies.mjs). */
export const cardSky = (name: "crate" | "title") => picture(`sky-${name}.jpg`, "jpeg");
/** A cassette in one of the app's five colours, nothing written on it (scripts/motion/render-objects.mjs). */
export const cardTape = (accent: number) => picture(`tape-${accent}.png`, "png");
