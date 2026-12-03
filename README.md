# ETHER RESONANCE

**Interactive 3D particle visualization of trigonometric organisms — Three.js + WebGL.**

[![CI](https://github.com/eraseredraw/ether-resonance/actions/workflows/ci.yml/badge.svg)](https://github.com/eraseredraw/ether-resonance/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/tests-120%20passed-brightgreen.svg)](tests)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Three.js](https://img.shields.io/badge/three.js-r160-blueviolet.svg)](https://threejs.org)

> 40 000 particles morphing between 10 trigonometric organisms, driven by your voice, music, drawings and uploaded 3D models — in real time.

![Ether Resonance preview](assets/og.png)

## What CI actually checks

| Step | Why it is there |
| --- | --- |
| `npm run check` | syntax of every source module, not just `main.js` |
| `npm ci` + `npm test` | 120 tests: pure logic, config validation, and bounded model import |
| HTML tag balance | the page is 470 lines of hand-written markup, one unclosed `div` breaks the HUD |
| `docker build` | the nginx image still builds |

The maths-heavy parts are deliberately not tested: WebGL output cannot be
asserted without a GPU. See *Roadmap* for the golden-frame idea.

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

### Create
- **Drawing pad** — paint a mask on screen, particles morph into your strokes; brush size, eraser, undo/redo, mirror symmetry, breathing "pulsar" mode, live apply
- Upload image / blueprint to displace the particle field
- Upload 3D model (GLB/GLTF/OBJ/PLY) — the field takes its silhouette
  (single-file GLTF only; external sidecar URLs are rejected, model files capped at 50 MB)
- Drag & drop files anywhere on the page

### Export
- Standalone code: Vanilla HTML / React component / Three.js module
- Wallpapers: PNG / JPEG / WEBP in 1080p / 2K / 4K
- Point clouds: PLY / OBJ / GLB
- **Video: record the live canvas to WebM** (5/8/15/30 s)

### Share
- 3 local preset slots (localStorage)
- Shareable URL links (`#preset=...`)
- Cloud shape gallery (one click random preset)
- Guide modal + keyboard shortcuts: drag rotate, wheel/pinch zoom, Tab panels, Space pause, R randomize, C reset camera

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

No build step — vanilla ES modules. Three.js r160 is loaded via importmap from unpkg.

## Development

```bash
npm install          # three + vitest
npm run check        # node --check on every source module
npm test             # 120 tests (vitest)
docker compose up --build
```

## Project Structure

```
├── index.html            # Entry point
├── src/
│   ├── main.js           # App wiring: scene, loop, UI, presets, uploads
│   ├── shapes.js         # Parametric shape generators + displacement offsets
│   ├── colors.js         # HSL→RGB color writers (10 modes, 5 animations)
│   ├── audio.js          # Web Audio engine: mic/track, FFT bands, beat detect
│   ├── shaders.js        # Custom GLSL particle shader (glow, twinkle)
│   ├── drawing.js        # Ink canvas → displacement mask (undo/redo/symmetry)
│   ├── exporters.js      # Code / image / PLY / OBJ / GLB / WebM export
│   ├── model-import.js   # Bounded OBJ / PLY / GLB / embedded GLTF import
│   ├── config-validation.js # Shared preset/URL value validation
│   └── styles.css        # Styles
├── tests/                # Vitest unit tests (120 cases)
├── Dockerfile            # nginx:alpine image
├── nginx.conf            # gzip, caching, /health and basic security headers
├── docker-compose.yml
└── .github/workflows/
    ├── ci.yml            # Syntax checks + unit tests + Docker build
    └── pages.yml         # Deploy to GitHub Pages
```

## Architecture

- **Rendering:** Three.js r160 + WebGL, instanced BufferGeometry particles
- **Shaders:** GLSL vertex/fragment — round soft particles with radial falloff, per-particle seed-based twinkle, audio intensity uniform
- **Audio:** Web Audio API → AnalyserNode (FFT 2048) → band energies (bass/mid/treble) + RMS level + energy-based beat detector; modules keep pure logic testable without a browser
- **Displacement:** any source (image / model / drawing) is baked into a grayscale mask → per-particle offsets, regenerated on change (pulsar = per-frame breathing factor)
- **Post-processing:** EffectComposer + UnrealBloomPass (beat-reactive strength)
- **Serving:** nginx (gzip, cache headers, health check) in Docker
- **CI/CD:** GitHub Actions — JS syntax validation, HTML structure check, 120 unit tests, Docker build, Pages deploy

## Testing

Pure math lives in isolated modules, so it is fully unit-testable in Node:

| Suite | Covers |
|---|---|
| `tests/shapes.test.js` | finiteness/bounds for all 10 shapes, scale modulation, offset displacement, pulsar factor |
| `tests/colors.test.js` | RGB range for all modes, hue offset + audio hue drift, achromatic white |
| `tests/exporters.test.js` | PLY/OBJ formats, GLB binary header + JSON chunk, generated code embeds valid sources |
| `tests/audio.test.js` | FFT band energy, beat detection against rolling history |

## License

MIT — see [LICENSE](LICENSE)
## Notes on this revision

- **Three.js is vendored, not fetched from a CDN.** Directory is `lib/three`,
  not `vendor/three`: the repo's `.gitignore` had an unanchored `build/`, which
  silently swallowed `vendor/three/build/three.module.js`, and the Pages
  artifact shipped at 98 KB instead of ~500 KB — a deploy that would have
  broken the live demo. Unanchored ignore patterns are the bug; `build/` is now
  `/build/`, and the vendored path avoids the name entirely. `lib/three/` holds
  `three.module.js` plus the 11 addon files the app imports (resolved
  recursively, 1.5 MB). Before this the importmap pulled r160 from unpkg while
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

## Roadmap (not done, ranked)

1. **Golden-frame visual regression.** Puppeteer + SwiftShader in CI, fixed seed,
   compare one PNG against `tests/golden.png` with pixelmatch. Turns "it looks
   fine" into a failing diff when a shader changes.
2. **Split `main.js`.** 1686 lines, ~160 functions, mixing state, UI wiring and
   the render loop. Extract `state.js` (pure reducers — testable, which is why
   tests cover modules but not main), `ui.js`, `render.js`.
3. **Self-host the fonts.** Space Grotesk / IBM Plex Mono come from the Google
   CDN; same argument as the vendored Three.js.
4. **Mobile particle budget.** Scale the default count by `devicePixelRatio` and
   available memory instead of capping DPR at 2.
