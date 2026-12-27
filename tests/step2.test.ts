import { describe, expect, it } from 'vitest';
import type { Point } from '../src/geometry';
import { decode, encode, MAX_POINTS, MAX_TEXT, thin, wrap } from '../src/message';
import { AFTER_PINCH_MS, FIST_GRACE_MS, FIST_HOLD_MS, FistDetector, isFist, isOpenPalm, PALM_HOLD_MS, PalmDetector, palmRadius } from '../src/palm';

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

describe('palm', () => {
  it('accepts an open hand; rejects a fist and a pinch', () => {
    expect(isOpenPalm(hand(0), 1)).toBe(true);
    expect(isOpenPalm(hand(1), 1)).toBe(false);
    expect(isOpenPalm(hand(0, true), 1)).toBe(false);
  });
  it('tells a fist from an open hand and from a pinch with curled fingers', () => {
    expect(isFist(hand(1), 1)).toBe(true);
    expect(isFist(hand(0), 1)).toBe(false);
    const pinching = hand(1);
    pinching[8] = { x: 0.4, y: 0.5 };
    pinching[4] = { x: 0.39, y: 0.5 };
    expect(isFist(pinching, 1)).toBe(false);
  });
  it('wipes with a held fist, through a dropout, until it opens', () => {
    const d = new FistDetector();
    expect(d.update(true, 0)).toBe(false);
    expect(d.update(true, FIST_HOLD_MS)).toBe(true);
    expect(d.update(false, FIST_HOLD_MS + 50)).toBe(true);
    expect(d.update(true, FIST_HOLD_MS + 90)).toBe(true);
    expect(d.update(false, FIST_HOLD_MS + 91 + FIST_GRACE_MS)).toBe(false);
  });
  it('ignores a fist seen for a single frame', () => {
    const d = new FistDetector();
    d.update(true, 0);
    d.update(false, 40);
    expect(d.update(true, FIST_HOLD_MS + 10)).toBe(false);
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
