// ============================================
// ETHER RESONANCE — ui.js
// DOM side: notifications, loading, HUD helpers and the uiHooks bag that
// render.js consumes through setUiHooks() (installed by main.js at the top
// of init()).
// ============================================
// S3 STATE — main.js no longer owns the UI leaf functions; they live here.
// render.js is imported for the drawing-pad instance bridge
// (toggleDrawingPad / selectTool read render.getDrawingPad()).
// ============================================
import { S, MAX_PARTICLES, DEFAULT_CONFIG, CLOUD_SHAPES, collectConfig } from './state.js';
import { sanitizeConfig } from './config-validation.js';
import { getFittedImageRect, IMAGE_LAB_PRESETS, processImagePixels } from './image-lab.js';
import { SOCIAL_FORMATS, socialFormatById, socialAspect, socialSafeRect } from './social-formats.js';
import {
    buildChromaGrid, buildLuminanceGrid, estimateStrokeBudget, gridRowsFor,
    paintStyleById, planStrokes, renderStrokesToCanvas, strokeProgressForFrame
} from './painter.js';
import { SHAPES, setMouseState, setMouseMode, getOffsetSource, setOffsetSource, regenerateOffsets, buildPhotoSource, writeShapePosition } from './shapes.js';
import { writeParticleColor } from './colors.js';
import { AudioEngine } from './audio.js';
import { createMidiEngine } from './midi.js';
import { DrawingPad } from './drawing.js';
import { downloadBlob, buildPlyText, buildObjText, buildGlbBuffer, generateExportCode, exportImage, exportVideo, createSnipRecorder } from './exporters.js';
import * as camera from './camera.js';
import * as render from './render.js';

// ============================================
// NOTIFICATIONS
// ============================================
function showNotification(message) {
    const notification = document.createElement('div');
    notification.className = 'notification';
    notification.textContent = message;
    document.body.appendChild(notification);
    setTimeout(() => {
        notification.remove();
    }, 2200);
}

// ============================================
// LOADING HELPER
// ============================================
function updateLoading(percent, status) {
    const bar = document.getElementById('load-progress');
    const text = document.getElementById('load-status');
    if (bar) bar.style.width = percent + '%';
    if (text) text.textContent = status;
}

// ============================================
// UI HELPERS
// ============================================
function updateHudFormName() {
    const select = document.getElementById('shape-select');
    const name = document.getElementById('form-name');
    if (select && name) {
        const opt = select.options[select.selectedIndex];
        name.textContent = opt ? opt.text : S.currentShape;
    }
}

// The moiré bench knobs only mean anything for the 'moire' shape; the pitch
// knob applies to every lattice form. Hide what isn't wired to anything.
// The sensitivity slider only means anything while the stick is on screen, so
// it collapses with it (same honesty rule as the moiré and pitch rows).
function syncJoystickRows() {
    document.querySelectorAll('.joy-only').forEach(row => {
        row.classList.toggle('on', S.joystickEnabled);
    });
}

// ============================================
// CONTROL PANEL TABS + COLLAPSIBLE SECTIONS
// ============================================
// 12 sections split across 5 panes; a pane holds at most 4 sections and each
// section folds under its own heading, so tuning never means hunting through
// a long scroll. Boot pane is SIM: the headless placement check measures
// Retrigger next to the colour selector and needs it painted at start.
let activeTab = 'sim';

function setControlTab(tab) {
    activeTab = tab;
    const panel = document.getElementById('controls');
    if (!panel) return;
    panel.classList.add('tabs-ready');
    panel.querySelectorAll('.section[data-tab]').forEach(section => {
        section.classList.toggle('tab-active', section.dataset.tab === tab);
    });
    panel.querySelectorAll('.tab-btn').forEach(btn => {
        const on = btn.dataset.tabBtn === tab;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    // Every pane starts at its own top; otherwise switching tabs keeps the
    // previous pane's scroll offset and shows the middle of the new one.
    panel.scrollTop = 0;
}

function getActiveTab() {
    return activeTab;
}

// Digit keys must not steal focus from a knob the user is dragging.
function isFormField(target) {
    const tag = target?.tagName;
    return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
}

const TAB_KEYS = { '1': 'sim', '2': 'fx', '3': 'media', '4': 'out', '5': 'sys' };

// Open the panel and switch to a pane from anywhere (portal, keyboard).
function revealControlTab(tab) {
    const panel = document.getElementById('controls');
    if (panel?.classList.contains('hidden')) toggleControls();
    setControlTab(tab);
}

function setupControlTabs() {
    const panel = document.getElementById('controls');
    if (!panel) return;
    panel.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => setControlTab(btn.dataset.tabBtn));
    });
    // Fold state belongs to the section, not the pane: collapsing SIMULATION
    // and finding it still collapsed later is the point.
    panel.querySelectorAll('.section[data-tab] h4').forEach(heading => {
        heading.addEventListener('click', () => heading.parentElement.classList.toggle('collapsed'));
    });
    setControlTab(activeTab);
}

// Signal FX controls: panel id, state suffix, label precision. The feedback
// zoom needs three decimals — 1.004 is the whole effect, and 1.00 reads as off.
const SIGNAL_CONTROLS = [
    { key: 'curvature', id: 'signal-curvature', dp: 2 },
    { key: 'scanlines', id: 'signal-scanlines', dp: 2 },
    { key: 'grain', id: 'signal-grain', dp: 2 },
    { key: 'glitch', id: 'signal-glitch', dp: 2 },
    { key: 'edgeGlow', id: 'signal-edge', dp: 2 },
    { key: 'chroma', id: 'signal-chroma', dp: 2 },
    { key: 'fold', id: 'signal-fold', dp: 2 },
    { key: 'bands', id: 'signal-bands', dp: 2 },
    { key: 'feedback', id: 'signal-feedback', dp: 2 },
    { key: 'feedbackZoom', id: 'signal-smear', dp: 3 },
    { key: 'feedbackDrift', id: 'signal-drift', dp: 3 }
];

const PITCH_SHAPES = ['cube', 'plane', 'moire', 'tesseract', 'ruled'];

// Particle count label: K up to 999K, then M. Amber above 200K because that
// is where the per-frame CPU pass stops being free on a mid-range GPU.
function syncParticleCountLabel() {
    const label = document.getElementById('particle-count-value');
    const n = S.particleCount;
    label.textContent = n >= 1000000
        ? (n / 1000000).toFixed(2) + 'M'
        : (n / 1000).toFixed(0) + 'K';
    label.classList.toggle('warn', n > 200000);
    document.getElementById('particle-count').textContent = n.toLocaleString();
}

function syncMoireRows(targetShape) {
    const shape = targetShape || S.currentShape;
    const on = shape === 'moire';
    document.querySelectorAll('.moire-only').forEach(row => {
        row.classList.toggle('on', on);
    });
    const pitchOn = PITCH_SHAPES.includes(shape);
    document.querySelectorAll('.pitch-only').forEach(row => {
        row.classList.toggle('on', pitchOn);
    });
}

// Form knobs mutate S only. The frame loop is what pushes S into the position
// buffer, and it is gated on `!S.isPaused` — so a knob turned while the
// simulation was frozen did nothing at all (the workaround was to change
// particle count or colour, whose handlers call the writer directly). Flag the
// field dirty instead of writing from here: the loop spends exactly one extra
// frame on it, and a drag at 500K does not pay 60 rewrites per second.
function applyFormChange() {
    S.formDirty = true;
}

function setAudioStatus(text, cls) {
    const el = document.getElementById('audio-status');
    if (!el) return;
    el.textContent = text;
    el.className = 'audio-status' + (cls ? ' ' + cls : '');
}

// ============================================
// UI LEAF FUNCTIONS (moved verbatim from main.js, S3)
// ============================================
function updateUIFromState() {
    document.getElementById('particle-count-slider').value = S.particleCount;
    syncParticleCountLabel();
    document.getElementById('particle-size').value = S.particleSize;
    document.getElementById('particle-size-value').textContent = S.particleSize.toFixed(1);
    document.getElementById('sim-speed').value = S.simSpeed;
    document.getElementById('sim-speed-value').textContent = S.simSpeed.toFixed(2);
    document.getElementById('shape-select').value = S.currentShape;
    document.getElementById('form-scale').value = S.formScale;
    document.getElementById('form-scale-value').textContent = S.formScale.toFixed(0);
    document.getElementById('form-rotation').value = S.formRotationSpeed;
    document.getElementById('form-rotation-value').textContent = S.formRotationSpeed.toFixed(2);
    document.getElementById('form-chaos').value = S.formChaos;
    document.getElementById('form-chaos-value').textContent = S.formChaos;
    document.getElementById('moire-layers').value = S.moireLayers;
    document.getElementById('moire-layers-value').textContent = S.moireLayers;
    document.getElementById('moire-twist').value = S.moireTwistDeg;
    document.getElementById('moire-twist-value').textContent = S.moireTwistDeg;
    document.getElementById('moire-gap').value = S.moireGap;
    document.getElementById('moire-gap-value').textContent = S.moireGap.toFixed(2);
    document.getElementById('form-pitch').value = S.formPitch;
    document.getElementById('form-pitch-value').textContent = S.formPitch.toFixed(2);
    syncMoireRows();
    document.getElementById('color-mode').value = S.colorMode;
    document.getElementById('hue-offset').value = S.hueOffset;
    document.getElementById('hue-offset-value').textContent = S.hueOffset + '°';
    document.getElementById('anim-select').value = S.colorAnimation;
    document.getElementById('bloom-toggle').checked = S.bloomEnabled;
    document.getElementById('bloom-intensity').value = S.bloomIntensity;
    document.getElementById('bloom-intensity-value').textContent = S.bloomIntensity.toFixed(1);
    document.getElementById('trail-toggle').checked = S.trailEnabled;
    document.getElementById('rotate-speed').value = S.rotateSpeed;
    document.getElementById('rotate-speed-value').textContent = S.rotateSpeed.toFixed(1);
    document.getElementById('auto-rotate').checked = S.autoRotate;
    document.getElementById('twinkle-toggle').checked = S.twinkleEnabled;
    document.getElementById('starfield-toggle').checked = S.starfieldEnabled;
    document.getElementById('aberration-toggle').checked = S.aberrationEnabled;
    document.getElementById('ascii-toggle').checked = S.asciiEnabled;
    document.getElementById('ascii-scale').value = S.asciiScale;
    document.getElementById('ascii-scale-value').textContent = S.asciiScale.toFixed(2);
    document.getElementById('ascii-set').value = String(Math.min(S.asciiSet, render.getAsciiSetNames().length - 1));
    document.getElementById('ascii-rate').value = S.asciiRate;
    document.getElementById('ascii-rate-value').textContent = S.asciiRate.toFixed(1);
    document.getElementById('pointerfx-toggle').checked = S.pointerFxEnabled;
    document.getElementById('joystick-toggle').checked = S.joystickEnabled;
    document.getElementById('joystick-sens').value = S.joystickSensitivity;
    document.getElementById('joystick-sens-value').textContent = S.joystickSensitivity.toFixed(1);
    for (const { key, id, dp } of SIGNAL_CONTROLS) {
        const input = document.getElementById(id);
        const value = document.getElementById(id + '-value');
        const stateKey = 'signal' + key[0].toUpperCase() + key.slice(1);
        if (input) input.value = S[stateKey];
        if (value) value.textContent = Number(S[stateKey]).toFixed(dp);
    }
    const midiInput = document.getElementById('midi-intensity');
    const midiValue = document.getElementById('midi-intensity-value');
    if (midiInput) midiInput.value = S.midiIntensity;
    if (midiValue) midiValue.textContent = Number(S.midiIntensity).toFixed(2);
    syncJoystickRows();
    updateHudFormName();
}

