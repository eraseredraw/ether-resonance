// ============================================
// ETHER RESONANCE — PARTICLE SHADER
// Soft round particles with radial glow, per-particle
// twinkle and audio intensity, replacing PointsMaterial.
// ============================================
import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const VERTEX_SHADER = `
uniform float uSize;
uniform float uPixelRatio;
uniform float uTwinkle;
uniform float uTime;
uniform float uBeatPulse;
attribute vec3 color;
varying vec3 vColor;
varying float vSeed;

float hash(vec3 p) {
    return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453);
}

void main() {
    vColor = color;
    vSeed = hash(position + 0.37);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float tw = uTwinkle > 0.5 ? 0.7 + 0.5 * sin(uTime * (1.0 + vSeed * 4.0) + vSeed * 90.0) : 1.0;
    float size = uSize * uPixelRatio * (0.6 + vSeed * 0.8) * tw * (1.0 + uBeatPulse * 0.35);
    gl_PointSize = size * (420.0 / max(0.1, -mv.z));
    gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT_SHADER = `
precision highp float;
uniform float uIntensity;
varying vec3 vColor;
varying float vSeed;

void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv) * 2.0;
    float core = 1.0 - smoothstep(0.15, 0.5, d);
    float glow = exp(-d * 4.2) * 1.2;
    float a = core + glow;
    vec3 c = vColor * (core * 1.3 + glow * 0.8) * uIntensity * 1.2;
    gl_FragColor = vec4(c, min(1.0, a * 0.98));
}
`;

export function createParticleMaterial({ size = 0.75, intensity = 1.0 } = {}) {
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uSize: { value: size },
            uPixelRatio: { value: 1 },
            uTime: { value: 0 },
            uTwinkle: { value: 1 },
            uIntensity: { value: intensity },
            uBeatPulse: { value: 0 }
        },
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
    });
    return mat;
}

export function updateParticleMaterial(mat, { size, intensity, twinkle, time, pixelRatio, beatPulse }) {
    if (!mat) return;
    if (size !== undefined) mat.uniforms.uSize.value = size;
    if (intensity !== undefined) mat.uniforms.uIntensity.value = intensity;
    if (twinkle !== undefined) mat.uniforms.uTwinkle.value = twinkle ? 1 : 0;
    if (time !== undefined) mat.uniforms.uTime.value = time;
    if (pixelRatio !== undefined) mat.uniforms.uPixelRatio.value = pixelRatio;
    if (beatPulse !== undefined) mat.uniforms.uBeatPulse.value = beatPulse;
}

// ============================================
// CHROMATIC ABERRATION (RGB shift) pass
// ============================================
export const RGB_SHIFT_FRAGMENT = `
uniform sampler2D tDiffuse;
uniform float uAmount;
varying vec2 vUv;

void main() {
    vec2 dir = vUv - 0.5;
    vec2 ruv = vUv + dir * uAmount;
    vec2 buv = vUv - dir * uAmount;
    float r = texture2D(tDiffuse, ruv).r;
    float g = texture2D(tDiffuse, vUv).g;
    float b = texture2D(tDiffuse, buv).b;
    gl_FragColor = vec4(r, g, b, 1.0);
}
`;

export function createRGBShiftPass(amount = 0.003) {
    return new ShaderPass({
        uniforms: {
            tDiffuse: { value: null },
            uAmount: { value: amount }
        },
        vertexShader: `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
        fragmentShader: RGB_SHIFT_FRAGMENT
    });
}

