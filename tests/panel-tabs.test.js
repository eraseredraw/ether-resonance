import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The control panel is markup-driven: every .section carries a data-tab and the
// tab bar carries one button per pane. Nothing in the JS layer validates that
// pair, so a section added without data-tab would simply never appear — a
// silent disappearance that no unit test would catch. These assertions keep the
// two sides of the contract in sync.
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

const sectionTabs = [...html.matchAll(/<div class="section" data-tab="([^"]+)"/g)].map(m => m[1]);
const buttonTabs = [...html.matchAll(/data-tab-btn="([^"]+)"/g)].map(m => m[1]);

describe('control panel tabs', () => {
    it('tags every section with a pane', () => {
        const bare = (html.match(/<div class="section">/g) || []).length;
        expect(bare, 'section without data-tab would never be shown').toBe(0);
        expect(sectionTabs.length).toBeGreaterThan(0);
    });

    it('has a button for exactly the panes that hold sections', () => {
        expect(new Set(buttonTabs)).toEqual(new Set(sectionTabs));
    });

    it('boots on the pane the headless placement check measures', () => {
        // live-retrigger-check.mjs asserts Retrigger is painted next to the
        // colour selector at start, so both must live in the default pane.
        const defaultTab = html.match(/class="tab-btn active"[^>]*data-tab-btn="([^"]+)"/)?.[1];
        expect(defaultTab).toBeTruthy();
        const retriggerSection = html.split('<div class="section" data-tab="')
            .find(chunk => chunk.includes('btn-retrigger'));
        expect(retriggerSection?.startsWith(defaultTab)).toBe(true);
        const activeTabInJs = readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8')
            .match(/let activeTab = '([^']+)'/)?.[1];
        expect(activeTabInJs).toBe(defaultTab);
    });

    it('keeps the no-JS fallback that shows every section', () => {
        // Without this rule an early failure in setupControlTabs would leave the
        // panel blank instead of degraded, because sections default to display:none.
        expect(css).toContain('#controls:not(.tabs-ready) .section[data-tab] { display: block; }');
    });
});

// The panel is markup-driven on both sides of every control, so these hold the
// same kind of contract as the tabs above: a button whose handler does not exist
// looks fine in a screenshot and only fails when clicked.
const uiSrc = readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');

describe('preset slots', () => {
    // Slots are addressed from inline onclick handlers in the markup and from
    // addEventListener wiring in ui.js, so both files have to be scanned before
    // the two sets can be compared.
    const slotsCalled = (verb, ...sources) => new Set(
        sources.flatMap(s => [...s.matchAll(new RegExp(verb + 'Preset\\((\\d+)', 'g'))].map(m => m[1]))
    );
    const savedSlots = slotsCalled('save', html, uiSrc);
    const loadedSlots = slotsCalled('load', html, uiSrc);

    it('makes every slot it can save also loadable', () => {
        // Regression this holds: "Save Local" wrote slot 4 while the only Load
        // buttons addressed slots 1–3, so that save could never be read back.
        expect([...savedSlots].sort()).toEqual([...loadedSlots].sort());
        expect(savedSlots.size).toBeGreaterThan(0);
    });

    it('numbers the visible slots consistently with the buttons offered', () => {
        // Three paired buttons in the markup, plus the quick slot in ui.js.
        expect([...html.matchAll(/savePreset\(\d+, this\)/g)].length).toBe(3);
        expect([...html.matchAll(/loadPreset\(\d+\)/g)].length).toBe(3);
        expect(slotsCalled('save', html)).toEqual(new Set(['1', '2', '3']));
        expect(slotsCalled('load', html)).toEqual(new Set(['1', '2', '3']));
    });

    it('labels the unnumbered quick slot so its notice names something the UI shows', () => {
        // Slots 1–3 are printed on buttons; slot 4 is not, so "PRESET 4 SAVED"
        // would report a slot the user cannot find.
        expect(uiSrc).toMatch(/savePreset\(4,[^\n]*'LOCAL'\)/);
        expect(uiSrc).toMatch(/loadPreset\(4, 'LOCAL'\)/);
    });

    it('has a button for each handler it wires', () => {
        for (const id of ['btn-save-local', 'btn-load-local', 'btn-publish', 'btn-ai-guide']) {
            expect(html, `missing #${id}`).toContain(`id="${id}"`);
            expect(uiSrc, `#${id} never wired`).toContain(`'${id}'`);
        }
    });
});
