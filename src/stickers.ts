import { clamp, dist, type Point } from './geometry';

export const MAX_STICKERS = 12;
/** Half the width of a sticker tile, in glass units. */
export const STICKER_SIZE = 0.085;
/** Past the edge by this much, a sticker has been thrown away. */
const GONE = 0.02;
/** A flick on glass stops quickly. */
const GLIDE_SECONDS = 0.13;

export interface Sticker {
  art: number;
  x: number; y: number;
  vx: number; vy: number;
  angle: number;
  /** Drawn scale and its speed: springs up on arrival and while held. */
  scale: number; growth: number;
  held: boolean;
}

export class Stickers {
  /** Bottom to top. */
  list: Sticker[] = [];

  constructor(private random: () => number = Math.random) {}

  add(art: number, at: Point): boolean {
    if (this.list.length >= MAX_STICKERS) return false;
    this.list.push({
      art, x: at.x, y: at.y, vx: 0, vy: 0,
      angle: (this.random() - 0.5) * 0.5, scale: 0.4, growth: 0, held: false,
    });
    return true;
  }

  /** An uncrowded spot in the upper half, clear of the controls. */
  spot(aspect: number): Point {
    const margin = STICKER_SIZE * 1.1;
    let best = { x: aspect / 2, y: 0.3 };
    let room = -1;
    for (let i = 0; i < 24; i++) {
      const p = { x: margin + this.random() * (aspect - 2 * margin), y: 0.16 + this.random() * 0.4 };
      const gap = Math.min(...this.list.map((s) => dist(s, p)), 1);
      if (gap > room) { room = gap; best = p; }
    }
    return best;
  }

  /** Topmost free sticker under a point. `reach` widens the target for hands. */
  hit(p: Point, reach = 1): Sticker | null {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i];
      if (!s.held && dist(s, p) < STICKER_SIZE * 0.85 * reach) return s;
    }
    return null;
  }

  grab(s: Sticker, at: Point): Grip {
    this.list = [...this.list.filter((o) => o !== s), s];
    s.held = true;
    s.vx = s.vy = 0;
    return new Grip(s, at);
  }

  update(dt: number, aspect: number) {
    const slow = Math.exp(-dt / GLIDE_SECONDS);
    for (const s of this.list) {
      if (!s.held) {
        s.x += s.vx * GLIDE_SECONDS * (1 - slow);
        s.y += s.vy * GLIDE_SECONDS * (1 - slow);
        s.vx *= slow;
        s.vy *= slow;
      }
      // Critically damped, exact for any frame time.
      const target = s.held ? 1.12 : 1;
      const w = 2 * Math.PI / 0.3;
      const from = s.scale - target;
      const b = s.growth + w * from;
      const e = Math.exp(-w * dt);
      s.scale = target + (from + b * dt) * e;
      s.growth = (b - w * (from + b * dt)) * e;
    }
    // Only a sticker that was let go can leave.
    this.list = this.list.filter((s) =>
      s.held || (s.x > -GONE && s.x < aspect + GONE && s.y > -GONE && s.y < 1 + GONE));
  }

  clear() { this.list = []; }

  /** The glass got wider or narrower around its middle: move along, but stay reachable. */
  fit(from: number, to: number) {
    const margin = STICKER_SIZE * 0.6;
    for (const s of this.list) s.x = clamp(s.x + (to - from) / 2, margin, Math.max(margin, to - margin));
  }

  /** For the keyboard: move or remove the one on top. */
  nudge(dx: number, dy: number, aspect: number) {
    const s = this.list.at(-1);
    if (!s || s.held) return;
    s.x = clamp(s.x + dx, 0, aspect);
    s.y = clamp(s.y + dy, 0, 1);
  }
  removeTop() { if (!this.list.at(-1)?.held) this.list.pop(); }
}

/** A sticker in someone's fingers: keeps the grab offset and remembers speed. */
export class Grip {
  private offset: Point;
  private trail: { x: number; y: number; t: number }[] = [];

  constructor(readonly sticker: Sticker, at: Point) {
    this.offset = { x: sticker.x - at.x, y: sticker.y - at.y };
  }

  move(p: Point, now: number) {
    this.sticker.x = p.x + this.offset.x;
    this.sticker.y = p.y + this.offset.y;
    this.trail.push({ ...p, t: now });
    while (this.trail.length > 1 && now - this.trail[0].t > 100) this.trail.shift();
  }

  release(now: number, glide = true) {
    const s = this.sticker;
    s.held = false;
    const recent = this.trail.filter((q) => now - q.t <= 120);
    const a = recent[0];
    const b = recent[recent.length - 1];
    if (!glide || !a || b.t - a.t < 10) return;
    s.vx = ((b.x - a.x) * 1000) / (b.t - a.t);
    s.vy = ((b.y - a.y) * 1000) / (b.t - a.t);
  }
}

// ---- Artwork ---------------------------------------------------------------

type Pen = CanvasRenderingContext2D;
interface Art { name: string; outline: () => Path2D; paint: (c: Pen, outline: Path2D) => void }

