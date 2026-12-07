// ============================================
// CLIP — segment capture and cover selection
// ============================================
// Two problems live here, both solved without decoding video:
//
// 1. Choosing a cover frame. A recording's thumbnail should be the frame that
//    best represents the clip. We cannot score a WebM blob in-browser without a
//    decoder, so the frames are scored *while they are being produced*: a small
//    rolling buffer of per-frame statistics, and the winner is picked from those.
//    Statistics are cheap (an 8x8 downsample), so this runs even on a phone.
//
// 2. Snipping a segment. MediaRecorder is started and stopped explicitly rather
//    than on a blind timer, so the operator chooses the in and out points. The
//    pure helpers below only compute durations and filenames; the recorder
//    itself stays in the UI layer where the MediaRecorder lives.
// ============================================

// Rec.709 luma, matching the painter and the signal pass so every module agrees
// on what "brightness" means.
function lumaOf(r, g, b) {
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Per-frame statistics from an ImageData block, computed on a strided sample
 * rather than every pixel: a 4K frame is 8M pixels and the analyser only needs
 * the shape of the histogram, so we step by ~2048 samples and still land on
 * thousands of points.
 * @param {{data:Uint8ClampedArray,width:number,height:number}} image
 * @returns {{mean:number, contrast:number, peak:number, samples:number}}
 *          all normalised 0..1
 */
export function frameStats(image) {
    if (!image || !image.data || !(image.width > 0) || !(image.height > 0)) {
        throw new Error('frameStats: needs ImageData with pixels');
    }
    const total = image.width * image.height;
    // Aim for ~4096 samples regardless of resolution; small images take all.
    const stride = Math.max(1, Math.floor(total / 4096));
    let sum = 0;
    let sumSq = 0;
    let peak = 0;
    let n = 0;
    for (let i = 0; i < total; i += stride) {
        const o = i * 4;
        const l = lumaOf(image.data[o], image.data[o + 1], image.data[o + 2]) / 255;
        sum += l;
        sumSq += l * l;
        if (l > peak) peak = l;
        n++;
    }
    const mean = n ? sum / n : 0;
    // Variance in the population form; contrast is its root, i.e. std-dev.
    const variance = n ? Math.max(0, sumSq / n - mean * mean) : 0;
    return { mean, contrast: Math.sqrt(variance), peak, samples: n };
}

/**
 * Score a frame for cover duty. A good thumbnail is bright enough to read at
 * 120px wide, has real tonal range (a flat frame is boring), and is not blown
 * out. Weights encode that order of importance; the constants are the practical
 * mid-tones of this visualiser rather than anything universal.
 * @param {{mean:number,contrast:number,peak:number}} stats
 * @returns {number} 0..1
 */
export function coverScore(stats) {
    if (!stats) return 0;
    const { mean, contrast, peak } = stats;
    // Prefer a mean near 0.45: darker reads as "nothing happened", brighter
    // washes out on a light-themed feed.
    const exposure = 1 - Math.min(1, Math.abs(mean - 0.45) / 0.45);
    // Contrast saturates by 0.35 std-dev; beyond that extra range does not help
    // a thumbnail, it just means busy.
    const range = Math.min(1, contrast / 0.35);
    // Clipped highlights are a penalty, not a bonus.
    const clip = peak >= 0.995 ? 0.6 : 1;
    return (0.45 * exposure + 0.55 * range) * clip;
}

/**
 * Rolling buffer of frame statistics with cover selection. Fixed capacity so a
 * long recording cannot grow memory without bound.
 */
export class CoverPicker {
    constructor(capacity = 240) {
        this.capacity = Math.max(2, Math.floor(capacity) || 2);
        this.frames = [];
        this.write = 0;
        this.full = false;
    }

    push(stats, at = 0) {
        if (!stats) return;
        const entry = { mean: stats.mean, contrast: stats.contrast, peak: stats.peak, at };
        if (this.frames.length < this.capacity) this.frames.push(entry);
        else {
            this.frames[this.write] = entry;
            this.write = (this.write + 1) % this.capacity;
            this.full = true;
        }
    }

    get size() {
        return this.frames.length;
    }

    /**
     * Index of the best frame in the buffer, or -1 when empty. Ties break
     * toward the earlier frame so a still recording does not drift to the end.
     */
    bestIndex() {
        if (!this.frames.length) return -1;
        let best = -1;
        let bestScore = -1;
        for (let i = 0; i < this.frames.length; i++) {
            const s = coverScore(this.frames[i]);
            if (s > bestScore + 1e-9) {
                bestScore = s;
                best = i;
            }
        }
        return best;
    }

    /** Timestamp of the selected frame, in the same units `push` was given. */
    bestTime() {
        const i = this.bestIndex();
        return i < 0 ? null : this.frames[i].at;
    }

    clear() {
        this.frames.length = 0;
        this.write = 0;
        this.full = false;
    }
}

/**
 * Elapsed seconds between an explicit in and out point, clamped so a mis-click
 * (stop before start, or a clock that went backwards) yields 0 rather than a
 * negative duration that would produce a zero-length file name.
 */
export function segmentSeconds(startMs, stopMs, maxSeconds = 180) {
    if (!Number.isFinite(startMs) || !Number.isFinite(stopMs)) return 0;
    const raw = (stopMs - startMs) / 1000;
    if (!(raw > 0)) return 0;
    return Math.min(maxSeconds, raw);
}

/**
 * Filename for a snipped segment. Seconds are rounded to whole and padded so a
 * directory listing sorts by length rather than alphabetically.
 */
export function segmentFilename(seconds, ext = 'webm') {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    return 'ether-resonance-' + String(s).padStart(3, '0') + 's.' + ext;
}

/**
 * Filename for a cover still, matching the segment it came from so the pair is
 * recognisable as a set in a downloads folder.
 */
export function coverFilename(seconds, ext = 'png') {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    return 'ether-resonance-cover-' + String(s).padStart(3, '0') + 's.' + ext;
}
