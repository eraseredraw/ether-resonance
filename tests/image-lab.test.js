import { describe, expect, it } from 'vitest';
import { getFittedImageRect, IMAGE_LAB_PRESETS, processImagePixels } from '../src/image-lab.js';

function pixels(width, height, rgba) {
    return { width, height, data: new Uint8ClampedArray(rgba) };
}

describe('Image Lab fit modes', () => {
    it('contains without cropping, covers by centered crop, or stretches', () => {
        expect(getFittedImageRect(200, 100, 100, 100, 'contain'))
            .toEqual({ x: 0, y: 25, width: 100, height: 50 });
        expect(getFittedImageRect(200, 100, 100, 100, 'cover'))
            .toEqual({ x: -50, y: 0, width: 200, height: 100 });
        expect(getFittedImageRect(200, 100, 100, 100, 'stretch'))
            .toEqual({ x: 0, y: 0, width: 100, height: 100 });
    });

    it('rejects invalid dimensions', () => {
        expect(() => getFittedImageRect(0, 100, 100, 100)).toThrow(RangeError);
    });
});

describe('Image Lab pixel effects', () => {
    it('preserves clean pixels and alpha by default', () => {
        const source = pixels(1, 1, [80, 120, 200, 127]);
        expect(Array.from(processImagePixels(source).data)).toEqual([80, 120, 200, 127]);
    });

    it('generates visible Sobel edges from a hard boundary', () => {
        const source = pixels(3, 3, [
            0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255,
            0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255,
            0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255
        ]);
        const result = processImagePixels(source, { effect: 'edges' });
        expect(result.data[4 * 4]).toBeGreaterThan(0);
        expect(result.data[4 * 4 + 3]).toBe(255);
    });

    it('renders distinct CRT, halftone, posterize, and neon results', () => {
        const source = pixels(4, 4, new Array(16).fill(0).flatMap((_, i) => [i * 14, i * 14, i * 14, 255]));
        const clean = processImagePixels(source).data;
        for (const effect of ['halftone', 'posterize', 'neon']) {
            expect(Array.from(processImagePixels(source, { effect }).data)).not.toEqual(Array.from(clean));
        }
        expect(Array.from(processImagePixels(source, { crt: 100, rgbShift: 3 }).data)).not.toEqual(Array.from(clean));
        expect(IMAGE_LAB_PRESETS.crt.crt).toBeGreaterThan(0);
    });

    it('rejects malformed ImageData', () => {
        expect(() => processImagePixels({ width: 2, height: 2, data: new Uint8ClampedArray(3) }))
            .toThrow(TypeError);
    });
});
