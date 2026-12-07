import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    MidiNotes,
    MIDI_HIGH,
    MIDI_LOW,
    createMidiEngine,
    midiToFrequency,
    midiToPitch,
    parseMidiMessage
} from '../src/midi.js';

describe('midiToFrequency', () => {
    it('anchors A4 at 440 and octaves correctly', () => {
        expect(midiToFrequency(69)).toBeCloseTo(440, 6);
        expect(midiToFrequency(57)).toBeCloseTo(220, 6);
        expect(midiToFrequency(81)).toBeCloseTo(880, 6);
    });

    it('returns 0 for nonsense rather than NaN', () => {
        for (const v of [NaN, undefined, null, 'x']) {
            expect(midiToFrequency(v)).toBe(0);
        }
    });
});

describe('midiToPitch', () => {
    it('maps the window to 0..1 and clamps outside it', () => {
        expect(midiToPitch(MIDI_LOW)).toBe(0);
        expect(midiToPitch(MIDI_HIGH)).toBe(1);
        expect(midiToPitch(0)).toBe(0);
        expect(midiToPitch(200)).toBe(1);
        expect(midiToPitch((MIDI_LOW + MIDI_HIGH) / 2)).toBeCloseTo(0.5, 6);
    });

    it('tolerates reversed and degenerate windows', () => {
        // The window is order-insensitive: (24,104) and (104,24) mean the same
        // range, so reversing the arguments must not invert the mapping.
        expect(midiToPitch(60, 104, 24)).toBeCloseTo(midiToPitch(60, 24, 104), 10);
        expect(midiToPitch(60, 50, 50)).toBe(0.5);
    });

    it('returns 0 for a non-finite note', () => {
        expect(midiToPitch(NaN)).toBe(0);
    });
});

describe('parseMidiMessage', () => {
    it('reads a note-on', () => {
        expect(parseMidiMessage([0x90, 60, 100])).toEqual({
            type: 'noteOn', channel: 0, note: 60, velocity: 100
        });
    });

    it('separates channel from status', () => {
        const m = parseMidiMessage([0x99, 60, 90]);
        expect(m.channel).toBe(9);
        expect(m.type).toBe('noteOn');
    });

    it('treats velocity-0 note-on as note-off', () => {
        // Documented behaviour of a lot of hardware; without this a key press
        // would never release and energy would pin at max.
        expect(parseMidiMessage([0x90, 60, 0]).type).toBe('noteOff');
    });

    it('reads note-off and tolerates a missing velocity byte', () => {
        expect(parseMidiMessage([0x80, 60, 40])).toEqual({
            type: 'noteOff', channel: 0, note: 60, velocity: 40
        });
        expect(parseMidiMessage([0x80, 60]).velocity).toBe(0);
    });

    it('scales CC to 0..1', () => {
        const m = parseMidiMessage([0xb0, 7, 127]);
        expect(m).toEqual({ type: 'cc', channel: 0, cc: 7, value: 1 });
    });

    it('centres pitch bend on -1..1', () => {
        expect(parseMidiMessage([0xe0, 0, 0]).value).toBe(-1);
        // 14-bit gives 16383 steps above the centre, not 16384, so the top of
        // the travel is a hair under +1. Asserting the exact value keeps the
        // asymmetry visible instead of hiding it behind a rounding tolerance.
        expect(parseMidiMessage([0xe0, 0x7f, 0x7f]).value).toBe((16383 - 8192) / 8192);
        expect(parseMidiMessage([0xe0, 0, 64]).value).toBeCloseTo(0, 2);
    });

    it('keeps aftertouch 7-bit and poly pressure attached to its note', () => {
        expect(parseMidiMessage([0xa0, 60, 127])).toEqual({
            type: 'polyPressure', channel: 0, note: 60, value: 1
        });
        expect(parseMidiMessage([0xd0, 127]).value).toBeCloseTo(1, 6);
    });

    it('reads program change', () => {
        expect(parseMidiMessage([0xc3, 5])).toEqual({ type: 'program', channel: 3, program: 5 });
    });

    it('drops sysex, realtime and timing bytes without throwing', () => {
        // Controllers emit these continuously; a throw per clock byte would
        // flood the console and stall the render loop.
        for (const bytes of [[0xf0, 1, 2], [0xf8], [0xfe], [0xff], []]) {
            expect(parseMidiMessage(bytes)).toBeNull();
        }
    });

    it('refuses to guess running status', () => {
        expect(parseMidiMessage([60, 100])).toBeNull();
        expect(parseMidiMessage(null)).toBeNull();
        expect(parseMidiMessage(undefined)).toBeNull();
    });
});