function toggleHUD() {
    document.getElementById('hud').classList.toggle('hidden');
}

function toggleControls() {
    document.getElementById('controls').classList.toggle('hidden');
}

function initializeNeuralLink() {
    const calibScreen = document.getElementById('calibration');
    const linkStatus = document.getElementById('link-status');
    const calibStatus = document.getElementById('calibration-status');

    calibScreen.classList.add('active');
    let progress = 0;
    const interval = setInterval(() => {
        progress += 10;
        if (progress >= 100) {
            clearInterval(interval);
            calibScreen.classList.remove('active');
            linkStatus.textContent = 'ONLINE';
            linkStatus.style.color = '#0f8';
            calibStatus.style.display = 'block';
            showNotification('NEURAL LINK CALIBRATED!');
        }
    }, 300);
}

function toggleLiveUpdate() {
    S.liveUpdateEnabled = !S.liveUpdateEnabled;
    const btn = document.getElementById('btn-live-update');
    if (btn) {
        btn.textContent = S.liveUpdateEnabled ? '⚡ LIVE: ON' : '⚡ LIVE UPDATE';
        btn.style.background = S.liveUpdateEnabled ? 'rgba(0, 255, 100, 0.3)' : '';
    }
    showNotification(S.liveUpdateEnabled ? 'LIVE UPDATE ENABLED' : 'LIVE UPDATE DISABLED');
}

function togglePlayPause() {
    S.isPaused = !S.isPaused;
    const btn = document.getElementById('btn-play-pause');
    if (btn) btn.textContent = S.isPaused ? '▶️ Play' : '⏸️ Pause';
    showNotification(S.isPaused ? 'PAUSED' : 'RESUMED');
}

function copyPrompt() {
    const prompt = 'Ether Resonance: ' + S.currentShape + ', ' + S.particleCount + ' particles, ' + S.colorMode + ' mode, animation ' + S.colorAnimation;
    navigator.clipboard.writeText(prompt).then(() => {
        showNotification('PROMPT COPIED!');
    });
}

function toggleGuide() {
    document.getElementById('guide').classList.toggle('hidden');
}

function toggleDrawingPad() {
    const pad = document.getElementById('drawing-pad');
    const toggle = document.getElementById('drawing-pad-toggle');
    pad.classList.toggle('hidden');
    const drawingPad = render.getDrawingPad();
    if (pad.classList.contains('hidden')) {
        drawingPad.setEnabled(false);
        toggle.textContent = '🎨';
        toggle.title = 'Show Drawing Pad';
    } else {
        drawingPad.setEnabled(true);
        toggle.textContent = '✖️';
        toggle.title = 'Hide Drawing Pad';
    }
}

function selectTool(tool) {
    const drawingPad = render.getDrawingPad();
    drawingPad.setTool(tool);
    const penBtn = document.getElementById('btn-pen');
    const eraserBtn = document.getElementById('btn-eraser');
    if (tool === 'eraser') {
        penBtn.classList.remove('active');
        eraserBtn.classList.add('active');
    } else {
        eraserBtn.classList.remove('active');
        penBtn.classList.add('active');
    }
}

function toggleFullscreen() {
    if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => showNotification('FULLSCREEN DENIED'));
    } else {
        document.exitFullscreen();
    }
}

// Playback hook: DOM only. render.js reads the audio engine itself and hands
// over the two computed values (Appendix A4) — this module never touches the
// engine instance.
function updatePlaybackUI(playing, progress) {
    const btn = document.getElementById('btn-play-pause-track');
    if (btn) btn.textContent = playing ? '⏸️' : '▶️';
    const seek = document.getElementById('audio-seek');
    if (seek) seek.value = Math.round(progress * 100);
}

// Photo mode: layout source built on upload, plus the offset source to
// restore when photo mode is switched back off.
let photoSource = null;
let prePhotoSource = null;
let cameraActive = false;

// ============================================
// AUDIO REACTIVITY
// ============================================
async function startMic() {
    try {
        const audioEngine = new AudioEngine();
        await audioEngine.startMic();
        render.setAudioEngine(audioEngine);
        setAudioStatus('MIC: ONLINE', 'on');
        showNotification('MIC ENABLED');
    } catch {
        render.setAudioEngine(null);
        setAudioStatus('MIC ERROR');
        showNotification('MIC ACCESS DENIED');
    }
}

async function startSystemAudio() {
    try {
        const audioEngine = new AudioEngine();
        await audioEngine.startSystem();
        render.setAudioEngine(audioEngine);
        setAudioStatus('SYSTEM AUDIO: ONLINE', 'on');
        showNotification('SYSTEM AUDIO CAPTURED');
    } catch {
        render.setAudioEngine(null);
        setAudioStatus('SYSTEM CAPTURE CANCELLED');
        showNotification('SYSTEM CAPTURE FAILED');
    }
}

async function loadAudioTrack() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'audio/*';
    input.onchange = async e => {
        const file = e.target.files[0];
        if (!file) return;
        try {
            const audioEngine = new AudioEngine();
            await audioEngine.loadFile(file);
            render.setAudioEngine(audioEngine);
            setAudioStatus('TRACK: ' + file.name, 'on');
            document.getElementById('playback-row')?.classList.add('visible');
            render.updatePlaybackUI();
            showNotification('AUDIO TRACK LOADED');
        } catch {
            render.setAudioEngine(null);
            setAudioStatus('TRACK ERROR');
            showNotification('AUDIO LOAD FAILED');
        }
    };
    input.click();
}

function stopAudio() {
    const eng = render.getAudioEngine();
    if (eng) eng.stop();
    render.setAudioEngine(null);
    setAudioStatus('OFF');
    document.getElementById('playback-row')?.classList.remove('visible');
    showNotification('AUDIO DISABLED');
}

function toggleGodMode() {
    S.godModeActive = !S.godModeActive;
    const btn = document.getElementById('btn-god-mode');
    if (btn) {
        btn.textContent = S.godModeActive ? '🤖 GOD: ON' : '🤖 God Mode';
        btn.classList.toggle('active', S.godModeActive);
    }
    showNotification(S.godModeActive ? 'GOD MODE ENABLED' : 'GOD MODE DISABLED');
}

function togglePhotoMode() {
    if (!S.photoMode && !photoSource) {
        showNotification('PHOTO MODE: UPLOAD AN IMAGE FIRST');
        return;
    }
    S.photoMode = !S.photoMode;
    const btn = document.getElementById('btn-photo');
    if (btn) {
        btn.textContent = S.photoMode ? '📸 PHOTO: ON' : '📸 Photo Mode';
        btn.classList.toggle('active', S.photoMode);
    }
    if (S.photoMode) {
        prePhotoSource = getOffsetSource();
        setOffsetSource(photoSource);
    } else {
        setOffsetSource(prePhotoSource);
        prePhotoSource = null;
    }
    regenerateOffsets(S.particleCount);
    S.colorsDirty = true;
    render.updateParticles();
    showNotification(S.photoMode ? 'PHOTO MODE ENABLED' : 'PHOTO MODE OFF');
}

// ============================================
// LIVE CAMERA
// ============================================
// camera.js grabs frames and hands over a 'photo' offset source ~30x/s;
// this side owns photo-mode entry/exit and the diagnostic overlay. Entering
// photo mode reuses the exact state changes of togglePhotoMode's ON branch;
// stopping reuses its OFF branch via togglePhotoMode() itself, so an upload
// made before starting the camera is restored afterwards.
function updateCameraOverlay(st) {
    const el = document.getElementById('camera-status');
    if (!el) return;
    if (!st) st = camera.getCameraStats();
    if (!st.active && !st.error) {
        el.style.display = 'none';
        return;
    }
    el.style.display = 'block';
    if (st.error) {
        el.textContent = '📷 ' + st.error;
        el.classList.add('err');
    } else {
        el.textContent = '📷 LIVE ' + (camera.getFacing() === 'user' ? 'FRONT' : 'REAR') +
            ' ' + st.w + '×' + st.h + ' @' + Math.round(st.fps) + 'fps ×' + st.gain.toFixed(1);
        el.classList.remove('err');
    }
}

