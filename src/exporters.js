// ============================================
// ETHER RESONANCE — EXPORTERS
// Code / image / PLY / OBJ / GLB / WebM video.
// Pure builders are exported separately for tests.
// ============================================
import { socialFormatById, socialExportSize } from './social-formats.js';
import { CoverPicker, coverScore, frameStats, segmentSeconds, segmentFilename, coverFilename } from './clip.js';

export function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        URL.revokeObjectURL(url);
        a.remove();
    }, 1000);
}

// --- PLY (pure) ------------------------------------------------------
export function buildPlyText(pos, count) {
    let head = 'ply\nformat ascii 1.0\ncomment ETHER RESONANCE export\n';
    head += 'element vertex ' + count + '\n';
    head += 'property float x\nproperty float y\nproperty float z\n';
    head += 'end_header\n';
    let body = '';
    const chunk = 20000;
    for (let s = 0; s < count; s += chunk) {
        const end = Math.min(s + chunk, count);
        for (let i = s; i < end; i++) {
            body += pos[i * 3].toFixed(4) + ' ' + pos[i * 3 + 1].toFixed(4) + ' ' + pos[i * 3 + 2].toFixed(4) + '\n';
        }
    }
    return head + body;
}

// --- OBJ (pure) ------------------------------------------------------
export function buildObjText(pos, count) {
    let body = '# ETHER RESONANCE export\n';
    const chunk = 20000;
    for (let s = 0; s < count; s += chunk) {
        const end = Math.min(s + chunk, count);
        for (let i = s; i < end; i++) {
            body += 'v ' + pos[i * 3].toFixed(4) + ' ' + pos[i * 3 + 1].toFixed(4) + ' ' + pos[i * 3 + 2].toFixed(4) + '\n';
        }
    }
    return body;
}

// --- GLB (pure) ------------------------------------------------------
export function buildGlbBuffer(pos, count) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < count; i++) {
        for (let k = 0; k < 3; k++) {
            const v = pos[i * 3 + k];
            if (v < min[k]) min[k] = v;
            if (v > max[k]) max[k] = v;
        }
    }

    const bin = pos.buffer;
    const json = {
        asset: { version: '2.0', generator: 'ether-resonance' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [{
            bufferView: 0,
            componentType: 5126,
            count: count,
            type: 'VEC3',
            min: min,
            max: max
        }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.byteLength, target: 34962 }],
        buffers: [{ byteLength: bin.byteLength }]
    };

    const jsonStr = JSON.stringify(json);
    const jsonBuf = new TextEncoder().encode(jsonStr);
    const jsonPadded = new Uint8Array(Math.ceil(jsonBuf.length / 4) * 4);
    jsonPadded.set(jsonBuf);
    for (let i = jsonBuf.length; i < jsonPadded.length; i++) jsonPadded[i] = 0x20;

    const binArr = new Uint8Array(bin);
    const total = 12 + 8 + jsonPadded.length + 8 + binArr.length;
    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);

    dv.setUint32(0, 0x46546C67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, total, true);
    dv.setUint32(12, jsonPadded.length, true);
    dv.setUint32(16, 0x4E4F534A, true);
    out.set(jsonPadded, 20);
    const binOffset = 20 + jsonPadded.length;
    dv.setUint32(binOffset, binArr.length, true);
    dv.setUint32(binOffset + 4, 0x004E4942, true);
    out.set(binArr, binOffset + 8);
    return out.buffer;
}

