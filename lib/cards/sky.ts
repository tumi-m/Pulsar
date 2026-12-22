import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * The night a card is drawn on (scripts/motion/render-card-skies.mjs), read
 * once per process. Inlined, so the SVG needs nothing from anywhere.
 */
const kept = new Map<string, Promise<string>>();

export function cardSky(name: "crate" | "title"): Promise<string> {
  let sky = kept.get(name);
  if (!sky) {
    sky = readFile(path.join(process.cwd(), `public/cards/sky-${name}.jpg`)).then((b) => `data:image/jpeg;base64,${b.toString("base64")}`);
    // A missing picture is a deploy problem, not a permanent state.
    sky.catch(() => kept.delete(name));
    kept.set(name, sky);
  }
  return sky;
}
