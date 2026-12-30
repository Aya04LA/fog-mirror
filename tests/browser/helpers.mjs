// Real browsers against the built page. Set CHROMIUM to use an installed one.
import { after } from 'node:test';
import { chromium, devices } from 'playwright';
import { createServer, preview } from 'vite';

export { devices };
const servers = [];
const start = async (server) => { servers.push(server); return server.resolvedUrls.local[0]; };
export const built = async () => start(await preview({ preview: { port: 0 }, logLevel: 'warn' }));
export const source = async () => { const s = await createServer({ server: { port: 0 }, logLevel: 'warn' }); await s.listen(); return start(s); };

let browser;
export const problems = [];
/**
 * A page, with every request that goes anywhere else noted in page.outside. It closes with the
 * test `t`: pages left open keep animating and slow down the others.
 */
export async function open(t, url, { init, ...options } = {}) {
  browser ??= await chromium.launch({
    executablePath: process.env.CHROMIUM || undefined,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const context = await browser.newContext({ viewport: { width: 1000, height: 640 }, deviceScaleFactor: 1, ...options });
  t?.after(() => context.close());
  const page = await context.newPage();
  page.outside = [];
  page.on('request', (r) => { if (/^https?:/.test(r.url()) && new URL(r.url()).host !== new URL(url).host) page.outside.push(r.url()); });
  page.on('pageerror', (e) => problems.push(e.message));
  if (init) await page.addInitScript(init);
  await page.goto(url);
  await page.waitForSelector('#welcome.shown');
  return page;
}
after(async () => {
  await browser?.close();
  for (const s of servers) await s.close();
  if (problems.length) throw new Error(`errors in the page: ${problems.join('; ')}`);
});

export const mode = (page) => page.getAttribute('body', 'data-mode');
export const debug = (page) => page.textContent('#debug');
export const hint = (page) => page.textContent('#hint');
export const until = (page, check, arg, timeout = 15000) => page.waitForFunction(check, arg, { timeout });
export const breathe = async (page, check, arg) => {
  await page.dispatchEvent('#breathe', 'pointerdown', { pointerId: 1 }).catch(() => {});
  await until(page, check, arg, 25000);
  await page.dispatchEvent('#breathe', 'pointerup', { pointerId: 1 });
};
export const drag = async (page, points) => {
  await page.mouse.move(...points[0]);
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(...p, { steps: 6 });
  await page.mouse.up();
};

/**
 * Pass as `init` to run the page on its own clock, so a slow computer gives the same result as a
 * fast one. `run` then plays the page until `check` holds and returns how many seconds that took.
 */
export const ownClock = () => {
  let queue = [];
  let now = 1000;
  performance.now = () => now;
  window.requestAnimationFrame = (f) => queue.push(f);
  window.play = (check, limit) => {
    const from = now;
    while (!check() && now - from < limit * 1000) {
      now += 1000 / 30;
      const due = queue;
      queue = [];
      for (const f of due) f(now);
    }
    return (now - from) / 1000;
  };
};
export const run = async (page, check, limit) => {
  const seconds = await page.evaluate(`play(${check}, ${limit})`);
  if (seconds >= limit) throw new Error(`not within ${limit} s: ${check}`);
  return seconds;
};
