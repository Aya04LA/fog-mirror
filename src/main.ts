import '@fontsource/patrick-hand/400.css';
import './style.css';
import { BreathDetector, readMouth, type Mouth, type Sound } from './breath';
import { Drips } from './drips';
import { BREATH_RATE, EVAPORATION, FogGrid, type Breath } from './fog-model';
import { dist, videoToGlass, type Point, type Segment } from './geometry';
import { Glass } from './glass';
import { decode, encode, FONT, isEmpty, MAX_POINTS, MAX_STROKES, paintMask, type Mask, type Message } from './message';
import { MoodBlend, type MoodName } from './moods';
import { FistDetector, isFist, isOpenPalm, PalmDetector, palmPoint, palmRadius, straightness } from './palm';
import { PinchDetector, pinchPoint, pinchRatio } from './pinch';
import { handwriting, paintRoom } from './scene';
import { Ear, Eye, openStream, type Hand, type Sight } from './sensors';
import { OneEuro, PenFilter, Stroke } from './smoothing';
import { ART, paintArt, Stickers, type Grip } from './stickers';

const BRUSH = 0.02;
/** Shift + drag: the mouse's version of a palm. */
const WIDE_BRUSH = 0.09;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('glass');
const video = $<HTMLVideoElement>('video');
const cursor = $('cursor');
const hint = $('hint');
const debug = new URLSearchParams(location.search).has('debug') ? $('debug') : null;
/** Fingers rather than a mouse and keyboard: other words, and the system's share sheet. */
const touch = matchMedia('(pointer: coarse)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

type Mode = 'intro' | 'starting' | 'camera' | 'demo';
let mode: Mode = 'intro';

let glass: Glass;
try {
  glass = new Glass(canvas);
} catch (error) {
  showError((error as Error).message);
  document.body.dataset.mode = 'unsupported';
  $('welcome').classList.add('shown');
  throw error;
}
const room = paintRoom();
const grid = new FogGrid(1);
const drips = new Drips();
const breath = new BreathDetector();
const mood = new MoodBlend();
const stickers = new Stickers();

let stream: MediaStream | null = null;
let ear: Ear | null = null;
let eye: Eye | null = null;
let eyeLoading: Promise<Eye> | null = null;
let tracking: 'loading' | 'ready' | 'failed' = 'loading';

// ---- Fog and strokes -------------------------------------------------------

function wipe(segments: Segment[], dripping = 1) {
  glass.wipe(segments);
  for (const s of segments) {
    const water = grid.wipe(s);
    if (!reducedMotion.matches && !draft && mood.target.drips) drips.collect({ x: s.x1, y: s.y1 }, water * dripping);
  }
}

function resize() {
  const before = glass.aspect;
  glass.resize(canvas.clientWidth, canvas.clientHeight);
  grid.resize(glass.aspect);
  stickers.fit(before, glass.aspect);
  drips.shift((glass.aspect - before) / 2);
  applyMessage();
}

// ---- Hidden message --------------------------------------------------------

/** The message on this mirror; breath reveals it. */
let message: Message | null = null;
/** The message being written, or null when not composing. */
let draft: Message | null = null;
/** A cancelled draft, in case that was a mistake. */
let kept: Message | null = null;
let mask: Mask | null = null;
/** The link this person made themselves. */
let ownCode = '';
/** Breath has uncovered all of the message. */
let revealed = false;

function applyMessage() {
  const shown = draft ?? message;
  glass.reveal = draft !== null;
  mask = shown && !isEmpty(shown) ? paintMask(shown, glass.aspect, BRUSH) : null;
  glass.setSecret(mask && mask.canvas);
  // The handwriting loads when it is first needed.
  if (shown?.text && !document.fonts.check(`100px ${FONT}`, shown.text)) {
    document.fonts.load(`100px ${FONT}`, shown.text).then((faces) => {
      if (!faces.length) return;
      if (draft) redrawDraft();
      else applyMessage();
    }, () => {});
  }
}

/** How wide a breath has to spread from `at` to bring out the whole message. */
function messageReach(at: Point): number {
  if (!message || !mask) return 0;
  return Math.hypot(Math.abs(at.x - glass.aspect / 2) + mask.halfWidth, Math.abs(at.y - 0.5) + mask.halfHeight);
}

const messageIsMine = () => location.hash === `#m=${ownCode}`;

/** Fog over everything, so undone strokes and deleted letters disappear. */
function redrawDraft() {
  applyMessage();
  glass.fill(1);
  grid.fill(1);
}

/** Starts recording a stroke; the returned function adds points to it. */
function record(): (p: Point) => boolean {
  if (!draft) return () => true;
  const stroke: Point[] = [];
  const target = draft;
  let last: Point | null = null;
  return (p) => {
    if (draft !== target) return false;
    // Thin as we go, so the limit counts points that will be in the link.
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < 0.006) return true;
    if (isFull(target, last === null)) return false;
    if (!last) target.strokes.push(stroke);
    last = p;
    stroke.push({ x: p.x - glass.aspect / 2, y: p.y - 0.5 });
    return true;
  };
}

