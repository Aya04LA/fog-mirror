import { describe, expect, it } from 'vitest';
import { Drips, MAX_DRIPS } from '../src/drips';
import { FogGrid } from '../src/fog-model';
import { MoodBlend, MOODS } from '../src/moods';
import { MAX_STICKERS, Stickers } from '../src/stickers';

const DT = 1 / 60;

describe('Stickers', () => {
  const one = () => { const s = new Stickers(() => 0.5); s.add(0, { x: 0.5, y: 0.5 }); return s; };
  const settle = (s: Stickers, seconds = 1) => { for (let t = 0; t < seconds; t += DT) s.update(DT, 1.5); };

  it('keep the grab offset instead of jumping to the finger', () => {
    const s = one();
    const g = s.grab(s.list[0], { x: 0.53, y: 0.5 });
    g.move({ x: 0.63, y: 0.6 }, 0);
    expect(s.list[0].x).toBeCloseTo(0.6);
    expect(s.list[0].y).toBeCloseTo(0.6);
  });
  it('glide a little after a flick, but stay put after a pause', () => {
    const drag = (pause: number) => {
      const s = one();
      const g = s.grab(s.list[0], { x: 0.5, y: 0.5 });
      for (let i = 0; i <= 5; i++) g.move({ x: 0.5 + i * 0.02, y: 0.5 }, i * 16);
      g.release(80 + pause);
      settle(s);
      return s.list[0].x;
    };
    expect(drag(0)).toBeGreaterThan(0.65);
    expect(drag(400)).toBeCloseTo(0.6);
  });
  it('are removed when thrown off the edge, but not while held there', () => {
    const s = one();
    const g = s.grab(s.list[0], { x: 0.5, y: 0.5 });
    g.move({ x: -0.2, y: 0.5 }, 0);
    settle(s);
    expect(s.list).toHaveLength(1);
    g.release(1000);
    settle(s);
    expect(s.list).toHaveLength(0);
  });
  it('pick the topmost, and grabbing brings one to the front', () => {
    const s = one();
    s.add(3, { x: 0.52, y: 0.5 });
    expect(s.hit({ x: 0.51, y: 0.5 })?.art).toBe(3);
    s.grab(s.list[0], { x: 0.5, y: 0.5 }).release(0);
    expect(s.hit({ x: 0.51, y: 0.5 })?.art).toBe(0);
    expect(s.hit({ x: 1.2, y: 0.5 })).toBeNull();
  });
  it('arrive in free space', () => {
    let n = 1;
    const s = new Stickers(() => (n = (n * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 5; i++) s.add(i, s.spot(1.5));
    for (const a of s.list) for (const b of s.list) {
      if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.17);
    }
  });
  it('settle at full size without overshoot, and are capped', () => {
    const s = one();
    let peak = 0;
    for (let t = 0; t < 1; t += DT) { s.update(DT, 1.5); peak = Math.max(peak, s.list[0].scale); }
    expect(peak).toBeLessThanOrEqual(1.0001);
    expect(s.list[0].scale).toBeCloseTo(1, 2);
    while (s.add(1, { x: 0.5, y: 0.5 }));
    expect(s.list).toHaveLength(MAX_STICKERS);
  });
});

describe('stickers on a changing glass', () => {
  it('keep their distance from the middle, and stay reachable', () => {
    const s = new Stickers(() => 0.5);
    s.add(0, { x: 1, y: 0.5 });
    s.add(1, { x: 0.1, y: 0.5 });
    s.fit(2, 1);
    expect(s.list[0].x).toBeCloseTo(0.5);
    expect(s.list[1].x).toBeGreaterThan(0.03);
    s.fit(1, 2);
    expect(s.list[0].x).toBeCloseTo(1);
  });
  it('can be moved and removed without a pointer', () => {
    const s = new Stickers(() => 0.5);
    s.nudge(1, 0, 1.5);
    s.add(0, { x: 0.5, y: 0.5 });
    s.nudge(0.1, -9, 1.5);
    expect([s.list[0].x, s.list[0].y]).toEqual([0.6, 0]);
    s.removeTop();
    expect(s.list).toHaveLength(0);
  });
});

describe('moods', () => {
  it('frost lasts longer and never drips', () => {
    expect(MOODS.frost.evaporation).toBeLessThan(MOODS.bathroom.evaporation);
    expect([MOODS.bathroom.drips, MOODS.frost.drips, MOODS.night.drips]).toEqual([true, false, true]);
  });
  it('ease in and land exactly, so unused effects switch off', () => {
    const m = new MoodBlend();
    m.name = 'night';
    m.update(DT);
    expect(m.night).toBeGreaterThan(0);
    expect(m.night).toBeLessThan(0.2);
    for (let t = 0; t < 3; t += DT) m.update(DT);
    expect(m.night).toBe(1);
    m.name = 'frost';
    for (let t = 0; t < 3; t += DT) m.update(DT);
    expect([m.frost, m.night]).toEqual([1, 0]);
  });
  it('rain leaves room for drips from drawing, and clears paths through fog', () => {
    const d = new Drips();
    const fog = new FogGrid(1.5);
    fog.fill(1);
    for (let i = 0; i < 500; i++) d.rain(1000, DT, 1.5);
    expect(d.list).toHaveLength(MAX_DRIPS / 2);
    for (let i = 0; i < 300; i++) d.update(DT, fog);
    expect(fog.coverage()).toBeLessThan(1);
    expect(fog.coverage()).toBeGreaterThan(0.5);
  });
});
