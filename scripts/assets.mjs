// Everything the page needs is served from its own address, so nothing about a visitor goes to
// anyone else. This fetches what is too big for the repo: MediaPipe's runtime (from the npm
// package) and its two models (from Google, checked against known hashes).
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const PACKAGE = 'node_modules/@mediapipe/tasks-vision';
mkdirSync('public/wasm', { recursive: true });
// The package also ships variants that this page never asks for, 50 MB of them.
for (const file of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) copyFileSync(`${PACKAGE}/wasm/${file}`, `public/wasm/${file}`);
mkdirSync('public/licenses', { recursive: true });
for (const file of ['LICENSE', 'NOTICE']) copyFileSync(`${PACKAGE}/${file}`, `public/licenses/mediapipe-${file}.txt`);
copyFileSync('node_modules/@fontsource/patrick-hand/LICENSE', 'public/licenses/patrick-hand-OFL.txt');

const MODELS = {
  hand_landmarker: 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1',
  face_landmarker: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
};
const hash = (data) => createHash('sha256').update(data).digest('hex');
mkdirSync('public/models', { recursive: true });
for (const [name, expected] of Object.entries(MODELS)) {
  const path = `public/models/${name}.task`;
  if (existsSync(path) && hash(readFileSync(path)) === expected) continue;
  const response = await fetch(`https://storage.googleapis.com/mediapipe-models/${name}/${name}/float16/1/${name}.task`);
  if (!response.ok) throw new Error(`Could not download ${name}: ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (hash(data) !== expected) throw new Error(`${name} is not the file this was built for.`);
  writeFileSync(path, data);
}