const isFull = (m: Message, newStroke = true) =>
  m.strokes.flat().length >= MAX_POINTS || (newStroke && m.strokes.length >= MAX_STROKES);

const messageInput = $<HTMLInputElement>('message-text');

function compose() {
  if (!running()) return;
  cancelPhoto();
  closePhoto();
  decorating = false;
  draft = { text: '', strokes: [], ...kept, width: glass.aspect };
  messageInput.value = draft.text;
  $('message-remove').hidden = !message;
  clearing = 0;
  drips.clear();
  redrawDraft();
  showPanels();
  messageInput.focus();
}

function endCompose() {
  kept = draft && !isEmpty(draft) ? draft : null;
  draft = null;
  handPen.end();
  for (const { grip } of pointers.values()) grip?.release(0, false);
  pointers.clear();
  applyMessage();
  clearing = 0.5;
  showPanels($('message'));
}

function removeMessage() {
  history.replaceState(null, '', location.pathname + location.search);
  readLink();
  endCompose();
  say('The message is gone from this mirror');
}

async function shareMessage() {
  if (!draft || isEmpty(draft)) {
    say('Type or draw something first');
    return;
  }
  const code = encode(draft);
  // The address bar holds the link too, in case copying is blocked.
  history.replaceState(null, '', `#m=${code}`);
  ownCode = code;
  readLink();
  const url = location.href;
  endCompose();
  kept = null;
  hasBreathed = hasDrawn = false;
  if (touch.matches && navigator.share) {
    try {
      await navigator.share({ title: 'Fog Mirror', text: 'Breathe on the glass…', url });
      say('Breathe to see what they’ll see');
      return;
    } catch (error) {
      if ((error as DOMException).name === 'AbortError') {
        say('Not sent. The link is in your address bar');
        return;
      }
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    say('Link copied. Breathe to see what they’ll see');
  } catch {
    say('Couldn’t copy. The link is in your address bar');
  }
}

function readLink() {
  // Chat apps like to pull the punctuation after a link into it.
  const code = /^#m=([\w-]*)/.exec(location.hash)?.[1];
  message = decode(code ?? '');
  revealed = false;
  $('tagline').textContent = message && messageIsMine() ? 'Your message is on the glass. Breathe to see it.'
    : message ? 'Someone left you a message. Breathe on the glass to read it.'
      : code !== undefined ? 'This message link is incomplete. Ask for it again, or just breathe and draw.'
        : 'Breathe on the glass, then draw in the fog.';
  if (!draft) applyMessage();
}
addEventListener('hashchange', readLink);
messageInput.addEventListener('input', () => {
  if (!draft) return;
  draft.text = messageInput.value;
  redrawDraft();
});
messageInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) void shareMessage(); });

// ---- Photo -----------------------------------------------------------------

let photoRun = 0;
let photoBlob: Blob | null = null;
let capture = false;

function cancelPhoto() {
  photoRun++;
  $('countdown').hidden = true;
  $('photo').textContent = 'Photo';
}

/** Counts down so there is time to get back into position. */
async function takePhoto() {
  if (!$('countdown').hidden) return cancelPhoto();
  closePhoto();
  const run = ++photoRun;
  $('photo').textContent = 'Cancel';
  for (const n of ['3', '2', '1']) {
    $('countdown').textContent = n;
    $('countdown').hidden = false;
    await new Promise((r) => setTimeout(r, 1000));
    if (run !== photoRun) return;
  }
  cancelPhoto();
  capture = true;
}

