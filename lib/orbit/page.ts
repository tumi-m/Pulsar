/** What a page needs to know before it loads any 3D. Nothing here imports three. */
import type { Release } from "@/lib/types";
import type { SkyColours } from "./index";
import type { Drifter } from "./things";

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
/** Asked for by hand, however slowly it goes: localStorage pulsar_3d = "on". */
export const insisted = (): boolean => {
  try {
    return localStorage.getItem("pulsar_3d") === "on";
  } catch {
    return false; // No storage.
  }
};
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

/** Loudness of what is playing, 0 to 1. */
export function loudness(a: AnalyserNode | null, buf: { current: Uint8Array<ArrayBuffer> | null }): number {
  if (!a) return 0;
  if (!buf.current || buf.current.length !== a.fftSize) buf.current = new Uint8Array(a.fftSize);
  a.getByteTimeDomainData(buf.current);
  let sum = 0;
  for (let i = 0; i < buf.current.length; i += 4) sum += ((buf.current[i] - 128) / 128) ** 2;
  return Math.min(1, Math.sqrt(sum / (buf.current.length / 4)) * 2.6);
}
