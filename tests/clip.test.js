import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    CoverPicker,
    coverFilename,
    coverScore,
    frameStats,
    segmentFilename,
    segmentSeconds
} from '../src/clip.js';

// The snip recorder needs a real DOM and MediaRecorder, so it cannot be
// instantiated here. These assertions hold the parts that unit tests cannot
// reach: the sampler must ride the renderer's post-render hook, because the
// WebGL drawing buffer is unreadable outside the task that drew it. A timer
// would silently record black frames, which no assertion on a Blob can catch.
const exportersSrc = readFileSync(new URL('../src/exporters.js', import.meta.url), 'utf8');
const renderSrc = readFileSync(new URL('../src/render.js', import.meta.url), 'utf8');
const uiSrc = readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
const snipBlock = exportersSrc.slice(exportersSrc.indexOf('createSnipRecorder'));

// A synthetic frame of the requested mean luma, built from the Rec.709 weights
// so the assertions depend on the documented formula rather than a constant.
function flatFrame(width, height, level) {
    const data = new Uint8ClampedArray(width * height * 4);
    const v = Math.round(level * 255);
    for (let i = 0; i < width * height; i++) {
        data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
    }
    return { data, width, height };
}

describe('frameStats', () => {
    it('measures mean and zero contrast on a flat frame', () => {
        const s = frameStats(flatFrame(64, 64, 0.5));
        expect(s.mean).toBeCloseTo(0.5, 2);
        expect(s.contrast).toBeCloseTo(0, 3);
        expect(s.peak).toBeCloseTo(0.5, 2);
        expect(s.samples).toBeGreaterThan(0);
    });

    it('reports higher contrast for a split black/white frame than a mid-grey one', () => {
        const w = 64, h = 64;
        const data = new Uint8ClampedArray(w * h * 4);
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const v = x < w / 2 ? 255 : 0;
                const o = (y * w + x) * 4;
                data[o] = v; data[o + 1] = v; data[o + 2] = v; data[o + 3] = 255;
            }
        }
        const split = frameStats({ data, width: w, height: h });
        const flat = frameStats(flatFrame(w, h, 0.5));
        expect(split.contrast).toBeGreaterThan(flat.contrast);
        expect(split.mean).toBeCloseTo(0.5, 2);
        expect(split.peak).toBeCloseTo(1, 2);
    });

    it('strides large frames so the cost does not scale with pixels', () => {
        // 4096x4096 is 16M pixels; the sampler caps near 4096 reads, so the
        // analyser stays cheap on a phone even at export resolution.
        const big = frameStats(flatFrame(4096, 4096, 0.3));
        expect(big.samples).toBeLessThanOrEqual(5000);
        expect(big.samples).toBeGreaterThan(1000);
    });

    it('throws on a frame that cannot describe an image', () => {
        expect(() => frameStats(null)).toThrow(/needs ImageData/);
        expect(() => frameStats({ data: new Uint8ClampedArray(4), width: 0, height: 1 })).toThrow();
    });
});

describe('coverScore', () => {
    it('peaks near the preferred exposure with real tonal range', () => {
        const good = coverScore({ mean: 0.45, contrast: 0.35, peak: 0.9 });
        const dark = coverScore({ mean: 0.05, contrast: 0.02, peak: 0.2 });
        const washed = coverScore({ mean: 0.95, contrast: 0.02, peak: 1.0 });
        expect(good).toBeGreaterThan(dark);
        expect(good).toBeGreaterThan(washed);
    });

    it('penalises a clipped highlight rather than rewarding it', () => {
        const clipped = coverScore({ mean: 0.45, contrast: 0.35, peak: 1.0 });
        const clean = coverScore({ mean: 0.45, contrast: 0.35, peak: 0.9 });
        expect(clipped).toBeLessThan(clean);
    });

    it('stays inside 0..1 and handles no input', () => {
        for (const s of [
            { mean: 0, contrast: 0, peak: 0 },
            { mean: 1, contrast: 1, peak: 1 },
            { mean: 0.5, contrast: 0.9, peak: 0.5 }
        ]) {
            const v = coverScore(s);
            expect(v).toBeGreaterThanOrEqual(0);
            expect(v).toBeLessThanOrEqual(1);
        }
        expect(coverScore(null)).toBe(0);
    });
});