/** Must run right after drawing: the browser discards the WebGL image afterwards. */
function capturePhoto() {
  capture = false;
  $('flash').classList.remove('go');
  void $('flash').offsetWidth;
  $('flash').classList.add('go');
  canvas.toBlob((blob) => {
    if (!blob || !running()) return;
    closePhoto();
    photoBlob = blob;
    const url = URL.createObjectURL(blob);
    $<HTMLImageElement>('photo-image').src = url;
    $<HTMLAnchorElement>('photo-save').href = url;
    $('photo-share').hidden = !navigator.canShare?.({ files: [photoFile(blob)] });
    showPanels();
  }, 'image/jpeg', 0.92);
}

const photoFile = (blob: Blob) => new File([blob], 'fog-mirror.jpg', { type: blob.type });

function closePhoto() {
  if (!photoBlob) return;
  URL.revokeObjectURL($<HTMLAnchorElement>('photo-save').href);
  photoBlob = null;
  showPanels($('photo'));
}

// ---- Title screen ----------------------------------------------------------

let clearing = 0;
let intro: Point[] = [];
let introStrokes: Point[][] = [];
const introPen = new Stroke(BRUSH * 1.15);

function showIntroFog() {
  glass.setImage(room, room.width, room.height);
  drips.clear();
  introPen.end();
  glass.fill(1);
  grid.fill(1);
  // Beside the card when there's no room above it.
  const beside = matchMedia('(max-height: 30rem) and (orientation: landscape)').matches;
  introStrokes = handwriting(glass.aspect, glass.aspect * (beside ? 0.25 : 0.5));
  intro = [];
  if (reducedMotion.matches) while (writeIntro());
}

/** Writes one more point of the title. Returns false when finished. */
function writeIntro(): boolean {
  if (!intro.length) {
    wipe(introPen.end());
    const next = introStrokes.shift();
    if (!next) return false;
    intro = next;
  }
  wipe(introPen.add(intro.shift()!));
  return true;
}

// ---- Pen: pinch in the air, or a pointer on the glass ----------------------

const pinch = new PinchDetector();
const palm = new PalmDetector();
const fist = new FistDetector();
const handPen = new Stroke(BRUSH);
const palmPen = new Stroke(WIDE_BRUSH);
const palmX = new OneEuro();
const palmY = new OneEuro();
let handTrace = record();
let handGrip: Grip | null = null;
let handWasDown = false;
let pinchGap: number | null = null;
let hasWiped = false;
let drawnAt = 0;
const penFilter = new PenFilter();
let handSeen = false;
let hasDrawn = false;
let hasBreathed = false;

let fingers: number[] | null = null;

function followHand(seen: Hand | null, aspect: number, now: number, dt: number) {
  const hand = seen && seen.points;
  fingers = debug && seen && straightness(seen.world);
  pinchGap = hand && pinchRatio(hand, aspect);
  const closed = seen && !draft && isFist(seen.world, fist.wiping);
  const wasScrubbing = fist.wiping;
  const scrubbing = fist.update(closed, now);
  // A fist also brings thumb and index together, so it must not start a line.
  const down = pinch.update(scrubbing || (closed && !pinch.pinched) ? Infinity : pinchGap, now);
  if (down) palm.block(now);
  const center = hand && !draft && (scrubbing || isOpenPalm(hand, aspect))
    ? videoToGlass(palmPoint(hand), aspect, glass.aspect) : null;
  const wasArmed = palm.armed;
  const wiping = palm.update(scrubbing ? null : center, now) || scrubbing;
  if (hand) {
    const raw = videoToGlass(pinchPoint(hand), aspect, glass.aspect);
    if (penFilter.jumped(raw)) {
      // Don't draw a line across the glass to wherever the hand turned up.
      penFilter.reset();
      wipe(handPen.end());
    }
    const p = penFilter.next(raw, dt);
    if (down) {
      if (!handWasDown) handGrip = grabSticker(p, 1.25);
      if (handGrip) handGrip.move(p, now);
      else if (!pinch.lifting) {
        if (!handPen.active) handTrace = record();
        if (handTrace(p)) wipe(handPen.add(p));
        noteDrawing();
      }
    }
    const h = canvas.clientHeight;
    let at = p;
    let scale = down ? 1 : 2.4 - 1.2 * pinch.closeness;
    if ((palm.armed || scrubbing) && center) {
      if (!wasArmed && !wasScrubbing) { palmX.reset(); palmY.reset(); }
      at = { x: palmX.next(center.x, dt), y: palmY.next(center.y, dt) };
      palmPen.radius = palmRadius(hand, aspect, glass.aspect);
      // Less drip per area than a fingertip, or a palm would start a waterfall.
      if (wiping) {
        wipe(palmPen.add(at), 0.15);
        hasWiped = true;
      }
      scale = (palmPen.radius * h * 2) / cursor.offsetWidth;
    }
    cursor.style.setProperty('--scale', String(scale));
    cursor.style.transform = `translate(${at.x * h}px, ${at.y * h}px) scale(${scale})`;
  }
  if (!wiping && palmPen.active) wipe(palmPen.end(), 0.15);
  if (!down && handPen.active) wipe(handPen.end());
  if (!down && handGrip) { handGrip.release(now, !reducedMotion.matches); handGrip = null; }
  handWasDown = down;
  if (!hand && !down) penFilter.reset();
  handSeen = hand !== null;
  cursor.classList.toggle('visible', hand !== null || down);
  cursor.classList.toggle('down', down);
}