// Independent analog-signal pass, authored for Resonance. Stages in order:
// symmetric barrel bend (never crops — the border is clamped, not darkened),
// resonant band ringing, bent-signal row tears, chroma separation, phosphor
// scanlines, voltage folding, sensor grain and a luminance-edge halo.
export const SIGNAL_FX_FRAGMENT = `
uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uTime;
uniform float uCurvature;
uniform float uScanlines;
uniform float uGrain;
uniform float uGlitch;
uniform float uEdgeGlow;
uniform float uChroma;
uniform float uFold;
uniform float uBands;
varying vec2 vUv;

float signalHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float luminanceAt(vec2 uv) {
    vec3 c = texture2D(tDiffuse, clamp(uv, 0.0, 1.0)).rgb;
    return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

void main() {
    vec2 centered = vUv * 2.0 - 1.0;
    float radius2 = dot(centered, centered);
    vec2 uv = 0.5 + centered * (1.0 + uCurvature * radius2 * 0.06);

    // Resonant bands: a slow standing wave along Y drags the scanline sideways.
    // Two detuned sines so the ringing never settles into a plain comb.
    float rows = max(uResolution.y / 3.0, 24.0);
    float ring = sin(uv.y * rows * 1.7 + uTime * 2.1)
        * sin(uv.y * rows * 0.37 - uTime * 0.9);
    uv.x += ring * 0.012 * uBands;

    // Bent-signal tears: whole rows jump sideways on a slow hash tick.
    float row = floor(uv.y * uResolution.y);
    float tick = floor(uTime * 24.0);
    float tear = step(0.965, signalHash(vec2(row, tick)));
    uv.x += (signalHash(vec2(row + 41.0, tick)) - 0.5) * 0.08 * uGlitch * tear;

    vec2 direction = normalize(centered + vec2(0.0001));
    vec2 channelOffset = direction * (0.002 + 0.012 * uChroma) * (0.25 + radius2);
    float red = texture2D(tDiffuse, clamp(uv + channelOffset, 0.0, 1.0)).r;
    float green = texture2D(tDiffuse, clamp(uv, 0.0, 1.0)).g;
    float blue = texture2D(tDiffuse, clamp(uv - channelOffset, 0.0, 1.0)).b;
    vec3 color = vec3(red, green, blue);

    // Band gating after sampling: the ringing dims rows rather than smearing
    // the chroma taps that already resolved at this offset.
    color *= 1.0 - uBands * 0.28 * smoothstep(0.35, 1.0, abs(ring));

    float scan = 0.5 + 0.5 * sin(uv.y * uResolution.y * 3.14159265);
    color *= 1.0 - uScanlines * (0.08 + 0.20 * scan);

    // Voltage folding: luminance is pushed through a triangle transfer curve and
    // the hue is kept, so highlights stack into repeating bands of one tone.
    float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
    float foldCurve = abs(fract(lum * 3.0) - 0.5) * 2.0;
    color *= mix(1.0, 0.25 + 0.75 * foldCurve, uFold);

    float grain = signalHash(floor(gl_FragCoord.xy) + vec2(tick * 17.0, tick * 7.0)) - 0.5;
    color += grain * uGrain * 0.12;

    vec2 px = 1.0 / max(uResolution, vec2(1.0));
    float edge = abs(luminanceAt(uv + vec2(px.x, 0.0)) - luminanceAt(uv - vec2(px.x, 0.0)))
        + abs(luminanceAt(uv + vec2(0.0, px.y)) - luminanceAt(uv - vec2(0.0, px.y)));
    color += vec3(0.16, 0.72, 0.92) * edge * uEdgeGlow * 0.75;

    gl_FragColor = vec4(max(color, 0.0), 1.0);
}
`;