// --- Code export (pure, depends on injected fn sources) --------------
export function generateExportCode(type, { shapeFnSrc, colorFnSrc, config }) {
    const cfgJson = JSON.stringify(config, null, 4);

    const commonPrelude = `
const PI2 = Math.PI * 2;
const SQRT_PI = Math.sqrt(Math.PI);

const config = ${cfgJson};

// State (fed by config)
let currentShape = config.shape;
let formScale = config.formScale;
let formRotationSpeed = config.formRotationSpeed;
let formChaos = config.formChaos;
let moireLayers = config.moireLayers || 4;
let moireTwist = (config.moireTwistDeg || 8) * Math.PI / 180;
let moireGap = config.moireGap || 0.5;
let formPitch = config.formPitch || 1;

// Surplus spreader: writeShapePosition calls this, so the exported snippet
// needs it too (mirrors the helper in src/shapes.js verbatim).
function wrapSurplus(i, cell, t) {
    if (i < cell || t <= cell) return i % cell;
    return Math.floor(((i - cell) * cell) / (t - cell));
}

// Per-frame trig caches (mirrors src/shapes.js): layer/thread geometry is
// computed once per frame, not once per particle.
let moireKeyTime = NaN, moireKeyRot = NaN, moireKeyTwist = NaN;
let moireKeyLayers = -1, moireKeyGap = NaN, moireKeyScale = NaN;
const moireCa = new Float32Array(8);
const moireSa = new Float32Array(8);
const moireZ = new Float32Array(8);
let tessKeyTime = NaN, tessKeyRot = NaN;
const tessTrig = new Float32Array(4);
let ruledKeyTime = NaN, ruledKeyRot = NaN;
const RULED_THREADS = 96;
const ruledCb = new Float32Array(RULED_THREADS * 2);
const ruledSb = new Float32Array(RULED_THREADS * 2);
const ruledCt = new Float32Array(RULED_THREADS * 2);
const ruledSt = new Float32Array(RULED_THREADS * 2);
let formScaleMod = 1;
let formRotationSpeedMod = 1;
let colorMode = config.colorMode;
let hueOffset = config.hueOffset;
let hueOffsetMod = 0;
let colorSaturation = 0.8;
let colorAnimation = config.colorAnimation;
let customOffsets = null;
let time = 0;
let simSpeed = config.simSpeed;
let particleSize = config.particleSize;
let mouseX = -9999;
let mouseY = -9999;
let mouseStrength = 0;
let mouseMode = 'repulse';
let waveX = 0;
let waveY = 0;
let waveStart = -999999;

const tempColor = new (typeof THREE !== 'undefined' ? THREE.Color : class { setHSL(){} });

${shapeFnSrc}

${colorFnSrc}

function buildPoints(scene) {
    const positions = new Float32Array(config.particleCount * 3);
    const colors = new Float32Array(config.particleCount * 3);
    for (let i = 0; i < config.particleCount; i++) {
        writeShapePosition(i, config.particleCount, 0, positions, i * 3);
        writeParticleColor(i, config.particleCount, colors, i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const material = new THREE.PointsMaterial({
        size: particleSize,
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true
    });
    const points = new THREE.Points(geometry, material);
    scene.add(points);
    return points;
}

function animate(points, camera) {
    requestAnimationFrame(() => animate(points, camera));
    time += simSpeed * 0.01;
    const posArr = points.geometry.attributes.position.array;
    for (let i = 0; i < config.particleCount; i++) {
        writeShapePosition(i, config.particleCount, time, posArr, i * 3);
    }
    points.geometry.attributes.position.needsUpdate = true;
    camera.position.x = Math.sin(time * 0.2) * 300;
    camera.position.z = Math.cos(time * 0.2) * 300;
    camera.lookAt(0, 0, 0);
}
`;

    if (type === 'vanilla') {
        return `// ETHER RESONANCE — Vanilla JS export (runs standalone)
// Uses Three.js r160 from unpkg via importmap.

<!-- EtherResonance.html -->
<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Ether Resonance</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#000005}canvas{display:block}</style>
<script type="importmap">{
  "imports": {
    "three": "https://unpkg.com/three@0.160.0/build/three.module.js"
  }
}</script>
</head>
<body>
<script type="module">
import * as THREE from 'three';
${commonPrelude}
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000005);
const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.1, 2000);
camera.position.set(0, 100, 400);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
document.body.appendChild(renderer.domElement);
const points = buildPoints(scene);
animate(points, camera);
renderer.render(scene, camera);
</script>
</body>
</html>`;
    }

    if (type === 'react') {
        return `// ETHER RESONANCE — React export
// npm install three, then drop this component in.

import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
${commonPrelude}
export default function EtherResonance() {
    const mountRef = useRef(null);
    useEffect(() => {
        const mount = mountRef.current;
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x000005);
        const camera = new THREE.PerspectiveCamera(75, mount.clientWidth / mount.clientHeight, 0.1, 2000);
        camera.position.set(0, 100, 400);
        const renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setSize(mount.clientWidth, mount.clientHeight);
        renderer.setPixelRatio(Math.min(2, devicePixelRatio));
        mount.appendChild(renderer.domElement);
        const points = buildPoints(scene);
        animate(points, camera);
        renderer.render(scene, camera);
        return () => {
            mount.removeChild(renderer.domElement);
            points.geometry.dispose();
            points.material.dispose();
            renderer.dispose();
        };
    }, []);
    return <div ref={mountRef} style={{ width: '100%', height: '100vh' }} />;
}`;
    }

    // three
    return `// ETHER RESONANCE — Three.js module export
// import { createParticleScene } from './ether-resonance.js';

import * as THREE from 'three';
${commonPrelude}
export function createParticleScene() {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000005);
    const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.1, 2000);
    camera.position.set(0, 100, 400);
    const points = buildPoints(scene);
    return { scene, camera, points, animate: () => animate(points, camera) };
}`;
}

