import { describe, expect, it } from 'vitest';
import { fogWidth, videoToGlass } from '../src/geometry';
import { LOST_GRACE_MS, PinchDetector, pinchRatio } from '../src/pinch';
import { OneEuro, PenFilter, Stroke } from '../src/smoothing';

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
    expect(p.update(0.36, 0)).toBe(false);
    expect(p.update(0.25, 40)).toBe(true);
    expect(p.update(0.36, 80)).toBe(true);
    expect(p.update(0.7, 120)).toBe(false);
  });
  it('holds the ink, not the pen, for one bad frame', () => {
    const p = new PinchDetector();
    p.update(0.2, 0);
    expect(p.update(0.5, 40)).toBe(true);
    expect(p.lifting).toBe(true);
    expect(p.update(0.2, 80)).toBe(true);
    expect(p.lifting).toBe(false);
    p.update(0.5, 120);
    expect(p.update(0.5, 190)).toBe(false);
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
  it('PenFilter damps jitter, keeps diagonals straight and spots jumps', () => {
    const still = new PenFilter();
    let p = { x: 0, y: 0 };
    for (let i = 0; i < 60; i++) p = still.next({ x: 0.5 + (i % 2 ? 0.004 : -0.004), y: 0.5 }, 1 / 25);
    expect(Math.abs(p.x - 0.5)).toBeLessThan(0.002);
    const line = new PenFilter();
    for (let i = 0; i <= 20; i++) {
      p = line.next({ x: i / 40, y: i / 160 }, 1 / 25);
      expect(p.y).toBeCloseTo(p.x / 4);
    }
    expect(line.jumped({ x: 0.55, y: 0.15 })).toBe(false);
    expect(line.jumped({ x: 1.2, y: 0.8 })).toBe(true);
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

describe('at the edges', () => {
  it('a hand of no size is no pinch', () => {
    expect(pinchRatio(Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 })), 1)).toBe(Infinity);
  });
  it('crops the camera top and bottom on a glass wider than the picture', () => {
    const p = videoToGlass({ x: 0.5, y: 0.75 }, 1, 2);
    expect(p.y).toBeCloseTo(1);
    expect(p.x).toBeCloseTo(1);
  });
  it('filters forget everything on reset', () => {
    const a = new OneEuro();
    const b = new PenFilter();
    a.next(0, 0.03); a.next(1, 0.03); a.reset();
    b.next({ x: 0, y: 0 }, 0.03); b.next({ x: 1, y: 1 }, 0.03); b.reset();
    expect(a.next(5, 0.03)).toBe(5);
    expect(b.next({ x: 5, y: 5 }, 0.03)).toEqual({ x: 5, y: 5 });
    expect(b.next({ x: 5, y: 5 }, 0.03)).toEqual({ x: 5, y: 5 });
  });
  it('very wide windows stay within what graphics cards allow', () => {
    expect(fogWidth(1.5)).toBe(1080);
    expect(fogWidth(100)).toBe(4096);
    expect(fogWidth(0)).toBe(1);
  });
});
