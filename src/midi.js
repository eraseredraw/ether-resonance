// ============================================
// MIDI — note lifecycle as a control source
// ============================================
// The Web MIDI bytes themselves are trivial; what needs care is the *state
// machine*: a note is only "held" between on and off, some controllers send
// note-off as note-on with velocity 0, and a stuck note would freeze the
// visualiser at full energy forever. So this module owns note bookkeeping and
// exposes two smoothed scalars the render loop can fold into the same
// modulation channels audio already uses.
//
// Pure apart from the MIDIAccess wrapper: every mapping function here runs in
// plain Node and is unit-tested.
// ============================================

// A note outside this window is not worth resolving to a distinct visual state;
// 24..104 covers the practical range of bass through bell without the extremes
// spending all their travel on the same few pixels of effect.
export const MIDI_LOW = 24;
export const MIDI_HIGH = 104;

const NOTE_ON = 0x90;
const NOTE_OFF = 0x80;
const POLY_PRESSURE = 0xa0;
const CONTROL_CHANGE = 0xb0;
const PROGRAM_CHANGE = 0xc0;
const CHANNEL_PRESSURE = 0xd0;
const PITCH_BEND = 0xe0;

/** A0..B7 in Hz. Equal temperament, A4 = 440. */
export function midiToFrequency(note) {
    if (!Number.isFinite(note)) return 0;
    return 440 * Math.pow(2, (Math.round(note) - 69) / 12);
}

/**
 * Note number → 0..1 position inside the usable window, clamped.
 * The render loop wants one scalar for "how high am I playing", not 128 cases.
 */
export function midiToPitch(note, low = MIDI_LOW, high = MIDI_HIGH) {
    if (!Number.isFinite(note)) return 0;
    const lo = Math.min(low, high);
    const hi = Math.max(low, high);
    if (hi - lo <= 0) return 0.5;
    return Math.min(1, Math.max(0, (note - lo) / (hi - lo)));
}

/**
 * Decode one MIDI 1.0 message.
 * Returns null for anything the visualiser has no use for (sysex, timing,
 * active sensing, unknown status) rather than throwing: a hardware controller
 * emits those constantly, and a throw per clock byte would flood the console
 * and stall the loop.
 * @param {Uint8Array|number[]|null} bytes 1..3 status bytes of a single message
 * @returns {{type:string, channel:number, note?:number, velocity?:number,
 *            value?:number, program?:number}|null}
 */
export function parseMidiMessage(bytes) {
    if (!bytes || !bytes.length) return null;
    const status = bytes[0];
    // Running status is deliberately unsupported: Web MIDI delivers complete
    // messages on the wire, so a data byte here is a bug in the caller, not a
    // compressed message worth guessing at.
    if (status < 0x80) return null;

    const type = status & 0xf0;
    const channel = status & 0x0f;

    if (type === NOTE_ON) {
        const note = bytes[1];
        const velocity = bytes.length > 2 ? bytes[2] : 0;
        if (!Number.isFinite(note) || !Number.isFinite(velocity)) return null;
        // Velocity-0 note-on is the documented way several devices say note-off.
        return velocity === 0
            ? { type: 'noteOff', channel, note, velocity: 0 }
            : { type: 'noteOn', channel, note, velocity };
    }
    if (type === NOTE_OFF) {
        const note = bytes[1];
        if (!Number.isFinite(note)) return null;
        return { type: 'noteOff', channel, note, velocity: bytes.length > 2 ? bytes[2] : 0 };
    }
    if (type === PITCH_BEND) {
        // 14-bit, centre-detented to -1..1: the render loop wants a signed
        // deviation, not an unsigned 0..16383 it would have to re-centre.
        const lsb = bytes.length > 1 ? bytes[1] : 0;
        const msb = bytes.length > 2 ? bytes[2] : 0;
        return { type: 'pitchBend', channel, value: ((lsb | (msb << 7)) - 8192) / 8192 };
    }
    if (type === POLY_PRESSURE) {
        // Aftertouch per note: 7-bit amount in byte 2, note in byte 1.
        return {
            type: 'polyPressure',
            channel,
            note: bytes[1],
            value: (bytes.length > 2 ? bytes[2] : 0) / 127
        };
    }
    if (type === CHANNEL_PRESSURE) {
        return { type: 'channelPressure', channel, value: (bytes.length > 1 ? bytes[1] : 0) / 127 };
    }
    if (type === CONTROL_CHANGE) {
        return { type: 'cc', channel, cc: bytes[1], value: (bytes[2] || 0) / 127 };
    }
    if (type === PROGRAM_CHANGE) {
        return { type: 'program', channel, program: bytes[1] };
    }
    return null;
}

