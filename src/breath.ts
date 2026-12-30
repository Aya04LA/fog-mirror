import { clamp, dist, type Point } from './geometry';

/** Pitch range searched when deciding whether a sound is voiced. */
const MIN_PITCH = 75;
const MAX_PITCH = 400;
const DECIMATION = 4;

/**
 * How pitched a sound is: near 1 for speech and humming, low for breath.
 * It is the peak of the normalized autocorrelation over human pitch periods.
 * Vocal folds repeat; a "ha" is turbulence, which never does. Any low rumble, such as
 * air hitting the mic, matches itself at short delays, so the search starts only once
 * the signal has stopped resembling itself.
 */
export function voicing(samples: Float32Array, sampleRate: number): number {
  const n = Math.floor(samples.length / DECIMATION);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < DECIMATION; k++) sum += samples[i * DECIMATION + k];
    x[i] = sum / DECIMATION;
  }
  const rate = sampleRate / DECIMATION;
  const minLag = Math.floor(rate / MAX_PITCH);
  const maxLag = Math.min(Math.ceil(rate / MIN_PITCH), Math.floor(n * 0.6));
  let best = 0;
  let changed = false;
  for (let lag = 1; lag <= maxLag; lag++) {
    let cross = 0;
    let a = 0;
    let b = 0;
    for (let i = 0; i + lag < n; i++) {
      cross += x[i] * x[i + lag];
      a += x[i] * x[i];
      b += x[i + lag] * x[i + lag];
    }
    const energy = Math.sqrt(a * b);
    const match = energy > 1e-9 ? cross / energy : 0;
    changed ||= match < 0.2;
    if (changed && lag >= minLag) best = Math.max(best, match);
  }
  return best;
}

export function levelDb(samples: Float32Array): number {
  let sum = 0;
  for (const s of samples) sum += s * s;
  return 10 * Math.log10(sum / samples.length + 1e-10);
}

// MediaPipe face mesh: inner lips (top, bottom) and inner mouth corners.
const LIP_TOP = 13;
const LIP_BOTTOM = 14;
const CORNER_A = 78;
const CORNER_B = 308;
// Outer mouth corners and outer eye corners.
const LIPS_A = 61;
const LIPS_B = 291;
const EYE_A = 33;
const EYE_B = 263;

/**
 * `center` is in normalized video coordinates, `open` is height/width of the opening,
 * and `width` is the lips' width relative to the eyes', which drops when blowing.
 */
export interface Mouth { center: Point; open: number; width: number }

export function readMouth(face: readonly Point[], videoAspect: number): Mouth {
  const at = (i: number): Point => ({ x: face[i].x * videoAspect, y: face[i].y });
  const width = dist(at(CORNER_A), at(CORNER_B));
  const eyes = dist(at(EYE_A), at(EYE_B));
  return {
    center: {
      x: (face[LIP_TOP].x + face[LIP_BOTTOM].x) / 2,
      y: (face[LIP_TOP].y + face[LIP_BOTTOM].y) / 2,
    },
    open: width > 0 ? dist(at(LIP_TOP), at(LIP_BOTTOM)) / width : 0,
    width: eyes > 0 ? dist(at(LIPS_A), at(LIPS_B)) / eyes : 1,
  };
}

export interface Sound { db: number; voicing: number }

/** Quieter than any real microphone in any real room. */
const SILENCE_DB = -90;
const MOUTH_OPEN = 0.16;
/** A mouth held this wide is a "ha" by itself, even if voiced or if the mic hears nothing. */
const MOUTH_WIDE = 0.45;
const WIDE_HOLD_MS = 350;
/** Lips pushed forward to blow: a resting mouth is over half as wide as the eyes. */
const PURSED = 0.42;
/** Pursed lips are weaker evidence than an open mouth, so the sound must be louder. */
const PURSED_EXTRA_DB = 3;
const MAX_VOICING = 0.55;
/** Breath evidence, in ms: start at START_MS, stop at zero, never bank more than MAX_MS. */
const START_MS = 100;
const MAX_MS = 240;
/** The most one frame can add, or a single one would be enough on a slow computer. */
const FRAME_MS = 60;
/** Voiced sound cancels evidence this much faster, so the "s" in speech never adds up. */
const VOICED_PENALTY = 3;

/**
 * Recognises breath on the glass in two ways: a breathy sound from an open or pursed
 * mouth, or a mouth simply held wide. Evidence builds up and drains over time, so one
 * bad frame neither starts a breath nor cuts one short.
 */
export class BreathDetector {
  /** 0..1. Raising it lowers the loudness a breath needs. */
  sensitivity = 0.5;
  /** Smoothed output, 0..1. */
  intensity = 0;
  noiseFloor = -60;
  private evidence = 0;
  private active = false;
  private strength = 0;
  private wideMs = 0;
  private calibrated = false;

  get thresholdDb() { return 11 - 9 * this.sensitivity; }

  update(mouth: Mouth | null, sound: Sound | null, dt: number): number {
    const ms = dt * 1000;
    // A muted mic sends pure silence, and a broken one can send NaN. Neither says how loud
    // the room is, and learning from them would make ordinary noise sound like breath.
    if (sound && !(sound.db > SILENCE_DB)) sound = null;
    const open = mouth !== null && mouth.open > MOUTH_OPEN;
    const pursed = mouth !== null && !open && mouth.width < PURSED;
    let heard = 0;
    let voiced = false;

    if (sound) {
      const above = sound.db - this.noiseFloor;
      const needed = this.thresholdDb + (pursed ? PURSED_EXTRA_DB : 0);
      if (this.calibrated && above > needed) {
        voiced = sound.voicing >= MAX_VOICING;
        if (!voiced && (open || pursed)) heard = clamp(0.45 + (above - needed) / 20, 0, 1);
      }
      this.trackNoise(sound.db, open || pursed, dt);
    }

    if (heard > 0) this.evidence = Math.min(MAX_MS, this.evidence + Math.min(ms, FRAME_MS));
    else this.evidence = Math.max(0, this.evidence - ms * (voiced ? VOICED_PENALTY : 1));
    if (this.evidence >= START_MS) this.active = true;
    else if (this.evidence === 0) this.active = false;
    if (heard > 0) this.strength = heard;

    this.wideMs = mouth !== null && mouth.open > MOUTH_WIDE ? this.wideMs + ms : 0;
    const seen = this.wideMs >= WIDE_HOLD_MS ? 0.7 : 0;

    const target = Math.max(this.active ? this.strength : 0, seen);
    const timeConstant = target > this.intensity ? 0.06 : 0.12;
    this.intensity += (target - this.intensity) * (1 - Math.exp(-dt / timeConstant));
    if (this.intensity < 0.01) this.intensity = 0;
    return this.intensity;
  }

  /** Falls quickly to quiet, rises slowly, and barely moves while a mouth is open. */
  private trackNoise(db: number, mouthOpen: boolean, dt: number) {
    if (!this.calibrated) {
      this.noiseFloor = db;
      this.calibrated = true;
    } else if (db < this.noiseFloor) {
      this.noiseFloor += (db - this.noiseFloor) * (1 - Math.exp(-dt / 0.15));
    } else {
      this.noiseFloor = Math.min(db, this.noiseFloor + (mouthOpen ? 0.4 : 5) * dt);
    }
  }
}
