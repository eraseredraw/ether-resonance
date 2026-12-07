import { describe, expect, it } from 'vitest';
import {
    PAINT_STYLES,
    PAINT_CTX_MEMBERS,
    buildChromaGrid,
    buildLuminanceGrid,
    estimateStrokeBudget,
    gridRowsFor,
    paintStyleById,
    planStrokes,
    renderStrokesToCanvas,
    strokeProgressForFrame
} from '../src/painter.js';

// A 1x4 grey ramp is the smallest source whose expected grid values can be
// written down by hand, which is what makes the luminance assertions real.
function ramp() {
    const data = new Uint8ClampedArray([0, 0, 0, 255, 85, 85, 85, 255,
        170, 170, 170, 255, 255, 255, 255, 255]);
    return { data, width: 4, height: 1 };
}

function solid(w, h, v) {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
        data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
    }
    return { data, width: w, height: h };
}

describe('PAINT_STYLES', () => {
    it('carries unique ids and sane geometry', () => {
        const ids = PAINT_STYLES.map(s => s.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const s of PAINT_STYLES) {
            expect(s.minSize, s.id).toBeGreaterThan(0);
            expect(s.maxSize, s.id).toBeGreaterThan(s.minSize);
            expect(s.jitter, s.id).toBeGreaterThanOrEqual(0);
            expect(s.opacity, s.id).toBeGreaterThan(0);
            expect(s.opacity, s.id).toBeLessThanOrEqual(1);
            expect(s.passes, s.id).toBeGreaterThanOrEqual(1);
        }
    });

    it('resolves known ids and refuses unknown ones', () => {
        expect(paintStyleById('pencil')?.label).toBe('Pencil');
        expect(paintStyleById('nope')).toBeUndefined();
        expect(paintStyleById('constructor')).toBeUndefined();
    });
});

describe('buildLuminanceGrid', () => {
    it('averages Rec.709 luminance over a hand-checkable ramp', () => {
        const grid = buildLuminanceGrid(ramp().data, 4, 1, 4);
        // Float32 storage, so compare per element rather than against doubles.
        expect(grid.length).toBe(4);
        expect(grid[0]).toBe(0);
        expect(grid[1]).toBeCloseTo(85 / 255, 5);
        expect(grid[2]).toBeCloseTo(170 / 255, 5);
        expect(grid[3]).toBe(1);
    });

    it('derives rows from the source aspect ratio', () => {
        // 4x2 at 4 columns is a 2:1 image, so it must be 2 rows tall.
        const rows = gridRowsFor(null, 4, 2, 4);
        expect(rows).toBe(2);
        expect(buildLuminanceGrid(solid(4, 2, 255).data, 4, 2, 4).length).toBe(8);
    });

    it('box-averages a downscale instead of sampling one pixel per cell', () => {
        // 2x2 with three mid-grey and one black: nearest-neighbour would return
        // whichever pixel happened to land in the cell, the average returns 191/255.
        const data = new Uint8ClampedArray([
            255, 255, 255, 255, 255, 255, 255, 255,
            255, 255, 255, 255, 0, 0, 0, 255
        ]);
        const grid = buildLuminanceGrid(data, 2, 2, 1);
        expect(grid.length).toBe(1);
        expect(grid[0]).toBeCloseTo(191.25 / 255, 5);
    });

    it('accepts ImageData-like input and ignores the stale size arguments', () => {
        const src = ramp();
        const grid = buildLuminanceGrid(src, 99, 99, 4);
        expect(grid.length).toBe(4);
        expect(grid[3]).toBe(1);
    });

    it('does not mutate the source buffer', () => {
        const src = ramp();
        const copy = Uint8ClampedArray.from(src.data);
        buildLuminanceGrid(src, 4, 1, 4);
        expect(src.data).toEqual(copy);
    });

    it('throws at the boundary rather than painting nothing later', () => {
        expect(() => buildLuminanceGrid(null, 4, 1, 4)).toThrow(/no pixel data/);
        expect(() => buildLuminanceGrid(new Uint8ClampedArray(8), 4, 1, 4))
            .toThrow(/shorter than dimensions/);
    });
});

describe('buildChromaGrid', () => {
    it('averages channels independently', () => {
        const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255,
            0, 0, 255, 255, 128, 128, 128, 255]);
        // 2x2 source at 2 columns is 2 rows, so four cells of three floats:
        // cell0 red, cell1 green, cell2 blue, cell3 grey.
        const grid = buildChromaGrid(data, 2, 2, 2);
        expect(grid.length).toBe(12);
        expect(grid[0]).toBeCloseTo(1, 5);
        expect(grid[1]).toBeCloseTo(0, 5);
        expect(grid[4]).toBeCloseTo(1, 5); // cell1 g, offset 3+1
        expect(grid[8]).toBeCloseTo(1, 5); // cell2 b, offset 6+2
        expect(grid[9]).toBeCloseTo(128 / 255, 3);
    });
});

