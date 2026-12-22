/**
 * What the room moves to when no song tells it: a slow breath, twenty-four
 * seconds round. With nothing on, it has a soft heartbeat, so the circuit still
 * runs. Next to a song nobody will let us hear (a connected service) it has
 * none: a beat that isn't the song's is worse than no beat.
 */
import { BANDS, STEP, type Score } from "@/lib/beat/analyse";
import { ROUND, TAU } from "./kit";

function make(heart: boolean): Score {
  const frames = Math.round(ROUND / STEP);
  const of = (f: (t: number) => number) => Float32Array.from({ length: frames }, (_, i) => f((i / frames) * ROUND));
  const turn = (t: number, times: number, by = 0) => 0.5 + 0.5 * Math.sin((TAU * t * times) / ROUND + by);
  const beat = 0.75;
  const thump = (t: number) => (heart ? Math.exp(-(t % (beat * 2)) * 5) : 0);
  const bass = of((t) => 0.2 + 0.22 * turn(t, 5) + 0.42 * thump(t));
  const mid = of((t) => 0.22 + 0.3 * turn(t, 7, 1.3) * turn(t, 2, 0.4));
  const high = of((t) => 0.1 + 0.26 * turn(t, 11, 2.1) * turn(t, 3, 4));
  const bands = new Uint8Array(frames * BANDS);
  for (let i = 0; i < frames; i++)
    for (let b = 0; b < BANDS; b++) {
      const t = (i / frames) * ROUND;
      const p = b / BANDS;
      bands[i * BANDS + b] = 255 * Math.min(1, (1 - p * 0.65) * (0.16 + 0.44 * turn(t, 3 + ((b * 5) % 9), b * 1.9) * turn(t, 1 + (b % 3), b) + (b < 5 ? 0.35 * thump(t) : 0)));
    }
  const kicks = heart ? Array.from({ length: ROUND / beat / 2 }, (_, i) => ({ t: i * beat * 2, strength: i % 4 ? 0.45 : 0.62 })) : [];
  const beats = heart ? Array.from({ length: ROUND / beat + 1 }, (_, i) => i * beat) : [];
  return { duration: ROUND, frames, level: of((t) => 0.24 + 0.16 * turn(t, 4, 0.8) + 0.2 * thump(t)), bass, mid, high, bands, kicks, snaps: [], beats, one: 0, bpm: heart ? 80 : 0, sure: heart ? 1 : 0 };
}
let a: Score | null = null;
let b: Score | null = null;
export const heartbeat = () => (a ??= make(true));
export const breath = () => (b ??= make(false));
