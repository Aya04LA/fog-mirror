import { clamp, dist, type Point } from './geometry';
import { handSize, pinchRatio } from './pinch';

/** Tip and middle joint of each finger, index to little. */
const FINGERS = [[8, 6], [12, 10], [16, 14], [20, 18]] as const;
export const PALM_HOLD_MS = 300;
export const AFTER_PINCH_MS = 900;
/** Movement, in glass units, that still counts as resting. */
const STILL = 0.04;

/** All four fingers straight and fanned out, thumb well away from the index. */
export function isOpenPalm(hand: readonly Point[], videoAspect: number): boolean {
  const at = (i: number): Point => ({ x: hand[i].x * videoAspect, y: hand[i].y });
  const wrist = at(0);
  const straight = FINGERS.every(([tip, joint]) => dist(at(tip), wrist) > 1.15 * dist(at(joint), wrist));
  const spread = dist(at(8), at(20)) / handSize(hand, videoAspect);
  return straight && spread > 0.7 && pinchRatio(hand, videoAspect) > 0.65;
}

/**
 * Wiping destroys a drawing, so it must be deliberate. An open hand has to rest
 * still first (armed), then move (wiping). Hands that are only passing through,
 * or relaxing after a pinch, do neither.
 */
export class PalmDetector {
  armed = false;
  wiping = false;
  private anchor: Point | null = null;
  private since = 0;
  private blockedUntil = -Infinity;

  /** Call while pinching. */
  block(now: number) { this.blockedUntil = now + AFTER_PINCH_MS; }

  /** `at` is the open palm's position on the glass, or null if there isn't one. */
  update(at: Point | null, now: number): boolean {
    if (!at || now < this.blockedUntil) {
      this.anchor = null;
      this.armed = this.wiping = false;
      return false;
    }
    if (!this.anchor || (!this.armed && dist(at, this.anchor) > STILL)) {
      this.anchor = at;
      this.since = now;
    }
    this.armed ||= now - this.since >= PALM_HOLD_MS;
    this.wiping ||= this.armed && dist(at, this.anchor) > STILL;
    return this.wiping;
  }
}

/** Centre of the palm, in normalized video coordinates. */
export const palmPoint = (hand: readonly Point[]): Point => ({
  x: (hand[0].x + hand[5].x + hand[17].x) / 3,
  y: (hand[0].y + hand[5].y + hand[17].y) / 3,
});

/** How wide the palm wipes, in glass units: as big as the hand looks in the mirror. */
export function palmRadius(hand: readonly Point[], videoAspect: number, glassAspect: number): number {
  const zoom = Math.max(1, glassAspect / videoAspect);
  return clamp(handSize(hand, videoAspect) * zoom * 0.55, 0.05, 0.18);
}
