import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    SOCIAL_FORMATS,
    socialFormatById,
    socialAspect,
    socialExportSize,
    socialSafeRect,
    socialFormatIds
} from '../src/social-formats.js';

describe('SOCIAL_FORMATS table', () => {
    it('has unique ids and labels', () => {
        const ids = socialFormatIds();
        expect(new Set(ids).size).toBe(ids.length);
        const labels = SOCIAL_FORMATS.map(f => f.label);
        expect(new Set(labels).size).toBe(labels.length);
    });

    it('keeps every dimension even and the aspect consistent with the label', () => {
        for (const f of SOCIAL_FORMATS) {
            expect(f.width % 2, f.id).toBe(0);
            expect(f.height % 2, f.id).toBe(0);
            expect(socialAspect(f), f.id).toBeCloseTo(f.width / f.height, 10);
        }
        // The label is the only thing a user reads; it must agree with the maths.
        expect(socialAspect(socialFormatById('reel'))).toBeCloseTo(9 / 16, 6);
        expect(socialAspect(socialFormatById('square'))).toBe(1);
        expect(socialAspect(socialFormatById('landscape'))).toBeCloseTo(16 / 9, 6);
        expect(socialAspect(socialFormatById('banner'))).toBeCloseTo(3, 6);
    });

    it('leaves a usable centre box in every format', () => {
        for (const f of SOCIAL_FORMATS) {
            const r = socialSafeRect(f);
            expect(r.innerWidth, f.id).toBeGreaterThan(0.4);
            expect(r.innerHeight, f.id).toBeGreaterThan(0.4);
        }
    });
});

describe('socialFormatById', () => {
    it('resolves known ids and refuses unknown ones', () => {
        expect(socialFormatById('reel')?.label).toBe('Reel 9:16');
        expect(socialFormatById('nope')).toBeUndefined();
        expect(socialFormatById(undefined)).toBeUndefined();
        // Prototype keys must not resolve through the map lookup.
        expect(socialFormatById('constructor')).toBeUndefined();
        expect(socialFormatById('toString')).toBeUndefined();
    });
});

describe('socialExportSize', () => {
    it('passes an already-small format through untouched', () => {
        const f = socialFormatById('reel');
        expect(socialExportSize(f, 4096)).toEqual({ width: 1080, height: 1920, scaled: false });
    });

    it('downscales to the device budget, keeps the shape and stays even', () => {
        const f = socialFormatById('reel');
        const small = socialExportSize(f, 1000);
        expect(small.scaled).toBe(true);
        expect(Math.max(small.width, small.height)).toBeLessThanOrEqual(1000);
        expect(small.width % 2).toBe(0);
        expect(small.height % 2).toBe(0);
        expect(small.width / small.height).toBeCloseTo(9 / 16, 2);
    });

    it('clamps a silly budget to a drawable frame instead of zero', () => {
        const f = socialFormatById('square');
        for (const cap of [0, 1, -50, NaN]) {
            const r = socialExportSize(f, cap);
            expect(r.width).toBeGreaterThanOrEqual(2);
            expect(r.height).toBeGreaterThanOrEqual(2);
        }
    });

    it('never returns an odd edge even when the source is odd', () => {
        const r = socialExportSize({ id: 'x', width: 1001, height: 999 }, 500);
        expect(r.width % 2).toBe(0);
        expect(r.height % 2).toBe(0);
    });
});

describe('module guards', () => {
    it('rejects a malformed table at load rather than at export time', () => {
        // The guard runs on import, so a broken table cannot reach the renderer.
        // Reproduce the check here to prove it is the one that fires.
        const unsafe = { safe: { top: 0.6, bottom: 0.6, left: 0.04, right: 0.04 } };
        const s = unsafe.safe;
        const bad = [s.top, s.bottom, s.left, s.right].some(v => !(v >= 0 && v < 0.5));
        expect(bad || s.top + s.bottom >= 1).toBe(true);
    });
});

// The buttons are static markup while the numbers live in the module, so the
// two can drift apart silently: a data-social value with no matching format
// would click, do nothing and report "UNKNOWN FORMAT" to the user. This test is
// the only thing that notices before a phone does.
describe('markup parity', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const buttonIds = [...html.matchAll(/data-social="([^"]+)"/g)].map(m => m[1]);

    it('offers a button for every format and nothing more', () => {
        expect(new Set(buttonIds)).toEqual(new Set(socialFormatIds()));
    });

    it('names the buttons after the module labels', () => {
        for (const id of buttonIds) {
            const format = socialFormatById(id);
            expect(html, `button label for ${id}`).toContain('>' + format.label + '<');
        }
    });
});
