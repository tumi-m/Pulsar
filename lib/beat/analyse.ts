/**
 * Where the beats are in a piece of audio, worked out from the sound itself.
 *
 * Pure arithmetic on samples, so it is the same on a phone as on a desk and can
 * be tested against music whose beats are known. lib/beat/score.ts fetches and
 * decodes; lib/beat/ear.ts looks the result up as the song plays.
 *
 * It follows the usual route: a spectrum every 11.6 ms; how much each part of it
 * has just risen (flux), which peaks where something is struck; the spacing at
 * which those peaks repeat (tempo); and the run of beats that best fits both
 * (Ellis, "Beat Tracking by Dynamic Programming", 2007).
 */

/** What the audio is resampled to before it gets here. */
export const RATE = 22050;
const SIZE = 1024;
const HOP = 256;
/** Seconds between frames. */
export const STEP = HOP / RATE;
export const BANDS = 24;

export interface Hit {
  /** Seconds from the start. */
  t: number;
  /** 0 to 1, against the hardest in this piece. */
  strength: number;
}

export interface Score {
  duration: number;
  frames: number;
  /** One value a frame, each 0 to 1 against this piece's own loudest moments. */
  level: Float32Array;
  bass: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  /** BANDS values a frame, low to high, 0 to 255. */
  bands: Uint8Array;
  /** Something low being struck: a kick, a bass note. */
  kicks: Hit[];
  /** Something bright being struck: a snare, a hat, a pluck. */
  snaps: Hit[];
  /** The pulse you would tap, or none if there isn't one. */
  beats: number[];
  /** Which of `beats` starts a bar of four, as an offset. */
  one: number;
  bpm: number;
  /** How sure of the pulse, 0 to 1. */
  sure: number;
}

/** In-place radix-2 FFT. Two real frames go through at once, as real and imaginary. */
function fft(re: Float32Array, im: Float32Array, cos: Float32Array, sin: Float32Array, rev: Uint16Array) {
  const n = re.length;
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < half; k++) {
        const c = cos[k * step];
        const s = sin[k * step];
        const a = i + k;
        const b = a + half;
        const tr = re[b] * c - im[b] * s;
        const ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
  }
}

/** The value a share `q` of them are under. */
function quantile(v: Float32Array, q: number): number {
  if (!v.length) return 0;
  const s = Float32Array.from(v).sort();
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

/** Scaled so its loud moments reach 1; silence stays silence. */
function normal(v: Float32Array, q = 0.98): Float32Array {
  const top = Math.max(quantile(v, q), 1e-6);
  for (let i = 0; i < v.length; i++) v[i] = Math.min(1, v[i] / top);
  return v;
}

/** Moving average, `w` each side. */
function around(v: Float32Array, w: number): Float32Array {
  const out = new Float32Array(v.length);
  let sum = 0;
  let from = 0;
  let to = 0;
  for (let i = 0; i < v.length; i++) {
    while (to < v.length && to <= i + w) sum += v[to++];
    while (from < i - w) sum -= v[from++];
    out[i] = sum / (to - from);
  }
  return out;
}

/** Peaks that stand clear of what is round them. */
function hits(flux: Float32Array, gap: number, over: number): Hit[] {
  const mean = around(flux, 40);
  const top = Math.max(quantile(flux, 0.995), 1e-6);
  const out: { i: number; t: number; strength: number }[] = [];
  for (let i = 2; i < flux.length - 2; i++) {
    const v = flux[i];
    if (v < flux[i - 1] || v <= flux[i + 1] || v < flux[i - 2] || v < flux[i + 2]) continue;
    if (v < mean[i] * over + top * 0.05) continue;
    const last = out[out.length - 1];
    if (last && i - last.i < gap) {
      if (flux[last.i] >= v) continue;
      out.pop();
    }
    out.push({ i, t: timeOf(peakAt(flux, i)), strength: Math.min(1, Math.sqrt(v / top)) });
  }
  return out.map(({ t, strength }) => ({ t: Math.max(0, t), strength }));
}

/** Between frames: the top of the curve through three points. */
function peakAt(v: Float32Array, i: number): number {
  const a = v[i - 1] ?? v[i];
  const b = v[i];
  const c = v[i + 1] ?? v[i];
  const d = a - 2 * b + c;
  return d < 0 ? i + Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / d)) : i;
}