/** Picks up a sticker, unless fog hides it: then the gesture wipes the fog. */
function grabSticker(p: Point, reach = 1): Grip | null {
  const s = draft || !running() ? null : stickers.hit(p, reach);
  return s && grid.at(p.x, p.y) < 0.3 ? stickers.grab(s, p) : null;
}

function noteDrawing() {
  if (hasDrawn || draft || grid.coverage() <= 0.02) return;
  hasDrawn = true;
  drawnAt = performance.now();
}

interface PointerPen { grip: Grip | null; pen: Stroke; trace: (p: Point) => boolean; dripping: number; last: Point }
const pointers = new Map<number, PointerPen>();
const toGlass = (e: PointerEvent): Point => {
  const box = canvas.getBoundingClientRect();
  return { x: (e.clientX - box.left) / box.height, y: (e.clientY - box.top) / box.height };
};
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  const wide = e.shiftKey && !draft;
  const p = toGlass(e);
  const grip = wide ? null : grabSticker(p);
  const pointer = { grip, pen: new Stroke(wide ? WIDE_BRUSH : BRUSH, 3), trace: record(), dripping: wide ? 0.15 : 1, last: p };
  pointers.set(e.pointerId, pointer);
  // Two fingers wipe a wide patch, like Shift with a mouse.
  const free = [...pointers.values()].filter((q) => !q.grip);
  if (!draft && free.length > 1) {
    for (const q of free) { q.pen.radius = WIDE_BRUSH; q.dripping = 0.15; }
    hasWiped = true;
  }
  if (grip) grip.move(p, performance.now());
  else if (pointer.trace(p)) wipe(pointer.pen.add(p), pointer.dripping);
  if (wide) hasWiped = true;
});
canvas.addEventListener('pointermove', (e) => {
  const pointer = pointers.get(e.pointerId);
  if (!pointer) return;
  if (pointer.grip) {
    pointer.grip.move(toGlass(e), performance.now());
    return;
  }
  const samples = e.getCoalescedEvents?.() ?? [];
  for (const s of samples.length ? samples : [e]) {
    const p = toGlass(s);
    // Fast mice send far more points than anyone can see.
    if (dist(p, pointer.last) < 0.002) continue;
    pointer.last = p;
    if (pointer.trace(p)) wipe(pointer.pen.add(p), pointer.dripping);
  }
  noteDrawing();
});
for (const type of ['pointerup', 'pointercancel'] as const) {
  canvas.addEventListener(type, (e) => {
    const pointer = pointers.get(e.pointerId);
    if (pointer?.grip) pointer.grip.release(performance.now(), !reducedMotion.matches);
    else if (pointer) wipe(pointer.pen.end(), pointer.dripping);
    pointers.delete(e.pointerId);
  });
}

// Space stands in for breath: works with no mic, and in the demo.
let spaceHeld = false;
const onControl = (e: KeyboardEvent) => e.target instanceof Element && e.target.closest('button, input') !== null;
addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || onControl(e) || !running()) return;
  e.preventDefault();
  spaceHeld = true;
});
// Any key: Enter on Breathe may be released after its panel has gone.
addEventListener('keyup', () => { spaceHeld = false; });
addEventListener('blur', () => { spaceHeld = false; });
// The demo's on-screen equivalent, for phones and mice.
$('breathe').addEventListener('pointerdown', (e) => {
  $('breathe').setPointerCapture(e.pointerId);
  spaceHeld = true;
});
for (const type of ['pointerup', 'pointercancel'] as const) $('breathe').addEventListener(type, () => { spaceHeld = false; });
$('breathe').addEventListener('contextmenu', (e) => e.preventDefault());
$('breathe').addEventListener('keydown', (e) => { if (e.code === 'Space' || e.code === 'Enter') spaceHeld = true; });

