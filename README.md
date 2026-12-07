# ETHER RESONANCE

**Interactive 3D particle visualization of trigonometric organisms — Three.js + WebGL.**

[![CI](https://github.com/eraseredraw/ether-resonance/actions/workflows/ci.yml/badge.svg)](https://github.com/eraseredraw/ether-resonance/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/tests-vitest-brightgreen)](tests)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Three.js](https://img.shields.io/badge/three.js-r160-blueviolet.svg)](https://threejs.org)

> 40 000 particles morphing between 13 trigonometric organisms, driven by your voice, music, drawings and uploaded 3D models — in real time.

![Ether Resonance preview](assets/og.png)

## What CI actually checks

| Step | Why it is there |
| --- | --- |
| `npm run check` | syntax of every source module, not just `main.js` |
| `npm ci` + `npm test` | 223 unit tests: shape/color maths, config validation, bounded model import, painter determinism, MIDI parsing, frame/cover statistics, markup↔module parity |
| HTML tag balance | the page is ~810 lines of hand-written markup, one unclosed `div` breaks the HUD |
| `docker build` | the nginx image still builds |

The maths inside the shaders is not unit-tested — its output is asserted
differently: `scripts/golden.mjs` renders one seeded frame in software WebGL
(SwiftShader) and diffs it against `tests/golden.png` with pixelmatch, so a
shader change that alters the picture fails CI instead of looking fine by eye.

## Live Demo

- **GitHub Pages:** https://eraseredraw.github.io/ether-resonance/
- **Local:** `docker compose up` → http://localhost:8080

## Features

### Rendering
- 40 000 particles at 60 FPS (up to 500 000; amber label past 200 000)
- Custom GLSL shader — soft round particles, radial glow, per-particle twinkle (no more square points)
- 13 parametric shapes with smooth ease-in-out morphing (sphere, torus, helix, ribbon, vortex, chaos…)
- Interference forms: **Moiré Bench** (N parallel lattices, adjustable layer count / twist / gap / pitch), **Tesseract** (real 4D rotation in XW and YW, w-perspective projection), **Ruled** (straight threads whose envelope draws a curved waist — the surface is reconstructed by the eye, never drawn)
- **Lattice Pitch** — distance between neighbouring points, decoupled from point count, on every grid form
- **Retrigger** — ⚡ button beside the colour-mode selector: forces one full re-evaluation of the field on demand, so a knob turned while the simulation is paused can never sit unapplied
- **Virtual camera joystick** — opt-in on-screen stick (checkbox `Joystick`, slider `Joy Speed`): thumb-size-independent orbit with a radial deadzone, plus two hold-to-dolly triggers; it writes the camera the same way a drag does, so OrbitControls, damping and auto-rotate all keep composing with it
- **ASCII pass** — post-process glyph renderer: cell size 0.30–3.0 (a 40px mipmapped glyph atlas keeps characters legible down to ~5px cells), per-set flicker rate, and whole caption rows that occasionally replace a grid row
- Per-frame trig caches: layer/thread geometry computed once per frame, not once per particle (what makes 500K affordable)
- 10 color modes + hue offset + 5 animation modes (static, scroll, wave, pulse, matrix)
- Adaptive quality — auto-tunes bloom resolution under FPS drops
- Zero-GC rendering loop (0–2 collections per second)

### Audio reactivity (new in v5)
- Live mic input or audio track upload (`🎙️ Mic` / `🎵 Track`)
- FFT analysis: bass swells the form, mids drive rotation, treble drifts the hue
- Energy-based beat detection → bloom flash on every kick
- Audio level meter in the control panel
- **Web MIDI input** — a keyboard plays the same channels as the audio analyser.
  Note energy decays with age, so a held chord swells on attack and settles to a
  sustain floor instead of pinning the field at maximum; mean pitch tilts the
  palette (low register warm, high register cool). Optional `Grow Forms` maps the
  register to the shape list, so playing upward walks the organisms like a
  performer would. Both sources compose in one place per frame — neither can
  silently overwrite the other — and MIDI gain is a separate slider that is
  deliberately excluded from shared presets, because a level belongs to the
  instrument in front of you, not to the look.

### Signal FX (post-processing)
- Own shader pass between RGB shift and ASCII: curvature, scanlines, grain,
  glitch, edge glow, chroma aberration, voltage folding, resonant bands
- **Feedback** — a second ping-pong pass with its own half-resolution history
  buffers; amount is capped at 0.95 so the accumulation decays instead of ringing
  forever, and zoom/drift have their own narrow rails
- 5 presets (`clean` / `crt` / `tape` / `signal` / `bent`) as one-click vectors of
  all 11 signal controls

### Paint
- **Stroke painter** — deterministic stroke plans over a luminance/chroma grid;
  the 2D context is restricted to an allow-list of members, enforced by tests, so
  the painter cannot reach through the canvas into the page

### Framing & covers
- **Social formats** — 6 framings (reel, story, post, square, landscape, banner)
  with a safe-area overlay drawn above the canvas, so text and stickers can be
  placed against the real crop before exporting; export sizes clamp to the
  device's `maxTextureSize` rather than returning a black frame
- **Snip recorder** — explicit in/out points instead of a blind timer, so a phrase
  or a drop can actually be captured; the best frame is picked *during* the take
  from cheap per-frame statistics (exposure, tonal range, clipping) and saved as a
  matching cover still

### Create
- **Drawing pad** — paint a mask on screen, particles morph into your strokes; brush size, eraser, undo/redo, mirror symmetry, breathing "pulsar" mode, live apply
- Upload image / blueprint to displace the particle field
- Upload 3D model (GLB/GLTF/OBJ/PLY) — the field takes its silhouette
  (single-file GLTF only; external sidecar URLs are rejected, model files capped at 50 MB)
- Drag & drop files anywhere on the page

### Export & share
- Standalone code: Vanilla HTML / React component / Three.js module
- Wallpapers: PNG / JPEG / WEBP in 1080p / 2K / 4K
- Point clouds: PLY / OBJ / GLB
- **Video: record the live canvas to WebM** (5/8/15/30 s), or snip a segment with
  your own in/out points and get a cover still with it
- 3 local preset slots (localStorage)
- Shareable URL links (`#preset=...`), sanitised on load — unknown enums are
  dropped and numbers are clamped to the rails the renderer can survive
- Cloud shape gallery (one click random preset)
- Guide modal + keyboard shortcuts: drag rotate, wheel/pinch zoom, Tab panels, Space pause, R randomize, C reset camera

### Interface
- **Project portal** — a landing screen of real destinations (this visualiser,
  Image Lab, k8s-sim, web-console) instead of a bare canvas
- **Tabbed control panel** — 5 panes (Sim / FX / Media / Out / Sys) over 15
  sections, sticky bar, collapsible headers, hotkeys `1`–`5`; the panel fits a
  phone in portrait without scrolling

## Quick Start

### Docker (recommended)

```bash
docker compose up -d
# open http://localhost:8080
```

### Static (any HTTP server)

```bash
python -m http.server 8080
# or: npx serve .
# open http://localhost:8080
```

No build step — vanilla ES modules. Three.js is vendored under `lib/three/`
(the module plus the 13 addon files it resolves to: 8 imported directly, 5 pulled
in transitively), so the page works offline and the version in the browser is
the version under test.

## Development

```bash
npm install          # three + vitest
npm run check        # node --check on every source module
npm test             # unit tests (vitest)
docker compose up --build
```

## Project Structure

```
├── index.html            # Entry point: HUD, tabbed panel, portal, modals (~810 lines of markup)
├── src/
│   ├── main.js           # Bootstrap: importmap-free entry, module wiring, start-up order
│   ├── state.js          # Shared pure state (S), DEFAULT_CONFIG, collectConfig — no DOM at import
│   ├── render.js         # Three.js side: scene, particle system, post-processing chain, modulation
│   ├── ui.js             # DOM side: controls, tabs, presets, uploads, social framing, paint, MIDI
│   ├── shapes.js         # Parametric shape generators + displacement offsets
│   ├── colors.js         # HSL→RGB color writers (10 modes, 5 animations)
│   ├── audio.js          # Web Audio engine: mic/track, FFT bands, beat detect
│   ├── midi.js           # Web MIDI: byte parsing, note bookkeeping with envelope decay
│   ├── shaders.js        # Particle GLSL, ASCII pass, Signal FX pass, feedback ping-pong
│   ├── camera.js         # Live camera frame provider (getUserMedia → texture)
│   ├── joystick.js       # Virtual camera joystick: deadzone, dolly triggers
│   ├── drawing.js        # Ink canvas → displacement mask (undo/redo/symmetry)
│   ├── painter.js        # Stroke painter over a luminance/chroma grid
│   ├── image-lab.js      # Deterministic pixel pipeline for Image Lab (Sobel, halftone, CRT…)
│   ├── exporters.js      # Code / image / PLY / OBJ / GLB / WebM export, snip recorder
│   ├── clip.js           # Frame statistics, cover-frame selection, segment helpers
│   ├── social-formats.js # 6 framing formats + safe-area maths
│   ├── model-import.js   # Bounded OBJ / PLY / GLB / embedded GLTF import
│   ├── config-validation.js # Shared preset/URL value validation
│   └── styles.css        # Styles
│
│   # Local-only, git-ignored: src/ascii-words.js holds private ASCII caption
│   # word sets, loaded by render.js through a dynamic import whose failure is
│   # caught. The public deployment 404s it and falls back to symbol-only sets.
├── tests/                # Vitest unit tests + golden.png render baseline
├── scripts/              # check-syntax.mjs, golden.mjs, headless placement checks
├── lib/three/            # Vendored Three.js module + the 13 addon files it resolves to
├── Dockerfile            # nginx:alpine image
├── nginx.conf            # gzip, caching, /health and basic security headers
├── docker-compose.yml
└── .github/workflows/
    ├── ci.yml            # Syntax checks + unit tests + Docker build
    └── pages.yml         # Deploy to GitHub Pages
```

`state.js` is deliberately DOM-free at import time and `render.js` / `ui.js` are
split along the Three.js ↔ DOM boundary, so the maths stays importable in Node
where the tests run.

## Architecture

- **Rendering:** Three.js r160 + WebGL, instanced BufferGeometry particles
- **Shaders:** GLSL vertex/fragment — round soft particles with radial falloff, per-particle seed-based twinkle, audio intensity uniform
- **Audio:** Web Audio API → AnalyserNode (FFT 2048) → band energies (bass/mid/treble) + RMS level + energy-based beat detector; modules keep pure logic testable without a browser
- **Displacement:** any source (image / model / drawing) is baked into a grayscale mask → per-particle offsets, regenerated on change (pulsar = per-frame breathing factor)
- **Post-processing:** EffectComposer + UnrealBloomPass (beat-reactive strength)
- **Serving:** nginx (gzip, cache headers, health check) in Docker
- **CI/CD:** GitHub Actions — JS syntax validation, HTML structure check, unit tests, Docker build, golden-frame visual regression, Pages deploy

## Testing

Pure math lives in isolated modules, so it is fully unit-testable in Node:

| Suite | Covers |
|---|---|
| `tests/shapes.test.js` | finiteness/bounds for all 13 shapes, scale modulation, offset displacement, pulsar factor |
| `tests/colors.test.js` | RGB range for all modes, hue offset + audio hue drift, achromatic white |
| `tests/exporters.test.js` | PLY/OBJ formats, GLB binary header + JSON chunk, generated code embeds valid sources |
| `tests/audio.test.js` | FFT band energy, beat detection against rolling history |
| `tests/config-validation.test.js` | preset/URL-hash sanitising: enum rejection, numeric clamping, feedback rails |
| `tests/model-import.test.js` | OBJ/PLY/GLB parsing bounds, 50 MB and 250 K-vertex caps, embedded-resource rule |
| `tests/image-lab.test.js` | the deterministic pixel pipeline: 5 effect modes (original, edges, halftone, posterize, neon) plus the CRT-scanline and RGB-shift passes, and the ImageData validation |
| `tests/social-formats.test.js` | 6-format matrix, safe-area maths, export sizing, markup parity with `index.html` |
| `tests/painter.test.js` | deterministic stroke plans, luminance/chroma grids, ctx-member whitelist, budgets |
| `tests/midi.test.js` | byte parsing, note eviction and stuck-note protection, envelope decay, and the modulation wiring across `render`/`ui`/`state` |
| `tests/clip.test.js` | frame statistics, cover scoring, ring-buffer capacity, segment helpers, snip sampler attachment |
| `tests/panel-tabs.test.js` | every `.section` carries a `data-tab`, one button per pane, boot pane matches the headless check |

A few of these read module source with `readFileSync` instead of importing it.
That is deliberate for the DOM-bound layers: `state.js` touches `window` at
import time and the recorder needs `MediaRecorder`, so a source-level assertion
is the only way to pin contracts like "the sampler rides the post-render hook,
never a timer" in a Node run.

## License

MIT — see [LICENSE](LICENSE)
## Notes on this revision

- **Three.js is vendored, not fetched from a CDN.** Directory is `lib/three`,
  not `vendor/three`: the repo's `.gitignore` had an unanchored `build/`, which
  silently swallowed `vendor/three/build/three.module.js`, and the Pages
  artifact shipped at 98 KB instead of ~500 KB — a deploy that would have
  broken the live demo. Unanchored ignore patterns are the bug; `build/` is now
  `/build/`, and the vendored path avoids the name entirely. `lib/three/` holds
  `three.module.js` plus the 13 addon files it resolves to — 8 imported directly
  by the app, 5 arriving transitively (resolved recursively, 1.5 MB). Before this the importmap pulled r160 from unpkg while
  `package.json` allowed `^0.160.0`, so the browser and the tests could run
  different versions, and a unpkg outage took the demo down. The page now works
  offline and the version in the browser is the version under test.
- **The render loop stops in a hidden tab.** `requestAnimationFrame` is
  throttled but not cancelled, so a backgrounded phone kept the GPU busy and
  kept sampling the microphone. `visibilitychange`/`pagehide` cancel the loop
  and suspend the `AudioContext`; the clock is reset on resume so the first
  frame back does not jump the simulation.
- **`AudioEngine.stop()` closes its context.** It used to disconnect nodes and
  leave the `AudioContext` open, leaking one audio thread per start/stop cycle.
- **Audio and MIDI compose, they do not compete.** Both want the same modulation
  channels (scale swell, rotation, hue drift, bloom). If each called
  `setFormScaleMod()` directly, the last writer would win and the other source
  would vanish every frame, so each writes into its own accumulator and
  `applyModulation()` multiplies the gains and adds the offsets once per frame.
- **MIDI is pulled, not pushed.** Note energy decays with elapsed time, so
  caching the value from a note-on event pins the field at its attack level for
  as long as a key stays held. The renderer calls a getter each frame instead,
  and the HUD meter reads that same frame, so meter and picture never disagree.
- **The snip cover sampler rides the post-render hook, not a timer.** The WebGL
  context is not created with `preserveDrawingBuffer`, so its drawing buffer is
  released when the frame is presented; a `setInterval` reader would sample black
  frames and no assertion on a Blob would catch it.
- **The snip recorder detaches its sampler on both stop and abort.** A hook left
  pointing at a finished recorder keeps sampling — and encoding covers — for the
  rest of the session, and `abort()` clears `onstop`, so it also has to stop the
  capture tracks itself.

## Roadmap (not done, ranked)

1. **Self-host the fonts.** Space Grotesk / IBM Plex Mono come from the Google
   CDN; same argument as the vendored Three.js.
2. **Unit-test the shader maths directly.** The golden-frame check catches a
   picture change, not a wrong value; the signal/feedback curves have no
   numerical assertions of their own.
3. **Real browser coverage for the DOM-bound layers.** `state.js` touches
   `window` at import time and the recorder needs `MediaRecorder`, so the
   contracts in `ui.js` / `render.js` / `exporters.js` are currently held by
   source-level assertions. Import-time DOM access is what blocks jsdom.
4. **Tune the pixel-ratio cap, not just the particle count.** The default count
   now scales per device (`defaultParticleBudget()`: 15 000 on a coarse-pointer
   handset, 40 000 elsewhere), but `setPixelRatio(Math.min(2, devicePixelRatio))`
   is still a flat cap, so a 3× phone pays full bloom resolution for a smaller
   logical frame.
