import type { Point } from './geometry';

/** A dim bathroom with vanity bulbs: something to reflect when there is no camera. */
export function paintRoom(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const c = canvas.getContext('2d')!;
  const wall = c.createLinearGradient(0, 0, 0, 720);
  wall.addColorStop(0, '#2c5a5c');
  wall.addColorStop(1, '#0f2a30');
  c.fillStyle = wall;
  c.fillRect(0, 0, 1280, 720);
  c.strokeStyle = 'rgba(8, 26, 30, 0.55)';
  c.lineWidth = 3;
  for (let row = 0; row < 12; row++) {
    for (let col = -1; col < 11; col++) c.strokeRect(col * 128 + (row % 2) * 64, row * 62, 128, 62);
  }
  // Towel on a rail
  c.fillStyle = '#c9a06a';
  c.fillRect(90, 330, 300, 8);
  c.fillStyle = '#b5523f';
  c.fillRect(140, 326, 190, 300);
  c.fillStyle = 'rgba(255, 230, 205, 0.55)';
  c.fillRect(140, 560, 190, 12);
  c.fillRect(140, 582, 190, 5);
  // Plant on a shelf
  c.fillStyle = '#7a5a3c';
  c.fillRect(890, 540, 320, 16);
  c.fillStyle = '#e4d8c3';
  c.fillRect(1010, 455, 90, 85);
  for (let i = 0; i < 11; i++) {
    c.save();
    c.translate(1055, 462);
    c.rotate(-1.25 + i * 0.25);
    c.fillStyle = i % 2 ? '#4f8a53' : '#2f6a42';
    c.beginPath();
    c.ellipse(0, -88, 17, 92, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }
  for (let i = 0; i < 6; i++) {
    const x = 215 + i * 170;
    const glow = c.createRadialGradient(x, 80, 8, x, 80, 210);
    glow.addColorStop(0, 'rgba(255, 214, 150, 0.95)');
    glow.addColorStop(0.18, 'rgba(255, 190, 110, 0.45)');
    glow.addColorStop(1, 'rgba(255, 170, 90, 0)');
    c.fillStyle = glow;
    c.fillRect(x - 210, 0, 420, 300);
    c.fillStyle = '#fff3da';
    c.beginPath();
    c.arc(x, 80, 25, 0, Math.PI * 2);
    c.fill();
  }
  return canvas;
}

const HA: [number, number][][] = [
  [[0.02, 0], [0, 0.3], [0, 0.65], [0.01, 1]],
  [[0.01, 0.66], [0.12, 0.48], [0.28, 0.43], [0.4, 0.52], [0.43, 0.7], [0.44, 1]],
  [[1.08, 0.53], [0.94, 0.43], [0.78, 0.49], [0.69, 0.71], [0.76, 0.93], [0.9, 1], [1.04, 0.88], [1.1, 0.62]],
  [[1.1, 0.45], [1.09, 0.7], [1.12, 0.9], [1.22, 1]],
];

/** "ha", finger-written, on the upper part of the glass. */
export function handwriting(aspect: number, middle = aspect / 2): Point[][] {
  const size = Math.min(0.32, (aspect * 0.6) / 1.22);
  return HA.map((stroke) => stroke.map(([x, y]) => ({
    x: middle + (x - 0.61) * size,
    y: 0.13 + y * size,
  })));
}