// --- Image export ----------------------------------------------------
export function exportImage(renderer, composer, camera, { resolution, format, notify }) {
    if (!renderer || !composer) return;
    const resMap = { '1080p': [1920, 1080], '2k': [2560, 1440], '4k': [3840, 2160] };
    let size = resMap[resolution] || resMap['1080p'];
    // Social ids ride the same path as the fixed resolutions. The device cap
    // matters: a phone that cannot back a 1920-tall buffer returns a black
    // frame rather than an error, so clamp to what it reports it can do.
    const social = socialFormatById(resolution);
    if (social) {
        const maxSide = Math.min(4096, renderer.capabilities?.maxTextureSize || 4096);
        const fitted = socialExportSize(social, maxSide);
        size = [fitted.width, fitted.height];
    }
    const [w, h] = size;
    const mime = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' }[format];

    const prevPR = renderer.getPixelRatio();
    const prevW = window.innerWidth;
    const prevH = window.innerHeight;
    const prevAspect = camera.aspect;

    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    composer.setSize(w, h);
    composer.render();

    const url = renderer.domElement.toDataURL(mime, 0.95);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ether-resonance-' + resolution + '.' + format;
    a.click();

    renderer.setPixelRatio(prevPR);
    renderer.setSize(prevW, prevH, false);
    camera.aspect = prevAspect;
    camera.updateProjectionMatrix();
    composer.setSize(prevW, prevH);
    notify('IMAGE EXPORTED: ' + resolution);
}

// --- WebM video export ----------------------------------------------
export function exportVideo(renderer, { duration = 8, notify }) {
    if (!renderer || !renderer.domElement.captureStream) {
        notify('VIDEO EXPORT UNSUPPORTED IN THIS BROWSER');
        return;
    }
    const stream = renderer.domElement.captureStream(30);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 });
    const chunks = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(chunks, { type: 'video/webm' });
        downloadBlob(blob, 'ether-resonance.webm');
        notify('VIDEO EXPORTED (' + duration + 's)');
    };
    rec.start(250);
    notify('RECORDING ' + duration + 's...');
    setTimeout(() => rec.stop(), duration * 1000);
}

