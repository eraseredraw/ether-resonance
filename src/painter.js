// ============================================
// PAINTER — progressive stroke rendering
// ============================================
// Turns an image into an ordered list of strokes so the frame can be *drawn*
// rather than blitted: the reveal index advances over time (optionally driven
// by audio) and the picture emerges the way a hand builds it, dark masses
// first, highlights last.
//
// Deliberately pure: no DOM, no canvas APIs, no Three.js. Every function takes
// raw pixel data or a caller-supplied 2D context, so the whole pipeline is
// unit-testable in plain Node and nothing leaves the device.
// ============================================

// Local PRNG (mulberry32). Math.random is banned in planStrokes: the stroke
// list has to be reproducible from (grid, seed) alone, otherwise a scrub of the
// reveal slider redraws a different picture every frame and the "recording"
// is not a recording.
function paintRandom(seed) {
    let a = (seed >>> 0) || 0x9e3779b9;
    return function () {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Styles are physical metaphors, and the numbers are what separate them:
// jitter is how far a stroke wanders off its cell centre, passes how many
// overlapping strokes a spot gets (a watercolour builds up, a linocut does not).
export const PAINT_STYLES = [
    { id: 'pencil', label: 'Pencil', minSize: 0.004, maxSize: 0.018, jitter: 0.35, opacity: 0.55, passes: 2, angle: -0.7, hueFromImage: false },
    { id: 'charcoal', label: 'Charcoal', minSize: 0.012, maxSize: 0.055, jitter: 0.55, opacity: 0.75, passes: 3, angle: -0.9, hueFromImage: false },
    { id: 'graffiti', label: 'Graffiti', minSize: 0.02, maxSize: 0.08, jitter: 0.8, opacity: 0.9, passes: 1, angle: 0.0, hueFromImage: true },
    { id: 'acrylic', label: 'Acrylic', minSize: 0.015, maxSize: 0.06, jitter: 0.45, opacity: 0.95, passes: 2, angle: 0.4, hueFromImage: true },
    { id: 'watercolour', label: 'Watercolour', minSize: 0.03, maxSize: 0.11, jitter: 0.7, opacity: 0.28, passes: 4, angle: 1.1, hueFromImage: true },
    { id: 'linocut', label: 'Linocut', minSize: 0.006, maxSize: 0.022, jitter: 0.15, opacity: 1.0, passes: 1, angle: -1.57, hueFromImage: false },
    { id: 'riso', label: 'Riso', minSize: 0.01, maxSize: 0.04, jitter: 0.25, opacity: 0.8, passes: 2, angle: 1.57, hueFromImage: true }
];

const styleById = new Map(PAINT_STYLES.map(s => [s.id, s]));

/** @param {string} id @returns {object|undefined} */
export function paintStyleById(id) {
    return styleById.get(id);
}

function normalizeSource(source, width, height) {
    // ImageData-like input wins: its own dimensions are authoritative, so a
    // caller cannot hand us a stale width/height pair from a previous image.
    if (source && typeof source === 'object' && source.data) {
        return {
            data: source.data,
            width: source.width,
            height: source.height
        };
    }
    return { data: source, width, height };
}

/**
 * Mean Rec.709 luminance per grid cell, row-major.
 * Throws on a source that cannot describe a real image: silently returning an
 * empty grid here would produce a blank painting three layers later, and a
 * blank canvas is much harder to debug than an error at the boundary.
 * @param {Uint8ClampedArray|{data:Uint8ClampedArray,width:number,height:number}} source
 * @param {number} [width] ignored when source is ImageData-like
 * @param {number} [height] ignored when source is ImageData-like
 * @param {number} targetCols desired column count
 * @returns {Float32Array} length targetCols * rows
 */
export function buildLuminanceGrid(source, width, height, targetCols) {
    const src = normalizeSource(source, width, height);
    const cols = Math.max(1, Math.floor(targetCols) || 1);
    if (!src.data || !(src.width > 0) || !(src.height > 0)) {
        throw new Error('buildLuminanceGrid: source has no pixel data');
    }
    if (src.data.length < src.width * src.height * 4) {
        throw new Error('buildLuminanceGrid: pixel buffer shorter than dimensions');
    }
    const rows = Math.max(1, Math.round(cols * src.height / src.width));
    const grid = new Float32Array(cols * rows);

    // Box average over the *source* footprint of each cell. Nearest-neighbour
    // sampling would make the painting flicker between tones as the grid moves,
    // and thin dark lines would vanish entirely on a downscale.
    for (let gy = 0; gy < rows; gy++) {
        const y0 = Math.floor(gy * src.height / rows);
        const y1 = Math.max(y0 + 1, Math.floor((gy + 1) * src.height / rows));
        for (let gx = 0; gx < cols; gx++) {
            const x0 = Math.floor(gx * src.width / cols);
            const x1 = Math.max(x0 + 1, Math.floor((gx + 1) * src.width / cols));
            let sum = 0;
            let n = 0;
            for (let y = y0; y < y1; y++) {
                for (let x = x0; x < x1; x++) {
                    const i = (y * src.width + x) * 4;
                    sum += 0.2126 * src.data[i] + 0.7152 * src.data[i + 1] + 0.0722 * src.data[i + 2];
                    n++;
                }
            }
            grid[gy * cols + gx] = n ? sum / n / 255 : 0;
        }
    }
    return grid;
}

/**
 * Mean RGB per grid cell, packed r,g,b,r,g,b... Same shape as the luminance
 * grid, so a caller can build both from one (cols, rows).
 * Chroma is optional in planStrokes: graphite styles ignore it.
 */
export function buildChromaGrid(source, width, height, targetCols) {
    const src = normalizeSource(source, width, height);
    const cols = Math.max(1, Math.floor(targetCols) || 1);
    if (!src.data || !(src.width > 0) || !(src.height > 0)) {
        throw new Error('buildChromaGrid: source has no pixel data');
    }
    const rows = Math.max(1, Math.round(cols * src.height / src.width));
    const grid = new Float32Array(cols * rows * 3);
    for (let gy = 0; gy < rows; gy++) {
        const y0 = Math.floor(gy * src.height / rows);
        const y1 = Math.max(y0 + 1, Math.floor((gy + 1) * src.height / rows));
        for (let gx = 0; gx < cols; gx++) {
            const x0 = Math.floor(gx * src.width / cols);
            const x1 = Math.max(x0 + 1, Math.floor((gx + 1) * src.width / cols));
            let r = 0, g = 0, b = 0, n = 0;
            for (let y = y0; y < y1; y++) {
                for (let x = x0; x < x1; x++) {
                    const i = (y * src.width + x) * 4;
                    r += src.data[i]; g += src.data[i + 1]; b += src.data[i + 2];
                    n++;
                }
            }
            const o = (gy * cols + gx) * 3;
            if (n) { grid[o] = r / n / 255; grid[o + 1] = g / n / 255; grid[o + 2] = b / n / 255; }
        }
    }
    return grid;
}

/** Grid geometry derived the same way as the builders, so callers can stay in sync. */
export function gridRowsFor(source, width, height, targetCols) {
    const src = normalizeSource(source, width, height);
    const cols = Math.max(1, Math.floor(targetCols) || 1);
    if (!(src.width > 0) || !(src.height > 0)) return 1;
    return Math.max(1, Math.round(cols * src.height / src.width));
}

/**
 * Stroke budget for a device. Density is anchored to source pixels (one stroke
 * per ~6x6 block) because a 4MP photo needs the same coverage per unit area as
 * a 400px thumbnail; then it is clamped so a phone never plans a list it cannot
 * draw inside a frame.
 * @returns {number} integer, 0 only for a degenerate source
 */
export function estimateStrokeBudget(width, height, maxStrokes = 4000) {
    const cap = Math.max(1, Math.floor(maxStrokes) || 1);
    const w = Number.isFinite(width) ? Math.max(0, width) : 0;
    const h = Number.isFinite(height) ? Math.max(0, height) : 0;
    const raw = Math.round((w * h) / 36);
    return Math.max(0, Math.min(cap, raw));
}

/**
 * Plan the drawing. Deterministic: identical grid + seed + opts produce a
 * byte-identical list, which is what makes the reveal scrubbable and the
 * result recordable.
 *
 * Distribution is weighted by darkness (1 - luminance): a hand lays pigment
 * where the tone is deep, so shading emerges from stroke density rather than
 * from per-stroke alpha tricks that band badly on gradients.
 *
 * @param {Float32Array} grid  output of buildLuminanceGrid
 * @param {number} cols
 * @param {number} rows
 * @param {{style:string, seed:number, count:number, audioLevel?:number, beat?:boolean, chroma?:Float32Array|null}} opts
 * @returns {Array<object>} strokes sorted by reveal order
 */
export function planStrokes(grid, cols, rows, opts = {}) {
    if (!grid || !grid.length) throw new Error('planStrokes: empty grid');
    if (!(cols > 0) || !(rows > 0)) throw new Error('planStrokes: grid needs cols and rows >= 1');
    if (grid.length < cols * rows) throw new Error('planStrokes: grid shorter than cols*rows');

    const style = paintStyleById(opts.style);
    if (!style) throw new Error('planStrokes: unknown style "' + opts.style + '"');

    const count = Math.max(1, Math.floor(Number(opts.count) || 1));
    // Seed is coerced, not validated away: a NaN seed would poison every draw
    // with NaN coordinates, and a painting of NaNs is indistinguishable from a
    // broken renderer.
    const rand = paintRandom(Number.isFinite(opts.seed) ? opts.seed : 1);
    const level = Number.isFinite(opts.audioLevel) ? Math.min(1, Math.max(0, opts.audioLevel)) : 0;
    const beat = !!opts.beat;
    const chroma = opts.chroma && opts.chroma.length >= cols * rows * 3 ? opts.chroma : null;

    // Cumulative darkness → inverse-CDF sampling. Cells with no darkness can
    // never be picked, which is why an all-white source still yields a full
    // list (the fallback below) instead of an infinite loop on total === 0.
    const weights = new Float64Array(cols * rows);
    let total = 0;
    for (let i = 0; i < cols * rows; i++) {
        const l = Math.min(1, Math.max(0, grid[i]));
        const w = Math.pow(1 - l, 1.6) + 0.02;
        weights[i] = w;
        total += w;
    }

    const strokes = [];
    const span = style.maxSize - style.minSize;
    for (let n = 0; n < count; n++) {
        // passes: how many overlapping strokes one sampled spot receives. The
        // sample is drawn once per plan, so passes widen the stroke instead of
        // multiplying the list — the reveal stays evenly paced.
        let target = rand() * total;
        let cell = 0;
        while (cell < weights.length - 1 && target > weights[cell]) {
            target -= weights[cell];
            cell++;
        }
        const gx = cell % cols;
        const gy = Math.floor(cell / cols);
        const lum = Math.min(1, Math.max(0, grid[cell]));

        const cw = 1 / cols;
        const ch = 1 / rows;
        // Jitter is a fraction of the cell, so a style's character survives a
        // change of grid resolution.
        const jx = (rand() - 0.5) * 2 * style.jitter * cw;
        const jy = (rand() - 0.5) * 2 * style.jitter * ch;
        const cx = Math.min(1, Math.max(0, (gx + 0.5) * cw + jx));
        const cy = Math.min(1, Math.max(0, (gy + 0.5) * ch + jy));

        // Darkness lengthens and thickens the stroke; audio lengthens it
        // further so a loud passage physically draws bigger.
        const darkness = 1 - lum;
        const t = Math.min(1, Math.max(0, rand()));
        const boost = 1 + level * 0.6 + (beat ? 0.35 : 0);
        const length = (style.minSize + span * Math.pow(darkness, 0.8) * (0.55 + 0.45 * t)) * boost;
        const width = length * (0.18 + 0.22 * darkness) * style.passes;
        // Angle wobbles per stroke; a perfectly parallel hatch reads as a
        // pattern generator, not a hand.
        const angle = style.angle + (rand() - 0.5) * (0.5 + style.jitter);

        let hue = 0;
        if (chroma && style.hueFromImage) {
            const o = cell * 3;
            hue = Math.atan2(
                Math.sqrt(3) * (chroma[o + 1] - chroma[o + 2]),
                2 * chroma[o] - chroma[o + 1] - chroma[o + 2]
            ) / Math.PI * 180;
            if (hue < 0) hue += 360;
        } else {
            // Graphite styles: hue tracks tone so the "pencil" is not flat grey
            // but warms slightly into the highlights, the way paper does.
            hue = 30 + lum * 180;
        }

        // Endpoints are clamped, not just the centre: the documented contract is
        // "coordinates normalised 0..1", and a centre near the edge with a long
        // half-length would otherwise put a vertex off-frame where the caller's
        // viewport-dependent scaling silently drops it.
        const dx = Math.cos(angle) * length * 0.5;
        const dy = Math.sin(angle) * length * 0.5;
        const clamp01 = v => Math.min(1, Math.max(0, v));
        strokes.push({
            x0: clamp01(cx - dx), y0: clamp01(cy - dy),
            x1: clamp01(cx + dx), y1: clamp01(cy + dy),
            angle, length, width,
            pressure: Math.min(1, darkness * 0.7 + level * 0.3 + (beat ? 0.15 : 0)),
            luminance: lum, hue, order: 0
        });
    }

    // Reveal order: darkest first. Ties fall back to grid position so the sort
    // is stable across engines (Array.prototype.sort is stable in JS, but the
    // explicit tiebreak keeps the output reproducible if this is ever ported).
    strokes.sort((a, b) => (a.luminance - b.luminance) || (a.y0 - b.y0) || (a.x0 - b.x0));
    strokes.forEach((s, i) => { s.order = i; });
    return strokes;
}

/**
 * How many strokes are visible at a given frame of a timed reveal.
 * Monotonic non-decreasing and saturating, so a scrubber can only move forward
 * through the drawing and a stalled clock cannot rewind it.
 *
 * Invalid timing (fps <= 0, seconds <= 0) returns the full list rather than 0:
 * a caller that forgot to set a duration should see a finished painting, not an
 * empty canvas that looks like a renderer failure.
 */
export function strokeProgressForFrame(totalStrokes, frame, fps, seconds) {
    const total = Math.max(0, Math.floor(Number(totalStrokes) || 0));
    if (total === 0) return 0;
    const rate = Number(fps);
    const dur = Number(seconds);
    if (!Number.isFinite(rate) || rate <= 0 || !Number.isFinite(dur) || dur <= 0) return total;
    const f = Number.isFinite(frame) ? Math.max(0, frame) : 0;
    const progress = f / (rate * dur);
    if (progress >= 1) return total;
    return Math.min(total, Math.floor(total * progress));
}

// The whitelist is a contract, not a preference: ctx.canvas is deliberately
// never read, so the caller owns the coordinate space and the same stroke list
// can be drawn to a thumbnail, a 4K export or an offscreen buffer. Width and
// height are explicit parameters for that reason.
const CTX_MEMBERS = ['save', 'restore', 'beginPath', 'moveTo', 'lineTo', 'stroke',
    'globalAlpha', 'strokeStyle', 'lineWidth', 'lineCap'];

/** Members renderStrokesToCanvas is allowed to touch. Exported for the test. */
export const PAINT_CTX_MEMBERS = CTX_MEMBERS;

/**
 * Draw the first `revealedCount` strokes. No-op when revealedCount <= 0.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Array<object>} strokes
 * @param {number} revealedCount
 * @param {object|string} style  style object or id
 * @param {number} width
 * @param {number} height
 */
export function renderStrokesToCanvas(ctx, strokes, revealedCount, style, width, height) {
    const n = Math.floor(Number(revealedCount) || 0);
    if (!ctx || n <= 0 || !strokes || !strokes.length) return;
    const st = typeof style === 'string' ? paintStyleById(style) : style;
    if (!st) return;
    const w = Number(width) || 0;
    const h = Number(height) || 0;
    if (w <= 0 || h <= 0) return;

    ctx.lineCap = 'round';
    const limit = Math.min(n, strokes.length);
    for (let i = 0; i < limit; i++) {
        const s = strokes[i];
        ctx.save();
        // Alpha accumulates with pressure, so overlapping passes build tone the
        // way pigment does instead of snapping to full opacity.
        ctx.globalAlpha = Math.min(1, st.opacity * (0.45 + 0.55 * s.pressure));
        ctx.strokeStyle = st.hueFromImage
            ? 'hsl(' + s.hue.toFixed(1) + ', 62%, ' + (18 + s.luminance * 62).toFixed(1) + '%)'
            : 'hsl(' + s.hue.toFixed(1) + ', 8%, ' + (14 + s.luminance * 70).toFixed(1) + '%)';
        ctx.lineWidth = Math.max(0.5, s.width * Math.min(w, h));
        ctx.beginPath();
        ctx.moveTo(s.x0 * w, s.y0 * h);
        ctx.lineTo(s.x1 * w, s.y1 * h);
        ctx.stroke();
        ctx.restore();
    }
}
