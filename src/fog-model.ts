import { distToSegment, type Segment } from './geometry';

/** Shared with the shader, so the CPU's idea of the fog matches the picture. */
export const MAX_DENSITY = 1.4;
/** Density lost per second. */
export const EVAPORATION = 0.02;
export const BREATH_RATE = 1.5;

export interface Breath { x: number; y: number; radius: number; amount: number }

/**
 * A coarse CPU copy of the fog. The GPU holds the detailed version, but reading it
 * back would stall the frame, and drips only need a rough idea of where water is.
 */
export class FogGrid {
  readonly rows = 48;
  cols = 0;
  cells = new Float32Array(0);

  constructor(aspect: number) { this.resize(aspect); }

  resize(aspect: number) {
    const cols = Math.max(1, Math.ceil(this.rows * aspect));
    if (cols === this.cols) return;
    const next = new Float32Array(cols * this.rows);
    for (let r = 0; r < this.rows && this.cols; r++) {
      for (let c = 0; c < cols; c++) {
        const old = Math.min(this.cols - 1, Math.floor((c * this.cols) / cols));
        next[r * cols + c] = this.cells[r * this.cols + old];
      }
    }
    this.cols = cols;
    this.cells = next;
  }

  fill(density: number) { this.cells.fill(density); }

  evaporate(amount: number) {
    for (let i = 0; i < this.cells.length; i++) this.cells[i] = Math.max(0, this.cells[i] - amount);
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

  private each(fn: (x: number, y: number, i: number) => void) {
    for (let i = 0; i < this.cells.length; i++) {
      fn(((i % this.cols) + 0.5) / this.rows, (Math.floor(i / this.cols) + 0.5) / this.rows, i);
    }
  }
}
