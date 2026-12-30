import { describe, expect, it } from 'vitest';
import { BreathDetector, levelDb, readMouth, voicing, type Sound } from '../src/breath';

const RATE = 48000;
const N = 2048;

function seeded(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}
/** Breath: white noise through a gentle low-pass, as an open mouth shapes it. */
function breath(seed: number) {
  const rnd = seeded(seed);
  let y = 0;
  return Float32Array.from({ length: N }, () => (y += 0.35 * ((rnd() - 0.5) * 0.4 - y)));
}
/** Vowel: a harmonic series at pitch f0 plus a little breath noise. */
function vowel(f0: number, seed = 5) {
  const rnd = seeded(seed);
  return Float32Array.from({ length: N }, (_, i) => {
    let s = 0;
    for (let h = 1; h <= 12; h++) s += Math.sin((2 * Math.PI * f0 * h * i) / RATE) / h;
    return s * 0.1 + (rnd() - 0.5) * 0.03;
  });
}

const DT = 1 / 60;
const openMouth = { center: { x: 0.5, y: 0.5 }, open: 0.3, width: 0.55 };
const shut = { center: { x: 0.5, y: 0.5 }, open: 0.02, width: 0.55 };
const pursed = { center: { x: 0.5, y: 0.5 }, open: 0.05, width: 0.36 };
const quiet: Sound = { db: -60, voicing: 0.2 };
const ha: Sound = { db: -42, voicing: 0.25 };

function run(d: BreathDetector, mouth: typeof openMouth | null, sound: Sound | null, seconds: number) {
  let peak = 0;
  for (let t = 0; t < seconds; t += DT) peak = Math.max(peak, d.update(mouth, sound, DT));
  return peak;
}

describe('voicing', () => {
  it('separates breath noise from vowels at every pitch', () => {
    for (let seed = 1; seed <= 25; seed++) expect(voicing(breath(seed * 7919), RATE)).toBeLessThan(0.5);
    for (const f0 of [90, 120, 180, 240, 320]) expect(voicing(vowel(f0), RATE)).toBeGreaterThan(0.75);
  });
  it('does not mistake the rumble of air on the mic for a voice', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const rnd = seeded(seed * 104729);
      let a = 0;
      let b = 0;
      const rumble = Float32Array.from({ length: N }, () => (b += 0.03 * ((a += 0.03 * (rnd() - 0.5 - a)) - b)));
      const mean = rumble.reduce((s, v) => s + v, 0) / N;
      expect(voicing(rumble.map((v) => v - mean), RATE)).toBeLessThan(0.55);
    }
  });
  it('measures level in dB', () => {
    expect(levelDb(new Float32Array(N).fill(0.1))).toBeCloseTo(-20, 1);
  });
});

