// Small, deterministic pixel pipeline for Image Lab. Operates on ImageData-like
// objects so filters can be tested without DOM or GPU.
export const IMAGE_LAB_PRESETS = {
    clean: { effect: 'original', brightness: 0, contrast: 0, saturation: 0, crt: 0, rgbShift: 0 },
    crt: { effect: 'original', brightness: 0, contrast: 18, saturation: 18, crt: 75, rgbShift: 3 },
    edge: { effect: 'edges', brightness: 0, contrast: 18, saturation: 0, crt: 0, rgbShift: 0 },
    halftone: { effect: 'halftone', brightness: 0, contrast: 12, saturation: -15, crt: 0, rgbShift: 0 },
    neon: { effect: 'neon', brightness: 0, contrast: 25, saturation: 40, crt: 30, rgbShift: 2 }
};

export function getFittedImageRect(sourceWidth, sourceHeight, targetWidth, targetHeight, fit = 'contain') {
    if (![sourceWidth, sourceHeight, targetWidth, targetHeight].every(value => Number.isFinite(value) && value > 0)) {
        throw new RangeError('Image and canvas dimensions must be positive');
    }
    if (fit === 'stretch') return { x: 0, y: 0, width: targetWidth, height: targetHeight };
    const scale = fit === 'cover'
        ? Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight)
        : Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
    const width = sourceWidth * scale;
    const height = sourceHeight * scale;
    return { x: (targetWidth - width) / 2, y: (targetHeight - height) / 2, width, height };
}

const clampByte = value => Math.max(0, Math.min(255, Math.round(value)));
const luminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function edgeMap(source, width, height) {
    const gray = new Float32Array(width * height);
    for (let i = 0; i < gray.length; i++) {
        const p = i * 4;
        gray[i] = luminance(source[p], source[p + 1], source[p + 2]);
    }
    const out = new Uint8ClampedArray(source.length);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const at = y * width + x;
            const sample = (sx, sy) => gray[Math.max(0, Math.min(height - 1, sy)) * width
                + Math.max(0, Math.min(width - 1, sx))];
            const gx = -sample(x - 1, y - 1) + sample(x + 1, y - 1)
                - 2 * sample(x - 1, y) + 2 * sample(x + 1, y)
                - sample(x - 1, y + 1) + sample(x + 1, y + 1);
            const gy = -sample(x - 1, y - 1) - 2 * sample(x, y - 1) - sample(x + 1, y - 1)
                + sample(x - 1, y + 1) + 2 * sample(x, y + 1) + sample(x + 1, y + 1);
            const edge = clampByte(Math.hypot(gx, gy));
            const p = at * 4;
            out[p] = edge;
            out[p + 1] = edge;
            out[p + 2] = edge;
            out[p + 3] = source[p + 3];
        }
    }
    return out;
}

export function processImagePixels(imageData, options = {}) {
    const { width, height, data } = imageData;
    if (!Number.isInteger(width) || !Number.isInteger(height) || !data || data.length !== width * height * 4) {
        throw new TypeError('Expected valid RGBA ImageData');
    }
    const effect = ['original', 'edges', 'halftone', 'posterize', 'neon'].includes(options.effect)
        ? options.effect : 'original';
    const brightness = Math.max(-100, Math.min(100, Number(options.brightness) || 0)) * 2.55;
    const contrastValue = Math.max(-100, Math.min(100, Number(options.contrast) || 0));
    const contrast = (259 * (contrastValue + 255)) / (255 * (259 - contrastValue));
    const saturation = Math.max(-100, Math.min(100, Number(options.saturation) || 0)) / 100;
    const crt = Math.max(0, Math.min(100, Number(options.crt) || 0)) / 100;
    const rgbShift = Math.max(0, Math.min(8, Math.round(Number(options.rgbShift) || 0)));
    let output = effect === 'edges' || effect === 'neon' ? edgeMap(data, width, height) : new Uint8ClampedArray(data);

    if (effect === 'neon') {
        for (let p = 0; p < output.length; p += 4) {
            const edge = output[p] / 255;
            output[p] = clampByte(30 + edge * 35);
            output[p + 1] = clampByte(40 + edge * 215);
            output[p + 2] = clampByte(90 + edge * 165);
        }
    }

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const p = (y * width + x) * 4;
            if (effect === 'halftone') {
                const lum = luminance(output[p], output[p + 1], output[p + 2]);
                const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
                const threshold = (bayer[(y % 4) * 4 + (x % 4)] + 0.5) * 16;
                const dot = lum > threshold ? 255 : 18;
                output[p] = output[p + 1] = output[p + 2] = dot;
            } else if (effect === 'posterize') {
                const levels = 5;
                for (let c = 0; c < 3; c++) output[p + c] = Math.round(output[p + c] / 255 * levels) / levels * 255;
            }
            if (effect === 'original' || effect === 'posterize' || effect === 'halftone') {
                const lum = luminance(output[p], output[p + 1], output[p + 2]);
                for (let c = 0; c < 3; c++) {
                    const channel = output[p + c];
                    const saturated = lum + (channel - lum) * (1 + saturation);
                    output[p + c] = clampByte(contrast * (saturated + brightness - 128) + 128);
                }
            }
            if (crt > 0) {
                const scan = y % 3 === 0 ? 1 - 0.34 * crt : 1;
                const vignetteDist = Math.hypot((x / width - 0.5) * 1.25, (y / height - 0.5) * 1.25);
                const vignette = 1 - Math.max(0, vignetteDist - 0.3) * 0.65 * crt;
                for (let c = 0; c < 3; c++) output[p + c] = clampByte(output[p + c] * scan * vignette);
            }
        }
    }

    if (rgbShift > 0) {
        const shifted = new Uint8ClampedArray(output);
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const p = (y * width + x) * 4;
                const left = (y * width + Math.max(0, x - rgbShift)) * 4;
                const right = (y * width + Math.min(width - 1, x + rgbShift)) * 4;
                shifted[p] = output[left];
                shifted[p + 2] = output[right + 2];
            }
        }
        output = shifted;
    }

    return { width, height, data: output };
}
