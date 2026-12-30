import type { FogGrid } from './fog-model';
import type { Point, Segment } from './geometry';

export const MAX_DRIPS = 24;
/** Wiped water (density x area) that has to gather before a drop can form. */
const WATER_PER_DRIP = 0.015;

export interface Drip {
  x: number; y: number; r: number;
  water: number; speed: number; delay: number; seed: number;
  /** How fast the drop drains per unit travelled. */
  drain: number;
}

/** Water pushed aside by the pen gathers, then runs down the glass. */
export class Drips {
  list: Drip[] = [];
  private gathered = 0;

  constructor(private random: () => number = Math.random) {}

  collect(at: Point, water: number) {
    this.gathered += water;
    if (this.gathered < WATER_PER_DRIP || this.list.length >= MAX_DRIPS) return;
    this.gathered = 0;
    const water0 = 0.35 + 0.65 * this.random();
    this.list.push({
      x: at.x + (this.random() - 0.5) * 0.02,
      y: at.y + 0.014,
      r: radius(water0),
      water: water0,
      speed: 0,
      delay: 0.5 + 1.6 * this.random(),
      seed: this.random() * 100,
      drain: 2.6,
    });
  }

  /** Raindrops landing at `perSecond`. They reach further than wiped water. */
  rain(perSecond: number, dt: number, aspect: number) {
    if (this.random() >= perSecond * dt || this.list.length >= MAX_DRIPS / 2) return;
    const water = 0.4 + 0.6 * this.random();
    this.list.push({
      x: this.random() * aspect,
      y: this.random() * 0.45 - 0.03,
      r: radius(water),
      water,
      speed: 0,
      delay: 0,
      seed: this.random() * 100,
      drain: 0.9,
    });
  }

  update(dt: number, fog: FogGrid): Segment[] {
    const trails: Segment[] = [];
    for (const d of this.list) {
      if ((d.delay -= dt) > 0) continue;
      // Drops stick and slip: they creep, hesitate, then run.
      const slip = 0.5 + 0.5 * Math.sin(d.seed + d.y * 38) * Math.sin(d.seed * 1.7 + d.y * 17);
      const target = 0.02 + 0.3 * d.water * slip * slip;
      d.speed += (target - d.speed) * (1 - Math.exp(-dt / 0.12));
      const x0 = d.x;
      const y0 = d.y;
      d.y += d.speed * dt;
      d.x += Math.sin(d.seed + d.y * 24) * 0.05 * d.speed * dt;
      const trail = { x0, y0, x1: d.x, y1: d.y, r: d.r * 0.75 };
      // Wet glass feeds the drop; the trail it leaves behind drains it.
      d.water = Math.min(1, d.water + fog.wipe(trail) * 14 - (d.y - y0) * d.drain - 0.02 * dt);
      d.r = radius(d.water);
      trails.push(trail);
    }
    this.list = this.list.filter((d) => d.water > 0 && d.y < 1.03);
    return trails;
  }

  /** The glass got wider or narrower around its middle. */
  shift(by: number) { for (const d of this.list) d.x += by; }

  clear() { this.list = []; this.gathered = 0; }
}

const radius = (water: number) => 0.003 + 0.0065 * Math.sqrt(Math.max(0, water));