describe('planStrokes', () => {
    const src = solid(16, 16, 128);

    it('is deterministic for the same grid, seed and options', () => {
        const grid = buildLuminanceGrid(src.data, 16, 16, 8);
        const rows = gridRowsFor(src.data, 16, 16, 8);
        const opts = { style: 'pencil', seed: 7, count: 40 };
        const a = planStrokes(grid, 8, rows, opts);
        const b = planStrokes(grid, 8, rows, opts);
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    });

    it('produces a different drawing for a different seed', () => {
        const grid = buildLuminanceGrid(src.data, 16, 16, 8);
        const rows = gridRowsFor(src.data, 16, 16, 8);
        const a = planStrokes(grid, 8, rows, { style: 'pencil', seed: 7, count: 40 });
        const b = planStrokes(grid, 8, rows, { style: 'pencil', seed: 8, count: 40 });
        expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
    });

    it('keeps every coordinate inside the normalised frame', () => {
        const grid = buildLuminanceGrid(src.data, 16, 16, 8);
        const rows = gridRowsFor(src.data, 16, 16, 8);
        const strokes = planStrokes(grid, 8, rows, { style: 'charcoal', seed: 3, count: 120, audioLevel: 1, beat: true });
        for (const s of strokes) {
            expect(s.x0).toBeGreaterThanOrEqual(0);
            expect(s.x1).toBeLessThanOrEqual(1);
            expect(s.y0).toBeGreaterThanOrEqual(0);
            expect(s.y1).toBeLessThanOrEqual(1);
            expect(Number.isFinite(s.length)).toBe(true);
            expect(Number.isFinite(s.width)).toBe(true);
            expect(s.pressure).toBeGreaterThanOrEqual(0);
            expect(s.pressure).toBeLessThanOrEqual(1);
        }
    });

    it('reveals darkest first and numbers the order densely from zero', () => {
        // A ramp image: the grid itself is ordered light→dark, so the sorted
        // list must run the other way.
        const g = buildLuminanceGrid(ramp().data, 4, 1, 4);
        const strokes = planStrokes(g, 4, 1, { style: 'pencil', seed: 1, count: 24 });
        expect(strokes.length).toBe(24);
        for (let i = 1; i < strokes.length; i++) {
            expect(strokes[i].luminance).toBeGreaterThanOrEqual(strokes[i - 1].luminance);
        }
        expect(strokes.map(s => s.order)).toEqual([...Array(24).keys()]);
    });

    it('draws bigger under louder audio and on a beat', () => {
        const grid = buildLuminanceGrid(src.data, 16, 16, 8);
        const rows = gridRowsFor(src.data, 16, 16, 8);
        const quiet = planStrokes(grid, 8, rows, { style: 'acrylic', seed: 11, count: 60 });
        const loud = planStrokes(grid, 8, rows, { style: 'acrylic', seed: 11, count: 60, audioLevel: 1, beat: true });
        const avg = list => list.reduce((s, x) => s + x.length, 0) / list.length;
        expect(avg(loud)).toBeGreaterThan(avg(quiet));
    });

    it('rejects a broken plan instead of degrading into an empty painting', () => {
        const grid = buildLuminanceGrid(src.data, 16, 16, 8);
        expect(() => planStrokes(grid, 8, 8, { style: 'nope', seed: 1, count: 10 }))
            .toThrow(/unknown style/);
        expect(() => planStrokes(new Float32Array(0), 8, 8, { style: 'pencil', seed: 1, count: 10 }))
            .toThrow(/empty grid/);
        expect(() => planStrokes(grid, 0, 0, { style: 'pencil', seed: 1, count: 10 }))
            .toThrow(/cols and rows/);
    });

    it('survives a NaN seed and a zero count', () => {
        const grid = buildLuminanceGrid(src.data, 16, 16, 8);
        const rows = gridRowsFor(src.data, 16, 16, 8);
        const nan = planStrokes(grid, 8, rows, { style: 'pencil', seed: NaN, count: 12 });
        expect(nan.every(s => Number.isFinite(s.x0))).toBe(true);
        const zero = planStrokes(grid, 8, rows, { style: 'pencil', seed: 1, count: 0 });
        expect(zero.length).toBe(1); // count is floored to 1, never 0 strokes
    });

    it('still plans a full list for an all-white source', () => {
        // The +0.02 floor in the weight is what prevents a zero-total CDF here.
        const grid = buildLuminanceGrid(solid(8, 8, 255).data, 8, 8, 4);
        const strokes = planStrokes(grid, 4, 4, { style: 'pencil', seed: 5, count: 30 });
        expect(strokes.length).toBe(30);
    });
});

