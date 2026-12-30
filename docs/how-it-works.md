# How it works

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
| `scripts/assets.mjs` | Fetches MediaPipe's runtime and models at build time |

**Detecting a "ha".** There are two ways in: a breathy sound from an open or pursed mouth, or a
mouth held wide for 0.35 s. The second catches a voiced "haaa" and laptops whose audio driver
filters breath out; the cost is that a wide yawn fogs the glass too. Evidence builds up and
drains over time, so a single loud frame can't start a breath, and at normal frame rates one
missed frame doesn't cut it. Loudness is measured
against a noise floor that adapts to the room. Pure silence, which is what a
muted mic sends, is ignored: learning from it would make the room itself sound like breath. Speech is rejected by autocorrelation: vocal
folds repeat at a pitch, breath is turbulence and doesn't. The mic is opened with noise
suppression off, because browsers classify breath as noise and remove it.

**Keeping the pen steady.** The pen lifts only when the fingers stay apart for 60 ms or open
wide, and ink is held while that is undecided. While you write, the hand gets five frames in six.
In a simulation (200 strokes at 25 fps with invented noise, glitches and dropouts), breaks per
stroke fell from 0.94 to 0.00 for a tight pinch and from 1.10 to 0.01 for a loose one. The noise was
a guess, not a recording of real hands, and the simulation is not in this repo, so take the numbers
as a rough sign only.

**Fog.** The GPU keeps a density map in half floats. Each frame evaporates a little, adds breath
and wipes strokes. Half floats alone are not enough: near a density of 1 their steps are 1/1024,
and at 60 Hz a frame evaporates only 1/3000, which rounds back to no change, so thick fog would
never clear on a normal screen. Evaporation is therefore saved up and spent in steps of 1/256,
which the format holds exactly. `tests/browser/glass.test.mjs` checks that fog clears equally fast
at 30, 60 and 144 Hz.

**Telling gestures apart.** A hand opens every time it stops pinching, so a naive palm wipe
erases the drawing you just finished. Wiping needs an open hand that rests for 0.3 s, then
moves, and it is blocked for 0.9 s after a pinch. A
closed hand wipes after 0.1 s without resting, and overrides the pinch it resembles. Folded
fingers are measured in 3D, so a fist pointing at the camera counts too. A pinch on a sticker moves it only if the
sticker is visible; if fog or frost covers it, the pinch draws and uncovers it.

**Moods.** Each mood is a few numbers that ease into one another. Frost creeps in from the
frame and scrapes off instead of dripping. Its ice pattern is expensive but never changes, so
it is drawn once per window size and reused. Rain runs down using the same drops as drawing.

**Hidden messages.** On a real mirror, fog doesn't settle where a finger left grease. The
shader does the same: a mask texture blocks condensation, so the message appears as breath
builds up around it. The whole message (up to 60 characters, 200 strokes and 1,200 points) is packed into
the part of the link after `#`, which browsers never send to the server. There is no backend,
but it isn't encrypted: anyone with the link can read it. Links are untrusted input, so the
decoder bounds every length and rejects anything malformed.

# Tradeoffs

- **Two copies of the fog.** Drips need to know where water is, but reading the GPU map back
  stalls the frame. A coarse CPU grid (48 rows) follows the same rules, frost
  included, but without the grain in breath, so the two differ at the edges of a patch.
- **Vision on the main thread.** Face and hand models take turns, one per camera frame, so
  the pen misses one frame in six while writing and curve smoothing fills the gap. A worker would
  free the main thread, at the cost of more moving parts.
- **A 25 MB first camera start.** MediaPipe's runtime and its two models are served from the
  site itself instead of a CDN, so no one else learns who is visiting. The build downloads the
  models and checks their SHA-256. The mirror without a camera needs none of it.
- **One hand, one face.**

# Measurements

AMD Ryzen 5 7520U with integrated Radeon 610M, Windows 11, Chromium, 1280x720 synthetic
video with no hand or face in view, 296 camera frames, in a covered window with a simulated
60 Hz frame clock:

| | median | p95 |
|---|---|---|
| Vision, per camera frame | 27.9 ms | 31.6 ms |
| All main-thread work, per frame | 29.1 ms | 32.6 ms |

That is just inside the 33 ms budget of a 30 fps camera on this low-end GPU. These were taken on version 0.1, before the moods below. Cost with a hand
in view, and detection accuracy across people and microphones, have not been measured.

With moods, a later run on the same machine included GPU time by forcing it to finish each
frame (this overstates the cost a little). Window 809x842, one sticker, 3 s per mood:

| Whole frame, camera on | median | p95 |
|---|---|---|
| Bathroom | 34.0 ms | 44.3 ms |
| Frost | 37.9 ms | 50.6 ms |
| Rainy night | 41.2 ms | 45.6 ms |

So on this GPU, expect roughly 24 to 29 frames per second with the camera on.

# Privacy

Video and sound are processed in the page and never leave it. MediaPipe tries to report usage
statistics to Google about once a minute (no pictures or sound). The page's Content Security
Policy only allows connections to its own address, so the browser refuses that report. A browser
test runs the camera until that report is refused, and fails if anything goes to another address.

The camera and mic are released on Stop, and after a minute in a hidden tab.
