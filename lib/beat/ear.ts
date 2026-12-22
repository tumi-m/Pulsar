/**
 * What the music is doing at this very moment, for anything that moves to it.
 *
 * The player says what is on and how far in it is; the song's score
 * (lib/beat/score.ts) says what happens there. So a phone, where the sound can't
 * be tapped as it plays, moves to the same beats as a desk; and because the score
 * is known ahead, a thing that takes a moment to swing can be set off a moment
 * early and be at the top of its swing when the drum lands.
 */
import { BANDS, STEP, type Hit, type Score } from "./analyse";
import { scoreOf } from "./score";

/** What the player knows about the sound coming out. */
export interface Sound {
  /** The file, when it is one that can be read. A connected service's isn't. */
  url: string | null;
  /** Seconds in. */
  at: number;
  /** It is really sounding: not paused, not waiting for data. */
  running: boolean;
  /** Seconds between the player's clock and the speakers. */
  lag: number;
  analyser?: AnalyserNode | null;
}

export interface Moment {
  running: boolean;
  /** Measured from this song, rather than nothing being known about it. */
  known: boolean;
  /** Seconds into the sound that is leaving the speakers now. */
  at: number;
  level: number;
  bass: number;
  mid: number;
  high: number;
  /** How hard a kick has just landed; 0 on every other frame. */
  kick: number;
  snap: number;
  /** A beat has just fallen: which of the bar's four it is, or -1. */
  beat: number;
  /** 0 to 1 from this beat to the next, and through the bar. 0 when there is no pulse. */
  phase: number;
  bar: number;
  bpm: number;
  bands: Uint8Array | null;
}

