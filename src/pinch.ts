import { clamp, dist, type Point } from './geometry';

// MediaPipe hand landmark indices.
const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_KNUCKLE = 5;
const INDEX_TIP = 8;
const PINKY_KNUCKLE = 17;

/** Close the fingers past ENGAGE to start; open them past RELEASE to stop. */
export const ENGAGE = 0.24;
export const RELEASE = 0.36;
/** Keep a stroke alive through brief tracking dropouts. */
export const LOST_GRACE_MS = 140;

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
  private lastSeen = -Infinity;

  update(ratio: number | null, now: number): boolean {
    if (ratio === null) {
      if (now - this.lastSeen > LOST_GRACE_MS) {
        this.pinched = false;
        this.closeness = 0;
      }
      return this.pinched;
    }
    this.lastSeen = now;
    this.closeness = clamp((1 - ratio) / (1 - ENGAGE), 0, 1);
    this.pinched = ratio < (this.pinched ? RELEASE : ENGAGE);
    return this.pinched;
  }
}