async function flipCameraMode() {
    if (!cameraActive) return;
    const facing = await camera.flipCamera();
    if (!facing) {
        showNotification('CAMERA FLIP FAILED');
    } else {
        showNotification(facing === 'user' ? 'CAMERA: FRONT' : 'CAMERA: REAR');
    }
    updateCameraOverlay();
}

function onCameraFrame(src) {
    photoSource = src;
    if (!S.photoMode) {
        // enter photo mode — same state changes as togglePhotoMode ON branch
        S.photoMode = true;
        const btn = document.getElementById('btn-photo');
        if (btn) {
            btn.textContent = '📸 PHOTO: ON';
            btn.classList.add('active');
        }
        prePhotoSource = getOffsetSource();
        showNotification('PHOTO MODE: LIVE CAMERA');
    }
    setOffsetSource(src);
    regenerateOffsets(S.particleCount);
    S.colorsDirty = true;
}

async function toggleCameraMode() {
    const btn = document.getElementById('btn-camera');
    if (!cameraActive) {
        showNotification('CAMERA: REQUESTING…');
        updateCameraOverlay();
        const ok = await camera.startCamera(onCameraFrame, updateCameraOverlay);
        if (!ok) {
            showNotification('CAMERA FAILED — SEE OVERLAY');
            updateCameraOverlay();
            return;
        }
        cameraActive = true;
        if (btn) {
            btn.textContent = '📷 CAMERA: ON';
            btn.classList.add('active');
        }
    } else {
        camera.stopCamera();
        cameraActive = false;
        if (btn) {
            btn.textContent = '📷 Camera';
            btn.classList.remove('active');
        }
        if (S.photoMode) togglePhotoMode(); // unwind restores whatever was before the camera
        updateCameraOverlay();
    }
}

// ============================================
// CONFIG (presets, URL, cloud)
// ============================================
function writeConfigToState(cfg) {
    cfg = sanitizeConfig(cfg);
    let countChanged = false;
    if (typeof cfg.particleCount === 'number' && cfg.particleCount !== S.particleCount) {
        S.particleCount = Math.min(MAX_PARTICLES, Math.max(1000, cfg.particleCount));
        countChanged = true;
    }
    if (cfg.shape) S.currentShape = cfg.shape;
    if (typeof cfg.formScale === 'number') S.formScale = cfg.formScale;
    if (typeof cfg.formRotationSpeed === 'number') S.formRotationSpeed = cfg.formRotationSpeed;
    if (typeof cfg.formChaos === 'number') S.formChaos = cfg.formChaos;
    if (typeof cfg.moireLayers === 'number') S.moireLayers = cfg.moireLayers;
    if (typeof cfg.moireTwistDeg === 'number') S.moireTwistDeg = cfg.moireTwistDeg;
    if (typeof cfg.moireGap === 'number') S.moireGap = cfg.moireGap;
    if (typeof cfg.formPitch === 'number') S.formPitch = cfg.formPitch;
    if (cfg.colorMode) S.colorMode = cfg.colorMode;
    if (typeof cfg.hueOffset === 'number') S.hueOffset = cfg.hueOffset;
    if (cfg.colorAnimation) S.colorAnimation = cfg.colorAnimation;
    if (typeof cfg.bloomEnabled === 'boolean') S.bloomEnabled = cfg.bloomEnabled;
    if (typeof cfg.bloomIntensity === 'number') S.bloomIntensity = cfg.bloomIntensity;
    if (typeof cfg.trailEnabled === 'boolean') S.trailEnabled = cfg.trailEnabled;
    if (typeof cfg.particleSize === 'number') S.particleSize = cfg.particleSize;
    if (typeof cfg.simSpeed === 'number') S.simSpeed = cfg.simSpeed;
    if (typeof cfg.autoRotate === 'boolean') S.autoRotate = cfg.autoRotate;
    if (typeof cfg.rotateSpeed === 'number') S.rotateSpeed = cfg.rotateSpeed;
    if (typeof cfg.twinkleEnabled === 'boolean') S.twinkleEnabled = cfg.twinkleEnabled;
    if (typeof cfg.starfieldEnabled === 'boolean') S.starfieldEnabled = cfg.starfieldEnabled;
    if (typeof cfg.aberrationEnabled === 'boolean') S.aberrationEnabled = cfg.aberrationEnabled;
    if (typeof cfg.asciiEnabled === 'boolean') S.asciiEnabled = cfg.asciiEnabled;
    // through render.setAsciiScale rather than assigning S directly: that is
    // where the min/max clamp lives, so a URL or cloud preset cannot smuggle in
    // a cell size the atlas cannot render legibly
    if (typeof cfg.asciiScale === 'number' && cfg.asciiScale > 0) render.setAsciiScale(cfg.asciiScale);
    if (typeof cfg.asciiSet === 'number') S.asciiSet = Math.max(0, Math.round(cfg.asciiSet));
    if (typeof cfg.asciiRate === 'number') S.asciiRate = Math.min(20, Math.max(0, cfg.asciiRate));
    if (typeof cfg.pointerFxEnabled === 'boolean') S.pointerFxEnabled = cfg.pointerFxEnabled;
    if (typeof cfg.joystickEnabled === 'boolean') S.joystickEnabled = cfg.joystickEnabled;
    if (typeof cfg.joystickSensitivity === 'number') S.joystickSensitivity = cfg.joystickSensitivity;
    for (const { key } of SIGNAL_CONTROLS) {
        const cfgKey = 'signal' + key[0].toUpperCase() + key.slice(1);
        if (typeof cfg[cfgKey] === 'number') S[cfgKey] = cfg[cfgKey];
    }
    // Not part of SIGNAL_CONTROLS/collectConfig, but a preset or reset may
    // still carry it, so it is applied when present and left alone otherwise.
    if (typeof cfg.midiIntensity === 'number') S.midiIntensity = cfg.midiIntensity;
    return countChanged;
}

function applyConfig(cfg) {
    if (!cfg) return;
    const countChanged = writeConfigToState(cfg);
    render.applyConfigRender(countChanged);
    updateUIFromState();
}

// ============================================
// PRESETS
// ============================================
function savePreset(slot = 1, btn = null, label = null) {
    const preset = collectConfig();
    preset.savedAt = new Date().toISOString();
    localStorage.setItem('ether-preset-' + slot, JSON.stringify(preset));

    if (btn) {
        const original = btn.textContent;
        btn.textContent = '✅ Saved!';
        btn.style.background = 'rgba(0, 255, 100, 0.4)';
        setTimeout(() => {
            btn.textContent = original;
            btn.style.background = '';
        }, 1000);
    }
    // The quick slot beside the scene controls is not numbered in the UI, so
    // telling the user "PRESET 4 SAVED" names a slot they cannot see.
    showNotification(`PRESET ${label || slot} SAVED`);
}

function loadPreset(slot = 1, label = null) {
    const saved = localStorage.getItem('ether-preset-' + slot);
    if (!saved) {
        showNotification(`NO PRESET IN SLOT ${label || slot}`);
        return;
    }
    try {
        const preset = JSON.parse(saved);
        applyConfig(preset);
        showNotification(`PRESET ${label || slot} LOADED`);
    } catch {
        showNotification('PRESET CORRUPTED');
    }
}

function publishPreset() {
    const b64 = btoa(encodeURIComponent(JSON.stringify(collectConfig())));
    const url = location.origin + location.pathname + '#preset=' + b64;
    navigator.clipboard.writeText(url).then(() => {
        showNotification('SHARE LINK COPIED!');
    }).catch(() => {
        showNotification('COPY FAILED — URL: ' + url);
    });
}

function loadCloudShape() {
    const preset = CLOUD_SHAPES[Math.floor(Math.random() * CLOUD_SHAPES.length)];
    const cfg = Object.assign({}, collectConfig(), preset);
    if (cfg.shape !== S.currentShape) {
        render.morphToShape(cfg.shape, 1.2);
    }
    applyConfig(cfg);
    showNotification('CLOUD SHAPE: ' + cfg.shape.toUpperCase());
}

// ============================================
// EXPORT: CODE
// ============================================
const SHAPE_FN_SRC = writeShapePosition.toString();
const COLOR_FN_SRC = writeParticleColor.toString();

function exportCode(type) {
    const code = generateExportCode(type, {
        shapeFnSrc: SHAPE_FN_SRC,
        colorFnSrc: COLOR_FN_SRC,
        config: collectConfig()
    });
    const ext = type === 'react' ? 'jsx' : type === 'vanilla' ? 'html' : 'js';
    const name = type === 'vanilla' ? 'ether-resonance.html' : 'ether-resonance-' + type + '.' + ext;
    downloadBlob(new Blob([code], { type: 'text/plain;charset=utf-8' }), name);
    showNotification('EXPORTED: ' + name);
}

function copyCode() {
    const platform = document.getElementById('export-platform').value;
    const code = generateExportCode(platform, {
        shapeFnSrc: SHAPE_FN_SRC,
        colorFnSrc: COLOR_FN_SRC,
        config: collectConfig()
    });
    navigator.clipboard.writeText(code).then(() => {
        showNotification('CODE COPIED!');
        const btn = document.getElementById('btn-copy');
        const original = btn.textContent;
        btn.textContent = '✅ Copied!';
        setTimeout(() => { btn.textContent = original; }, 2000);
    }).catch(err => {
        showNotification('COPY FAILED');
    });
}

// ============================================
// EXPORT: POINT CLOUDS
// ============================================
function exportPly() {
    const H = render.getHandles();
    if (!H.geometry) return;
    const count = S.particleCount;
    const pos = render.currentPositions(count);
    downloadBlob(new Blob([buildPlyText(pos, count)], { type: 'text/plain' }), 'ether-resonance.ply');
    showNotification('PLY EXPORTED (' + count + ' VERTICES)');
}

function exportObj() {
    const H = render.getHandles();
    if (!H.geometry) return;
    const count = S.particleCount;
    const pos = render.currentPositions(count);
    downloadBlob(new Blob([buildObjText(pos, count)], { type: 'text/plain' }), 'ether-resonance.obj');
    showNotification('OBJ EXPORTED (' + count + ' VERTICES)');
}