/**
 * Note bookkeeping. Held notes decay in *influence* as they age so a chord held
 * for a minute does not pin the visualiser at maximum: energy peaks on attack
 * and settles toward a sustain floor, which is what a listener actually hears.
 */
export class MidiNotes {
    constructor({ decay = 1.8, sustain = 0.45, maxNotes = 32 } = {}) {
        this.decay = decay;
        this.sustain = sustain;
        this.maxNotes = maxNotes;
        this.notes = new Map();
    }

    on(note, velocity = 100, now = 0) {
        if (!Number.isFinite(note)) return;
        // Oldest-first eviction keeps the map bounded when a device drops
        // note-offs (a real failure mode on cheap USB interfaces).
        if (!this.notes.has(note) && this.notes.size >= this.maxNotes) {
            const oldest = this.notes.keys().next().value;
            this.notes.delete(oldest);
        }
        this.notes.set(note, {
            velocity: Math.min(127, Math.max(1, velocity)),
            start: now
        });
    }

    off(note, now = 0) {
        this.notes.delete(note);
    }

    clear() {
        this.notes.clear();
    }

    get size() {
        return this.notes.size;
    }

    /** Highest currently held note, for a "which register" readout. */
    topNote() {
        let top = -1;
        for (const n of this.notes.keys()) if (n > top) top = n;
        return top < 0 ? null : top;
    }

    /**
     * Aggregate 0..1 energy: note count, attack strength and age, combined.
     * Returns 0 with no notes, so the caller can treat "MIDI idle" as a no-op.
     */
    energy(now = 0) {
        if (!this.notes.size) return 0;
        let sum = 0;
        for (const { velocity, start } of this.notes.values()) {
            const age = Math.max(0, now - start);
            // Exponential settle from 1 down to the sustain floor.
            const envelope = this.sustain + (1 - this.sustain) * Math.exp(-age * this.decay / 1000);
            sum += envelope * (0.4 + 0.6 * velocity / 127);
        }
        // Normalise by a soft ceiling: three notes already read as "full", so a
        // ten-finger chord boosts detail instead of saturating the channel.
        return Math.min(1, sum / 3);
    }

    /** Mean pitch of held notes, 0..1. */
    pitch(now = 0) {
        if (!this.notes.size) return 0;
        let sum = 0;
        for (const n of this.notes.keys()) sum += midiToPitch(n);
        return sum / this.notes.size;
    }
}

/**
 * Thin wrapper over navigator.requestMIDIAccess. Kept separate from the DOM
 * glue so the failure paths (no API, denied permission, no inputs) are
 * distinguishable to the UI instead of all arriving as one null.
 */
export function createMidiEngine({ onNotes, now = () => performance.now() } = {}) {
    const notes = new MidiNotes();
    let access = null;
    let ports = [];

    function emit() {
        if (onNotes) onNotes(frame());
    }

    // Read the live note state. Envelope decay is a function of elapsed time, so
    // a snapshot taken at note-on would pin the visualiser at the attack value
    // for as long as the key stayed down; consumers that animate call this every
    // frame instead of caching what an event handed them.
    function frame() {
        const t = now();
        return { energy: notes.energy(t), pitch: notes.pitch(t), count: notes.size };
    }

    function handleEvent(event) {
        const parsed = parseMidiMessage(event.data);
        if (!parsed) return;
        if (parsed.type === 'noteOn') notes.on(parsed.note, parsed.velocity, now());
        else if (parsed.type === 'noteOff') notes.off(parsed.note, now());
        else return;
        emit();
    }

    return {
        supported: typeof navigator !== 'undefined' && !!navigator.requestMIDIAccess,

        async open() {
            if (!this.supported) throw new Error('MIDI_UNSUPPORTED');
            access = await navigator.requestMIDIAccess({ sysex: false });
            const bind = () => {
                ports = [];
                for (const input of access.inputs.values()) {
                    input.onmidimessage = handleEvent;
                    ports.push(input.name || 'MIDI input');
                }
            };
            bind();
            access.onstatechange = bind;
            return ports;
        },

        close() {
            for (const input of access?.inputs?.values() || []) input.onmidimessage = null;
            if (access) access.onstatechange = null;
            access = null;
            ports = [];
            notes.clear();
            emit();
        },

        get portNames() { return ports.slice(); },
        get active() { return !!access; },
        noteCount: () => notes.size,
        frame,
        // Exposed for tests and for a UI readout that does not want an event.
        _notes: notes,
        _emit: emit
    };
}