describe('MidiNotes', () => {
    it('reports zero energy and zero notes when nothing is held', () => {
        const n = new MidiNotes();
        expect(n.energy(0)).toBe(0);
        expect(n.pitch(0)).toBe(0);
        expect(n.size).toBe(0);
        expect(n.topNote()).toBeNull();
    });

    it('peaks on attack and settles toward the sustain floor', () => {
        const n = new MidiNotes({ decay: 1.8, sustain: 0.45 });
        n.on(60, 127, 0);
        const attack = n.energy(0);
        const later = n.energy(4000);
        expect(attack).toBeGreaterThan(later);
        expect(later).toBeGreaterThan(0);
        expect(later).toBeLessThan(attack);
    });

    it('never returns more than 1 however dense the chord', () => {
        const n = new MidiNotes();
        for (let i = 0; i < 20; i++) n.on(40 + i, 127, 0);
        expect(n.energy(0)).toBeLessThanOrEqual(1);
        expect(n.energy(0)).toBeGreaterThan(0);
    });

    it('releases notes and clears the whole board', () => {
        const n = new MidiNotes();
        n.on(60, 100, 0);
        n.on(64, 100, 0);
        expect(n.size).toBe(2);
        n.off(60);
        expect(n.size).toBe(1);
        expect(n.topNote()).toBe(64);
        n.clear();
        expect(n.size).toBe(0);
        expect(n.energy(0)).toBe(0);
    });

    it('ignores a note-off for a key that is not down', () => {
        const n = new MidiNotes();
        expect(() => n.off(99)).not.toThrow();
        expect(n.size).toBe(0);
    });

    it('evicts the oldest note instead of growing without bound', () => {
        // Stuck-note protection: cheap USB interfaces really do drop note-offs.
        const n = new MidiNotes({ maxNotes: 4 });
        for (let i = 0; i < 10; i++) n.on(30 + i, 100, i);
        expect(n.size).toBe(4);
        expect(n.topNote()).toBe(39);
        expect(n.notes.has(30)).toBe(false);
        expect(n.notes.has(36)).toBe(true);
    });

    it('averages pitch over held notes and stays inside 0..1', () => {
        const n = new MidiNotes();
        n.on(MIDI_LOW, 100, 0);
        n.on(MIDI_HIGH, 100, 0);
        const p = n.pitch(0);
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThanOrEqual(1);
        expect(p).toBeCloseTo(0.5, 6);
    });

    it('accepts a non-finite note without poisoning the map', () => {
        const n = new MidiNotes();
        n.on(NaN, 100, 0);
        expect(n.size).toBe(0);
        expect(Number.isFinite(n.energy(0))).toBe(true);
    });
});

