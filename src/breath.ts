import { clamp, dist, type Point } from './geometry';

/** Pitch range searched when deciding whether a sound is voiced. */
const MIN_PITCH = 75;
const MAX_PITCH = 400;
const DECIMATION = 4;

/**
 * How pitched a sound is: near 1 for speech and humming, low for breath.
 * It is the peak of the normalized autocorrelation over human pitch periods.
 * Vocal folds repeat; a "ha" is turbulence, which never does.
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
  for (let lag = minLag; lag <= maxLag; lag++) {
    let cross = 0;
    let a = 0;
    let b = 0;
    for (let i = 0; i + lag < n; i++) {
      cross += x[i] * x[i + lag];
      a += x[i] * x[i];
      b += x[i + lag] * x[i + lag];
    }
    const energy = Math.sqrt(a * b);
    if (energy > 1e-9) best = Math.max(best, cross / energy);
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

export interface Mouth { center: Point; open: number }

/** Mouth centre in normalized video coordinates, and height/width of the opening. */
export function readMouth(face: readonly Point[], videoAspect: number): Mouth {
  const at = (i: number): Point => ({ x: face[i].x * videoAspect, y: face[i].y });
  const width = dist(at(CORNER_A), at(CORNER_B));
  return {
    center: {
      x: (face[LIP_TOP].x + face[LIP_BOTTOM].x) / 2,
      y: (face[LIP_TOP].y + face[LIP_BOTTOM].y) / 2,
    },
    open: width > 0 ? dist(at(LIP_TOP), at(LIP_BOTTOM)) / width : 0,
  };
}

export interface Sound { db: number; voicing: number }

const MOUTH_OPEN = 0.16;
/** Without a mic, only a deliberately wide mouth counts, held for longer. */
const MOUTH_WIDE = 0.45;
const MAX_VOICING = 0.55;
const HOLD_MS = 90;
const HOLD_NO_MIC_MS = 400;
const RELEASE_MS = 160;

/**
 * Recognises a "ha": an open mouth AND an unpitched sound above the room's noise.
 * Either alone is common (yawning, talking, a fan); together they rarely are.
 */
export class BreathDetector {
  /** 0..1. Raising it lowers the loudness a breath needs. */
  sensitivity = 0.5;
  /** Smoothed output, 0..1. */
  intensity = 0;
  noiseFloor = -60;
  private candidateMs = 0;
  private quietMs = Infinity;
  private calibrated = false;

  get thresholdDb() { return 16 - 13 * this.sensitivity; }

  update(mouth: Mouth | null, sound: Sound | null, dt: number): number {
    const ms = dt * 1000;
    const open = mouth?.open ?? 0;
    let strength = 0;

    if (sound) {
      const above = sound.db - this.noiseFloor;
      const breathy = open > MOUTH_OPEN && sound.voicing < MAX_VOICING;
      if (this.calibrated && breathy && above > this.thresholdDb) {
        strength = clamp(0.45 + (above - this.thresholdDb) / 20, 0, 1);
      }
      this.trackNoise(sound.db, open > MOUTH_OPEN, dt);
    } else if (open > MOUTH_WIDE) {
      strength = 0.7;
    }

    this.candidateMs = strength > 0 ? this.candidateMs + ms : 0;
    const held = this.candidateMs >= (sound ? HOLD_MS : HOLD_NO_MIC_MS);
    this.quietMs = held ? 0 : this.quietMs + ms;
    // Bridge short gaps so one breath makes one patch of fog.
    const target = held ? strength : this.quietMs < RELEASE_MS ? this.intensity : 0;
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
