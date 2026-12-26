import { describe, expect, it } from 'vitest';
import { videoToGlass } from '../src/geometry';
import { LOST_GRACE_MS, PinchDetector, pinchRatio } from '../src/pinch';
import { OneEuro, Stroke } from '../src/smoothing';

describe('videoToGlass', () => {
  it('mirrors horizontally', () => {
    expect(videoToGlass({ x: 0.25, y: 0.5 }, 2, 2)).toEqual({ x: 1.5, y: 0.5 });
  });
  it('keeps the centre centred under any crop', () => {
    for (const glass of [0.5, 1, 2.4]) {
      const p = videoToGlass({ x: 0.5, y: 0.5 }, 16 / 9, glass);
      expect(p.x).toBeCloseTo(glass / 2);
      expect(p.y).toBeCloseTo(0.5);
    }
  });
  it('preserves shape: equal camera distances stay equal on a portrait glass', () => {
    const v = 16 / 9;
    const o = videoToGlass({ x: 0.5, y: 0.5 }, v, 0.5);
    const right = videoToGlass({ x: 0.5 + 0.1 / v, y: 0.5 }, v, 0.5);
    const down = videoToGlass({ x: 0.5, y: 0.6 }, v, 0.5);
    expect(Math.abs(right.x - o.x)).toBeCloseTo(down.y - o.y);
  });
});

describe('pinch', () => {
  const hand = (gap: number, scale = 1) => {
    const pts = Array.from({ length: 21 }, () => ({ x: 0, y: 0 }));
    pts[5] = { x: 0, y: 0.2 * scale };
    pts[17] = { x: 0.1 * scale, y: 0.2 * scale };
    pts[4] = { x: 0, y: 0.3 * scale };
    pts[8] = { x: gap * scale, y: 0.3 * scale };
    return pts;
  };
  it('is independent of distance from the camera', () => {
    expect(pinchRatio(hand(0.05), 1)).toBeCloseTo(pinchRatio(hand(0.05, 0.4), 1));
  });
  it('has hysteresis, so a wobble does not break the line', () => {
    const p = new PinchDetector();
    expect(p.update(0.3, 0)).toBe(false);
    expect(p.update(0.2, 10)).toBe(true);
    expect(p.update(0.3, 20)).toBe(true);
    expect(p.update(0.4, 30)).toBe(false);
  });
  it('survives a short dropout but not a long one', () => {
    const p = new PinchDetector();
    p.update(0.1, 0);
    expect(p.update(null, LOST_GRACE_MS - 10)).toBe(true);
    expect(p.update(null, LOST_GRACE_MS + 10)).toBe(false);
  });
});

describe('smoothing', () => {
  it('OneEuro damps jitter but keeps up with fast motion', () => {
    const still = new OneEuro();
    let out = 0;
    for (let i = 0; i < 60; i++) out = still.next(0.5 + (i % 2 ? 0.004 : -0.004), 1 / 30);
    expect(Math.abs(out - 0.5)).toBeLessThan(0.002);
    const fast = new OneEuro();
    for (let i = 0; i <= 30; i++) out = fast.next(i / 30, 1 / 30);
    expect(1 - out).toBeLessThan(0.04);
  });
  it('Stroke is continuous and ends exactly at the last sample', () => {
    const s = new Stroke(0.02);
    const pts = [{ x: 0, y: 0 }, { x: 0.1, y: 0.2 }, { x: 0.4, y: 0.1 }];
    const segs = [...pts.flatMap((p) => s.add(p)), ...s.end()];
    for (let i = 1; i < segs.length; i++) {
      expect(segs[i].x0).toBeCloseTo(segs[i - 1].x1);
      expect(segs[i].y0).toBeCloseTo(segs[i - 1].y1);
    }
    expect(segs.at(-1)).toMatchObject({ x1: 0.4, y1: 0.1 });
    expect(s.active).toBe(false);
  });
});
