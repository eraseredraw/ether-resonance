import { SHAPES } from './shapes.js';
import { COLOR_MODES, COLOR_ANIMATIONS } from './colors.js';

const ENUMS = {
    shape: SHAPES,
    colorMode: [...COLOR_MODES, 'steel'],
    colorAnimation: COLOR_ANIMATIONS
};

const NUMBERS = {
    particleCount: [5000, 500000, true],
    formScale: [50, 300],
    formRotationSpeed: [0, 2],
    formChaos: [0, 100],
    moireLayers: [2, 8, true],
    moireTwistDeg: [0, 45],
    moireGap: [0.15, 1.2],
    formPitch: [0.4, 2],
    hueOffset: [0, 360],
    bloomIntensity: [0.5, 5],
    particleSize: [0.5, 5],
    simSpeed: [0.1, 2],
    rotateSpeed: [0, 4],
    asciiScale: [0.3, 3],
    asciiSet: [0, 10000, true],
    asciiRate: [0, 8],
    joystickSensitivity: [0.2, 3],
    signalCurvature: [0, 1],
    signalScanlines: [0, 1],
    signalGrain: [0, 1],
    signalGlitch: [0, 1],
    signalEdgeGlow: [0, 1],
    signalChroma: [0, 1],
    signalFold: [0, 1],
    signalBands: [0, 1],
    signalFeedback: [0, 0.95],
    signalFeedbackZoom: [0.9, 1.12],
    signalFeedbackDrift: [-0.03, 0.03],
    midiIntensity: [0, 2]
};

const BOOLEANS = [
    'bloomEnabled', 'trailEnabled', 'autoRotate', 'twinkleEnabled',
    'starfieldEnabled', 'aberrationEnabled', 'asciiEnabled',
    'pointerFxEnabled', 'joystickEnabled'
];

export function sanitizeConfig(config) {
    if (!config || typeof config !== 'object' || Array.isArray(config)) return {};
    const safe = {};

    for (const [key, allowed] of Object.entries(ENUMS)) {
        if (typeof config[key] === 'string' && allowed.includes(config[key])) safe[key] = config[key];
    }
    for (const [key, [min, max, integer = false]] of Object.entries(NUMBERS)) {
        const value = config[key];
        if (!Number.isFinite(value)) continue;
        const clamped = Math.min(max, Math.max(min, value));
        safe[key] = integer ? Math.round(clamped) : clamped;
    }
    for (const key of BOOLEANS) {
        if (typeof config[key] === 'boolean') safe[key] = config[key];
    }
    return safe;
}
