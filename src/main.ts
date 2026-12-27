import './style.css';
import { BreathDetector, readMouth, type Mouth, type Sound } from './breath';
import { Drips } from './drips';
import { BREATH_RATE, EVAPORATION, FogGrid, type Breath } from './fog-model';
import { videoToGlass, type Point, type Segment } from './geometry';
import { Glass } from './glass';
import { decode, encode, isEmpty, MAX_POINTS, paintMask, type Message } from './message';
import { MoodBlend, type MoodName } from './moods';
import { FistDetector, isFist, isOpenPalm, PalmDetector, palmPoint, palmRadius, straightness } from './palm';
import { PinchDetector, pinchPoint, pinchRatio } from './pinch';
import { handwriting, paintRoom } from './scene';
import { Ear, Eye, openStream, type Hand } from './sensors';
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
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

type Mode = 'intro' | 'starting' | 'camera' | 'demo';
let mode: Mode = 'intro';

let glass: Glass;
try {
  glass = new Glass(canvas);
} catch (error) {
  showError((error as Error).message);
  document.body.dataset.mode = 'unsupported';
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
  applyMessage();
}

// ---- Hidden message --------------------------------------------------------

/** The message on this mirror; breath reveals it. */
let message: Message | null = null;
/** The message being written, or null when not composing. */
let draft: Message | null = null;

function applyMessage() {
  const shown = draft ?? message;
  glass.reveal = draft !== null;
  glass.setSecret(shown && !isEmpty(shown) ? paintMask(shown, glass.aspect, BRUSH) : null);
}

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
    if (target.strokes.flat().length >= MAX_POINTS) return false;
    if (!last) target.strokes.push(stroke);
    last = p;
    stroke.push({ x: p.x - glass.aspect / 2, y: p.y - 0.5 });
    return true;
  };
}

const messageInput = $<HTMLInputElement>('message-text');

function compose() {
  if (!running()) return;
  cancelPhoto();
  closePhoto();
  decorating = false;
  draft = { text: '', strokes: [], width: glass.aspect };
  messageInput.value = '';
  clearing = 0;
  drips.clear();
  redrawDraft();
  showPanels();
  messageInput.focus();
}

function endCompose() {
  draft = null;
  handPen.end();
  for (const { grip } of pointers.values()) grip?.release(0, false);
  pointers.clear();
  applyMessage();
  clearing = 0.5;
  showPanels();
  (document.activeElement as HTMLElement | null)?.blur();
}

async function shareMessage() {
  if (!draft || isEmpty(draft)) {
    say('Type or draw something first');
    return;
  }
  const code = encode(draft);
  // The address bar holds the link too, in case copying is blocked.
  history.replaceState(null, '', `#m=${code}`);
  message = decode(code);
  const url = location.href;
  endCompose();
  hasBreathed = hasDrawn = false;
  try {
    await navigator.clipboard.writeText(url);
    say('Link copied. Breathe to see what they’ll see');
  } catch {
    say('Couldn’t copy. The link is in your address bar');
  }
}