// ---- Frame loop ------------------------------------------------------------

const running = () => mode === 'camera' || mode === 'demo';
let mouth: Mouth | null = null;
let lastFrame = performance.now();
let lastVideoTime = -1;
let lastSight = 0;
let breathSeconds = 0;
let looking = 0;
let rainClock = 40;
let runningSince = 0;
let contextLost = false;

function frame(now: number) {
  requestAnimationFrame(frame);
  if (contextLost) return;
  const dt = Math.min(0.1, Math.max(0.001, (now - lastFrame) / 1000));
  lastFrame = now;

  if (mode === 'camera' && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const { videoWidth: w, videoHeight: h } = video;
    glass.setImage(video, w, h);
    if (eye) {
      const t = performance.now();
      let sight: Sight = {};
      try {
        sight = eye.look(video, t, pinch.pinched || fist.wiping ? 6 : handSeen ? 3 : 2);
      } catch (error) {
        console.error(error);
        loseTracking();
      }
      looking = performance.now() - t;
      if (sight.face !== undefined) mouth = sight.face && readMouth(sight.face, w / h);
      if (sight.hand !== undefined) {
        followHand(sight.hand, w / h, now, Math.min(0.2, (now - lastSight) / 1000));
        lastSight = now;
      }
    }
  }

  const sound: Sound | null = mode === 'camera' && ear ? ear.listen() : null;
  const heard = mode === 'camera' && eye ? breath.update(mouth, sound, dt) : 0;
  const strength = draft ? 0 : Math.max(heard, spaceHeld && running() ? 0.9 : 0);
  breathSeconds = strength > 0.05 ? breathSeconds + dt : 0;

  let puff: Breath | null = null;
  if (strength > 0.05) {
    const { width, height } = video.videoWidth ? { width: video.videoWidth, height: video.videoHeight } : room;
    const at = mode === 'camera' && mouth
      ? videoToGlass(mouth.center, width / height, glass.aspect)
      : { x: glass.aspect / 2, y: 0.5 };
    // The longer the breath, the wider it spreads.
    const widest = Math.max(0.4, 0.9 * messageReach(at));
    const radius = 0.15 + (widest - 0.15) * (1 - Math.exp(-breathSeconds / 1.1));
    puff = { ...at, radius, amount: strength * BREATH_RATE * dt };
    grid.breathe(puff);
    if (grid.coverage() > 0.03) hasBreathed = true;
    // Not while the fog from the first screen is still clearing: that never showed the message.
    if (message && mask && !revealed && clearing <= 0) {
      const { halfWidth: w, halfHeight: h } = mask;
      const middle = glass.aspect / 2;
      revealed = grid.covers(middle - w, 0.5 - h, middle + w, 0.5 + h);
    }
  }

  // The title screen stays fogged until someone starts.
  let evaporation = running() && !draft ? EVAPORATION * mood.target.evaporation * dt : 0;
  if (clearing > 0) { evaporation += 3.5 * dt; clearing -= dt; }
  if (mode === 'intro' && !reducedMotion.matches) writeIntro();
  // The title and the message editor keep their even fog, whatever the mood.
  const live = running() && !draft;
  mood.update(dt);
  if (live && !reducedMotion.matches && mood.target.rain) drips.rain(mood.target.rain, dt, glass.aspect);
  stickers.update(dt, glass.aspect);
  if (!reducedMotion.matches) rainClock += dt;
  // Faster than frost thins out, or it would never build up.
  const creep = live && clearing <= 0 ? mood.frost * 0.09 * dt : 0;
  grid.evaporate(evaporation);
  grid.creep(creep);
  glass.wipe(drips.update(dt, grid));
  glass.render(evaporation, puff, drips.list, {
    frost: mood.frost,
    night: mood.night,
    time: rainClock,
    creep,
    stickers: mode === 'intro' || mode === 'starting' ? [] : stickers.list,
  });
  if (capture) capturePhoto();
  updateHint();

  if (debug) {
    debug.textContent = [
      `fog      ${(grid.coverage() * 100).toFixed(0)}% of the glass${message ? revealed ? ', message shown' : ', message hidden' : ''}`,
      `frame    ${(dt * 1000).toFixed(1)} ms`,
      `vision   ${looking.toFixed(1)} ms`,
      `mouth    ${mouth ? `${mouth.open.toFixed(2)} open, ${mouth.width.toFixed(2)} wide` : 'none'}`,
      `sound    ${sound ? `${(sound.db - breath.noiseFloor).toFixed(1)} dB over room (needs ${breath.thresholdDb.toFixed(1)})` : 'no mic'}`,
      `voicing  ${sound ? sound.voicing.toFixed(2) : '-'}`,
      `breath   ${strength.toFixed(2)}`,
      `palm     ${fist.wiping ? 'closed hand wiping' : palm.wiping ? 'wiping' : palm.armed ? 'ready' : '-'}`,
      `pinch    ${pinch.pinched ? 'down' : 'up'} (gap ${pinchGap?.toFixed(2) ?? '-'})`,
      `fingers  ${fingers?.map((f) => f.toFixed(1)).join(' ') ?? '-'}`,
    ].join('\n');
  }
}