function exportGlb() {
    const H = render.getHandles();
    if (!H.geometry) return;
    const count = S.particleCount;
    const pos = render.currentPositions(count);
    downloadBlob(new Blob([buildGlbBuffer(pos, count)], { type: 'model/gltf-binary' }), 'ether-resonance.glb');
    showNotification('GLB EXPORTED (' + count + ' VERTICES)');
}

// ============================================
// UPLOADS
// ============================================
function uploadFile(type) {
    if (type === 'video') {
        showNotification('VIDEO UPLOAD: USE AUDIO TRACK INSTEAD');
        return;
    }
    const accept = type === '3d' ? '.obj,.glb,.gltf,.ply' : type === 'audio' ? 'audio/*' : 'image/*';
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = e => {
        const file = e.target.files[0];
        if (file) handleUpload(type, file);
    };
    input.click();
}

function loadImageFile(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { resolve(img); URL.revokeObjectURL(url); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
        img.src = url;
    });
}

const IMAGE_LAB_WIDTH = 960;
const IMAGE_LAB_HEIGHT = 600;
let imageLabImage = null;
let imageLabRenderQueued = false;

function imageLabOptions() {
    const value = id => document.getElementById('image-lab-' + id);
    return {
        fit: value('fit').value,
        effect: value('effect').value,
        brightness: Number(value('brightness').value),
        contrast: Number(value('contrast').value),
        saturation: Number(value('saturation').value),
        crt: Number(value('crt').value),
        rgbShift: Number(value('rgb').value)
    };
}

