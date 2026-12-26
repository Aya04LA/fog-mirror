export type MoodName = 'bathroom' | 'frost' | 'night';

export interface Mood {
  label: string;
  /** Shader weights, 0..1. */
  frost: number;
  night: number;
  /** Multiplies how fast fog disappears. */
  evaporation: number;
  /** Whether wiped water runs. Frost is ice: it scrapes off. */
  drips: boolean;
  /** Raindrops started per second. */
  rain: number;
}

export const MOODS: Record<MoodName, Mood> = {
  bathroom: { label: 'Steamy bathroom', frost: 0, night: 0, evaporation: 1, drips: true, rain: 0 },
  frost: { label: 'Frosty window', frost: 1, night: 0, evaporation: 0.5, drips: false, rain: 0 },
  night: { label: 'Rainy night', frost: 0, night: 1, evaporation: 1, drips: true, rain: 1.3 },
};

/** Current look, easing towards the chosen mood so the light never jumps. */
export class MoodBlend {
  name: MoodName = 'bathroom';
  frost = 0;
  night = 0;

  get target(): Mood { return MOODS[this.name]; }

  update(dt: number) {
    const k = 1 - Math.exp(-dt / 0.25);
    this.frost = approach(this.frost, this.target.frost, k);
    this.night = approach(this.night, this.target.night, k);
  }
}

function approach(from: number, to: number, k: number): number {
  const next = from + (to - from) * k;
  // Land exactly, so the shader can skip an effect that is off.
  return Math.abs(to - next) < 0.004 ? to : next;
}
