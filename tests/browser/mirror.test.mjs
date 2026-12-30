import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { built, debug, devices, drag, hint, mode, open, ownClock, run, until } from './helpers.mjs';

let url;
before(async () => { url = `${await built()}?debug`; });
const { defaultBrowserType: _, ...phone } = devices['iPhone 13'];

describe('mirror', { concurrency: 2 }, () => {
  test('without a camera, the first drag draws in the fog that is already there', async (t) => {
    const p = await open(t, url);
    await p.click('#demo');
    await until(p, () => /Drag to draw/.test(document.querySelector('#hint').textContent));
    assert.ok(parseInt((await debug(p)).match(/fog +(\d+)%/)[1]) > 80);
  });

  test('a message drawn to the very edges can be read by someone without a camera', async (t) => {
    const p = await open(t, url);
    await p.click('#demo');
    await p.click('#message');
    await drag(p, [[30, 100], [30, 400]]);
    await drag(p, [[970, 100], [970, 400]]);
    await p.click('#message-share');
    await until(p, () => location.hash.length > 10);
    const link = p.url();
    // On its own clock: a breath is as long as a breath, however slowly this computer draws.
    const reader = await open(t, link, { viewport: { width: 1200, height: 640 }, init: ownClock });
    assert.match(await reader.textContent('#tagline'), /Someone left you a message/);
    await reader.click('#demo');
    await run(reader, () => /reveal the message/.test(document.querySelector('#hint').textContent), 3);
    await reader.evaluate(() => play(() => false, 1));
    await reader.dispatchEvent('#breathe', 'pointerdown', { pointerId: 1 });
    const seconds = await run(reader, () => /message shown/.test(document.querySelector('#debug').textContent), 6);
    t.diagnostic(`shown after ${seconds.toFixed(1)} s of breath`);
    await reader.dispatchEvent('#breathe', 'pointerup', { pointerId: 1 });
    await run(reader, () => document.querySelector('#message').textContent === 'Write one back', 1);
  });

  test('a message only counts as read once new fog has shown it', async (t) => {
    const p = await open(t, `${url}#m=AQtoZWxsbyB0aGVyZaABAA`);
    await p.click('#demo');
    await p.dispatchEvent('#breathe', 'pointerdown', { pointerId: 1 }); // at once, in the old fog
    let low = 100;
    for (;;) {
      const text = await debug(p);
      low = Math.min(low, parseInt(text.match(/fog +(\d+)%/)[1]));
      if (/message shown/.test(text)) break;
      await p.waitForTimeout(50);
    }
    assert.ok(low < 20, `the glass never cleared: ${low}%`);
    await until(p, () => document.querySelector('#message').textContent === 'Write one back');
    const height = (id) => p.evaluate((i) => document.getElementById(i).offsetHeight, id);
    assert.equal(await height('message'), await height('photo'));
  });

  test('a message can be removed, and a cancelled draft comes back', async (t) => {
    const p = await open(t, url);
    await p.click('#demo');
    await p.click('#message');
    await p.fill('#message-text', 'see you at eight');
    await p.keyboard.press('Escape');
    await p.click('#message');
    assert.equal(await p.inputValue('#message-text'), 'see you at eight');
    await p.click('#message-share');
    await until(p, () => location.hash.length > 5);
    assert.match(await p.textContent('#tagline'), /Your message/);
    await p.click('#message');
    assert.equal(await p.inputValue('#message-text'), '');
    await p.click('#message-remove');
    assert.equal(new URL(p.url()).hash, '');
    await until(p, () => !/message/.test(document.querySelector('#debug').textContent));
  });

  test('links survive punctuation, and broken ones say so', async (t) => {
    const good = 'm=AQJoaWQA';
    const dotted = await open(t, `${url}#${good}.`);
    assert.match(await dotted.textContent('#tagline'), /Someone left you/);
    const broken = await open(t, `${url}#m=AQJoaW`);
    assert.match(await broken.textContent('#tagline'), /incomplete/);
  });

  test('phones hear about fingers, not keys, and everything fits', async (t) => {
    for (const [width, height] of [[320, 568], [390, 664], [750, 340]]) {
      const p = await open(t, url, { ...phone, deviceScaleFactor: 1, viewport: { width, height } });
      const fits = async (panel) => {
        await p.evaluate(async (id) => {
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          await Promise.allSettled(document.getElementById(id).getAnimations().map((a) => a.finished));
        }, panel);
        const out = await p.evaluate((id) => {
          const box = document.getElementById(id).getBoundingClientRect();
          return [...document.querySelectorAll(`#${id}, #${id} button, #${id} input`)].filter((e) => e.offsetWidth && e.type !== 'radio')
            .map((e) => [e.id, e.getBoundingClientRect()])
            .filter(([, r]) => r.left < box.left - 1 || r.right > box.right + 1 || r.top < -1 || r.bottom > innerHeight + 1).map(([id]) => id);
        }, panel);
        assert.deepEqual(out, [], `${panel} at ${width}x${height}`);
      };
      await fits('welcome');
      await p.tap('#demo');
      await until(p, () => /with your finger/.test(document.querySelector('#hint').textContent));
      await fits('toolbar');
      await p.tap('#decorate-open'); await fits('decorate'); await p.tap('#decorate-done');
      await p.tap('#message'); await fits('composer');
      await p.fill('#message-text', 'x'); await p.tap('#message-cancel');
      assert.doesNotMatch(await hint(p), /Space|Shift/);
    }
  });

  test('turning the phone keeps what was drawn, in the middle', async (t) => {
    const p = await open(t, url, { ...phone, deviceScaleFactor: 1, viewport: { width: 390, height: 664 } });
    await p.tap('#demo');
    await drag(p, [[195, 200], [195, 400]]);
    const bright = () => p.evaluate(() => parseInt(document.querySelector('#debug').textContent.match(/fog +(\d+)%/)[1]));
    const before = await bright();
    await p.setViewportSize({ width: 844, height: 390 });
    await p.waitForTimeout(600);
    assert.ok(Math.abs(await bright() - before) < 12);
  });

  test('two fingers wipe a wide patch', async (t) => {
    const p = await open(t, url, { ...phone, deviceScaleFactor: 1, viewport: { width: 390, height: 664 } });
    await p.tap('#demo');
    await until(p, () => /finger/.test(document.querySelector('#hint').textContent));
    const fog = async () => parseInt((await debug(p)).match(/fog +(\d+)%/)[1]);
    const before = await fog();
    const cdp = await p.context().newCDPSession(p);
    const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y ? [{ x: 120, y, id: 1 }, { x: 260, y, id: 2 }] : [] });
    await touch('touchStart', 100);
    for (let y = 130; y < 450; y += 30) await touch('touchMove', y);
    await touch('touchEnd');
    await p.waitForTimeout(300);
    assert.ok(await fog() < before - 25, `${before} -> ${await fog()}`);
  });

  test('keyboard focus follows the panels', async (t) => {
    const p = await open(t, url);
    const focused = () => p.evaluate(() => document.activeElement.id || document.activeElement.name);
    await p.focus('#demo'); await p.keyboard.press('Enter');
    assert.equal(await focused(), 'breathe');
    await p.focus('#message'); await p.keyboard.press('Enter');
    assert.equal(await focused(), 'message-text');
    await p.keyboard.press('Escape');
    assert.equal(await focused(), 'message');
    await p.focus('#decorate-open'); await p.keyboard.press('Enter');
    assert.equal(await focused(), 'mood');
    await p.focus('#sticker-tray button'); await p.keyboard.press('Enter'); await p.keyboard.press('ArrowLeft');
    await p.keyboard.press('Escape');
    assert.equal(await focused(), 'decorate-open');
    await p.focus('#photo'); await p.keyboard.press('Enter');
    await until(p, () => document.activeElement.id === 'photo-save');
  });

  test('without WebGL2 it says so', async (t) => {
    const p = await open(t, url, { init: () => { HTMLCanvasElement.prototype.getContext = ((old) => function (type, ...rest) { return type === 'webgl2' ? null : old.call(this, type, ...rest); })(HTMLCanvasElement.prototype.getContext); } });
    assert.ok(await p.isVisible('#error'));
    assert.match(await p.textContent('#error'), /WebGL2/);
    const { problems } = await import('./helpers.mjs');
    problems.splice(problems.findIndex((m) => /WebGL2/.test(m)), 1); // this error is the point
  });

  test('losing the graphics card keeps the page, the draft and the stickers', async (t) => {
    const p = await open(t, url);
    await p.click('#demo');
    await p.click('#message');
    await p.fill('#message-text', 'still here');
    for (let i = 0; i < 2; i++) {
      await p.evaluate(async () => {
        const lose = document.querySelector('#glass').getContext('webgl2').getExtension('WEBGL_lose_context') ?? window.lose;
        window.lose = lose;
        lose.loseContext();
        await new Promise((r) => setTimeout(r, 200));
        lose.restoreContext();
        await new Promise((r) => setTimeout(r, 300));
      });
    }
    assert.equal(await p.inputValue('#message-text'), 'still here');
    assert.equal(await mode(p), 'demo');
    assert.equal(await p.evaluate(() => document.querySelector('#glass').getContext('webgl2').getError()), 0);
  });
});