function renderImageLab() {
    if (!imageLabImage) return;
    const canvas = document.getElementById('image-lab-preview');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    canvas.width = IMAGE_LAB_WIDTH;
    canvas.height = IMAGE_LAB_HEIGHT;
    context.fillStyle = '#080a0e';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const options = imageLabOptions();
    const rect = getFittedImageRect(imageLabImage.naturalWidth, imageLabImage.naturalHeight,
        canvas.width, canvas.height, options.fit);
    context.drawImage(imageLabImage, rect.x, rect.y, rect.width, rect.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const processed = processImagePixels(pixels, options);
    context.putImageData(new ImageData(processed.data, processed.width, processed.height), 0, 0);
    for (const key of ['brightness', 'contrast', 'saturation', 'crt', 'rgb']) {
        const input = document.getElementById('image-lab-' + key);
        document.getElementById('image-lab-' + key + '-value').value = input.value;
    }
}

function scheduleImageLabRender() {
    if (imageLabRenderQueued) return;
    imageLabRenderQueued = true;
    requestAnimationFrame(() => {
        imageLabRenderQueued = false;
        try { renderImageLab(); } catch { showNotification('IMAGE FILTER FAILED'); }
    });
}

function applyImageLabPreset(name) {
    const preset = IMAGE_LAB_PRESETS[name];
    if (!preset) return;
    document.getElementById('image-lab-effect').value = preset.effect;
    for (const key of ['brightness', 'contrast', 'saturation', 'crt', 'rgbShift']) {
        const id = key === 'rgbShift' ? 'rgb' : key;
        const input = document.getElementById('image-lab-' + id);
        if (input) input.value = String(preset[key]);
    }
    scheduleImageLabRender();
}

function openImageLab(file) {
    const extension = file?.name?.split('.').pop()?.toLowerCase();
    if (!file || (!(file.type || '').startsWith('image/') && !['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(extension))) {
        showNotification('CHOOSE AN IMAGE FILE');
        return;
    }
    if (file.size > 25 * 1024 * 1024) {
        showNotification('IMAGE TOO LARGE (25 MB MAX)');
        return;
    }
    loadImageFile(file).then(image => {
        const pixels = image.naturalWidth * image.naturalHeight;
        if (!pixels || pixels > 32_000_000) {
            showNotification('IMAGE TOO LARGE (32 MP MAX)');
            return;
        }
        imageLabImage = image;
        document.getElementById('image-lab-filename').textContent = file.name;
        document.getElementById('image-lab').hidden = false;
        applyImageLabPreset('clean');
        document.getElementById('image-lab-close').focus();
    }).catch(() => showNotification('IMAGE LOAD FAILED'));
}

function closeImageLab() {
    const modal = document.getElementById('image-lab');
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    imageLabImage = null;
    document.getElementById('btn-upload-image')?.focus();
}

// ============================================
// PAINT — progressive stroke rendering
// ============================================
// The painter module is pure; this block is the only place that touches the
// DOM. Reveal is driven by strokeProgressForFrame so the timeline stays
// monotonic, and audio mode scales the *pace* rather than re-planning the
// strokes — re-planning every frame would make the drawing shimmer and would
// cost a full CDF sample per stroke per frame.
const PAINT_MAX_SIDE = 480;
let paintStrokes = null;
let paintStyleId = 'pencil';
let paintRaf = 0;
let paintFrame = 0;
let paintPlaying = false;
let paintRevealed = 0;

function paintCanvas() {
    return document.getElementById('paint-preview');
}

function paintHint(text) {
    const el = document.getElementById('paint-hint');
    if (el) el.textContent = text;
}

// Sample the loaded image into a buffer the painter can read. Sized to the
// image's own shape: forcing 480x300 would stretch every painting.
function paintSourceData() {
    if (!imageLabImage) return null;
    const iw = imageLabImage.naturalWidth || imageLabImage.width;
    const ih = imageLabImage.naturalHeight || imageLabImage.height;
    if (!(iw > 0) || !(ih > 0)) return null;
    const k = Math.min(1, PAINT_MAX_SIDE / Math.max(iw, ih));
    const w = Math.max(2, Math.round(iw * k));
    const h = Math.max(2, Math.round(ih * k));
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(imageLabImage, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
}

function preparePaint() {
    const canvas = paintCanvas();
    if (!canvas) return false;
    const data = paintSourceData();
    if (!data) {
        paintHint('Load an image first (UPLOAD → Image).');
        showNotification('PAINT NEEDS AN IMAGE');
        return false;
    }
    const style = paintStyleById(paintStyleId);
    if (!style) return false;

    canvas.width = data.width;
    canvas.height = data.height;

    const cols = Math.max(8, Math.min(64, Math.round(data.width / 8)));
    const rows = gridRowsFor(data, data.width, data.height, cols);
    const lum = buildLuminanceGrid(data, data.width, data.height, cols);
    const wanted = parseInt(document.getElementById('paint-count')?.value, 10) || 1400;
    const count = estimateStrokeBudget(data.width, data.height, Math.max(wanted, 4000));
    // chroma only matters for the styles that read colour; skipping the second
    // box-average halves the prep cost on pencil/charcoal/linocut.
    const chroma = style.hueFromImage ? buildChromaGrid(data, data.width, data.height, cols) : null;
    paintStrokes = planStrokes(lum, cols, rows, {
        style: paintStyleId,
        seed: 20260101,
        count: Math.max(200, count || wanted),
        chroma
    });
    paintHint(`${paintStrokes.length} strokes · ${style.label}`);
    return true;
}

function drawPaint(revealed) {
    const canvas = paintCanvas();
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#080a0e';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    renderStrokesToCanvas(ctx, paintStrokes, revealed, paintStyleId, canvas.width, canvas.height);
    paintRevealed = revealed;
}

function stopPaint() {
    paintPlaying = false;
    if (paintRaf) cancelAnimationFrame(paintRaf);
    paintRaf = 0;
}

function playPaint() {
    if (!paintStrokes || !paintStrokes.length) {
        if (!preparePaint()) return;
    }
    stopPaint();
    paintPlaying = true;
    paintFrame = 0;
    const seconds = parseFloat(document.getElementById('paint-seconds')?.value) || 6;
    const audioDrive = !!document.getElementById('paint-audio')?.checked;
    const total = paintStrokes.length;
    let last = performance.now();

    const step = () => {
        if (!paintPlaying) return;
        const now = performance.now();
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;

        let revealed;
        if (audioDrive) {
            // Pace follows the track: a loud passage advances more strokes per
            // second, a beat dumps a burst. The count itself never decreases.
            const eng = render.getAudioEngine();
            const f = eng && eng.active ? eng.getFrame() : { level: 0, beat: false };
            const base = total / Math.max(0.5, seconds);
            const rate = base * (1 + (f.level || 0) * 2.2) + (f.beat ? base * 0.8 : 0);
            revealed = Math.min(total, Math.floor(paintRevealed + rate * dt));
            if (revealed <= paintRevealed && paintRevealed < total) revealed = paintRevealed + 1;
        } else {
            paintFrame += dt * 60;
            revealed = strokeProgressForFrame(total, paintFrame, 60, seconds);
        }

        drawPaint(revealed);
        if (revealed >= total) {
            stopPaint();
            paintHint('Done · ' + total + ' strokes');
            return;
        }
        paintRaf = requestAnimationFrame(step);
    };
    drawPaint(0);
    paintRaf = requestAnimationFrame(step);
}

function applyPaintToParticles() {
    const canvas = paintCanvas();
    if (!canvas || !paintStrokes) {
        showNotification('NOTHING PAINTED YET');
        return;
    }
    if (paintRevealed === 0) drawPaint(paintStrokes.length);
    photoSource = buildPhotoSourceFromImage(canvas, S.particleCount);
    if (!S.photoMode) {
        prePhotoSource = getOffsetSource();
        S.photoMode = true;
        const button = document.getElementById('btn-photo');
        if (button) {
            button.textContent = '📸 PHOTO: ON';
            button.classList.add('active');
        }
    }
    setOffsetSource(photoSource);
    regenerateOffsets(S.particleCount);
    S.colorsDirty = true;
    render.updateParticles();
    showNotification('PAINTING APPLIED TO PARTICLES');
}

function setupPaint() {
    document.querySelectorAll('[data-paint]').forEach(btn => {
        btn.addEventListener('click', () => {
            paintStyleId = btn.dataset.paint;
            document.querySelectorAll('[data-paint]').forEach(b =>
                b.classList.toggle('active', b === btn));
            stopPaint();
            if (preparePaint()) drawPaint(0);
        });
    });
    document.getElementById('paint-count')?.addEventListener('input', e => {
        document.getElementById('paint-count-value').textContent = e.target.value;
    });
    document.getElementById('paint-seconds')?.addEventListener('input', e => {
        document.getElementById('paint-seconds-value').textContent = Number(e.target.value).toFixed(1);
    });
    document.getElementById('btn-paint-play')?.addEventListener('click', playPaint);
    document.getElementById('btn-paint-stop')?.addEventListener('click', () => {
        stopPaint();
        paintHint('Stopped at ' + paintRevealed + ' strokes');
    });
    document.getElementById('btn-paint-apply')?.addEventListener('click', applyPaintToParticles);
    document.querySelector('[data-paint="pencil"]')?.classList.add('active');
    // A hidden tab must not keep a second rAF loop alive next to the renderer's.
    document.addEventListener('visibilitychange', () => { if (document.hidden) stopPaint(); });
}

// ============================================
// MIDI ENGINE
// ============================================
// Notes feed the same modulation channels as audio (see render.applyModulation),
// so a keyboard and a track can drive the field at once without fighting.
// "Grow forms" turns note attacks into shape changes: the register picks which
// organism, so playing low-to-high walks the shape list like a performer would.
let midiEngine = null;
let midiLastCount = 0;

const MIDI_GROW_SHAPES = CLOUD_SHAPES.map(c => c.shape);

function setMidiStatus(text, cls) {
    const el = document.getElementById('midi-status');
    if (!el) return;
    el.textContent = text;
    el.className = 'audio-status' + (cls ? ' ' + cls : '');
}

// Registered with render as the modulation source. It is pulled once per frame
// rather than pushed on note events, because the note envelope is a function of
// elapsed time: a pushed snapshot would hold the attack value for as long as a
// key stayed down. The meter and the shape trigger read the same frame the
// field does, so all three move together.
function midiFrame() {
    if (!midiEngine || !midiEngine.active) return null;
    const f = midiEngine.frame();

    const meter = document.getElementById('midi-level');
    if (meter) meter.style.width = Math.min(100, f.energy * 100).toFixed(1) + '%';

    // Attack detection: a rising note count means keys were pressed since the
    // last frame, not released. Only then does the shape move, so holding a
    // chord does not strobe through ten forms.
    if (f.count > midiLastCount && document.getElementById('midi-grow')?.checked) {
        const idx = Math.min(MIDI_GROW_SHAPES.length - 1, Math.max(0, Math.floor(f.pitch * MIDI_GROW_SHAPES.length)));
        const shape = MIDI_GROW_SHAPES[idx];
        if (shape && shape !== S.currentShape && !S.isMorphing) {
            render.morphToShape(shape, 1.1);
            uiHooks.updateHudFormName();
        }
    }
    midiLastCount = f.count;
    return f;
}

async function toggleMidi() {
    const btn = document.getElementById('btn-midi-toggle');
    if (midiEngine && midiEngine.active) {
        midiEngine.close();
        midiEngine = null;
        midiLastCount = 0;
        if (btn) btn.textContent = '🎹 Enable MIDI';
        setMidiStatus('OFF');
        showNotification('MIDI OFF');
        return;
    }
    if (!createMidiEngine({}).supported) {
        setMidiStatus('UNSUPPORTED', 'danger');
        showNotification('WEB MIDI NOT SUPPORTED HERE');
        return;
    }
    try {
        midiEngine = createMidiEngine({ now: () => performance.now() });
        const ports = await midiEngine.open();
        if (btn) btn.textContent = '🎹 MIDI: ON';
        if (!ports.length) {
            setMidiStatus('NO DEVICE', 'danger');
            showNotification('MIDI OPENED BUT NO INPUTS FOUND');
            return;
        }
        setMidiStatus(ports.length + ' DEVICE' + (ports.length > 1 ? 'S' : '') + ': ' + ports[0]);
        showNotification('MIDI READY: ' + ports[0]);
    } catch (err) {
        midiEngine = null;
        if (btn) btn.textContent = '🎹 Enable MIDI';
        const msg = String(err?.message || '');
        // Permission denial and absence are different failures and the user
        // needs different advice for each, so they are not collapsed together.
        setMidiStatus(msg.includes('UNSUPPORTED') ? 'UNSUPPORTED' : 'DENIED', 'danger');
        showNotification(msg.includes('UNSUPPORTED')
            ? 'WEB MIDI NOT SUPPORTED'
            : 'MIDI PERMISSION DENIED');
    }
}

function setupMidi() {
    // Registered unconditionally: midiFrame() reports null when no device is
    // open, which the modulator treats as silence. Wiring it per-connection
    // would leave a stale source behind if a toggle failed midway.
    render.setMidiSource(midiFrame);
    document.getElementById('btn-midi-toggle')?.addEventListener('click', toggleMidi);
    document.getElementById('btn-midi-clear')?.addEventListener('click', () => {
        midiEngine?._notes.clear();
        midiLastCount = 0;
        const meter = document.getElementById('midi-level');
        if (meter) meter.style.width = '0%';
        showNotification('ALL NOTES OFF');
    });
    document.getElementById('midi-intensity')?.addEventListener('input', e => {
        S.midiIntensity = parseFloat(e.target.value);
        document.getElementById('midi-intensity-value').textContent = S.midiIntensity.toFixed(2);
    });
    // A hidden tab suspends the render loop, but the MIDI device keeps delivering
    // events, so notes held when the user switched away would still read as "down"
    // on return and pin the field at full energy. Clear them on the way out; the
    // modulation source needs no unregistration because it reads live note state.
    document.addEventListener('visibilitychange', () => {
        if (document.hidden && midiEngine) {
            midiEngine._notes.clear();
            midiLastCount = 0;
            const meter = document.getElementById('midi-level');
            if (meter) meter.style.width = '0%';
        }
    });
}

// ============================================
// PROJECT PORTAL (original transition screen)
// ============================================
function openPortal() {
    const portal = document.getElementById('portal');
    if (!portal) return;
    portal.hidden = false;
    document.body.classList.add('portal-open');
    document.getElementById('portal-close')?.focus();
}

function closePortal() {
    const portal = document.getElementById('portal');
    if (!portal || portal.hidden) return;
    portal.hidden = true;
    document.body.classList.remove('portal-open');
    document.getElementById('portal-open')?.focus();
}

function applyImageLabToParticles() {
    const canvas = document.getElementById('image-lab-preview');
    const width = 320;
    const height = Math.max(1, Math.ceil(S.particleCount / width));
    const sample = document.createElement('canvas');
    sample.width = width;
    sample.height = height;
    const context = sample.getContext('2d', { willReadFrequently: true });
    context.drawImage(canvas, 0, 0, width, height);
    photoSource = buildPhotoSourceFromImage(canvas, S.particleCount);

    if (!S.photoMode) {
        prePhotoSource = getOffsetSource();
        S.photoMode = true;
        const button = document.getElementById('btn-photo');
        if (button) {
            button.textContent = '📸 PHOTO: ON';
            button.classList.add('active');
        }
    }
    setOffsetSource(photoSource);
    regenerateOffsets(S.particleCount);
    S.colorsDirty = true;
    render.updateParticles();
    closeImageLab();
    showNotification('IMAGE APPLIED TO PARTICLES');
}

function exportImageLabPng() {
    document.getElementById('image-lab-preview').toBlob(blob => {
        if (blob) downloadBlob(blob, 'ether-resonance-image-lab.png');
        else showNotification('PNG EXPORT FAILED');
    }, 'image/png');
}

// ============================================
// PHOTO SOURCE SAMPLING
// ============================================
// Grid that fits the particle budget while keeping the image aspect:
//   w = floor(sqrt(count * aspect)),  h = floor(count / w)  →  w * h <= count
// (one shrink step guards float rounding). All DOM/canvas work lives here in
// main.js; the pure buildPhotoSource seam in shapes.js stays frame-source
// agnostic so a live camera path can feed it a canvas grab every frame.
function buildPhotoSourceFromImage(img, count) {
    const iw = img.naturalWidth || img.width || 1;
    const ih = img.naturalHeight || img.height || 1;
    const aspect = iw / ih;
    let w = Math.max(1, Math.floor(Math.sqrt(count * aspect)));
    let h = Math.max(1, Math.floor(count / w));
    while (w > 1 && w * h > count) {
        w--;
        h = Math.max(1, Math.floor(count / w));
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    return buildPhotoSource(ctx.getImageData(0, 0, w, h), w, h);
}

async function handleUpload(type, file) {
    if (type === 'audio') {
        try {
            const audioEngine = new AudioEngine();
            await audioEngine.loadFile(file);
            render.setAudioEngine(audioEngine);
            setAudioStatus('TRACK: ' + file.name, 'on');
            document.getElementById('playback-row')?.classList.add('visible');
            render.updatePlaybackUI();
            showNotification('AUDIO TRACK LOADED');
        } catch {
            render.setAudioEngine(null);
            setAudioStatus('TRACK ERROR');
            showNotification('AUDIO LOAD FAILED');
        }
        return;
    }
    if (type === 'image') {
        openImageLab(file);
        return;
    }
    if (type === 'blueprint') {
        try {
            const img = await loadImageFile(file);
            const w = 320;
            const h = Math.max(1, Math.ceil(S.particleCount / w));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, w, h);
            const data = ctx.getImageData(0, 0, w, h).data;
            setOffsetSource({ type: 'image', data: data, w: w, h: h });
            // Photo-mode source from the SAME decoded image: resampled onto a
            // grid derived from the particle budget (w * h <= particleCount).
            photoSource = buildPhotoSourceFromImage(img, S.particleCount);
            if (S.photoMode && photoSource) {
                prePhotoSource = getOffsetSource();
                setOffsetSource(photoSource);
            }
            regenerateOffsets(S.particleCount);
            S.colorsDirty = true;
            render.updateParticles();
            showNotification('IMAGE APPLIED: ' + file.name);
        } catch {
            showNotification('IMAGE LOAD FAILED');
        }
    } else if (type === '3d') {
        render.loadModelOffsetSource(file,
            () => showNotification('MODEL APPLIED: ' + file.name),
            message => showNotification(message));
    }
}


// ASCII set options are built from render.getAsciiSetNames(): publicly the
// list is symbol-only, on private builds loadWordSets() appends word sets
// and this rebuilds the numbering (options stay "1, 2, 3..." per design).
function rebuildAsciiSetOptions() {
    const sel = document.getElementById('ascii-set');
    if (!sel) return;
    const names = render.getAsciiSetNames();
    sel.innerHTML = '';
    names.forEach((n, i) => {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = String(i + 1);
        sel.appendChild(opt);
    });
    if (S.asciiSet >= names.length) S.asciiSet = 0;
    sel.value = String(S.asciiSet);
}

function setupEventListeners() {
    const H = render.getHandles();

    // --- Simulation ---
    const slider = document.getElementById('particle-count-slider');
    slider.addEventListener('input', e => {
        const newCount = parseInt(e.target.value);
        if (newCount !== S.particleCount) {
            S.particleCount = newCount;
            render.rebuildParticles();
        }
        syncParticleCountLabel();
    });

    document.getElementById('particle-size').addEventListener('input', e => {
        render.setParticleSize(parseFloat(e.target.value));
        document.getElementById('particle-size-value').textContent = e.target.value;
    });

    document.getElementById('sim-speed').addEventListener('input', e => {
        S.simSpeed = parseFloat(e.target.value);
        document.getElementById('sim-speed-value').textContent = e.target.value;
    });

    document.getElementById('bloom-toggle').addEventListener('change', e => {
        render.setBloomEnabled(e.target.checked);
    });

    document.getElementById('bloom-intensity').addEventListener('input', e => {
        render.setBloomIntensity(parseFloat(e.target.value));
        document.getElementById('bloom-intensity-value').textContent = e.target.value;
    });

    document.getElementById('trail-toggle').addEventListener('change', e => {
        S.trailEnabled = e.target.checked;
    });

    // --- Form ---
    document.getElementById('shape-select').addEventListener('change', e => {
        render.morphToShape(e.target.value, 1.0);
        updateHudFormName();
        syncMoireRows(e.target.value);
        applyFormChange();
    });

    document.getElementById('form-scale').addEventListener('input', e => {
        S.formScale = parseInt(e.target.value);
        document.getElementById('form-scale-value').textContent = e.target.value;
        applyFormChange();
    });

    document.getElementById('form-rotation').addEventListener('input', e => {
        S.formRotationSpeed = parseFloat(e.target.value);
        document.getElementById('form-rotation-value').textContent = e.target.value;
        applyFormChange();
    });

    document.getElementById('form-chaos').addEventListener('input', e => {
        S.formChaos = parseInt(e.target.value);
        document.getElementById('form-chaos-value').textContent = e.target.value;
        applyFormChange();
    });

    // --- Moiré bench (visible only for the 'moire' shape) ---
    document.getElementById('moire-layers').addEventListener('input', e => {
        S.moireLayers = parseInt(e.target.value);
        document.getElementById('moire-layers-value').textContent = e.target.value;
        applyFormChange();
    });

    document.getElementById('moire-twist').addEventListener('input', e => {
        S.moireTwistDeg = parseFloat(e.target.value);
        document.getElementById('moire-twist-value').textContent = e.target.value;
        applyFormChange();
    });

    document.getElementById('moire-gap').addEventListener('input', e => {
        S.moireGap = parseFloat(e.target.value);
        document.getElementById('moire-gap-value').textContent = S.moireGap.toFixed(2);
        applyFormChange();
    });

    document.getElementById('form-pitch').addEventListener('input', e => {
        S.formPitch = parseFloat(e.target.value);
        document.getElementById('form-pitch-value').textContent = S.formPitch.toFixed(2);
        applyFormChange();
    });

    // --- Color ---
    document.getElementById('color-mode').addEventListener('change', e => {
        S.colorMode = e.target.value;
        S.colorsDirty = true;
        render.updateParticles();
    });

    document.getElementById('hue-offset').addEventListener('input', e => {
        S.hueOffset = parseInt(e.target.value);
        document.getElementById('hue-offset-value').textContent = e.target.value + '°';
        S.colorsDirty = true;
        render.updateParticles();
    });

    document.getElementById('anim-select').addEventListener('change', e => {
        S.colorAnimation = e.target.value;
        S.colorsDirty = true;
        render.updateParticles();
    });

    // --- Retrigger ---
    // Escape hatch for the failure mode the form knobs used to have: a value
    // sitting in S that the frame loop never pushed into the buffers (it is
    // gated on !S.isPaused). Positions are always rewritten, colours follow
    // the dirty flag — so one click settles everything that is pending,
    // without the old workaround of nudging particle count or hue.
    document.getElementById('btn-retrigger').addEventListener('click', () => {
        if (S.isMorphing) {
            showNotification('MORPHING — HOLD ON');
            return;
        }
        S.colorsDirty = true;
        S.formDirty = true;
        render.updateParticles();
        showNotification('FIELD RETRIGGERED');
    });

    // --- Audio ---
    document.getElementById('btn-audio-mic')?.addEventListener('click', startMic);
    document.getElementById('btn-audio-system')?.addEventListener('click', startSystemAudio);
    document.getElementById('btn-audio-file')?.addEventListener('click', loadAudioTrack);
    document.getElementById('btn-audio-stop')?.addEventListener('click', stopAudio);

    document.getElementById('audio-intensity')?.addEventListener('input', e => {
        S.audioIntensity = parseFloat(e.target.value);
        document.getElementById('audio-intensity-value').textContent = S.audioIntensity.toFixed(2);
    });

    document.getElementById('twinkle-toggle')?.addEventListener('change', e => {
        render.setTwinkle(e.target.checked);
    });

    document.getElementById('btn-god-mode')?.addEventListener('click', toggleGodMode);

    // Playback controls (file mode)
    document.getElementById('btn-play-pause-track')?.addEventListener('click', () => {
        const eng = render.getAudioEngine();
        if (eng) {
            eng.togglePlay();
            render.updatePlaybackUI();
        }
    });
    document.getElementById('audio-seek')?.addEventListener('input', e => {
        const eng = H.audioEngine;
        if (eng) eng.setSeek(parseFloat(e.target.value) / 100);
    });
    document.getElementById('audio-volume')?.addEventListener('input', e => {
        const eng = H.audioEngine;
        if (eng) eng.setVolume(parseFloat(e.target.value) / 100);
    });

    // --- Camera ---
    document.getElementById('rotate-speed').addEventListener('input', e => {
        render.setRotateSpeed(parseFloat(e.target.value));
        document.getElementById('rotate-speed-value').textContent = e.target.value;
    });

    document.getElementById('auto-rotate').addEventListener('change', e => {
        render.setAutoRotate(e.target.checked);
    });

    // --- Camera presets ---
    document.getElementById('btn-cam-front')?.addEventListener('click', () => render.setCameraPreset('front'));
    document.getElementById('btn-cam-top')?.addEventListener('click', () => render.setCameraPreset('top'));
    document.getElementById('btn-cam-orbit')?.addEventListener('click', () => render.setCameraPreset('orbit'));

    // --- Scene toggles ---
    document.getElementById('starfield-toggle')?.addEventListener('change', e => render.setSceneToggle('starfield', e.target.checked));
    document.getElementById('aberration-toggle')?.addEventListener('change', e => render.setSceneToggle('aberration', e.target.checked));
    document.getElementById('ascii-toggle')?.addEventListener('change', e => render.setSceneToggle('ascii', e.target.checked));
    document.getElementById('ascii-scale').addEventListener('input', e => {
        render.setAsciiScale(parseFloat(e.target.value));
        // read back from S, not the input: setAsciiScale clamps, and the label
        // must never show a value the shader is not using
        document.getElementById('ascii-scale-value').textContent = S.asciiScale.toFixed(2);
    });
    rebuildAsciiSetOptions();
    document.getElementById('ascii-set').addEventListener('change', e => {
        render.setAsciiSet(parseInt(e.target.value, 10) || 0);
    });
    document.getElementById('joystick-toggle').addEventListener('change', e => {
        S.joystickEnabled = e.target.checked;
        render.setJoystickEnabled(S.joystickEnabled);
        syncJoystickRows();
    });

    document.getElementById('joystick-sens').addEventListener('input', e => {
        S.joystickSensitivity = parseFloat(e.target.value);
        render.setJoystickSensitivity(S.joystickSensitivity);
        document.getElementById('joystick-sens-value').textContent =
            S.joystickSensitivity.toFixed(1);
    });

    document.getElementById('ascii-rate').addEventListener('input', e => {
        render.setAsciiRate(parseFloat(e.target.value));
        document.getElementById('ascii-rate-value').textContent = e.target.value;
    });

    // --- Signal FX sliders (curvature/scanlines/grain/glitch/edge/chroma) ---
    for (const { key, id, dp } of SIGNAL_CONTROLS) {
        document.getElementById(id)?.addEventListener('input', e => {
            const value = parseFloat(e.target.value);
            render.setSignalFx(key, value);
            document.getElementById(id + '-value').textContent = value.toFixed(dp);
        });
    }
    for (const button of document.querySelectorAll('[data-signal-preset]')) {
        button?.addEventListener('click', () => {
            render.setSignalPreset(button.dataset.signalPreset);
            updateUIFromState();
            showNotification('SIGNAL FX: ' + button.dataset.signalPreset.toUpperCase());
        });
    }

    // --- Pointer FX (magnet/repulse/wave), off by default ---
    document.getElementById('pointerfx-toggle')?.addEventListener('change', e => {
        S.pointerFxEnabled = e.target.checked;
        if (!S.pointerFxEnabled) setMouseState(-9999, -9999, 0);
    });

    // --- Pointer magnet (attract vs repulse) ---
    document.getElementById('magnet-toggle')?.addEventListener('change', e => {
        S.pointerMagnet = e.target.checked;
        setMouseMode(S.pointerMagnet ? 'attract' : 'repulse');
    });

    // --- Export ---
    document.getElementById('btn-platform-vanilla')?.addEventListener('click', () => exportCode('vanilla'));
    document.getElementById('btn-platform-react')?.addEventListener('click', () => exportCode('react'));
    document.getElementById('btn-platform-three')?.addEventListener('click', () => exportCode('three'));
    document.getElementById('btn-platform-image')?.addEventListener('click', () => {
        const { renderer, composer, camera } = render.getRenderContext();
        exportImage(renderer, composer, camera, {
            resolution: document.getElementById('export-resolution').value,
            format: document.getElementById('export-format').value,
            notify: showNotification
        });
    });
    document.getElementById('btn-platform-ply')?.addEventListener('click', () => exportPly());
    document.getElementById('btn-platform-glb')?.addEventListener('click', () => exportGlb());
    document.getElementById('btn-platform-obj')?.addEventListener('click', () => exportObj());
    document.getElementById('btn-download-code')?.addEventListener('click', () => exportCode(document.getElementById('export-platform').value));
    document.getElementById('btn-copy')?.addEventListener('click', copyCode);
    document.getElementById('btn-record-video')?.addEventListener('click', () => {
        const { renderer } = render.getRenderContext();
        exportVideo(renderer, {
            duration: parseInt(document.getElementById('video-duration').value || '8'),
            notify: showNotification
        });
    });

    // --- Snip (explicit in/out + automatic cover) ---
    // One recorder per session, created against the live renderer: it captures
    // renderer.domElement, so a new instance is only needed if the canvas is
    // ever replaced, which it is not.
    let snip = null;
    const snipButtons = () => {
        const arm = document.getElementById('btn-snip-arm');
        const stop = document.getElementById('btn-snip-stop');
        const on = !!snip?.active;
        if (arm) {
            arm.disabled = on;
            arm.textContent = on ? '⏺ ARMED' : '⏺ Snip: Arm';
        }
        if (stop) stop.disabled = !on;
        const hint = document.getElementById('snip-hint');
        if (hint) hint.textContent = on
            ? 'Recording — press STOP at the out point. Cover is picked automatically.'
            : 'Arm marks the in point, Stop the out point. The best frame is saved as a cover automatically.';
    };
    document.getElementById('btn-snip-arm')?.addEventListener('click', () => {
        const { renderer } = render.getRenderContext();
        if (!snip) snip = createSnipRecorder(renderer, {
            notify: showNotification,
            setPostRenderHook: render.setPostRenderHook
        });
        if (snip.arm()) snipButtons();
    });
    document.getElementById('btn-snip-stop')?.addEventListener('click', () => {
        if (snip?.stop()) snipButtons();
    });
    snipButtons();
    // A hidden tab or a swiped-away page must not leave a MediaRecorder and a
    // 120ms sampler running against a suspended render loop.
    document.addEventListener('visibilitychange', () => {
        if (document.hidden && snip?.active) { snip.abort(); snipButtons(); }
    });
    window.addEventListener('pagehide', () => {
        if (snip?.active) { snip.abort(); snipButtons(); }
    });

    // --- Aspect ratio ---
    document.getElementById('btn-aspect-1-1')?.addEventListener('click', () => setAspectRatio('1:1'));
    document.getElementById('btn-aspect-16-9')?.addEventListener('click', () => setAspectRatio('16:9'));
    document.getElementById('btn-aspect-9-16')?.addEventListener('click', () => setAspectRatio('9:16'));
    document.getElementById('btn-aspect-4-3')?.addEventListener('click', () => setAspectRatio('4:3'));
    document.getElementById('btn-aspect-3-4')?.addEventListener('click', () => setAspectRatio('3:4'));
    document.getElementById('btn-aspect-custom')?.addEventListener('click', () => setAspectRatio('custom'));

    // --- Form buttons ---
    document.getElementById('btn-form-sphere')?.addEventListener('click', () => setForm('sphere'));
    document.getElementById('btn-form-cube')?.addEventListener('click', () => setForm('cube'));
    document.getElementById('btn-form-helix')?.addEventListener('click', () => setForm('helix'));
    document.getElementById('btn-form-donut')?.addEventListener('click', () => setForm('donut'));
    document.getElementById('btn-form-ribbon')?.addEventListener('click', () => setForm('ribbon'));
    document.getElementById('btn-form-vortex')?.addEventListener('click', () => setForm('vortex'));

    // --- Actions ---
    document.getElementById('btn-initialize')?.addEventListener('click', initializeNeuralLink);
    document.getElementById('btn-live-update')?.addEventListener('click', toggleLiveUpdate);
    document.getElementById('btn-build-3d')?.addEventListener('click', toggleLiveUpdate);
    document.getElementById('btn-play-pause')?.addEventListener('click', togglePlayPause);
    document.getElementById('btn-copy-prompt')?.addEventListener('click', copyPrompt);
    document.getElementById('btn-save-local')?.addEventListener('click', () => savePreset(4, document.getElementById('btn-save-local'), 'LOCAL'));
    // Slot 4 is the quick save that lives beside the scene controls, so it needs
    // its own loader: the numbered Load buttons only reach slots 1–3, and a save
    // nobody can read back is not a save.
    document.getElementById('btn-load-local')?.addEventListener('click', () => loadPreset(4, 'LOCAL'));
    document.getElementById('btn-publish')?.addEventListener('click', publishPreset);
    document.getElementById('btn-ai-guide')?.addEventListener('click', toggleGuide);
    document.getElementById('btn-guide-close')?.addEventListener('click', () => { document.getElementById('guide').classList.add('hidden'); });

    // --- Upload ---
    document.getElementById('btn-upload-image')?.addEventListener('click', () => uploadFile('image'));
    document.getElementById('btn-upload-video')?.addEventListener('click', () => uploadFile('video'));
    document.getElementById('btn-upload-3d')?.addEventListener('click', () => uploadFile('3d'));
    document.getElementById('btn-upload-blueprint')?.addEventListener('click', () => uploadFile('blueprint'));
    document.getElementById('btn-load-cloud')?.addEventListener('click', loadCloudShape);
    document.getElementById('btn-photo')?.addEventListener('click', togglePhotoMode);
    document.getElementById('btn-camera')?.addEventListener('click', toggleCameraMode);
    document.getElementById('btn-camera-flip')?.addEventListener('click', flipCameraMode);
    document.getElementById('image-lab-close')?.addEventListener('click', closeImageLab);
    document.getElementById('image-lab')?.addEventListener('click', event => {
        if (event.target.id === 'image-lab') closeImageLab();
    });
    document.getElementById('image-lab-effect')?.addEventListener('change', scheduleImageLabRender);
    document.getElementById('image-lab-fit')?.addEventListener('change', scheduleImageLabRender);
    ['brightness', 'contrast', 'saturation', 'crt', 'rgb'].forEach(key => {
        document.getElementById('image-lab-' + key)?.addEventListener('input', scheduleImageLabRender);
    });
    document.querySelectorAll('[data-image-preset]').forEach(button => {
        button.addEventListener('click', () => applyImageLabPreset(button.dataset.imagePreset));
    });
    document.getElementById('image-lab-reset')?.addEventListener('click', () => applyImageLabPreset('clean'));
    document.getElementById('image-lab-export')?.addEventListener('click', exportImageLabPng);
    document.getElementById('image-lab-apply')?.addEventListener('click', applyImageLabToParticles);

    // --- Drawing pad ---
    const drawingPadInstance = new DrawingPad(() => {
        const pad = render.getDrawingPad();
        setOffsetSource(pad.toOffsetSource(S.particleCount));
        regenerateOffsets(S.particleCount);
        S.colorsDirty = true;
        render.updateParticles();
        showNotification('DRAWING APPLIED');
    });
    render.setDrawingPad(drawingPadInstance);

    document.getElementById('drawing-pad-toggle')?.addEventListener('click', toggleDrawingPad);
    document.getElementById('btn-open-drawing')?.addEventListener('click', () => { H.drawingPad.clear(); });
    document.getElementById('btn-pen')?.addEventListener('click', () => selectTool('pen'));
    document.getElementById('btn-eraser')?.addEventListener('click', () => selectTool('eraser'));
    document.getElementById('btn-undo')?.addEventListener('click', () => H.drawingPad.undo());
    document.getElementById('btn-redo')?.addEventListener('click', () => H.drawingPad.redo());
    document.getElementById('btn-sym')?.addEventListener('click', () => H.drawingPad.setSymmetry(!H.drawingPad.symmetry));
    document.getElementById('btn-pulsar')?.addEventListener('click', () => H.drawingPad.setPulsar(!H.drawingPad.pulsar));
    document.getElementById('btn-live-update')?.addEventListener('click', () => {
        H.drawingPad.setLiveApply(!H.drawingPad.liveApply);
        const btn = document.getElementById('btn-live-update');
        btn.textContent = H.drawingPad.liveApply ? '⚡ LIVE: ON' : '⚡ LIVE: OFF';
    });
    document.getElementById('draw-brush-size')?.addEventListener('input', e => {
        H.drawingPad.setBrushSize(e.target.value);
        document.getElementById('draw-brush-size-value').textContent = e.target.value;
    });

    // --- Panel toggles ---
    setupControlTabs();
    setupSocialFraming();
    setupPaint();
    setupMidi();
    document.getElementById('hud-toggle')?.addEventListener('click', toggleHUD);
    document.getElementById('controls-toggle')?.addEventListener('click', toggleControls);

    // --- Project portal ---
    document.getElementById('portal-open')?.addEventListener('click', openPortal);
    document.getElementById('portal-close')?.addEventListener('click', closePortal);
    document.getElementById('portal-launch')?.addEventListener('click', closePortal);
    document.getElementById('portal-resonance')?.addEventListener('click', event => {
        event.preventDefault();
        closePortal();
    });
    document.getElementById('portal-image-lab')?.addEventListener('click', event => {
        event.preventDefault();
        closePortal();
        revealControlTab('media');
        uploadFile('image');
    });
    document.getElementById('portal')?.addEventListener('click', event => {
        if (event.target.id === 'portal') closePortal();
    });

    // --- Keyboard ---
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !document.getElementById('portal').hidden) {
            closePortal();
            return;
        }
        if (e.key === 'Escape' && !document.getElementById('image-lab').hidden) {
            closeImageLab();
            return;
        }
        // 1..5 jump between panes — the reason the tab bar exists on a phone
        // where hunting through 12 collapsed sections is worse than one key.
        if (TAB_KEYS[e.key] && !isFormField(e.target)) {
            e.preventDefault();
            revealControlTab(TAB_KEYS[e.key]);
            return;
        }
        if (e.key === 'Tab') {
            e.preventDefault();
            toggleHUD();
            toggleControls();
        } else if (e.key === ' ' && !e.repeat) {
            e.preventDefault();
            togglePlayPause();
        } else if ((e.key === 'r' || e.key === 'R') && !e.repeat) {
            randomize();
        } else if ((e.key === 'c' || e.key === 'C') && !e.repeat) {
            render.resetCamera();
        }
    });
}

function setupDragAndDrop() {
    const overlay = document.getElementById('drop-overlay');
    if (!overlay) return;

    let dragDepth = 0;
    window.addEventListener('dragenter', e => {
        e.preventDefault();
        dragDepth++;
        overlay.classList.add('active');
    });
    window.addEventListener('dragleave', () => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) overlay.classList.remove('active');
    });
    window.addEventListener('dragover', e => e.preventDefault());
    window.addEventListener('drop', e => {
        e.preventDefault();
        dragDepth = 0;
        overlay.classList.remove('active');
        const files = e.dataTransfer && e.dataTransfer.files;
        if (!files || !files.length) return;
        const f = files[0];
        const ext = (f.name.split('.').pop() || '').toLowerCase();
        if (f.type.startsWith('image/')) {
            handleUpload('image', f);
        } else if (['obj', 'glb', 'gltf', 'ply'].includes(ext)) {
            handleUpload('3d', f);
        } else if (f.type.startsWith('audio/')) {
            handleUpload('audio', f);
        } else {
            showNotification('UNSUPPORTED FILE TYPE');
        }
    });
}