describe('BreathDetector', () => {
  const ready = () => { const d = new BreathDetector(); run(d, shut, quiet, 1); return d; };

  it('fires on an open-mouthed breath', () => {
    expect(run(ready(), openMouth, ha, 0.5)).toBeGreaterThan(0.5);
  });
  it('ignores talking', () => {
    expect(run(ready(), openMouth, { db: -30, voicing: 0.9 }, 2)).toBe(0);
  });
  it('ignores a yawn, noise with the mouth shut, and no face', () => {
    expect(run(ready(), openMouth, quiet, 2)).toBe(0);
    expect(run(ready(), shut, ha, 2)).toBe(0);
    expect(run(ready(), null, ha, 2)).toBe(0);
  });
  it('ignores clicks shorter than the hold time', () => {
    expect(run(ready(), openMouth, ha, 0.05)).toBe(0);
  });
  it('hears a soft breath', () => {
    expect(run(ready(), openMouth, { db: -52, voicing: 0.3 }, 0.5)).toBeGreaterThan(0.4);
  });
  it('hears blowing through pursed lips', () => {
    expect(run(ready(), pursed, ha, 0.5)).toBeGreaterThan(0.5);
    expect(run(ready(), pursed, quiet, 2)).toBe(0);
  });
  it('accepts a mouth held wide, voiced or unheard, but not a brief one', () => {
    const wide = { ...openMouth, open: 0.6 };
    expect(run(ready(), wide, { db: -30, voicing: 0.9 }, 1)).toBeGreaterThan(0.5);
    expect(run(ready(), wide, quiet, 1)).toBeGreaterThan(0.5);
    expect(run(ready(), wide, quiet, 0.25)).toBe(0);
  });
  it('ignores the unvoiced consonants inside speech', () => {
    const d = ready();
    let peak = 0;
    for (let i = 0; i < 10; i++) {
      peak = Math.max(peak, run(d, openMouth, { db: -35, voicing: 0.9 }, 0.15), run(d, openMouth, ha, 0.08));
    }
    expect(peak).toBe(0);
  });
  it('carries one breath through frames that look voiced or quiet', () => {
    const d = ready();
    run(d, openMouth, ha, 0.5);
    run(d, openMouth, { db: -42, voicing: 0.7 }, 0.03);
    run(d, openMouth, quiet, 0.05);
    expect(d.intensity).toBeGreaterThan(0.5);
  });
  it('stops after the breath ends', () => {
    const d = ready();
    run(d, openMouth, ha, 0.5);
    run(d, shut, quiet, 1.5);
    expect(d.intensity).toBe(0);
  });
  it('sustains a long breath instead of learning it as noise', () => {
    const d = ready();
    run(d, openMouth, ha, 4);
    expect(d.intensity).toBeGreaterThan(0.4);
  });
  it('adapts to a steady fan, then still hears a breath over it', () => {
    const d = ready();
    run(d, shut, { db: -45, voicing: 0.2 }, 6);
    expect(run(d, openMouth, { db: -45, voicing: 0.2 }, 1)).toBe(0);
    expect(run(d, openMouth, { db: -30, voicing: 0.2 }, 0.5)).toBeGreaterThan(0.4);
  });
  it('falls back to a wide-open mouth when there is no mic', () => {
    expect(run(new BreathDetector(), openMouth, null, 1)).toBe(0);
    expect(run(new BreathDetector(), { ...openMouth, open: 0.6 }, null, 1)).toBeGreaterThan(0.5);
  });
});

describe('a microphone that misbehaves', () => {
  const room: Sound = { db: -55, voicing: 0.2 };
  it('being muted and unmuted does not turn the room into breath', () => {
    const d = new BreathDetector();
    run(d, shut, room, 2);
    run(d, shut, { db: -100, voicing: 0 }, 2);
    expect(run(d, openMouth, room, 20)).toBe(0);
  });
  it('one broken reading changes nothing', () => {
    const d = new BreathDetector();
    run(d, shut, room, 2);
    d.update(shut, { db: NaN, voicing: NaN }, DT);
    expect(run(d, openMouth, { db: -35, voicing: 0.2 }, 1)).toBeGreaterThan(0.4);
  });
  it('one loud frame is not a breath, however slow the computer', () => {
    const d = new BreathDetector();
    run(d, shut, room, 2);
    expect(d.update(openMouth, { db: -30, voicing: 0.1 }, 0.1)).toBe(0);
  });
});

it('sensitivity decides how loud a breath has to be', () => {
  const soft: Sound = { db: -53, voicing: 0.2 };
  const heard = (sensitivity: number) => {
    const d = new BreathDetector();
    d.sensitivity = sensitivity;
    run(d, shut, quiet, 1);
    return run(d, openMouth, soft, 0.6) > 0;
  };
  expect([heard(0), heard(1)]).toEqual([false, true]);
});

it('blowing has to be louder than breathing', () => {
  const heard = (mouth: typeof openMouth, db: number) => {
    const d = new BreathDetector();
    run(d, shut, quiet, 1);
    return run(d, mouth, { db, voicing: 0.2 }, 0.4) > 0;
  };
  expect([heard(openMouth, -52), heard(pursed, -52), heard(pursed, -48)]).toEqual([true, false, true]);
});

it('reads the mouth from the face, whatever shape the picture has', () => {
  const face = Array.from({ length: 478 }, () => ({ x: 0, y: 0 }));
  Object.assign(face, { 13: { x: 0.5, y: 0.5 }, 14: { x: 0.5, y: 0.6 }, 78: { x: 0.45, y: 0.55 }, 308: { x: 0.55, y: 0.55 },
    61: { x: 0.44, y: 0.55 }, 291: { x: 0.56, y: 0.55 }, 33: { x: 0.4, y: 0.3 }, 263: { x: 0.6, y: 0.3 } });
  const m = readMouth(face, 2);
  expect(m.center.y).toBeCloseTo(0.55);
  expect(m.open).toBeCloseTo(0.5);
  expect(m.width).toBeCloseTo(0.6);
});
