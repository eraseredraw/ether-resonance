import { describe, expect, it } from 'vitest';
import { sanitizeConfig } from '../src/config-validation.js';

describe('sanitizeConfig', () => {
    it('keeps valid presets and removes unknown enum values', () => {
        expect(sanitizeConfig({ shape: 'tesseract', colorMode: 'steel', colorAnimation: 'pulse' }))
            .toEqual({ shape: 'tesseract', colorMode: 'steel', colorAnimation: 'pulse' });
        expect(sanitizeConfig({ shape: 'constructor', colorMode: '<script>', colorAnimation: 'run' }))
            .toEqual({});
    });

    it('clamps finite numeric values and rounds integer controls', () => {
        expect(sanitizeConfig({ particleCount: 900000, moireLayers: 4.8, asciiScale: -2 }))
            .toEqual({ particleCount: 500000, moireLayers: 5, asciiScale: 0.3 });
    });

    it('drops non-finite values and wrong types', () => {
        expect(sanitizeConfig({ formScale: Infinity, hueOffset: '30', autoRotate: 'true' }))
            .toEqual({});
        expect(sanitizeConfig(null)).toEqual({});
        expect(sanitizeConfig([])).toEqual({});
    });

    it('clamps signal FX values to 0..1 and drops bad types', () => {
        expect(sanitizeConfig({ signalCurvature: 5, signalGlitch: -2, signalGrain: 0.5, signalEdgeGlow: 'loud' }))
            .toEqual({ signalCurvature: 1, signalGlitch: 0, signalGrain: 0.5 });
    });
});