// ---- Interface -------------------------------------------------------------

function setMode(next: Mode) {
  mode = next;
  document.body.dataset.mode = next;
  showPanels();
}

// Keyboard focus must not stay behind in a panel that is gone. With a mouse or finger it
// must not move at all: Space is for breathing.
let byKeyboard = false;
addEventListener('keydown', () => { byKeyboard = true; }, true);
addEventListener('pointerdown', () => { byKeyboard = false; }, true);
let shownPanel = '';
const FIRST: Record<string, string> = { welcome: 'start', toolbar: 'breathe', 'photo-card': 'photo-save' };

/** One panel at a time sits at the bottom of the glass. `next` is what to focus in it. */
function showPanels(next?: HTMLElement) {
  spaceHeld = false;
  const panel = !running() ? 'welcome' : draft ? 'composer' : photoBlob ? 'photo-card' : decorating ? 'decorate' : 'toolbar';
  for (const id of ['welcome', 'toolbar', 'composer', 'photo-card', 'decorate']) {
    $(id).classList.toggle('shown', id === panel);
    $(id).inert = id !== panel;
  }
  if (panel === shownPanel) return;
  const first = shownPanel === '';
  shownPanel = panel;
  if (byKeyboard && !first) {
    (next ?? (panel === 'decorate' ? document.querySelector<HTMLElement>('[name="mood"]:checked')! : $(FIRST[panel] ?? 'message-text'))).focus();
  } else if (panel !== 'composer') (document.activeElement as HTMLElement | null)?.blur();
}

// ---- Moods and stickers ----------------------------------------------------

let decorating = false;
for (const input of document.querySelectorAll<HTMLInputElement>('input[name="mood"]')) {
  input.addEventListener('change', () => {
    mood.name = input.value as MoodName;
    if (!mood.target.drips) drips.clear();
  });
}
ART.forEach((art, i) => {
  const button = document.createElement('button');
  button.setAttribute('aria-label', `Add ${art.name.toLowerCase()} sticker`);
  const thumb = document.createElement('canvas');
  thumb.width = thumb.height = 128;
  paintArt(thumb.getContext('2d')!, art, 64, 64, 128);
  button.append(thumb);
  button.addEventListener('click', () => {
    const added = stickers.add(i, stickers.spot(glass.aspect));
    say(!added ? 'The mirror is full. Remove a sticker first'
      : byKeyboard ? 'Arrow keys move it, Delete removes it'
        : mode === 'camera' && tracking === 'ready' ? 'Drag it, or pinch to move it. Throw it off the edge to remove it'
          : 'Drag it to move it. Throw it off the edge to remove it');
  });
  $('sticker-tray').append(button);
});
$('decorate-open').addEventListener('click', () => { cancelPhoto(); decorating = true; showPanels(); });
$('sticker-tray').addEventListener('keydown', (e) => {
  const step = e.shiftKey ? 0.1 : 0.02;
  const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? [0, 0];
  if (dx || dy) { e.preventDefault(); stickers.nudge(dx * step, dy * step, glass.aspect); }
  if (e.key === 'Delete' || e.key === 'Backspace') stickers.removeTop();
});
$('decorate-done').addEventListener('click', () => { decorating = false; showPanels($('decorate-open')); });
$('stickers-clear').addEventListener('click', () => stickers.clear());