export function createSignalFxPass() {
    return new ShaderPass({
        uniforms: {
            tDiffuse: { value: null },
            uResolution: { value: new THREE.Vector2(1, 1) },
            uTime: { value: 0 },
            uCurvature: { value: 0 },
            uScanlines: { value: 0 },
            uGrain: { value: 0 },
            uGlitch: { value: 0 },
            uEdgeGlow: { value: 0 },
            uChroma: { value: 0 },
            uFold: { value: 0 },
            uBands: { value: 0 }
        },
        vertexShader: `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
        fragmentShader: SIGNAL_FX_FRAGMENT
    });
}

// ============================================
// FEEDBACK pass (ping-pong)
// ============================================
// The frame is mixed with its own history, and the history is written back
// through a second target: reading and writing the same texture is undefined in
// WebGL, so two targets swap every frame. Because the blend is a mix (not an
// add), history decays geometrically and cannot blow up to white.
//
// Targets are half the drawing buffer: cheaper on a phone, and the bilinear
// upsample reads as soft phosphor bloom rather than a hard ghost.
export const FEEDBACK_FRAGMENT = `
uniform sampler2D tDiffuse;
uniform sampler2D tPrev;
uniform float uAmount;
uniform float uZoom;
uniform float uDrift;
varying vec2 vUv;

vec3 tapHistory(vec2 uv) {
    return texture2D(tPrev, clamp(uv, 0.0, 1.0)).rgb;
}

void main() {
    vec2 centered = vUv - 0.5;
    // History is resampled slightly scaled and shifted, so each generation
    // smears toward the drift direction instead of sitting still.
    vec2 huv = 0.5 + centered * uZoom + vec2(0.0, uDrift);
    vec3 prev = tapHistory(huv);
    vec3 cur = texture2D(tDiffuse, vUv).rgb;
    gl_FragColor = vec4(mix(cur, prev, uAmount), 1.0);
}
`;

export function createFeedbackPass() {
    const pass = new ShaderPass({
        uniforms: {
            tDiffuse: { value: null },
            tPrev: { value: null },
            uAmount: { value: 0 },
            uZoom: { value: 1 },
            uDrift: { value: 0 }
        },
        vertexShader: `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
        fragmentShader: FEEDBACK_FRAGMENT
    });

    let rtA = null;
    let rtB = null;
    let sized = null;

    pass.ensureTargets = function (renderer, width, height) {
        const w = Math.max(1, Math.floor(width / 2));
        const h = Math.max(1, Math.floor(height / 2));
        if (sized && sized.w === w && sized.h === h) return;
        for (const rt of [rtA, rtB]) if (rt) rt.dispose();
        const opts = {
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            format: THREE.RGBAFormat,
            depthBuffer: false,
            stencilBuffer: false
        };
        rtA = new THREE.WebGLRenderTarget(w, h, opts);
        rtB = new THREE.WebGLRenderTarget(w, h, opts);
        sized = { w, h };
    };

    // Drop the accumulated history: called when the pass is switched on so a
    // stale frame from before the panel was touched cannot flash back in.
    pass.resetHistory = function (renderer) {
        if (!rtA || !rtB || !renderer) return;
        for (const rt of [rtA, rtB]) {
            renderer.setRenderTarget(rt);
            renderer.clear(true, false, false);
        }
        renderer.setRenderTarget(null);
    };

    pass.disposeTargets = function () {
        for (const rt of [rtA, rtB]) if (rt) rt.dispose();
        rtA = rtB = null;
        sized = null;
    };

    pass.render = function (renderer, writeBuffer, readBuffer) {
        // The render target carries its own size; texture.image is not guaranteed to
        // be populated on every three.js build.
        pass.ensureTargets(renderer, readBuffer.width, readBuffer.height);

        pass.uniforms.tDiffuse.value = readBuffer.texture;
        pass.uniforms.tPrev.value = rtA.texture;
        pass.fsQuad.material = pass.material;

        // 1. Blend the current frame with the previous generation into rtB.
        renderer.setRenderTarget(rtB);
        pass.fsQuad.render(renderer);

        // 2. Emit the same blend to the composer's write buffer (or the screen
        //    when this happens to be the last enabled pass).
        renderer.setRenderTarget(pass.renderToScreen ? null : writeBuffer);
        pass.fsQuad.render(renderer);

        const swap = rtA;
        rtA = rtB;
        rtB = swap;
    };

    return pass;
}

// ============================================
// ASCII POST-PROCESSING pass
// ============================================
// Terminal-style render: the frame is divided into character cells, each
// cell's luminance picks a luminance slot, and within the slot one VARIANT
// is picked per cell by hashing (cell, time bucket) — so characters FLICKER
// at uFlipRate Hz and short word fragments (RU + EN) slip through among
// glyphs. Ten named sets; the atlas is a 10x4 grid rebuilt on set switch.
// Disabled by default (pass.enabled); zero cost while off.
export const ASCII_SLOT_COUNT = 10;
export const ASCII_VARIANTS = 4;

// Each set: 10 slots dark→bright, each slot up to 4 variants (padded).
// Multi-char tokens are squeezed into the cell to fit.
// Each set: 10 slots dark->bright, each slot up to 4 variants (padded).
// Multi-char tokens are squeezed into the cell to fit. Mood sets also carry
// `phrases` -- whole caption lines rendered into a phrase atlas: occasionally
// a cell ROW is replaced by one of them, so detached RU/EN sentence
// fragments slip through the glyph field.
export const ASCII_PHRASE_CELLS = 32;

// Atlas slot resolution, in texture pixels. The shader maps one slot onto one
// screen cell, so these numbers are pure sampling quality: the cell can be far
// smaller than the slot (ASCII Cell slider below 1). 20px held up only down to
// a ~11px cell; at 40px with mipmaps the glyph stays legible down to ~5px,
// which is what lets the slider floor drop from 0.6 to 0.3.
export const ASCII_ATLAS_SLOT = 40;