const circle = (p: Path2D, x: number, y: number, r: number) => { p.moveTo(x + r, y); p.arc(x, y, r, 0, Math.PI * 2); };
const dot = (c: Pen, x: number, y: number, r: number, color: string) => {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
};
const line = (c: Pen, d: string, color: string, width: number) => {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke(new Path2D(d));
};
const fill = (color: string) => (c: Pen, o: Path2D) => { c.fillStyle = color; c.fill(o); };

/** Drawn on a 200 x 200 square centred on 0,0. */
export const ART: Art[] = [
  {
    name: 'Rubber duck',
    outline: () => new Path2D('M-66 8 C-52 22 -30 18 -20 4 C-34 -14 -34 -66 14 -68 C48 -69 62 -44 57 -26 L78 -18 C80 -6 64 2 50 0 C44 8 62 18 60 38 C56 66 22 70 -8 70 C-50 70 -74 48 -66 8 Z'),
    paint: (c, o) => {
      fill('#ffc83d')(c, o);
      c.save();
      c.clip(o);
      c.fillStyle = '#f0672e';
      c.beginPath();
      c.ellipse(70, -14, 24, 14, 0, 0, Math.PI * 2);
      c.fill();
      c.restore();
      line(c, 'M-38 34 C-26 52 8 52 18 30', '#d9921a', 7);
      dot(c, 28, -40, 7, '#33251a');
    },
  },
  {
    name: 'Heart',
    outline: () => new Path2D('M0 64 C-96 4 -74 -62 -36 -62 C-16 -62 -4 -48 0 -36 C4 -48 16 -62 36 -62 C74 -62 96 4 0 64 Z'),
    paint: (c, o) => { fill('#e5374f')(c, o); line(c, 'M-54 -18 C-54 -34 -46 -42 -36 -43', '#ff9aa6', 9); },
  },
  {
    name: 'Star',
    outline: () => {
      const p = new Path2D();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 33 : 74;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        p.lineTo(Math.cos(a) * r, Math.sin(a) * r + 5);
      }
      p.closePath();
      return p;
    },
    paint: (c, o) => { fill('#ffb72b')(c, o); dot(c, -14, 0, 6, '#5a3b10'); dot(c, 14, 0, 6, '#5a3b10'); line(c, 'M-9 15 C-4 21 4 21 9 15', '#5a3b10', 5); },
  },
  {
    name: 'Flower',
    outline: () => {
      const p = new Path2D();
      for (let i = 0; i < 6; i++) circle(p, Math.cos((i * Math.PI) / 3) * 40, Math.sin((i * Math.PI) / 3) * 40, 27);
      circle(p, 0, 0, 34);
      return p;
    },
    paint: (c, o) => { fill('#f58fb8')(c, o); dot(c, 0, 0, 23, '#ffd65c'); },
  },
  {
    name: 'Smile',
    outline: () => { const p = new Path2D(); circle(p, 0, 0, 66); return p; },
    paint: (c, o) => { fill('#8fd16a')(c, o); dot(c, -23, -14, 8, '#23401a'); dot(c, 23, -14, 8, '#23401a'); line(c, 'M-34 14 C-20 42 20 42 34 14', '#23401a', 9); },
  },
  {
    name: 'Cloud',
    outline: () => new Path2D('M-46 42 C-84 42 -82 -6 -48 -8 C-46 -52 16 -60 28 -20 C66 -30 88 38 44 42 Z'),
    paint: (c, o) => { fill('#7cc4f2')(c, o); line(c, 'M-30 -12 C-26 -28 -12 -34 0 -31', '#d6f0ff', 8); },
  },
  {
    name: 'Moon',
    outline: () => new Path2D('M20 -68 C-34 -72 -70 -34 -66 8 C-62 52 -14 78 28 60 C42 54 52 46 58 36 C6 42 -26 -22 20 -68 Z'),
    paint: (c, o) => { fill('#a58bf0')(c, o); dot(c, -38, 6, 8, '#8468d6'); dot(c, -14, 40, 6, '#8468d6'); dot(c, -26, -28, 5, '#8468d6'); },
  },
  {
    name: 'Lightning',
    outline: () => new Path2D('M16 -72 L-46 12 L-8 12 L-22 72 L46 -18 L6 -18 Z'),
    paint: (c, o) => { fill('#ff7a2f')(c, o); },
  },
];

export const TILE = 256;

/** One sticker with its white die-cut border. */
export function paintArt(c: Pen, art: Art, x: number, y: number, size: number) {
  c.save();
  c.translate(x, y);
  // 240 units per tile leaves a clear margin, so mip levels don't bleed.
  c.scale(size / 240, size / 240);
  c.lineCap = c.lineJoin = 'round';
  const outline = art.outline();
  c.strokeStyle = c.fillStyle = '#fbfaf6';
  c.lineWidth = 24;
  c.stroke(outline);
  c.fill(outline);
  art.paint(c, outline);
  c.restore();
}

/** All artwork in one row, uploaded to the GPU once. */
export function paintAtlas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = TILE * ART.length;
  canvas.height = TILE;
  const c = canvas.getContext('2d')!;
  ART.forEach((art, i) => paintArt(c, art, (i + 0.5) * TILE, TILE / 2, TILE));
  return canvas;
}