function randomize() {
    const newShape = SHAPES[Math.floor(Math.random() * SHAPES.length)];
    if (newShape !== S.currentShape) {
        render.morphToShape(newShape, 1.0);
    }
    S.formScale = 100 + Math.random() * 150;
    S.formChaos = Math.floor(Math.random() * 50);
    S.hueOffset = Math.floor(Math.random() * 360);
    S.colorMode = ['rainbow', 'hue', 'plasma', 'ocean', 'fire', 'ice', 'cyan', 'gold', 'neon', 'white'][Math.floor(Math.random() * 10)];
    S.colorAnimation = ['static', 'scroll', 'wave', 'pulse'][Math.floor(Math.random() * 4)];
    S.colorsDirty = true;
    render.updateParticles();
    updateUIFromState();
    showNotification('RANDOMIZED');
}

function setForm(shape) {
    if (shape !== S.currentShape) {
        render.morphToShape(shape, 1.0);
    }
    // morphToShape commits S.currentShape when the interpolation lands, so
    // don't assign it here — rows switch to the target immediately so the
    // knobs you're about to reach for are already visible.
    document.getElementById('shape-select').value = shape;
    updateHudFormName();
    syncMoireRows(shape);
    applyFormChange();
}

function setAspectRatio(ratio) {
    if (ratio === 'custom') {
        S.activeAspect = null;
        render.applyAspect();
        showNotification('FULL WINDOW');
        return;
    }
    const [w, h] = ratio.split(':').map(Number);
    S.activeAspect = w / h;
    render.applyAspect();
    showNotification(`ASPECT RATIO: ${ratio}`);
    positionSafeArea();
}