/**
 * When a frame's flux peaks, how long ago was the thing struck? A frame looks
 * SIZE samples ahead, and flux is steepest as the sound comes into the thick of
 * the window: measured on clicks, a little before its middle.
 */
const AHEAD = (SIZE * 0.62) / RATE;
const timeOf = (frame: number) => frame * STEP + AHEAD;

/** One channel at RATE, from however many at whatever the browser decoded them to. */
export function mono(channels: readonly Float32Array[], rate: number): Float32Array {
  const out = new Float32Array(channels[0]?.length ?? 0);
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += ch[i] / channels.length;
  if (Math.abs(rate - RATE) < 1) return out;
  // An old browser that kept the file's own rate.
  const k = rate / RATE;
  return Float32Array.from({ length: Math.floor(out.length / k) }, (_, i) => out[Math.floor(i * k)]);
}

/** Lets go of the thread now and then: this is a tenth of a second on a phone. */
const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

export async function analyse(pcm: Float32Array): Promise<Score> {
  const frames = Math.max(0, Math.floor((pcm.length - SIZE) / HOP) + 1);
  const duration = pcm.length / RATE;
  const level = new Float32Array(frames);
  const bass = new Float32Array(frames);
  const mid = new Float32Array(frames);
  const high = new Float32Array(frames);
  const bands = new Uint8Array(frames * BANDS);
  const empty: Score = { duration, frames, level, bass, mid, high, bands, kicks: [], snaps: [], beats: [], one: 0, bpm: 0, sure: 0 };
  if (frames < 90) return empty;

  // ── Spectra ──────────────────────────────────────────────────
  const cos = new Float32Array(SIZE / 2);
  const sin = new Float32Array(SIZE / 2);
  for (let i = 0; i < SIZE / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / SIZE);
    sin[i] = -Math.sin((2 * Math.PI * i) / SIZE);
  }
  const bits = Math.log2(SIZE);
  const rev = new Uint16Array(SIZE);
  for (let i = 0; i < SIZE; i++) for (let b = 0; b < bits; b++) if (i & (1 << b)) rev[i] |= 1 << (bits - 1 - b);
  const hann = Float32Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  // Bands evenly spaced to the ear, 35 Hz to 10 kHz.
  const edge = Array.from({ length: BANDS + 1 }, (_, i) => 35 * (10000 / 35) ** (i / BANDS));
  const bin = edge.map((hz) => (hz * SIZE) / RATE);
  const lowBand = edge.findIndex((hz) => hz > 160) - 1;
  const highBand = edge.findIndex((hz) => hz > 2200) - 1;
  const loud = new Float32Array(frames * BANDS);
  const re = new Float32Array(SIZE);
  const im = new Float32Array(SIZE);

  const keep = (frame: number, power: (k: number) => number) => {
    const at = frame * BANDS;
    for (let b = 0; b < BANDS; b++) {
      const lo = Math.max(1, Math.floor(bin[b]));
      const hi = Math.max(lo + 1, Math.ceil(bin[b + 1]));
      let sum = 0;
      for (let k = lo; k < hi; k++) sum += power(k);
      loud[at + b] = Math.sqrt(sum / (hi - lo));
      const into = b < lowBand ? bass : b < highBand ? mid : high;
      into[frame] += sum;
      level[frame] += sum;
    }
  };
  for (let f = 0; f < frames; f += 2) {
    if (f % 256 === 0 && f) await breathe();
    const two = f + 1 < frames;
    for (let i = 0; i < SIZE; i++) {
      re[i] = pcm[f * HOP + i] * hann[i];
      im[i] = two ? pcm[(f + 1) * HOP + i] * hann[i] : 0;
    }
    fft(re, im, cos, sin, rev);
    keep(f, (k) => {
      const m = SIZE - k;
      return ((re[k] + re[m]) ** 2 + (im[k] - im[m]) ** 2) / 4;
    });
    if (two)
      keep(f + 1, (k) => {
        const m = SIZE - k;
        return ((im[k] + im[m]) ** 2 + (re[k] - re[m]) ** 2) / 4;
      });
  }
  await breathe();

  // ── What has just risen ──────────────────────────────────────
  // On a log scale, so a quiet hat counts as well as a loud kick, against the
  // loudest of the neighbouring bands two frames ago, so vibrato doesn't.
  let peak = 1e-6;
  for (let i = 0; i < loud.length; i++) if (loud[i] > peak) peak = loud[i];
  const log = new Float32Array(loud.length);
  for (let i = 0; i < loud.length; i++) log[i] = Math.log1p((loud[i] / peak) * 300);
  let lowPeak = 1e-6;
  for (let f = 0; f < frames; f++) for (let b = 0; b < lowBand; b++) lowPeak = Math.max(lowPeak, loud[f * BANDS + b]);
  const all = new Float32Array(frames);
  const low = new Float32Array(frames);
  const top = new Float32Array(frames);
  for (let f = 2; f < frames; f++)
    for (let b = 0; b < BANDS; b++) {
      const before = (f - 2) * BANDS + b;
      const was = Math.max(log[before], b ? log[before - 1] : 0, b < BANDS - 1 ? log[before + 1] : 0);
      const d = log[f * BANDS + b] - was;
      if (d <= 0) continue;
      all[f] += d;
      // A snare has a little of everything in it, so low down it is weight that counts.
      if (b < lowBand) low[f] += d * (loud[f * BANDS + b] / lowPeak);
      else if (b >= highBand - 2) top[f] += d;
    }

  for (const v of [level, bass, mid, high]) for (let i = 0; i < frames; i++) v[i] = Math.sqrt(v[i]);
  for (const v of [level, bass, mid, high]) normal(v);
  for (let b = 0; b < BANDS; b++) {
    const col = normal(Float32Array.from({ length: frames }, (_, f) => log[f * BANDS + b]), 0.99);
    for (let f = 0; f < frames; f++) bands[f * BANDS + b] = Math.round(col[f] * 255);
  }

  const kicks = hits(low, 9, 1.7);
  const snaps = hits(top, 7, 1.7);
  await breathe();
  return { ...empty, kicks, snaps, ...pulse(all, low) };
}