// Public sets: symbols only. Word sets live in the git-ignored
// src/ascii-words.js and are merged at runtime by mergeWordSets() —
// the public deployment (Pages, no private file) silently runs these
// four symbol sets; local/private builds get the word mood sets too.
export const ASCII_SETS = [
    { name: 'Classic', phrases: [], slots: [
        [' ', ' ', '·', ' '], ['.', "'", '·', '.'], [':', '-', ':', '.'],
        ['=', '+', '-', ':'], ['+', '*', '=', '+'], ['*', '#', '*', '='],
        ['#', '%', '#', '*'], ['%', '@', '&', '#'], ['@', '#', '@', '%'],
        ['@', '@', '▓', '@']
    ] },
    { name: 'Waves', phrases: [], slots: [
        ['~', '≈', '-', ' '], ['~—', '~-', '~·', '—'], ['—~', '≈~', '~-≈', '~'],
        ['~', '≈', '-', ' '], ['~—', '~-', '~·', '—'], ['—~', '≈~', '~-≈', '~'],
        ['~', '≈', '-', ' '], ['~—', '~-', '~·', '—'], ['—~', '≈~', '~-≈', '~'],
        ['~', '≈', '-', ' ']
    ] },
    { name: 'Blocks', phrases: [], slots: [
        [' ', ' ', ' ', ' '], ['░', '.', '░', '·'], ['▒', '░', ':', '▒'],
        ['▒▒', '░▒', '▒', '░'], ['▓', '▒', '▓', '▒'], ['▓▒', '▓', '▒▓', '▓'],
        ['█', '▓', '█', '▓'], ['██', '█▓', '██', '█'], ['██', '██', '▓█', '██'],
        ['██', '██', '██', '█']
    ] },
    { name: 'Matrix', phrases: [], slots: [
        ['0', '1', '|0', '1|'], ['01', '10', '11', '00'], ['01', '10', '11', '00'],
        ['01', '10', '11', '00'], ['01', '10', '11', '00'], ['01', '10', '11', '00'],
        ['01', '10', '11', '00'], ['01', '10', '11', '00'], ['01', '10', '11', '00'],
        ['01', '10', '11', '00']
    ] }
];

// Merge word sets from the private module (if it loaded). Word-set indexes
// come AFTER symbol indexes; UI select options are built from ASCII_SETS
// after this merge, so numbering stays consistent there.
export function mergeWordSets(wordSets) {
    if (!Array.isArray(wordSets)) return ASCII_SETS.length;
    for (const ws of wordSets) {
        if (ws && ws.name && Array.isArray(ws.slots)) ASCII_SETS.push(ws);
    }
    return ASCII_SETS.length;
}

// Caption atlas: each phrase is one row of 32 character cells, per-character
// drawn so the shader can sample exactly one cell. Horizontal repeat wraps
// the phrase across wide screens; empty sets get a 1-row blank atlas and
// chance 0, so symbol sets never trigger the caption branch.
export function buildPhraseAtlas(setIdx = 0, cellsW = ASCII_PHRASE_CELLS,
    cellW = ASCII_ATLAS_SLOT, cellH = ASCII_ATLAS_SLOT) {
    const set = ASCII_SETS[((setIdx % ASCII_SETS.length) + ASCII_SETS.length) % ASCII_SETS.length];
    const phrases = set.phrases || [];
    const rows = Math.max(1, phrases.length);
    const c = document.createElement('canvas');
    c.width = cellsW * cellW;
    c.height = rows * cellH;
    const g = c.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, c.width, c.height);
    if (phrases.length) {
        g.fillStyle = '#fff';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.font = 'bold ' + Math.floor(cellH * 0.72) + 'px monospace';
        for (let r = 0; r < phrases.length; r++) {
            const text = phrases[r].slice(0, cellsW);
            const off = Math.floor((cellsW - text.length) / 2);
            for (let x = 0; x < text.length; x++) {
                g.fillText(text[x], (off + x) * cellW + cellW / 2, r * cellH + cellH / 2 + 1);
            }
        }
    }
    const tex = new THREE.CanvasTexture(c);
    // See buildAsciiAtlas for why these two carry mipmaps.
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = true;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return { tex: tex, rows: rows, chance: phrases.length ? 0.22 : 0 };
}

