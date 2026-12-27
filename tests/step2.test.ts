import { describe, expect, it } from 'vitest';
import type { Point } from '../src/geometry';
import { decode, encode, MAX_POINTS, MAX_TEXT, thin, wrap } from '../src/message';
import { AFTER_PINCH_MS, FIST_GAP_MS, FIST_LOST_MS, FistDetector, isFist, isOpenPalm, PALM_HOLD_MS, PalmDetector, palmRadius } from '../src/palm';

/** Upright hand; curl 0 = straight fingers, 1 = tips folded back to the palm. */
function hand(curl: number, thumbOnIndex = false): Point[] {
  const p = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.8 }));
  [5, 9, 13, 17].forEach((base, f) => {
    const x = 0.44 + f * 0.04;
    const fan = (f - 1.5) * 0.02;
    p[base] = { x, y: 0.6 };
    p[base + 1] = { x: x + fan, y: 0.52 };
    p[base + 3] = { x: x + fan * 2, y: 0.4 + curl * 0.22 };
  });
  p[4] = thumbOnIndex ? { ...p[8] } : { x: 0.3, y: 0.6 };
  return p;
}

// 3D joints MediaPipe reported for its own sample photos fist.jpg and pointing_up.jpg.
const joints = (p: number[][]) => p.map(([x, y, z]) => ({ x, y, z }));
const FIST = joints([[-0.007,0.082,-0.001],[0.028,0.061,-0.014],[0.048,0.035,-0.02],[0.049,0.006,-0.03],[0.018,-0.003,-0.034],[0.028,-0.003,0.002],[0.035,-0.018,-0.022],[0.035,-0.005,-0.028],[0.029,0.013,-0.01],[0.001,-0.005,0.006],[0.011,-0.018,-0.028],[0.014,0.01,-0.037],[0.01,0.013,-0.003],[-0.02,0,-0.001],[-0.01,-0.008,-0.03],[-0.003,0.015,-0.037],[-0.005,0.023,-0.013],[-0.039,0.013,-0.01],[-0.029,0.003,-0.025],[-0.017,0.016,-0.035],[-0.023,0.024,-0.026]]);
const POINTING = joints([[0.016,0.084,0.034],[0.041,0.057,0.017],[0.049,0.033,-0.002],[0.039,0.011,-0.025],[0.007,0.007,-0.032],[0.025,-0.013,0],[0.023,-0.043,-0.007],[0.027,-0.063,-0.013],[0.019,-0.083,-0.03],[0.001,-0.005,0.005],[0.006,-0.019,-0.035],[0.016,0.011,-0.042],[0.011,0.018,-0.015],[-0.019,0.005,-0.001],[-0.011,0.004,-0.035],[0.003,0.029,-0.032],[0,0.037,-0.006],[-0.034,0.029,-0.004],[-0.026,0.018,-0.024],[-0.01,0.031,-0.033],[-0.018,0.039,-0.014]]);

