import { describe, expect, it } from 'vitest';
import type { Point } from '../src/geometry';
import { AFTER_PINCH_MS, FIST_GAP_MS, FIST_LOST_MS, FistDetector, isFist, isOpenPalm, PALM_HOLD_MS, PalmDetector, palmRadius, straightness } from '../src/palm';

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
  it('limits how wide a hand wipes', () => {
    const scaled = (k: number) => hand(0).map((p) => ({ x: p.x * k, y: p.y * k }));
    expect(palmRadius(scaled(5), 1, 1)).toBe(0.18);
    expect(palmRadius(scaled(0.05), 1, 1)).toBe(0.05);
  });
  it('needs the fingers spread, whatever shape the picture has', () => {
    const together = hand(0).map((p, i) => (i > 4 ? { x: 0.5 + (p.x - 0.5) * 0.4, y: p.y } : p));
    expect(isOpenPalm(together, 1)).toBe(false);
    // The same hand in a wide picture, where x is squeezed.
    const wide = hand(0).map((p) => ({ x: p.x / 2, y: p.y }));
    expect(isOpenPalm(wide, 2)).toBe(true);
    expect(isOpenPalm(wide, 1)).toBe(false);
  });
  it('measures straightness in depth too', () => {
    // A finger pointing at the camera: all of its length is in z.
    const at = Array.from({ length: 21 }, (_, i) => ({ x: 0, y: 0, z: i * 0.03 }));
    expect(straightness(at).every((s) => Math.abs(s - 1) < 1e-9)).toBe(true);
  });
  it('is no fist when the tracker returns nonsense', () => {
    for (const v of [0, NaN]) expect(isFist(Array.from({ length: 21 }, () => ({ x: v, y: v, z: v })))).toBe(false);
  });
});