const lerp = (v: Float32Array, i: number) => {
  const a = Math.max(0, Math.min(v.length - 1, Math.floor(i)));
  const b = Math.min(v.length - 1, a + 1);
  return v[a] + (v[b] - v[a]) * Math.max(0, Math.min(1, i - a));
};
/** The first of them after `t`. */
export function after(list: readonly { t: number }[], t: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (list[m].t <= t) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** How sure of the pulse before things move to it. */
const SURE = 0.25;

export class Ear {
  /** One object, written over each time: this is read every frame. */
  readonly now: Moment = { running: false, known: false, at: 0, level: 0, bass: 0, mid: 0, high: 0, kick: 0, snap: 0, beat: -1, phase: 0, bar: 0, bpm: 0, bands: null };
  private url: string | null = null;
  private clock = 0;
  private was = 0;
  private beats: { t: number }[] = [];
  private score: Score | null = null;
  private buf: Uint8Array<ArrayBuffer> | null = null;
  private strip = new Uint8Array(BANDS);

  /**
   * `lead` is how far ahead to listen for hits, in seconds: about how long
   * whatever they knock takes to swing, plus a frame for the screen.
   */
  constructor(private lead = 0.05) {}

  read(sound: Sound | null, dt: number): Moment {
    const m = this.now;
    m.kick = m.snap = 0;
    m.beat = -1;
    if (!sound || !sound.running) {
      m.running = false;
      // It rings on for a moment; it doesn't cut out.
      const fall = Math.exp(-dt * 6);
      m.level *= fall;
      m.bass *= fall;
      m.mid *= fall;
      m.high *= fall;
      if (sound) this.clock = this.was = sound.at;
      return m;
    }
    const at = Math.max(0, sound.at - sound.lag);
    // The player's clock moves in steps on some browsers. Run our own, and lean
    // it towards theirs; if they have parted, somebody has moved the needle.
    this.clock += dt;
    const off = at - this.clock;
    const jumped = Math.abs(off) > 0.12 || sound.url !== this.url || !m.running;
    if (jumped) {
      this.clock = at;
      this.was = at + this.lead;
    } else this.clock += off * Math.min(1, dt * 5);
    m.running = true;
    m.at = this.clock;

    if (sound.url !== this.url || (sound.url && !this.score)) {
      this.url = sound.url;
      const s = scoreOf(sound.url);
      if (s !== this.score) {
        this.score = s;
        this.beats = s && s.sure >= SURE ? s.beats.map((t) => ({ t })) : [];
        this.was = this.clock + this.lead;
      }
    }
    const s = this.score;
    m.known = Boolean(s);
    if (!s) {
      this.live(sound.analyser ?? null, dt);
      return m;
    }
    this.say(s);
    return m;
  }

  /** The same, straight from a score at `at`, for when there is no player to ask. */
  recite(score: Score, at: number, dt: number): Moment {
    const m = this.now;
    m.kick = m.snap = 0;
    m.beat = -1;
    if (score !== this.score || at < this.clock || at > this.clock + dt * 2 + 0.05) this.was = at + this.lead - dt;
    if (score !== this.score) {
      this.score = score;
      this.url = null;
      this.beats = score.sure >= SURE ? score.beats.map((t) => ({ t })) : [];
    }
    this.clock = at;
    m.at = at;
    m.running = m.known = true;
    this.say(score);
    return m;
  }

  /** Reads the score where the clock is. */
  private say(s: Score) {
    const m = this.now;
    const i = this.clock / STEP;
    m.level = lerp(s.level, i);
    m.bass = lerp(s.bass, i);
    m.mid = lerp(s.mid, i);
    m.high = lerp(s.high, i);
    const f = Math.max(0, Math.min(s.frames - 1, Math.round(i))) * BANDS;
    m.bands = s.bands.subarray(f, f + BANDS);
    const to = this.clock + this.lead;
    m.kick = this.passed(s.kicks, to);
    m.snap = this.passed(s.snaps, to);
    if (this.beats.length > 1) {
      m.bpm = s.bpm;
      const k = after(this.beats, to) - 1;
      const a = this.beats[k]?.t ?? this.beats[0].t - 60 / s.bpm;
      const b = this.beats[k + 1]?.t ?? a + 60 / s.bpm;
      m.phase = Math.max(0, Math.min(1, (to - a) / Math.max(0.05, b - a)));
      const four = (((k - s.one) % 4) + 4) % 4;
      m.bar = (four + m.phase) / 4;
      if (a > this.was && a <= to) m.beat = four;
    } else m.bpm = m.phase = m.bar = 0;
    this.was = Math.max(this.was, to);
  }

  /** The hardest of them since last time. */
  private passed(list: readonly Hit[], to: number): number {
    let top = 0;
    for (let i = after(list, this.was); i < list.length && list[i].t <= to; i++) top = Math.max(top, list[i].strength);
    return top;
  }

  /** Until the score is ready, a desk can listen as it plays; a phone waits. */
  private live(a: AnalyserNode | null, dt: number) {
    const m = this.now;
    m.bpm = m.phase = m.bar = 0;
    m.bands = null;
    if (!a) {
      const fall = Math.exp(-dt * 6);
      m.level *= fall;
      m.bass *= fall;
      m.mid *= fall;
      m.high *= fall;
      return;
    }
    if (!this.buf || this.buf.length !== a.frequencyBinCount) this.buf = new Uint8Array(a.frequencyBinCount);
    a.getByteFrequencyData(this.buf);
    const n = this.buf.length;
    const hz = a.context.sampleRate / 2 / n;
    const part = (from: number, to: number) => {
      let sum = 0;
      const lo = Math.max(1, Math.floor(from / hz));
      const hi = Math.max(lo + 1, Math.min(n, Math.ceil(to / hz)));
      for (let k = lo; k < hi; k++) sum += this.buf![k];
      return sum / (hi - lo) / 255;
    };
    for (let b = 0; b < BANDS; b++) this.strip[b] = 255 * part(35 * (10000 / 35) ** (b / BANDS), 35 * (10000 / 35) ** ((b + 1) / BANDS));
    m.bands = this.strip;
    const was = m.bass;
    m.bass = part(35, 160);
    m.mid = part(160, 2200) * 1.3;
    m.high = part(2200, 10000) * 1.8;
    m.level = Math.min(1, (m.bass + m.mid + m.high) / 2.4);
    if (m.bass - was > 0.14) m.kick = Math.min(1, (m.bass - was) * 3);
  }
}
