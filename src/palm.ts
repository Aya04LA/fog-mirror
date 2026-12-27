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

export const FIST_HOLD_MS = 100;
/** A blurred frame or two must not restart the wait, or end a wipe. */
export const FIST_GAP_MS = 130;
/** The tracker drops a moving fist more often than an open hand, so wait longer for it. */
export const FIST_LOST_MS = 350;

export interface Point3 extends Point { z: number }

/**
 * How straight each finger is, index to little: knuckle-to-tip distance over the length
 * of the bones between. About 0.9 to 1 straight, 0.2 to 0.6 folded. It is measured in 3D,
 * so a fist pointing at the camera reads the same as one seen from the front.
 */
export function straightness(world: readonly Point3[]): number[] {
  const d = (a: number, b: number) =>
    Math.hypot(world[a].x - world[b].x, world[a].y - world[b].y, world[a].z - world[b].z);
  return [5, 9, 13, 17].map((k) => d(k, k + 3) / (d(k, k + 1) + d(k + 1, k + 2) + d(k + 2, k + 3)));
}

/**
 * Folded fingers, judged together so one misread finger doesn't matter. The index has
 * its own limit: a pinch often curls the other three, but keeps the index out to meet
 * the thumb. Once wiping, looser limits keep a wobbly reading from interrupting.
 */
export function isFist(world: readonly Point3[], wiping = false): boolean {
  const s = straightness(world);
  const mean = (s[0] + s[1] + s[2] + s[3]) / 4;
  return s[0] < (wiping ? 0.8 : 0.65) && mean < (wiping ? 0.75 : 0.62);
}

/**
 * A closed hand wipes at once, with no need to rest first: unlike an open hand, nobody
 * makes a fist by accident after a pinch. It must only last long enough to be real.
 */
export class FistDetector {
  wiping = false;
  private since: number | null = null;
  private lastFist = -Infinity;

  /** `fist` is null when no hand was found at all. */
  update(fist: boolean | null, now: number): boolean {
    if (fist) {
      this.since ??= now;
      this.lastFist = now;
      this.wiping ||= now - this.since >= FIST_HOLD_MS;
    } else if (now - this.lastFist > (fist === null && this.wiping ? FIST_LOST_MS : FIST_GAP_MS)) {
      this.since = null;
      this.wiping = false;
    }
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