function readLink() {
  message = decode(/^#m=([\w-]+)$/.exec(location.hash)?.[1] ?? '');
  $('tagline').textContent = message
    ? 'Someone left you a message. Breathe on the glass to read it.'
    : 'Breathe on the glass, then pinch to draw in the fog.';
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
  showPanels();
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
  introStrokes = handwriting(glass.aspect);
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

interface PointerPen { grip: Grip | null; pen: Stroke; trace: (p: Point) => boolean; dripping: number }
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
  const pointer = { grip, pen: new Stroke(wide ? WIDE_BRUSH : BRUSH, 3), trace: record(), dripping: wide ? 0.15 : 1 };
  pointers.set(e.pointerId, pointer);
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
addEventListener('keyup', (e) => { if (e.code === 'Space') spaceHeld = false; });
addEventListener('blur', () => { spaceHeld = false; });
// The demo's on-screen equivalent, for phones and mice.
$('breathe').addEventListener('pointerdown', (e) => {
  $('breathe').setPointerCapture(e.pointerId);
  spaceHeld = true;
});
for (const type of ['pointerup', 'pointercancel'] as const) $('breathe').addEventListener(type, () => { spaceHeld = false; });
$('breathe').addEventListener('contextmenu', (e) => e.preventDefault());
$('breathe').addEventListener('keydown', (e) => { if (e.code === 'Space' || e.code === 'Enter') spaceHeld = true; });
$('breathe').addEventListener('keyup', () => { spaceHeld = false; });

// ---- Frame loop ------------------------------------------------------------

const running = () => mode === 'camera' || mode === 'demo';
let mouth: Mouth | null = null;
let lastFrame = performance.now();
let lastVideoTime = -1;
let lastSight = 0;
let breathSeconds = 0;
let looking = 0;
let rainClock = 40;

function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0.001, (now - lastFrame) / 1000));
  lastFrame = now;

  if (mode === 'camera' && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const { videoWidth: w, videoHeight: h } = video;
    glass.setImage(video, w, h);
    if (eye) {
      const t = performance.now();
      const sight = eye.look(video, t, pinch.pinched || fist.wiping ? 6 : handSeen ? 3 : 2);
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
    const radius = 0.15 + 0.25 * (1 - Math.exp(-breathSeconds / 1.1));
    puff = { ...at, radius, amount: strength * BREATH_RATE * dt };
    grid.breathe(puff);
    if (grid.coverage() > 0.03) hasBreathed = true;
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
  grid.evaporate(evaporation);
  glass.wipe(drips.update(dt, grid));
  glass.render(evaporation, puff, drips.list, {
    frost: mood.frost,
    night: mood.night,
    time: rainClock,
    // Faster than frost thins out, or it would never build up.
    creep: live && clearing <= 0 ? mood.frost * 0.09 * dt : 0,
    stickers: mode === 'intro' || mode === 'starting' ? [] : stickers.list,
  });
  if (capture) capturePhoto();
  updateHint();

  if (debug) {
    debug.textContent = [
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

/** One panel at a time sits at the bottom of the glass. */
function showPanels() {
  const panel = !running() ? 'welcome' : draft ? 'composer' : photoBlob ? 'photo-card' : decorating ? 'decorate' : 'toolbar';
  for (const id of ['welcome', 'toolbar', 'composer', 'photo-card', 'decorate']) {
    $(id).classList.toggle('shown', id === panel);
    $(id).inert = id !== panel;
  }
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
    say(added ? 'Drag it, or pinch to move it. Throw it off the edge to remove it' : 'The mirror is full. Remove a sticker first');
  });
  $('sticker-tray').append(button);
});
$('decorate-open').addEventListener('click', () => { cancelPhoto(); decorating = true; showPanels(); });
$('decorate-done').addEventListener('click', () => { decorating = false; showPanels(); });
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
    text = draft.strokes.flat().length >= MAX_POINTS ? 'The glass is full. Undo a stroke to keep drawing' : 'Type below, or draw on the glass';
  } else if (photoBlob) text = '';
  else if (mode === 'demo') {
    if (!hasBreathed) text = message ? 'Hold Breathe, or Space, to reveal the message' : 'Hold Breathe, or Space, to fog the glass';
    else if (!hasDrawn) text = message ? '' : 'Drag to draw in the fog';
    else if (canWipe) text = 'Hold Shift and drag to wipe a wide patch';
  } else if (mode === 'camera') {
    if (!eye) text = 'Getting ready to see your hands…';
    else if (!hasBreathed) text = ear ? 'Open your mouth wide and breathe out: “haaa”' : 'No microphone. Open your mouth wide to fog the glass';
    else if (!hasDrawn) text = message ? '' : 'Pinch your thumb and finger to draw';
    else if (canWipe) text = 'To wipe, close your hand and move it over the glass';
  }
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
  hasBreathed = hasDrawn = hasWiped = false;
  clearing = 0.5;
  drips.clear();
  introStrokes = [];
  intro = [];
  setMode(next);
}

function stop() {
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
  cursor.classList.remove('visible');
  setMode('intro');
  showIntroFog();
}

$('start').addEventListener('click', async () => {
  if (mode !== 'intro') return;
  showError('');
  setMode('starting');
  try {
    if (!navigator.mediaDevices) throw new Error('insecure context');
    stream = await openStream();
    video.srcObject = stream;
    await video.play();
  } catch (error) {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    showError(cameraError(error));
    setMode('intro');
    return;
  }
  stream.getVideoTracks()[0].addEventListener('ended', stop);
  ear = stream.getAudioTracks().length ? new Ear(stream) : null;
  begin('camera');
  if (eye) return;
  try {
    eye = await (eyeLoading ??= Eye.load());
  } catch (error) {
    console.error(error);
    eyeLoading = null;
    stop();
    showError('Hand tracking could not load. Check your connection, then try again.');
  }
});
$('demo').addEventListener('click', () => {
  if (mode !== 'intro') return;
  showError('');
  begin('demo');
  (document.activeElement as HTMLElement | null)?.blur();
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
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (draft) endCompose();
  else if (photoBlob) closePhoto();
  else if (decorating) { decorating = false; showPanels(); } else cancelPhoto();
});
// After a mouse click, give Space back to breathing instead of the button.
$('toolbar').addEventListener('click', (e) => { if (e.detail > 0) (document.activeElement as HTMLElement | null)?.blur(); });
$<HTMLInputElement>('sensitivity').addEventListener('input', (e) => {
  breath.sensitivity = Number((e.target as HTMLInputElement).value);
});
canvas.addEventListener('webglcontextlost', () => location.reload());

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
