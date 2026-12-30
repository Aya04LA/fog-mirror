// The fog on the graphics card itself, frame by frame.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { open, source } from './helpers.mjs';

let page;
before(async () => {
  page = await open(null, await source());
  await page.evaluate(async () => {
    const { Glass } = await import('/src/glass.ts');
    const { FogGrid } = await import('/src/fog-model.ts');
    window.make = (width = 300, height = 200) => {
      const canvas = document.createElement('canvas');
      const glass = new Glass(canvas);
      const picture = document.createElement('canvas');
      picture.width = 32; picture.height = 18; picture.getContext('2d').fillRect(0, 0, 32, 18);
      glass.setImage(picture, 32, 18);
      glass.resize(width, height);
      const gl = canvas.getContext('webgl2');
      const look = { frost: 0, night: 0, time: 0, creep: 0, stickers: [] };
      const at = (x, y) => {
        const fog = glass.fog[0], out = new Float32Array(4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fog.buffer);
        gl.readPixels(Math.floor((x / glass.aspect) * fog.width), Math.floor((1 - y) * fog.height), 1, 1, gl.RGBA, gl.FLOAT, out);
        return out[0];
      };
      return { glass, look, at, gl, grid: new FogGrid(glass.aspect) };
    };
  });
});

test('fog clears equally fast on every screen', async () => {
  const left = await page.evaluate(() => [30, 60, 144].map((hz) => {
    const { glass, look, at } = make(30, 20);
    glass.fill(1.4);
    for (let i = 0; i < 2 * hz; i++) glass.render(0.02 / hz, null, [], look);
    return at(0.7, 0.5);
  }));
  for (const v of left) assert.ok(Math.abs(v - 1.36) < 0.01, `${left}`);
});

test('a fast pen is drawn at once', async () => {
  const fog = await page.evaluate(() => {
    const { glass, look, at } = make(60, 40);
    glass.fill(1);
    glass.wipe(Array.from({ length: 300 }, (_, i) => ({ x0: i / 250, y0: 0.5, x1: (i + 1) / 250, y1: 0.5, r: 0.03 })));
    glass.render(0, null, [], look);
    return at(1.15, 0.5);
  });
  assert.equal(fog, 0);
});

test('turning the glass moves the fog without stretching it', async () => {
  const r = await page.evaluate(() => {
    const { glass, look, at, gl } = make(200, 400);
    glass.fill(1);
    glass.wipe([{ x0: 0.25, y0: 0.5, x1: 0.25, y1: 0.5, r: 0.05 }]);
    glass.render(0, null, [], look);
    glass.resize(800, 400);
    return [at(1, 0.5), at(1.08, 0.5), at(0.02, 0.5), at(1.98, 0.5), gl.getError()];
  });
  assert.deepEqual(r, [0, 1, 1, 1, 0]);
});

test('a window that is far too wide still works', async () => {
  assert.equal(await page.evaluate(() => { const { glass, look, gl } = make(3000, 40); glass.render(0, null, [], look); return gl.getError(); }), 0);
});

test('frost grows where the page thinks it does', async () => {
  const pairs = await page.evaluate(() => {
    const { glass, look, at, grid } = make(300, 200);
    look.creep = 0.09 / 30;
    for (let i = 0; i < 240; i++) { glass.render(0, null, [], look); grid.creep(look.creep); }
    const out = [];
    for (let r = 1; r < 48; r += 6) for (let c = 1; c < 72; c += 5) out.push([at((c + 0.5) / 48, (r + 0.5) / 48), grid.at((c + 0.5) / 48, (r + 0.5) / 48)]);
    return out;
  });
  assert.ok(pairs.some(([a]) => a > 0.5) && pairs.some(([a]) => a === 0));
  for (const [gpu, cpu] of pairs) assert.ok(Math.abs(gpu - cpu) < 0.05, `${gpu} ${cpu}`);
});
