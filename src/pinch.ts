import { clamp, dist, type Point } from './geometry';

// MediaPipe hand landmark indices.
const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_KNUCKLE = 5;
const INDEX_TIP = 8;
const PINKY_KNUCKLE = 17;

/**
 * Close the fingers past ENGAGE to start; open them past RELEASE to stop. Landmarks sit
 * inside the fingertips, so the gap never reaches zero even when they touch.
 */
export const ENGAGE = 0.3;
export const RELEASE = 0.42;
/** Past this the hand is plainly open, so there is nothing to wait for. */
export const WIDE_OPEN = 0.6;
/** Otherwise the fingers must stay apart this long: one bad frame must not cut a letter. */
export const LIFT_MS = 60;
/** Keep a stroke alive through brief tracking dropouts, common in fast writing. */
export const LOST_GRACE_MS = 260;

/**
 * Palm size as a fraction of the video height. Palm length and width foreshorten
 * on different axes, so taking the larger keeps it stable as the hand turns.
 */
export function handSize(hand: readonly Point[], videoAspect: number): number {
  const at = (i: number): Point => ({ x: hand[i].x * videoAspect, y: hand[i].y });
  return Math.max(
    dist(at(WRIST), at(INDEX_KNUCKLE)),
    1.4 * dist(at(INDEX_KNUCKLE), at(PINKY_KNUCKLE)),
  );
}

/** Thumb-to-index gap relative to hand size, so it reads the same near or far. */
export function pinchRatio(hand: readonly Point[], videoAspect: number): number {
  const at = (i: number): Point => ({ x: hand[i].x * videoAspect, y: hand[i].y });
  const size = handSize(hand, videoAspect);
  return size > 0 ? dist(at(THUMB_TIP), at(INDEX_TIP)) / size : Infinity;
}

/** The pen tip: halfway between thumb and index, in normalized video coordinates. */
export const pinchPoint = (hand: readonly Point[]): Point => ({
  x: (hand[THUMB_TIP].x + hand[INDEX_TIP].x) / 2,
  y: (hand[THUMB_TIP].y + hand[INDEX_TIP].y) / 2,
});

export class PinchDetector {
  pinched = false;
  /** 0 = open hand, 1 = touching. Drives the cursor before the pinch lands. */
  closeness = 0;
  /** The fingers look apart but may only be a glitch: hold the ink until sure. */
  lifting = false;
  private lastSeen = -Infinity;
  private apartSince = 0;

  update(ratio: number | null, now: number): boolean {
    if (ratio === null) {
      if (now - this.lastSeen > LOST_GRACE_MS) {
        this.pinched = this.lifting = false;
        this.closeness = 0;
      }
      return this.pinched;
    }
    this.lastSeen = now;
    this.closeness = clamp((1 - ratio) / (1 - ENGAGE), 0, 1);
    if (!this.pinched) {
      this.pinched = ratio < ENGAGE;
    } else if (ratio < RELEASE) {
      this.lifting = false;
    } else {
      if (!this.lifting) this.apartSince = now;
      this.lifting = true;
      if (ratio > WIDE_OPEN || now - this.apartSince >= LIFT_MS) this.pinched = this.lifting = false;
    }
    return this.pinched;
  }
}