describe('createMidiEngine', () => {
    it('reports no Web MIDI support in Node and refuses to open', async () => {
        const engine = createMidiEngine();
        expect(engine.supported).toBe(false);
        await expect(engine.open()).rejects.toThrow(/MIDI_UNSUPPORTED/);
    });

    it('closes cleanly when nothing was ever opened', () => {
        const engine = createMidiEngine();
        expect(() => engine.close()).not.toThrow();
        expect(engine.active).toBe(false);
        expect(engine.portNames).toEqual([]);
    });

    it('drives the callback from note state', () => {
        let calls = 0;
        const engine = createMidiEngine({ onNotes: () => { calls++; }, now: () => 0 });
        engine._notes.on(60, 120, 0);
        engine._emit();
        expect(calls).toBe(1);
    });

    it('reads live note state through frame()', () => {
        // The renderer pulls this every frame rather than caching an event, so
        // it has to reflect the board as it is right now.
        const engine = createMidiEngine({ now: () => 0 });
        expect(engine.frame()).toEqual({ energy: 0, pitch: 0, count: 0 });
        engine._notes.on(60, 127, 0);
        expect(engine.frame().count).toBe(1);
        expect(engine.frame().energy).toBeGreaterThan(0);
    });

    it('settles a held note toward its sustain floor across successive reads', () => {
        // The regression this guards: if the modulator stored the snapshot from
        // note-on, energy would stay pinned at the attack value for as long as
        // the key was down and the field would never relax.
        let t = 0;
        const engine = createMidiEngine({ now: () => t });
        engine._notes.on(60, 127, 0);
        const attack = engine.frame().energy;
        t = 4000;
        const settled = engine.frame().energy;
        expect(settled).toBeLessThan(attack);
        expect(settled).toBeGreaterThan(0);
        engine._notes.off(60, t);
        expect(engine.frame().energy).toBe(0);
    });
});

// The modulation wiring spans three modules and cannot be exercised without a
// browser, so these hold the contract the runtime depends on. A push-based
// bridge would pass every test above and still pin the field at full energy.
const renderSrc = readFileSync(new URL('../src/render.js', import.meta.url), 'utf8');
const uiSrc = readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
const stateSrc = readFileSync(new URL('../src/state.js', import.meta.url), 'utf8');

describe('MIDI modulation wiring', () => {
    it('pulls from the renderer rather than caching a pushed snapshot', () => {
        expect(renderSrc).toMatch(/function setMidiSource\(fn\)/);
        expect(renderSrc).toMatch(/const mf = midiSource \? midiSource\(\) : null/);
        // The old push API must not survive alongside the pull one, or a caller
        // could feed the modulator a stale frame again.
        expect(renderSrc).not.toMatch(/setMidiFrame/);
        expect(renderSrc).toMatch(/export \{[\s\S]*setMidiSource,/);
    });

    it('composes MIDI on top of audio instead of overwriting it', () => {
        // Both sources write the same channels; the accumulators are what stop
        // the last writer from silently dropping the other.
        expect(renderSrc).toMatch(/setFormScaleMod\(AUDIO_MOD\.scale \* MIDI_MOD\.scale\)/);
        expect(renderSrc).toMatch(/setHueOffsetMod\(AUDIO_MOD\.hue \+ MIDI_MOD\.hue\)/);
        const loop = renderSrc.slice(renderSrc.indexOf('function animate'));
        expect(loop).toMatch(/applyAudioFrame\(\);\s*\n\s*applyModulation\(\)/);
    });

    it('registers the source once, at setup', () => {
        // Per-connection registration would strand a stale getter if a toggle
        // failed halfway, and the getter already reports null when idle.
        expect(uiSrc).toMatch(/function setupMidi\(\)[\s\S]{0,400}render\.setMidiSource\(midiFrame\)/);
        expect(uiSrc).not.toMatch(/render\.setMidiFrame/);
    });

    it('gives MIDI its own gain and keeps it out of shared presets', () => {
        // A performer's level is a property of the instrument in front of them;
        // loading someone else's preset must not overwrite it. So the field
        // exists in state and in the validator's range, but collectConfig —
        // which is what a preset or URL hash carries — leaves it out.
        const collected = stateSrc.slice(stateSrc.indexOf('export function collectConfig()'));
        expect(collected).not.toContain('midiIntensity');
        expect(stateSrc).toMatch(/midiIntensity: 1\.0/);
        expect(renderSrc).toMatch(/const k = S\.midiIntensity/);
        expect(readFileSync(new URL('../src/config-validation.js', import.meta.url), 'utf8'))
            .toMatch(/midiIntensity: \[0, 2\]/);
    });

    it('only morphs shapes on a rising note count', () => {
        // Reading the count off the same pulled frame is what keeps a held chord
        // from strobing through the form list at frame rate.
        expect(uiSrc).toMatch(/if \(f\.count > midiLastCount && document\.getElementById\('midi-grow'\)\?\.checked\)/);
        expect(uiSrc).toMatch(/midiLastCount = f\.count/);
    });
});
