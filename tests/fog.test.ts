import { describe, expect, it } from 'vitest';
import { Drips, MAX_DRIPS } from '../src/drips';
import { FogGrid, MAX_DENSITY } from '../src/fog-model';

const line = { x0: 0.3, y0: 0.5, x1: 1.2, y1: 0.5, r: 0.03 };

describe('FogGrid', () => {
  it('breath is thickest at the mouth and never exceeds the cap', () => {
    const f = new FogGrid(1.5);
    for (let i = 0; i < 50; i++) f.breathe({ x: 0.75, y: 0.5, radius: 0.2, amount: 0.2 });
    const at = (x: number, y: number) => f.cells[Math.floor(y * f.rows) * f.cols + Math.floor(x * f.rows)];
    expect(at(0.75, 0.5)).toBeCloseTo(MAX_DENSITY);
    expect(at(0.02, 0.02)).toBeLessThan(0.1);
  });
  it('wiping collects water once', () => {
    const f = new FogGrid(1.5);
    f.fill(1);
    expect(f.wipe(line)).toBeGreaterThan(0.03);
    expect(f.wipe(line)).toBe(0);
  });
  it('evaporates to nothing and survives a resize', () => {
    const f = new FogGrid(1.5);
    f.fill(1);
    f.resize(0.6);
    expect(f.coverage()).toBe(1);
    f.evaporate(2);
    expect(f.coverage()).toBe(0);
  });
  it('tolerates strokes that leave the glass', () => {
    const f = new FogGrid(1);
    f.fill(1);
    expect(f.wipe({ x0: -2, y0: -2, x1: -1, y1: -1, r: 0.02 })).toBe(0);
  });
});

describe('Drips', () => {
  const setup = () => { const f = new FogGrid(1.5); f.fill(1); return { f, d: new Drips(() => 0.5) }; };

  it('wiping clear glass makes no drips', () => {
    const { d } = setup();
    for (let i = 0; i < 100; i++) d.collect({ x: 0.5, y: 0.5 }, 0);
    expect(d.list).toHaveLength(0);
  });
  it('run downward, then disappear', () => {
    const { f, d } = setup();
    d.collect({ x: 0.7, y: 0.3 }, 1);
    let lowest = 0;
    for (let t = 0; t < 60 && d.list.length; t += 1 / 60) {
      for (const s of d.update(1 / 60, f)) {
        expect(s.y1).toBeGreaterThanOrEqual(s.y0);
        lowest = Math.max(lowest, s.y1);
      }
    }
    expect(lowest).toBeGreaterThan(0.4);
    expect(d.list).toHaveLength(0);
  });
  it('are capped', () => {
    const { d } = setup();
    for (let i = 0; i < 100; i++) d.collect({ x: 0.5, y: 0.5 }, 1);
    expect(d.list).toHaveLength(MAX_DRIPS);
  });
});