/** The beat: how far apart, then exactly where. */
function pulse(flux: Float32Array, low: Float32Array): Pick<Score, "beats" | "one" | "bpm" | "sure"> {
  const none = { beats: [], one: 0, bpm: 0, sure: 0 };
  const n = flux.length;
  const mean = around(flux, 34);
  const o = new Float32Array(n);
  let power = 0;
  for (let i = 0; i < n; i++) {
    o[i] = Math.max(0, flux[i] - mean[i]);
    power += o[i] * o[i];
  }
  if (power < 1e-6) return none;
  const rms = Math.sqrt(power / n);
  for (let i = 0; i < n; i++) o[i] = Math.min(4, o[i] / rms);
  // A little width, so beats a frame apart still agree.
  const s = Float32Array.from(o, (v, i) => 0.25 * (o[i - 1] ?? 0) + 0.5 * v + 0.25 * (o[i + 1] ?? 0));

  // How well it matches itself this much later. A pulse also matches two and
  // four beats on, which tells it from an echo.
  const from = Math.round(60 / 210 / STEP);
  const to = Math.round(60 / 48 / STEP);
  const ac = new Float32Array(to * 4 + 2);
  for (let lag = from; lag < ac.length && lag < n / 2; lag++) {
    let sum = 0;
    for (let i = lag; i < n; i++) sum += s[i] * s[i - lag];
    ac[lag] = sum / (n - lag);
  }
  let zero = 0;
  for (let i = 0; i < n; i++) zero += s[i] * s[i];
  zero /= n;
  let period = 0;
  let best = 0;
  const near = (lag: number) => Math.max(ac[lag] ?? 0, ac[lag - 1] ?? 0, ac[lag + 1] ?? 0);
  for (let lag = from; lag <= to; lag++) {
    // People tap at about two a second, given the choice.
    const lean = Math.exp(-0.5 * (Math.log2((lag * STEP) / 0.5) / 0.85) ** 2);
    const v = (ac[lag] + 0.5 * near(lag * 2) + 0.35 * near(lag * 4)) * lean;
    if (v > best) {
      best = v;
      period = lag;
    }
  }
  if (!period) return none;
  // Four beats on, a frame's error is a quarter of one.
  let fine = peakAt(ac, period);
  let far = period * 4;
  for (let k = -3; k <= 3; k++) if ((ac[period * 4 + k] ?? 0) > ac[far]) far = period * 4 + k;
  if (far > period * 4 - 3 && far < period * 4 + 3 && far < ac.length - 1) fine = peakAt(ac, far) / 4;

  // The run of beats that lands on the most, and strays from that spacing the least.
  const score = new Float32Array(n);
  const prev = new Int32Array(n).fill(-1);
  const a = Math.round(fine / 2);
  const b = Math.round(fine * 2);
  for (let i = 0; i < n; i++) {
    let top = 0;
    let who = -1;
    for (let k = a; k <= b && i - k >= 0; k++) {
      const v = score[i - k] - 90 * Math.log(k / fine) ** 2;
      if (v > top) {
        top = v;
        who = i - k;
      }
    }
    score[i] = s[i] + top;
    prev[i] = who;
  }
  let end = n - 1;
  for (let i = Math.max(0, n - b); i < n; i++) if (score[i] > score[end]) end = i;
  const at: number[] = [];
  for (let i = end; i >= 0; i = prev[i]) at.push(i);
  at.reverse();
  if (at.length < 8) return none;

  // Is it really there? What the beats land on, against what is anywhere.
  let on = 0;
  for (const i of at) on += Math.max(s[i], s[i - 1] ?? 0, s[i + 1] ?? 0);
  on /= at.length;
  const any = s.reduce((x, y) => x + y, 0) / n;
  // Peaks can be picked out of anything; only a pulse comes round again.
  const repeats = (near(period) - any * any) / Math.max(1e-9, zero - any * any);
  // A held note flickers a little too: something has to have been struck.
  const struck = Math.min(1, quantile(flux, 0.97) / 1.5);
  const sure = struck * Math.max(0, Math.min(1, (on / Math.max(any, 1e-6) - 1.6) / 2.4)) * Math.min(1, Math.max(0, repeats * 5 - 0.5));

  // Which of every four carries the most weight.
  const heavy = [0, 0, 0, 0];
  at.forEach((i, k) => (heavy[k % 4] += Math.max(low[i], low[i - 1] ?? 0, low[i + 1] ?? 0)));
  const one = heavy.indexOf(Math.max(...heavy));
  const beats = at.map((i) => timeOf(peakAt(s, i)));
  // Up to the edges: the pulse was there before anything was struck.
  const gap = fine * STEP;
  while (beats[0] - gap > 0.02) beats.unshift(beats[0] - gap);
  const added = beats.length - at.length;
  const last = n * STEP + SIZE / RATE;
  while (beats[beats.length - 1] + gap < last) beats.push(beats[beats.length - 1] + gap);
  return { beats, one: (one + added) % 4, bpm: 60 / gap, sure };
}
