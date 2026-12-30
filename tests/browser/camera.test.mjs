import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { breathe, built, debug, hint, mode, open, until } from './helpers.mjs';

let url;
before(async () => { url = `${await built()}?debug`; });
/** Remembers every camera and microphone track the page is given. */
const watchTracks = () => {
  window.tracks = [];
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => { if (window.wait) await window.wait; const s = await real(c); window.tracks.push(...s.getTracks()); return s; };
};
const live = (page) => page.evaluate(() => window.tracks.filter((t) => t.readyState === 'live').length);

describe('camera', { concurrency: 2 }, () => {
  test('runs, sends nothing to anyone, and lets go of the camera', { timeout: 100_000 }, async (t) => {
    // MediaPipe reports about once a minute. Make its minutes shorter.
    const p = await open(t, url, { init: `(${watchTracks})(); for (const name of ['setTimeout', 'setInterval']) { const real = window[name]; window[name] = (f, ms, ...a) => real(f, ms >= 20000 ? ms / 20 : ms, ...a); }` });
    const refused = [];
    p.on('console', (m) => { if (/Content Security Policy/.test(m.text())) refused.push(m.text()); });
    await p.click('#start');
    await until(p, () => /vision +[1-9]/.test(document.querySelector('#debug').textContent), null, 40_000);
    assert.equal(await live(p), 2);
    await breathe(p, () => /fog +[1-9]/.test(document.querySelector('#debug').textContent));
    for (let i = 0; i < 60 && !refused.some((m) => /googleapis/.test(m)); i++) await p.waitForTimeout(1000);
    assert.ok(refused.some((m) => /googleapis/.test(m)), 'the report should have been tried, and refused');
    assert.deepEqual(p.outside, []);
    await p.click('#stop');
    assert.equal(await live(p), 0);
  });

  test('after a slow download, it still asks for a breath first', async (t) => {
    const p = await open(t, url, { init: () => { const real = performance.now.bind(performance); window.skip = 0; performance.now = () => real() + window.skip; } });
    let go;
    const slow = new Promise((r) => { go = r; });
    await p.route('**/models/*', async (r) => { await slow; await r.continue(); });
    await p.click('#start');
    await until(p, () => /Getting ready/.test(document.querySelector('#hint').textContent));
    await p.evaluate(() => { window.skip = 20000; });
    go();
    await until(p, () => /breathe out/.test(document.querySelector('#hint').textContent), null, 40_000);
  });

  test('without hand tracking the mirror still works', async (t) => {
    const p = await open(t, url);
    await p.route('**/models/hand_landmarker.task', (r) => r.abort());
    await p.click('#start');
    await until(p, () => /couldn’t load/.test(document.querySelector('#hint').textContent));
    assert.equal(await mode(p), 'camera');
    await breathe(p, () => /fog +[1-9]/.test(document.querySelector('#debug').textContent));
  });

  test('a camera that was stopped cannot interrupt the demo', async (t) => {
    const p = await open(t, url);
    let fail;
    const failed = new Promise((r) => { fail = r; });
    await p.route('**/models/*', async (r) => { await failed; await r.abort(); });
    await p.click('#start');
    await until(p, () => document.body.dataset.mode === 'camera');
    await p.click('#stop');
    await p.click('#demo');
    fail();
    await p.waitForTimeout(1000);
    assert.equal(await mode(p), 'demo');
    assert.doesNotMatch(await hint(p), /couldn’t/);
  });

  test('the demo works while the browser is still asking, and a late yes is turned off', async (t) => {
    const p = await open(t, url, { init: watchTracks });
    await p.evaluate(() => { window.wait = new Promise((r) => { window.answer = r; }); });
    await p.click('#start');
    await p.click('#demo');
    assert.equal(await mode(p), 'demo');
    await p.evaluate(() => window.answer());
    await until(p, () => window.tracks.length > 0);
    await p.waitForTimeout(300);
    assert.equal(await live(p), 0);
    assert.equal(await mode(p), 'demo');
  });

  test('sound that fails to start does not stop the camera', async (t) => {
    const p = await open(t, url, { init: () => { AudioContext.prototype.createMediaStreamSource = () => { throw new Error('no audio'); }; } });
    await p.click('#start');
    await until(p, () => document.body.dataset.mode === 'camera');
    assert.match(await debug(p), /no mic/);
  });

  test('a forgotten tab turns the camera off', async (t) => {
    const p = await open(t, url, { init: `(${watchTracks})(); const wait = window.setTimeout; window.setTimeout = (f, ms, ...a) => wait(f, ms === 60000 ? 300 : ms, ...a);` });
    await p.click('#start');
    await until(p, () => document.body.dataset.mode === 'camera');
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await until(p, () => document.body.dataset.mode === 'intro');
    assert.equal(await live(p), 0);
    assert.match(await p.textContent('#error'), /while you were away/);
  });
});