// --- Snip recorder: explicit in/out + auto cover ---------------------
// exportVideo above runs on a blind timer, which cannot capture a phrase or a
// drop: the interesting moment is rarely 8 seconds after you press a button.
// This recorder is armed and stopped by the operator, and while it runs it also
// picks the thumbnail.
//
// The cover cannot be recovered from the WebM blob (no decoder), so it is
// chosen *during* capture: cheap 64px statistics decide which frame is best,
// and only when a frame beats the current champion by a margin is a
// full-resolution still taken. One blob is held at a time, so memory stays flat
// no matter how long the take runs.
//
// Sampling rides the renderer's post-render hook rather than a timer. The WebGL
// drawing buffer is not readable outside the task that drew it (the context is
// not created with preserveDrawingBuffer), so setInterval would record black.
// setPostRenderHook is required: without it the video still records, but no
// cover is chosen, and arm() says so instead of failing silently.
export function createSnipRecorder(renderer, { notify, setPostRenderHook, coverMaxSide = 1280, sampleEveryMs = 120 } = {}) {
    let rec = null;
    let stream = null;
    let chunks = [];
    let startMs = 0;
    let lastSampleAt = 0;
    let picker = new CoverPicker(240);
    let bestScore = -1;
    let coverBlob = null;
    let lastCoverAt = 0;
    let pendingCovers = 0;
    let stopped = false;
    let coverDone = false;
    let finalSeconds = 0;

    const statCanvas = document.createElement('canvas');
    statCanvas.width = 64;
    statCanvas.height = 64;
    const statCtx = statCanvas.getContext('2d', { willReadFrequently: true });

    function sourceCanvas() {
        return renderer?.domElement;
    }

    function sampleFrame() {
        const now = performance.now();
        if (now - lastSampleAt < sampleEveryMs) return;
        lastSampleAt = now;

        const src = sourceCanvas();
        if (!src || !src.width) return;
        // Squaring the sample is deliberate: contrast and exposure are what we
        // score, and a non-uniform downscale of the whole frame preserves both
        // without caring about the aspect.
        statCtx.drawImage(src, 0, 0, src.width, src.height, 0, 0, 64, 64);
        let image;
        try {
            image = statCtx.getImageData(0, 0, 64, 64);
        } catch {
            // A tainted or lost context must not kill the recording; skip the
            // sample instead.
            return;
        }
        const stats = frameStats(image);
        picker.push(stats, now - startMs);

        const score = coverScore(stats);
        // Margin + cooldown: without them the first twenty frames all improve on
        // each other, and each improvement costs a full-resolution encode. 0.04
        // is well past the noise floor of a 64px estimate, and 400ms caps the
        // encode rate at ~2/s even in a fast build-up.
        if (score > bestScore + 0.04 && now - lastCoverAt > 400) {
            bestScore = score;
            lastCoverAt = now;
            captureCover(src);
        }
    }

    function captureCover(src) {
        const k = Math.min(1, coverMaxSide / Math.max(src.width, src.height));
        const w = Math.max(2, Math.round(src.width * k / 2) * 2);
        const h = Math.max(2, Math.round(src.height * k / 2) * 2);
        const out = document.createElement('canvas');
        out.width = w;
        out.height = h;
        out.getContext('2d').drawImage(src, 0, 0, src.width, src.height, 0, 0, w, h);
        // toBlob is async and the champion may be superseded before it lands, so
        // the callback writes only if this capture is still the newest request.
        const ticket = lastCoverAt;
        pendingCovers++;
        out.toBlob(blob => {
            pendingCovers--;
            if (!blob || ticket !== lastCoverAt) return;
            coverBlob = blob;
            // If the take already ended, this is the last word on the cover and
            // it can go out now rather than having been missed at stop time.
            if (stopped) releaseCover();
        }, 'image/png');
    }

    // The video is ready before the last encode, so the cover is emitted by
    // whichever side finds pendingCovers at zero: the stop handler if nothing is
    // in flight, or the encoding callback if something was.
    function releaseCover() {
        if (coverDone || pendingCovers !== 0) return;
        coverDone = true;
        if (coverBlob) {
            downloadBlob(coverBlob, coverFilename(finalSeconds));
            notify('COVER SAVED (' + Math.round(finalSeconds) + 's)');
        } else {
            notify('NO COVER CAPTURED');
        }
    }

    function detach() {
        if (typeof setPostRenderHook === 'function') setPostRenderHook(null);
    }

    return {
        get active() { return !!rec; },

        arm() {
            const src = sourceCanvas();
            if (!src || !src.captureStream) {
                notify('SNIP UNSUPPORTED IN THIS BROWSER');
                return false;
            }
            if (rec) return false;
            chunks = [];
            picker = new CoverPicker(240);
            bestScore = -1;
            coverBlob = null;
            lastCoverAt = 0;
            lastSampleAt = 0;
            pendingCovers = 0;
            stopped = false;
            coverDone = false;
            finalSeconds = 0;
            startMs = performance.now();

            stream = src.captureStream(30);
            const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
                ? 'video/webm;codecs=vp9'
                : 'video/webm';
            rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 });
            rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
            rec.onstop = () => {
                stream?.getTracks().forEach(t => t.stop());
                stream = null;
                finalSeconds = segmentSeconds(startMs, performance.now());
                downloadBlob(new Blob(chunks, { type: 'video/webm' }), segmentFilename(finalSeconds));
                notify('SNIP ' + Math.round(finalSeconds) + 's SAVED');
                stopped = true;
                releaseCover();
            };
            rec.start(250);

            if (typeof setPostRenderHook === 'function') setPostRenderHook(sampleFrame);
            else notify('SNIP RECORDING — NO COVER SAMPLER ATTACHED');
            notify('SNIP ARMED — press STOP to save');
            return true;
        },

        stop() {
            if (!rec) return false;
            detach();
            rec.stop();
            rec = null;
            return true;
        },

        // Discards the take: used when the page is hidden or unloaded, where a
        // half-recorded file would be worse than no file.
        abort() {
            if (!rec) return;
            detach();
            rec.ondataavailable = null;
            rec.onstop = null;
            rec.stop();
            rec = null;
            stream?.getTracks().forEach(t => t.stop());
            stream = null;
            coverBlob = null;
            stopped = true;
            coverDone = true;
        }
    };
}