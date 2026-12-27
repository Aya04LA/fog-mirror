# Fog Mirror

Your camera as a bathroom mirror. Say "haaa" and the glass fogs where your mouth is.
Pinch your thumb and finger to draw in the fog. The water you push aside runs down in
drips, and the fog slowly clears. Wipe it with your hand, take a photo, or leave a hidden
message that only shows up when someone breathes on the glass. Decorate it with stickers and
three moods: a steamy bathroom, a frosty window and a rainy night.

**[Try it](https://aya04la.github.io/fog-mirror/)**, with or without a camera.

Everything runs in the browser. Video and sound are never uploaded.

## Run it

```
npm install
npm run dev
```

Open the printed address and allow the camera and mic. Other commands: `npm test`,
`npm run typecheck`, `npm run build`.

| Do this | To |
|---|---|
| Open your mouth wide and breathe "haaa", or blow | Fog the glass; a longer breath spreads wider |
| Pinch and move | Draw |
| Close your hand and move it | Wipe a wide patch (or Shift + drag) |
| Hold an open hand still, then move it | Wipe too, at the same width |
| Photo | Three-second countdown, then save or share |
| Message | Type or draw, then copy a link that hides it in the fog |
| Decorate | Pick a mood, add stickers |
| Pinch or drag a sticker | Move it; throw it off the edge to remove it |
| Drag with a mouse or finger | Draw without hand tracking |
| Hold Space, or Breathe in the demo | Fog the glass without a mic |

Add `?debug` to the address to see the live detector readings. This is the quickest way to
find out why a breath isn't registering.

## How it works

```
camera ─┬─ face landmarks ── mouth position, opening ─┐
        ├─ hand landmarks ── pinch, pen position ──┐  ├─ breath detector ─┐
mic ────┼─ loudness, voicing ──────────────────────┼──┘                   │
        │                                          └─ strokes, drips ─┐   │
        └─ video texture ── blur ───────────────────── WebGL2 glass ◄─┴───┘
```

| File | Job |
|---|---|
| `src/breath.ts` | Decides whether a sound and a mouth make a "ha" |
| `src/pinch.ts`, `src/smoothing.ts` | Pinch state, jitter filter, curve smoothing |
| `src/palm.ts` | Closed-hand and open-palm wiping, wipe size |
| `src/message.ts` | Hidden messages: link format, layout |
| `src/moods.ts`, `src/stickers.ts` | Mood settings; sticker art and movement |
| `src/fog-model.ts`, `src/drips.ts` | Fog constants, coarse CPU fog, drips |
| `src/shaders.ts`, `src/glass.ts` | Fog simulation and mirror rendering |
| `src/sensors.ts` | Camera, mic and MediaPipe |
| `src/main.ts` | Frame loop and interface |

**Detecting a "ha".** There are two ways in: a breathy sound from an open or pursed mouth, or a
mouth held wide for 0.35 s. The second catches a voiced "haaa" and laptops whose audio driver
filters breath out; the cost is that a wide yawn fogs the glass too. Evidence builds up and
drains over time, so one bad frame neither starts nor cuts a breath. Loudness is measured
against a noise floor that adapts to the room. Speech is rejected by autocorrelation: vocal
folds repeat at a pitch, breath is turbulence and doesn't. The mic is opened with noise
suppression off, because browsers classify breath as noise and remove it.

**Keeping the pen steady.** The pen lifts only when the fingers stay apart for 60 ms or open
wide, and ink is held while that is undecided. While you write, the hand gets five frames in six.
In a simulation (200 strokes at 25 fps with invented noise, glitches and dropouts), breaks per
stroke fell from 0.94 to 0.00 for a tight pinch and from 1.10 to 0.01 for a loose one. The noise is
a guess, not a recording of real hands.

**Fog.** The GPU keeps a density map. Each frame evaporates a little, adds breath and wipes
strokes. It uses half floats: evaporation is less than 1/255 per frame, which an 8-bit
texture rounds to zero, so the fog would never clear.

**Telling gestures apart.** A hand opens every time it stops pinching, so a naive palm wipe
erases the drawing you just finished. Wiping needs an open hand that rests for 0.3 s, then
moves, and it is blocked for 0.9 s after a pinch. A
closed hand wipes after 0.1 s without resting, and overrides the pinch it resembles. Folded
fingers are measured in 3D, so a fist pointing at the camera counts too. A pinch on a sticker moves it only if the
sticker is visible; if fog covers it, the pinch draws and uncovers it.

**Moods.** Each mood is a few numbers that ease into one another. Frost creeps in from the
frame and scrapes off instead of dripping. Its ice pattern is expensive but never changes, so
it is drawn once per window size and reused. Rain runs down using the same drops as drawing.

**Hidden messages.** On a real mirror, fog doesn't settle where a finger left grease. The
shader does the same: a mask texture blocks condensation, so the message appears as breath
builds up around it. The whole message (up to 60 characters and 1,200 points) is packed into
the part of the link after `#`, which browsers never send to the server. There is no backend,
but it isn't encrypted: anyone with the link can read it. Links are untrusted input, so the
decoder bounds every length and rejects anything malformed.

## Tradeoffs

- **Two copies of the fog.** Drips need to know where water is, but reading the GPU map back
  stalls the frame. A coarse CPU grid follows the same rules without the fine grain, so the
  two can differ slightly at patch edges.
- **Vision on the main thread.** Face and hand models take turns, one per camera frame, so
  the pen misses one frame in six while writing and curve smoothing fills the gap. A worker would
  free the main thread, at the cost of more moving parts.
- **Models from Google's CDN.** The two model files download from
  `storage.googleapis.com` on first use, which keeps them out of the repo. The WASM runtime
  is self-hosted.
- **One hand, one face.**

## Measurements

AMD Ryzen 5 7520U with integrated Radeon 610M, Windows 11, Chromium, 1280x720 synthetic
video with no hand or face in view, 296 camera frames, in a covered window with a simulated
60 Hz frame clock:

| | median | p95 |
|---|---|---|
| Vision, per camera frame | 27.9 ms | 31.6 ms |
| All main-thread work, per frame | 29.1 ms | 32.6 ms |

That is just inside the 33 ms budget of a 30 fps camera on this low-end GPU. These were taken before the features below were added. Cost with a hand
in view, and detection accuracy across people and microphones, have not been measured.

With moods, a later run on the same machine included GPU time by forcing it to finish each
frame (this overstates the cost a little). Window 809x842, one sticker, 3 s per mood:

| Whole frame, camera on | median | p95 |
|---|---|---|
| Bathroom | 34.0 ms | 44.3 ms |
| Frost | 37.9 ms | 50.6 ms |
| Rainy night | 41.2 ms | 45.6 ms |

So on this GPU, expect roughly 24 to 29 frames per second with the camera on.

## Deploy

Every push to `main` that passes the checks is deployed to GitHub Pages.

`npm run build` writes a static site to `dist/`, which any free static host can serve
(GitHub Pages, Cloudflare Pages, Netlify, Vercel). It must be served over HTTPS, or browsers
won't allow the camera.
