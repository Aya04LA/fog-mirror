import { clamp, distToSegment, type Segment } from './geometry';

/** Shared with the shader, so the CPU's idea of the fog matches the picture. */
export const MAX_DENSITY = 1.4;
/** Density lost per second. */
export const EVAPORATION = 0.02;
export const BREATH_RATE = 1.5;

/**
 * The fog is stored in half floats, whose steps are up to 1/1024 at these densities. At 60 Hz
 * a frame evaporates less than half a step, which rounds back to no change at all, so dense
 * fog would never clear. Saving small amounts up and spending them in steps the format can
 * hold exactly makes every refresh rate behave the same.
 */
export class Steps {
  private saved = 0;

  take(amount: number): number {
    this.saved += amount;
    const step = Math.floor(this.saved * 256 + 1e-6) / 256;
    this.saved = Math.max(0, this.saved - step);
    return step;
  }
}

export interface Breath { x: number; y: number; radius: number; amount: number }

/**
 * A coarse CPU copy of the fog. The GPU holds the detailed version, but reading it
 * back would stall the frame, and drips only need a rough idea of where water is.
 */
export class FogGrid {
  readonly rows = 48;
  cols = 0;
  cells = new Float32Array(0);
  /** How thick frost may grow in each cell. */
  private ice = new Float32Array(0);

  constructor(aspect: number) { this.resize(aspect); }

  /** Keeps the middle in the middle, and continues the edges into any new space. */
  resize(aspect: number) {
    const cols = Math.max(1, Math.ceil(this.rows * aspect));
    if (cols === this.cols) return;
    const next = new Float32Array(cols * this.rows);
    const shift = Math.round((cols - this.cols) / 2);
    for (let r = 0; r < this.rows && this.cols; r++) {
      for (let c = 0; c < cols; c++) {
        const old = clamp(c - shift, 0, this.cols - 1);
        next[r * cols + c] = this.cells[r * this.cols + old];
      }
    }
    this.cols = cols;
    this.cells = next;
    this.ice = new Float32Array(cols * this.rows);
    this.each((x, y, i) => { this.ice[i] = iceLimit(x, y, aspect); });
  }

  fill(density: number) { this.cells.fill(density); }

  evaporate(amount: number) {
    for (let i = 0; i < this.cells.length; i++) this.cells[i] = Math.max(0, this.cells[i] - amount);
  }

  /** Frost growing in from the frame. */
  creep(amount: number) {
    if (amount <= 0) return;
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i] = Math.max(this.cells[i], Math.min(this.ice[i], this.cells[i] + amount));
    }
  }

  breathe(b: Breath) {
    this.each((x, y, i) => {
      const d2 = ((x - b.x) ** 2 + (y - b.y) ** 2) / (b.radius * b.radius);
      this.cells[i] = Math.min(MAX_DENSITY, this.cells[i] + b.amount * Math.exp(-d2));
    });
  }

  /** Clears fog under the brush and returns the water collected (density x area). */
  wipe(s: Segment): number {
    const cell = 1 / this.rows;
    const reach = s.r + cell / 2;
    const c0 = Math.max(0, Math.floor((Math.min(s.x0, s.x1) - reach) / cell));
    const c1 = Math.min(this.cols - 1, Math.floor((Math.max(s.x0, s.x1) + reach) / cell));
    const r0 = Math.max(0, Math.floor((Math.min(s.y0, s.y1) - reach) / cell));
    const r1 = Math.min(this.rows - 1, Math.floor((Math.max(s.y0, s.y1) + reach) / cell));
    let water = 0;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        if (distToSegment((c + 0.5) * cell, (r + 0.5) * cell, s) > reach) continue;
        const i = r * this.cols + c;
        water += this.cells[i] * cell * cell;
        this.cells[i] = 0;
      }
    }
    return water;
  }

  /** Density at a point. */
  at(x: number, y: number): number {
    const c = Math.floor(x * this.rows);
    const r = Math.floor(y * this.rows);
    return c >= 0 && c < this.cols && r >= 0 && r < this.rows ? this.cells[r * this.cols + c] : 0;
  }

  /** Fraction of the glass that is visibly fogged. */
  coverage(): number {
    let n = 0;
    for (const v of this.cells) if (v > 0.25) n++;
    return n / this.cells.length;
  }

  /** Whether a box is (nearly) all fogged, so whatever is written there can be read. */
  covers(x0: number, y0: number, x1: number, y1: number): boolean {
    let n = 0;
    let fogged = 0;
    this.each((x, y, i) => {
      if (x < x0 || x > x1 || y < y0 || y > y1) return;
      n++;
      if (this.cells[i] > 0.4) fogged++;
    });
    return n > 0 && fogged >= n * 0.92;
  }

  private each(fn: (x: number, y: number, i: number) => void) {
    for (let i = 0; i < this.cells.length; i++) {
      fn(((i % this.cols) + 0.5) / this.rows, (Math.floor(i / this.cols) + 0.5) / this.rows, i);
    }
  }
}

// The same noise as in shaders.ts, so frost is where the CPU thinks it is.
const fract = (v: number) => v - Math.floor(v);
function hash(x: number, y: number): number {
  let a = fract(x * 0.1031);
  let b = fract(y * 0.1031);
  let c = a;
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d; b += d; c += d;
  return fract((a + b) * c);
}
function noise(x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const ease = (f: number) => f * f * (3 - 2 * f);
  const u = ease(x - i);
  const v = ease(y - j);
  const top = hash(i, j) * (1 - u) + hash(i + 1, j) * u;
  const bottom = hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u;
  return top * (1 - v) + bottom * v;
}
/** How thick frost gets at a point: see `ice` in the shader. */
export function iceLimit(x: number, y: number, aspect: number): number {
  const sx = Math.max(Math.min(x, aspect - x), 0.001);
  const sy = Math.max(Math.min(y, 1 - y), 0.001);
  const edge = (sx ** -2 + sy ** -2) ** -0.5;
  const lobes = noise(x * 4 + 3, y * 4 + 3);
  const reach = 0.03 + 0.22 * lobes * lobes + 0.1 * noise(x * 13, y * 13) + 0.05 * noise(x * 41, y * 41);
  const t = clamp((edge - reach) / (reach * 0.3 - reach), 0, 1);
  return 1.1 * t * t * (3 - 2 * t);
}
