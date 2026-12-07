// ============================================
// SOCIAL FORMATS — one-click framing for uploads
// ============================================
// Pure module: no DOM, no Three.js, so it is unit-testable and the UI layer
// only has to translate a format into "set the letterbox aspect, offer this
// export size, draw the safe-area guides".
//
// Why safe insets at all: every platform paints chrome over the video —
// caption and username at the top, progress bar at the bottom, an action rail
// on the right. Content that sits under that chrome is unreadable in the
// upload, and the damage is invisible until after export. The insets are our
// own conservative fractions (not vendor numbers) chosen so the subject box
// survives all of it on the formats we support.
// ============================================

/**
 * @typedef {Object} SocialFormat
 * @property {string} id            stable key, also used in the export filename
 * @property {string} label         human name for the button
 * @property {number} width         native export width in px
 * @property {number} height        native export height in px
 * @property {{top:number,bottom:number,left:number,right:number}} safe
 *                                   fraction of the frame that must stay clear
 * @property {string} note          where this framing is meant to be posted
 */

const SAFE = (top, bottom, left, right) => ({ top, bottom, left, right });

export const SOCIAL_FORMATS = [
    {
        id: 'reel',
        label: 'Reel 9:16',
        width: 1080,
        height: 1920,
        // Vertical full-bleed carries the most chrome: caption block up top,
        // scrub bar at the bottom, action rail down the right edge.
        safe: SAFE(0.12, 0.18, 0.04, 0.14),
        note: 'Reels / Shorts / TikTok'
    },
    {
        id: 'story',
        label: 'Story 9:16',
        width: 1080,
        height: 1920,
        // Same canvas as a reel but the header holds the account chip and the
        // footer a reply field, so the top and bottom rails are deeper.
        safe: SAFE(0.16, 0.16, 0.05, 0.05),
        note: 'Story / Status'
    },
    {
        id: 'post',
        label: 'Feed 4:5',
        width: 1080,
        height: 1350,
        // Portrait feed card: only a caption strip below the image, so the
        // frame is mostly usable.
        safe: SAFE(0.06, 0.10, 0.04, 0.04),
        note: 'Feed portrait'
    },
    {
        id: 'square',
        label: 'Square 1:1',
        width: 1080,
        height: 1080,
        safe: SAFE(0.06, 0.12, 0.04, 0.04),
        note: 'Feed square'
    },
    {
        id: 'landscape',
        label: 'Wide 16:9',
        width: 1920,
        height: 1080,
        // Player chrome is a bottom bar plus a top gradient; the sides stay
        // clear in landscape.
        safe: SAFE(0.10, 0.14, 0.03, 0.03),
        note: 'Player / desktop'
    },
    {
        id: 'banner',
        label: 'Banner 3:1',
        width: 1920,
        height: 640,
        // Profile header: the avatar and the name plate overlap the lower
        // left, so that corner is reserved.
        safe: SAFE(0.08, 0.26, 0.06, 0.06),
        note: 'Profile banner'
    }
];

// Even dimensions only: encoders and some GL contexts dislike odd pixel counts
// on one axis, and a half-pixel downscale of an odd number silently rounds.
const EVEN_DIMS = SOCIAL_FORMATS.every(f => f.width % 2 === 0 && f.height % 2 === 0);

const byId = new Map(SOCIAL_FORMATS.map(f => [f.id, f]));

/** @param {string} id @returns {SocialFormat|undefined} */
export function socialFormatById(id) {
    return byId.get(id);
}

/** Aspect ratio as the renderer wants it (width / height). */
export function socialAspect(format) {
    return format.width / format.height;
}

/**
 * Largest size with the same shape that fits a device budget. Phones cap the
 * drawing buffer well below desktop; asking for 4K on one produces a black
 * frame rather than an error, so the caller clamps before exporting.
 * @param {SocialFormat} format
 * @param {number} maxSide longest allowed edge in px
 * @returns {{width:number,height:number,scaled:boolean}}
 */
export function socialExportSize(format, maxSide = 4096) {
    // Math.max(2, NaN) is NaN, so a bogus budget has to be caught before the
    // even-rounding or it leaks straight into renderer.setSize().
    const wanted = Number.isFinite(maxSide) ? maxSide : 4096;
    const cap = Math.max(2, Math.floor(wanted / 2) * 2);
    const longest = Math.max(format.width, format.height);
    if (longest <= cap) {
        return { width: format.width, height: format.height, scaled: false };
    }
    const k = cap / longest;
    // Re-even after scaling, and keep the shape within a pixel: the error is
    // at most 1px per axis, invisible, and it guarantees an even frame.
    const width = Math.max(2, Math.round(format.width * k / 2) * 2);
    const height = Math.max(2, Math.round(format.height * k / 2) * 2);
    return { width, height, scaled: true };
}

/**
 * The usable box inside the frame, in fractions of width/height.
 * Returned as edges so the overlay can be drawn with plain CSS insets and the
 * painter can centre content without re-deriving the arithmetic.
 */
export function socialSafeRect(format) {
    const s = format.safe;
    return {
        top: s.top,
        bottom: s.bottom,
        left: s.left,
        right: s.right,
        // Convenience for callers that want a centre box.
        innerWidth: Math.max(0, 1 - s.left - s.right),
        innerHeight: Math.max(0, 1 - s.top - s.bottom)
    };
}

/** Ids in declaration order, for building buttons without hardcoding them. */
export function socialFormatIds() {
    return SOCIAL_FORMATS.map(f => f.id);
}

// Guard at load: a format added with odd pixels or an out-of-range inset would
// otherwise reach the renderer silently. Cheap, and it fires in tests.
if (!EVEN_DIMS) {
    throw new Error('SOCIAL_FORMATS: every width and height must be even');
}
for (const f of SOCIAL_FORMATS) {
    const s = f.safe;
    const bad = [s.top, s.bottom, s.left, s.right].some(v => !(v >= 0 && v < 0.5));
    if (bad || s.top + s.bottom >= 1 || s.left + s.right >= 1) {
        throw new Error(`SOCIAL_FORMATS: ${f.id} has unsafe insets`);
    }
}