describe('palm', () => {
  it('accepts an open hand; rejects a fist and a pinch', () => {
    expect(isOpenPalm(hand(0), 1)).toBe(true);
    expect(isOpenPalm(hand(1), 1)).toBe(false);
    expect(isOpenPalm(hand(0, true), 1)).toBe(false);
  });
  it('tells a real fist from a hand with the index out', () => {
    expect(isFist(FIST)).toBe(true);
    // The other three fingers are folded, as in many pinches.
    expect(isFist(POINTING)).toBe(false);
    expect(isFist(POINTING, true)).toBe(false);
  });
  it('still sees a fist when one finger is misread', () => {
    const misread = FIST.map((p, i) => (i === 20 ? { ...POINTING[8], x: FIST[17].x } : p));
    expect(isFist(misread)).toBe(true);
  });
  it('wipes with a held fist, through dropouts, until it opens', () => {
    const d = new FistDetector();
    expect(d.update(true, 0)).toBe(false);
    expect(d.update(true, 100)).toBe(true);
    expect(d.update(false, 150)).toBe(true);
    expect(d.update(true, 200)).toBe(true);
    expect(d.update(null, 200 + FIST_LOST_MS)).toBe(true);
    expect(d.update(true, 600)).toBe(true);
    expect(d.update(false, 601 + FIST_GAP_MS)).toBe(false);
  });
  it('starts despite a bad frame, but not from a single good one', () => {
    const d = new FistDetector();
    d.update(true, 0);
    d.update(false, 50);
    expect(d.update(true, 100)).toBe(true);
    const e = new FistDetector();
    e.update(true, 0);
    e.update(false, 50);
    e.update(false, 150);
    expect(e.update(true, 200)).toBe(false);
  });
  const here = { x: 0.5, y: 0.5 };
  const moved = { x: 0.6, y: 0.5 };
  it('wipes only after resting still, then moving', () => {
    const d = new PalmDetector();
    d.update(here, 0);
    expect(d.update(here, PALM_HOLD_MS)).toBe(false);
    expect(d.armed).toBe(true);
    expect(d.update(moved, PALM_HOLD_MS + 30)).toBe(true);
    expect(d.update(null, PALM_HOLD_MS + 60)).toBe(false);
  });
  it('ignores an open hand that is only passing through', () => {
    const d = new PalmDetector();
    for (let t = 0; t <= 2000; t += 33) expect(d.update({ x: t / 1000, y: 0.5 }, t)).toBe(false);
  });
  it('does not wipe a fresh drawing when a pinch relaxes', () => {
    const d = new PalmDetector();
    d.block(0);
    for (let t = 0; t < AFTER_PINCH_MS; t += 33) {
      expect(d.update(t < 500 ? here : moved, t)).toBe(false);
    }
    expect(d.armed).toBe(false);
  });
  it('wipes wider when the hand is closer', () => {
    const near = hand(0);
    const far = near.map((p) => ({ x: 0.5 + (p.x - 0.5) * 0.5, y: 0.5 + (p.y - 0.5) * 0.5 }));
    expect(palmRadius(near, 1, 1)).toBeGreaterThan(palmRadius(far, 1, 1));
  });
});

describe('message links', () => {
  const wave = Array.from({ length: 80 }, (_, i) => ({ x: i / 50 - 0.8, y: Math.sin(i / 8) * 0.3 }));

  it('round-trips text and drawings within a pixel', () => {
    const code = encode({ text: 'à ce soir 💙', strokes: [wave, [{ x: 0.1, y: -0.2 }]], width: 1.78 });
    expect(code).toMatch(/^[\w-]+$/);
    const back = decode(code)!;
    expect(back.text).toBe('à ce soir 💙');
    expect(back.width).toBe(1.78);
    expect(back.strokes[0]).toHaveLength(80);
    back.strokes[0].forEach((p, i) => {
      expect(Math.abs(p.x - wave[i].x)).toBeLessThan(0.002);
      expect(Math.abs(p.y - wave[i].y)).toBeLessThan(0.002);
    });
  });
  it('caps size, and its own largest output still decodes', () => {
    const wild = Array.from({ length: 5000 }, (_, i) => ({ x: i % 2 ? 1.5 : -1.5, y: i % 3 ? 0.5 : -0.5 }));
    const back = decode(encode({ text: '💙'.repeat(200), strokes: [wild], width: 2 }))!;
    expect([...back.text]).toHaveLength(MAX_TEXT);
    expect(back.strokes.flat()).toHaveLength(MAX_POINTS);
  });
  it('treats damaged or hostile links as no message', () => {
    const good = encode({ text: 'hi', strokes: [wave], width: 1 });
    for (const bad of ['', '!!!', 'AAAA', good.slice(0, 20), 'x'.repeat(20000), encode({ text: ' ', strokes: [], width: 1 })]) {
      expect(decode(bad)).toBeNull();
    }
    let seed = 7;
    for (let i = 0; i < 500; i++) {
      const junk = Array.from({ length: 60 }, () => (seed = (seed * 16807) % 2147483647) % 256);
      const m = decode(btoa(String.fromCharCode(1, ...junk)));
      if (m) expect(m.strokes.flat().length).toBeLessThanOrEqual(MAX_POINTS);
    }
  });
  it('thin keeps both ends', () => {
    const dense = Array.from({ length: 101 }, (_, i) => ({ x: i / 10000, y: 0 }));
    const t = thin(dense);
    expect(t.length).toBeLessThan(5);
    expect(t.at(-1)).toEqual(dense.at(-1));
  });
  it('wraps words and splits ones that are too long', () => {
    expect(wrap('meet me at the usual place')).toEqual(['meet me at', 'the usual', 'place']);
    expect(wrap('a'.repeat(30)).map((l) => l.length)).toEqual([12, 12, 6]);
    expect(wrap('  ')).toEqual([]);
  });
});