let notice = '';
let noticeUntil = 0;
/** A short-lived message that takes over the hint. */
function say(text: string) {
  notice = text;
  noticeUntil = performance.now() + 5000;
}

function updateHint() {
  let text = '';
  const canWipe = hasDrawn && !hasWiped && performance.now() - drawnAt > 4000 && performance.now() - drawnAt < 11000;
  if (performance.now() < noticeUntil && running()) text = notice;
  else if (draft) {
    text = isFull(draft) ? 'The glass is full. Undo a stroke to keep drawing' : 'Type below, or draw on the glass';
  } else if (photoBlob) text = '';
  else if (running()) {
    const hands = mode === 'camera' && tracking !== 'failed';
    const hold = touch.matches ? 'Hold the Breathe button' : 'Hold Breathe, or Space,';
    // Someone whose breath isn't picked up shouldn't be left trying forever.
    const stuck = performance.now() - runningSince > 15000;
    if (hands && !eye) text = 'Getting ready to see your hands…';
    else if (message && !revealed) {
      text = hasBreathed ? 'Keep breathing…' : !hands || stuck ? `${hold} to reveal the message` : 'Breathe out with your mouth wide open: “haaa”';
    } else if (message) text = '';
    else if (!hasBreathed && !hasDrawn && grid.coverage() < 0.3) {
      text = !hands || stuck ? `${hold} to fog the glass`
        : ear ? 'Open your mouth wide and breathe out: “haaa”' : 'No microphone. Open your mouth wide to fog the glass';
    } else if (!hasDrawn) text = hands ? 'Pinch your thumb and finger to draw' : touch.matches ? 'Draw in the fog with your finger' : 'Drag to draw in the fog';
    else if (canWipe) {
      text = hands ? 'To wipe, close your hand and move it over the glass'
        : touch.matches ? 'Wipe a wide patch with two fingers' : 'Hold Shift and drag to wipe a wide patch';
    } else if (!hasBreathed && grid.coverage() < 0.3) text = `${hold} for more fog`;
  }
  const reply = message !== null && revealed && !messageIsMine();
  const label = reply ? 'Write one back' : 'Message';
  if ($('message').textContent !== label) $('message').textContent = label;
  $('message').classList.toggle('primary', reply);
  // Keep the old words while the pill fades out.
  if (text && hint.textContent !== text) hint.textContent = text;
  hint.classList.toggle('visible', text !== '');
}

function showError(message: string) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

function cameraError(error: unknown): string {
  const name = (error as DOMException)?.name;
  if (name === 'NotAllowedError') return 'Camera access is blocked. Allow it in your browser’s site settings, then try again.';
  if (name === 'NotFoundError') return 'No camera found. Connect one, or try it without a camera.';
  if (name === 'NotReadableError') return 'Another app is using your camera. Close it, then try again.';
  return 'The camera could not start. Try again, or try it without a camera.';
}

function begin(next: 'camera' | 'demo') {
  hasBreathed = hasDrawn = hasWiped = revealed = false;
  runningSince = performance.now();
  // Without a camera the fog stays, so the first touch already draws. A hidden message only
  // shows where fog settles anew.
  if (next === 'camera' || message) clearing = 0.5;
  else {
    glass.fill(1);
    grid.fill(1);
  }
  drips.clear();
  introStrokes = [];
  intro = [];
  setMode(next);
}

/** Every start and stop gets a number, so what an earlier one was waiting for can tell it's over. */
let session = 0;

function stop() {
  session++;
  cancelPhoto();
  capture = false;
  closePhoto();
  if (draft) endCompose();
  noticeUntil = 0;
  decorating = false;
  handGrip?.release(0, false);
  handGrip = null;
  handWasDown = false;
  stream?.getTracks().forEach((t) => t.stop());
  ear?.close();
  stream = null;
  ear = null;
  mouth = null;
  video.srcObject = null;
  lastVideoTime = -1;
  spaceHeld = false;
  clearing = 0;
  handPen.end();
  palmPen.end();
  handSeen = false;
  cursor.classList.remove('visible');
  setMode('intro');
  showIntroFog();
}

