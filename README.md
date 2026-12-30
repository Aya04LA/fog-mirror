# Fog Mirror

**Breathe on your screen and it fogs up. Draw in the fog, or leave a message that only appears
when someone breathes on the glass.**

![A heart drawn in the fog runs down in drips. Then a breath on clear glass brings out a hidden message: see you at eight](docs/demo.gif)

**[Try it](https://aya04la.github.io/fog-mirror/)**, with or without a camera. Or
[breathe on this one](https://aya04la.github.io/fog-mirror/#m=AQtoZWxsbyB0aGVyZaABAA): someone
left you a message.

- **Breath, not a button.** It listens for a "haaa" and watches your mouth, and is built to ignore speech.
- **Pinch to draw** with your real hand in the air, or use a mouse or finger.
- **Fog that behaves like fog.** Water runs down from what you draw, and the rest slowly clears.
- **Hidden messages** live entirely in the link. There is no server and no account.
- **Three moods**: a steamy bathroom, a frosty window you scrape, and a rainy night. And stickers.
- **Private.** Video and sound never leave your device, and the page connects to nobody else.

## Controls

| Do this | To |
|---|---|
| Open your mouth wide and breathe "haaa", or blow | Fog the glass; a longer breath spreads wider |
| Hold **Breathe**, or Space | Fog the glass without a mic |
| Pinch and move, or drag | Draw |
| Close your hand and move it, Shift + drag, or drag two fingers | Wipe a wide patch |
| Hold an open hand still, then move it | Wipe too |
| **Message** | Type or draw, then send a link that hides it in the fog |
| **Decorate** | Pick a mood, add stickers. Throw one off the edge to remove it |
| **Photo** | Three-second countdown, then save or share |

Breath not registering? Add `?debug` to the address to see what the detectors read.

## Run it

Needs Node 22 or newer.

```
npm install
npm run dev
```

| Command | Does |
|---|---|
| `npm test` | Unit tests: breath, hands, pen, fog, message links |
| `npm run e2e` | Builds, then tests the page in a real browser, camera included. Needs `npx playwright install chromium` once |
| `npm run build` | Writes a static site to `dist/`. Serve it over HTTPS, or browsers won't allow the camera |

Every push to `main` that passes the checks is deployed to GitHub Pages.

## Good to know

- How well it hears breath across voices, rooms and microphones has not
  been measured. A wide yawn counts as a breath.
- Follows one hand and one face at a time.
- The first camera start downloads about 25 MB. Without a camera it's almost nothing.
- Needs WebGL2. The automated tests run in Chromium only.
- Hidden messages aren't encrypted: anyone with the link can read them.

[How it works](docs/how-it-works.md): detecting a "ha", steady pens, fog on a graphics card,
measurements and tradeoffs.

## Credits

Hand and face tracking by [MediaPipe](https://github.com/google-ai-edge/mediapipe) (Apache-2.0).
Typed messages use [Patrick Hand](https://fonts.google.com/specimen/Patrick+Hand) by Patrick
Wagesreiter (SIL Open Font License). Their licences are served with the site under `licenses/`.

## Licence

[MIT](LICENSE). MediaPipe and Patrick Hand keep their own licences, listed above.
