import { describe, expect, it } from 'vitest';
import { decode, encode, MAX_POINTS, MAX_STROKES, MAX_TEXT, thin, wrap } from '../src/message';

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

/** Builds a link by hand, to say things the encoder never would. */
function forge({ version = 1, text = 'hi', bytes = [...new TextEncoder().encode(text)], width = 100, strokes = [[[0, 0]]] as number[][][], count = -1 } = {}) {
  const out: number[] = [version];
  const unsigned = (v: number) => { while (v > 127) { out.push((v & 127) | 128); v >>>= 7; } out.push(v); };
  const signed = (v: number) => unsigned(v < 0 ? -v * 2 - 1 : v * 2);
  unsigned(bytes.length);
  out.push(...bytes);
  unsigned(width);
  unsigned(count < 0 ? strokes.length : count);
  for (const s of strokes) { unsigned(s.length); for (const [x, y] of s) { signed(x); signed(y); } }
  return btoa(String.fromCharCode(...out)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

describe('message links from strangers', () => {
  const dots = (n: number) => Array.from({ length: n }, () => [[1, 1]]);
  it('accepts the limits themselves', () => {
    expect(decode(forge())).toMatchObject({ text: 'hi', width: 1 });
    expect(decode(forge({ width: 20 }))).not.toBeNull();
    expect(decode(forge({ width: 800 }))).not.toBeNull();
    expect(decode(forge({ strokes: dots(MAX_STROKES) }))?.strokes).toHaveLength(MAX_STROKES);
    expect(decode(forge({ text: 'x'.repeat(MAX_TEXT) }))).not.toBeNull();
    expect(decode(forge({ strokes: [[[1600, -1600]]] }))).not.toBeNull();
  });
  it('rejects anything past them', () => {
    const bad = {
      version: forge({ version: 2 }),
      'too narrow': forge({ width: 19 }),
      'too wide': forge({ width: 801 }),
      'too many strokes': forge({ strokes: dots(MAX_STROKES + 1) }),
      'too much text': forge({ text: 'x'.repeat(MAX_TEXT + 1) }),
      'broken text': forge({ bytes: [0xff, 0xfe] }),
      'too many points': forge({ strokes: [Array.from({ length: MAX_POINTS + 1 }, () => [0, 0])] }),
      'off the glass': forge({ strokes: [[[1601, 0]]] }),
      'off the top': forge({ strokes: [[[0, -1601]]] }),
      'missing strokes': forge({ count: 5 }),
      'too long': forge() + 'A'.repeat(12000),
    };
    for (const [why, code] of Object.entries(bad)) expect(decode(code), why).toBeNull();
  });
  it('never encodes more strokes than it can decode', () => {
    const many = Array.from({ length: MAX_STROKES + 50 }, () => [{ x: 0, y: 0 }]);
    expect(decode(encode({ text: '', strokes: many, width: 1 }))?.strokes).toHaveLength(MAX_STROKES);
  });
});