$('start').addEventListener('click', async () => {
  if (mode !== 'intro') return;
  const mine = ++session;
  showError('');
  setMode('starting');
  let opened: MediaStream | null = null;
  try {
    if (!navigator.mediaDevices) throw new Error('insecure context');
    opened = await openStream();
    if (mine === session) {
      video.srcObject = opened;
      await video.play();
    }
  } catch (error) {
    opened?.getTracks().forEach((t) => t.stop());
    if (mine !== session) return;
    showError(cameraError(error));
    setMode('intro');
    return;
  }
  if (mine !== session) {
    opened.getTracks().forEach((t) => t.stop());
    return;
  }
  stream = opened;
  stream.getVideoTracks()[0].addEventListener('ended', () => {
    if (mine !== session) return;
    stop();
    showError('The camera was disconnected.');
  });
  try {
    ear = stream.getAudioTracks().length ? new Ear(stream) : null;
  } catch (error) {
    console.error(error); // an open mouth still works without sound
  }
  begin('camera');
  void loadEye();
});
$('demo').addEventListener('click', () => {
  // Also while the browser is still asking about the camera.
  if (running()) return;
  session++;
  showError('');
  begin('demo');
});

async function loadEye() {
  if (eye) return;
  tracking = 'loading';
  try {
    eye = await (eyeLoading ??= Eye.load());
    tracking = 'ready';
    runningSince = performance.now(); // loading was not their fault
  } catch (error) {
    console.error(error);
    eyeLoading = null;
    tracking = 'failed';
    if (mode === 'camera') say('Hand tracking couldn’t load. You can still draw on the glass and hold Breathe');
  }
}

/** The tracker broke while running, for example with the graphics context. Try once more. */
let lostTracking = 0;
function loseTracking() {
  try { eye?.close(); } catch { /* it is broken already */ }
  eye = eyeLoading = null;
  mouth = null;
  if (++lostTracking < 3) void loadEye();
  else tracking = 'failed';
}

// Nobody wants a camera left on in a forgotten tab.
let awayTimer = 0;
document.addEventListener('visibilitychange', () => {
  clearTimeout(awayTimer);
  if (!document.hidden || mode !== 'camera') return;
  awayTimer = setTimeout(() => {
    if (mode !== 'camera') return;
    stop();
    showError('The camera was turned off while you were away.');
  }, 60_000);
});
$('clear').addEventListener('click', () => { clearing = 0.5; drips.clear(); });
$('stop').addEventListener('click', stop);
$('photo').addEventListener('click', () => void takePhoto());
$('photo-close').addEventListener('click', closePhoto);
$('photo-share').addEventListener('click', () => {
  // Closing the share sheet rejects; that isn't an error.
  if (photoBlob) navigator.share({ files: [photoFile(photoBlob)] }).catch(() => {});
});
$('message').addEventListener('click', compose);
$('message-undo').addEventListener('click', () => {
  draft?.strokes.pop();
  if (draft) redrawDraft();
});
$('message-share').addEventListener('click', () => void shareMessage());
$('message-cancel').addEventListener('click', endCompose);
$('message-remove').addEventListener('click', removeMessage);
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (draft) endCompose();
  else if (photoBlob) closePhoto();
  else if (decorating) { decorating = false; showPanels($('decorate-open')); } else cancelPhoto();
});
// After a mouse click, give Space back to breathing instead of the button.
$('toolbar').addEventListener('click', (e) => { if (e.detail > 0) (document.activeElement as HTMLElement | null)?.blur(); });
$<HTMLInputElement>('sensitivity').addEventListener('input', (e) => {
  breath.sensitivity = Number((e.target as HTMLInputElement).value);
});
// The graphics card can drop everything at any time. Only the fog itself is lost with it.
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); contextLost = true; });
canvas.addEventListener('webglcontextrestored', () => {
  try {
    glass = new Glass(canvas);
  } catch (error) {
    stop();
    showError((error as Error).message);
    return;
  }
  contextLost = false;
  glass.setImage(room, room.width, room.height);
  glass.resize(canvas.clientWidth, canvas.clientHeight);
  applyMessage();
  if (mode === 'intro' || mode === 'starting') showIntroFog();
  else if (draft) redrawDraft();
  else grid.fill(0);
});
if (touch.matches && navigator.share !== undefined) $('message-share').textContent = 'Send';

if (debug) debug.hidden = false;
readLink();
resize();
new ResizeObserver(() => {
  resize();
  if (mode === 'intro') showIntroFog();
  else if (draft) redrawDraft();
}).observe(canvas);
setMode('intro');
showIntroFog();
requestAnimationFrame(frame);