describe('CoverPicker', () => {
    it('selects the strongest frame, not the last one', () => {
        const p = new CoverPicker(8);
        p.push({ mean: 0.1, contrast: 0.05, peak: 0.2 }, 0);
        p.push({ mean: 0.45, contrast: 0.34, peak: 0.9 }, 1);
        p.push({ mean: 0.9, contrast: 0.02, peak: 1.0 }, 2);
        expect(p.bestIndex()).toBe(1);
        expect(p.bestTime()).toBe(1);
    });

    it('breaks ties toward the earlier frame', () => {
        const p = new CoverPicker(8);
        const same = { mean: 0.45, contrast: 0.35, peak: 0.9 };
        p.push(same, 0);
        p.push(same, 1);
        p.push(same, 2);
        expect(p.bestIndex()).toBe(0);
    });

    it('wraps at capacity instead of growing without bound', () => {
        const p = new CoverPicker(4);
        for (let i = 0; i < 10; i++) p.push({ mean: 0.4, contrast: 0.3, peak: 0.8 }, i);
        expect(p.size).toBe(4);
        // The buffer holds the last four timestamps; the oldest two are gone.
        const times = p.frames.map(f => f.at);
        expect(times).toContain(9);
        expect(times).not.toContain(0);
        expect(times).not.toContain(1);
    });

    it('reports nothing to pick when empty and survives clear', () => {
        const p = new CoverPicker();
        expect(p.bestIndex()).toBe(-1);
        expect(p.bestTime()).toBeNull();
        p.push({ mean: 0.45, contrast: 0.3, peak: 0.9 }, 0);
        p.clear();
        expect(p.size).toBe(0);
        expect(p.bestIndex()).toBe(-1);
    });

    it('ignores a missing frame rather than storing a hole', () => {
        const p = new CoverPicker();
        p.push(null, 0);
        expect(p.size).toBe(0);
    });

    it('floors a capacity below two to a usable ring', () => {
        const p = new CoverPicker(1);
        p.push({ mean: 0.4, contrast: 0.3, peak: 0.8 }, 0);
        p.push({ mean: 0.45, contrast: 0.3, peak: 0.8 }, 1);
        expect(p.size).toBe(2);
    });
});

describe('segment helpers', () => {
    it('computes elapsed time and refuses nonsense', () => {
        expect(segmentSeconds(1000, 4500)).toBeCloseTo(3.5, 6);
        expect(segmentSeconds(5000, 1000)).toBe(0);
        expect(segmentSeconds(1000, 1000)).toBe(0);
        expect(segmentSeconds(NaN, 1000)).toBe(0);
        expect(segmentSeconds(0, Infinity)).toBe(0);
    });

    it('caps a runaway segment', () => {
        expect(segmentSeconds(0, 10_000_000, 180)).toBe(180);
    });

    it('pads filenames so a listing sorts by duration', () => {
        expect(segmentFilename(7)).toBe('ether-resonance-007s.webm');
        expect(segmentFilename(1234, 'mp4')).toBe('ether-resonance-1234s.mp4');
        expect(segmentFilename(-5)).toBe('ether-resonance-000s.webm');
        expect(coverFilename(9)).toBe('ether-resonance-cover-009s.png');
        expect(segmentFilename(NaN)).toBe('ether-resonance-000s.webm');
    });
});

describe('snip recorder wiring', () => {
    it('samples through the renderer hook, never a timer', () => {
        // setInterval inside the recorder is the black-frame regression: the
        // drawing buffer is released when the frame is presented, so a timer
        // callback reads a cleared canvas.
        expect(snipBlock).toContain('setPostRenderHook');
        expect(snipBlock).not.toMatch(/setInterval|setTimeout/);
    });

    it('detaches the sampler on both stop and abort', () => {
        // A hook left pointing at a finished recorder would keep sampling (and
        // encoding covers) for the rest of the session.
        const detachCount = (snipBlock.match(/detach\(\)/g) || []).length;
        expect(detachCount).toBeGreaterThanOrEqual(2);
        expect(snipBlock).toMatch(/function detach\(\)[\s\S]*?setPostRenderHook\(null\)/);
    });

    it('drives the hook from the real render call', () => {
        // The hook has to sit after composer.render() in the same function,
        // otherwise it runs against the previous frame at best.
        const renderPos = renderSrc.lastIndexOf('composer.render()');
        const hookPos = renderSrc.indexOf('postRenderHook?.()');
        expect(renderPos).toBeGreaterThan(0);
        expect(hookPos).toBeGreaterThan(renderPos);
        expect(renderSrc).toMatch(/let postRenderHook = null/);
        expect(renderSrc).toMatch(/function setPostRenderHook\(fn\)/);
        expect(renderSrc).toMatch(/export \{[\s\S]*setPostRenderHook,/);
    });

    it('is handed the hook by the UI layer', () => {
        // createSnipRecorder degrades to video-only without a sampler, so the
        // call site must actually pass one.
        expect(uiSrc).toMatch(/createSnipRecorder\([\s\S]*?setPostRenderHook:\s*render\.setPostRenderHook/);
    });

    it('stops the capture tracks when a take is discarded', () => {
        // abort() clears onstop, so the track-stopping code that lives there
        // never runs; the recorder has to stop the tracks itself.
        const abortBlock = snipBlock.slice(snipBlock.indexOf('abort()'));
        expect(abortBlock).toMatch(/getTracks\(\)\.forEach\(t => t\.stop\(\)\)/);
    });
});
