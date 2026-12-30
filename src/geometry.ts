/**
 * Glass space: x in [0, aspect], y in [0, 1], origin top-left. Using height
 * units on both axes keeps circles round and distances isotropic everywhere.
 */
export interface Point { x: number; y: number }

/** A round brush swept from (x0,y0) to (x1,y1). */
export interface Segment { x0: number; y0: number; x1: number; y1: number; r: number }

export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Map a normalized camera point to the glass, matching the shader: the video is
 * scaled to cover the screen (cropping the overflow) and mirrored.
 */
export function videoToGlass(p: Point, videoAspect: number, glassAspect: number): Point {
  let x = p.x;
  let y = p.y;
  if (glassAspect > videoAspect) y = 0.5 + ((y - 0.5) * glassAspect) / videoAspect;
  else x = 0.5 + ((x - 0.5) * videoAspect) / glassAspect;
  return { x: (1 - x) * glassAspect, y };
}

export function distToSegment(px: number, py: number, s: Segment): number {
  const dx = s.x1 - s.x0;
  const dy = s.y1 - s.y0;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : clamp(((px - s.x0) * dx + (py - s.y0) * dy) / len2, 0, 1);
  return Math.hypot(px - s.x0 - t * dx, py - s.y0 - t * dy);
}

export const FOG_HEIGHT = 720;
/** Width of the fog map in pixels. Capped, because GPUs refuse textures that are too wide. */
export const fogWidth = (aspect: number) => clamp(Math.round(FOG_HEIGHT * aspect), 1, 4096);
