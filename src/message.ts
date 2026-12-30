import { clamp, dist, fogWidth, type Point } from './geometry';

/**
 * A hidden message. Stroke points are in glass units measured from the middle of
 * the glass, so a message written on a laptop lands in the middle of a phone.
 */
export interface Message {
  text: string;
  strokes: Point[][];
  /** Aspect of the glass it was written on, so text and drawing keep their proportions. */
  width: number;
}

export const MAX_TEXT = 60;
export const MAX_POINTS = 1200;
export const MAX_STROKES = 200;
const VERSION = 1;
const GRID = 400;
const LIMIT = 4;
const MIN_STEP = 0.006;

export const isEmpty = (m: Message) => !m.text.trim() && m.strokes.length === 0;

/** Drop samples too close together to see. Always keeps both ends. */
export function thin(stroke: readonly Point[]): Point[] {
  return stroke.reduce<Point[]>((kept, p, i) => {
    if (!kept.length || i === stroke.length - 1 || dist(p, kept[kept.length - 1]) >= MIN_STEP) kept.push(p);
    return kept;
  }, []);
}

/** Pack into URL-safe base64: quantized points, delta-coded as varints. */
export function encode(m: Message): string {
  const bytes: number[] = [VERSION];
  const unsigned = (v: number) => {
    while (v > 127) { bytes.push((v & 127) | 128); v >>>= 7; }
    bytes.push(v);
  };
  const signed = (v: number) => unsigned(v < 0 ? -v * 2 - 1 : v * 2);
  const text = new TextEncoder().encode([...m.text.trim()].slice(0, MAX_TEXT).join(''));
  unsigned(text.length);
  bytes.push(...text);
  unsigned(Math.round(clamp(m.width, 0.2, 2 * LIMIT) * 100));
  let budget = MAX_POINTS;
  const strokes = m.strokes.map(thin).filter((s) => s.length).slice(0, MAX_STROKES)
    .map((s) => { const cut = s.slice(0, budget); budget -= cut.length; return cut; })
    .filter((s) => s.length);
  unsigned(strokes.length);
  for (const s of strokes) {
    unsigned(s.length);
    let x = 0;
    let y = 0;
    for (const p of s) {
      const nx = Math.round(clamp(p.x, -LIMIT, LIMIT) * GRID);
      const ny = Math.round(clamp(p.y, -LIMIT, LIMIT) * GRID);
      signed(nx - x);
      signed(ny - y);
      x = nx;
      y = ny;
    }
  }
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Links come from anywhere, so anything malformed or oversized is simply no message. */
export function decode(code: string): Message | null {
  try {
    if (code.length > 12000) return null;
    const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    let at = 0;
    const byte = () => { if (at >= bytes.length) throw new Error('truncated'); return bytes[at++]; };
    const unsigned = () => {
      let v = 0;
      for (let shift = 0; shift < 28; shift += 7) {
        const b = byte();
        v |= (b & 127) << shift;
        if (b < 128) return v;
      }
      throw new Error('varint too long');
    };
    const signed = () => { const v = unsigned(); return v & 1 ? -(v + 1) / 2 : v / 2; };
    if (byte() !== VERSION) return null;
    const length = unsigned();
    if (length > MAX_TEXT * 4 || at + length > bytes.length) return null;
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(at, (at += length)));
    if ([...text].length > MAX_TEXT) return null;
    const width = unsigned() / 100;
    if (width < 0.2 || width > 2 * LIMIT) return null;
    const count = unsigned();
    if (count > MAX_STROKES) return null;
    let budget = MAX_POINTS;
    const strokes: Point[][] = [];
    for (let i = 0; i < count; i++) {
      const n = unsigned();
      if ((budget -= n) < 0) return null;
      let x = 0;
      let y = 0;
      strokes.push(Array.from({ length: n }, () => {
        x += signed();
        y += signed();
        if (Math.abs(x) > LIMIT * GRID || Math.abs(y) > LIMIT * GRID) throw new Error('off the glass');
        return { x: x / GRID, y: y / GRID };
      }));
    }
    const message = { text, strokes, width };
    return isEmpty(message) ? null : message;
  } catch {
    return null;
  }
}

/** Wrap by character count, not pixels, so every screen breaks lines alike. */
export function wrap(text: string, max = 12): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    let chars = [...word];
    if (line && [...line].length + 1 + chars.length > max) { lines.push(line); line = ''; }
    while (chars.length > max) { lines.push(chars.slice(0, max).join('')); chars = chars.slice(max); }
    line = line ? `${line} ${chars.join('')}` : chars.join('');
  }
  if (line) lines.push(line);
  return lines;
}

export const FONT = '"Patrick Hand", "Segoe Print", "Bradley Hand", "Chalkboard SE", cursive';

/** The painted message, and how far it reaches from the middle of the glass. */
export interface Mask { canvas: HTMLCanvasElement; halfWidth: number; halfHeight: number }

/** White where a finger touched the glass. On the glass it was written on, it lands
 * exactly where it was drawn; on a narrower one it shrinks to fit. */
export function paintMask(m: Message, aspect: number, brush: number): Mask {
  const canvas = document.createElement('canvas');
  canvas.height = 720;
  // Very wide windows get fewer pixels per unit instead of a texture the GPU refuses.
  canvas.width = fogWidth(aspect);
  const c = canvas.getContext('2d')!;
  c.fillRect(0, 0, canvas.width, canvas.height);
  const lines = wrap(m.text);
  c.font = `100px ${FONT}`;
  const widest = Math.max(1, ...lines.map((l) => c.measureText(l).width)) / 100;
  // Small enough that one long breath covers it.
  const size = Math.min(0.12, 0.62 / Math.max(1, lines.length), (m.width * 0.9) / widest);
  const halfText = lines.length ? (widest * size) / 2 : 0;
  const halfStrokes = m.strokes.flat().reduce((w, p) => Math.max(w, Math.abs(p.x) + brush), 0);
  const narrower = aspect < m.width - 0.01;
  const fit = narrower ? Math.min(1, (aspect * 0.47) / Math.max(halfText, halfStrokes, 1e-6)) : 1;
  c.translate(canvas.width / 2, canvas.height / 2);
  c.scale((canvas.width / aspect) * fit, 720 * fit);
  c.strokeStyle = c.fillStyle = '#fff';
  c.lineWidth = brush * 1.8;
  c.lineCap = c.lineJoin = 'round';
  for (const s of m.strokes) {
    if (!s.length) continue;
    c.beginPath();
    c.moveTo(s[0].x, s[0].y);
    for (let i = 1; i < s.length - 1; i++) {
      c.quadraticCurveTo(s[i].x, s[i].y, (s[i].x + s[i + 1].x) / 2, (s[i].y + s[i + 1].y) / 2);
    }
    c.lineTo(s[s.length - 1].x, s[s.length - 1].y);
    c.stroke();
  }
  c.scale(size / 100, size / 100);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  // Thickened to about the width of a finger.
  c.lineWidth = 7;
  lines.forEach((l, i) => {
    const y = (i - (lines.length - 1) / 2) * 120;
    c.fillText(l, 0, y);
    c.strokeText(l, 0, y);
  });
  const tallest = m.strokes.flat().reduce((h, p) => Math.max(h, Math.abs(p.y) + brush), lines.length * size * 0.6);
  return { canvas, halfWidth: Math.max(halfText, halfStrokes) * fit, halfHeight: tallest * fit };
}