// ============================================
// SOCIAL FRAMING
// ============================================
// One button does three things that used to be three separate chores: letterbox
// the canvas to the upload's shape, arm the export size, and show where app
// chrome will sit on top of the result. The guides are a sibling DIV over the
// canvas, never a pass in the composer, so they cannot leak into an export.
let activeSocial = null;

function applySocialFormat(id) {
    const format = socialFormatById(id);
    if (!format) {
        showNotification('UNKNOWN FORMAT');
        return;
    }
    activeSocial = format;
    S.activeAspect = socialAspect(format);
    render.applyAspect();

    // Arm the same size in the export dropdown so "Wallpapers" afterwards
    // produces this frame rather than a generic 16:9 one.
    const select = document.getElementById('export-resolution');
    if (select && [...select.options].some(o => o.value === format.id)) {
        select.value = format.id;
    }

    const hint = document.getElementById('social-hint');
    if (hint) hint.textContent = `${format.label} · ${format.width}×${format.height} · ${format.note}`;
    positionSafeArea();
    showNotification('FRAMING: ' + format.label.toUpperCase());
}

// Mirrors the letterboxed canvas rect. Reading the canvas rather than the
// window is the whole point: applyAspect centres a shorter frame with margins,
// and guides computed from the viewport would sit outside the picture.
function positionSafeArea() {
    const overlay = document.getElementById('safe-area');
    if (!overlay) return;
    const canvas = render.getHandles?.()?.renderer?.domElement;
    const on = !overlay.hidden;
    if (!on || !canvas) return;

    const r = canvas.getBoundingClientRect();
    overlay.hidden = false;
    overlay.style.left = Math.round(r.left) + 'px';
    overlay.style.top = Math.round(r.top) + 'px';
    overlay.style.width = Math.round(r.width) + 'px';
    overlay.style.height = Math.round(r.height) + 'px';

    // Fall back to the gentlest frame when no social format is armed yet.
    const safe = socialSafeRect(activeSocial || socialFormatById('post'));
    overlay.style.setProperty('--safe-top', (safe.top * 100) + '%');
    overlay.style.setProperty('--safe-bottom', (safe.bottom * 100) + '%');
    overlay.style.setProperty('--safe-left', (safe.left * 100) + '%');
    overlay.style.setProperty('--safe-right', (safe.right * 100) + '%');
}

