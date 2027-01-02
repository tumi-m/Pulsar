/** What a page needs to know before it loads any 3D. Nothing here imports three. */
import type { Release } from "@/lib/types";
import type { SkyColours } from "./index";
import type { Drifter } from "./things";

/** Held in a hand: a finger rather than a pointer, a battery, and a chip that slows down as it warms up. */
export const handheld = (): boolean => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

/** The chosen sky's colours, off the page. */
export const skyOf = (): SkyColours => {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(`--sky-${n}`).trim();
  return { top: v("top"), mid: v("mid"), low: v("low"), sun: v("sun"), cool: v("cool") };
};

/** A cover a canvas may read: from our own origin, through the image optimiser. */
function artOf(r: Release): string[] {
  const named = `/api/artwork?artist=${encodeURIComponent(r.artist)}&title=${encodeURIComponent(r.title)}`;
  const url = r.artwork_url?.trim();
  if (!url) return [named];
  if (url.startsWith("/api/")) return [url];
  return [url.startsWith("/") ? url : `/_next/image?url=${encodeURIComponent(url)}&w=640&q=75`, named];
}
export const drifter = (r: Release): Drifter => ({ id: r.id, title: r.title, artist: r.artist, genre: r.genre, art: artOf(r) });

/**
 * Is there a graphics chip to draw with? Without one a browser still offers
 * WebGL, drawn by the processor, and a scene this size then slows everything
 * else on the page. Asked once.
 */
let chip: boolean | null = null;
/** Asked for by hand, however slowly it goes: localStorage pulsar_3d = "on", or "low" for as few pixels as will show it. */
export const asked = (): string | null => {
  try {
    return localStorage.getItem("pulsar_3d");
  } catch {
    return null; // No storage.
  }
};
export const insisted = (): boolean => /^(on|low)$/.test(asked() ?? "");
function graphics(): boolean {
  if (chip !== null) return chip;
  if (insisted()) return (chip = true);
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) return (chip = false);
  const about = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(about ? about.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return (chip = !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(name));
}

/** Whether to fetch the 3D at all: not on data saver, not on a machine that will struggle. */
export function welcome(): boolean {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number };
  return !nav.connection?.saveData && !(nav.deviceMemory && nav.deviceMemory <= 2) && graphics();
}