describe('strokeProgressForFrame', () => {
    it('starts empty, advances monotonically and saturates', () => {
        const total = 100;
        let last = -1;
        for (let frame = 0; frame <= 300; frame += 7) {
            const n = strokeProgressForFrame(total, frame, 30, 3);
            expect(n).toBeGreaterThanOrEqual(last);
            expect(n).toBeLessThanOrEqual(total);
            last = n;
        }
        expect(strokeProgressForFrame(total, 0, 30, 3)).toBe(0);
        expect(strokeProgressForFrame(total, 90, 30, 3)).toBe(total);
        expect(strokeProgressForFrame(total, 10_000, 30, 3)).toBe(total);
    });

    it('finishes rather than showing nothing when the clock is invalid', () => {
        for (const [fps, sec] of [[0, 3], [30, 0], [NaN, 3], [30, NaN], [-1, -1]]) {
            expect(strokeProgressForFrame(50, 10, fps, sec)).toBe(50);
        }
    });

    it('returns zero for an empty drawing', () => {
        expect(strokeProgressForFrame(0, 10, 30, 3)).toBe(0);
    });
});

describe('estimateStrokeBudget', () => {
    it('scales with area and never exceeds the cap', () => {
        expect(estimateStrokeBudget(100, 100, 4000)).toBe(278); // 10000/36
        expect(estimateStrokeBudget(4000, 4000, 4000)).toBe(4000);
        expect(estimateStrokeBudget(0, 0, 4000)).toBe(0);
    });

    it('treats nonsense dimensions as no drawing', () => {
        for (const [w, h] of [[NaN, 100], [100, undefined], [-50, 50]]) {
            expect(estimateStrokeBudget(w, h, 4000)).toBe(0);
        }
    });
});

describe('renderStrokesToCanvas', () => {
    // A recording context: any member outside the whitelist is a contract
    // breach, and ctx.canvas is the one that would actually break in practice
    // (it would tie the stroke list to a single canvas size).
    function fakeCtx() {
        const seen = new Set();
        const calls = [];
        const store = { globalAlpha: 1, strokeStyle: '', lineWidth: 0, lineCap: '' };
        const methods = new Set(['save', 'restore', 'beginPath', 'moveTo', 'lineTo', 'stroke']);
        const ctx = new Proxy(store, {
            get(target, prop) {
                if (typeof prop === 'string') seen.add(prop);
                if (methods.has(prop)) return (...args) => calls.push([prop, args]);
                return target[prop];
            },
            set(target, prop, value) {
                if (typeof prop === 'string') seen.add(prop);
                target[prop] = value;
                return true;
            }
        });
        return { ctx, seen, calls };
    }

    const strokes = planStrokes(buildLuminanceGrid(solid(8, 8, 128).data, 8, 8, 4),
        4, 4, { style: 'pencil', seed: 2, count: 12 });

    it('touches only the whitelisted context members', () => {
        const { ctx, seen } = fakeCtx();
        renderStrokesToCanvas(ctx, strokes, 12, 'pencil', 200, 100);
        const allowed = new Set(PAINT_CTX_MEMBERS);
        const offenders = [...seen].filter(k => !allowed.has(k));
        expect(offenders).toEqual([]);
        expect(seen.has('canvas')).toBe(false);
    });

    it('draws exactly the revealed prefix', () => {
        const { ctx, calls } = fakeCtx();
        renderStrokesToCanvas(ctx, strokes, 5, 'pencil', 200, 100);
        expect(calls.filter(c => c[0] === 'stroke').length).toBe(5);
    });

    it('does nothing for a zero or negative reveal count', () => {
        for (const n of [0, -3, NaN]) {
            const { ctx, calls } = fakeCtx();
            renderStrokesToCanvas(ctx, strokes, n, 'pencil', 200, 100);
            expect(calls).toEqual([]);
        }
    });

    it('ignores an unknown style and a zero-sized target', () => {
        const { ctx, calls } = fakeCtx();
        renderStrokesToCanvas(ctx, strokes, 12, 'nope', 200, 100);
        renderStrokesToCanvas(ctx, strokes, 12, 'pencil', 0, 100);
        expect(calls).toEqual([]);
    });

    it('maps normalised coordinates onto the supplied size', () => {
        const { ctx, calls } = fakeCtx();
        renderStrokesToCanvas(ctx, [strokes[0]], 1, 'pencil', 400, 200);
        const move = calls.find(c => c[0] === 'moveTo');
        const line = calls.find(c => c[0] === 'lineTo');
        expect(move[1][0]).toBeCloseTo(strokes[0].x0 * 400, 6);
        expect(line[1][1]).toBeCloseTo(strokes[0].y1 * 200, 6);
    });
});
