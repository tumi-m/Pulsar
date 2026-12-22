/**
 * A weight on a spring. Solved exactly rather than stepped, so it does the same
 * at thirty frames a second as at a hundred and twenty and never blows up when
 * one is late.
 */
export class Spring {
  x = 0;
  v = 0;
  private w: number;

  /** `hz`: how many times a second it would swing. `damp`: 1 comes to rest without passing it, 0 never stops. */
  constructor(
    hz: number,
    private damp: number
  ) {
    this.w = hz * Math.PI * 2;
  }

  /** Knock it: `by` is how far it will then swing, about. */
  hit(by: number) {
    this.v += by * this.w;
  }

  /** `dt` seconds on, pulled towards `rest`. */
  step(dt: number, rest = 0): number {
    const { w } = this;
    const z = Math.min(0.999, this.damp);
    const x = this.x - rest;
    const e = Math.exp(-z * w * dt);
    const wd = w * Math.sqrt(1 - z * z);
    const c = Math.cos(wd * dt);
    const s = Math.sin(wd * dt);
    const k = (this.v + z * w * x) / wd;
    this.x = rest + e * (x * c + k * s);
    this.v = e * (this.v * c - ((x * w + z * this.v) * w * s) / wd);
    return this.x;
  }
}
