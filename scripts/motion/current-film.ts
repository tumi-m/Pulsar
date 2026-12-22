import type { View } from "@/lib/room/kit";

/**
 * The electrons' film: one unbroken move, round once in 24 seconds. The player
 * opens; down to the battery, up with the current through the switches, the
 * numbers and the core, out of the speaker with the music; and it shuts.
 */
type Stop = { t: number; at: [number, number, number]; yaw: number; pitch: number; high: number; wide: number; sharp: [number, number, number]; soft: number };
const SHUT: Omit<Stop, "t"> = { at: [0.1, 0.25, 0], yaw: 0.5, pitch: 0.5, high: 2.7, wide: 3.3, sharp: [0.4, 0.6, 1.2], soft: 0.0028 };
const OPEN: Omit<Stop, "t"> = { at: [0.1, 0.32, 0], yaw: 0.5, pitch: 0.2, high: 5.4, wide: 3.45, sharp: [0.4, 0.6, 1.2], soft: 0.0028 };
const STOPS: Stop[] = [
  { t: 0, ...SHUT },
  { t: 0.9, ...SHUT },
  { t: 2.9, ...OPEN },
  { t: 5.3, at: [1.28, -3.62, 0.7], yaw: 0.36, pitch: 0.27, high: 1.02, wide: 0.84, sharp: [1.6, -3.4, 0.8], soft: 0.004 },
  { t: 7.8, at: [0.05, -2.02, 0], yaw: 0.4, pitch: 0.42, high: 1.5, wide: 1.2, sharp: [0, -1.7, 0.6], soft: 0.0045 },
  { t: 9.9, at: [0, -1.0, 0], yaw: 0.2, pitch: 0.42, high: 1.4, wide: 1.12, sharp: [0, -0.74, 0.5], soft: 0.004 },
  { t: 11.9, at: [0, -0.26, 0], yaw: 0.02, pitch: 0.36, high: 1.2, wide: 0.96, sharp: [0, 0.2, 0.3], soft: 0.004 },
  { t: 14, at: [0, 0.94, 0], yaw: -0.16, pitch: 0.2, high: 1.36, wide: 1.08, sharp: [0, 1.1, 0.4], soft: 0.004 },
  { t: 16.7, at: [0.12, 3.1, 0], yaw: 0.04, pitch: 0.3, high: 2.9, wide: 2.56, sharp: [0, 3.2, 0.8], soft: 0.0036 },
  { t: 18.7, at: [0.05, 2.6, 0], yaw: 0.26, pitch: 0.22, high: 3.5, wide: 2.95, sharp: [0, 3, 1], soft: 0.0032 },
  { t: 21, ...OPEN },
  { t: 23.2, ...SHUT },
  { t: 24, ...SHUT },
];

const read = (s: Stop) => [...s.at, s.yaw, s.pitch, Math.log(s.high), Math.log(s.wide), ...s.sharp, s.soft];

/** Where the camera is at `t`. It slows for each stop and never quite stops: a curve through them, not a line between. */
export function shot(t: number, base: View): View {
  const n = STOPS.length - 1;
  let i = 0;
  while (i < n - 1 && t >= STOPS[i + 1].t) i++;
  const p = [Math.max(0, i - 1), i, i + 1, Math.min(n, i + 2)].map((k) => STOPS[k]);
  const v = p.map(read);
  const h = p[2].t - p[1].t;
  const u = Math.min(1, Math.max(0, (t - p[1].t) / h));
  const out = v[1].map((_, k) => {
    // Monotone: it never swings past a stop to get to the next (Fritsch and Carlson).
    const d = [0, 1, 2].map((j) => (v[j + 1][k] - v[j][k]) / Math.max(1e-6, p[j + 1].t - p[j].t));
    const m = (a: number, b: number) => (a * b <= 0 ? 0 : (2 * a * b) / (a + b));
    const [m0, m1] = [m(d[0], d[1]), m(d[1], d[2])];
    const [u2, u3] = [u * u, u * u * u];
    return (2 * u3 - 3 * u2 + 1) * v[1][k] + (u3 - 2 * u2 + u) * h * m0 + (3 * u2 - 2 * u3) * v[2][k] + (u3 - u2) * h * m1;
  });
  return { ...base, at: [out[0], out[1], out[2]], yaw: out[3], pitch: out[4], high: Math.exp(out[5]), wide: Math.exp(out[6]), lens: { on: [out[7], out[8], out[9]], wide: out[10] } };
}

/** How many times to open the shutter for the frame at `t`, `h` pixels high: enough that what moves is a blur and not a row of copies. */
export function opened(t: number, h: number, least: number): number {
  const base = { at: [0, 0, 0], yaw: 0, pitch: 0, high: 1, wide: 1 } as unknown as View;
  const [a, b] = [shot(t, base), shot(Math.min(24, t + 1 / 30), base)];
  const slid = Math.hypot(...a.at.map((n, i) => n - b.at[i])) / a.high + Math.hypot(a.yaw - b.yaw, a.pitch - b.pitch) * 0.9 + Math.abs(Math.log(a.high / b.high)) * 0.8;
  // The player opening and shutting, which the camera knows nothing of.
  const lid = (t > 0.9 && t < 2.7) || (t > 21.6 && t < 23.1) ? 22 : 0;
  return Math.min(10, Math.max(least, Math.ceil(((slid * h) / 2 + lid) / 3)));
}

/** What is being looked at, for as long as it is. */
const SAID: [from: number, to: number, name: string, says: string][] = [
  [4.2, 6.4, "Electrons", "leave the battery"],
  [6.9, 8.8, "Switches", "open and shut as they pass"],
  [9.1, 10.9, "Numbers", "are what the switches spell"],
  [11.2, 12.8, "Sound", "is what the numbers draw"],
  [13.2, 15.1, "Core", "where it all adds up"],
  [15.7, 19.6, "Music", "is what gets out"],
];

/** The board's own name would lie under "Switches". It comes off and goes back on while the camera can't see it. */
export function dress(act: { printed: (on: boolean) => void }, t: number) {
  act.printed(t < 5.5 || t > 9.8);
}

export function caption(ink: OffscreenCanvasRenderingContext2D, w: number, h: number, t: number) {
  for (const [from, to, name, says] of SAID) {
    const on = Math.min(1, Math.max(0, (t - from) / 0.5)) * Math.min(1, Math.max(0, (to - t) / 0.4));
    if (on <= 0) continue;
    const ease = on * on * (3 - 2 * on);
    const u = w / 1080;
    ink.save();
    const dark = ink.createLinearGradient(0, h - 480 * u, 0, h);
    dark.addColorStop(0, "rgba(16,11,36,0)");
    dark.addColorStop(0.55, "rgba(16,11,36,0.6)");
    dark.addColorStop(1, "rgba(16,11,36,0.9)");
    ink.globalAlpha = ease;
    ink.fillStyle = dark;
    ink.fillRect(0, h - 480 * u, w, 480 * u);
    ink.fillStyle = "#fff1e2";
    ink.textBaseline = "alphabetic";
    const rise = (1 - Math.min(1, Math.max(0, (t - from) / 0.7))) ** 3 * 18 * u;
    ink.font = `300 ${84 * u}px Wide`;
    ink.letterSpacing = `${-2.2 * u}px`;
    ink.fillText(name, 68 * u, h - 128 * u + rise);
    ink.font = `500 ${31 * u}px Archivo`;
    ink.letterSpacing = "0px";
    ink.fillText(says, 71 * u, h - 76 * u + rise);
    ink.restore();
  }
}
