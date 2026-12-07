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

    it('bounds the feedback controls to what the pass can accumulate safely', () => {
        // Amount above 0.95 makes the ping-pong history ring instead of decay,
        // and zoom/drift outside their rails smear the frame off-screen.
        expect(sanitizeConfig({ signalFeedback: 3, signalFeedbackZoom: 4, signalFeedbackDrift: 9 }))
            .toEqual({ signalFeedback: 0.95, signalFeedbackZoom: 1.12, signalFeedbackDrift: 0.03 });
        expect(sanitizeConfig({ signalFeedback: -1, signalFeedbackZoom: 0, signalFeedbackDrift: -9 }))
            .toEqual({ signalFeedback: 0, signalFeedbackZoom: 0.9, signalFeedbackDrift: -0.03 });
    });

    it('bounds MIDI gain to the slider range', () => {
        // The device in front of the player gets its own level, so a hand-edited
        // URL hash cannot push the modulation past double or invert it. That the
        // field is deliberately absent from collectConfig is held by the
        // modulation wiring test in midi.test.js, which reads the source.
        expect(sanitizeConfig({ midiIntensity: 9 })).toEqual({ midiIntensity: 2 });
        expect(sanitizeConfig({ midiIntensity: -4 })).toEqual({ midiIntensity: 0 });
        expect(sanitizeConfig({ midiIntensity: 0.5 })).toEqual({ midiIntensity: 0.5 });
    });
});