export function buildAsciiAtlas(setIdx = 0, cellW = ASCII_ATLAS_SLOT, cellH = ASCII_ATLAS_SLOT) {
    const set = ASCII_SETS[((setIdx % ASCII_SETS.length) + ASCII_SETS.length) % ASCII_SETS.length];
    const c = document.createElement('canvas');
    c.width = cellW * ASCII_SLOT_COUNT;
    c.height = cellH * ASCII_VARIANTS;
    const g = c.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const baseFont = Math.floor(cellH * 0.8);
    for (let s = 0; s < ASCII_SLOT_COUNT; s++) {
        const variants = set.slots[s];
        for (let v = 0; v < ASCII_VARIANTS; v++) {
            const token = variants[v] !== undefined ? variants[v] : variants[variants.length - 1] || ' ';
            // squeeze longer tokens into the cell: shrink font by token length
            // floor scales with cellH, not hardcoded: at 40px slots a fixed
            // 6px would be a fifth of the cell and vanish in the mip chain
            const fs = token.length > 1
                ? Math.max(Math.floor(cellH * 0.3), Math.floor(baseFont / (token.length * 0.62)))
                : baseFont;
            g.font = 'bold ' + fs + 'px monospace';
            g.fillText(token, s * cellW + cellW / 2, v * cellH + cellH / 2 + 1);
        }
    }
    const tex = new THREE.CanvasTexture(c);
    // Mipmapped minification is what makes a small cell readable: the slider
    // can shrink a 40px slot to ~5px, and without a mip chain LinearFilter
    // samples 2x2 texels of the glyph instead of averaging it, which tears the
    // character into noise. WebGL1 cannot build mips for NPOT textures and
    // falls back to the previous (aliased) look rather than failing.
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = true;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
}

export const ASCII_FRAGMENT = `
uniform sampler2D tDiffuse;
uniform sampler2D uAtlas;
uniform sampler2D uPhrase;
uniform vec2 uResolution;
uniform vec2 uCell;
uniform float uTime;
uniform float uFlipRate;
uniform float uPhraseChance;
uniform float uPhraseRows;
varying vec2 vUv;

float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
    vec2 cells = max(floor(uResolution / uCell), vec2(1.0));
    vec2 idx = floor(vUv * cells);
    vec2 center = (idx + 0.5) / cells;
    vec3 scene = texture2D(tDiffuse, center).rgb;
    float l = lum(scene);
    float n = ${ASCII_SLOT_COUNT}.0;
    float gi = clamp(floor(l * n), 0.0, n - 1.0);
    // per-cell variant: hash of (cell, time bucket) -> one of 4 variants,
    // so glyphs flicker at uFlipRate Hz and word fragments slip through
    float bucket = floor(uTime * uFlipRate);
    float rnd = fract(sin(dot(idx, vec2(127.1, 311.7)) + bucket * 91.7) * 43758.5453);
    vec2 local = fract(vUv * cells);
    // occasionally a whole ROW becomes a caption line from the phrase atlas
    float rowRnd = fract(sin(dot(vec2(idx.y * 0.618 + 7.31, bucket * 0.717), vec2(127.1, 311.7))) * 43758.5453);
    float glyph;
    float glow = 0.0;
    if (rowRnd < uPhraseChance) {
        float phraseRow = floor(fract(sin(dot(vec2(idx.y * 0.373, bucket * 0.113), vec2(12.9898, 78.233))) * 43758.5453) * uPhraseRows);
        float px = mod(idx.x, ${ASCII_PHRASE_CELLS}.0);
        vec2 puv = vec2((px + local.x) / ${ASCII_PHRASE_CELLS}.0, (phraseRow + local.y) / uPhraseRows);
        glyph = texture2D(uPhrase, puv).r;
        glow = 0.22;
    } else {
        float row = floor(rnd * ${ASCII_VARIANTS}.0);
        vec2 auv = vec2((gi + local.x) / n, (row + local.y) / ${ASCII_VARIANTS}.0);
        glyph = texture2D(uAtlas, auv).r;
    }
    gl_FragColor = vec4(scene * glyph + glyph * glow, 1.0);
}
`;

export function createAsciiPass(atlas, cellW = 18, cellH = 22) {
    return new ShaderPass({
        uniforms: {
            tDiffuse: { value: null },
            uAtlas: { value: atlas },
            uResolution: { value: new THREE.Vector2(1, 1) },
            uCell: { value: new THREE.Vector2(cellW, cellH) },
            uTime: { value: 0 },
            uFlipRate: { value: 2 },
            uPhrase: { value: null },
            uPhraseRows: { value: 1 },
            uPhraseChance: { value: 0 }
        },
        vertexShader: `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
        fragmentShader: ASCII_FRAGMENT
    });
}

// ============================================
// STARFIELD background
// ============================================
export function createStarfield(count = 1200, radius = 1400) {
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
        const r = radius * (0.65 + Math.random() * 0.35);
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
        positions[i * 3 + 2] = r * Math.cos(phi);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
        size: 1.4,
        color: new THREE.Color(0.55, 0.65, 0.8),
        transparent: true,
        opacity: 0.85,
        sizeAttenuation: true,
        depthWrite: false
    });
    const points = new THREE.Points(geo, mat);
    points.name = 'starfield';
    return points;
}