function toggleSafeArea(on) {
    const overlay = document.getElementById('safe-area');
    if (!overlay) return;
    overlay.hidden = !on;
    if (on) positionSafeArea();
}

function setupSocialFraming() {
    const select = document.getElementById('export-resolution');
    if (select) {
        // Appended, not replaced: the 1080p/2K/4K options are what a wallpaper
        // run wants, and the social ids resolve through the same export path.
        const group = document.createElement('optgroup');
        group.label = 'Social';
        for (const f of SOCIAL_FORMATS) {
            const opt = document.createElement('option');
            opt.value = f.id;
            opt.textContent = `${f.label} (${f.width}×${f.height})`;
            group.appendChild(opt);
        }
        select.appendChild(group);
    }
    document.querySelectorAll('[data-social]').forEach(btn => {
        btn.addEventListener('click', () => applySocialFormat(btn.dataset.social));
    });
    document.getElementById('safe-area-toggle')?.addEventListener('change', e => {
        toggleSafeArea(e.target.checked);
    });
    // Rotation and desktop window drags both move the letterbox.
    window.addEventListener('resize', positionSafeArea);
    window.addEventListener('orientationchange', () => setTimeout(positionSafeArea, 250));
}

// ============================================
// RANDOMIZE / RESET
// ============================================
function reset() {
    applyConfig(DEFAULT_CONFIG);
    showNotification('RESET TO DEFAULTS');
}

// ============================================
// UI HOOKS — 8 methods consumed by render.js
// Exact DOM bodies per Part 1 of the refactor spec; render.js never touches
// the DOM directly.
// ============================================
export const uiHooks = {
    webglError() {
        const el = document.getElementById('webgl-error');
        if (el) el.classList.add('visible');
        document.getElementById('loading')?.classList.add('hidden');
    },
    setFps(n) {
        const el = document.getElementById('fps-display');
        if (el) el.textContent = n;
    },
    setCameraInfo(s) {
        const el = document.getElementById('camera-info');
        if (el) el.textContent = s;
    },
    setAudioMeter(pct) {
        const meter = document.getElementById('audio-level');
        if (meter) meter.style.width = pct + '%';
    },
    setAudioIntensity(v) {
        document.getElementById('audio-intensity').value = v;
        document.getElementById('audio-intensity-value').textContent = v.toFixed(2);
    },
    updatePlaybackUI(playing, progress) {
        updatePlaybackUI(playing, progress);
    },
    updateHudFormName() {
        updateHudFormName();
    },
    notify(msg) {
        showNotification(msg);
    }
};

export { showNotification, updateLoading, setAudioStatus, updateHudFormName, updatePlaybackUI,
    updateUIFromState, toggleHUD, toggleControls, initializeNeuralLink, toggleLiveUpdate,
    togglePlayPause, copyPrompt, toggleGuide, toggleDrawingPad, selectTool, toggleFullscreen,
    startMic, startSystemAudio, loadAudioTrack, stopAudio, toggleGodMode, togglePhotoMode,
    applyConfig, savePreset, loadPreset, publishPreset, loadCloudShape, exportCode, copyCode,
    exportPly, exportObj, exportGlb, uploadFile, handleUpload, loadImageFile, buildPhotoSourceFromImage ,
    setupEventListeners, setupDragAndDrop, randomize, setForm, setAspectRatio,
    writeConfigToState, reset, toggleCameraMode, flipCameraMode, rebuildAsciiSetOptions,
    setControlTab, getActiveTab, applySocialFormat, toggleSafeArea, positionSafeArea,
    playPaint, stopPaint, applyPaintToParticles };
