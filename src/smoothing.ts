import { dist, type Point, type Segment } from './geometry';

/**
 * One Euro filter (Casiez et al. 2012): smooths hard when the hand is still, so
 * the pen doesn't jitter, and barely at all when it moves fast, so it doesn't lag.
 */
export class OneEuro {
  private value: number | null = null;
  private slope = 0;

  constructor(private minCutoff = 1.6, private beta = 9, private slopeCutoff = 1) {}

  next(raw: number, dt: number): number {
    if (this.value === null || dt <= 0) return (this.value ??= raw);
    const alpha = (cutoff: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
    this.slope += alpha(this.slopeCutoff) * ((raw - this.value) / dt - this.slope);
    this.value += alpha(this.minCutoff + this.beta * Math.abs(this.slope)) * (raw - this.value);
    return this.value;
  }

  reset() { this.value = null; this.slope = 0; }
}

/**
 * One Euro for a pen: both axes share one cutoff, set by the pen's speed. Filtering x
 * and y separately delays whichever moves slower, which bends diagonals and curves.
 */
export class PenFilter {
  private at: Point | null = null;
  private raw: Point = { x: 0, y: 0 };
  private velocity: Point = { x: 0, y: 0 };

  constructor(private minCutoff = 1.6, private beta = 9, private slopeCutoff = 3) {}

  next(raw: Point, dt: number): Point {
    if (!this.at || dt <= 0) {
      this.raw = raw;
      return (this.at ??= raw);
    }
    const alpha = (cutoff: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
    const v = alpha(this.slopeCutoff);
    this.velocity = {
      x: this.velocity.x + v * ((raw.x - this.raw.x) / dt - this.velocity.x),
      y: this.velocity.y + v * ((raw.y - this.raw.y) / dt - this.velocity.y),
    };
    this.raw = raw;
    const a = alpha(this.minCutoff + this.beta * Math.hypot(this.velocity.x, this.velocity.y));
    this.at = { x: this.at.x + a * (raw.x - this.at.x), y: this.at.y + a * (raw.y - this.at.y) };
    return this.at;
  }

  /** True if the hand could not have moved there: the tracker lost it and found it elsewhere. */
  jumped(raw: Point, limit = 0.3) { return this.at !== null && dist(raw, this.at) > limit; }

  reset() { this.at = null; this.velocity = { x: 0, y: 0 }; }
}

/**
 * Turns ~30 Hz pen samples into a smooth curve: each new sample emits a quadratic
 * Bezier between midpoints, with the previous sample as the control point.
 */
export class Stroke {
  private last: Point | null = null;
  private mid: Point | null = null;

  constructor(public radius: number, private steps = 6) {}

  get active() { return this.last !== null; }

  add(p: Point): Segment[] {
    if (!this.last || !this.mid) {
      this.last = this.mid = p;
      return [this.segment(p, p)];
    }
    const control = this.last;
    const from = this.mid;
    const to = { x: (control.x + p.x) / 2, y: (control.y + p.y) / 2 };
    const out: Segment[] = [];
    let prev = from;
    for (let i = 1; i <= this.steps; i++) {
      const t = i / this.steps;
      const a = (1 - t) * (1 - t);
      const b = 2 * t * (1 - t);
      const c = t * t;
      const q = { x: a * from.x + b * control.x + c * to.x, y: a * from.y + b * control.y + c * to.y };
      out.push(this.segment(prev, q));
      prev = q;
    }
    this.last = p;
    this.mid = to;
    return out;
  }

  /** Finish the half-sample that midpoint smoothing holds back. */
  end(): Segment[] {
    const out = this.last && this.mid ? [this.segment(this.mid, this.last)] : [];
    this.last = this.mid = null;
    return out;
  }

  private segment(a: Point, b: Point): Segment {
    return { x0: a.x, y0: a.y, x1: b.x, y1: b.y, r: this.radius };
  }
}
