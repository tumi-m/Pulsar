/**
 * How often a live scene is drawn, and how finely. Every scene on the site is
 * paced by one of these, so that all of them give way in the same manner.
 *
 * It only ever gives ground. A phone that has just been let off some work looks
 * as if it could do more, and one that goes back and forth between the two is
 * the stutter this is here to prevent.
 */
export type Verdict = "fine" | "fewer" | "beaten";

/** A hand on it, or something that has to keep up with one. */
export const EVERY = 0;
/** Thirty a second: between two frames of a sixty-a-second screen, so neither is missed. */
export const THIRTY = 30;

/** How many frames are looked at before anything is decided. */
const LOOK = 30;

export class Pace {
  private last = 0;
  private late = 0;
  private awful = 0;
  private seen = 0;
  private step = 0;

  /** `steps`: pixels for each of the page's own, finest first. */
  constructor(private readonly steps: readonly number[]) {}

  get dpr(): number {
    return this.steps[this.step];
  }

  /** It is starting again after a rest, and the rest wasn't slowness. */
  rest() {
    this.last = 0;
  }

  /** Is it time for another, with `gap` ms between them? Gives how long the last one lasted, or 0 for not yet. */
  due(now: number, gap: number): number {
    if (this.last && now - this.last < gap) return 0;
    const took = this.last ? now - this.last : 16;
    if (this.last) {
      // What it would have been, had nothing been in its way.
      const fair = gap ? gap + 3.4 : 16.7;
      if (took > fair * 1.45) this.late++;
      if (took > Math.max(55, fair * 1.9)) this.awful++;
      this.seen++;
    }
    this.last = now;
    return Math.max(took, 0.1);
  }

  /** What to do about it. "fewer" has already moved `dpr` down. */
  verdict(): Verdict {
    if (this.seen < LOOK) return "fine";
    const [late, awful] = [this.late / this.seen, this.awful / this.seen];
    this.late = this.awful = this.seen = 0;
    if (late <= 0.5) return "fine";
    if (this.step < this.steps.length - 1) {
      this.step++;
      return "fewer";
    }
    return awful > 0.6 ? "beaten" : "fine";
  }
}

/** From the finest worth having down to the coarsest worth looking at. */
export function steps(finest: number, coarsest: number): number[] {
  const all = [2, 1.5, 1.25, 1, 0.75].filter((d) => d < finest && d >= coarsest);
  return [finest, ...all];
}
