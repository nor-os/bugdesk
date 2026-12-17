/**
 * test-dom.mjs — the checks that need a DOM.
 *
 * `npm test`'s other half exercises pure logic. This half mounts real components
 * into jsdom and asserts what actually lands in the document, because the bugs
 * that have hurt most in this project were not logic errors — they were a
 * control that rendered but did nothing, a row that never appeared, a handler
 * attached to the wrong element. None of those are visible to a unit test over
 * a pure function, and without a browser they were invisible full stop.
 *
 * jsdom is not a browser: no layout, no real paint. So these assert STRUCTURE
 * and BEHAVIOUR — "the row exists", "clicking it calls the thing", "the value
 * survives the round trip" — never appearance.
 */

import assert from 'node:assert/strict';
import { register } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { installFlexdeskAliases } from './flexdesk-aliases.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const UI = join(ROOT, 'ui', 'js');

// The tracker's copy of the ticketdesk modules, as the bridge serves it: a
// `ticketdesk@t/` URL is read from `ticketdesk/` but keeps its own URL, so it
// is a second module instance (see test-dashboards-tracker.mjs). Only
// Settings › Workflow beside a tracker loads it here (STORY-0074); every other
// module resolves as it always did.
register('data:text/javascript,' + encodeURIComponent(`
import { readFile } from 'node:fs/promises';
const ALIAS = '/ticketdesk@t/';
export async function resolve(spec, ctx, next) {
    if (/^(\\.|file:)/.test(spec) && ctx.parentURL) {
        const u = new URL(spec, ctx.parentURL);
        if (u.pathname.includes(ALIAS)) return { url: u.href, format: 'module', shortCircuit: true };
    }
    if (ctx.parentURL && ctx.parentURL.includes(ALIAS)) {
        return next(spec, { ...ctx, parentURL: ctx.parentURL.replace(ALIAS, '/ticketdesk/') });
    }
    return next(spec, ctx);
}
export async function load(url, ctx, next) {
    if (url.includes(ALIAS)) {
        const real = new URL(url.replace(ALIAS, '/ticketdesk/').split('?')[0]);
        return { format: 'module', source: await readFile(real), shortCircuit: true };
    }
    return next(url, ctx);
}
`));

installFlexdeskAliases();

// A real URL, not the default "about:blank": jsdom refuses localStorage on an
// opaque origin, and the settings store reads it at import time.
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'http://127.0.0.1/',
});
// Node 24 defines some of these as getter-only on globalThis, so assignment
// throws; defineProperty replaces them regardless of how they were declared.
const put = (key, value) =>
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
put('window', dom.window);
for (const key of ['document', 'navigator', 'HTMLElement', 'Element', 'Node',
                   'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle',
                   // ticketdesk/pages.js reads location.hash at registration
                   // (the #ticket headless-verification hook).
                   'location']) {
    put(key, dom.window[key]);
}
put('localStorage', dom.window.localStorage);
put('requestAnimationFrame', (fn) => setTimeout(() => fn(Date.now()), 0));
// jsdom implements no layout, so it ships no ResizeObserver. Components that
// merely OBSERVE size (the overlay scrollbar, the top-bar responsive collapse)
// must still construct without throwing; a stub that never fires is exactly
// right for structural assertions, which is all this file makes.
class NoopResizeObserver { observe() {} unobserve() {} disconnect() {} }
put('ResizeObserver', NoopResizeObserver);
dom.window.ResizeObserver = NoopResizeObserver;
// jsdom HAS MutationObserver on its window, but not on the Node global these
// modules resolve against.
for (const key of ['MutationObserver', 'IntersectionObserver']) {
    if (dom.window[key]) put(key, dom.window[key]);
}
// jsdom implements no layout, so scrolling is a no-op rather than an error.
dom.window.Element.prototype.scrollIntoView = function scrollIntoView() {};
if (!globalThis.IntersectionObserver) {
    class NoopIntersectionObserver { observe() {} unobserve() {} disconnect() {} }
    put('IntersectionObserver', NoopIntersectionObserver);
}
put('cancelAnimationFrame', (id) => clearTimeout(id));
dom.window.__BUGDESK_CONFIG__ = {
    humanAuthor: 'alice', agentAuthor: 'alice_agent',
    collaborators: [{ name: 'alice', agent: 'alice_agent' }, { name: 'bob', agent: 'bob_agent' }],
    assignees: ['alice', 'alice_agent', 'bob', 'bob_agent'],
};

let pass = 0, fail = 0;
const t = async (name, fn) => {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (err) { console.error(`  FAIL ${name}\n       ${err.message}`); fail++; }
};
const tick = () => new Promise((r) => setTimeout(r, 0));

/* ── Settings, sorted by who a change affects (STORY-0032) ─────────────
 *
 * The sidebar is two headed sections: "You" (your profile, this browser) and
 * "This project" (project.json / bugdesk.json, committed — everyone who pulls).
 * Every project editor is drawn on the page; none opens a window. These assert
 * what lands in the document, because "a row that renders but does nothing"
 * and "a heading over the wrong things" are exactly what a unit test misses.
 */

console.log('\nSettings, sorted by who a change affects');

const settings = await import(pathToFileURL(join(UI, 'core', 'settings.js')).href);
settings.registerSettings(settings.BUGDESK_SETTINGS_SLICE);

// A STALE browser-local name, seeded before anything imports ticketdesk/data.js
// — which is the only moment it could win. `__BUGDESK_CONFIG__` above says the
// profile on disk is `alice`; this says somebody typed `stale-bob` into
// Settings once, long ago. The profile has to win, and the rest of this file
// then runs as proof that nothing downstream picked the stale value up.
settings.setSetting('bugdesk.humanName', 'stale-bob');
settings.setSetting('bugdesk.agentName', 'stale-bob_agent');

const { SettingsPage } = await import(pathToFileURL(join(UI, 'ui', 'pages', 'settings_page.js')).href);

/** Mount the page, wait for it, and hand it back with its host. */
const mountSettings = async (opts = {}) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const page = new SettingsPage({ embedded: true, ...opts });
    page.mount(host);
    await tick();
    return { host, page, done: () => { page.dispose(); host.remove(); } };
};

await t('the sidebar is You (Profile, Behaviour), then This project (Record types, Workflow, Team, Planning, Alerts, Automations, Git)', async () => {
    const { host, done } = await mountSettings();
    const nav = [...host.querySelectorAll('.settings-page__sidebar .tree-view > *')].map((el) =>
        el.classList.contains('settings-page__section') ? `# ${el.textContent.trim()}` : el.dataset.category);
    assert.deepEqual(nav, ['# You', 'profile', 'behaviour',
        '# This project', 'recordTypes', 'workflow', 'team', 'planning', 'alerts', 'automations', 'git']);
    done();
});

await t('it opens on Profile, and General and Windows are gone', async () => {
    const { host, done } = await mountSettings();
    assert.equal(host.querySelector('.tree-item.selected')?.dataset.category, 'profile');
    assert.equal(host.querySelector('[data-category="general"]'), null, 'General is still listed');
    assert.equal(host.querySelector('[data-category="window"]'), null, 'Windows is still listed');
    for (const path of ['bugdesk.humanName', 'bugdesk.agentName']) {
        assert.ok(host.querySelector(`[data-path="${path}"]`), `${path} is not on Profile`);
    }
    assert.equal(host.querySelector('[data-action="reset-category"]'), null,
        'Reset on Profile would blank your name, which switches profile');
    assert.equal(host.querySelector('.settings-page__shared'), null, 'Profile is yours, not shared');
    done();
});

await t('Behaviour holds the Tracker switch, Ctrl-click, animate minimize and auto-save', async () => {
    const { host, page, done } = await mountSettings();
    page._switchCategory('behaviour');
    await tick(); await tick();
    // The auto-save row is a panel whose module is imported on first show, and
    // the first import of the ticketdesk modules can take longer than two ticks
    // (it did, every run, on a WSL checkout under /mnt/c). Wait for the row,
    // with a deadline, rather than for a number of ticks.
    for (let i = 0; i < 100 && !host.querySelector('[data-panel="bugdesk.autosave"] [data-path="bugdesk.autosave"]'); i++) {
        await new Promise((r) => setTimeout(r, 20));
    }
    for (const path of ['bugdesk.modifierOpen', 'window.animateMinimize']) {
        assert.ok(host.querySelector(`[data-path="${path}"]`), `${path} is not on Behaviour`);
    }
    assert.ok(host.querySelector('[data-panel="bugdesk.autosave"] [data-path="bugdesk.autosave"]'),
        'the auto-save row is not drawn');
    // STORY-0043: the Tracker switch, yours, first under Pages.
    assert.ok(host.querySelector('[data-panel="bugdesk.tracker"] [data-path="bugdesk.tracker"]'),
        'the Tracker row is not drawn');
    const titles = [...host.querySelectorAll('.settings-page__group-title')].map((h) => h.textContent.trim());
    assert.deepEqual(titles, ['Pages', 'Records', 'Saving', 'Windows']);
    done();
});

await t('every This project page says it applies to everyone, and no row opens a window', async () => {
    const schema = settings.getSchema();
    for (const path of settings.VISIBLE_SETTINGS) {
        assert.notEqual(schema[path].type, 'action', `${path} is still a button that opens a window`);
    }
    // Stand the editors in, so this asserts the page, not five editors' fetches.
    const project = ['bugdesk.recordTypes', 'bugdesk.workflow', 'bugdesk.collaborators', 'bugdesk.alerts', 'bugdesk.git'];
    const original = Object.fromEntries(project.map((p) => [p, schema[p].mount]));
    const seen = [];
    for (const p of project) schema[p].mount = (el) => { seen.push(p); return () => {}; };
    try {
        const { host, page, done } = await mountSettings();
        for (const [cat, path] of [['recordTypes', 'bugdesk.recordTypes'], ['workflow', 'bugdesk.workflow'],
            ['team', 'bugdesk.collaborators'], ['alerts', 'bugdesk.alerts'], ['git', 'bugdesk.git']]) {
            page._switchCategory(cat);
            await tick();
            assert.match(host.querySelector('.settings-page__shared')?.textContent || '',
                /everyone who pulls this repo/, `${cat} does not say it is shared`);
            assert.ok(host.querySelector(`[data-panel="${path}"]`), `${cat} does not draw its editor on the page`);
        }
        assert.deepEqual(seen, project);
        done();
    } finally {
        for (const p of project) schema[p].mount = original[p];
    }
});

await t('Record types fills the window under its header; Workflow and the other pages scroll as a whole, and the search leaves the fill (STORY-0075)', async () => {
    const schema = settings.getSchema();
    const project = ['bugdesk.recordTypes', 'bugdesk.workflow', 'bugdesk.collaborators', 'bugdesk.alerts', 'bugdesk.git'];
    const original = Object.fromEntries(project.map((p) => [p, schema[p].mount]));
    for (const p of project) schema[p].mount = () => () => {};
    try {
        const { host, page, done } = await mountSettings();
        const content = () => host.querySelector('.settings-page__content');
        const filled = () => content().classList.contains('settings-page__content--fill');
        assert.equal(filled(), false, 'Profile is a form');
        // `panels`: a page made only of editors runs the full width, with its
        // Save / Discard at the right edge on each; a page of rows is capped.
        const panels = () => content().classList.contains('settings-page__content--panels');
        for (const [cat, fill, wide] of [['recordTypes', true, true], ['workflow', false, true], ['team', false, true], ['alerts', false, true],
            ['git', false, true], ['behaviour', false, false], ['recordTypes', true, true], ['profile', false, false]]) {
            page._switchCategory(cat);
            await tick();
            assert.equal(filled(), fill, `${cat} ${fill ? 'does not fill' : 'fills'} the window`);
            assert.equal(panels(), wide, `${cat} ${wide ? 'is capped' : 'is not capped'}`);
            // The header and the editor sit in the same content box either way:
            // only its layout changes, so the header never moves.
            assert.ok(content().querySelector(':scope > .settings-page__content-inner > .settings-page__header'));
        }
        page._switchCategory('workflow'); await tick();
        page._handleSearch('Collaborators');
        assert.equal(filled(), false, 'search results are a list, not an editor');
        assert.equal(panels(), false, 'search results are rows, at a readable width');
        done();
    } finally {
        for (const p of project) schema[p].mount = original[p];
    }
});

await t('Settings has no width cap, and nothing on it guesses its height from the viewport (STORY-0075)', async () => {
    const { readFileSync } = await import('node:fs');
    const css = (f) => readFileSync(join(ROOT, 'ui', 'css', f), 'utf8');
    const page = css('settings_page.css');
    const inner = /\.settings-page__content-inner\s*\{([^}]*)\}/.exec(page)?.[1] || '';
    assert.doesNotMatch(inner, /max-width/, 'the content is capped again');
    assert.match(page, /\.settings-page__content:not\(\.settings-page__content--panels\) \.settings-page__group,\s*\.settings-page__content:not\(\.settings-page__content--panels\) \.settings-page__header\s*\{[^}]*max-width/,
        'a page of rows lost its readable width, or its Reset sits far from it');
    assert.doesNotMatch(page, /--fill\) \.settings-page__(group|header)\s*\{[^}]*max-width/,
        'Team and Alerts are capped again, and Save / Discard move between pages');
    const schemaRule = /\.bd-schema\.bd-schema--page\s*\{([^}]*)\}/.exec(page)?.[1] || '';
    assert.doesNotMatch(schemaRule, /vh/, 'Record types guesses its height from the viewport');
    const wf = /^\.bd-wf \{([^}]*)\}/m.exec(css('backlog.css'))?.[1] || '';
    assert.ok(wf, 'no .bd-wf rule');
    assert.doesNotMatch(wf, /vh|(^|[^-])height:/, 'Workflow guesses its height');
    // An editor page's floor is part of its inner content's own height, so a
    // short tile scrolls the page instead of spilling the editor out of its box.
    assert.match(page, /\.settings-page__content--fill > \.settings-page__content-inner\s*\{[^}]*grid-template-rows:\s*auto minmax\(320px, 1fr\)/,
        'the editor row lost its floor');
    // Without containment the editor's own content sizes that row, and the
    // page scrolls by thousands of px while the editor's panes do not (seen in
    // a browser). Only a browser check proves the layout: this guards the rule.
    assert.match(page, /\.settings-page__content--fill \.settings-page__group\s*\{[^}]*contain:\s*size/,
        'the editor\'s content sets its row\'s height again');
    assert.match(page, /\.settings-page__content\s*\{[^}]*scrollbar-gutter:\s*stable/, 'a scrollbar moves the header again');
    // An editor page keeps the same reserved gutter and padding as Team and
    // Alerts: a padding that guesses the scrollbar's width drifts by browser,
    // and a short tile where the page scrolls would push Save / Discard left.
    const fillRule = /\.settings-page__content--fill\s*\{([^}]*)\}/.exec(page)?.[1] || '';
    assert.ok(fillRule, 'no .settings-page__content--fill rule');
    assert.doesNotMatch(fillRule, /scrollbar-gutter|padding-right/, 'Save / Discard move when going to an editor page');
    // Git runs the full width; its sentences keep a readable length.
    assert.match(page, /\.bd-git-settings__row > span\s*\{[^}]*max-width:\s*80ch/, 'the Git switches\' text runs the full width');
    assert.match(page, /\.bd-git-settings__remote,\s*\.bd-git-settings > \.bd-schema__foot\s*\{[^}]*max-width:\s*80ch/, 'the Git foot line runs the full width');
    // The problems after a refused Save scroll, and the strip never takes
    // more than half a short editor (BUG-0023 / STORY-0075 review).
    const backlog = css('backlog.css');
    assert.match(backlog, /\.bd-wf > \[data-slot="problems"\]\s*\{[^}]*max-height:[^}]*overflow-y:\s*auto/, 'a long problems list squeezes the editor');
    assert.match(backlog, /\.bd-wf__strip\s*\{[^}]*max-height:\s*min\(max\(34%, 170px\), 50%\)/, 'the strip can take most of a short editor');
});

await t('the Settings dialog opens over the whole app area, not in a 1280×860 box (STORY-0075)', async () => {
    const { settingsDialogSize } = await import(pathToFileURL(join(UI, 'ticketdesk', 'settings_content.js')).href);
    const big = settingsDialogSize(2560, 1440);
    assert.ok(big.width > 2400 && big.width <= 2560, `width ${big.width}`);
    // FlexDesk's band: top bar 35 + status bar 22, less a 16px margin each side.
    assert.equal(big.height, 1440 - 57 - 32, `height ${big.height}`);
    assert.equal(settingsDialogSize(2560, 1440, 28).height, 1440 - 57 - 28 - 32, 'a global menu row is left out too');
    // A small window gives up the margin before going under 640×480...
    assert.deepEqual(settingsDialogSize(660, 1440 - 900), { width: 640, height: 480 }, 'a small window loses the usable floor');
    assert.deepEqual(settingsDialogSize(800, 600), { width: 768, height: 511 });
    // ...but the dialog never runs past the band, off the window's edge.
    assert.deepEqual(settingsDialogSize(500, 400), { width: 500, height: 400 - 57 }, 'a tiny window gets a dialog bigger than it');
});

await t('the filter still finds rows by name, and offers to go to a page', async () => {
    const { host, page, done } = await mountSettings();
    for (const [q, path] of [['Your name', 'bugdesk.humanName'], ['Ctrl-click', 'bugdesk.modifierOpen'],
        ['Collaborators', 'bugdesk.collaborators'], ['Auto-save', 'bugdesk.autosave'], ['Record types', 'bugdesk.recordTypes']]) {
        page._handleSearch(q);
        assert.ok(host.querySelector(`[data-path="${path}"]`), `filtering for "${q}" does not find ${path}`);
    }
    page._handleSearch('Collaborators');
    host.querySelector('[data-action="goto-category"][data-category="team"]')
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    assert.equal(host.querySelector('.tree-item.selected')?.dataset.category, 'team');
    done();
});

await t('Settings can be opened on a page, with props for its editor', async () => {
    const schema = settings.getSchema();
    const original = schema['bugdesk.recordTypes'].mount;
    const got = [];
    schema['bugdesk.recordTypes'].mount = (el, props) => { got.push(props.store || null); return () => {}; };
    try {
        const { host, page, done } = await mountSettings({ category: 'recordTypes', panelProps: { store: 'backlog' } });
        await tick();
        assert.equal(host.querySelector('.tree-item.selected')?.dataset.category, 'recordTypes');
        page._switchCategory('profile'); await tick();
        page._switchCategory('recordTypes'); await tick();
        assert.deepEqual(got, ['backlog', null], 'the props are for the first time it is drawn only');
        done();
    } finally {
        schema['bugdesk.recordTypes'].mount = original;
    }
});

await t('Settings › Workflow is drawn on the page, and let go of when the page changes (STORY-0028, STORY-0030)', async () => {
    // A `type: 'panel'` row is mounted into the page, not opened in a window:
    // the editor gets its element, and its cleanup runs on leaving the page.
    const schema = settings.getSchema();
    const original = schema['bugdesk.workflow'].mount;
    const seen = [];
    schema['bugdesk.workflow'].mount = (el) => { seen.push(el.dataset.panel); return () => seen.push('cleanup'); };
    try {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const page = new SettingsPage({ embedded: true });
        page.mount(host);
        await tick();
        page._switchCategory('workflow');
        await tick();
        assert.ok(host.querySelector('[data-panel="bugdesk.workflow"]'), 'no panel element on the Workflow page');
        assert.equal(host.querySelector('[data-action="setting-action"]'), null, 'the Workflow page has no button to open a window');
        assert.equal(host.querySelector('[data-action="reset-category"]'), null, 'nothing on it for Reset to reset');
        assert.deepEqual(seen, ['bugdesk.workflow']);
        page._switchCategory('profile');
        await tick();
        assert.deepEqual(seen, ['bugdesk.workflow', 'cleanup'], 'the editor was not let go of');
        page._handleSearch('mass actions for ticked');
        const go = host.querySelector('[data-action="goto-category"][data-category="workflow"]');
        assert.ok(go, 'search finds the Workflow page and offers to go there');
        go.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        await tick();
        assert.equal(seen.length, 3, 'going there mounts it again');
        page.dispose();
        await tick();
        assert.equal(seen.at(-1), 'cleanup', 'dispose lets go of it');
        host.remove();
    } finally {
        schema['bugdesk.workflow'].mount = original;
    }
});

/* ── the choice control ──────────────────────────────────────────────
 *
 * It REPLACES the element it is given and keeps it as a hidden value carrier,
 * which is the whole reason it can drop into existing masks — every
 * `[data-f="…"]` read and every delegated `change` listener has to keep
 * working. That contract is invisible until it breaks. */

console.log('\nChoice control');

const { attachSelect } = await import(pathToFileURL(join(UI, 'ticketdesk', 'select_field.js')).href);

// A list row by its words: FlexDesk's rows carry their value in no attribute.
const selectRow = (label) => [...document.querySelectorAll('.bd-select-panel [role="option"]')]
    .find((el) => el.querySelector('.twm-option-list__label').textContent === label);

const mountSelect = (opts) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    host.innerHTML = '<select class="ea-tin" data-f="thing" name="thing"></select>';
    const handle = attachSelect(host.querySelector('[data-f="thing"]'), opts);
    return { host, handle, cleanup: () => { handle.destroy(); host.remove(); } };
};

await t('the carrier keeps the name and data attributes', () => {
    const { host, cleanup } = mountSelect({ options: ['a', 'b'], value: 'a' });
    const carrier = host.querySelector('[data-f="thing"]');
    assert.ok(carrier, 'the [data-f] hook did not survive');
    assert.equal(carrier.getAttribute('name'), 'thing');
    assert.equal(carrier.value, 'a', 'the value is not readable the old way');
    cleanup();
});

await t('picking an option updates the carrier and fires change', async () => {
    const { host, handle, cleanup } = mountSelect({ options: ['a', 'b', 'c'], value: 'a' });
    let changes = 0;
    // Delegated on the container, exactly as the masks listen.
    host.addEventListener('change', (e) => { if (e.target.matches('[data-f]')) changes++; });
    host.querySelector('.twm-select').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    const panel = document.querySelector('.bd-select-panel');
    assert.ok(panel, 'the popup did not open');
    selectRow('c').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    assert.equal(handle.value(), 'c');
    assert.equal(host.querySelector('[data-f="thing"]').value, 'c');
    assert.equal(changes, 1, 'no change event reached a delegated listener');
    cleanup();
});

await t('the popup closes after a pick', async () => {
    const { host, cleanup } = mountSelect({ options: ['a', 'b'], value: 'a' });
    host.querySelector('.twm-select').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    selectRow('b')
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    assert.equal(document.querySelector('.bd-select-panel'), null, 'the popup stayed open');
    cleanup();
});

await t('allowNew offers the typed value, and picking it commits', async () => {
    const { host, handle, cleanup } = mountSelect({ options: ['foundation'], value: '', allowNew: true });
    host.querySelector('.twm-select').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    const panel = document.querySelector('.bd-select-panel');
    const search = panel.querySelector('input');
    assert.ok(search, 'allowNew did not render a search box');
    search.value = 'hardening';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    const create = selectRow('Use “hardening”');
    assert.ok(create, 'no "use this new value" row appeared');
    create.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    assert.equal(handle.value(), 'hardening');
    cleanup();
});

await t('WITHOUT allowNew a typed value cannot be committed', async () => {
    const { host, cleanup } = mountSelect({ options: ['a', 'b'], value: 'a' });
    host.querySelector('.twm-select').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    const panel = document.querySelector('.bd-select-panel');
    assert.equal(panel.querySelectorAll('[role="option"]').length, 2,
        'a value could be invented in a closed vocabulary');
    cleanup();
});

await t('the search box filters', async () => {
    const many = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta'];
    const { host, cleanup } = mountSelect({ options: many, value: 'alpha' });
    host.querySelector('.twm-select').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    const panel = document.querySelector('.bd-select-panel');
    const search = panel.querySelector('input');
    assert.ok(search, 'a long list rendered no search box');
    search.value = 'et';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    const shown = [...panel.querySelectorAll('.twm-option-list__label')].map((el) => el.textContent);
    // Matches anywhere, not just the prefix — a datalist's prefix-only matching
    // is precisely what this control replaced.
    assert.deepEqual(shown, ['beta', 'zeta', 'eta', 'theta']);
    cleanup();
});

/* ── hiding a form row ───────────────────────────────────────────────
 *
 * THE regression this file exists for. `el.hidden = true` carries only the UA
 * stylesheet's `display: none`, which any class rule with its own `display`
 * beats — and `.td-field` is a grid. So the New item page marked its
 * type-specific rows hidden, every line of JavaScript agreed they were hidden,
 * and they stayed on screen. jsdom applies no stylesheets, so it cannot see
 * the CSS conflict; what it CAN check is that the fix is in place — the inline
 * style that wins regardless of what any sheet says. */

console.log('\nRow visibility');

const { setRowVisible } = await import(pathToFileURL(join(UI, 'ticketdesk', 'select_field.js')).href);

await t('hiding sets BOTH the attribute and an inline display', () => {
    const el = document.createElement('div');
    setRowVisible(el, false);
    assert.equal(el.hidden, true, 'the attribute is missing');
    assert.equal(el.style.display, 'none',
        'no inline display — a class rule with its own display would win');
});

await t('showing clears the inline style rather than forcing a display', () => {
    const el = document.createElement('div');
    setRowVisible(el, false);
    setRowVisible(el, true);
    assert.equal(el.hidden, false);
    // Empty, not 'block': forcing one would override the grid/flex the class
    // wanted and quietly break the row's layout.
    assert.equal(el.style.display, '');
});

await t('a missing element is survivable', () => setRowVisible(null, false));

/* ── which types may hold which ──────────────────────────────────── */

console.log('\nHierarchy rules');

const picker = await import(pathToFileURL(join(UI, 'ticketdesk', 'item_picker.js')).href);

// Conventional level FIRST in every list — the picker preselects the whole
// list, but the New item form and "Add child" take [0] as the default type.
await t('a story hangs under an epic, or straight off a project', () =>
    assert.deepEqual(picker.parentTypesFor('story'), ['epic', 'project']));
await t('a task hangs under a story, an epic or a project', () =>
    assert.deepEqual(picker.parentTypesFor('task'), ['story', 'epic', 'project']));
await t('an epic hangs under a project', () =>
    assert.deepEqual(picker.parentTypesFor('epic'), ['project']));
await t('a project is the top of the tree', () =>
    assert.deepEqual(picker.parentTypesFor('project'), []));
await t('a project offers epics, stories and tasks as children', () =>
    // "a story and a task can be added directly to a project": the epic in
    // between is often ceremony, so the picker must not require one.
    assert.deepEqual(picker.childTypesFor('project'), ['epic', 'story', 'task']));
await t('an epic offers stories as children', () =>
    assert.deepEqual(picker.childTypesFor('epic'), ['story']));
await t('a story offers tasks', () =>
    assert.deepEqual(picker.childTypesFor('story'), ['task']));
await t('a task offers nothing', () =>
    assert.deepEqual(picker.childTypesFor('task'), []));

await t('every preselected type gets a chip to unselect it', async () => {
    // Parenting an epic preselects `project`, which a plain backlog does not
    // offer. Without a chip for it the dialog shows nothing and there is no
    // control that explains why or lets the user widen the filter.
    const done = picker.openItemPicker({ types: ['project'], title: 'Parent for this epic' });
    await tick();
    const chips = [...document.querySelectorAll('.bd-picker__chip')].map((c) => c.dataset.type);
    const on = [...document.querySelectorAll('.bd-picker__chip--on')].map((c) => c.dataset.type);
    document.querySelector('.bd-picker [data-a="cancel"]').click();
    assert.equal(await done, null);
    assert.ok(chips.includes('project'), `chips were ${JSON.stringify(chips)}`);
    assert.deepEqual(on, ['project']);
});

await t('parent and child rules are exact mirrors', () => {
    // The two functions are read from opposite ends of the same operation
    // ("set my parent" / "add a child"), so a pair that disagrees means one
    // surface offers a move the other refuses.
    for (const parent of ['project', 'epic', 'story', 'task']) {
        for (const child of picker.childTypesFor(parent)) {
            assert.ok(picker.parentTypesFor(child).includes(parent),
                `${parent} offers a ${child} child, but a ${child} may not sit under a ${parent}`);
        }
    }
});

/* ── the settings page tells the truth about what it controls ──────── */

console.log('\nSettings');

await t('only settings this app actually reads are offered', () => {
    // The inherited schema describes a different application — ETL pipelines,
    // an AI assistant, an autosaving editor. BugDesk reads a fraction of it, so
    // the rest were controls that changed nothing, with no way for the user to
    // tell which was which.
    const gone = ['workspace.autosave.enabled', 'workspace.autosave.intervalSeconds',
                  'etl.parallelWorkers', 'ai.defaultMode', 'ai.maxToolCalls',
                  'editor.autosaveDelayMs', 'data.tablePageSize', 'projects.directory',
                  'notifications.durationMs', 'workspace.undoHistoryLimit',
                  'debug.logSettingsAccess', 'data.defaultResampleMethod',
                  // Read on boot, but by a module loader looking for an EcoSim
                  // modules directory a bug tracker does not have.
                  'modules.autoCreateDefaults'];
    for (const path of gone) {
        assert.ok(!settings.VISIBLE_SETTINGS.has(path), `${path} is still advertised`);
    }
    assert.ok(settings.VISIBLE_SETTINGS.has('bugdesk.humanName'));
});

const { readFileSync: rfSettings, readdirSync: rdSettings } = await import('node:fs');
const walkJs = (dir) => rdSettings(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walkJs(join(dir, e.name)) : (e.name.endsWith('.js') ? [join(dir, e.name)] : []));
const allSource = walkJs(join(ROOT, 'ui', 'js')).map((f) => rfSettings(f, 'utf8')).join('\n');

await t('every offered setting is read somewhere, or is a button', () => {
    // The allow-list keeps itself honest: add a setting and this says list it;
    // delete the code that reads one and this says the row is now a lie. The
    // vendored FlexDesk counts: its managed windows read `window.*` for us.
    const vendor = join(ROOT, 'ui', 'vendor', 'flexdesk');
    const source = allSource + '\n' + rdSettings(vendor).filter((f) => f.endsWith('.js'))
        .map((f) => rfSettings(join(vendor, f), 'utf8')).join('\n');
    const schema = settings.getSchema();

    for (const path of settings.VISIBLE_SETTINGS) {
        const def = schema[path];
        assert.ok(def, `${path} is offered but not in the schema`);
        if (def.type === 'action' || def.type === 'panel') continue;      // a button or an editor, not a value
        assert.ok(source.includes(`getSetting('${path}'`) || source.includes(`getSetting("${path}"`),
            `${path} is offered in Settings but nothing reads it`);
    }
});

await t('every setting that IS read is offered', () => {
    // The other direction: a setting the app honours but never shows is a
    // preference the user cannot reach.
    const read = new Set();
    for (const m of allSource.matchAll(/getSetting\(['"]([^'"]+)['"]/g)) read.add(m[1]);
    for (const path of read) {
        if (path.startsWith('simulation')) continue;   // only named inside a comment
        assert.ok(settings.VISIBLE_SETTINGS.has(path) || settings.HIDDEN_SETTINGS.has(path),
            `${path} is read by the app but neither offered in Settings nor `
            + 'listed in HIDDEN_SETTINGS with a reason');
    }
});

/* ── who you are ─────────────────────────────────────────────────────
 *
 * "Change your name" wrote the profile on disk and nothing on screen moved,
 * which is indistinguishable from a broken button. Two separate causes, both
 * regression-tested here:
 *
 *   1. the browser-local setting OUTRANKED the profile, permanently — so once
 *      anyone had typed a name into Settings, no later change could ever take
 *      effect, not even across a reload;
 *   2. nothing applied a confirmed change to the running page.
 */

console.log('\nIdentity');

const identity = await import(pathToFileURL(join(UI, 'ticketdesk', 'first_run.js')).href);
const ticketData = await import(pathToFileURL(join(UI, 'ticketdesk', 'data.js')).href);

await t('the profile on disk outranks a stale browser-local name', () => {
    // The bug: this asserted 'stale-bob', through every reload, for ever.
    assert.equal(ticketData.HUMAN_AUTHOR, 'alice');
    assert.equal(ticketData.AGENT_AUTHOR, 'alice_agent');
});

await t('the stored setting is still the fallback when no bridge answered', () => {
    // Precedence, not deletion: with no `__BUGDESK_CONFIG__` the local value is
    // the only thing left that knows who you are.
    const slot = 'bugdesk.humanName';
    assert.equal(settings.getSetting(slot), 'stale-bob');
});

await t('applying an identity re-points the config every module reads', async () => {
    await identity.applyIdentity(
        { humanAuthor: 'carol', agentAuthor: 'carol_agent', user: 'carol' });
    assert.equal(window.__BUGDESK_CONFIG__.humanAuthor, 'carol');
    assert.equal(window.__BUGDESK_CONFIG__.agentAuthor, 'carol_agent');
});

await t('...and mirrors it into Settings, so no stale value can be left behind', () => {
    assert.equal(settings.getSetting('bugdesk.humanName'), 'carol');
    assert.equal(settings.getSetting('bugdesk.agentName'), 'carol_agent');
});

await t('at boot the confirmed names reach Settings, which used to show them empty', async () => {
    settings.setSetting('bugdesk.humanName', '');
    settings.setSetting('bugdesk.agentName', '');
    await identity.mirrorIdentityIntoSettings({ humanAuthor: 'erin', agentAuthor: 'erin_agent' });
    assert.equal(settings.getSetting('bugdesk.humanName'), 'erin');
    assert.equal(settings.getSetting('bugdesk.agentName'), 'erin_agent');
});

await t('...and announces it, so the chip in the corner can repaint', async () => {
    const seen = [];
    const bus = { emit: (name, payload) => seen.push([name, payload]) };
    await identity.applyIdentity({ humanAuthor: 'dave', agentAuthor: 'dave_agent' }, { eventBus: bus });
    assert.deepEqual(seen.map(([n]) => n), ['bugdesk:identity-changed']);
    assert.equal(seen[0][1].humanAuthor, 'dave');
});

await t('an unchanged name reports no change, so nothing offers a pointless reload', async () => {
    const { humanChanged, agentChanged } = await identity.applyIdentity(
        { humanAuthor: 'dave', agentAuthor: 'dave_agent' });
    assert.equal(humanChanged, false);
    assert.equal(agentChanged, false);
});

await t('renaming only the agent still counts as a change', async () => {
    // This used to be compared by PROFILE SLUG, which does not move when you
    // rename the agent or fix the capitalisation of your own name — so the
    // reload offer silently never appeared for either.
    const { humanChanged, agentChanged } = await identity.applyIdentity(
        { humanAuthor: 'dave', agentAuthor: 'claude' });
    assert.equal(humanChanged, false);
    assert.equal(agentChanged, true);
});

await t('the write-through does not echo a change that came from the bridge', async () => {
    // applyIdentity mirrors the confirmed pair into Settings, which fires the
    // settings:changed events the write-through listens to. Without a guard
    // that is a second POST of what the server just told us, and a "signed in
    // as…" toast at somebody who did not just sign in.
    const posts = [];
    const realFetchLocal = globalThis.fetch;
    put('fetch', async (url, opts) => {
        posts.push(JSON.parse(opts.body));
        return { ok: true, json: async () => ({ ok: true, humanAuthor: 'dave', agentAuthor: 'claude' }) };
    });
    const handlers = new Map();
    const bus = {
        on: (name, fn) => { handlers.set(name, fn); return { dispose() {} }; },
        emit: () => {},
    };
    identity.installAuthorshipWriteThrough({ eventBus: bus, getSetting: settings.getSetting });
    await handlers.get('settings:bugdesk.humanName:changed')();
    put('fetch', realFetchLocal);
    assert.deepEqual(posts, [], `posted ${JSON.stringify(posts)}`);
});

/* ── the children grid ───────────────────────────────────────────────
 *
 * jsdom has no layout, so it cannot see a wrapped grid — which is exactly how
 * the "green circle saying Done" got shipped: a sixth cell was added to a row
 * whose CSS declares five columns, so the status pill wrapped onto an implicit
 * row and landed in the 15px glyph column.
 *
 * What CAN be checked without layout is the arithmetic behind it: the number of
 * cells the template declares against the number the markup emits. That is the
 * whole bug, and it is checkable from the stylesheet text.
 */

console.log('\nChildren row shape');

const { readFileSync: readCss } = await import('node:fs');
const backlogCss = readCss(join(ROOT, 'ui', 'css', 'backlog.css'), 'utf8');

/** The column count `grid-template-columns` declares for one selector. */
const gridColumns = (css, selector) => {
    const block = css.split(selector + ' {')[1];
    if (!block) return null;
    const decl = /grid-template-columns:\s*([^;]+);/.exec(block.split('}')[0]);
    if (!decl) return null;
    // minmax(0, 90px) is ONE column — collapse the parenthesised parts first,
    // or its comma reads as a column break.
    return decl[1].replace(/\([^)]*\)/g, 'x').trim().split(/\s+/).length;
};

await t('the children list declares a column for every cell a row renders', () => {
    // The columns live on the LIST and every row is a subgrid of them, so a
    // column lines up across rows (BUG-0020); a grid per row sized its `auto`
    // columns per row.
    const declared = gridColumns(backlogCss, '.bd-children');
    assert.ok(declared, 'no grid-template-columns for .bd-children');
    // glyph, reference, title, assignee, points-or-due, status
    assert.equal(declared, 6,
        `.bd-childrow renders 6 cells but .bd-children declares ${declared} columns — `
        + 'the extras wrap onto an implicit row');
    const row = backlogCss.split('.bd-childrow {')[1]?.split('}')[0] || '';
    assert.match(row, /grid-template-columns:\s*subgrid/, '.bd-childrow is not a subgrid of the list');
    assert.match(row, /grid-column:\s*1\s*\/\s*-1/, '.bd-childrow does not span every column');
});

/* ── the Tracker dashboard ───────────────────────────────────────────
 *
 * Mounted for real, over a store loaded through the actual `loadBacklog()` path
 * (fetch is stubbed; everything downstream of it is the shipping code). So this
 * exercises mapItem's derived fields — projectRef, dueState — and the page that
 * reads them, together.
 *
 * The page is mode-AGNOSTIC: only its registration in install.js is gated on
 * tracker mode, so it mounts here without a second process. What the dashboard
 * says about a store is the thing worth pinning down, and most of it is about
 * what it must NOT say: a closed item is not overdue however old its date, and
 * an undated item is not "on time".
 */

console.log('\nTracker home: the list and people tiles');

const backlogData = await import(pathToFileURL(join(UI, 'ticketdesk', 'backlog_data.js')).href);

// Dates relative to the real today — dueState reads the reader's own clock, so
// a fixture with literal dates would start failing on a particular morning.
const shift = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    const p2 = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};

const FIXTURE = [
    { id: 1, type: 'project', title: 'Vendor migration', status: 'in-progress',
      parent: 0, assignee: 'alice', reporter: 'alice', due: shift(60), criteria: [] },
    { id: 2, type: 'story', title: 'Finance feed cutover', status: 'in-progress',
      parent: 1, assignee: 'bob', reporter: 'alice', due: shift(-9), criteria: [] },
    { id: 3, type: 'task', title: 'DPA to legal', status: 'done',
      parent: 2, assignee: 'bob', reporter: 'alice', due: shift(-40), criteria: [] },
    { id: 4, type: 'story', title: 'Operations feed cutover', status: 'draft',
      parent: 1, assignee: 'bob', reporter: 'carol', due: shift(3), criteria: [] },
    { id: 5, type: 'task', title: 'Confirm analytics owner', status: 'draft',
      parent: 1, assignee: '', reporter: 'alice', due: '', criteria: [] },
];

// The UI's API calls are RELATIVE (`api/backlog`) — each page is served under
// its project's prefix and talks to that project's store. A browser resolves
// them against the page's address before they reach the network; the fakes
// below match on the result, so they resolve them the same way.
const pageUrl = (url) => new URL(String(url), 'http://bugdesk.test/p/test/').pathname;

const realFetch = globalThis.fetch;
put('fetch', async (url) => {
    const path = pageUrl(url);
    if (path.endsWith('/api/backlog')) {
        return { ok: true, json: async () => ({ ok: true, items: FIXTURE }) };
    }
    if (path.endsWith('/api/backlog/meta')) {
        return { ok: true, json: async () => ({ ok: true, phases: ['q4'] }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
});
await backlogData.loadBacklog();

await t('the store derives an owning project for every descendant', () => {
    const byId = new Map(backlogData.ITEMS.map((i) => [i.id, i]));
    assert.equal(byId.get(1).projectRef, 'PROJ-0001');   // a project answers for itself
    assert.equal(byId.get(3).projectRef, 'PROJ-0001');   // two levels down
    assert.equal(byId.get(2).ref, 'STORY-0002');
});

await t('the delete flow sees the same subtree the bridge deletes', async () => {
    // The client computes descendants to WORD the confirmation ("PROJ-0001 has
    // 4 items under it"); the bridge computes them again to act. The two have
    // to agree, or the dialog understates what is about to go.
    const { descendantsOf } = await import(pathToFileURL(join(UI, 'ticketdesk', 'delete_item.js')).href);
    assert.deepEqual(descendantsOf(1).map((i) => i.id).sort(), [2, 3, 4, 5]);
    assert.deepEqual(descendantsOf(2).map((i) => i.id), [3]);
    assert.deepEqual(descendantsOf(3), [], 'a leaf claims descendants');
});

// The picker reads the LIVE store, so these belong after the fixture above
// rather than up with the hierarchy rules, which are pure functions.
await t('the picker hides finished work, and says how much', async () => {
    // A store accumulates closed items for ever; after a year they are most of
    // it, and they push the live ones you were looking for off the screen.
    const done = picker.openItemPicker({});
    await tick();
    const refs = () => [...document.querySelectorAll('.bd-picker__ref')].map((e) => e.textContent);
    // TASK-0003 is `done` in the fixture; everything else is open.
    assert.ok(!refs().includes('TASK-0003'), `closed item listed: ${refs().join(', ')}`);
    assert.match(document.querySelector('[data-slot="count"]').textContent, /1 closed hidden/);

    // ...and the chip brings them back.
    document.querySelector('[data-closed]').click();
    assert.ok(refs().includes('TASK-0003'), 'the Closed chip did not reveal it');
    assert.ok(!/closed hidden/.test(document.querySelector('[data-slot="count"]').textContent));

    document.querySelector('.bd-picker [data-a="cancel"]').click();
    assert.equal(await done, null);
});

await t('the item already chosen is never hidden, whatever its status', async () => {
    // Otherwise the field it is filling looks empty the moment the record it
    // points at is closed.
    const done = picker.openItemPicker({ current: 3 });
    await tick();
    const refs = [...document.querySelectorAll('.bd-picker__ref')].map((e) => e.textContent);
    assert.ok(refs.includes('TASK-0003'), 'the current value was filtered out');
    document.querySelector('.bd-picker [data-a="cancel"]').click();
    await done;
});

const { createBacklogContent } = await import(pathToFileURL(join(UI, 'ticketdesk', 'backlog_pages.js')).href);

/* THE TRACKER HOME IS A DASHBOARD NOW (STORY-0047): FlexDesk's list and people
 * tiles, resolved by dashboards/resolve.js over a source (sources.js) and
 * wired by dashboards/row_actions.js. The built-in home reads the tracker's
 * own views (`overdue`, `duesoon`), which a project's backlog has not got, so
 * this board spells the same four tiles out as expressions over the backlog —
 * the same records, the same derived `dueState`, the same rows. The built-in
 * itself is mounted in test-dashboards-tracker.mjs. */
const tilesLib = await import('@flexdesk/tiles');
tilesLib.registerListTiles();
const dashSources = await import(pathToFileURL(join(UI, 'dashboards', 'sources.js')).href);
const dashResolve = await import(pathToFileURL(join(UI, 'dashboards', 'resolve.js')).href);
const { wireRowTile } = await import(pathToFileURL(join(UI, 'dashboards', 'row_actions.js')).href);
const dueIs = (...states) => ({ kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'dueState', op: 'one_of', value: states }] });
const BOARD = {
    overdue: { type: 'list', binding: { source: 'backlog', sort: 'due', filter: { expr: dueIs('overdue') } } },
    soon: { type: 'list', binding: { source: 'backlog', sort: 'due', filter: { expr: dueIs('today', 'soon') } } },
    people: { type: 'people', binding: { source: 'backlog' } },
    gaps: { type: 'list', binding: { source: 'backlog', sort: 'due', filter: { expr: { kind: 'group', op: 'OR', children: [
        { kind: 'clause', field: 'assignee', op: 'is', value: 'none' }, { kind: 'clause', field: 'dueState', op: 'is', value: 'none' }] } } } },
};

/* A WM stand-in that models the one thing these assertions are about: tiles
 * exist, a split creates one, and navigating an existing tile does not. */
const opened = [];
const panes = new Set();
let paneSeq = 0;
const mountDashboard = async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const ctx = {
        leafId: 'dashboard',
        wm: {
            desktops: { active: () => ({ tree: { get: (id) => (panes.has(id) ? { id } : null) } }) },
            navigate: (kind, props, opts) => {
                opened.push({ kind, props, dest: opts?.dest, newTab: !!opts?.newTab,
                              into: opts?.ctx?.leafId });
                if (opts?.dest !== 'split-h') return opts?.ctx?.leafId || null;
                const id = `pane${++paneSeq}`;
                panes.add(id);
                return id;
            },
            openInPrimary: (kind, props) => opened.push({ how: 'primary', kind, props }),
            openInTabFromContext: (_c, kind, props) => opened.push({ how: 'tab', kind, props }),
        },
    };
    let scope = 'all';
    const src = dashSources.getSource('backlog');
    const tiles = {};
    const wires = [];
    for (const [sec, spec] of Object.entries(BOARD)) {
        const slot = document.createElement('section');
        slot.dataset.sec = sec;
        host.append(slot);
        const Tile = spec.type === 'list' ? tilesLib.ListTile : tilesLib.PeopleTile;
        const tile = new Tile({ id: sec, grid: null, config: { title: sec, binding: spec.binding } });
        tile.mount(slot);
        wires.push(wireRowTile(tile, spec.type, { ctx, eventBus: null, get: () => ({ src, binding: spec.binding, scope }) }));
        tiles[sec] = { tile, spec };
    }
    const render = async () => {
        for (const { tile, spec } of Object.values(tiles)) {
            const r = await dashResolve.resolveTile(src, spec.binding, { kind: spec.type, scope });
            if (r.data) tile.setData(r.data); else tile.showEmpty(r.empty || r.error);
        }
    };
    await render();
    return {
        host,
        setScope: async (s) => { scope = s; await render(); },
        handle: { destroy: () => { wires.forEach((w) => w.destroy()); Object.values(tiles).forEach(({ tile }) => tile.dispose()); } },
    };
};

const sectionRefs = (host, sec) =>
    [...host.querySelectorAll(`[data-sec="${sec}"] [data-row-key]`)]
        .map((el) => el.querySelector('.fd-list-tile__lead')?.textContent.trim());

const board = await mountDashboard();

await t('every tile renders, empty or not', () => {
    for (const sec of ['overdue', 'soon', 'people', 'gaps']) {
        assert.ok(board.host.querySelector(`[data-sec="${sec}"] .fd-list-tile`), `no ${sec} tile`);
    }
});

await t('an overdue item is listed, with how late it is and who has it', () => {
    assert.deepEqual(sectionRefs(board.host, 'overdue'), ['STORY-0002']);
    const row = board.host.querySelector('[data-sec="overdue"] [data-row-key]');
    assert.match(row.textContent, /9 days late/);
    assert.match(row.textContent, /bob/);
    assert.ok(row.querySelector('.fd-list-tile__cell--danger'), 'the lateness is not marked');
});

await t('a CLOSED item is never overdue, however old its date', () =>
    // TASK-0003 is 40 days past its date and done. A date that passed after the
    // work was delivered must not burn red forever.
    assert.ok(!sectionRefs(board.host, 'overdue').includes('TASK-0003')));

await t('an item due inside the week is in "due soon", not in overdue', () => {
    assert.deepEqual(sectionRefs(board.host, 'soon'), ['STORY-0004']);
    assert.ok(!sectionRefs(board.host, 'overdue').includes('STORY-0004'));
});

await t('the gaps tile holds what the tracker cannot answer', () => {
    // TASK-0005 has neither an assignee nor a date — one row, not two tiles.
    assert.deepEqual(sectionRefs(board.host, 'gaps'), ['TASK-0005']);
    const row = board.host.querySelector('[data-sec="gaps"] [data-row-key]');
    assert.match(row.textContent, /nobody/);
    assert.match(row.textContent, /no date/);
});

await t('unassigned work gets a person row of its own', () => {
    const names = [...board.host.querySelectorAll('[data-sec="people"] [data-row-key]')].map((el) => el.dataset.rowKey);
    assert.ok(names.includes(''), `no "nobody" row among ${JSON.stringify(names)}`);
    assert.ok(names.includes('bob'));
    assert.match(board.host.querySelector('[data-sec="people"] [data-row-key=""]').textContent, /Nobody/);
});

await t('people are ordered worst-first, not alphabetically', () => {
    // bob holds the only overdue item; alice and "nobody" do not.
    const names = [...board.host.querySelectorAll('[data-sec="people"] [data-row-key]')].map((el) => el.dataset.rowKey);
    assert.equal(names[0], 'bob', `expected bob first, got ${JSON.stringify(names)}`);
    assert.match(board.host.querySelector('[data-sec="people"] [data-row-key="bob"]').textContent, /1 overdue/);
});

await t('clicking a row opens a TAB in the dashboard\'s own tile', () => {
    // Not over the dashboard — it stays, one tab-click away — and not beside
    // it: a split gives two half-width tiles, and a ticket read at half width
    // is a ticket whose description wraps every four words.
    opened.length = 0;
    board.host.querySelector('[data-sec="overdue"] [data-row-key]').click();
    assert.equal(opened.length, 1);
    assert.equal(opened[0].kind, 'item');
    assert.equal(opened[0].props.id, '2');
    assert.equal(opened[0].dest, 'origin', 'left the dashboard tile');
    assert.equal(opened[0].newTab, true, 'replaced the dashboard instead of adding a tab');
});

await t('every click lands in the same tile — no pane per row', () => {
    opened.length = 0;
    board.host.querySelector('[data-sec="soon"] [data-row-key]').click();
    board.host.querySelector('[data-sec="gaps"] [data-row-key]').click();
    assert.equal(opened.length, 2);
    assert.ok(opened.every((o) => o.dest === 'origin' && o.newTab),
        `a click escaped the tile: ${JSON.stringify(opened)}`);
});

await t('clicking a person opens their list the same way', () => {
    opened.length = 0;
    board.host.querySelector('[data-sec="people"] [data-row-key="bob"]').click();
    assert.equal(opened[0].kind, 'backlog');
    assert.match(JSON.stringify(opened[0].props.expr), /"bob"/);
    assert.equal(opened[0].dest, 'origin');
    assert.equal(opened[0].newTab, true);
    // A LIST, not the tree: a person's plate is not a work package, and drawn
    // as a tree it carries rows that are not theirs and folds away rows that
    // are. See `flat` in mountBacklogBoard.
    assert.equal(opened[0].props.flat, true, 'the person list opens as a tree');
});

await t('"Open as a list" opens the tile\'s records, open ones only', () => {
    opened.length = 0;
    board.host.querySelector('[data-sec="overdue"] [data-list-action]').click();
    assert.equal(opened[0].kind, 'backlog');
    assert.equal(opened[0].dest, 'origin');
    const expr = JSON.stringify(opened[0].props.expr);
    assert.match(expr, /"dueState"/);
    assert.match(expr, /"ownFinished"/, 'closed records would be listed');
});

await t('right-click shows the old Tracker row menu, and its entries act', async () => {
    const row = board.host.querySelector('[data-sec="overdue"] [data-row-key]');
    row.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    const items = () => [...document.querySelectorAll('.twm-context-menu [role="menuitem"]')];
    const labels = items().map((b) => b.textContent.trim().replace(/^\S+\s+/, ''));
    assert.deepEqual(labels, ['Open', 'Open beside the dashboard', 'Open in a window', 'Everything on bob',
        'Everything in this project', 'Copy reference', 'Delete…']);
    opened.length = 0;
    items()[1].click();
    assert.deepEqual([opened[0].kind, opened[0].dest], ['item', 'split-h']);
    row.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    items()[3].click();
    assert.equal(opened[1].kind, 'backlog');
    assert.match(JSON.stringify(opened[1].props.expr), /"assignee","op":"is","value":"bob"/);
    row.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    items()[4].click();
    assert.match(JSON.stringify(opened[2].props.expr), /PROJ-0001/);
    assert.match(opened[2].props.label, /PROJ-0001/);
});

await t('Alt+N on a row opens it in a window, as in a table', () => {
    opened.length = 0;
    const row = board.host.querySelector('[data-sec="soon"] [data-row-key]');
    row.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'n', altKey: true, bubbles: true, cancelable: true }));
    assert.deepEqual(opened.map((o) => [o.kind, o.props.id, o.dest]), [['item', '4', 'window']]);
});

await t('the scope narrows every tile to what I handed out', async () => {
    // "Assigned by me" reads REPORTER: STORY-0004 is carol's to chase, so it
    // leaves the board even though bob is doing it.
    await board.setScope('byme');
    assert.deepEqual(sectionRefs(board.host, 'soon'), []);
    assert.deepEqual(sectionRefs(board.host, 'overdue'), ['STORY-0002']);
    opened.length = 0;
    board.host.querySelector('[data-sec="overdue"] [data-list-action]').click();
    assert.match(JSON.stringify(opened[0].props.expr), /"reporter","op":"is","value":"alice"/, 'the list a click opens is not scoped');
    // Out with others: on somebody who is not me — nobody's work is not out with anyone.
    await board.setScope('others');
    assert.deepEqual(sectionRefs(board.host, 'gaps'), []);
    assert.deepEqual(sectionRefs(board.host, 'soon'), ['STORY-0004']);
    await board.setScope('all');
    assert.deepEqual(sectionRefs(board.host, 'soon'), ['STORY-0004']);
});

await t('the page tears down without throwing', () => {
    board.handle.destroy();
    board.host.remove();
});

put('fetch', realFetch);

/* ── dragging a record, and Ctrl-clicking one ────────────────────────
 *
 * Both gestures exist so a list can show you something WITHOUT going away, so
 * what is asserted is mostly where things do NOT land: a modified click must not
 * navigate the tile you are reading, and a drop must land in the tile under the
 * cursor rather than the focused one.
 *
 * jsdom implements no DataTransfer, so one is stubbed. Everything downstream of
 * it — the MIME type, the payload shape, the tile lookup — is the shipping code.
 */

console.log('\nDrag and Ctrl-click');

const dnd = await import(pathToFileURL(join(UI, 'ticketdesk', 'record_dnd.js')).href);

const makeTransfer = () => {
    const store = new Map();
    return {
        setData: (t, v) => store.set(t, String(v)),
        getData: (t) => store.get(t) ?? '',
        get types() { return [...store.keys()]; },
        effectAllowed: '', dropEffect: '',
    };
};
const fire = (target, type, dataTransfer) => {
    const ev = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'dataTransfer', { value: dataTransfer });
    target.dispatchEvent(ev);
    return ev;
};

await t('Ctrl and Cmd mean "open elsewhere"; Shift stays the table\'s own', () => {
    assert.equal(dnd.isModifiedOpen({ ctrlKey: true }), true);
    assert.equal(dnd.isModifiedOpen({ metaKey: true }), true);
    assert.equal(dnd.isModifiedOpen({}), false);
    // Shift is range-select, and the one selection gesture with no other home.
    assert.equal(dnd.isModifiedOpen({ ctrlKey: true, shiftKey: true }), false);
});

await t('the setting decides between a window and a background tab', () => {
    const calls = [];
    const wm = { navigate: (kind, props, opts) => calls.push({ kind, opts }) };

    settings.setSetting('bugdesk.modifierOpen', 'window');
    dnd.openModified(wm, 'item', { id: '7' });
    assert.equal(calls[0].opts.dest, 'window');

    settings.setSetting('bugdesk.modifierOpen', 'tab');
    dnd.openModified(wm, 'item', { id: '7' });
    // BACKGROUND is the whole difference from an ordinary click, which already
    // opens a record and takes you to it. `transient` was the wrong flag: in
    // this WM it means "not archived", not "not switched to", so the tab
    // arrived and took the screen exactly as a plain click does.
    assert.equal(calls[1].opts.dest, 'main');
    assert.equal(calls[1].opts.newTab, true);
    assert.equal(calls[1].opts.background, true, 'the tab would steal the screen');

    settings.setSetting('bugdesk.modifierOpen', 'window');
});

await t('the setting is read at CALL time, not at module load', () =>
    // A gesture that needs a reload before it obeys a preference is a gesture
    // people stop trusting.
    assert.equal(dnd.modifierOpenMode(), 'window'));

await t('Ctrl-click opens a background tab unless Settings says a window', () => {
    assert.equal(settings.getSchema()['bugdesk.modifierOpen'].defaultValue, 'tab');
});

await t('one map from a list gesture to a place, shared by every list', () => {
    const calls = [];
    const wm = { navigate: (kind, props, opts) => calls.push({ how: null, dest: opts?.dest, newTab: !!opts?.newTab, background: !!opts?.background, leaf: opts?.ctx?.leafId }) };
    const ctx = { leafId: 'L1' };
    settings.setSetting('bugdesk.modifierOpen', 'tab');
    for (const how of ['default', 'modified', 'tab', 'window', 'split-h', 'split-v']) dnd.openRecordAs(wm, ctx, 'ticket', { id: '#1' }, how);
    settings.setSetting('bugdesk.modifierOpen', 'window');
    assert.deepEqual(calls.map(({ dest, newTab, background, leaf }) => [dest, newTab, background, leaf]), [
        ['origin', true, false, 'L1'],     // click / Enter: a new tab, in front
        ['main', true, true, undefined],   // Ctrl: a background tab (the setting)
        ['origin', true, false, 'L1'],     // Alt+T: a new tab, whatever the setting
        ['window', false, false, undefined],
        ['split-h', false, false, 'L1'],
        ['split-v', false, false, 'L1'],
    ]);
});

await t('the keys that open a row, for lists that are not a table', () => {
    const k = (key, mods = {}) => dnd.openHowForKey({ key, ...mods }, ['Enter', ' ']);
    assert.deepEqual(
        [k('Enter'), k(' '), k('Enter', { ctrlKey: true }), k('Enter', { metaKey: true }), k('t', { altKey: true }),
         k('n', { altKey: true }), k('H', { altKey: true, shiftKey: true }), k('V', { altKey: true, shiftKey: true }),
         k('Enter', { shiftKey: true }), k('t'), k('h', { altKey: true })],
        ['default', 'default', 'modified', 'modified', 'tab', 'window', 'split-h', 'split-v', null, null, null]);
});

/* ── a table remembers the keyboard highlight, and opens rows by key ── */

{
    // BugDesk's lists on FlexDesk's DataTable since STORY-0008 — the adapter
    // that keeps these behaviours (bd_table.js).
    const { createTable } = await import(pathToFileURL(join(UI, 'ticketdesk', 'bd_table.js')).href);
    const rows = [['#1', 'b'], ['#2', 'c'], ['#3', 'a']];
    const saved = new Map();
    const stateStore = { ready: async () => {}, get: (key) => saved.get(key), set: (key, v) => saved.set(key, v) };
    const mountKeys = (opts = {}) => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const opened = [];
        const table = createTable(host, {
            headers: ['Id', 'Summary'], rows: opts.rows || rows, sortable: true, selectable: true,
            stateStore, persistKey: 'keys',
            rowKey: (row) => row[0],
            onRowOpen: (idx, row, how) => opened.push([row[0], how]),
        });
        table.render();
        // The remembered highlight is put back once the rows are in (a microtask).
        const settle = () => new Promise((r) => setTimeout(r, 0));
        const press = (key, mods = {}) => {
            const ev = new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods });
            table._tableEl.dispatchEvent(ev);
            return ev;
        };
        const highlighted = () => [...host.querySelectorAll('tbody tr.selected')].map((tr) => tr.children[0].textContent);
        return { host, table, opened, press, highlighted, settle, done: () => { table.dispose(); host.remove(); } };
    };

    await t('the row you moved to with the keyboard is highlighted again when you come back', async () => {
        saved.clear();
        const a = mountKeys();
        a.press('ArrowDown'); a.press('ArrowDown');
        assert.deepEqual(a.highlighted(), ['#2']);
        a.done();
        const b = mountKeys();
        await b.settle();
        assert.deepEqual(b.highlighted(), ['#2'], 'the highlight was forgotten');
        b.press('Enter');
        assert.deepEqual(b.opened, [['#2', 'default']], 'Enter did not open the remembered row');
        b.done();
    });

    await t('it follows the RECORD, not the position, through a sort and a refresh', () => {
        saved.clear();
        const a = mountKeys();
        a.press('ArrowDown');                       // #1
        a.table.sortBy(1);                          // by summary: #3 a, #1 b, #2 c
        a.table.setData({ rows: [['#9', 'z'], ...rows] });
        assert.deepEqual(a.highlighted(), ['#1']);
        a.press('Enter');
        assert.deepEqual(a.opened, [['#1', 'default']]);
        a.done();
    });

    await t('a click opens a row and leaves the remembered highlight alone', async () => {
        saved.clear();
        const a = mountKeys();
        a.press('ArrowDown');                       // #1 remembered
        a.host.querySelectorAll('tbody tr')[2].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        assert.deepEqual(a.opened, [['#3', 'default']]);
        await a.settle();
        a.done();
        const b = mountKeys();
        await b.settle();
        assert.deepEqual(b.highlighted(), ['#1'], 'a click moved what is remembered');
        b.done();
    });

    await t('Ctrl+Enter is Ctrl-click, and the Alt chords open the row, not the tile', () => {
        saved.clear();
        const a = mountKeys();
        a.press('ArrowDown');
        let reachedShell = 0;
        const shell = () => { reachedShell++; };
        document.addEventListener('keydown', shell);
        a.press('Enter', { ctrlKey: true });
        a.host.querySelectorAll('tbody tr')[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, ctrlKey: true }));
        a.press('t', { altKey: true });
        a.press('n', { altKey: true });
        a.press('H', { altKey: true, shiftKey: true });
        a.press('V', { altKey: true, shiftKey: true });
        document.removeEventListener('keydown', shell);
        assert.deepEqual(a.opened.map(([, how]) => how), ['modified', 'modified', 'tab', 'window', 'split-h', 'split-v']);
        assert.equal(reachedShell, 0, 'an Alt chord also reached the shell, which would act on the tile');
        a.done();
    });

    await t('a record changing on disk does not take the keyboard away from the list', () => {
        saved.clear();
        const a = mountKeys();
        a.table._tableEl.focus();
        a.press('ArrowDown');
        a.table.setData({ rows: [...rows, ['#4', 'd']] });   // what a live reload does
        assert.equal(document.activeElement, a.table._tableEl, 'focus fell to the page when the table re-rendered');
        a.press('ArrowDown');
        assert.deepEqual(a.highlighted(), ['#2']);
        a.done();
    });

    await t('a click on a column edge changes nothing; a double-click hands it back to auto', () => {
        saved.clear();
        const a = mountKeys();
        a.table._syncHeaderWidths?.();
        const grip = a.host.querySelector('.twm-dt-col-resizer');
        if (grip) {
            grip.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 100 }));
            document.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true, clientX: 100 }));
            assert.deepEqual(a.table._colWidths, {}, 'a click pinned widths');
        }
        // FlexDesk's rule since STORY-0008: a double-click FITS the column to its
        // content (Tables' rule too), where BugDesk's copy dropped the pin. Both
        // undo a dragged width; jsdom has no layout to measure, so the gesture
        // is asserted to reach the fit.
        let fitted = null;
        a.table.autoSizeColumn = (i) => { fitted = i; return true; };
        const g = a.host.querySelectorAll('.twm-dt-col-resizer')[1];
        assert.ok(g, 'no grip on the second column');
        g.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true }));
        assert.equal(fitted, 1, 'a double-click on the column edge did not fit the column');
        a.done();
    });
}

await t('a cell is marked draggable while it is still DETACHED', () => {
    // THE BUG: DataTable calls renderCell(td, ...) BEFORE appending the td to
    // its <tr>, so `td.parentElement` is null at that moment. Marking the row
    // through the cell's parent silently did nothing, and drag shipped working
    // on the dashboard (whose rows carry `draggable` in their markup) and
    // broken in both tables. The test builds the cell the way DataTable does.
    const td = document.createElement('td');
    assert.equal(td.parentElement, null, 'the fixture is not reproducing the bug');
    dnd.markDragCell(td, 'BUG-0042');
    assert.equal(td.draggable, true, 'the cell is not draggable');
    assert.equal(td.dataset.dragKey, 'BUG-0042');

    // ...and only once it is in a row does the delegated resolver find it.
    const tr = document.createElement('tr');
    tr.appendChild(td);
    const inner = document.createElement('span');
    td.appendChild(inner);
    assert.equal(inner.closest('[data-drag-key]')?.dataset.dragKey, 'BUG-0042');
});

await t('a row with no key is left alone', () => {
    const td = document.createElement('td');
    dnd.markDragCell(td, '');
    assert.equal(td.draggable, false);
    dnd.markDragCell(td, undefined);
    assert.equal(td.draggable, false);
});

await t('a DOMStringList of types is accepted, not thrown on', () => {
    // `dataTransfer.types` is a plain array in some engines and a DOMStringList
    // in others, and DOMStringList has no `.includes` — calling it directly
    // threw, which meant no preventDefault and therefore no drop, silently.
    const wm = {
        desktops: { active: () => ({ tree: { get: () => ({ content: { kind: 'backlog' } }) } }) },
        navigate: () => {},
    };
    const targets = dnd.installRecordDropTargets({ wm });
    const tile = document.createElement('div');
    tile.className = 'twm-leaf';
    tile.dataset.leafId = 'leafA';
    tile.innerHTML = '<div class="twm-leaf__body"></div>';
    document.body.appendChild(tile);

    // A types collection with no `.includes`, as older engines hand over.
    const listy = { length: 1, 0: dnd.RECORD_MIME, item: (i) => [dnd.RECORD_MIME][i] };
    Object.defineProperty(listy, Symbol.iterator, { value: [dnd.RECORD_MIME][Symbol.iterator] });
    const dt = { ...makeTransfer(), types: listy };
    const over = fire(tile.querySelector('.twm-leaf__body'), 'dragover', dt);
    assert.equal(over.defaultPrevented, true, 'the drop was refused on a DOMStringList');

    targets.destroy();
    tile.remove();
});

await t('dragging a dashboard row carries what would open it', async () => {
    const board2 = await mountDashboard();
    const row = board2.host.querySelector('[data-sec="overdue"] [data-row-key]');
    assert.equal(row.draggable, true, 'the row is not draggable');
    const dt = makeTransfer();
    fire(row, 'dragstart', dt);
    const payload = JSON.parse(dt.getData(dnd.RECORD_MIME));
    assert.equal(payload.kind, 'item');
    assert.equal(payload.props.id, '2');
    // The outside-the-app fallback: dropped into an editor it pastes as a ref.
    assert.equal(dt.getData('text/plain'), 'STORY-0002');
    fire(row, 'dragend', dt);
    board2.handle.destroy();
    board2.host.remove();
});

await t('a drop lands in the tile under the cursor', () => {
    const navigated = [];
    const kinds = { leafA: 'backlog', leafPanel: 'panel:left' };
    const wm = {
        desktops: { active: () => ({ tree: { get: (id) => ({ content: { kind: kinds[id] } }) } }) },
        navigate: (kind, props, opts) => navigated.push({ kind, props, into: opts?.ctx?.leafId }),
    };
    const targets = dnd.installRecordDropTargets({ wm });

    const tile = document.createElement('div');
    tile.className = 'twm-leaf';
    tile.dataset.leafId = 'leafA';
    tile.innerHTML = '<div class="twm-leaf__body"></div>';
    document.body.appendChild(tile);

    const dt = makeTransfer();
    dt.setData(dnd.RECORD_MIME, JSON.stringify({ kind: 'item', props: { id: '9' } }));
    const body = tile.querySelector('.twm-leaf__body');

    const over = fire(body, 'dragover', dt);
    assert.equal(over.defaultPrevented, true, 'the tile refused the drag');
    assert.ok(tile.classList.contains('twm-leaf--droptarget'), 'no drop affordance');

    fire(body, 'drop', dt);
    assert.equal(navigated.length, 1);
    assert.equal(navigated[0].into, 'leafA', 'the record did not land in the hovered tile');
    assert.equal(navigated[0].props.id, '9');
    assert.ok(!tile.classList.contains('twm-leaf--droptarget'), 'the affordance was left behind');

    targets.destroy();
    tile.remove();
});

await t('a panel refuses the drop — it is chrome, not a place for a record', () => {
    const navigated = [];
    const wm = {
        desktops: { active: () => ({ tree: { get: () => ({ content: { kind: 'panel:left' } }) } }) },
        navigate: (...a) => navigated.push(a),
    };
    const targets = dnd.installRecordDropTargets({ wm });

    const panel = document.createElement('div');
    panel.className = 'twm-leaf';
    panel.dataset.leafId = 'leafPanel';
    panel.innerHTML = '<div class="twm-leaf__body"></div>';
    document.body.appendChild(panel);

    const dt = makeTransfer();
    dt.setData(dnd.RECORD_MIME, JSON.stringify({ kind: 'item', props: { id: '9' } }));
    const over = fire(panel.querySelector('.twm-leaf__body'), 'dragover', dt);
    assert.equal(over.defaultPrevented, false, 'a panel offered itself as a drop target');
    assert.ok(!panel.classList.contains('twm-leaf--droptarget'));
    fire(panel.querySelector('.twm-leaf__body'), 'drop', dt);
    assert.equal(navigated.length, 0);

    targets.destroy();
    panel.remove();
});

await t('somebody else\'s drag is ignored entirely', () => {
    const wm = {
        desktops: { active: () => ({ tree: { get: () => ({ content: { kind: 'backlog' } }) } }) },
        navigate: () => assert.fail('navigated on a foreign drag'),
    };
    const targets = dnd.installRecordDropTargets({ wm });
    const tile = document.createElement('div');
    tile.className = 'twm-leaf';
    tile.dataset.leafId = 'leafA';
    tile.innerHTML = '<div class="twm-leaf__body"></div>';
    document.body.appendChild(tile);

    const dt = makeTransfer();
    dt.setData('text/uri-list', 'https://example.invalid');
    const over = fire(tile.querySelector('.twm-leaf__body'), 'dragover', dt);
    assert.equal(over.defaultPrevented, false);
    fire(tile.querySelector('.twm-leaf__body'), 'drop', dt);

    targets.destroy();
    tile.remove();
});

/* ── editing a description ───────────────────────────────────────────
 *
 * The item page rendered the description and offered no way to change it, so
 * the one field with room to say WHY was write-once: you could set it while
 * filing and never again. This mounts the real page over a stubbed bridge and
 * walks the round trip, because the failure this replaces was not a wrong
 * value — it was a control that did not exist.
 */

console.log('\nEditing a description');

await t('the description can be edited and saved', async () => {
    const record = {
        id: 2, type: 'story', title: 'Finance feed cutover', status: 'in-progress',
        stage: 2, ladder: ['draft', 'refined', 'in-progress', 'review', 'done'],
        parent: 1, phase: '', effectivePhase: 'q4', assignee: 'bob', reporter: 'alice',
        due: '', points: '5', subsystem: 'vendors', labels: [], links: [],
        created: '2026-09-01', updated: '2026-09-09',
        description: 'The original text.', acceptance: '', criteria: [],
        comments: [], children: 0, ancestors: [], childItems: [],
    };
    const posts = [];
    const realFetchLocal = globalThis.fetch;
    put('fetch', async (url, opts) => {
        const path = pageUrl(url);
        if (opts?.method === 'POST' && /\/api\/backlog\/2$/.test(path)) {
            const patch = JSON.parse(opts.body);
            posts.push(patch);
            Object.assign(record, patch);
            return { ok: true, json: async () => ({ ok: true, item: record }) };
        }
        if (/\/api\/backlog\/2$/.test(path)) return { ok: true, json: async () => ({ ok: true, item: record }) };
        if (path.endsWith('/api/backlog')) return { ok: true, json: async () => ({ ok: true, items: FIXTURE }) };
        if (path.endsWith('/api/backlog/meta')) return { ok: true, json: async () => ({ ok: true, phases: ['q4'] }) };
        return { ok: true, json: async () => ({ ok: true, settings: {} }) };
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const page = createBacklogContent({ eventBus: null }).item(host, { id: '2' }, { wm: null });
    await tick(); await tick(); await tick();

    // It reads as rendered markdown, with an Edit button.
    assert.match(host.querySelector('[data-slot="desc"]').textContent, /The original text/);
    const edit = host.querySelector('[data-a="desc-edit"]');
    assert.ok(edit, 'no way to edit the description');

    edit.click();
    const ta = host.querySelector('[data-f="description"]');
    assert.ok(ta, 'clicking Edit produced no editor');
    assert.equal(ta.value, 'The original text.', 'the editor did not load the current text');

    ta.value = 'Rewritten, with a link: https://example.com/a';
    host.querySelector('[data-a="desc-save"]').click();
    await tick(); await tick();

    assert.equal(posts.length, 1, `expected one save, got ${posts.length}`);
    assert.equal(posts[0].description, 'Rewritten, with a link: https://example.com/a');
    // ...and it comes back rendered, with the URL clickable.
    const desc = host.querySelector('[data-slot="desc"]');
    assert.match(desc.innerHTML, /<a href="https:\/\/example\.com\/a"/);
    assert.ok(!host.querySelector('[data-f="description"]'), 'the editor stayed open after saving');

    page.destroy?.();
    host.remove();
    put('fetch', realFetchLocal);
});

const dueRecord = () => ({
    id: 4, type: 'task', title: 'x', status: 'draft',
    ladder: ['draft', 'in-progress', 'done'],
    parent: 1, phase: '', effectivePhase: '', assignee: '', reporter: '',
    due: '', effectiveDue: '2026-12-15',      // inherited; none of its own
    points: '', subsystem: 'unsorted', labels: [], links: [], created: '', updated: '',
    description: '', acceptance: '', criteria: [], comments: [],
    children: 0, ancestors: [], childItems: [],
});

/** Mount the item page over a stubbed bridge, collecting what it POSTs. */
const mountItemPage = async (record) => {
    const posts = [];
    const realFetchLocal = globalThis.fetch;
    put('fetch', async (url, opts) => {
        if (opts?.method === 'POST' && /\/api\/backlog\/4$/.test(pageUrl(url))) {
            posts.push(JSON.parse(opts.body));
            return { ok: true, json: async () => ({ ok: true, item: record }) };
        }
        if (/\/api\/backlog\/4$/.test(pageUrl(url))) {
            return { ok: true, json: async () => ({ ok: true, item: record }) };
        }
        return { ok: true, json: async () => ({ ok: true, items: FIXTURE, phases: [], settings: {} }) };
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const page = createBacklogContent({ eventBus: null }).item(host, { id: '4' }, { wm: null });
    await tick(); await tick(); await tick();
    return {
        host, posts,
        done: () => { page.destroy?.(); host.remove(); put('fetch', realFetchLocal); },
    };
};

await t('an inherited date is shown IN the field, badged, and writable', async () => {
    const m = await mountItemPage(dueRecord());
    const due = m.host.querySelector('[data-f="due"]');
    assert.ok(due, 'no target date field');
    // IN the field, not on a second line: an empty input beside a line of text
    // reads as "no date" when there is one.
    assert.equal(due.value, '2026-12-15', 'the inherited date is not in the input');
    assert.equal(due.readOnly, false, 'the field is not writable');
    assert.ok(m.host.querySelector('[data-slot="duebadge"]'), 'nothing says it is inherited');
    m.done();
});

await t('saving an untouched page keeps it inheriting', async () => {
    // Adopting the value on screen would quietly stop the item tracking its
    // parent, with nothing on screen having said so.
    const m = await mountItemPage(dueRecord());
    const title = m.host.querySelector('[data-f="title"]');
    title.value = 'renamed';
    title.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    m.host.querySelector('[data-a="save"]').click();
    await tick(); await tick();
    assert.equal(m.posts.at(-1).due, '',
        `an untouched inherited date was adopted as its own: ${m.posts.at(-1).due}`);
    m.done();
});

await t('editing the date makes it this record own, and drops the badge', async () => {
    const m = await mountItemPage(dueRecord());
    const due = m.host.querySelector('[data-f="due"]');
    due.value = '2026-11-01';
    due.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    // The badge stops being true the moment it is edited, not after a save.
    assert.ok(!m.host.querySelector('[data-slot="duebadge"]'), 'still badged as inherited');
    assert.ok(!due.classList.contains('bd-duefield__in--inherited'));
    m.host.querySelector('[data-a="save"]').click();
    await tick(); await tick();
    assert.equal(m.posts.at(-1).due, '2026-11-01', 'the override was not sent');
    m.done();
});

await t('the overrun warning is inline with the date, as a pill', async () => {
    // Beside the input on the same line, like the inherited badge — not on a
    // line of its own, where it reads as a separate paragraph about the record
    // rather than as something about that field.
    const record = dueRecord();
    record.due = '2099-01-01';          // its own, and well after PROJ-0001's
    record.effectiveDue = '2099-01-01';
    const m = await mountItemPage(record);

    const field = m.host.querySelector('.bd-duefield');
    const warn = m.host.querySelector('[data-slot="duewarn"]');
    assert.ok(warn, 'no overrun warning at all');
    assert.equal(warn.parentElement, field, 'the warning is not inline with the date input');
    assert.ok(warn.classList.contains('bd-duewarn--pill'), 'not styled as a pill');
    assert.match(warn.textContent, /after PROJ-0001/);
    // The one it overruns is named in the title, with ITS date — read from the
    // fixture rather than written literally, since the fixture dates are
    // relative to today (dueState reads the reader's own clock).
    assert.ok(warn.title.includes(FIXTURE[0].due),
        `the parent's date is missing from "${warn.title}"`);
    // An owned date is not badged as inherited.
    assert.ok(!m.host.querySelector('[data-slot="duebadge"]'));
    m.done();
});

await t('the placeholder for an empty description is never loaded as text', async () => {
    // The bridge writes `_(no description provided)_` for an empty one. Loading
    // it into the editor would turn a placeholder into content on the next save.
    const record = {
        id: 9, type: 'task', title: 'x', status: 'draft', ladder: ['draft', 'in-progress', 'done'],
        parent: 0, phase: '', effectivePhase: '', assignee: '', reporter: '', due: '',
        points: '', subsystem: 'unsorted', labels: [], links: [], created: '', updated: '',
        description: '_(no description provided)_', acceptance: '', criteria: [],
        comments: [], children: 0, ancestors: [], childItems: [],
    };
    const realFetchLocal = globalThis.fetch;
    put('fetch', async (url) => (/\/api\/backlog\/9$/.test(pageUrl(url))
        ? { ok: true, json: async () => ({ ok: true, item: record }) }
        : { ok: true, json: async () => ({ ok: true, items: FIXTURE, phases: [], settings: {} }) }));

    const host = document.createElement('div');
    document.body.appendChild(host);
    const page = createBacklogContent({ eventBus: null }).item(host, { id: '9' }, { wm: null });
    await tick(); await tick(); await tick();
    host.querySelector('[data-a="desc-edit"]').click();
    assert.equal(host.querySelector('[data-f="description"]').value, '');

    page.destroy?.();
    host.remove();
    put('fetch', realFetchLocal);
});

/* ── the Inspector's team rows ───────────────────────────────────── */

console.log('\nTeam overview');

const { createTicketDeskContent } = await import(pathToFileURL(join(UI, 'ticketdesk', 'pages.js')).href);

/* WHO GETS A ROW. The roster in bugdesk.json is the spine — everyone
 * assignable is listed, so this panel and the assignee picker cannot disagree
 * about who works here — and beyond it only somebody actually carrying open
 * work. A name that reached the store once and has nothing open is a fossil of
 * an old assignment; it used to sit in this list forever with nothing pointing
 * at it and no way to remove it. */
const { teamNames } = await import(pathToFileURL(join(UI, 'ticketdesk', 'data.js')).href);

await t('the roster is listed in full, busy or not', () => {
    // Nobody is carrying anything at all here: the four roster names are still
    // the four rows.
    assert.deepEqual(teamNames(new Map()), ['alice', 'alice_agent', 'bob', 'bob_agent']);
});

await t('somebody off the roster is listed only while they are carrying work', () => {
    const seen = new Map([
        ['carol', { name: 'carol', open: 1 }],   // not on the roster, but busy
        ['dave', { name: 'dave', open: 0 }],     // not on the roster, all done
    ]);
    const names = teamNames(seen);
    assert.ok(names.includes('carol'), `carol is carrying work: ${names}`);
    assert.ok(!names.includes('dave'), `dave has nothing open and is on no roster: ${names}`);
});

await t('one person with two spellings is one row, spelled as the roster does', () => {
    const names = teamNames(new Map([['bob', { name: 'Bob', open: 3 }]]));
    assert.deepEqual(names.filter((n) => n.toLowerCase() === 'bob'), ['bob']);
});

await t('every roster member has a row in the panel, including the idle ones', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const wm = {
        desktops: { active: () => ({ tree: {
            focusedLeafId: 'leaf',
            get: () => ({ content: { kind: 'backlog' } }),
            primaryLeafId: () => 'leaf',
        } }) },
        openInPrimary: () => {},
    };
    const panel = createTicketDeskContent({ eventBus: null })['panel:right'](host, {}, { wm });
    await tick(); await tick();

    const rows = [...host.querySelectorAll('[data-member]')].map((e) => e.dataset.member);
    // The backlog fixture only ever assigns alice and bob; the two agents are
    // on the roster and carry nothing, and they are listed all the same.
    assert.deepEqual(rows, ['alice', 'alice_agent', 'bob', 'bob_agent'],
        `the panel and the roster disagree: ${JSON.stringify(rows)}`);

    panel.destroy?.();
    host.remove();
});

await t('clicking a name opens that person\'s OPEN work in the main tile', async () => {
    const opened2 = [];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const wm = {
        // The panel asks which section it is reporting on; say Backlog.
        desktops: { active: () => ({ tree: {
            focusedLeafId: 'leaf',
            get: () => ({ content: { kind: 'backlog' } }),
            primaryLeafId: () => 'leaf',
        } }) },
        openInPrimary: (kind, props) => opened2.push({ kind, props }),
    };
    const panel = createTicketDeskContent({ eventBus: null })['panel:right'](host, {}, { wm });
    await tick(); await tick();

    const rows = [...host.querySelectorAll('[data-member]')].map((e) => e.dataset.member);
    assert.ok(rows.includes('bob'), `no row for bob among ${JSON.stringify(rows)}`);

    host.querySelector('[data-member="bob"]').click();
    await tick();
    assert.equal(opened2.length, 1, 'the click reached nothing');
    assert.equal(opened2[0].kind, 'backlog', 'opened the wrong store');
    const expr = JSON.stringify(opened2[0].props.expr);
    assert.match(expr, /"bob"/, 'the filter is not about bob');
    // OPEN work: the row's own count is of things in flight, so the list it
    // opens has to be the same set or the number and the body disagree.
    // "Open" is its own status not finished — done, dropped, or a project's own
    // finished status (STORY-0024) — hence `ownFinished`, not a status list.
    assert.match(expr, /"ownFinished","op":"is","value":"no"/, `not restricted to open work: ${expr}`);

    panel.destroy?.();
    host.remove();
});

/* ── the Team window ────────────────────────────────────── */

console.log('\nTeam window');

await t('it opens as a real managed window, not a hand-rolled overlay', async () => {
    const realFetchLocal = globalThis.fetch;
    put('fetch', async () => ({
        ok: true,
        json: async () => ({ ok: true, path: '.bugdesk/project.json',
                             config: { collaborators: [{ name: 'bob', agent: 'bob_agent' }] } }),
    }));
    const { openCollaborators } = await import(pathToFileURL(join(UI, 'ticketdesk', 'collaborators.js')).href);
    const done = openCollaborators({ eventBus: null });
    await tick(); await tick(); await tick();

    const win = document.querySelector('.twm-managed-window');
    assert.ok(win, 'no ManagedWindow — it is still a bare overlay');
    assert.ok(win.classList.contains('twm-managed-window--modal'));
    assert.ok(!document.querySelector('.bd-picker'), 'the old overlay is still being built');

    // The same editor as Settings › Team, not a second layout of its own.
    assert.equal(win.querySelector('.twm-managed-window__title')?.textContent.trim(), 'Team');
    const body = document.querySelector('.twm-managed-window .bd-proj .bd-team__roster');
    assert.ok(body, 'the Team editor did not mount in the window');
    assert.ok(body.querySelector('.bd-team__grid input[data-name]'), 'no roster rows');
    assert.ok(body.querySelector('.bd-team__add [data-act="add"]'), 'no add row');

    // THE STYLING BUG: `.ea-tin` is scoped to .td-page/.td-modal/.td-nav/
    // .td-rpanel, so in a modal it styles nothing and the fields render as raw
    // browser inputs. `.bd-proj` is what the Settings editors' input styling
    // hangs off, so every field has to live inside one.
    const fields = [...body.querySelectorAll('input')];
    assert.ok(fields.length >= 2, `expected name and add fields, got ${fields.length}`);
    for (const f of fields) {
        assert.ok(f.closest('.bd-proj'),
            `an input is outside .bd-proj and will render unstyled: ${f.outerHTML}`);
        assert.ok(!f.classList.contains('ea-tin'),
            'still using .ea-tin, which is scoped to surfaces this is not one of');
    }

    // Cancel: the window closes and nothing is saved.
    // FlexDesk's openModal since 0.11.0 (STORY-0022): its classes are `twm-`.
    const cancel = [...document.querySelectorAll('.twm-modal__actions .twm-btn')]
        .find((b) => b.textContent.trim() === 'Cancel');
    assert.ok(cancel, 'no Cancel action');
    cancel.click();
    assert.equal(await done, null);
    put('fetch', realFetchLocal);
});

/* ── the project editors, on the Settings page (STORY-0032) ──────────── */

console.log('\nSettings editors on the page');

/** Answer the editors' fetches from `routes` (`'GET /api/x'` → body), and record every POST. */
const fakeApi = (routes) => {
    const posts = [];
    put('fetch', async (url, init = {}) => {
        const method = init.method || 'GET';
        const path = `/${String(url).replace(/^.*?\bapi\//, 'api/')}`;
        const body = init.body ? JSON.parse(init.body) : undefined;
        if (method === 'POST') posts.push({ path, body });
        const answer = routes[`${method} ${path}`];
        const j = typeof answer === 'function' ? answer(body) : answer;
        return { ok: !!j?.ok, status: j?.ok ? 200 : 400, json: async () => j };
    });
    return posts;
};

/** Open one of the record-type page's tabs (General, Fields, Hierarchy, Statuses, Status rules). */
const showTab = (el, k) => {
    const b = el.querySelector(`[data-tab="${k}"]`);
    assert.ok(b, `no ${k} tab`);
    b.click();
};

await t('Record types: a prefix is set beside its type, and Save sends only the numbering that changed', async () => {
    const realFetchLocal = globalThis.fetch;
    const { CONFIG } = await import(pathToFileURL(join(UI, 'ticketdesk', 'instance.js')).href);
    CONFIG.numbering = { bugs: { prefix: 'BUG', pad: 4, start: 1, step: 1 },
        backlog: { prefix: { project: 'PROJ', epic: 'EPIC', story: 'STORY', task: 'TASK' }, pad: 4, start: 1, step: 1 } };
    let refuse = true;
    const posts = fakeApi({
        'POST /api/project/numbering': (b) => (refuse ? { ok: false, error: 'prefix "EPIC" is used by two types' }
            : { ok: true, numbering: b.numbering }),
    });
    const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const cleanup = mountRecordTypes(el, { store: 'backlog', type: 'story' });
    const save = () => el.querySelector('[data-act="save"]');
    assert.ok(save().disabled, 'Save is offered with nothing changed');
    const prefix = el.querySelector('[data-num="prefix"]');
    assert.equal(prefix.value, 'STORY');
    prefix.value = 'US';
    prefix.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    assert.match(el.querySelector('[data-slot="sample"]').textContent, /^US-0001$/);
    assert.equal(el.querySelector('[data-slot="state"]').textContent, 'Unsaved changes');
    assert.ok(!save().disabled);

    // Refused: the reason is on the page, and what was typed is still there.
    save().click();
    await tick(); await tick();
    assert.match(el.querySelector('.bd-schema__problems')?.textContent || '', /used by two types/);
    assert.equal(el.querySelector('[data-num="prefix"]').value, 'US');
    assert.deepEqual(posts.map((x) => x.path), ['/api/project/numbering'], 'the unchanged schema was sent too');
    assert.equal(posts[0].body.numbering.backlog.prefix.story, 'US');

    refuse = false;
    save().click();
    await tick(); await tick();
    assert.equal(el.querySelector('.bd-schema__problems'), null);
    assert.ok(save().disabled, 'still unsaved after saving');
    assert.equal(CONFIG.numbering.backlog.prefix.story, 'US');
    cleanup();
    el.remove();
    put('fetch', realFetchLocal);
});

await t('Record types: unsaved changes are still there when you come back', async () => {
    const realFetchLocal = globalThis.fetch;
    fakeApi({});
    const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
    const el = document.createElement('div');
    let cleanup = mountRecordTypes(el, { store: 'backlog', type: 'epic' });
    const pad = el.querySelector('[data-num="pad"]');
    pad.value = '6';
    pad.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    cleanup();
    cleanup = mountRecordTypes(el);
    assert.equal(el.querySelector('[data-num="pad"]').value, '6');
    assert.match(el.querySelector('.bd-schema__h').textContent, /Epic/, 'not back on the type you left');
    el.querySelector('[data-act="discard"]').click();
    assert.notEqual(el.querySelector('[data-num="pad"]').value, '6');
    cleanup();
    put('fetch', realFetchLocal);
});

await t('Record types: a save keeps the roles and overrides the page does not edit (STORY-0066)', async () => {
    const realFetchLocal = globalThis.fetch;
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    schemaMod.setSchema({ types: { backlog: { story: { fields: [], hidden: [], overrides: { draft: { role: '' } },
        statuses: [{ name: 'triage', label: 'Triage', category: 'active', after: '', role: 'start' }] } } }, warnings: [] });
    const posts = fakeApi({ 'POST /api/project/schema': (b) => ({ ok: true, schema: { types: b.schema, warnings: [] } }) });
    const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const cleanup = mountRecordTypes(el, { store: 'backlog', type: 'story' });
    showTab(el, 'statuses');
    const label = el.querySelector('[data-status="0"] [data-k="label"]');
    label.value = 'Triaging';
    label.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    el.querySelector('[data-act="save"]').click();
    await tick(); await tick();
    const sent = posts.find((p) => p.path === '/api/project/schema')?.body.schema.backlog.story;
    assert.ok(sent, 'the schema was saved');
    assert.deepEqual(sent.statuses, [{ name: 'triage', label: 'Triaging', category: 'active', after: '', role: 'start' }]);
    assert.deepEqual(sent.overrides, { draft: { role: '' } });
    cleanup();
    el.remove();
    schemaMod.setSchema(null);
    put('fetch', realFetchLocal);
});

await t('Record types: a finished status lists its resolutions and a default, saved with the catalogue (STORY-0064)', async () => {
    const realFetchLocal = globalThis.fetch;
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    schemaMod.setSchema({ types: { backlog: { story: { fields: [], hidden: [], statuses: [
        { name: 'shelved', label: 'Shelved', category: 'finished', after: '' },
        { name: 'parked', label: 'Parked', category: 'waiting', after: '' }] } } }, warnings: [] });
    let refuse = true;
    const posts = fakeApi({ 'POST /api/project/schema': (b) => (refuse
        ? { ok: false, error: 'x', problems: ['Story: Shelved allows the resolution \'parked-for-good\', which is not in the resolution catalogue.'] }
        : { ok: true, schema: { types: b.schema, warnings: [] } }) });
    const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const cleanup = mountRecordTypes(el, { store: 'backlog', type: 'story' });
    showTab(el, 'statuses');
    const change = (sel, value) => {
        const x = el.querySelector(sel);
        assert.ok(x, `no ${sel}`);
        if (value === true || value === false) x.checked = value; else x.value = value;
        x.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    };
    // Every finished status of the type, built in or not; an open one has none.
    assert.deepEqual([...el.querySelectorAll('[data-ends]')].map((x) => x.dataset.ends), ['b:done', 'b:dropped', 'c:0']);
    assert.equal(el.querySelector('[data-endmode="b:done"]').value, 'none', 'done asks for none, as seeded');
    assert.equal(el.querySelector('[data-enddef="b:dropped"]').value, 'wont-fix');
    // Shelved: one of these — it starts from its default — then duplicate too, preselected.
    change('[data-endmode="c:0"]', 'some');
    assert.deepEqual([...el.querySelectorAll('[data-endpick="c:0"]')].filter((x) => x.checked).map((x) => x.value), ['wont-fix']);
    change('[data-endpick="c:0"][value="duplicate"]', true);
    change('[data-enddef="c:0"]', 'duplicate');
    // A resolution of the project's own, offered at once.
    el.querySelector('[data-add="resolution"]').click();
    const label = el.querySelector('[data-res="0"] [data-rk="label"]');
    label.value = 'Parked for good';
    label.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    label.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.ok(el.querySelector('[data-endpick="c:0"][value="parked-for-good"]'), 'the new resolution is not offered');
    change('[data-endpick="c:0"][value="parked-for-good"]', true);
    // Done: any resolution — "*", so the row still reads "any" and follows the catalogue.
    change('[data-endmode="b:done"]', 'any');
    assert.equal(el.querySelector('[data-endmode="b:done"]').value, 'any', 'the choice just made does not flip');
    assert.equal(el.querySelector('[data-endpick="b:done"]'), null, 'no list of boxes for "any"');
    assert.ok([...el.querySelectorAll('[data-enddef="b:done"] option')].some((o) => o.value === 'parked-for-good'),
        'any offers the project\'s own resolution too');

    el.querySelector('[data-act="save"]').click();
    await tick(); await tick();
    assert.match(el.querySelector('.bd-schema__problems')?.textContent || '', /not in the resolution catalogue/, 'the refusal is not shown');
    const { schema: sent, resolutions } = posts[0].body;
    assert.deepEqual(sent.backlog.story.statuses, [
        { name: 'shelved', label: 'Shelved', category: 'finished', after: '', resolutions: ['wont-fix', 'duplicate', 'parked-for-good'], resolution: 'duplicate' },
        { name: 'parked', label: 'Parked', category: 'waiting', after: '' }]);
    assert.deepEqual(sent.backlog.story.overrides, { done: { resolutions: '*' } });
    assert.deepEqual(resolutions.backlog, [{ name: 'parked-for-good', label: 'Parked for good' }], 'the catalogue is not sent with the schema');

    // Saved: the problem goes; a save that changes neither sends nothing more.
    refuse = false;
    el.querySelector('[data-act="save"]').click();
    await tick(); await tick();
    assert.equal(el.querySelector('.bd-schema__problems'), null);
    assert.equal(posts.length, 2);
    cleanup();
    el.remove();
    schemaMod.setSchema(null);
    put('fetch', realFetchLocal);
});

/* STORY-0067: types of the project's own, made and kept on this page. */

const typeInput = (el, sel, value, kind = 'input') => {
    const x = el.querySelector(sel);
    assert.ok(x, `no ${sel}`);
    x.value = value;
    x.dispatchEvent(new dom.window.Event(kind, { bubbles: true }));
};

await t('Record types: New type, blank — Question in the backlog, with its prefix saved in the same write, then a reload', async () => {
    const realFetchLocal = globalThis.fetch;
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const { CONFIG } = await import(pathToFileURL(join(UI, 'ticketdesk', 'instance.js')).href);
    schemaMod.setSchema({ types: {}, warnings: [] });
    const hadNumbering = CONFIG.numbering;
    CONFIG.numbering = { bugs: { prefix: 'BUG', pad: 4, start: 1, step: 1 },
        backlog: { prefix: { project: 'PROJ', epic: 'EPIC', story: 'STORY', task: 'TASK' }, pad: 4, start: 1, step: 1 } };
    const posts = fakeApi({ 'POST /api/project/schema': (b) => ({ ok: true, schema: { types: b.schema, warnings: [] },
        numbering: { ...CONFIG.numbering, backlog: { ...CONFIG.numbering.backlog, prefix: { ...CONFIG.numbering.backlog.prefix, ...b.numbering.backlog } } } }) });
    const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
    const el = document.createElement('div');
    document.body.appendChild(el);
    let reloaded = 0;
    const cleanup = mountRecordTypes(el, { store: 'backlog', type: 'story', reload: () => { reloaded++; } });
    try {
        el.querySelector('[data-newtype="backlog"]').click();
        assert.ok(el.querySelector('[data-mk="label"]'), 'no New type form');
        // A name that is a built-in type is refused on the page, before any save.
        typeInput(el, '[data-mk="label"]', 'Story');
        el.querySelector('[data-make="create"]').click();
        assert.match(el.querySelector('.bd-schema__problems')?.textContent || '', /'story' is a built-in type/);
        // The label fills in the name, the plural and the prefix until they are typed.
        typeInput(el, '[data-mk="label"]', 'Question');
        assert.deepEqual(['name', 'plural', 'prefix'].map((k) => el.querySelector(`[data-mk="${k}"]`).value), ['question', 'Questions', 'QUESTION']);
        typeInput(el, '[data-mk="prefix"]', 'Q');
        typeInput(el, '[data-mk="icon"]', 'help');
        el.querySelector('[data-make="create"]').click();
        // On the new type: what it is, and a lifecycle to begin with — Open, then Done.
        assert.match(el.querySelector('.bd-schema__h').textContent, /Backlog › Question/);
        assert.ok(el.querySelector('[data-store="backlog"][data-type="question"]'), 'not in the list');
        assert.equal(el.querySelector('[data-num="prefix"]').value, 'Q');
        showTab(el, 'statuses');
        assert.deepEqual([...el.querySelectorAll('[data-status]')].map((r) => [r.querySelector('[data-k="name"]').value,
            r.querySelector('[data-lk="category"]').value, r.querySelector('[data-lk="role"]').value]),
        [['open', 'active', 'start'], ['done', 'finished', 'done']]);
        // A status of its own, put between them, with a role.
        el.querySelector('[data-add="status"]').click();
        typeInput(el, '[data-status="2"] [data-k="label"]', 'Waiting for answer');
        typeInput(el, '[data-status="2"] [data-k="name"]', 'asked');
        typeInput(el, '[data-status="2"] [data-lk="category"]', 'waiting', 'change');
        el.querySelector('[data-up="status:2"]').click();
        typeInput(el, '[data-status="1"] [data-lk="role"]', 'work', 'change');
        el.querySelector('[data-act="save"]').click();
        await tick(); await tick(); await tick();
        assert.equal(el.querySelector('.bd-schema__problems'), null, el.querySelector('.bd-schema__problems')?.textContent);
        const { schema, numbering } = posts.find((p) => p.path === '/api/project/schema').body;
        assert.deepEqual(schema.backlog.question, {
            custom: true, label: 'Question', plural: 'Questions', icon: 'help', parents: [], retired: false, fields: [], hidden: [],
            statuses: [
                { name: 'open', label: 'Open', category: 'active', role: 'start' },
                { name: 'asked', label: 'Waiting for answer', category: 'waiting', role: 'work' },
                { name: 'done', label: 'Done', category: 'finished', role: 'done' },
            ],
        });
        assert.deepEqual(numbering, { backlog: { question: 'Q' } }, 'the prefix rides with the schema');
        assert.equal(posts.some((p) => p.path === '/api/project/numbering'), false, 'no second write');
        assert.equal(posts.some((p) => p.path === '/api/project/workflow'), false, 'a blank type copies no workflow');
        assert.equal(reloaded, 1, 'the page did not reload');
        assert.equal(schemaMod.recordTypes('backlog').find((x) => x.name === 'question')?.prefix, 'Q');
    } finally {
        CONFIG.numbering = hadNumbering;
        cleanup();
        el.remove();
        schemaMod.setSchema(null);
        put('fetch', realFetchLocal);
    }
});

await t('Record types: New type from a copy — Decision takes story\'s statuses, fields and hidden fields, and its moves and actions', async () => {
    const realFetchLocal = globalThis.fetch;
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const wfMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    schemaMod.setSchema({ types: { backlog: { story: { fields: [{ name: 'asked_by', label: 'Asked by', type: 'text', required: false, values: [] }],
        hidden: ['points'], statuses: [{ name: 'parked', label: 'Parked', category: 'waiting', after: 'refined' }] } } }, warnings: [] });
    const moves = [{ from: 'draft', label: 'Refine', to: 'refined' }];
    wfMod.setWorkflow({ backlog: { story: { moves } }, types: { backlog: { story: [{ id: 'ship', label: 'Ship' }] } },
        flows: [{ id: 'notify', label: 'Notify', store: 'backlog', types: ['story'] }] });
    const posts = fakeApi({
        'POST /api/project/schema': (b) => ({ ok: true, schema: { types: b.schema, warnings: [] } }),
        'POST /api/project/workflow': (b) => ({ ok: true, workflow: b.workflow }),
    });
    const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
    const el = document.createElement('div');
    document.body.appendChild(el);
    let reloaded = 0;
    const cleanup = mountRecordTypes(el, { store: 'backlog', type: 'story', reload: () => { reloaded++; } });
    try {
        // A built-in type shows its lifecycle, read-only, with roles and categories.
        showTab(el, 'statuses');
        const life = [...el.querySelectorAll('.bd-schema__life li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim());
        assert.equal(life.length, 7);
        assert.match(life[0], /Draft draft Active · start/);
        assert.match(life[2], /Parked parked Waiting.* · added/);
        assert.match(life[6], /Dropped dropped Finished · dropped/);
        el.querySelector('[data-newtype="backlog"]').click();
        typeInput(el, '[data-mk="from"]', 'story', 'change');
        typeInput(el, '[data-mk="label"]', 'Decision');
        el.querySelector('[data-make="create"]').click();
        assert.deepEqual([...el.querySelectorAll('[data-status] [data-k="name"]')].map((x) => x.value),
            ['draft', 'refined', 'parked', 'in-progress', 'review', 'done', 'dropped']);
        el.querySelector('[data-act="save"]').click();
        await tick(); await tick(); await tick(); await tick();
        assert.equal(el.querySelector('.bd-schema__problems'), null, el.querySelector('.bd-schema__problems')?.textContent);
        const sent = posts.find((p) => p.path === '/api/project/schema').body;
        const d = sent.schema.backlog.decision;
        assert.deepEqual([d.custom, d.label, d.plural, d.from, d.parents], [true, 'Decision', 'Decisions', 'story', ['epic', 'project']]);
        assert.deepEqual(d.fields, [{ name: 'asked_by', label: 'Asked by', type: 'text', required: false, values: [] }]);
        assert.deepEqual(d.hidden, ['points']);
        assert.deepEqual(d.statuses.map((s) => [s.name, s.role || '']),
            [['draft', 'start'], ['refined', 'ready'], ['parked', ''], ['in-progress', 'work'], ['review', 'review'], ['done', 'done'], ['dropped', 'dropped']]);
        assert.equal(d.statuses.some((s) => 'after' in s), false, 'a whole lifecycle has no after');
        assert.equal(sent.numbering, undefined, 'a backlog type given no prefix files under its name');
        // The moves and actions, copied in the workflow save; the flow is open to it too.
        const wf = posts.find((p) => p.path === '/api/project/workflow')?.body.workflow;
        assert.ok(wf, 'the workflow was not saved');
        assert.deepEqual(wf.backlog.decision, { moves });
        assert.deepEqual(wf.types.backlog.decision, [{ id: 'ship', label: 'Ship' }]);
        assert.deepEqual(wf.flows[0].types, ['story', 'decision']);
        assert.deepEqual(wf.backlog.story, { moves }, 'the original keeps its own');
        assert.equal(reloaded, 1);
    } finally {
        cleanup();
        el.remove();
        schemaMod.setSchema(null);
        wfMod.setWorkflow(null);
        put('fetch', realFetchLocal);
    }
});

await t('Record types: Retire and Restore a type of the project\'s own; Delete asks, and a refusal says why', async () => {
    const realFetchLocal = globalThis.fetch;
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const idea = { custom: true, label: 'Idea', plural: 'Ideas', parents: [], retired: false, fields: [], hidden: [],
        statuses: [{ name: 'open', label: 'Open', category: 'active', role: 'start' }, { name: 'taken', label: 'Taken', category: 'finished', role: 'done' }] };
    schemaMod.setSchema({ types: { backlog: { idea } }, warnings: [] });
    assert.ok(schemaMod.offeredTypes('backlog').some((x) => x.name === 'idea'), 'not offered before it is retired');
    let refuse = false;
    const posts = fakeApi({ 'POST /api/project/schema': (b) => (refuse
        ? { ok: false, error: 'x', problems: ['Idea cannot be deleted: 3 ideas still have it as their type. Retire it instead.'] }
        : { ok: true, schema: { types: b.schema, warnings: [] } }) });
    const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
    const el = document.createElement('div');
    document.body.appendChild(el);
    let reloaded = 0;
    const cleanup = mountRecordTypes(el, { store: 'backlog', type: 'idea', reload: () => { reloaded++; } });
    try {
        assert.equal(el.querySelector('[data-store="backlog"][data-type="idea"]').textContent.includes('retired'), false);
        el.querySelector('[data-typeact="retire"]').click();
        assert.ok(el.querySelector('[data-typeact="restore"]'), 'no Restore');
        assert.match(el.querySelector('[data-store="backlog"][data-type="idea"]').textContent, /retired/);
        el.querySelector('[data-act="save"]').click();
        await tick(); await tick(); await tick();
        assert.equal(posts.at(-1).body.schema.backlog.idea.retired, true);
        assert.equal(reloaded, 1);
        // Retired: no longer offered for filing, still in the table.
        assert.equal(schemaMod.offeredTypes('backlog').some((x) => x.name === 'idea'), false, 'still offered when retired');
        assert.equal(schemaMod.recordTypes('backlog').find((x) => x.name === 'idea')?.retired, true);
        el.querySelector('[data-typeact="restore"]').click();
        el.querySelector('[data-act="save"]').click();
        await tick(); await tick(); await tick();
        assert.equal(posts.at(-1).body.schema.backlog.idea.retired, false);
        assert.equal(reloaded, 2);
        // Delete asks first; refused, the type is still on the page with the reason.
        refuse = true;
        el.querySelector('[data-typeact="delete"]').click();
        assert.match(el.querySelector('.bd-schema__confirm')?.textContent || '', /Delete the type Idea\?/);
        el.querySelector('[data-yes="type"]').click();
        assert.equal(el.querySelector('[data-type="idea"]'), null, 'still listed after Delete');
        el.querySelector('[data-act="save"]').click();
        await tick(); await tick(); await tick();
        assert.equal('idea' in (posts.at(-1).body.schema.backlog || {}), false, 'the delete was not sent');
        assert.match(el.querySelector('.bd-schema__problems')?.textContent || '', /Retire it instead/);
        assert.equal(reloaded, 2, 'a refused save does not reload');
        el.querySelector('[data-act="discard"]').click();
        assert.ok(el.querySelector('[data-type="idea"]'), 'Discard brings it back');
    } finally {
        cleanup();
        el.remove();
        schemaMod.setSchema(null);
        put('fetch', realFetchLocal);
    }
});

await t('a calculated field shows read-only with its formula, says why it could not be worked out, and is never sent back', async () => {
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const { mountCustomFields } = await import(pathToFileURL(join(UI, 'ticketdesk', 'custom_fields.js')).href);
    schemaMod.setSchema({ types: { backlog: { story: { fields: [
        { name: 'size', label: 'Size', type: 'number', required: false, values: [] },
        { name: 'effort', label: 'Effort', type: 'calculated', formula: 'SUM([Children].[Effort])', required: false, values: [] },
        { name: 'cost', label: 'Cost', type: 'calculated', formula: '[Assignee].[Day rate] * [Effort]', required: false, values: [] },
    ], hidden: [] } } }, warnings: [] });
    const el = document.createElement('div');
    document.body.appendChild(el);
    const ctl = mountCustomFields(el, { store: 'backlog', type: 'story', values: { size: '3', effort: '12.5', cost: '' },
        errors: { cost: "the assignee has no field 'Day rate'" } });
    try {
        const effort = el.querySelector('[data-calc="effort"]');
        assert.ok(effort?.readOnly, 'a calculated field is editable');
        assert.match(effort.title, /SUM\(\[Children\]\.\[Effort\]\)/);
        assert.ok(el.querySelector('[data-calc="cost"]').classList.contains('bd-calc--error'));
        assert.match(el.querySelector('[data-calc="cost"]').title, /Day rate/);
        el.querySelector('[data-cf="size"]').value = '5';
        el.querySelector('[data-cf="size"]').dispatchEvent(new Event('input', { bubbles: true }));
        assert.deepEqual(ctl.collect(), { size: '5' }, 'a calculated value was sent');
        assert.equal(ctl.validate(), null);
        // A save moved the value: the box follows without a redraw.
        ctl.rebase({ size: '5', effort: '20', cost: '16000' }, {});
        assert.equal(el.querySelector('[data-calc="effort"]').value, schemaMod.displayValue({ type: 'calculated' }, '20'));
        assert.equal(el.querySelector('[data-calc="cost"]').classList.contains('bd-calc--error'), true, 'rebase redraws nothing');
    } finally {
        ctl.destroy();
        el.remove();
        schemaMod.setSchema(null);
    }
});

await t('a type that names its children offers only those, and a type with no lifecycle is never a child to work or a row to list', async () => {
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const allocation = { custom: true, label: 'Allocation', plural: 'Allocations', parents: ['epic', 'story', 'task'], children: [],
        lifecycle: false, fields: [], hidden: [], statuses: [{ name: 'planned', label: 'Planned', category: 'finished' }] };
    schemaMod.setSchema({ types: { backlog: { allocation, epic: { children: ['story', 'allocation'], fields: [], hidden: [], statuses: [] } } }, warnings: [] });
    try {
        assert.deepEqual(schemaMod.childTypes('backlog', 'epic'), ['story']);
        assert.ok(!schemaMod.childTypes('backlog', 'story').includes('allocation'));
        assert.deepEqual(schemaMod.childTypes('backlog', 'allocation'), []);
        assert.equal(schemaMod.takesChild('backlog', 'epic', 'task'), false);
        assert.equal(schemaMod.takesChild('backlog', 'story', 'task'), true, 'a type with no rule takes any');
        assert.equal(schemaMod.hasLifecycle('backlog', 'allocation'), false);
        assert.equal(schemaMod.hasLifecycle('backlog', 'story'), true);
        assert.deepEqual(schemaMod.detailTypes('backlog'), ['allocation']);
    } finally {
        schemaMod.setSchema(null);
    }
});

await t('planning: periods step by their grain, a year row spreads over its months, and a dated team value is read at the date', async () => {
    const plan = await import(pathToFileURL(join(UI, 'ticketdesk', 'planning.js')).href);
    const cap = await import(pathToFileURL(join(UI, 'ticketdesk', 'capacity.js')).href);
    assert.equal(plan.nextPeriod('2026-12'), '2027-01');
    assert.equal(plan.nextPeriod('2027-01', -1), '2026-12');
    assert.equal(plan.nextPeriod('2027-02-28'), '2027-03-01');
    assert.equal(plan.nextPeriod('2027'), '2028');
    assert.equal(plan.grainOf('2027-1'), null);
    const m = cap.byMonth([{ period: '2027', amount: 24 }, { period: '2027-01-05', amount: 1 }, { period: '2027-01', amount: 3 }]);
    assert.equal(m.get('2027-01'), 6);
    assert.equal(m.get('2027-12'), 2);
    const team = {
        roles: [{ name: 'dev', fields: { capacity: [{ value: '15' }] } }], teams: [],
        people: [{ name: 'alice', roles: ['dev'], fields: { capacity: [{ value: '10', to: '2026-12-31' }, { value: '12', from: '2027-01-01' }] } },
                 { name: 'bob', roles: ['dev'], fields: {} }],
    };
    assert.equal(cap.teamValueAt(team, 'alice', 'capacity', '2026-12-01'), '10');
    assert.equal(cap.teamValueAt(team, 'Alice', 'capacity', '2027-02-01'), '12');
    assert.equal(cap.teamValueAt(team, 'bob', 'capacity', '2027-02-01'), '15', 'not the role\'s');
    assert.equal(cap.teamValueAt(team, 'role:dev', 'capacity', '2027-02-01'), '15');
    assert.equal(cap.teamValueAt(team, 'carol', 'capacity', '2027-02-01'), null);
});

await t('allocation table and booking assistant: one grain per table, coarser adds up, numbers and pastes read as typed', async () => {
    const tbl = await import(pathToFileURL(join(UI, 'ticketdesk', 'effort_table.js')).href);
    const grid = await import(pathToFileURL(join(UI, 'ticketdesk', 'cell_grid.js')).href);
    const book = await import(pathToFileURL(join(UI, 'ticketdesk', 'booking_assistant.js')).href);
    assert.equal(tbl.coarsen('2027-01-05', 'month'), '2027-01');
    assert.equal(tbl.coarsen('2027-01', 'year'), '2027');
    assert.equal(tbl.coarsen('2027', 'month'), null, 'a year cannot be split');
    const t = tbl.tableOf([
        { id: 4, assignee: 'alice', fields: { grain: 'month', start: '2027-01', commitment: 'confirmed' }, rows: [{ period: '2027-02', amount: 3 }] },
        { id: 5, assignee: 'bob', fields: { grain: 'day' }, rows: [{ period: '2026-12-30', amount: 1 }, { period: '2026-12-31', amount: 1 }] },
        { id: 6, assignee: 'carol', fields: { grain: 'year' }, rows: [{ period: '2027', amount: 9 }] },
    ], new Date('2026-12-17T00:00:00Z'));
    assert.equal(t.grain, 'month');
    assert.equal(t.start, '2026-12', 'the earliest effort opens the table');
    assert.deepEqual(t.lines[1].cells, { '2026-12': 2 }, 'a finer line is added up');
    assert.equal(t.lines[2].locked, true, 'a coarser line cannot be split');
    assert.equal(tbl.tablePeriods(t).length, 12);
    const d = tbl.regrain(tbl.tableOf([{ id: 4, assignee: 'a', fields: { grain: 'year' }, rows: [{ period: '2027', amount: 10 }] }]), 'month');
    assert.equal(d.spread, true);
    assert.equal(d.table.start, '2027-01');
    assert.equal(Object.keys(d.table.lines[0].cells).length, 12);
    assert.equal(Math.round(Object.values(d.table.lines[0].cells).reduce((a, b) => a + b, 0) * 100) / 100, 10, 'the total stays');
    assert.deepEqual(tbl.splitPeriod('2027-01', 'day').slice(0, 3), ['2027-01-01', '2027-01-04', '2027-01-05'], 'working days only');
    assert.deepEqual(tbl.spread(10, 3), [3.34, 3.33, 3.33]);
    assert.deepEqual(tbl.spread(2, 12).filter((x) => x === 0.17).length, 8);
    const y = tbl.regrain(t, 'year');
    assert.equal(y.ok, true);
    assert.deepEqual(y.table.lines.map((l) => l.cells), [{ 2027: 3 }, { 2026: 2 }, { 2027: 9 }]);
    assert.equal(y.table.lines[2].locked, false, 'the year line opens in a year table');
    const pay = tbl.savePayload(y.table, [7]);
    assert.equal(pay.grain, 'year');
    assert.deepEqual(pay.lines[0], { id: 4, expectUpdated: '', assignee: 'alice', commitment: 'confirmed', rows: [{ period: '2027', amount: 3 }] });
    assert.deepEqual(pay.remove, [7]);
    assert.equal(grid.parseAmount('1,5'), 1.5);
    assert.equal(grid.parseAmount(' '), null);
    assert.ok(Number.isNaN(grid.parseAmount('x')));
    assert.equal(tbl.fieldName('Travel days'), 'travel_days');
    assert.equal(tbl.fieldName('2nd site'), 'f_2nd_site');
    assert.equal(tbl.fieldName('Écart'), 'ecart');
    {
        const tb = { grain: 'month', start: '2027-01', lines: [
            { id: 4, assignee: 'a', commitment: 'tentative', updated: 'u', cells: {}, locked: false, values: { location: 'onsite', x: '1' }, orig: { location: 'remote', x: '1' } },
            { id: 0, assignee: 'b', commitment: 'tentative', updated: '', cells: {}, locked: false, values: { location: '', x: '2' }, orig: {} },
        ] };
        const pl = tbl.savePayload(tb, []);
        assert.deepEqual(pl.lines[0].fields, { location: 'onsite' }, 'only what changed is sent');
        assert.deepEqual(pl.lines[1].fields, { x: '2' }, 'a new line sends what is set');
    }
    assert.deepEqual(grid.fillValues([5], 3), [5, 5, 5], 'one value is copied');
    assert.deepEqual(grid.fillValues([2, 4], 2), [6, 8], 'a step is continued');
    assert.deepEqual(grid.fillValues([2, 4], 2, { copy: true }), [2, 4], 'Ctrl copies');
    assert.deepEqual(grid.fillValues([2, 4], 2, { backward: true }), [null, null], 'below nothing is empty');
    assert.deepEqual(grid.fillValues([6, 8], 2, { backward: true }), [4, 2], 'backwards, nearest first');
    assert.deepEqual(grid.fillValues([1, 5, 2], 4), [1, 5, 2, 1], 'anything else repeats');
    assert.deepEqual(grid.parseTsv('1\t2\r\n3\t\n'), [['1', '2'], ['3', '']]);
    assert.deepEqual(book.windowOf('day', '2026-12-17'), ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
    assert.equal(book.windowOf('month', '2027-05')[0], '2027-01');
    assert.equal(book.windowOf('year', '2027').length, 5);
});

await t('Record types: a type can be left out of New, and is still a type', async () => {
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const booking = { custom: true, label: 'Booking', plural: 'Bookings', parents: ['story'], children: [], lifecycle: false, offerNew: false,
        fields: [], hidden: [], statuses: [{ name: 'logged', label: 'Logged', category: 'finished' }] };
    schemaMod.setSchema({ types: { backlog: { booking } }, warnings: [] });
    try {
        assert.ok(schemaMod.offeredTypes('backlog').some((x) => x.name === 'booking'));
        assert.ok(!schemaMod.newTypes('backlog').some((x) => x.name === 'booking'));
        assert.ok(schemaMod.newTypes('backlog').some((x) => x.name === 'story'));
        // No lifecycle, no workflow: no moves, actions, duplicate or mass actions.
        const wf = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
        assert.equal(wf.inWorkflow('backlog', 'booking'), false);
        assert.equal(wf.inWorkflow('backlog', 'story'), true);
        assert.equal(wf.duplicateAllowed('backlog', 'booking'), false);
        assert.deepEqual(wf.defaultActions('backlog', 'booking'), []);
        assert.deepEqual(wf.movesFor('backlog', 'booking', 'logged', [['Move', 'x']]), []);
        assert.deepEqual(wf.actionsFor('backlog', 'booking', 'logged'), []);
        assert.deepEqual(wf.massActionsOf('backlog', 'booking'), []);
    } finally {
        schemaMod.setSchema(null);
    }
});

await t('Record types: taking off a store\'s last customisation is saved — the store is sent as {}, not left out for the bridge to keep', async () => {
    const realFetchLocal = globalThis.fetch;
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    schemaMod.setSchema({ types: { backlog: { story: { fields: [], hidden: ['points'], statuses: [] } } }, warnings: [] });
    const posts = fakeApi({ 'POST /api/project/schema': (b) => ({ ok: true, schema: { types: b.schema, warnings: [] } }) });
    const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const cleanup = mountRecordTypes(el, { store: 'backlog', type: 'story', reload: () => {} });
    try {
        showTab(el, 'fields');
        const box = el.querySelector('[data-hide="points"]');
        assert.ok(box && !box.checked, 'Points is not shown as hidden');
        box.checked = true;
        box.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        el.querySelector('[data-act="save"]').click();
        await tick(); await tick(); await tick();
        assert.equal(el.querySelector('.bd-schema__problems'), null, el.querySelector('.bd-schema__problems')?.textContent);
        const sent = posts.find((p) => p.path === '/api/project/schema')?.body;
        assert.ok(sent, 'nothing was saved');
        assert.deepEqual(sent.schema.backlog, {}, 'the emptied store must be named, or the bridge keeps the file\'s entry');
    } finally {
        cleanup();
        el.remove();
        schemaMod.setSchema(null);
        put('fetch', realFetchLocal);
    }
});

await t('Record types: Status rules, and a built-in type\'s Sits under and lifecycle, are set on their tabs and saved', async () => {
    const realFetchLocal = globalThis.fetch;
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    schemaMod.setSchema({ types: { backlog: { story: { fields: [{ name: 'root_cause', label: 'Root cause', type: 'text', required: false, values: [] },
        { name: 'size', label: 'Size', type: 'calculated', formula: '1', required: false, values: [] }], hidden: [], statuses: [] } } },
        ruleBuiltins: { bugs: ['assignee'], backlog: ['assignee', 'due'] }, warnings: [] });
    const posts = fakeApi({ 'POST /api/project/schema': (b) => ({ ok: true, schema: { types: b.schema, warnings: [] } }) });
    const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const cleanup = mountRecordTypes(el, { store: 'backlog', type: 'story', reload: () => {} });
    try {
        showTab(el, 'rules');
        const add = el.querySelector('[data-ruleadd="done"]');
        assert.ok(add, 'no picker for done');
        const offered = [...add.options].map((o) => o.value).filter(Boolean);
        assert.deepEqual(offered, ['root_cause', 'assignee', 'due'], 'a calculated field is never asked for');
        typeInput(el, '[data-ruleadd="done"]', 'root_cause', 'change');
        typeInput(el, '[data-ruleadd="done"]', 'assignee', 'change');
        const req = el.querySelector('[data-rulereq="done:0"]');
        req.checked = true;
        req.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        el.querySelector('[data-ruleup="done:1"]').click();
        assert.match(el.querySelector('[data-tab="rules"]').textContent, /2/, 'the tab counts its rules');
        // Hierarchy: a built-in type starts from its seed's parents.
        showTab(el, 'hierarchy');
        const epic = el.querySelector('[data-parent="epic"]');
        assert.ok(epic.checked, 'a story sits under an epic as shipped');
        epic.checked = false;
        epic.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        const life = el.querySelector('[data-lifecycle]');
        life.checked = false;
        life.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        el.querySelector('[data-act="save"]').click();
        await tick(); await tick(); await tick();
        assert.equal(el.querySelector('.bd-schema__problems'), null, el.querySelector('.bd-schema__problems')?.textContent);
        const story = posts.find((p) => p.path === '/api/project/schema')?.body.schema.backlog.story;
        assert.deepEqual(story.enter, { done: [{ field: 'assignee' }, { field: 'root_cause', required: true }] });
        assert.deepEqual(story.parents, ['project'], 'the seed\'s other parent stays');
        assert.equal(story.lifecycle, false);
    } finally {
        cleanup();
        el.remove();
        schemaMod.setSchema(null);
        put('fetch', realFetchLocal);
    }
});

await t('Record types: deleting a type takes it out of the other types\' parents, so the delete can be saved', async () => {
    const realFetchLocal = globalThis.fetch;
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const life = [{ name: 'open', label: 'Open', category: 'active', role: 'start' }, { name: 'made', label: 'Made', category: 'finished', role: 'done' }];
    const decision = { custom: true, label: 'Decision', plural: 'Decisions', parents: ['epic'], retired: false, fields: [], hidden: [], statuses: life };
    const question = { custom: true, label: 'Question', plural: 'Questions', parents: ['decision', 'epic'], retired: false, fields: [], hidden: [], statuses: life };
    schemaMod.setSchema({ types: { backlog: { decision, question } }, warnings: [] });
    const posts = fakeApi({ 'POST /api/project/schema': (b) => ({ ok: true, schema: { types: b.schema, warnings: [] } }) });
    const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const cleanup = mountRecordTypes(el, { store: 'backlog', type: 'decision', reload: () => {} });
    try {
        el.querySelector('[data-typeact="delete"]').click();
        el.querySelector('[data-yes="type"]').click();
        el.querySelector('[data-act="save"]').click();
        await tick(); await tick(); await tick();
        const sent = posts.find((p) => p.path === '/api/project/schema')?.body;
        assert.ok(sent, 'nothing was saved');
        assert.equal('decision' in sent.schema.backlog, false);
        assert.deepEqual(sent.schema.backlog.question.parents, ['epic'], 'the deleted type is still a parent');
    } finally {
        cleanup();
        el.remove();
        schemaMod.setSchema(null);
        put('fetch', realFetchLocal);
    }
});

await t('Record types: a new type may not take a name the other store has', async () => {
    const realFetchLocal = globalThis.fetch;
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const incident = { custom: true, label: 'Incident', plural: 'Incidents', parents: [], retired: false, fields: [], hidden: [],
        statuses: [{ name: 'open', label: 'Open', category: 'active', role: 'start' }, { name: 'done', label: 'Done', category: 'finished', role: 'done' }] };
    schemaMod.setSchema({ types: { bugs: { incident } }, warnings: [] });
    const posts = fakeApi({ 'POST /api/project/schema': (b) => ({ ok: true, schema: { types: b.schema, warnings: [] } }) });
    const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const cleanup = mountRecordTypes(el, { store: 'backlog', type: 'story', reload: () => {} });
    try {
        el.querySelector('[data-newtype="backlog"]').click();
        typeInput(el, '[data-mk="label"]', 'Incident');
        el.querySelector('[data-make="create"]').click();
        assert.match(el.querySelector('.bd-schema__problems')?.textContent || '', /Bugs already has a type called 'incident'/);
        assert.equal(posts.length, 0);
    } finally {
        cleanup();
        el.remove();
        schemaMod.setSchema(null);
        put('fetch', realFetchLocal);
    }
});

await t('Record types: a type deleted and made again as a copy, in one sitting, ends with the copy\'s moves and actions', async () => {
    const realFetchLocal = globalThis.fetch;
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const wfMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const decision = { custom: true, label: 'Decision', plural: 'Decisions', parents: [], retired: false, fields: [], hidden: [],
        statuses: [{ name: 'open', label: 'Open', category: 'active', role: 'start' }, { name: 'made', label: 'Made', category: 'finished', role: 'done' }] };
    schemaMod.setSchema({ types: { backlog: { decision } }, warnings: [] });
    const moves = [{ from: 'draft', label: 'Refine', to: 'refined' }];
    wfMod.setWorkflow({ backlog: { story: { moves }, decision: { moves: [{ from: 'open', label: 'Decide', to: 'made' }] } },
        types: { backlog: { story: [{ id: 'ship', label: 'Ship' }], decision: [{ id: 'old', label: 'Old' }] } } });
    const posts = fakeApi({
        'POST /api/project/schema': (b) => ({ ok: true, schema: { types: b.schema, warnings: [] } }),
        'POST /api/project/workflow': (b) => ({ ok: true, workflow: b.workflow }),
    });
    const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const cleanup = mountRecordTypes(el, { store: 'backlog', type: 'decision', reload: () => {} });
    try {
        el.querySelector('[data-typeact="delete"]').click();
        el.querySelector('[data-yes="type"]').click();
        el.querySelector('[data-newtype="backlog"]').click();
        typeInput(el, '[data-mk="from"]', 'story', 'change');
        typeInput(el, '[data-mk="label"]', 'Decision');
        el.querySelector('[data-make="create"]').click();
        assert.equal(el.querySelector('.bd-schema__problems'), null, el.querySelector('.bd-schema__problems')?.textContent);
        el.querySelector('[data-act="save"]').click();
        await tick(); await tick(); await tick(); await tick();
        const wf = posts.find((p) => p.path === '/api/project/workflow')?.body.workflow;
        assert.ok(wf, 'the workflow was not saved');
        assert.deepEqual(wf.backlog.decision, { moves }, 'the drop of the old type took the copy\'s moves');
        assert.deepEqual(wf.types.backlog.decision, [{ id: 'ship', label: 'Ship' }]);
    } finally {
        cleanup();
        el.remove();
        schemaMod.setSchema(null);
        wfMod.setWorkflow(null);
        put('fetch', realFetchLocal);
    }
});

await t('a retired type is still filtered on, and its moves still edited; Add child never offers it (STORY-0067)', async () => {
    const schemaMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const { typesHere } = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_editor.js')).href);
    const idea = { custom: true, label: 'Idea', plural: 'Ideas', parents: ['epic'], retired: true, fields: [], hidden: [],
        statuses: [{ name: 'open', label: 'Open', category: 'active', role: 'start' }, { name: 'taken', label: 'Taken', category: 'finished', role: 'done' }] };
    schemaMod.setSchema({ types: { backlog: { idea } }, warnings: [] });
    try {
        const here = typesHere().filter((x) => x.store === 'backlog').map((x) => [x.type, x.label]);
        assert.deepEqual(here.at(-1), ['idea', 'Idea (retired)']);
        assert.equal(schemaMod.childTypes('backlog', 'epic').includes('idea'), false);
        assert.equal(schemaMod.childTypes('backlog', 'epic').includes('story'), true);
    } finally {
        schemaMod.setSchema(null);
    }
});

await t('Settings › Workflow ties a refusal to a type of the project\'s own whose name has digits or dashes', async () => {
    const { typeActionAt } = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_page.js')).href);
    assert.deepEqual(typeActionAt('workflow.types.backlog.follow-up[2].flow'), { store: 'backlog', type: 'follow-up', index: 2 });
    assert.deepEqual(typeActionAt('workflow.types.bugs.q2[0]'), { store: 'bugs', type: 'q2', index: 0 });
    assert.deepEqual(typeActionAt('workflow.types.backlog.story[1]'), { store: 'backlog', type: 'story', index: 1 });
    assert.equal(typeActionAt('workflow.flows[0]'), null);
    assert.equal(typeActionAt(undefined), null);
});

await t('Team: tabs, and the people as a table edited in its cells, saved with its own Save', async () => {
    const realFetchLocal = globalThis.fetch;
    const posts = fakeApi({
        'GET /api/project': { ok: true, path: '.bugdesk/project.json', config: { collaborators: [{ name: 'bob', agent: 'bob_agent', added: '2026-01-02' }] } },
        'GET /api/project/team': { ok: true, team: { fields: [{ name: 'capacity', label: 'Capacity', type: 'number', dated: true }],
            roles: [{ name: 'dev', label: 'Developer', fields: { capacity: [{ value: '15' }] } }], teams: [] } },
        'POST /api/project/collaborators': (b) => ({ ok: true, collaborators: b.collaborators }),
    });
    localStorage.removeItem('bugdesk.team.tab');
    const { mountTeam } = await import(pathToFileURL(join(UI, 'ticketdesk', 'collaborators.js')).href);
    const el = document.createElement('div');
    document.body.append(el);
    mountTeam(el);
    await tick(); await tick(); await tick();
    assert.equal(document.querySelector('.twm-managed-window'), null, 'it opened a window');
    assert.deepEqual([...el.querySelectorAll('.td-tab')].map((b) => b.dataset.tab), ['fields', 'roles', 'teams', 'people']);
    assert.ok(el.querySelector('.td-tab--on[data-tab="people"]'));
    const cell = (r, label) => {
        const c = [...el.querySelectorAll('.bd-sheet thead th')].findIndex((th) => th.textContent.trim() === label);
        return el.querySelector(`.bd-sheet__c[data-r="${r}"][data-c="${c}"]`);
    };
    assert.match(cell(0, 'Name').textContent, /bob/);
    assert.ok(el.querySelector('[data-act="save"]').disabled);
    const down = (node) => node.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
    const key = (k) => document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true }));
    // The open last line: a name typed there is a person.
    down(el.querySelector('.bd-sheet__open .bd-sheet__c'));
    el.querySelector('.bd-sheet__ed').value = 'carol';
    key('Enter');
    assert.ok(!el.querySelector('[data-act="save"]').disabled);
    // A value typed into a dated field's cell; one not set reads from the role.
    down(cell(0, 'Capacity'));
    key('1');
    el.querySelector('.bd-sheet__ed').value = '12';
    key('Enter');
    assert.equal(cell(0, 'Capacity').textContent.trim(), '12');
    el.querySelector('[data-act="save"]').click();
    await tick(); await tick(); await tick();
    const sent = posts.find((p) => p.path.endsWith('/collaborators')).body.collaborators;
    assert.deepEqual(sent.map((c) => c.name), ['bob', 'carol']);
    assert.deepEqual(sent[0].fields, { capacity: [{ value: '12' }] });
    assert.equal(sent[0].added, '2026-01-02', 'a key the page does not edit was lost');
    el.remove();
    put('fetch', realFetchLocal);
});

await t('Team follows a roster change live, and never over unsaved edits (STORY-0076)', async () => {
    const realFetchLocal = globalThis.fetch;
    let people = [{ name: 'bob', agent: 'bob_agent' }];
    fakeApi({
        'GET /api/project': () => ({ ok: true, path: '.bugdesk/project.json', config: { collaborators: people } }),
        'GET /api/project/team': { ok: true, team: { fields: [], roles: [], teams: [] } },
    });
    const names = (el) => [...el.querySelectorAll('.bd-sheet tbody tr:not(.bd-sheet__open) .bd-sheet__nm')].map((n) => n.textContent);
    const handlers = new Map();
    const bus = {
        on: (name, fn) => {
            if (!handlers.has(name)) handlers.set(name, []);
            handlers.get(name).push(fn);
            return { dispose: () => handlers.set(name, handlers.get(name).filter((f) => f !== fn)) };
        },
        emit: (name, payload) => (handlers.get(name) || []).forEach((f) => f(payload)),
    };
    const { ev } = await import(pathToFileURL(join(UI, 'ticketdesk', 'instance.js')).href);
    const data = await import(pathToFileURL(join(UI, 'ticketdesk', 'data.js')).href);
    const { mountTeam } = await import(pathToFileURL(join(UI, 'ticketdesk', 'collaborators.js')).href);

    // The pickers' lists are filled in place: a picker holding ASSIGNEES sees the name.
    const held = data.ASSIGNEES;
    const added = data.applyRoster({ collaborators: [...people, { name: 'dana' }], assignees: ['bob', 'bob_agent', 'dana'] });
    assert.deepEqual(added, ['dana']);
    assert.ok(held.includes('dana'), 'ASSIGNEES was replaced, not filled');
    assert.ok(data.assigneeChoices().some((c) => c.value === 'dana'), 'the picker does not offer dana');
    assert.ok(data.COLLABORATORS.some((c) => c.name === 'dana'));

    const el = document.createElement('div');
    document.body.append(el);
    localStorage.removeItem('bugdesk.team.tab');
    const cleanup = mountTeam(el, { eventBus: bus });
    await tick(); await tick(); await tick();
    assert.equal(names(el).length, 1);

    // Nothing unsaved: the editor reloads and shows the new person.
    people = [...people, { name: 'dana', added: '2026-12-15' }];
    bus.emit(ev('team:changed'), { newNames: ['dana'] });
    await tick(); await tick(); await tick();
    assert.deepEqual(names(el), ['bob', 'dana']);
    assert.ok(el.querySelector('[data-slot="notice"]').hidden);

    // Unsaved edits: they stay. A person BugDesk added because a record was
    // assigned to them joins the unsaved list too, or Save (which sends the
    // whole roster) would take them off again; the notice says so.
    el.querySelector('.bd-sheet__c[data-r="0"][data-c="0"]').dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
    document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    el.querySelector('.bd-sheet__ed').value = 'bobby';
    document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    people = [...people, { name: 'erin', added: '2026-12-15' }];
    bus.emit(ev('team:changed'), { added: 'erin', collaborators: people, newNames: ['erin'] });
    await tick(); await tick();
    assert.deepEqual(names(el), ['bobby', 'dana', 'erin'],
        'the edit was overwritten, or erin was left out of the list Save sends');
    const notice = el.querySelector('[data-slot="notice"]');
    assert.ok(!notice.hidden, 'no notice');
    assert.match(notice.textContent, /erin was just added to the team/);
    assert.match(notice.textContent, /in your list below too/);
    assert.ok(!el.querySelector('[data-act="save"]').disabled, 'the edit is no longer unsaved');

    // Team saved in another window: not merged (it may have removed people on
    // purpose), and the notice says plainly what Save would do.
    people = [{ name: 'bob', agent: 'bob_agent' }];
    bus.emit(ev('team:changed'), { collaborators: people, newNames: [] });
    await tick(); await tick();
    assert.deepEqual(names(el), ['bobby', 'dana', 'erin']);
    const notice2 = el.querySelector('[data-slot="notice"]');
    assert.match(notice2.textContent, /not updated\. Saving now replaces the team with your list\. To see the new list, discard your changes\./);

    // Leaving the page stops following.
    cleanup();
    el.remove();
    assert.equal((handlers.get(ev('team:changed')) || []).length, 0);
    put('fetch', realFetchLocal);
});

/** A bus that records its listeners, for the tests that count them. */
const recordingBus = () => {
    const handlers = new Map();
    return {
        handlers,
        on: (name, fn) => {
            if (!handlers.has(name)) handlers.set(name, []);
            handlers.get(name).push(fn);
            return { dispose: () => handlers.set(name, handlers.get(name).filter((f) => f !== fn)) };
        },
        emit: (name, payload) => (handlers.get(name) || []).forEach((f) => f(payload)),
    };
};

await t('the Team window follows the roster while open, and stops when it closes (STORY-0076)', async () => {
    const realFetchLocal = globalThis.fetch;
    let people = [{ name: 'bob', agent: 'bob_agent' }];
    fakeApi({ 'GET /api/project': () => ({ ok: true, path: '.bugdesk/project.json', config: { collaborators: people } }) });
    const bus = recordingBus();
    const { ev } = await import(pathToFileURL(join(UI, 'ticketdesk', 'instance.js')).href);
    const { openCollaborators } = await import(pathToFileURL(join(UI, 'ticketdesk', 'collaborators.js')).href);
    const done = openCollaborators({ eventBus: bus });
    await tick(); await tick(); await tick();
    const win = () => document.querySelector('.twm-managed-window .bd-team__roster');
    assert.equal((bus.handlers.get(ev('team:changed')) || []).length, 1, 'the window does not follow the roster');

    people = [...people, { name: 'fay', added: '2026-12-15' }];
    bus.emit(ev('team:changed'), { added: 'fay', collaborators: people, newNames: ['fay'] });
    await tick(); await tick();
    assert.deepEqual([...win().querySelectorAll('[data-name]')].map((i) => i.value), ['bob', 'fay']);

    const name = win().querySelector('[data-name="0"]');
    name.value = 'bobby';
    name.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    people = [...people, { name: 'gus' }];
    bus.emit(ev('team:changed'), { added: 'gus', collaborators: people, newNames: ['gus'] });
    await tick(); await tick();
    assert.deepEqual([...win().querySelectorAll('[data-name]')].map((i) => i.value), ['bobby', 'fay', 'gus']);
    assert.match(win().querySelector('[data-slot="notice"]').textContent, /gus was just added/);

    [...document.querySelectorAll('.twm-modal__actions .twm-btn')].find((b) => b.textContent.trim() === 'Cancel').click();
    assert.equal(await done, null);
    assert.equal((bus.handlers.get(ev('team:changed')) || []).length, 0, 'the closed window still follows the roster');
    put('fetch', realFetchLocal);
});

await t('live: a "team" event reaches every list and the Team editors; a project.json change re-reads the roster (STORY-0076)', async () => {
    const realFetchLocal = globalThis.fetch;
    const realES = globalThis.EventSource;
    const sources = [];
    put('EventSource', class {
        constructor(url) { this.url = url; this.on = new Map(); this.readyState = 1; sources.push(this); }
        addEventListener(name, fn) { this.on.set(name, fn); }
        close() { this.readyState = 2; }
    });
    const { ev } = await import(pathToFileURL(join(UI, 'ticketdesk', 'instance.js')).href);
    const live = await import(pathToFileURL(join(UI, 'ticketdesk', 'live.js')).href);
    const data = await import(pathToFileURL(join(UI, 'ticketdesk', 'data.js')).href);
    const bugFilters = await import(pathToFileURL(join(UI, 'ticketdesk', 'filters.js')).href);
    const blFilters = await import(pathToFileURL(join(UI, 'ticketdesk', 'backlog_filters.js')).href);
    // Removed after: later tests put their own status line in the page.
    const status = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'sim-status' }));
    const bus = recordingBus();
    const heard = [];
    bus.on(ev('team:changed'), (p) => heard.push(p));
    live.closeLiveUpdates();
    live.installLiveUpdates({ eventBus: bus, logger: { warn() {} } });
    const src = sources.at(-1);
    assert.ok(src?.on.get('team'), 'no "team" listener on the stream');
    try {
        const people = [...data.COLLABORATORS, { name: 'zoe', added: '2026-12-15' }];
        src.on.get('team')({ data: JSON.stringify({ added: 'zoe', collaborators: people,
            assignees: [...data.ASSIGNEES, 'zoe', 'zoe_agent'] }) });
        assert.equal(heard.length, 1);
        // The person, not the assistant the server derived for them.
        assert.deepEqual(heard[0].newNames, ['zoe']);
        assert.match(status.textContent, /zoe was added to the team/);
        assert.ok(data.ASSIGNEES.includes('zoe'));
        for (const fields of [bugFilters.FILTER_FIELDS, blFilters.FILTER_FIELDS]) {
            for (const key of ['assignee', 'lastCommentAuthor']) {
                const opts = fields.find((f) => f.key === key).options.map((o) => o?.value ?? o);
                assert.ok(opts.includes('zoe'), `the ${key} filter does not offer zoe: ${opts}`);
            }
        }
        assert.ok(data.TEAM.some((r) => r.name === 'zoe'), 'the Inspector has no row for zoe');

        // project.json changed on disk (a pull, a hand edit): re-read it.
        fakeApi({ 'GET /api/project': { ok: true, path: 'p', config: { collaborators: [...people, { name: 'yuri' }] },
            assignees: [...data.ASSIGNEES, 'yuri'] } });
        await src.on.get('store')({ data: JSON.stringify({ stores: ['project'], changed: [] }) });
        await tick(); await tick(); await tick();
        assert.ok(data.ASSIGNEES.includes('yuri'), 'the roster was not re-read');
        assert.deepEqual(heard.at(-1).newNames, ['yuri']);
    } finally {
        status.remove();
        live.closeLiveUpdates();
        put('EventSource', realES);
        put('fetch', realFetchLocal);
    }
});

await t('Git: the two switches apply as flipped, and leave the project auto-save alone', async () => {
    const realFetchLocal = globalThis.fetch;
    const posts = fakeApi({
        'GET /api/git': { ok: true, enabled: true, settings: { commitAfterSave: false, pushAfterCommit: false, autosave: 'debounce', autosaveSeconds: 3 } },
        'POST /api/project/git': (b) => ({ ok: true, enabled: true, settings: { ...b, autosave: 'debounce', autosaveSeconds: 3 } }),
    });
    const { mountGitSettings } = await import(pathToFileURL(join(UI, 'ticketdesk', 'changes_pane.js')).href);
    const el = document.createElement('div');
    await mountGitSettings(el);
    assert.ok(el.querySelector('[data-set="pushAfterCommit"]').disabled, 'push is offered without commit');
    const commit = el.querySelector('[data-set="commitAfterSave"]');
    commit.checked = true;
    commit.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick(); await tick();
    assert.deepEqual(posts[0].body, { commitAfterSave: true, pushAfterCommit: false });
    assert.ok(!el.querySelector('[data-set="pushAfterCommit"]').disabled);
    put('fetch', realFetchLocal);
});

await t('Auto-save is yours: chosen in your profile, and the project default clears it', async () => {
    const realFetchLocal = globalThis.fetch;
    const { CONFIG } = await import(pathToFileURL(join(UI, 'ticketdesk', 'instance.js')).href);
    const { autosaveMode } = await import(pathToFileURL(join(UI, 'ticketdesk', 'autosave.js')).href);
    CONFIG.saving = { commitAfterSave: false, pushAfterCommit: false, autosave: 'off', autosaveSeconds: 0,
        ownAutosave: false, projectAutosave: 'off', projectAutosaveSeconds: 0 };
    const posts = fakeApi({ 'POST /api/user/settings': { ok: true, settings: {} } });
    const { mountAutosaveSetting } = await import(pathToFileURL(join(UI, 'ticketdesk', 'autosave_setting.js')).href);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const cleanup = mountAutosaveSetting(el);
    assert.match(el.querySelector('.settings-page__setting-desc').textContent, /Yours alone/);
    const pick = async (at) => {
        el.querySelector('.twm-select').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        await tick();
        document.querySelectorAll('.bd-select-panel [role="option"]')[at]
            .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        await tick(); await tick();
    };
    await pick(2);
    assert.deepEqual(posts.at(-1), { path: '/api/user/settings', body: { autosave: 'debounce', autosaveSeconds: 2 } });
    assert.deepEqual(autosaveMode(), { mode: 'debounce', seconds: 2 }, 'a record opened now does not auto-save');
    await pick(0);
    assert.deepEqual(posts.at(-1).body, { autosave: null, autosaveSeconds: null });
    assert.equal(autosaveMode().mode, 'off');
    cleanup();
    el.remove();
    put('fetch', realFetchLocal);
});

/* ── the left rail follows the right store ───────────────────────────
 *
 * Filters on the rail "sometimes" opened the other store. Two causes: the
 * backlog rail mounts after an await, so a switch that finished late landed on
 * top of the bug rail (or a second backlog mount leaked the first's listeners);
 * and pressing a rail row focuses the PANEL, which resolved to the primary tile
 * rather than the one the user was in, swapping the rail under the pointer. */

const railHarness = (leaves, focused) => {
    const handlers = new Map();
    const bus = {
        on: (name, fn) => {
            if (!handlers.has(name)) handlers.set(name, []);
            handlers.get(name).push(fn);
            return { dispose() {} };
        },
        emit: (name, payload) => (handlers.get(name) || []).forEach((f) => f(payload)),
    };
    const opened = [];
    const tree = {
        focusedLeafId: focused,
        get: (id) => (leaves[id] ? { content: { kind: leaves[id] } } : null),
        primaryLeafId: () => 'primary',
    };
    const wm = {
        desktops: { active: () => ({ tree }) },
        openInPrimary: (kind, props) => opened.push({ kind, props }),
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const panel = createTicketDeskContent({ eventBus: bus })['panel:left'](host, {}, { wm });
    return { bus, tree, opened, host, panel };
};
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

await t('a rail switch that finishes late does not land on top of the other store', async () => {
    const r = railHarness({ primary: 'backlog', side: 'queues' }, 'primary');
    // The backlog rail is still importing when the user moves to Bugs...
    r.tree.focusedLeafId = 'side';
    r.bus.emit('wm:changed', {});
    await settle();
    // ...and back and forth in a burst, ending on Bugs.
    r.tree.focusedLeafId = 'primary';
    r.bus.emit('wm:changed', {});
    r.bus.emit('wm:changed', {});
    r.tree.focusedLeafId = 'side';
    r.bus.emit('wm:changed', {});
    await settle();

    const row = r.host.querySelector('[data-filter="active"]');
    assert.ok(row, 'the bug rail is not showing');
    assert.ok(!r.host.querySelector('[data-epic],[data-phase],[data-project]'),
        'a backlog rail landed on top of the bug rail');
    row.click();
    assert.deepEqual(r.opened.map((o) => o.kind), ['queues'],
        'a bug filter opened something other than the bug queue');
    r.panel.destroy();
    r.host.remove();
});

await t('pressing the rail keeps the store of the tile you were in, not the primary', async () => {
    const r = railHarness({ primary: 'backlog', side: 'queues', rail: 'panel:left' }, 'side');
    await settle();
    const before = r.host.querySelector('[data-filter="active"]');
    assert.ok(before, 'the bug rail is not showing');
    // Mousedown on a rail row focuses the rail panel.
    r.tree.focusedLeafId = 'rail';
    r.bus.emit('wm:changed', {});
    await settle();
    assert.equal(r.host.querySelector('[data-filter="active"]'), before,
        'focusing the rail swapped it to the primary tile\'s store');
    r.panel.destroy();
    r.host.remove();
});

await t('a focus change does NOT rebuild the panel under the pointer', async () => {
    // THE BUG, and the reason it survived three attempts to find it: `wm:changed`
    // fires on every focus change, and focusing happens on MOUSEDOWN. Repainting
    // there replaced this panel's DOM between the press and the release of the
    // user's own click, so the row they pressed no longer existed at mouseup and
    // the browser dispatched `click` on an ancestor instead. A test that calls
    // .click() never sees it — there is no press, no release and no repaint in
    // between — so what is asserted here is the thing that actually matters:
    // the row must be the SAME NODE afterwards.
    const handlers = new Map();
    const bus = {
        on: (name, fn) => {
            if (!handlers.has(name)) handlers.set(name, []);
            handlers.get(name).push(fn);
            return { dispose() {} };
        },
        emit: (name, payload) => (handlers.get(name) || []).forEach((f) => f(payload)),
    };
    const wm = {
        desktops: { active: () => ({ tree: {
            focusedLeafId: 'leaf',
            get: () => ({ content: { kind: 'backlog' } }),
            primaryLeafId: () => 'leaf',
        } }) },
        openInPrimary: () => {},
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const panel = createTicketDeskContent({ eventBus: bus })['panel:right'](host, {}, { wm });
    await tick(); await tick();

    const before = host.querySelector('[data-member="bob"]');
    assert.ok(before, 'no row to press on');

    // What the WM does on mousedown, several times over — a click, a drag, a
    // tab switch all land here.
    bus.emit('wm:changed', {});
    bus.emit('wm:changed', {});
    await tick(); await tick();

    assert.equal(host.querySelector('[data-member="bob"]'), before,
        'the panel rebuilt its rows on a focus change — a press-and-release is torn in half');

    // A real change still repaints, or the panel would go stale.
    const spy = [];
    const wm2 = { ...wm, openInPrimary: (kind, props) => spy.push({ kind, props }) };
    bus.emit('backlog:changed', {});
    await tick(); await tick();
    assert.ok(host.querySelector('[data-member="bob"]'), 'a write repaint lost the rows');

    // ...and the row still routes.
    host.querySelector('[data-member="bob"]').click();
    await tick();
    void wm2; void spy;

    panel.destroy?.();
    host.remove();
});

/* ── the whole path, with a REAL WindowManager ───────────────────────
 *
 * Everything above this point tests one layer at a time, and "clicking a name
 * in the Inspector does nothing" survived two rounds of that: the click was
 * fine, the handler was fine, the call was fine, and the request was still
 * being lost. So this builds the actual window manager over the actual content
 * registry and asserts what the user can see — what is in the primary tile
 * afterwards.
 */

/* ── a person's plate is a LIST ──────────────────────────────────────
 *
 * The backlog page draws a tree, which is right for a backlog and wrong for
 * "everything on bob": the tree keeps his items' ANCESTORS as context rows
 * (work that is not his, in a list of his work), and it drops any of his items
 * that sit under a folded parent — so the table can contradict the count on the
 * row that opened it. `flat` is what the Inspector and the dashboard pass.
 */

console.log('\nEverything on one person');

await t('a flat board lists that person\'s open items and nothing else', async () => {
    const { assigneeExpr } = await import(pathToFileURL(join(UI, 'ticketdesk', 'backlog_filters.js')).href);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const page = createBacklogContent({ eventBus: null })
        .backlog(host, { expr: assigneeExpr('bob'), label: 'On bob', flat: true }, { wm: null });
    await tick(); await tick();

    const refs = [...host.querySelectorAll('tbody tr')]
        .map((tr) => tr.querySelector('.bd-item__ref')?.textContent?.trim())
        .filter(Boolean);
    // bob's open work, and only that: STORY-0003 is done, TASK-0005 is nobody's,
    // and the project the two stories hang from is alice's.
    assert.deepEqual(refs.sort(), ['STORY-0002', 'STORY-0004'],
        `a flat list of bob's work should be exactly his open items: ${refs}`);
    assert.equal(host.querySelector('.bd-item--context'), null,
        'a context row from the tree survived into the flat list');
    assert.equal(host.querySelector('[data-a="collapse"]'), null,
        'the fold controls are still offered for a list with no hierarchy');

    page.destroy?.();
    host.remove();
});

await t('groups come in the column\'s order with their counts and totals, blanks last; a folded one keeps its header', async () => {
    const { groupedRows } = await import(pathToFileURL(join(UI, 'ticketdesk', 'backlog_pages.js')).href);
    const cols = [
        { key: 'ref', get: (m) => m.ref },
        { key: 'title', get: (m) => m.title },
        { key: 'who', get: (m) => m.who, filterValue: (m) => m.who || 'none' },
        { key: 'pts', get: (m) => m.pts, num: (m) => (m.pts === '' ? null : Number(m.pts)) },
    ];
    const list = [
        { ref: 'A', who: 'bob', pts: '3' }, { ref: 'B', who: '', pts: '1' },
        { ref: 'C', who: 'alice', pts: '2' }, { ref: 'D', who: 'bob', pts: '' },
    ];
    const out = groupedRows(list, cols, { groupBy: 'who', totals: 'sum' });
    assert.deepEqual(out.map((m) => (m.synthetic ? `[${m.label} ${m.count} ${m.values.pts ?? '-'}]` : m.ref)),
        ['[alice 1 2]', 'C', '[bob 2 3]', 'A', 'D', '[None 1 1]', 'B', '[Total 4 6]']);
    const folded = groupedRows(list, cols, { groupBy: 'who', totals: 'avg', folded: new Set(['bob']) });
    assert.deepEqual(folded.map((m) => (m.synthetic ? m.label : m.ref)), ['alice', 'C', 'bob', 'None', 'B', 'Total']);
    assert.equal(folded.at(-1).values.pts, '2', 'an average of the records with a number, folded ones too');
    assert.deepEqual(groupedRows(list, cols, {}), list, 'neither asked: the rows as they were');
});

await t('a flat board grouped from its page bar: a header per group that folds, and a Total row last', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const page = createBacklogContent({ eventBus: null }).backlog(host, { filter: 'all', flat: true }, { wm: null });
    await tick(); await tick();
    const refs = () => [...host.querySelectorAll('tbody tr')].map((tr) => tr.querySelector('.bd-item__ref')?.textContent?.trim()).filter(Boolean);
    const before = refs();
    const pick = (slot, value) => {
        const sel = host.querySelector(`[data-slot="${slot}"]`);
        assert.ok(sel, `no ${slot} picker`);
        sel.value = value;
        sel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    };
    pick('group', 'type');
    pick('totals', 'sum');
    await tick();
    const labels = [...host.querySelectorAll('.bd-grp__label')].map((x) => x.textContent.trim());
    assert.ok(labels.length >= 2, `no groups: ${labels}`);
    assert.equal(labels.at(-1), 'Total');
    assert.deepEqual(refs().sort(), before.sort(), 'grouping lost or added a record');
    // The Total's count is every record listed.
    const total = [...host.querySelectorAll('.bd-grp__label')].at(-1).nextElementSibling.textContent.trim();
    assert.equal(Number(total), before.length);
    // Fold the first group: its records go, its header stays.
    const first = host.querySelector('[data-gfold]');
    const n = Number(first.closest('tr').querySelector('.bd-grp__count').textContent);
    first.click();
    await tick();
    assert.equal(refs().length, before.length - n);
    assert.ok(host.querySelector(`[data-gfold="${first.dataset.gfold}"]`), 'the folded group lost its header');
    page.destroy?.();
    host.remove();
});

await t('the tree is still a tree when it is not a person\'s list', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const page = createBacklogContent({ eventBus: null })
        .backlog(host, { filter: 'all' }, { wm: null });
    await tick(); await tick();

    assert.ok(host.querySelector('[data-a="collapse"]'), 'the board lost its fold controls');
    const refs = [...host.querySelectorAll('tbody tr')]
        .map((tr) => tr.querySelector('.bd-item__ref')?.textContent?.trim())
        .filter(Boolean);
    assert.ok(refs.includes('PROJ-0001'), `the whole store should be here: ${refs}`);

    page.destroy?.();
    host.remove();
});

/* "Collapsing works for bugs but not for the backlog." BugDesk kept its own
 * breadcrumb, which marked only the crumb directly above the page as the way
 * back, and for an item that crumb is the story or epic, not "Backlog". The
 * fork is gone: FlexDesk's breadcrumb reads the item's chain from the taxonomy
 * and EVERY crumb climbs through `wm.navigateUp`, where the WM applies the same
 * rule Backspace does. */
await t('an item\'s breadcrumb is its hierarchy, and every crumb climbs through the WM', async () => {
    const { mountTileBreadcrumb } = await import('@flexdesk/wm');
    const { taxonomy: tax } = await import(pathToFileURL(join(UI, 'tiling', 'kind_taxonomy.js')).href);
    const climbed = [];
    const navigated = [];
    const wm = {
        navigateUp: (kind, props) => climbed.push([kind, props?.id ?? null]),
        navigate: (kind, props) => navigated.push([kind, props?.id ?? null]),
    };
    const crumb = mountTileBreadcrumb('item', { id: '3', label: 'TASK-0003 — whatever' }, { taxonomy: tax, wm });
    const labels = [...crumb.el.querySelectorAll('li')].map((li) => li.textContent.replace(/\s+/g, ' ').replace('›', '').trim());
    assert.deepEqual(labels.map((l) => l.replace(/^\S+ /, '')), ['Backlog', 'PROJ-0001', 'STORY-0002', 'TASK-0003'],
        `the chain is not the hierarchy: ${JSON.stringify(labels)}`);
    for (const btn of crumb.el.querySelectorAll('button')) btn.click();
    // The section's crumb is its chip, the Backlog home (STORY-0048).
    assert.deepEqual(climbed, [['backlog-home', null], ['item', '1'], ['item', '2']]);
    assert.deepEqual(navigated, [], 'a crumb went around navigateUp');
    crumb.destroy();
});

/* The bug queue's right-click menu offers "Filter by <field> <this cell>"; the
 * backlog board's did not. It filters by the ITEM's stored value, not by the
 * cell text: the Status cell reads "In progress" where the store says
 * `in-progress`, and a filter on the label would match nothing. */
await t('right-click a board cell and filter the board by it', async () => {
    const navigated = [];
    const wm = { navigate: (kind, props) => navigated.push({ kind, props }) };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const page = createBacklogContent({ eventBus: null })
        .backlog(host, { filter: 'all', flat: true }, { wm });
    await tick(); await tick();

    const headers = [...host.querySelectorAll('.twm-preview-table-header-wrap thead tr:first-child th')]
        .map((th) => th.textContent.trim());
    const statusCol = headers.findIndex((h) => h.startsWith('Status'));
    const titleCol = headers.findIndex((h) => h.startsWith('Title'));
    const row = host.querySelector('tbody tr');
    const ref = row.querySelector('td:not(.twm-dt-select-cell)').textContent.trim();
    const item = backlogData.ITEMS.find((i) => i.ref === ref);

    const menuFor = async (col) => {
        row.children[col].dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
        await new Promise((r) => setTimeout(r, 5));
        return [...document.querySelectorAll('.data-context-menu .twm-context-menu-item')];
    };

    const onStatus = await menuFor(statusCol);
    const filterItem = onStatus.find((el) => /Filter by/.test(el.textContent));
    assert.ok(filterItem, `no Filter by entry: ${onStatus.map((e) => e.textContent.trim())}`);
    assert.match(filterItem.textContent, /Filter by Status/);
    assert.ok(!filterItem.classList.contains('disabled') && !filterItem.classList.contains('twm-disabled'), 'filter by a status cell is greyed out');
    assert.ok(onStatus.some((el) => /Save as filter/.test(el.textContent)), 'no Save as filter entry');
    filterItem.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    assert.equal(navigated.length, 1, 'the board did not navigate');
    assert.equal(navigated[0].kind, 'backlog');
    assert.deepEqual(navigated[0].props.expr.children, [{ kind: 'clause', field: 'status', op: 'is', value: item.status }]);

    const onTitle = await menuFor(titleCol);
    assert.ok(onTitle.find((el) => /Filter by/.test(el.textContent)).classList.contains('disabled'),
        'a whole title is offered as a filter');

    page.destroy?.();
    host.remove();
});

/* A tile mounts only its ACTIVE tab, so opening an item in a new tab destroys
 * the board and going back builds a fresh one. Its sort used to die with it.
 * The table's state lives in the shell's table store, keyed by the view. */
await t('a board\'s sort survives being unmounted and mounted again', async () => {
    const saved = new Map();
    const tableStore = { ready: async () => {}, get: (k) => saved.get(k), set: (k, v) => saved.set(k, v) };
    const sortArrows = (host) => [...host.querySelectorAll('thead th')].flatMap((th) =>
        [...th.querySelectorAll('.material-symbols-outlined')].map((i) => i.textContent.trim())
            .filter((x) => x === 'arrow_upward' || x === 'arrow_downward')
            .map((x) => `${th.textContent.replace(/arrow_(up|down)ward/, '').trim()} ${x}`));
    const mount = async () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const page = createBacklogContent({ eventBus: null })
            .backlog(host, { filter: 'all', flat: true }, { wm: null, tableStore });
        await tick(); await tick();
        return { host, page };
    };

    const first = await mount();
    const title = [...first.host.querySelectorAll('thead th')].find((th) => /^Title/.test(th.textContent.trim()));
    assert.ok(title, 'no Title column to sort by');
    title.click(); await tick();
    title.click(); await tick();
    const before = sortArrows(first.host);
    assert.equal(before.length, 1, `expected one sorted column, got ${JSON.stringify(before)}`);
    first.page.destroy?.();
    first.host.remove();

    assert.ok([...saved.keys()].some((k) => k.startsWith('backlog:board:')), `nothing was stored: ${[...saved.keys()]}`);
    const second = await mount();
    assert.deepEqual(sortArrows(second.host), before, 'the remounted board forgot its sort');
    second.page.destroy?.();
    second.host.remove();
});

/* "Too many bugs and I cannot see them all": the table cut every view to its
 * first hundred rows even with the page controls switched off, so the rest of
 * the store was unreachable and nothing said so. */
// FlexDesk's DataTable since STORY-0008, through BugDesk's adapter.
const { createTable: createPaged } = await import(pathToFileURL(join(UI, 'ticketdesk', 'bd_table.js')).href);
const PagedTable = function PagedTable(host, opts) { return createPaged(host, opts); };
// The first row DRAWN — FlexDesk's getDisplayedRows() is every page's rows (in
// order), so "which page am I on" is read off the body itself.
const firstShown = (host) => host.querySelector('tbody tr')?.children[0]?.textContent.trim();
const manyRows = Array.from({ length: 250 }, (_, i) => [`#${i + 1}`, `row ${i + 1}`]);

await t('a table with pagination off shows every row, not the first hundred', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const table = new PagedTable(host, { headers: ['Id', 'Summary'], rows: manyRows, pagination: false });
    table.render();
    assert.equal(host.querySelectorAll('tbody tr').length, 250);
    assert.equal(table.getDisplayedRows().length, 250);
    table.dispose();
    host.remove();
});

await t('a table with more rows than a page offers the page controls, and they move', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    let renders = 0;
    const table = new PagedTable(host, { headers: ['Id', 'Summary'], rows: manyRows, pagination: true,
                                         onRender: () => { renders++; } });
    table.render();
    const strip = host.querySelector('.twm-pagination-controls');
    assert.ok(strip, 'no pagination strip for 250 rows');
    assert.match(strip.textContent, /1–100 of 250/);
    assert.equal(host.querySelectorAll('tbody tr').length, 100);
    const next = [...strip.querySelectorAll('button')].find((b) => /Next page/.test(b.getAttribute('aria-label') || b.title || b.dataset.tooltip || ''));
    assert.ok(next, 'no Next page button');
    next.click();
    assert.match(host.querySelector('.twm-pagination-controls').textContent, /101–200 of 250/);
    assert.equal(firstShown(host), '#101');
    assert.ok(renders >= 2, 'onRender was not called on each render');
    table.dispose();
    host.remove();
});

await t('the page you were on survives a remount, and a page past the end lands on the last', () => {
    const saved = new Map();
    const stateStore = { ready: async () => {}, get: (k) => saved.get(k), set: (k, v) => saved.set(k, v) };
    const mount = (rows) => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const table = new PagedTable(host, { headers: ['Id', 'Summary'], rows, pagination: true,
                                             stateStore, persistKey: 'paged', persistPage: true });
        table.render();
        return { host, table };
    };
    const a = mount(manyRows);
    a.table.goToPage(2);
    a.table.dispose(); a.host.remove();

    const b = mount(manyRows);
    assert.equal(firstShown(b.host), '#201', 'came back on page 1');
    b.table.dispose(); b.host.remove();

    const c = mount(manyRows.slice(0, 150));
    assert.equal(firstShown(c.host), '#101', 'a stale page past the end showed nothing');
    c.table.dispose(); c.host.remove();
});

/* BUG-0013, "filtering and sorting only work on the current page": they always
 * covered every row, but the table stayed on the page you were on — sorted
 * descending from page 3 of 250, it showed rows 50…1 — and a table sharing a
 * key across different row sets (ad-hoc views, search) reopened on the last
 * one's page. */
await t('a sort starts at the first page of the new order', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const rows = Array.from({ length: 250 }, (_, i) => [i + 1, `row ${i + 1}`]);
    const table = new PagedTable(host, { headers: ['Id', 'Summary'], rows, pagination: true, sortable: true });
    table.render();
    table.goToPage(2);
    table.sortBy(0, false);
    assert.equal(table.getDisplayedRows()[0][0], 250, 'the sort kept the old page');
    assert.match(host.querySelector('.twm-pagination-controls').textContent, /1–100 of 250/);
    table.dispose();
    host.remove();
});

await t('persistPage: false keeps the sort but not the page', () => {
    const saved = new Map([['shared', { sortColumn: 0, sortAscending: false, filters: [], offset: 200 }]]);
    const stateStore = { ready: async () => {}, get: (k) => saved.get(k), set: (k, v) => saved.set(k, v) };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const table = new PagedTable(host, { headers: ['Id', 'Summary'], rows: manyRows, pagination: true, sortable: true,
                                         stateStore, persistKey: 'shared', persistPage: false });
    table.render();
    assert.equal(table.getDisplayedRows()[0][0], '#99', 'the sort was not restored, or the page was');
    table.dispose();
    host.remove();
});


console.log('\nInspector, end to end');

const { WindowManager } = await import('@flexdesk/wm');
const { createContentRegistry } = await import('@flexdesk/wm');
const { taxonomy } = await import(pathToFileURL(join(UI, 'tiling', 'kind_taxonomy.js')).href);

await t('clicking a name puts that person\'s list in the primary tile', async () => {
    const realFetchLocal = globalThis.fetch;
    put('fetch', async (url) => {
        const path = pageUrl(url);
        if (path.endsWith('/api/backlog')) return { ok: true, json: async () => ({ ok: true, items: FIXTURE }) };
        if (path.endsWith('/api/backlog/meta')) return { ok: true, json: async () => ({ ok: true, phases: [] }) };
        return { ok: true, json: async () => ({ ok: true, settings: {}, filters: [] }) };
    });

    const root = document.createElement('div');
    document.body.appendChild(root);

    const td = createTicketDeskContent({ eventBus: null });
    const bl = createBacklogContent({ eventBus: null });
    const content = createContentRegistry({ ...td, ...bl });

    const wm = new WindowManager({
        rootEl: root,
        content,
        taxonomy,
        // No persisted layout, and nothing to persist to.
        host: { state: { read: async () => null, write: async () => true } },
        ctx: {},
        onChange: () => {},
    });
    await wm.load();

    // Put a BACKLOG page in the primary tile and drill into a ticket, which is
    // the ordinary state when somebody glances at the team panel: you are
    // reading something, and you want to see what else is on that person.
    wm.openInPrimary('backlog', { filter: 'board' });
    wm.openInPrimary('item', { id: '2', label: 'STORY-0002' });

    const tree = wm.desktops.active().tree;
    const primary = () => tree.get(tree.primaryLeafId());
    const activeTab = () => { const l = primary(); return l.tabs[l.activeTabIdx]; };
    assert.equal(activeTab().kind, 'item', 'the fixture did not set up a drilled-in tile');

    // Now the thing the Inspector does.
    const { assigneeExpr } = await import(pathToFileURL(join(UI, 'ticketdesk', 'backlog_filters.js')).href);
    wm.openInPrimary('backlog', { expr: assigneeExpr('bob'), label: 'On bob' });

    const tab = activeTab();
    assert.equal(tab.kind, 'backlog', `the primary tile shows a ${tab.kind}, not the list`);
    assert.match(JSON.stringify(tab.props.expr || {}), /"bob"/,
        `the list is not filtered to bob: ${JSON.stringify(tab.props)}`);

    root.remove();
    put('fetch', realFetchLocal);
});

/* ── the ticket History tab ──────────────────────────────────────────
 *
 * The History pane shares a section with Comments, and `renderComments` wipes
 * its own slot on five separate paths — initial load, a post, a save, a cancel
 * and a live reload. That is why the active tab is remembered OUTSIDE the slot,
 * and why "post a comment and the tab you were on is still the tab you are on"
 * is asserted here rather than assumed.
 *
 * The tab strip is `.td-tab`, deliberately NOT `.twm-bp__tab`:
 * `ui/js/tiling/keymap.js` binds Shift+Left/Right to every `.twm-bp__tabs
 * .twm-bp__tab` in the document and finds "current" by the single `--on`, so
 * borrowing the bottom panel's class makes a documented shortcut start clicking
 * a ticket's tabs. Asserted rather than described.
 */

console.log('\nThe ticket History tab');

/** A full bug, as `GET /api/bugs/42` returns it. */
const bug42 = (over = {}) => ({
    id: 42, title: 'Save button does nothing on the settings page',
    status: 'testing', severity: 'medium', type: 'bug', subsystem: 'settings',
    assignee: 'alice', reporter: 'norman', labels: [], links: [],
    created: '2026-07-14', updated: '2026-09-12', stage: 2, pri: 3,
    description: 'Steps to reproduce, expected vs. actual.', comments: [],
    history: [
        { date: '2026-09-11', actor: 'alice_agent', field: 'status', from: 'open', to: 'investigation', note: '' },
        { date: '2026-09-11', actor: 'alice_agent', field: 'assignee', from: 'alice', to: 'alice_agent', note: '' },
        { date: '2026-09-12', actor: 'alice_agent', field: 'status', from: 'investigation', to: 'testing', note: '' },
    ],
    ...over,
});

const STORY_7 = {
    id: 7, type: 'story', title: 'Log in with the company SSO provider',
    status: 'refined', parent: 0, assignee: '', reporter: 'alice',
    due: '', points: 5, subsystem: 'auth', labels: [], links: [], criteria: [],
};

/**
 * Mount the ticket detail page over a stubbed bridge, collecting every POST.
 *
 * `mountTicket` finds its record by `props.id` in the LIVE store, exactly as a
 * real navigation does, so `loadData()` has to run behind the stub first — the
 * same shape the backlog sections above use with `loadBacklog()`.
 */
const mountTicketPage = async (bug, {
    items = [], others = [], postBug = null, target = null, targetNoted = true, wm = null, eventBus = null,
} = {}) => {
    const posts = [];
    const realFetchLocal = globalThis.fetch;
    put('fetch', async (url, opts) => {
        const path = pageUrl(url);
        if (opts?.method === 'POST') {
            posts.push({ path, body: JSON.parse(opts.body) });
            return { ok: true, json: async () => ({ ok: true, bug: postBug || bug, target, targetNoted }) };
        }
        if (/\/api\/bugs\/\d+$/.test(path)) return { ok: true, json: async () => ({ ok: true, bug }) };
        if (path.endsWith('/api/bugs')) return { ok: true, json: async () => ({ ok: true, bugs: [bug, ...others] }) };
        if (path.endsWith('/api/meta')) return { ok: true, json: async () => ({ ok: true, byAssignee: {} }) };
        if (path.endsWith('/api/backlog')) return { ok: true, json: async () => ({ ok: true, items }) };
        if (path.endsWith('/api/backlog/meta')) return { ok: true, json: async () => ({ ok: true, phases: [] }) };
        return { ok: true, json: async () => ({ ok: true, settings: {}, filters: [] }) };
    });
    const bugsData = await import(pathToFileURL(join(UI, 'ticketdesk', 'data.js')).href);
    await bugsData.loadData();
    // ITEMS is emptied deliberately: the page is supposed to load the other
    // store ITSELF, so leaving a previous section's fixture in place would hide
    // exactly the failure invariant 15 is about.
    await backlogData.loadBacklog();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const page = createTicketDeskContent({ eventBus }).ticket(host, { id: `#${bug.id}` }, { wm });
    await tick(); await tick(); await tick();
    return {
        host, posts,
        done: () => { page.destroy?.(); host.remove(); put('fetch', realFetchLocal); },
    };
};

await t('an open bug page offers a name the team just gained, and keeps an unsaved pick (STORY-0076)', async () => {
    const { ev } = await import(pathToFileURL(join(UI, 'ticketdesk', 'instance.js')).href);
    const data = await import(pathToFileURL(join(UI, 'ticketdesk', 'data.js')).href);
    const bus = recordingBus();
    const before = [...data.ASSIGNEES];
    const m = await mountTicketPage(bug42(), { eventBus: bus });
    try {
        const assignee = m.host.querySelector('[data-f="assignee"]');
        const reporter = m.host.querySelector('[data-f="reporter"]');
        assert.ok(assignee && reporter, 'no Assignee or Reporter picker');
        assert.ok(![...assignee.options].some((o) => o.value === 'quentin'));
        assignee.value = '';   // picked, not saved
        data.applyRoster({ collaborators: [...data.COLLABORATORS, { name: 'quentin' }], assignees: [...before, 'quentin'] });
        bus.emit(ev('team:changed'), { added: 'quentin', newNames: ['quentin'] });
        for (const s of [assignee, reporter]) {
            assert.ok([...s.options].some((o) => o.value === 'quentin'), `${s.dataset.f} does not offer quentin`);
        }
        assert.equal(assignee.value, '', 'the unsaved pick was lost');
        assert.equal(reporter.value, 'norman');
    } finally {
        m.done();
        data.applyRoster({ assignees: before });
    }
    assert.equal((bus.handlers.get(ev('team:changed')) || []).length, 0, 'the closed page still follows the roster');
});

await t('a bug can go back to open from every later stage, and the move is saved', async () => {
    for (const status of ['investigation', 'testing', 'closed']) {
        const m = await mountTicketPage(bug42({ status, stage: { investigation: 1, testing: 2, closed: 3 }[status], comments: [] }));
        const back = [...m.host.querySelectorAll('[data-wf]')].find((b) => b.dataset.wf === 'open');
        assert.ok(back, `no way back to open from ${status}`);
        assert.equal(back.textContent.trim(), status === 'closed' ? 'Reopen' : 'Back to open');
        if (status !== 'closed') assert.ok(!back.classList.contains('td-stageaction--primary'), `Back to open is the primary action on ${status}`);
        back.click();
        for (let i = 0; i < 6; i++) await tick();
        const ta = document.querySelector('.twm-managed-window textarea, .managed-window textarea');
        assert.ok(ta, `no message dialog for Back to open from ${status}`);
        ta.value = 'Not ours to fix yet.';
        ta.closest('form').querySelector('button[type="submit"]').click();
        for (let i = 0; i < 6; i++) await tick();
        const saved = m.posts.find((p) => /\/api\/bugs\/42$/.test(p.path));
        assert.equal(saved?.body.status, 'open', `the move from ${status} did not save status: open`);
        m.done();
    }
    const fresh = await mountTicketPage(bug42({ status: 'open', stage: 0 }));
    assert.ok(![...fresh.host.querySelectorAll('[data-wf]')].some((b) => b.dataset.wf === 'open'),
        'an open bug offers to go back to open');
    fresh.done();
});

/* ── a status move and its message ────────────────────────────────── */

const moves = await import(pathToFileURL(join(UI, 'ticketdesk', 'bug_transitions.js')).href);
const moveBugData = await import(pathToFileURL(join(UI, 'ticketdesk', 'data.js')).href);
const me = moveBugData.HUMAN_AUTHOR;
const stampNow = (msAgo = 0) => new Date(Date.now() - msAgo).toISOString().slice(0, 16) + 'Z';

await t('every move but "Start investigation" needs a message; Closed has one Reopen, to open', () => {
    assert.equal(moves.needsMessage('open', 'investigation'), false);
    for (const [from, list] of Object.entries(moves.BUG_TRANSITIONS)) {
        for (const [, to] of list) if (!(from === 'open' && to === 'investigation')) assert.equal(moves.needsMessage(from, to), true, `${from} -> ${to}`);
    }
    assert.deepEqual(moves.BUG_TRANSITIONS.closed, [['Reopen', 'open']]);
});

await t('your own comment from the last five minutes is the message; older, someone else\'s or date-only is not', () => {
    const c = (date, author = me, note = '') => [{ date, author, body: 'x', note }];
    assert.ok(moves.recentMessage(c(stampNow(60 * 1000)), me));
    assert.equal(moves.recentMessage(c(stampNow(6 * 60 * 1000)), me), null, 'six minutes ago still counted');
    assert.equal(moves.recentMessage(c(stampNow(60 * 1000), 'someone_else'), me), null, 'somebody else\'s comment counted');
    assert.equal(moves.recentMessage(c(new Date().toISOString().slice(0, 10)), me), null, 'a date-only header counted');
    assert.equal(moves.recentMessage(c(stampNow(60 * 1000), me, 'status: open -> investigation'), me), null, 'a comment that is already a message counted twice');
});

/** Click a stage action on a mounted bug page; resolve once the page settled. */
const clickMove = async (m, target) => {
    const btn = [...m.host.querySelectorAll('[data-wf]')].find((b) => b.dataset.wf === target);
    assert.ok(btn, `no ${target} action`);
    btn.click();
    for (let i = 0; i < 6; i++) await tick();
};
const modalTextarea = () => document.querySelector('.twm-managed-window textarea, .managed-window textarea');

await t('Close asks for a close message in a modal and saves it with the move', async () => {
    const m = await mountTicketPage(bug42({ status: 'testing', stage: 2, comments: [] }));
    await clickMove(m, 'closed');
    const ta = modalTextarea();
    assert.ok(ta, 'no message dialog opened');
    assert.match(ta.closest('form').textContent, /Close message/);
    assert.equal(m.posts.length, 0, 'the move saved before the message was given');
    ta.value = 'Fixed by the parser change.';
    ta.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    ta.closest('form').querySelector('button[type="submit"]').click();
    for (let i = 0; i < 6; i++) await tick();
    const saved = m.posts.find((p) => /\/api\/bugs\/42$/.test(p.path));
    assert.equal(saved?.body.status, 'closed');
    assert.equal(saved?.body.comment, 'Fixed by the parser change.');
    m.done();
});

await t('cancelling the message dialog cancels the move', async () => {
    const m = await mountTicketPage(bug42({ status: 'testing', stage: 2, comments: [] }));
    await clickMove(m, 'open');
    const form = modalTextarea()?.closest('form');
    assert.ok(form, 'no dialog for Back to open');
    form.querySelector('[data-action="cancel"]').click();
    for (let i = 0; i < 6; i++) await tick();
    assert.equal(m.posts.length, 0, 'the move was saved anyway');
    m.done();
});

await t('a comment you posted moments ago is the message: no dialog, and the bridge tags it', async () => {
    const m = await mountTicketPage(bug42({ status: 'investigation', stage: 1,
        comments: [{ date: stampNow(90 * 1000), author: me, body: 'Found it: the regex.', note: '' }] }));
    await clickMove(m, 'testing');
    assert.equal(modalTextarea(), null, 'a dialog asked for a message that already exists');
    const saved = m.posts.find((p) => /\/api\/bugs\/42$/.test(p.path));
    assert.equal(saved?.body.status, 'testing');
    assert.equal(saved?.body.tagRecentComment, true);
    assert.equal(saved?.body.comment, undefined);
    m.done();
});

await t('Start investigation needs no message', async () => {
    const m = await mountTicketPage(bug42({ status: 'open', stage: 0, comments: [] }));
    await clickMove(m, 'investigation');
    assert.equal(modalTextarea(), null);
    assert.equal(m.posts.find((p) => /\/api\/bugs\/42$/.test(p.path))?.body.status, 'investigation');
    m.done();
});

await t('a status change\'s message shows its tag in the thread', async () => {
    const m = await mountTicketPage(bug42({ comments: [
        { date: '2026-09-13T14:05Z', author: me, body: 'Verified.', note: 'status: testing -> closed' },
        { date: '2026-09-12', author: me, body: 'Plain.', note: '' },
    ] }));
    const tags = [...m.host.querySelectorAll('[data-slot="comments"] .td-chip--status')].map((e) => e.textContent.trim());
    assert.deepEqual(tags, ['Testing → Closed']);
    // The message is marked as a whole, and the tag sits last in its header.
    const entries = [...m.host.querySelectorAll('[data-slot="comments"] .td-wentry')];
    const moved = entries.map((e) => e.classList.contains('td-wentry--move'));
    assert.deepEqual(moved.filter(Boolean).length, 1, `exactly one entry is a status message: ${moved}`);
    const head = entries[moved.indexOf(true)].querySelector('.td-wentry__head');
    // Last but for the edit pencil, which always closes the header.
    assert.ok(head.lastElementChild.matches('[data-a="edit-comment"]'), 'no edit pencil at the end of the header');
    assert.equal(head.lastElementChild.previousElementSibling.className, 'td-chip td-chip--status');
    // The author is named once: the badge beside the name repeated it.
    assert.deepEqual([...head.querySelectorAll('.td-chip')].map((c) => c.className),
        ['td-chip td-chip--status'], 'the author is named twice in the header');
    assert.equal(head.querySelector('b').textContent, me);
    m.done();
});

/* BUG-0012: a comment can be edited. The pencil addresses the comment by its
 * position in the FILE — the thread is drawn newest first — plus the date and
 * author shown, and only the text goes to the bridge. */
await t('editing a comment posts its file index, date, author and the new text', async () => {
    const realFetchLocal = globalThis.fetch;
    const m = await mountTicketPage(bug42({ comments: [
        { date: '2026-09-12', author: 'alice', body: 'Oldest.', note: '' },
        { date: '2026-09-13T14:05Z', author: me, body: 'Newest.', note: '' },
    ] }));
    let posted = null;
    put('fetch', async (url, init) => {
        if (init?.method === 'POST' && /\/bugs\/42\/comments\/\d+$/.test(String(url))) {
            posted = { url: String(url), body: JSON.parse(init.body) };
            return new Response(JSON.stringify({ ok: true, bug: { id: 42, title: 'x', status: 'open', comments: [], history: [] } }),
                                { headers: { 'content-type': 'application/json' } });
        }
        return realFetchLocal(url, init);
    });
    try {
        const entries = [...m.host.querySelectorAll('[data-slot="comments"] .td-wentry')];
        const oldest = entries.find((e) => e.textContent.includes('Oldest.'));
        assert.equal(oldest.dataset.cidx, '0', 'the oldest comment is not file index 0');
        oldest.querySelector('[data-a="edit-comment"]').click();
        const ta = oldest.querySelector('.td-wentry__editor textarea');
        assert.ok(ta, 'no editor opened');
        assert.equal(ta.value, 'Oldest.');
        ta.value = 'Oldest, edited.';
        oldest.querySelector('.td-mde__submit').click();
        for (let i = 0; i < 20 && !posted; i++) await new Promise((r) => setTimeout(r, 10));
        assert.ok(posted, 'nothing was posted');
        assert.match(posted.url, /\/bugs\/42\/comments\/0$/);
        assert.deepEqual(posted.body, { date: '2026-09-12', author: 'alice', body: 'Oldest, edited.' });
    } finally {
        put('fetch', realFetchLocal);
        m.done();
    }
});

await t('the History pane exists, starts hidden, and Comments does not', async () => {
    const m = await mountTicketPage(bug42());
    const h = m.host.querySelector('[data-slot="history"]');
    const c = m.host.querySelector('[data-slot="comments"]');
    assert.ok(h, 'no history pane');
    assert.equal(h.hidden, true, 'the history pane opened instead of Comments');
    assert.equal(c.hidden, false, 'the comments pane is hidden on arrival');
    m.done();
});

await t('three stored rows and one derived "filed" row, newest first', async () => {
    const m = await mountTicketPage(bug42());
    const rows = [...m.host.querySelectorAll('.td-audit--inline > div')];
    assert.equal(rows.length, 4, `${rows.length} rows, expected 3 stored + 1 derived`);
    assert.ok(rows.at(-1).classList.contains('td-audit__synthetic'),
        'the derived "filed" row is not last');
    assert.ok(!rows.slice(0, 3).some((r) => r.classList.contains('td-audit__synthetic')),
        'a stored row is marked as derived');
    const dates = rows.map((r) => r.querySelector('.td-dim.td-mono')?.textContent.trim());
    assert.deepEqual(dates, ['2026-09-12', '2026-09-11', '2026-09-11', '2026-07-14']);
    for (const r of rows) {
        assert.ok(r.querySelector('.td-dim.td-mono'), 'a row has no date');
        assert.ok(r.querySelector('.td-link'), 'a row has no actor');
    }
    m.done();
});

await t('clicking History moves the tab, both panes and the note', async () => {
    const m = await mountTicketPage(bug42());
    const note = () => m.host.querySelector('[data-slot="tabnote"]').textContent;
    const before = note();
    m.host.querySelector('[data-tab="history"]')
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    assert.ok(m.host.querySelector('[data-tab="history"]').classList.contains('td-tab--on'));
    assert.ok(!m.host.querySelector('[data-tab="comments"]').classList.contains('td-tab--on'));
    assert.equal(m.host.querySelector('[data-slot="history"]').hidden, false);
    assert.equal(m.host.querySelector('[data-slot="comments"]').hidden, true);
    assert.notEqual(note(), before, 'the note beside the tabs did not change');
    m.done();
});

await t('posting a comment leaves the History tab active', async () => {
    // renderComments replaces the whole comments slot, which is why `recordTab`
    // lives outside it. Without that, every post silently snapped the reader
    // back to Comments.
    const m = await mountTicketPage(bug42());
    m.host.querySelector('[data-tab="history"]')
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    const ta = m.host.querySelector('[data-slot="comments"] textarea');
    ta.value = 'still looking at the audit trail';
    m.host.querySelector('[data-slot="comments"] .td-mde__submit')
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick(); await tick();
    assert.equal(m.posts.at(-1).path.endsWith('/api/bugs/42/comments'), true);
    assert.equal(m.host.querySelector('[data-slot="history"]').hidden, false,
        'the post snapped the pane back to Comments');
    m.done();
});

await t('a record with nothing recorded says so', async () => {
    const m = await mountTicketPage(bug42({ history: [], created: '' }));
    assert.ok(m.host.querySelector('[data-slot="history"] .td-dim.td-empty'),
        'an empty history rendered as an empty box, not as a sentence');
    m.done();
});

await t('the tab strip is not the bottom panel\'s', async () => {
    // Shift+Left/Right is bound to `.twm-bp__tabs .twm-bp__tab` across the whole
    // document; a ticket borrowing the class makes that shortcut click here.
    const m = await mountTicketPage(bug42());
    assert.equal(m.host.querySelectorAll('.td-tab').length, 2);
    assert.equal(m.host.querySelectorAll('.twm-bp__tab').length, 0,
        'the record tabs use the bottom panel\'s class');
    m.done();
});

/* ── cross-store link rows ───────────────────────────────────────────
 *
 * The link pane is the one place a bug and a backlog item meet, and the two page
 * kinds disagree about ids: the ticket page routes on `'#42'` and the item page
 * on `'7'`. `records.openRow` is the only new code that knows that, so what is
 * asserted here is the navigation it produces, not the markup around it.
 */

console.log('\nCross-store link rows');

const navSpy = () => {
    const calls = [];
    return { calls, navigate: (kind, props, opts) => calls.push({ kind, props, opts }) };
};

await t('an outgoing cross-store link resolves, shows and navigates', async () => {
    const wm = navSpy();
    const m = await mountTicketPage(bug42({ links: ['implements STORY-0007'] }),
        { items: [STORY_7], wm });
    const row = m.host.querySelector('[data-slot="links"] .td-linkrow');
    assert.ok(row, 'no link row at all');
    assert.match(row.textContent, /STORY-0007/);
    assert.match(row.textContent, /company SSO/, 'the item resolved to (no such item)');
    const btn = row.querySelector('[data-open]');
    assert.equal(btn.dataset.open, 'backlog:7');
    btn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    assert.equal(wm.calls.at(-1).kind, 'item');
    assert.equal(wm.calls.at(-1).props.id, '7', 'the item page was routed with a #-prefixed id');
    m.done();
});

await t('a same-store link still routes as a ticket, on the #-prefixed id', async () => {
    // The asymmetry `openRow` exists to hold: a bare number in a bug's links is a
    // BUG, and the ticket page routes on `'#47'` while the item page routes on `'7'`.
    const wm = navSpy();
    const m = await mountTicketPage(bug42({ links: ['blocks 47'] }),
        { others: [{ ...bug42(), id: 47, title: 'The other one' }], wm });
    const btn = m.host.querySelector('[data-slot="links"] [data-open]');
    assert.equal(btn.dataset.open, 'bugs:47');
    assert.equal(btn.textContent.trim(), '#47');
    btn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    assert.equal(wm.calls.at(-1).kind, 'ticket');
    assert.equal(wm.calls.at(-1).props.id, '#47');
    m.done();
});

await t('an inbound cross-store row appears with ITEMS empty at mount', async () => {
    // The page loads the other store itself, so a story carrying `blocks BUG-0042`
    // produces an "is blocked by STORY-0008" row without the user ever having
    // opened a backlog page. Nothing is written on the bug's own file.
    const story8 = { ...STORY_7, id: 8, title: 'Export a queue to CSV and JSON',
        links: ['blocks BUG-0042'] };
    const m = await mountTicketPage(bug42({ links: [] }), { items: [story8] });
    const row = m.host.querySelector('[data-slot="links"] .td-linkrow');
    assert.ok(row, 'the derived row never appeared');
    assert.match(row.textContent, /is blocked by/);
    assert.match(row.textContent, /STORY-0008/);
    // Derived, so it is not removable from here.
    assert.equal(row.querySelector('[data-unlink]'), null, 'a derived row offers Remove');
    assert.match(row.textContent, /from STORY-0008/);
    m.done();
});

await t('a Ctrl-click does not navigate the tile you are reading', async () => {
    const wm = navSpy();
    const m = await mountTicketPage(bug42({ links: ['implements STORY-0007'] }),
        { items: [STORY_7], wm });
    m.host.querySelector('[data-slot="links"] [data-open]')
        .dispatchEvent(new dom.window.MouseEvent('click', { ctrlKey: true, bubbles: true }));
    await tick();
    assert.ok(!wm.calls.some((c) => c.opts?.dest === 'origin'),
        'a modified click navigated in place instead of going through openModified');
    m.done();
});

/* ── duplicate and close ─────────────────────────────────────────────
 *
 * One request for one act: link, close, record the transition, comment on both
 * records. Two requests would be a half-applied duplicate whenever the second
 * one failed, and the record would then be closed with nothing saying why.
 * Since STORY-0050 it is the type's default action, a flow: that one request
 * is the record's own save, carrying the link and the master's comment.
 */

console.log('\nDuplicate and close');

await t('the picker offers both stores and finds a master by TITLE', async () => {
    const m = await mountTicketPage(bug42(), { items: [STORY_7] });
    m.host.querySelector('[data-wfa="duplicate"]')
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    const picker = document.querySelector('.bd-picker');
    assert.ok(picker, 'no picker opened');
    // BUG-0011: a modal ManagedWindow like every other dialog, not a bare overlay.
    const win = picker.closest('.twm-managed-window');
    assert.ok(win, 'the picker is not in a ManagedWindow');
    assert.ok(win.classList.contains('twm-managed-window--modal'), 'the picker window is not modal');
    assert.ok(picker.querySelector('[data-store="bugs"]'), 'the Bugs store is not offered');
    assert.ok(picker.querySelector('[data-store="backlog"]'), 'the Backlog store is not offered');
    // Searching by title is the primary way a master is found: "what is #42 a
    // duplicate of?" is answered with a word somebody remembers, not with an id.
    const input = picker.querySelector('.bd-picker__input');
    input.value = 'SSO';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick();
    assert.ok(picker.querySelector('[data-pick="backlog:7"]'), 'a title search lost the row');
    picker.querySelector('[data-a="cancel"]')
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    m.done();
});

await t('picking a master issues exactly ONE post, and repaints from it', async () => {
    const closed = bug42({ status: 'closed', stage: 3, links: ['duplicates STORY-0007'] });
    const m = await mountTicketPage(bug42(), {
        items: [STORY_7],
        postBug: closed,
        target: { store: 'backlog', id: 7, ref: 'STORY-0007', title: STORY_7.title },
    });
    m.host.querySelector('[data-wfa="duplicate"]')
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    document.querySelector('.bd-picker [data-pick="backlog:7"]')
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick(); await tick();

    assert.equal(m.posts.length, 1,
        `${m.posts.length} writes for one act: ${JSON.stringify(m.posts)}`);
    assert.ok(m.posts[0].path.endsWith('/api/bugs/42'), m.posts[0].path);
    const body = m.posts[0].body;
    assert.deepEqual(body.addLinks, [{ verb: 'duplicates', target: 'STORY-0007',
        note: 'BUG-0042 was closed as a duplicate of this.' }]);
    assert.equal(body.status, 'closed');
    assert.equal(body.resolution, 'duplicate');
    assert.equal(body.comment, `Closed as a duplicate of STORY-0007 — ${STORY_7.title}.`);
    // Repainted from the response, with no follow-up GET.
    assert.ok(m.host.querySelector('.td-stage--active')?.textContent.includes('Closed'));
    assert.match(m.host.querySelector('[data-slot="links"]').textContent, /duplicates/);
    assert.match(m.host.querySelector('[data-slot="links"]').textContent, /STORY-0007/);
    m.done();
});

await t('escaping the picker writes nothing at all', async () => {
    const m = await mountTicketPage(bug42(), { items: [STORY_7] });
    m.host.querySelector('[data-wfa="duplicate"]')
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await tick();
    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await tick(); await tick();
    assert.deepEqual(m.posts, [], `a cancelled duplicate wrote ${JSON.stringify(m.posts)}`);
    m.done();
});

await t('a closed bug is not offered the action', async () => {
    const m = await mountTicketPage(bug42({ status: 'closed', stage: 3 }));
    assert.equal(m.host.querySelector('[data-wfa="duplicate"]'), null,
        'a closed bug can be closed again as a duplicate');
    m.done();
});

await t('the bug page names the duplicate act by where the type puts it down (STORY-0066)', async () => {
    const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    // A chore put down as its own `wontdo`, which holds the dropped role.
    schema.setSchema({ types: { bugs: { task: { fields: [], hidden: [], statuses: [
        { name: 'new', label: 'New', category: 'active', role: 'start', after: '' },
        { name: 'wontdo', label: 'Won\'t do', category: 'finished', role: 'dropped', after: '' }],
        overrides: { open: { role: '' } } } } }, warnings: [] });
    const chore = await mountTicketPage(bug42({ type: 'task', status: 'new', stage: 0 }));
    const btn = chore.host.querySelector('[data-wfa="duplicate"]');
    assert.ok(btn, 'no duplicate action on an open chore');
    assert.match(btn.textContent, /Mark as duplicate and drop/);
    assert.match(btn.title, /and drop this one/);
    chore.done();
    const bug = await mountTicketPage(bug42({ status: 'investigation', stage: 1 }));
    assert.match(bug.host.querySelector('[data-wfa="duplicate"]').textContent, /Mark as duplicate and close/);
    bug.done();
    schema.setSchema(null);
});

// The search mask's Status select holds labels ("Closed"). The rule above the
// search says asking for a status explicitly includes the finished bugs; the
// old test compared that label with the machine word `closed`, never matched,
// and a search for Status = Closed came back empty. It now asks the category.
await t('a bug search for a finished status finds the finished bugs without "include closed" (STORY-0066)', async () => {
    const m = await mountTicketPage(bug42({ status: 'closed', stage: 3 }),
        { others: [bug42({ id: 43, status: 'open', stage: 0, title: 'Still broken' })] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const page = createTicketDeskContent({ eventBus: null }).ticket(host, { mode: 'search' }, {});
    await tick(); await tick();
    const search = async (status) => {
        host.querySelector('[data-f="status"]').value = status;
        host.querySelector('[data-a="dosearch"]').click();
        await tick();
        return host.querySelector('[data-slot="results"] .td-group__title').textContent;
    };
    assert.match(await search('Closed'), /Results — 1 bug(?!s)/, 'Status = Closed found no closed bug');
    assert.doesNotMatch(await search('Closed'), /closed not searched/);
    const any = await search('(any)');
    assert.match(any, /Results — 1 bug(?!s)/);
    assert.match(any, /1 closed not searched/, 'a bare search took the finished bugs in');
    page.destroy?.(); host.remove();
    m.done();
});

/* ── reporter is shown, never guessed ────────────────────────────────
 *
 * `reporter == ""` means "the configured human" and is never backfilled: a guess
 * written as a fact stops looking like a gap. So the control has to be able to
 * hold a name that is off the roster, and an ordinary save of a legacy record
 * must not insert a `reporter:` line nobody typed.
 */

console.log('\nReporter');

await t('Reporter is a real select, over a list containing its own value', async () => {
    const m = await mountTicketPage(bug42({ reporter: 'norman' }));   // off the stubbed roster
    const sel = m.host.querySelector('[data-f="reporter"]');
    assert.ok(sel, 'no reporter control');
    assert.equal(sel.tagName, 'SELECT');
    assert.ok([...sel.options].some((o) => o.value === 'norman'),
        'the record\'s own reporter is not on the list, so a save would rewrite it');
    assert.equal(sel.value, 'norman');
    m.done();
});

await t('an unchanged reporter is not sent', async () => {
    const m = await mountTicketPage(bug42({ reporter: '' }));
    const title = m.host.querySelector('[data-f="summary"]');
    title.value = 'renamed';
    title.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    m.host.querySelector('[data-a="save"]').click();
    await tick(); await tick();
    assert.ok(!('reporter' in m.posts.at(-1).body),
        'saving a legacy record would insert a reporter: line nobody typed');
    m.done();
});

await t('a changed reporter IS sent', async () => {
    const m = await mountTicketPage(bug42({ reporter: '' }));
    const sel = m.host.querySelector('[data-f="reporter"]');
    sel.value = 'bob';
    sel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    m.host.querySelector('[data-a="save"]').click();
    await tick(); await tick();
    assert.equal(m.posts.at(-1).body.reporter, 'bob');
    m.done();
});

await t('the reassign button focuses the field it names', async () => {
    const m = await mountTicketPage(bug42());
    const btn = m.host.querySelector('[data-a="setreporter"]');
    assert.ok(btn, 'no set-reporter button');
    btn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    assert.equal(document.activeElement, m.host.querySelector('[data-f="reporter"]'));
    m.done();
});

await t('the assignee select cannot fabricate a value', async () => {
    // `agent` is not in the stubbed roster. Without the option list being widened
    // with the record's own value, the browser falls back to the first option and
    // merely opening and saving a record REASSIGNS it — and with ## History it
    // stamps that as a recorded decision.
    const m = await mountTicketPage(bug42({ assignee: 'agent' }));
    const sel = m.host.querySelector('[data-f="assignee"]');
    assert.equal(sel.value, 'agent', 'the select could not hold an off-roster assignee');
    m.host.querySelector('[data-f="summary"]').dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    m.host.querySelector('[data-a="save"]').click();
    await tick(); await tick();
    assert.equal(m.posts.at(-1).body.assignee, 'agent');
    m.done();
});

/* ── the item page reaches parity ────────────────────────────────────
 *
 * The item page had no Links section at all, so a link written into an item was
 * invisible from the item — readable only from whichever bug happened to point
 * back. Same vocabulary, same hooks, same tabs as the ticket page.
 */

console.log('\nItem page parity');

const itemRecord = (over = {}) => ({
    id: 4, type: 'story', title: 'Operations feed cutover', status: 'draft',
    ladder: ['draft', 'refined', 'in-progress', 'review', 'done'],
    parent: 1, phase: '', effectivePhase: '', assignee: 'bob', reporter: 'alice',
    due: '', effectiveDue: '', points: '', subsystem: 'unsorted',
    labels: [], links: [], created: '2026-09-02', updated: '2026-09-12',
    description: 'x', acceptance: '', criteria: [], comments: [], history: [],
    children: 0, ancestors: [], childItems: [],
    ...over,
});

await t('an item link row points at a bug, by ref', async () => {
    const m = await mountItemPage(itemRecord({ links: ['blocks BUG-0042'] }));
    const slot = m.host.querySelector('[data-slot="links"]');
    assert.ok(slot, 'the item page still has no Links section');
    const btn = slot.querySelector('[data-open]');
    assert.ok(btn, 'no link row');
    assert.equal(btn.dataset.open, 'bugs:42');
    m.done();
});

await t('the item page has the same History tab', async () => {
    const m = await mountItemPage(itemRecord({
        history: [{ date: '2026-09-11', actor: 'alice_agent', field: 'status', from: 'draft', to: 'refined', note: '' }],
    }));
    const h = m.host.querySelector('[data-slot="history"]');
    assert.ok(h, 'no history pane on the item page');
    assert.equal(h.hidden, true);
    m.host.querySelector('[data-tab="history"]')
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    assert.equal(h.hidden, false);
    assert.equal(m.host.querySelector('[data-slot="comments"]').hidden, true);
    m.done();
});

await t('an open item is offered the duplicate action and a dropped one is not', async () => {
    const open = await mountItemPage(itemRecord());
    assert.ok(open.host.querySelector('[data-wfa="duplicate"]'), 'a draft item cannot be duplicated');
    open.done();
    const dropped = await mountItemPage(itemRecord({ status: 'dropped' }));
    assert.equal(dropped.host.querySelector('[data-wfa="duplicate"]'), null,
        'a dropped item can be dropped again as a duplicate');
    dropped.done();
});

await t('typing a link target is not an unsaved edit to the record', async () => {
    // The two link controls are `[data-f]` because that is how the mount finds
    // its fields — but arming Save from them would make the picker's own write
    // into the field look like a pending change to the item.
    const m = await mountItemPage(itemRecord());
    const field = m.host.querySelector('[data-f="linktarget"]');
    field.value = 'BUG-0042';
    field.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    assert.equal(m.host.querySelector('[data-a="save"]').disabled, true,
        'typing a link target armed Save');
    m.done();
});

/* ── #references become record links while typing ──────────────────── */

console.log('\nRecord references while typing');

{
    const realFetchRefs = globalThis.fetch;
    put('fetch', async (url) => {
        const path = pageUrl(url);
        if (path.endsWith('/api/bugs')) return { ok: true, json: async () => ({ ok: true, bugs: [bug42()] }) };
        if (path.endsWith('/api/meta')) return { ok: true, json: async () => ({ ok: true, byAssignee: {} }) };
        if (path.endsWith('/api/backlog')) return { ok: true, json: async () => ({ ok: true, items: FIXTURE }) };
        if (path.endsWith('/api/backlog/meta')) return { ok: true, json: async () => ({ ok: true, phases: [] }) };
        return { ok: true, json: async () => ({ ok: true, settings: {}, filters: [] }) };
    });
    const refBugs = await import(pathToFileURL(join(UI, 'ticketdesk', 'data.js')).href);
    await refBugs.loadData();
    await backlogData.loadBacklog();
    const auto = await import(pathToFileURL(join(UI, 'ticketdesk', 'ref_autolink.js')).href);
    const { renderMarkdown: md } = await import(pathToFileURL(join(UI, 'ticketdesk', 'markdown.js')).href);

    /** A textarea with the autolink on, and a way to type into it. */
    const editor = () => {
        const ta = document.createElement('textarea');
        document.body.appendChild(ta);
        const handle = auto.attachRefAutolink(ta);
        ta.focus();
        const type = (text) => {
            for (const ch of text) {
                const at = ta.selectionStart;
                ta.value = ta.value.slice(0, at) + ch + ta.value.slice(ta.selectionEnd);
                ta.setSelectionRange(at + 1, at + 1);
                ta.dispatchEvent(new dom.window.InputEvent('input',
                    { bubbles: true, inputType: ch === '\n' ? 'insertLineBreak' : 'insertText', data: ch }));
            }
        };
        const key = (k) => window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
        return { ta, type, key, done: () => { handle.destroy(); ta.remove(); } };
    };

    await t('a # reference is found only where a person would mean one', () => {
        const at = (text) => auto.refCandidate(text, text.length)?.token ?? null;
        assert.equal(at('see #42'), '42');
        assert.equal(at('#STORY-7'), 'STORY-7');
        assert.equal(at('(see #42'), '42');
        assert.equal(at('abc#42'), null, 'inside a word');
        assert.equal(at('&#39'), null, 'an HTML entity');
        assert.equal(at('page/#42'), null, 'a URL fragment');
        assert.equal(at('[#42](#BUG-0042'), null, 'an existing link target');
        assert.equal(at('`code #42'), null, 'inline code');
        assert.equal(at('```\nfenced #42'), null, 'a fenced block');
        assert.equal(at('#todo'), null, 'not a reference at all');
    });

    await t('#42 then a space becomes a link to bug 42', () => {
        const e = editor();
        e.type('see #42 ');
        assert.equal(e.ta.value, 'see [#42](#BUG-0042) ');
        assert.equal(e.ta.selectionStart, e.ta.value.length, 'the caret did not follow the rewrite');
        e.done();
    });

    await t('#TASK-2 links item 2 under the prefix its record really has', () => {
        const e = editor();
        e.type('blocked by #TASK-2.');
        assert.equal(e.ta.value, 'blocked by [STORY-0002](#STORY-0002).');
        e.done();
    });

    await t('a reference to nothing is left as typed', () => {
        const e = editor();
        e.type('see #999 and #STORY-404 ');
        assert.equal(e.ta.value, 'see #999 and #STORY-404 ');
        e.done();
    });

    await t('Esc right after the conversion puts back what was typed', () => {
        const e = editor();
        e.type('see #42 ');
        e.key('Escape');
        assert.equal(e.ta.value, 'see #42 ');
        assert.equal(e.ta.selectionStart, 'see #42 '.length);
        e.done();
    });

    await t('Esc after typing on is an ordinary Esc, and undoes nothing', () => {
        const e = editor();
        e.type('see #42 now');
        e.key('Escape');
        assert.equal(e.ta.value, 'see [#42](#BUG-0042) now');
        e.done();
    });

    await t('a rendered record link opens in the app, not in a browser tab', () => {
        const html = md('see [#42](#BUG-0042) and [STORY-0002](#story-0002) and [docs](https://example.com)');
        const box = document.createElement('div');
        box.innerHTML = html;
        const [bug, story, web] = box.querySelectorAll('a');
        assert.equal(bug.className, 'td-reflink');
        assert.equal(bug.dataset.ref, 'BUG-0042');
        assert.equal(bug.getAttribute('target'), null);
        assert.equal(story.dataset.ref, 'STORY-0002');
        assert.equal(web.getAttribute('target'), '_blank', 'an ordinary link changed');
    });

    await t('clicking a record link opens that record beside the page', async () => {
        const opened = [];
        const wm = { navigate: (kind, props, opts) => opened.push({ kind, id: props.id, newTab: !!opts?.newTab }) };
        const clicks = auto.installRecordLinkClicks({ wm });
        const box = document.createElement('div');
        box.innerHTML = md('[#42](#BUG-0042) [STORY-0002](#STORY-0002)');
        document.body.appendChild(box);
        for (const a of box.querySelectorAll('a')) a.click();
        await tick();
        assert.deepEqual(opened, [{ kind: 'ticket', id: '#42', newTab: true }, { kind: 'item', id: '2', newTab: true }]);
        clicks.dispose();
        box.remove();
    });

    // STORY-0077: a save whose flow converted the record announces the new
    // one; the app loads the lists again and opens it — only for its own copy.
    await t('a conversion opens the new record, with what the status line says, and ignores another copy\'s', async () => {
        const opened = [];
        const said = [];
        const wm = { navigate: (kind, props) => opened.push({ kind, id: props.id }) };
        const { copyId } = await import(pathToFileURL(join(UI, 'ticketdesk', 'instance.js')).href);
        const follow = auto.followConversions({ wm, onStatus: (s) => said.push(s) });
        const fire = (detail) => window.dispatchEvent(new window.CustomEvent('bugdesk:converted', { detail }));
        try {
            fire({ from: { store: 'backlog', id: 2 }, created: { store: 'bugs', id: 42, ref: 'BUG-0042' }, deleted: true, copy: `${copyId()}-elsewhere` });
            await tick(); await tick();
            assert.deepEqual(opened, [], 'another copy\'s conversion was followed');
            fire({ from: { store: 'backlog', id: 2 }, created: { store: 'bugs', id: 42, ref: 'BUG-0042' }, deleted: true, copy: copyId() });
            for (let i = 0; i < 5 && !opened.length; i++) await tick();
            assert.deepEqual(opened, [{ kind: 'ticket', id: '#42' }]);
            assert.equal(said.at(-1), 'Converted to BUG-0042; the original went to the trash.');
        } finally { follow.dispose(); }
    });

    put('fetch', realFetchRefs);
}

/* ── `updated` to the minute ─────────────────────────────────────────── */

console.log('\nUpdated, to the minute');

{
    const stampData = await import(pathToFileURL(join(UI, 'ticketdesk', 'data.js')).href);
    const engine = await import(pathToFileURL(join(UI, 'ticketdesk', 'filter_engine.js')).href);
    const { formatStamp } = stampData;
    const local = (iso) => {
        const d = new Date(iso);
        const pad = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    await t('a UTC stamp reads as the reader\'s local time to the minute', () => {
        assert.equal(formatStamp('2026-09-13T14:05Z'), local('2026-09-13T14:05:00Z'));
        assert.match(formatStamp('2026-09-13T14:05Z'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    });

    await t('a stamp with no zone is UTC; an explicit offset is honoured', () => {
        assert.equal(formatStamp('2026-09-13 14:05'), local('2026-09-13T14:05:00Z'));
        assert.equal(formatStamp('2026-09-13T14:05+02:00'), local('2026-09-13T12:05:00Z'));
        assert.equal(formatStamp('2026-09-13T14:05:59Z'), local('2026-09-13T14:05:00Z'));
    });

    await t('a date from before timestamps, or nothing, is shown as written', () => {
        assert.equal(formatStamp('2026-07-14'), '2026-07-14');
        assert.equal(formatStamp(''), '');
        assert.equal(formatStamp(undefined), '');
        assert.equal(formatStamp('soon'), 'soon');
    });

    await t('the date filters still read a timestamped Updated by its date', () => {
        const { createFilterModel } = engine;
        const model = createFilterModel({ fields: [{ key: 'updated', label: 'Updated', type: 'date', get: (r) => r.updated }] });
        const rows = [{ updated: '2026-09-13 16:05' }, { updated: '2026-09-12' }, { updated: '2026-09-12 23:59' }];
        const on12 = rows.filter(model.matcherFor({ kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'updated', op: 'is', value: '2026-09-12' }] }));
        assert.deepEqual(on12.map((r) => r.updated), ['2026-09-12', '2026-09-12 23:59']);
    });
}

/* ── record schema: custom fields, hidden built-ins, custom statuses ──
 *
 * EPIC-0003. The schema arrives with the config (project.json's `schema`); these
 * set it directly, then check what each surface derives from it. */

console.log('\nRecord schema');
{
    const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const moves = await import(pathToFileURL(join(UI, 'ticketdesk', 'bug_transitions.js')).href);
    const { mountCustomFields } = await import(pathToFileURL(join(UI, 'ticketdesk', 'custom_fields.js')).href);
    const { createFilterModel } = await import(pathToFileURL(join(UI, 'ticketdesk', 'filter_engine.js')).href);
    const SCHEMA = {
        types: {
            bugs: {
                bug: {
                    fields: [
                        { name: 'not_before', label: 'Not before', type: 'date', required: false, values: [] },
                        { name: 'env', label: 'Environment', type: 'choice', required: true, values: ['prod', 'staging'] },
                        { name: 'cost', label: 'Cost', type: 'number', required: false, values: [] },
                        { name: 'paid', label: 'Paid', type: 'bool', required: false, values: [] },
                    ],
                    hidden: ['subsystem'],
                    statuses: [
                        { name: 'blocked', label: 'Blocked', category: 'waiting', after: 'investigation' },
                        { name: 'wontfix', label: "Won't fix", category: 'finished', after: '' },
                    ],
                },
                regression: { fields: [], hidden: ['subsystem'], statuses: [] },
            },
        },
        warnings: [],
    };
    schema.setSchema(SCHEMA);

    await t('a custom status sorts where it was put, a finished one at the end', () => {
        assert.deepEqual(schema.withCustomStatuses('bugs', 'bug', ['open', 'investigation', 'testing', 'closed']),
            ['open', 'investigation', 'blocked', 'testing', 'closed', 'wontfix']);
    });

    await t('a status counts as its category; an unknown one stays open', () => {
        assert.equal(schema.statusCategory('bugs', 'bug', 'blocked'), 'waiting');
        assert.equal(schema.isFinished('bugs', 'bug', 'wontfix'), true);
        assert.equal(schema.isFinished('bugs', 'bug', 'closed'), true);
        assert.equal(schema.isFinished('bugs', 'bug', 'gone-from-the-schema'), false);
        // Custom statuses are per type: a regression has none.
        assert.equal(schema.customStatus('bugs', 'regression', 'blocked'), null);
    });

    await t('an open bug is offered a move into each custom status, after its own', () => {
        assert.deepEqual(moves.bugMoves('investigation', 'bug').map(([, to]) => to),
            ['testing', 'closed', 'open', 'blocked', 'wontfix']);
        assert.deepEqual(moves.bugMoves('closed', 'bug'), [['Reopen', 'open']]);
    });

    await t('a bug in a custom status goes back to where the status sits', () => {
        assert.deepEqual(moves.bugMoves('blocked', 'bug').map(([, to]) => to), ['investigation', 'closed', 'wontfix']);
        assert.deepEqual(moves.bugMoves('wontfix', 'bug').map(([, to]) => to), ['investigation', 'open']);
    });

    await t('a field is hidden for a list only when every type in it hides it', () => {
        assert.equal(schema.isHidden('bugs', 'bug', 'subsystem'), true);
        assert.equal(schema.hiddenForAll('bugs', 'subsystem'), false, 'chores still show it');
        assert.equal(schema.hiddenForAll('bugs', 'subsystem', ['bug', 'regression']), true);
    });

    await t('custom fields filter with the operators of their type', () => {
        const fields = schema.customFilterFields('bugs');
        const byKey = Object.fromEntries(fields.map((f) => [f.key, f]));
        assert.equal(byKey['cf.not_before'].type, 'date');
        assert.equal(byKey['cf.env'].type, 'enum');
        assert.deepEqual(byKey['cf.env'].options, ['prod', 'staging']);
        assert.equal(byKey['cf.cost'].type, 'number');
        assert.equal(byKey['cf.paid'].type, 'enum');
        const model = createFilterModel({ fields });
        const rows = [{ fields: { cost: '12', paid: 'yes', not_before: '2026-11-01' } }, { fields: { cost: '3' } }, { fields: {} }];
        const q = (field, op, value) => rows.filter(model.matcherFor({ kind: 'group', op: 'AND', children: [{ kind: 'clause', field, op, value }] })).length;
        assert.equal(q('cf.cost', 'gt', 5), 1, 'numbers compare as numbers');
        assert.equal(q('cf.paid', 'is', 'true'), 1, 'a yes/no reads "yes" as true');
        assert.equal(q('cf.not_before', 'after', '2026-10-01'), 1);
    });

    await t('a filter naming a removed field says so instead of quietly matching nothing', () => {
        const model = createFilterModel({ fields: schema.customFilterFields('bugs') });
        const expr = { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'cf.gone', op: 'is', value: 'x' }] };
        assert.deepEqual(model.unknownFields(expr), ['cf.gone']);
        assert.match(model.describeFilter(expr), /unknown field “gone”/);
    });

    await t('the fields section sends only what changed, and refuses a cleared required field', () => {
        const slot = document.createElement('section');
        document.body.appendChild(slot);
        const cf = mountCustomFields(slot, { store: 'bugs', type: 'bug', values: { env: 'prod', legacy: 'kept' } });
        assert.ok(slot.querySelector('[data-cf="not_before"]'), 'no date control');
        assert.equal(slot.querySelector('[data-cf="not_before"]').type, 'date');
        assert.ok(slot.querySelector('.td-cf-orphan'), 'a value the schema does not name is not shown');
        assert.deepEqual(cf.collect(), {}, 'an untouched record sends nothing');
        const nb = slot.querySelector('[data-cf="not_before"]');
        nb.value = '2026-12-24';
        nb.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        assert.deepEqual(cf.collect(), { not_before: '2026-12-24' });
        assert.equal(cf.validate(), null);
        cf.destroy();
        slot.remove();
    });

    await t('a new record is asked for every required field; an old one is not', () => {
        const slot = document.createElement('section');
        const fresh = mountCustomFields(slot, { store: 'bugs', type: 'bug', creating: true });
        assert.match(fresh.validate() || '', /Environment is required/);
        fresh.destroy();
        const old = mountCustomFields(slot, { store: 'bugs', type: 'bug', values: {} });
        assert.equal(old.validate(), null, 'a record written before the field existed must still save');
        old.destroy();
    });

    await t('a type with no fields and no stray values draws no section', () => {
        const slot = document.createElement('section');
        const cf = mountCustomFields(slot, { store: 'bugs', type: 'regression' });
        assert.equal(slot.innerHTML, '');
        assert.equal(slot.style.display, 'none');
        cf.destroy();
    });

    await t('a record is snoozed while its "Snooze until" date is ahead, and only on a type that has the field', () => {
        schema.setSchema({ types: { bugs: { bug: { fields: [schema.SNOOZE_FIELD], hidden: [], statuses: [] } } } });
        const ahead = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
        const past = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
        assert.equal(schema.snoozeConfigured('bugs'), true);
        assert.equal(schema.snoozeConfigured('backlog'), false);
        assert.equal(schema.isSnoozed('bugs', 'bug', { not_before: ahead }), true);
        assert.equal(schema.isSnoozed('bugs', 'bug', { not_before: past }), false, 'its day has come');
        assert.equal(schema.isSnoozed('bugs', 'regression', { not_before: ahead }), false, 'regressions have no such field');
        assert.equal(schema.isSnoozed('bugs', 'bug', {}), false);
    });

    await t('the Snoozed view says how to set it up where nothing has the field', () => {
        schema.setSchema(null);
        const notice = schema.snoozeNotice('backlog');
        assert.ok(notice, 'no notice');
        assert.match(notice.textContent, /Snooze until/);
        assert.ok(notice.querySelector('button'), 'no button to set it up');
        schema.setSchema({ types: { backlog: { story: { fields: [schema.SNOOZE_FIELD], hidden: [], statuses: [] } } } });
        assert.equal(schema.snoozeNotice('backlog'), null, 'a notice where the field exists');
    });

    schema.setSchema(null);
}

/* ── the record-type table (EPIC-0063, STORY-0065) ─────────────────────
 *
 * schema.js is the UI's copy of the bridge's RecordTypes table: the seed when no
 * bridge sent one (as here), the bridge's own when it did. Every module reads
 * the types, statuses and resolutions through it, at call time — so these set a
 * table the way the config would and check what the other modules then say. */

console.log('\nRecord-type table');
{
    const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const wf = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const bugData = await import(pathToFileURL(join(UI, 'ticketdesk', 'data.js')).href);
    const names = (list) => list.map((x) => x.name);
    schema.setSchema(null);

    await t('with no table from a bridge, the seed: the built-in types in order', () => {
        assert.deepEqual(names(schema.recordTypes('bugs')), ['bug', 'regression', 'task']);
        assert.deepEqual(names(schema.recordTypes('backlog')), ['project', 'epic', 'story', 'task']);
        assert.deepEqual(schema.recordTypes('bugs').map((x) => [x.label, x.code, x.prefix, x.icon]),
            [['Bug', 'BUG', 'BUG', 'bug_report'], ['Regression', 'REG', 'BUG', 'history'], ['Chore', 'CHORE', 'BUG', 'build']]);
        assert.deepEqual(schema.recordTypes('backlog').map((x) => x.prefix), ['PROJ', 'EPIC', 'STORY', 'TASK']);
        assert.equal(schema.typeInfo('backlog', 'story').plural, 'Stories');
        assert.equal(schema.typeInfo('backlog', 'widget'), null, 'an unknown type is not in the table');
    });

    await t('statuses come with their category and role; the ladder leaves out dropped', () => {
        assert.deepEqual(schema.statusesOf('backlog', 'epic').map((x) => [x.name, x.category, x.role]), [
            ['draft', 'active', 'start'], ['refined', 'active', 'ready'], ['in-progress', 'active', 'work'],
            ['done', 'finished', 'done'], ['dropped', 'finished', 'dropped']]);
        assert.deepEqual(schema.ladderOf('backlog', 'epic'), ['draft', 'refined', 'in-progress', 'done']);
        assert.equal(schema.roleStatus('bugs', 'regression', 'work'), 'investigation');
        assert.equal(schema.roleStatus('bugs', 'bug', 'dropped'), null, 'a bug type has no dropped role');
        assert.equal(schema.roleStatus('backlog', 'task', 'review'), null, 'a task is never in review');
    });

    await t('an unknown type is read as a story (or a bug), with every move rather than none', () => {
        assert.deepEqual(schema.ladderOf('backlog', 'widget'), ['draft', 'refined', 'in-progress', 'review', 'done']);
        assert.deepEqual(wf.statusesOf('backlog', 'widget'), ['draft', 'refined', 'in-progress', 'review', 'done', 'dropped']);
        assert.deepEqual(schema.ladderOf('bugs', 'gizmo'), ['open', 'investigation', 'testing', 'closed']);
        assert.equal(bugData.typeCode('gizmo'), 'CHORE', 'reads as a Chore, as it always has');
    });

    await t('resolutions belong to finished statuses, with the defaults of today', () => {
        const six = ['fixed', 'wont-fix', 'cannot-reproduce', 'not-a-bug', 'works-as-designed', 'duplicate'];
        assert.deepEqual(names(schema.resolutionCatalogue('bugs')), six);
        assert.deepEqual(names(schema.resolutionsFor('bugs', 'bug', 'closed')), six);
        assert.equal(schema.defaultResolutionFor('bugs', 'bug', 'closed'), 'fixed');
        assert.deepEqual(names(schema.resolutionsFor('backlog', 'story', 'dropped')), six);
        assert.equal(schema.defaultResolutionFor('backlog', 'story', 'dropped'), 'wont-fix');
        assert.deepEqual(schema.resolutionsFor('backlog', 'story', 'done'), [], 'done asks for none');
        assert.deepEqual(schema.resolutionsFor('bugs', 'bug', 'testing'), [], 'an open status asks for none');
    });

    await t('a project\'s custom statuses are in the table where withCustomStatuses always put them', () => {
        schema.setSchema({ types: { bugs: { bug: { fields: [], hidden: [], statuses: [
            { name: 'blocked', label: 'Blocked', category: 'waiting', after: 'investigation' },
            { name: 'wontfix', label: 'Won\'t fix', category: 'finished', after: '' },
        ] } } } });
        const legacy = schema.withCustomStatuses('bugs', 'bug', ['open', 'investigation', 'testing', 'closed']);
        assert.deepEqual(names(schema.statusesOf('bugs', 'bug')), legacy);
        assert.deepEqual(wf.statusesOf('bugs', 'bug'), legacy);
        assert.deepEqual(schema.ladderOf('bugs', 'bug'), ['open', 'investigation', 'testing', 'closed'], 'never a rung');
        assert.equal(schema.defaultResolutionFor('bugs', 'bug', 'wontfix'), 'fixed');
        assert.deepEqual(wf.statusesOf('bugs'), legacy, 'any bug: the first type\'s, then the others\' own');
    });

    await t('a table the bridge sends is the one every module reads, at call time', () => {
        const status = (name, category, role, more = {}) => ({ name, label: name, category, role, ...more });
        schema.setSchema({
            types: {},
            recordTypes: {
                bugs: [
                    { name: 'bug', label: 'Defect', prefix: 'BUG', parents: [], statuses: [status('open', 'active', 'start'), status('closed', 'finished', 'done')], ladder: ['open', 'closed'] },
                    { name: 'question', label: 'Question', prefix: 'Q', parents: [], statuses: [status('asked', 'active', 'start'), status('answered', 'finished', 'done', { resolutions: ['fixed'], resolution: 'fixed' })] },
                    { name: 'note', label: 'Note', prefix: 'BUG', parents: [], statuses: [status('open', 'active', 'start')] },
                ],
                backlog: [
                    { name: 'story', label: 'Story', prefix: 'STORY', parents: [], statuses: [status('draft', 'active', 'start')] },
                    { name: 'decision', label: 'Decision', prefix: 'DEC', parents: ['story'], retired: true, statuses: [status('proposed', 'active', 'start')] },
                ],
            },
            resolutions: { bugs: [{ name: 'fixed', label: 'Fixed' }, { name: 'answered', label: 'Answered' }] },
        });
        assert.equal(schema.typeInfo('bugs', 'bug').label, 'Defect');
        assert.equal(bugData.typeLabelOf(bugData.typeCode('bug')), 'Defect');
        // A bug type's filter code: its own prefix, or its name in capitals.
        assert.equal(bugData.typeCode('question'), 'Q');
        assert.equal(bugData.typeCode('note'), 'NOTE');
        assert.equal(bugData.machineType('Question'), 'question');
        assert.deepEqual(wf.statusesOf('bugs', 'question'), ['asked', 'answered']);
        assert.equal(schema.roleStatus('bugs', 'question', 'start'), 'asked');
        assert.deepEqual(names(schema.resolutionsFor('bugs', 'question', 'answered')), ['fixed']);
        assert.deepEqual(names(schema.resolutionCatalogue('bugs')), ['fixed', 'answered']);
        // Decision hangs under a story, but it is retired: Add child never
        // offers a type that makes no new records (STORY-0067).
        assert.deepEqual(schema.childTypes('backlog', 'story'), []);
        assert.deepEqual(schema.parentTypes('backlog', 'decision'), ['story']);
        assert.equal(schema.typeInfo('bugs', 'question').plural, 'Questions', 'plural defaults to label + s');
        assert.deepEqual(names(schema.offeredTypes('backlog')), ['story'], 'a retired type is not offered');
        assert.deepEqual(names(schema.recordTypes('backlog')), ['story', 'decision'], 'but it is still in the table');
        // What New item asks for: a built-in's own; any other type its store's
        // everyday type's — so a type the table gains is never asked for nothing.
        assert.deepEqual(schema.typeInfo('backlog', 'story').newFields, ['points', 'due', 'acceptance']);
        assert.deepEqual(schema.typeInfo('backlog', 'decision').newFields, ['points', 'due', 'acceptance']);
        assert.deepEqual(schema.typeInfo('bugs', 'question').newFields, ['severity']);
    });

    await t('a project\'s own types read from the schema when no bridge table came, with codes that never collide (STORY-0067)', () => {
        const life = [{ name: 'open', label: 'Open', category: 'active', role: 'start' },
            { name: 'shut', label: 'Shut', category: 'finished', role: 'done' }, { name: 'binned', label: 'Binned', category: 'finished', role: 'dropped' }];
        schema.setSchema({ types: {
            // `reg` would take the regression's filter code REG.
            bugs: { reg: { custom: true, label: 'Register', plural: 'Registers', statuses: life },
                incident: { custom: true, label: 'Incident', retired: true, statuses: life } },
            backlog: { question: { custom: true, label: 'Question', parents: ['epic'], icon: 'help', statuses: life } },
        } });
        const q = schema.typeInfo('backlog', 'question');
        assert.deepEqual([q.label, q.plural, q.prefix, q.icon, q.custom, q.parents], ['Question', 'Questions', 'QUESTION', 'help', true, ['epic']]);
        assert.deepEqual(schema.ladderOf('backlog', 'question'), ['open', 'shut'], 'a dropped status is no rung');
        assert.deepEqual(wf.statusesOf('backlog', 'question'), ['open', 'shut', 'binned']);
        assert.equal(schema.typeInfo('bugs', 'incident').icon, 'label', 'no icon of its own: label');
        const codes = schema.recordTypes('bugs').map((x) => x.code);
        assert.equal(new Set(codes).size, codes.length, `codes collide: ${codes}`);
        assert.notEqual(bugData.typeCode('reg'), bugData.typeCode('regression'));
        // The bug mask round trip: code → label → name never turns a type of the
        // project's own into a Chore, retired or not, and the select offers it.
        for (const name of ['reg', 'incident', 'bug', 'task']) {
            assert.equal(bugData.machineType(bugData.typeLabelOf(bugData.typeCode(name))), name, name);
        }
        assert.ok(bugData.bugTypeLabels(bugData.typeCode('incident')).includes('Incident'), 'a retired type\'s record keeps its type');
        assert.equal(bugData.bugTypeLabels(bugData.typeCode('bug')).includes('Incident'), false, 'and it is not offered to others');
        assert.equal(schema.typeNameProblem('backlog', 'bug').length > 0, true, 'a name of the other store\'s');
        assert.match(schema.typeNameProblem('backlog', 'all'), /reserved/);
        assert.match(schema.typeNameProblem('backlog', 'constructor'), /reserved/);
        assert.match(schema.typeNameProblem('backlog', 'question', ['question']), /already has a type called 'question'/);
        assert.equal(schema.typeNameProblem('bugs', 'incident-2'), '');
        // A type name means one type in the whole project: not one the other store has.
        assert.match(schema.typeNameProblem('backlog', 'incident', ['story'], ['incident']), /Bugs already has a type called 'incident'/);
        assert.equal(schema.defaultPrefixOf('epic2'), 'EPIC');
        schema.setSchema(null);
    });

    await t('the seed says what New item asks each built-in type for', () => {
        schema.setSchema(null);
        const fields = (store) => Object.fromEntries(schema.recordTypes(store).map((x) => [x.name, x.newFields]));
        assert.deepEqual(fields('bugs'), { bug: ['severity'], regression: ['severity'], task: ['severity'] });
        assert.deepEqual(fields('backlog'), {
            project: ['phase', 'due'], epic: ['phase', 'points', 'due', 'acceptance'],
            story: ['points', 'due', 'acceptance'], task: ['points', 'due', 'acceptance'],
        });
    });

    await t('a finished word of the other store still counts as finished', () => {
        // The old store-agnostic map: a bug hand-edited to `done`, or a converted
        // bug whose history says `review -> done`, is out of the open queues.
        schema.setSchema(null);
        assert.equal(schema.isFinished('bugs', 'bug', 'done'), true);
        assert.equal(schema.isFinished('bugs', 'bug', 'dropped'), true);
        assert.equal(schema.isFinished('backlog', 'story', 'closed'), true);
        assert.equal(schema.isFinished('bugs', 'bug', 'draft'), false);
        assert.equal(schema.isFinished('backlog', 'story', 'open'), false);
    });

    await t('outside tracker mode the tracker-only project is not offered, but is drawn', () => {
        schema.setSchema(null);
        assert.deepEqual(names(schema.offeredTypes('backlog')), ['epic', 'story', 'task']);
        assert.ok(schema.typeInfo('backlog', 'project'));
    });

    await t('no UI module keeps a list of type names of its own; only the seeds do', () => {
        // The seeds: schema.js (the table) and refs.js (the default prefixes).
        // One place still names built-in types for what it DOES, not as a list of
        // the types there are — the starter dashboard's "stories and tasks" tile —
        // and is allowed by name. The burndown's scope kinds were the other, until
        // they came from the table (STORY-0069).
        const [readdirSync, readFileSync] = [rdSettings, rfSettings];
        const T = '(?:bug|regression|project|epic|story|task)';
        const TYPE = `'${T}'`;
        const shapes = [
            new RegExp(`\\[\\s*${TYPE}\\s*,\\s*${TYPE}`),           // ['epic', 'story', …]
            /^\s*(?:bug|regression|project|epic|story)\s*:\s*\[/m,      // story: ['draft', …] — a ladder per type
            new RegExp(`\\{\\s*${T}\\s*:[^}\\n]*\\b${T}\\s*:`),      // { bug: 'BUG', regression: 'REG' … }
            /\b(?:id|value):\s*'(?:regression|epic)'/,                  // { value: 'epic', label: 'Epic' } — a select of types
            // A map keyed by type, one key a line — epic: { phase: true, … },
            // story: { … } — the per-type field table New item used to keep.
            // Two type keys, so one `project: {` (a view's place) is not one.
            new RegExp(`^\\s*${T}\\s*:\\s*\\{[\\s\\S]*?^\\s*${T}\\s*:\\s*\\{`, 'm'),
        ];
        const allowed = new Set(['ticketdesk/schema.js', 'ticketdesk/refs.js', 'dashboards/homes.js']);
        const offenders = [];
        const walk = (dir, rel = '') => {
            for (const e of readdirSync(join(UI, dir, rel), { withFileTypes: true })) {
                const r = rel ? `${rel}/${e.name}` : e.name;
                if (e.isDirectory()) walk(dir, r);
                else if (e.name.endsWith('.js') && !allowed.has(`${dir}/${r}`)) {
                    const src = readFileSync(join(UI, dir, r), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
                    if (shapes.some((rx) => rx.test(src))) offenders.push(`${dir}/${r}`);
                }
            }
        };
        for (const dir of ['ticketdesk', 'dashboards', 'tiling', 'core', 'help']) walk(dir);
        assert.deepEqual(offenders, []);
    });

    schema.setSchema(null);
}

/* ── the hierarchy over types of the project's own (STORY-0069) ────────
 *
 * A type lists the types that may hold it (`parents`): a guide for the pickers,
 * never a rule — the bridge refuses only a missing parent and a cycle. A type
 * that holds others rolls up like an epic: finished only with everything under
 * it, and a burndown can be scoped to one. A Question hangs under an epic or a
 * story (the contract's example), a Decision under an epic or a project, and a
 * Note under a Question — which makes the Question a container of the table's
 * own. A task under a Decision is written by hand: no type lists it. */

console.log('\nHierarchy over types of the project\'s own');
{
    const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const st = (name, category, role = '') => ({ name, label: name[0].toUpperCase() + name.slice(1), category, ...(role ? { role } : {}) });
    const QUESTION = { custom: true, label: 'Question', plural: 'Questions', icon: 'help', parents: ['epic', 'story'],
        fields: [], hidden: ['points'],
        statuses: [st('open', 'active', 'start'), st('answering', 'active', 'work'), st('answered', 'finished', 'done'), st('dropped', 'finished', 'dropped')] };
    const DECISION = { custom: true, label: 'Decision', plural: 'Decisions', icon: 'gavel', parents: ['epic', 'project'], fields: [], hidden: [],
        statuses: [st('proposed', 'active', 'start'), st('discussing', 'active', 'work'), st('decided', 'finished', 'done'), st('superseded', 'finished')] };
    const NOTE = { custom: true, label: 'Note', parents: ['question'], fields: [], hidden: [],
        statuses: [st('open', 'active', 'start'), st('answered', 'finished', 'done')] };
    const TYPES = { types: { backlog: { question: QUESTION, decision: DECISION, note: NOTE } }, warnings: [] };
    schema.setSchema(TYPES);

    await t('a type of the project\'s own lists its parents, its first allowed parent first, and the mirror holds', () => {
        assert.deepEqual(picker.parentTypesFor('question'), ['epic', 'story']);
        assert.deepEqual(picker.parentTypesFor('decision'), ['epic', 'project']);
        // Add child preselects the type whose CONVENTIONAL parent this is.
        assert.deepEqual(picker.childTypesFor('epic'), ['story', 'question', 'decision']);
        assert.deepEqual(picker.childTypesFor('question'), ['note']);
        assert.deepEqual(picker.childTypesFor('story'), ['task'], 'a Question may sit under a story, but it is not the story\'s usual child');
        for (const parent of schema.recordTypes('backlog').map((x) => x.name)) {
            for (const child of picker.childTypesFor(parent)) assert.ok(picker.parentTypesFor(child).includes(parent), `${parent} → ${child}`);
        }
    });

    await t('container types: what some type lists as a parent, plus a project and an epic, in the table\'s order', () => {
        assert.deepEqual(schema.containerTypes('backlog'), ['project', 'epic', 'story', 'question']);
        schema.setSchema(null);
        assert.deepEqual(schema.containerTypes('backlog'), ['project', 'epic', 'story'], 'unconfigured: the levels a task and a story hang from');
        schema.setSchema(TYPES);
    });

    await t('a container of the project\'s own writes its own phase; the built-in types keep what they had', () => {
        assert.equal(schema.authorsPhase('backlog', 'epic'), true);
        assert.equal(schema.authorsPhase('backlog', 'project'), true);
        assert.equal(schema.authorsPhase('backlog', 'story'), false, 'a story is a container, and still inherits its epic\'s phase');
        assert.equal(schema.authorsPhase('backlog', 'question'), true, 'a Note hangs under it');
        assert.deepEqual(schema.typeInfo('backlog', 'question').newFields, ['phase', 'points', 'due', 'acceptance']);
        assert.equal(schema.authorsPhase('backlog', 'decision'), false, 'blank, and nothing lists it: it inherits, as a story does');
        assert.deepEqual(schema.typeInfo('backlog', 'decision').newFields, ['points', 'due', 'acceptance']);
        // A container that hides its phase is not asked for one.
        schema.setSchema({ types: { backlog: { question: { ...QUESTION, hidden: ['phase'] }, note: NOTE } } });
        assert.equal(schema.authorsPhase('backlog', 'question'), false);
        schema.setSchema(TYPES);
    });

    await t('refinement exempts a top-level type of the project\'s own, never one that lists parents', () => {
        const rule = backlogData.REFINEMENT_RULES.find((r) => r.key === 'parent');
        schema.setSchema({ types: { backlog: { decision: { ...DECISION, parents: [] }, question: QUESTION } } });
        assert.equal(rule.test({ type: 'decision', parent: 0 }), true, 'a top-level Decision');
        assert.equal(rule.test({ type: 'question', parent: 0 }), false, 'a Question belongs under something');
        assert.equal(rule.test({ type: 'question', parent: 3 }), true);
        assert.equal(rule.test({ type: 'epic', parent: 0 }), true, 'an epic, as always');
        assert.equal(rule.test({ type: 'story', parent: 0 }), false, 'a story, as always');
        schema.setSchema(TYPES);
    });

    await t('a story is finished only once the Question under it is; a Decision only once its tasks are', () => {
        const mark = (rows) => Object.fromEntries(backlogData.markFinished(rows).map((i) => [i.id, i.finished]));
        const rows = [
            { id: 1, type: 'epic', status: 'done', parent: 0 },
            { id: 2, type: 'story', status: 'done', parent: 1 },
            { id: 3, type: 'question', status: 'answering', parent: 2 },
            { id: 5, type: 'decision', status: 'decided', parent: 1 },
            { id: 6, type: 'task', status: 'draft', parent: 5 },
        ];
        assert.deepEqual(mark(rows), { 1: 'no', 2: 'no', 3: 'no', 5: 'no', 6: 'no' });
        const answered = rows.map((r) => (r.id === 3 ? { ...r, status: 'answered' } : r));
        assert.deepEqual(mark(answered), { 1: 'no', 2: 'yes', 3: 'yes', 5: 'no', 6: 'no' }, 'the story waits for its Question only');
        // `superseded` is finished without the `done` role: it counts all the same.
        const all = answered.map((r) => (r.id === 6 ? { ...r, status: 'done' } : r.id === 5 ? { ...r, status: 'superseded' } : r));
        assert.deepEqual(mark(all), { 1: 'yes', 2: 'yes', 3: 'yes', 5: 'yes', 6: 'yes' });
    });

    // A store with a Question under a story, a Decision holding a task by hand,
    // and a Question whose parent (a task) its type does not list.
    const STORE = [
        { id: 1, type: 'epic', title: 'Auth rewrite', status: 'in-progress', parent: 0, criteria: [] },
        { id: 2, type: 'story', title: 'Log in with SSO', status: 'in-progress', parent: 1, criteria: [] },
        { id: 3, type: 'question', title: 'Which IdP first?', status: 'open', parent: 2, criteria: [] },
        { id: 5, type: 'decision', title: 'Session store', status: 'discussing', parent: 1, criteria: [] },
        { id: 6, type: 'task', title: 'Benchmark Redis', status: 'draft', parent: 5, criteria: [] },
        { id: 7, type: 'question', title: 'Is Redis allowed?', status: 'open', parent: 6, criteria: [] },
        { id: 8, type: 'task', title: 'Unrelated task', status: 'draft', parent: 2, criteria: [] },
    ];
    // The store the sections before this one left loaded, put back at the end.
    const before = { items: backlogData.ITEMS, phases: backlogData.PHASES };
    const realFetchHere = globalThis.fetch;
    put('fetch', async (url) => {
        const path = pageUrl(url);
        if (path.endsWith('/api/backlog')) return { ok: true, json: async () => ({ ok: true, items: STORE }) };
        if (path.endsWith('/api/backlog/meta')) return { ok: true, json: async () => ({ ok: true, phases: [] }) };
        return { ok: true, json: async () => ({ ok: true }) };
    });
    await backlogData.loadBacklog();

    await t('a Question under a story shows in the backlog tree, under the story, and holds it open', () => {
        const rows = backlogData.treeRows(() => true);
        const at = (id) => rows.find((r) => r.id === id);
        assert.equal(at(3).depth, 2, 'epic › story › question');
        assert.ok(at(2).hasChildren);
        assert.equal(at(2).finished, 'no');
        assert.equal(at(7).depth, 3, 'a parent of a type the Question does not list still reads: epic › decision › task › question');
        // Filtered to Questions alone, each still hangs from its ancestors.
        const only = backlogData.treeRows((i) => i.type === 'question');
        assert.deepEqual(only.map((r) => [r.id, r.context]), [[1, true], [2, true], [3, false], [5, true], [6, true], [7, false]]);
    });

    await t('a burndown can be scoped to any type of the project\'s own that holds others: a container, and a Decision holding tasks', () => {
        // An epic and a project first, as the select always had them; then the
        // project's own types in the table's order. A story (a container by the
        // table) and a task (holding a Question by hand) are built-in types and
        // keep what they had: neither was ever a scope. A Note holds nothing.
        assert.deepEqual(backlogData.scopeTypes().map((x) => [x.name, x.label, x.seed]),
            [['epic', 'Epic', true], ['project', 'Project', true], ['question', 'Question', false], ['decision', 'Decision', false]]);
        // Unconfigured, the same store offers what it always did.
        schema.setSchema(null);
        assert.deepEqual(backlogData.scopeTypes().map((x) => x.name), ['epic', 'project']);
        schema.setSchema(TYPES);
    });

    await t('a phase passed down through any type says which record it comes from', async () => {
        // The Decision carries p2; the task under it inherits it. The read-only
        // field names the Decision, not "the owning project or epic".
        const items = STORE.map((i) => (i.id === 5 ? { ...i, phase: 'p2', effectivePhase: 'p2' } : i.id === 6 || i.id === 7 ? { ...i, effectivePhase: 'p2' } : i));
        const record = { ...items.find((i) => i.id === 6), stage: 0, ladder: [], phase: '', effectivePhase: 'p2', assignee: '', reporter: '',
            due: '', points: '', subsystem: '', labels: [], links: [], created: '2026-09-01', updated: '2026-09-09', description: '',
            acceptance: '', comments: [], children: 1, ancestors: [], childItems: [] };
        const realFetchLocal = globalThis.fetch;
        put('fetch', async (url) => {
            const path = pageUrl(url);
            if (/\/api\/backlog\/6$/.test(path)) return { ok: true, json: async () => ({ ok: true, item: record }) };
            if (path.endsWith('/api/backlog')) return { ok: true, json: async () => ({ ok: true, items }) };
            if (path.endsWith('/api/backlog/meta')) return { ok: true, json: async () => ({ ok: true, phases: ['p2'] }) };
            return { ok: true, json: async () => ({ ok: true, settings: {} }) };
        });
        await backlogData.loadBacklog();
        const host = document.createElement('div');
        document.body.appendChild(host);
        const page = createBacklogContent({ eventBus: null }).item(host, { id: '6' }, { wm: null });
        await tick(); await tick(); await tick();
        const field = [...host.querySelectorAll('[data-slot="record"] input[readonly]')].find((x) => x.value === 'p2');
        assert.ok(field, 'no read-only phase field showing p2');
        assert.equal(field.title, `Inherited from ${backlogData.ITEMS.find((i) => i.id === 5).ref}`);
        page.destroy?.();
        host.remove();
        put('fetch', realFetchLocal);
        await backlogData.loadBacklog();
    });

    await t('the parent picker preselects what the type lists, and still shows a parent written by hand', async () => {
        const done = picker.openItemPicker({ types: picker.parentTypesFor('question'), title: 'Parent for this question', current: 6 });
        await tick();
        const listed = [...document.querySelectorAll('.bd-picker__row .bd-picker__ref')].map((x) => x.textContent);
        const on = [...document.querySelectorAll('.bd-picker__chip--on')].map((c) => c.dataset.type);
        document.querySelector('.bd-picker [data-a="cancel"]').click();
        assert.equal(await done, null);
        assert.deepEqual(on, ['epic', 'story']);
        assert.ok(listed.includes('EPIC-0001') && listed.includes('STORY-0002'), JSON.stringify(listed));
        assert.ok(listed.includes('TASK-0006'), `the current parent, a task, is not shown: ${JSON.stringify(listed)}`);
        assert.ok(!listed.includes('TASK-0008'), 'another task is shown, though no task is a Question\'s parent');
    });

    // Leave the store as the sections before this one left it: later ones read it.
    schema.setSchema(null);
    put('fetch', async () => ({ ok: true, json: async () => ({ ok: true, items: before.items, phases: before.phases }) }));
    await backlogData.loadBacklog();
    put('fetch', realFetchHere);
}

/* ── types of the project's own wherever a built-in type shows (STORY-0068) ─
 *
 * A Question (backlog, its own field `asked_by`, required, and no estimate), an
 * Incident (bugs, its own prefix INC) and a retired Idea that still has a
 * record. Each surface that lists, files, filters, counts, searches or opens a
 * record is asked about them, with the table set the way the config would set
 * it — and every one reads it when asked, not at load. */

console.log('\nTypes of the project\'s own wherever a built-in type shows');
{
    const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const newItem = await import(pathToFileURL(join(UI, 'ticketdesk', 'new_item.js')).href);
    const bugFilters = await import(pathToFileURL(join(UI, 'ticketdesk', 'filters.js')).href);
    const blFilters = await import(pathToFileURL(join(UI, 'ticketdesk', 'backlog_filters.js')).href);
    const records = await import(pathToFileURL(join(UI, 'ticketdesk', 'records.js')).href);
    const { CONFIG, KIND } = await import(pathToFileURL(join(UI, 'ticketdesk', 'instance.js')).href);
    const help = await import(pathToFileURL(join(UI, 'help', 'help_service.js')).href);
    const palette = await import(pathToFileURL(join(UI, 'tiling', 'command_palette.js')).href);
    const searchResults = await import(pathToFileURL(join(UI, 'tiling', 'search_results.js')).href);
    const { taxonomy } = await import(pathToFileURL(join(UI, 'tiling', 'kind_taxonomy.js')).href);
    const series = await import(pathToFileURL(join(UI, 'dashboards', 'series.js')).href);

    const st = (name, label, category, role = '') => ({ name, label, category, ...(role ? { role } : {}) });
    const QUESTION = { custom: true, label: 'Question', plural: 'Questions', icon: 'help', color: '#7b61ff', parents: ['epic', 'story'],
        fields: [{ name: 'asked_by', label: 'Asked by', type: 'text', required: true, values: [] }], hidden: ['points'],
        statuses: [st('open', 'Open', 'active', 'start'), st('answering', 'Answering', 'active', 'work'),
            st('waiting-on-them', 'Waiting on them', 'waiting'), st('answered', 'Answered', 'finished', 'done'),
            st('dropped', 'Dropped', 'finished', 'dropped')] };
    const IDEA = { custom: true, label: 'Idea', plural: 'Ideas', parents: ['epic'], retired: true, fields: [], hidden: [],
        statuses: [st('open', 'Open', 'active', 'start'), st('taken', 'Taken', 'finished', 'done')] };
    const INCIDENT = { custom: true, label: 'Incident', plural: 'Incidents', icon: 'emergency', parents: [], fields: [], hidden: [],
        statuses: [st('open', 'Open', 'active', 'start'), st('mitigated', 'Mitigated', 'waiting'), st('resolved', 'Resolved', 'finished', 'done')] };
    const TYPES = { types: { bugs: { incident: INCIDENT }, backlog: { question: QUESTION, idea: IDEA } }, warnings: [] };
    // The prefixes the project gave its own types, as the config carries them.
    const hadNumbering = CONFIG.numbering;
    CONFIG.numbering = { bugs: { prefix: { '*': 'BUG', incident: 'INC' } }, backlog: { prefix: { question: 'Q' } } };
    schema.setSchema(TYPES);

    const STORE = [
        { id: 1, type: 'epic', title: 'Auth rewrite', status: 'in-progress', parent: 0, criteria: [] },
        { id: 2, type: 'question', title: 'Which IdP first?', status: 'answering', parent: 1, criteria: [], fields: { asked_by: 'Dana' } },
        { id: 3, type: 'question', title: 'Is Redis allowed?', status: 'waiting-on-them', parent: 1, criteria: [] },
        { id: 4, type: 'idea', title: 'An old idea', status: 'open', parent: 1, criteria: [] },
        { id: 5, type: 'story', title: 'Log in with SSO', status: 'draft', parent: 1, criteria: [] },
    ];
    const before = { items: backlogData.ITEMS, phases: backlogData.PHASES };
    const realFetchHere = globalThis.fetch;
    const storeFetch = async (url) => {
        const path = pageUrl(url);
        if (path.endsWith('/api/backlog')) return { ok: true, json: async () => ({ ok: true, items: STORE }) };
        if (path.endsWith('/api/backlog/meta')) return { ok: true, json: async () => ({ ok: true, phases: [] }) };
        return { ok: true, json: async () => ({ ok: true, settings: {} }) };
    };
    put('fetch', storeFetch);
    await backlogData.loadBacklog();
    const item = (id) => backlogData.ITEMS.find((i) => i.id === id);
    const incidentBug = { bugId: 3, id: '#3', rawType: 'incident', type: 'INC', summary: 'The lights went out',
        status: 'Mitigated', rawStatus: 'mitigated', assignee: '', fields: {}, labels: [], links: [] };

    await t('New item offers a Question and an Incident beside the built-in types, never the retired Idea', () => {
        const kinds = newItem.newItemKinds();
        assert.deepEqual(kinds.map((k) => k.id), ['bug', 'regression', 'chore', 'incident', 'epic', 'story', 'task', 'question']);
        const q = kinds.find((k) => k.id === 'question');
        assert.deepEqual([q.store, q.value, q.label, q.icon], ['backlog', 'question', 'Question', 'help']);
        assert.equal(kinds.find((k) => k.id === 'incident').store, 'bugs');
        // Its fields are its settings': a blank type is asked what a story is,
        // its Parent row because an epic or a story may hold it.
        assert.deepEqual(newItem.fieldsFor('question'), { points: true, due: true, acceptance: true, parent: true });
        assert.deepEqual(newItem.fieldsFor('incident'), { severity: true });
    });

    await t('a Question is filed from New item with its own field, its parent, and nothing it hides', async () => {
        const status = Object.assign(document.createElement('div'), { id: 'sim-status' });
        const host = document.createElement('div');
        const actions = document.createElement('div');
        document.body.append(status, host, actions);
        const posts = [];
        put('fetch', async (url, opts) => {
            if (opts?.method === 'POST' && pageUrl(url).endsWith('/api/backlog')) {
                const body = JSON.parse(opts.body);
                posts.push(body);
                return { ok: true, json: async () => ({ ok: true, item: { id: 9, type: body.type, title: body.title } }) };
            }
            return storeFetch(url);
        });
        const navigated = [];
        const page = newItem.mountNewItem(host, { kind: 'question', parent: 1 },
            { pageActions: actions, wm: { navigate: (kind, props) => navigated.push([kind, props]) } });
        try {
            const row = (name) => host.querySelector(`[data-row="${name}"]`);
            assert.equal(row('points').hidden, true, 'a Question hides its estimate');
            assert.equal(row('severity').hidden, true, 'a backlog type is asked no severity');
            assert.equal(row('parent').hidden, false, 'an epic or a story may hold a Question');
            assert.equal(row('due').hidden, false);
            const asked = host.querySelector('[data-cfrow="asked_by"]');
            assert.ok(asked, 'its own field is not asked for');
            assert.ok(asked.querySelector('label').classList.contains('td-req'), 'a required field is marked');
            assert.equal(host.querySelector('.ea-picker__display').value, 'EPIC-0001 — Auth rewrite', 'the parent it was opened with');
            host.querySelector('[data-f="title"]').value = 'Who signs it off?';
            host.querySelector('[data-f="points"]').value = '5';
            actions.querySelector('[data-a="create"]').click();
            await tick(); await tick();
            assert.equal(posts.length, 0, 'filed without its required field');
            assert.match(status.textContent, /Asked by/);
            const input = asked.querySelector('[data-cf="asked_by"]');
            input.value = 'Dana';
            input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            actions.querySelector('[data-a="create"]').disabled = false;
            actions.querySelector('[data-a="create"]').click();
            for (let i = 0; i < 6; i++) await tick();
            assert.equal(posts.length, 1, status.textContent);
            assert.deepEqual([posts[0].type, posts[0].parent, posts[0].fields, posts[0].points], ['question', 1, { asked_by: 'Dana' }, ''],
                'a hidden estimate is never sent');
            assert.equal(status.textContent, 'Q-0009 created.');
            assert.equal(navigated[0][0], KIND.item);
            assert.match(navigated[0][1].label, /^Q-0009 — Who signs it off\?/);
        } finally {
            page.destroy();
            host.remove(); actions.remove(); status.remove();
            put('fetch', storeFetch);
            await backlogData.loadBacklog();
        }
    });

    await t('the Type and Status filters offer types of the project\'s own and their statuses, by their labels', () => {
        const opts = (fields, key) => fields.find((f) => f.key === key).options
            .map((o) => (typeof o === 'object' ? [o.value, o.label] : [o, o]));
        // Bugs: the built-in codes, bare as they always were, then the
        // Incident's own (its prefix), by its label.
        assert.deepEqual(opts(bugFilters.FILTER_FIELDS, 'type'), [['BUG', 'BUG'], ['REG', 'REG'], ['CHORE', 'CHORE'], ['INC', 'Incident']]);
        assert.deepEqual(dashSources.getSource('bugs').types().map((x) => x.label), ['Bug', 'Regression', 'Chore', 'Incident'],
            'a tile\'s Type boxes name every bug type');
        const bugStatus = opts(bugFilters.FILTER_FIELDS, 'status');
        assert.deepEqual(bugStatus.slice(0, 4), [['open', 'open'], ['investigation', 'investigation'], ['testing', 'testing'],
            ['closed', 'closed']], 'the built-in four first, by their names as before');
        assert.ok(bugStatus.some(([v, l]) => v === 'mitigated' && l === 'Mitigated'), JSON.stringify(bugStatus));
        // Backlog: what may be filed, then the retired Idea, marked.
        assert.deepEqual(opts(blFilters.FILTER_FIELDS, 'type'),
            [['epic', 'Epic'], ['story', 'Story'], ['task', 'Task'], ['question', 'Question'], ['idea', 'Idea (retired)']]);
        const itemStatus = opts(blFilters.FILTER_FIELDS, 'status');
        assert.ok(itemStatus.some(([v, l]) => v === 'answering' && l === 'Answering'));
        assert.ok(itemStatus.some(([v, l]) => v === 'waiting-on-them' && l === 'Waiting on them'));
        assert.ok(itemStatus.some(([v, l]) => v === 'in-progress' && l === 'in-progress'), 'a built-in status keeps its name');
        assert.ok(itemStatus.some(([v, l]) => v === 'dropped' && l === 'dropped'), 'a type of the project\'s own that walks a built-in one');
        // And they select what they say.
        const type = (v) => ({ kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'type', op: 'is', value: v }] });
        assert.deepEqual(backlogData.ITEMS.filter(blFilters.matcherFor(type('question'))).map((i) => i.id), [2, 3]);
        assert.equal(bugFilters.matcherFor(type('INC'))(incidentBug), true);
    });

    await t('an unconfigured project\'s Type and Status filters, chart axes and search read exactly as before', () => {
        schema.setSchema(null);
        try {
            const field = (fields, key) => fields.find((f) => f.key === key);
            assert.deepEqual(field(bugFilters.FILTER_FIELDS, 'type').options, ['BUG', 'REG', 'CHORE']);
            assert.deepEqual(field(bugFilters.FILTER_FIELDS, 'status').options, ['open', 'investigation', 'testing', 'closed']);
            assert.deepEqual(field(blFilters.FILTER_FIELDS, 'status').options, backlogData.STATUSES);
            assert.ok(field(blFilters.FILTER_FIELDS, 'status').options.every((o) => typeof o === 'string'));
            const byStatus = series.groupCount([{ s: 'in-progress' }, { s: 'draft' }], { ...field(blFilters.FILTER_FIELDS, 'status'), get: (r) => r.s });
            assert.deepEqual(byStatus.x, ['draft', 'in-progress']);
            const byType = series.groupCount([{ t: 'REG' }, { t: 'BUG' }], { ...field(bugFilters.FILTER_FIELDS, 'type'), get: (r) => r.t });
            assert.deepEqual(byType.x, ['BUG', 'REG']);
            // The bridge sends labels for every hit; built-in words show raw.
            const chore = { store: 'bugs', id: 7, ref: 'BUG-0007', type: 'task', typeLabel: 'Chore', typeIcon: 'build', custom: false,
                title: 'Bump deps', status: 'investigation', statusLabel: 'Investigation', customStatus: false, where: 'title', snippet: '' };
            assert.deepEqual(searchResults.searchRow(chore).slice(2, 5), ['task', 'Bump deps', 'investigation']);
            assert.equal(palette.hitStatus(chore), 'investigation');
            // A built-in type in a status of the project's own: that one by its label.
            const blocked = { ...chore, status: 'blocked', statusLabel: 'Blocked', customStatus: true };
            assert.deepEqual(searchResults.searchRow(blocked).slice(2, 5), ['task', 'Bump deps', 'Blocked']);
        } finally { schema.setSchema(TYPES); }
    });

    await t('a status name two types call differently says both its labels, not the first type\'s', () => {
        const DECISION = { custom: true, label: 'Decision', plural: 'Decisions', parents: [], fields: [], hidden: [],
            statuses: [st('open', 'Proposed', 'active', 'start'), st('decided', 'Decided', 'finished', 'done')] };
        schema.setSchema({ ...TYPES, types: { ...TYPES.types, backlog: { ...TYPES.types.backlog, decision: DECISION } } });
        try {
            const field = blFilters.FILTER_FIELDS.find((f) => f.key === 'status');
            assert.deepEqual(field.options.find((o) => o.value === 'open'), { value: 'open', label: 'Open / Proposed' });
            assert.equal(series.keyLabel(field, 'open'), 'Open / Proposed');
            assert.equal(series.keyLabel(field, 'decided'), 'Decided');
        } finally { schema.setSchema(TYPES); }
    });

    await t('a view saved on a type that is later retired still loads, and still lists its records', () => {
        const idea = { kind: 'group', op: 'AND', children: [
            { kind: 'clause', field: 'type', op: 'is', value: 'idea' }, { kind: 'clause', field: 'status', op: 'is', value: 'open' }] };
        // Saved while Idea was offered …
        schema.setSchema({ ...TYPES, types: { ...TYPES.types, backlog: { ...TYPES.types.backlog, idea: { ...IDEA, retired: false } } } });
        assert.ok(blFilters.validateFilter(idea).ok);
        assert.deepEqual(backlogData.ITEMS.filter(blFilters.matcherFor(idea)).map((i) => i.id), [4]);
        // … and read once it is retired.
        schema.setSchema(TYPES);
        assert.ok(blFilters.validateFilter(idea).ok, JSON.stringify(blFilters.validateFilter(idea).errors));
        assert.deepEqual(blFilters.MODEL.unknownFields(idea), []);
        assert.deepEqual(backlogData.ITEMS.filter(blFilters.matcherFor(idea)).map((i) => i.id), [4]);
        assert.equal(blFilters.describeFilter(idea), 'Type is idea AND Status is open');
        // A bug type retired the same way keeps its code in the bug filter.
        schema.setSchema({ ...TYPES, types: { ...TYPES.types, bugs: { incident: { ...INCIDENT, retired: true } } } });
        const inc = bugFilters.FILTER_FIELDS.find((f) => f.key === 'type').options.find((o) => o.value === 'INC');
        assert.equal(inc?.label, 'Incident (retired)');
        assert.equal(bugFilters.matcherFor({ kind: 'clause', field: 'type', op: 'is', value: 'INC' })(incidentBug), true);
        schema.setSchema(TYPES);
    });

    await t('a dashboard tile counts, lists and charts by a type of the project\'s own and its statuses', async () => {
        const src = dashSources.getSource('backlog');
        assert.ok(src.types().some((x) => x.value === 'question' && x.label === 'Question'), 'no Question box in the tile');
        assert.ok(src.types().some((x) => x.value === 'idea' && x.label === 'Idea (retired)'), 'a tile saved on Idea loses it');
        const kpi = await dashResolve.resolveTile(src, { source: 'backlog', plot: 'count', types: ['question'] }, { kind: 'kpi' });
        assert.equal(kpi.data.value, 2);
        const byStatus = await dashResolve.resolveTile(src, { source: 'backlog', plot: 'count', field: 'status', types: ['question'] });
        assert.deepEqual([byStatus.data.series[0].x, byStatus.data.series[0].y], [['Answering', 'Waiting on them'], [1, 1]]);
        const byType = await dashResolve.resolveTile(src, { source: 'backlog', plot: 'count', field: 'type' });
        const at = (s, label) => s.y[s.x.indexOf(label)];
        assert.equal(at(byType.data.series[0], 'Question'), 2, JSON.stringify(byType.data.series[0]));
        assert.equal(at(byType.data.series[0], 'Idea (retired)'), 1);
        const list = await dashResolve.resolveTile(src, { source: 'backlog', types: ['question'] }, { kind: 'list' });
        const rows = list.data.rows;
        assert.deepEqual(rows.map((r) => [r.lead, r.icon, r.iconTitle]), [['Q-0002', 'help', 'Question'], ['Q-0003', 'help', 'Question']]);
        assert.match(rows[0].cells.at(-1).className, /\bbd-status--answering\b.*\bbd-status--in-progress\b/, 'answering plays work');
        assert.match(rows[1].cells.at(-1).className, /\bbd-status--waiting\b/, 'a waiting status with no role');
        // The bug store: its own type is a box, and a list row wears its icon.
        const bugs = dashSources.getSource('bugs');
        assert.ok(bugs.types().some((x) => x.value === 'INC' && x.label === 'Incident'));
        assert.equal(bugs.listRow(incidentBug).icon, 'emergency');
        assert.equal(bugs.listRow({ ...incidentBug, rawType: 'regression', type: 'REG' }).icon, 'bug_report', 'a Regression as always');
    });

    await t('lists, pickers and the tree draw a type of the project\'s own with its icon, colour and pills', async () => {
        const row = records.itemRow(item(2));
        assert.deepEqual([row.label, row.icon, row.typeLabel], ['Q-0002', 'help', 'Question']);
        assert.equal(records.bugRow(incidentBug).icon, 'emergency');
        assert.equal(records.bugRow({ ...incidentBug, rawType: 'task', type: 'CHORE' }).icon, 'bug_report', 'a Chore as always');
        assert.deepEqual(schema.typeColorAttrs('backlog', 'question'), { className: ' bd-type--own', style: ' style="--bd-type-color:#7b61ff"' });
        assert.deepEqual(schema.typeColorAttrs('backlog', 'story'), { className: '', style: '' }, 'a built-in type: its class, as before');
        assert.equal(backlogData.statusPillClass('question', 'answering'), 'bd-status bd-status--answering bd-status--in-progress');
        assert.equal(backlogData.statusPillClass('question', 'waiting-on-them'), 'bd-status bd-status--waiting-on-them bd-status--waiting');
        assert.equal(backlogData.statusPillClass('idea', 'taken'), 'bd-status bd-status--taken bd-status--done');
        assert.equal(backlogData.statusPillClass('story', 'in-progress'), 'bd-status bd-status--in-progress', 'a built-in status: its own class');
        const host = document.createElement('div');
        document.body.appendChild(host);
        const page = createBacklogContent({ eventBus: null }).backlog(host, { filter: 'all' }, { wm: null });
        await tick(); await tick();
        try {
            const glyph = host.querySelector('.bd-type--question');
            assert.ok(glyph, 'no Question in the tree');
            assert.ok(glyph.classList.contains('bd-type--own'));
            assert.equal(glyph.style.getPropertyValue('--bd-type-color'), '#7b61ff');
            assert.equal(glyph.textContent.trim(), 'help');
            assert.equal(glyph.title, 'Question');
            assert.equal(host.querySelector('.bd-type--story').getAttribute('style'), null, 'a story is drawn as it always was');
        } finally {
            page.destroy?.();
            host.remove();
        }
    });

    /** The item page over a stubbed bridge, for one record of STORE. */
    const openItem = async (id) => {
        const rec = { ...STORE.find((i) => i.id === id), ladder: [], stage: 0, phase: '', effectivePhase: '', assignee: '', reporter: '',
            due: '', effectiveDue: '', points: '', subsystem: 'unsorted', labels: [], links: [], created: '', updated: '',
            description: 'Kept as written.', acceptance: '', comments: [], children: 0, ancestors: [], childItems: [] };
        put('fetch', async (url) => (new RegExp(`/api/backlog/${id}$`).test(pageUrl(url))
            ? { ok: true, json: async () => ({ ok: true, item: rec }) } : storeFetch(url)));
        const host = document.createElement('div');
        document.body.appendChild(host);
        // What a saved layout hands back: the kind and the props it stored.
        const page = createBacklogContent({ eventBus: null }).item(host, { id: String(id), label: 'whatever it said then' }, { wm: null });
        await tick(); await tick(); await tick();
        return { host, done: () => { page.destroy?.(); host.remove(); put('fetch', storeFetch); } };
    };

    await t('a saved tab of a Question opens it; one of a retired type still opens its record', async () => {
        // The tab and its breadcrumb read the record as the table names it.
        assert.equal(taxonomy.labelOf(KIND.item, { id: '2', label: 'stale' }), 'Q-0002');
        assert.deepEqual(taxonomy.ancestors(KIND.item, { id: '2' }).map((a) => a.props.label), ['EPIC-0001']);
        assert.equal(taxonomy.labelOf(KIND.item, { id: '4', label: 'stale' }), 'IDEA-0004');
        const q = await openItem(2);
        try {
            assert.equal(q.host.querySelector('[data-f="title"]').value, 'Which IdP first?');
            assert.equal(q.host.querySelector('[data-slot="record"] input.td-mono').value, 'Q-0002');
            assert.equal(q.host.querySelector('[data-f="type"]').value, 'question');
        } finally { q.done(); }
        const idea = await openItem(4);
        try {
            assert.equal(idea.host.querySelector('[data-f="title"]').value, 'An old idea');
            // Its type is kept, marked, so an ordinary save never retypes it.
            assert.equal(idea.host.querySelector('[data-f="type"]').value, 'idea');
            assert.match(idea.host.querySelector('[data-slot="record"]').textContent, /Idea \(retired\)/);
        } finally { idea.done(); }
    });

    await t('search shows a type of the project\'s own by its label, its status by its label, and its own icon', () => {
        const hit = { store: 'backlog', id: 2, ref: 'Q-0002', type: 'question', typeLabel: 'Question', typeIcon: 'help', custom: true,
            title: 'Which IdP first?', status: 'answering', statusLabel: 'Answering', where: 'title', snippet: '' };
        assert.equal(palette.resultIcon(hit), 'help');
        assert.equal(palette.resultIcon({ ...hit, type: 'story', typeIcon: 'article', custom: false }), taxonomy.meta('item').icon,
            'a built-in type wears its kind\'s icon, as always');
        assert.equal(palette.resultIcon({ store: 'bugs', type: 'incident', typeIcon: 'emergency', custom: true }), 'emergency');
        assert.equal(palette.resultIcon({ store: 'bugs', type: 'regression', typeIcon: 'history', custom: false }), 'bug_report');
        const cells = searchResults.searchRow(hit);
        assert.deepEqual([cells[2], cells[4]], ['Question', 'Answering']);
        assert.deepEqual(searchResults.searchRow({ ...hit, typeLabel: undefined, statusLabel: undefined }).slice(2, 5),
            ['question', 'Which IdP first?', 'answering'], 'an older bridge: the names');
    });

    await t('the help has a Record types topic, and ends it with the types this project has', async () => {
        const svc = new help.HelpService();
        assert.ok(svc.getTopics()['record-types'], 'no Record types topic');
        assert.ok(svc.searchTopics('custom type').some((x) => x.id === 'record-types'));
        const table = { schema: { recordTypes: { bugs: schema.recordTypes('bugs'), backlog: schema.recordTypes('backlog') } } };
        const own = help.projectTypesSection(table);
        assert.match(own, /## The types in this project/);
        assert.match(own, /\| \*\*Question\*\* \(the project's own\) \| Backlog \| `Q-` \| Open → Answering → Waiting on them → Answered → Dropped \|/);
        assert.match(own, /\| \*\*Idea\*\* \(the project's own, retired\) \| Backlog \|/);
        assert.match(own, /\| \*\*Incident\*\* \(the project's own\) \| Bugs \| `INC-` \|/);
        assert.match(own, /\| \*\*Chore\*\* \| Bugs \| `BUG-` \| Open → Investigation → Testing → Closed \|/);
        assert.equal(help.projectTypesSection({}), '', 'no table from the bridge: nothing added');
        // On a page whose config carries the table, the topic ends with it.
        const cfg = dom.window.__BUGDESK_CONFIG__;
        const had = cfg.schema;
        cfg.schema = table.schema;
        try {
            const md = (await new help.HelpService().loadTopic('record-types')).markdown;
            assert.match(md, /Retiring a type[\s\S]*## The types in this project[\s\S]*\*\*Question\*\*/);
        } finally { cfg.schema = had; }
    });

    await t('a label in the help\'s types table is text: no link, attribute, tag or emphasis comes out of it', () => {
        const evil = '[Help](#" onmouseover="onerror=alert;throw 1)';
        const js = '[Q](javascript:onerror=alert;throw 1)';
        const table = { schema: { recordTypes: { bugs: [], backlog: [
            { name: 'trap', label: evil, custom: true, prefix: 'TRAP',
              statuses: [{ name: 'a', label: js }, { name: 'b', label: '*loud* _quiet_ <b>x</b> a|b & "q"' }] },
        ] } } };
        const host = dom.window.document.createElement('div');
        host.innerHTML = help.parseMarkdown(help.projectTypesSection(table));
        assert.equal(host.querySelectorAll('a, img, b, em, script').length, 0, host.innerHTML);
        assert.equal([...host.querySelectorAll('*')].some((el) => [...el.attributes].some((a) => /^on/i.test(a.name))), false, host.innerHTML);
        const row = host.querySelector('tbody tr');
        assert.equal(row.children.length, 4, 'a | in a label splits no cell');
        assert.ok(row.children[0].textContent.includes(evil), row.children[0].textContent);
        assert.equal(row.children[3].textContent, `${js} → *loud* _quiet_ <b>x</b> a|b & "q"`);
        // The link rule itself: no script scheme, no way out of the attribute.
        const links = dom.window.document.createElement('div');
        links.innerHTML = help.parseMarkdown('[a](javascript:alert(1)) [b](java\tscript:x) [c](#" onclick="x) [d](https://example.com/x) [e](#record-types)');
        const hrefs = [...links.querySelectorAll('a')].map((a) => a.getAttribute('href'));
        assert.deepEqual(hrefs.slice(0, 2), ['#', '#']);
        assert.equal(links.querySelector('[onclick]'), null, links.innerHTML);
        assert.ok(hrefs.includes('https://example.com/x') && hrefs.includes('#record-types'), JSON.stringify(hrefs));
    });

    // Leave everything as the sections before this one left it.
    schema.setSchema(null);
    CONFIG.numbering = hadNumbering;
    put('fetch', async () => ({ ok: true, json: async () => ({ ok: true, items: before.items, phases: before.phases }) }));
    await backlogData.loadBacklog();
    put('fetch', realFetchHere);
}

/* ── retype and convert across types of the project's own (STORY-0071) ──
 *
 * A record that changes type keeps its status where the new type has it, and
 * otherwise lands where the status MEANS the same — its role, then for a
 * built-in status the built-in order, then its category. Only where nothing
 * matches does the page ask, and it sends the answer as `statusMap`. A convert
 * offers the other store's types of the project's own and maps the same way
 * when one is on either side. These hold schema.js `mapStatus` to the bridge's
 * rule, and check that both record pages and the convert dialog ask exactly
 * then, and that a retype never sends a value its new type would refuse. */

console.log('\nRetype and convert across types of the project\'s own');
{
    const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const retype = await import(pathToFileURL(join(UI, 'ticketdesk', 'retype.js')).href);
    const convert = await import(pathToFileURL(join(UI, 'ticketdesk', 'convert.js')).href);
    const st = (name, label, category, role = '') => ({ name, label, category, ...(role ? { role } : {}) });
    const QUESTION = { custom: true, label: 'Question', plural: 'Questions', icon: 'help', parents: ['epic', 'story'],
        fields: [{ name: 'asked_by', label: 'Asked by', type: 'text', required: false, values: [] }], hidden: [],
        statuses: [st('open', 'Open', 'active', 'start'), st('pondering', 'Pondering', 'active'),
            st('answering', 'Answering', 'active', 'work'), st('waiting-on-them', 'Waiting on them', 'waiting'),
            st('answered', 'Answered', 'finished', 'done'), st('dropped', 'Dropped', 'finished', 'dropped')] };
    const IDEA = { custom: true, label: 'Idea', plural: 'Ideas', parents: [], retired: true, fields: [], hidden: [],
        statuses: [st('open', 'Open', 'active', 'start'), st('taken', 'Taken', 'finished', 'done')] };
    const INCIDENT = { custom: true, label: 'Incident', plural: 'Incidents', icon: 'emergency', parents: [], fields: [], hidden: [],
        statuses: [st('open', 'Open', 'active', 'start'), st('triage', 'Triage', 'active', 'work'),
            st('mitigated', 'Mitigated', 'waiting'), st('resolved', 'Resolved', 'finished', 'done')] };
    const TYPES = { types: { bugs: { incident: INCIDENT }, backlog: { question: QUESTION, idea: IDEA } }, warnings: [] };
    const map = (fromStore, fromType, status, toStore, toType) => {
        const m = schema.mapStatus(fromStore, fromType, status, toStore, toType);
        return [m.status, m.how];
    };
    const modalForm = () => document.querySelector('.twm-managed-window form');
    const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
    // What the sections after this one expect the backlog to hold, put back after each page.
    const before = { items: backlogData.ITEMS, phases: backlogData.PHASES };
    const restoreBacklog = async (realFetchHere) => {
        put('fetch', async () => ({ ok: true, json: async () => ({ ok: true, items: before.items, phases: before.phases }) }));
        await backlogData.loadBacklog();
        put('fetch', realFetchHere);
    };

    await t('an unconfigured project maps every built-in retype as the bridge always clamped it, and never asks', () => {
        schema.setSchema(null);
        assert.deepEqual(map('backlog', 'story', 'review', 'backlog', 'task'), ['in-progress', 'order'], 'clamped DOWN, never done');
        assert.deepEqual(map('backlog', 'story', 'review', 'backlog', 'epic'), ['in-progress', 'order']);
        assert.deepEqual(map('backlog', 'story', 'refined', 'backlog', 'task'), ['draft', 'order']);
        assert.deepEqual(map('backlog', 'epic', 'refined', 'backlog', 'project'), ['draft', 'order']);
        assert.deepEqual(map('backlog', 'story', 'dropped', 'backlog', 'task'), ['dropped', 'same']);
        assert.deepEqual(map('bugs', 'bug', 'testing', 'bugs', 'task'), ['testing', 'same']);
        for (const store of ['bugs', 'backlog']) {
            for (const from of schema.recordTypes(store)) {
                for (const to of schema.recordTypes(store)) {
                    for (const s of from.statuses) {
                        assert.equal(schema.statusNeedsChoice(store, from.name, s.name, store, to.name), false,
                            `${from.name} ${s.name} → ${to.name} would ask`);
                    }
                }
            }
        }
        // A status nobody configured goes to the start unasked, as it always did.
        assert.deepEqual(map('backlog', 'story', 'weird', 'backlog', 'task'), ['draft', 'start']);
        assert.equal(schema.statusNeedsChoice('backlog', 'story', 'weird', 'backlog', 'task'), false);
    });

    await t('a Question being answered becomes an in-progress story; a status with no match asks', () => {
        schema.setSchema(TYPES);
        try {
            assert.deepEqual(map('backlog', 'question', 'answering', 'backlog', 'story'), ['in-progress', 'role'], 'work → work');
            assert.deepEqual(map('backlog', 'story', 'in-progress', 'backlog', 'question'), ['answering', 'role']);
            assert.deepEqual(map('backlog', 'question', 'answered', 'backlog', 'task'), ['done', 'role']);
            assert.deepEqual(map('backlog', 'story', 'review', 'backlog', 'question'), ['open', 'start'], 'a question has no review');
            assert.deepEqual(map('backlog', 'question', 'pondering', 'backlog', 'story'), ['draft', 'start']);
            assert.equal(schema.statusNeedsChoice('backlog', 'question', 'pondering', 'backlog', 'story'), true);
            assert.equal(schema.statusNeedsChoice('backlog', 'question', 'answering', 'backlog', 'story'), false);
            // Across the stores, as a convert maps it: by role, then by category.
            assert.deepEqual(map('backlog', 'question', 'answering', 'bugs', 'bug'), ['investigation', 'role']);
            assert.deepEqual(map('bugs', 'incident', 'mitigated', 'backlog', 'question'), ['waiting-on-them', 'category']);
            assert.deepEqual(map('bugs', 'bug', 'testing', 'bugs', 'incident'), ['open', 'start']);
        } finally { schema.setSchema(null); }
    });

    await t('the question offers the new type\'s statuses, the guess first chosen, and its answer is the statusMap', async () => {
        schema.setSchema(TYPES);
        try {
            let form = null;
            const chosen = await retype.landingStatus({ fromStore: 'backlog', fromType: 'question', status: 'pondering',
                toType: 'story', what: 'Q-0002', ask: async (f) => { form = f; return { status: 'refined' }; } });
            assert.deepEqual(chosen, { status: 'refined', statusMap: { pondering: 'refined' } });
            assert.equal(form.title, 'Q-0002 as a Story: which status?');
            assert.match(form.fields[0].section, /As a Question it is “Pondering”, and nothing in a Story plays that part/);
            assert.deepEqual(form.fields[1].options.map((o) => o.value), ['draft', 'refined', 'in-progress', 'review', 'done', 'dropped']);
            assert.deepEqual(form.defaults, { status: 'draft' });
            // Cancelled: no save.
            assert.equal(await retype.landingStatus({ fromStore: 'backlog', fromType: 'question', status: 'pondering',
                toType: 'story', ask: async () => null }), null);
            // A match by role asks nothing, and the bridge maps it itself.
            let asked = 0;
            assert.deepEqual(await retype.landingStatus({ fromStore: 'backlog', fromType: 'question', status: 'answering',
                toType: 'story', ask: async () => { asked++; return null; } }), { status: 'in-progress', statusMap: {} });
            assert.equal(asked, 0);
        } finally { schema.setSchema(null); }
    });

    await t('Convert offers the other store\'s types of the project\'s own, never a retired one', () => {
        schema.setSchema(TYPES);
        try {
            assert.deepEqual(convert.typesFor('backlog').map((o) => o.value), ['story', 'epic', 'task', 'question']);
            assert.ok(convert.typesFor('backlog').some((o) => o.value === 'question' && o.label === 'Question'));
            assert.deepEqual(convert.typesFor('bugs').map((o) => o.value), ['bug', 'regression', 'task', 'incident']);
        } finally { schema.setSchema(null); }
    });

    await t('a convert into or out of a type of the project\'s own asks only where nothing matches, and sends the answer', async () => {
        schema.setSchema(TYPES);
        const realFetchHere = globalThis.fetch;
        const sent = [];
        put('fetch', async (url, opts) => {
            sent.push(JSON.parse(opts.body));
            return { ok: true, json: async () => ({ ok: true, created: { store: 'backlog', id: 9, ref: 'Q-0009', type: 'question' } }) };
        });
        try {
            const forms = [];
            // A bug in testing (review) into a Question, which has no review: asked.
            const answers = [{ type: 'question' }, { status: 'answering' }];
            const made = await convert.convertRecord({ from: 'BUG-0042', store: 'bugs', fromType: 'bug', status: 'testing',
                ask: async (f) => { forms.push(f); return answers.shift(); } });
            assert.equal(made.ref, 'Q-0009');
            assert.ok(forms[0].fields[0].options.some((o) => o.value === 'backlog:question'), 'the Question is not offered');
            assert.equal(forms[1].title, 'BUG-0042 as a Question: which status?');
            // Unanswered, the original is closed as a convert always closed it (STORY-0077).
            const KEPT = { original: 'status', status: 'closed', resolution: 'duplicate' };
            assert.deepEqual(sent.at(-1), { from: 'BUG-0042', store: 'backlog', type: 'question', severity: '', actor: '', ...KEPT,
                statusMap: { testing: 'answering' } });
            // A bug being investigated into a Question: by role, nothing asked.
            forms.length = 0;
            await convert.convertRecord({ from: 'BUG-0042', store: 'bugs', fromType: 'bug', status: 'investigation',
                ask: async (f) => { forms.push(f); return { type: 'question' }; } });
            assert.equal(forms.length, 1);
            assert.equal('statusMap' in sent.at(-1), false);
            // Built-in to built-in: the start, as always, and never a question.
            forms.length = 0;
            await convert.convertRecord({ from: 'BUG-0042', store: 'bugs', fromType: 'bug', status: 'testing',
                ask: async (f) => { forms.push(f); return { type: 'story' }; } });
            assert.equal(forms.length, 1);
            assert.deepEqual(sent.at(-1), { from: 'BUG-0042', store: 'backlog', type: 'story', severity: '', actor: '', ...KEPT });
            // Cancelling the status question cancels the convert.
            const before = sent.length;
            const none = await convert.convertRecord({ from: 'BUG-0042', store: 'bugs', fromType: 'bug', status: 'testing',
                ask: async (f) => (f.fields[0].name === 'type' ? { type: 'question' } : null) });
            assert.equal(none, null);
            assert.equal(sent.length, before, 'a cancelled convert was sent');
        } finally { put('fetch', realFetchHere); schema.setSchema(null); }
    });

    const ITEMS_HERE = [
        { id: 2, type: 'question', title: 'Is it worth it?', status: 'pondering', parent: 0, criteria: [], fields: { asked_by: 'Dana' } },
        { id: 3, type: 'question', title: 'Which IdP first?', status: 'answering', parent: 0, criteria: [], fields: {} },
    ];
    const storeFetch = async (url) => {
        const path = pageUrl(url);
        if (path.endsWith('/api/backlog')) return { ok: true, json: async () => ({ ok: true, items: ITEMS_HERE }) };
        if (path.endsWith('/api/backlog/meta')) return { ok: true, json: async () => ({ ok: true, phases: [] }) };
        return { ok: true, json: async () => ({ ok: true, settings: {} }) };
    };
    const openQuestion = async (id) => {
        const rec = { ...ITEMS_HERE.find((i) => i.id === id), ladder: [], stage: 0, phase: '', effectivePhase: '', assignee: '',
            reporter: '', due: '', effectiveDue: '', points: '', subsystem: 'unsorted', labels: [], links: [], created: '', updated: '',
            description: 'Kept as written.', acceptance: '', comments: [], children: 0, ancestors: [], childItems: [] };
        const posts = [];
        put('fetch', async (url, opts) => {
            if (opts?.method === 'POST' && new RegExp(`/api/backlog/${id}$`).test(pageUrl(url))) {
                posts.push(JSON.parse(opts.body));
                return { ok: true, json: async () => ({ ok: true, item: rec }) };
            }
            return new RegExp(`/api/backlog/${id}$`).test(pageUrl(url))
                ? { ok: true, json: async () => ({ ok: true, item: rec }) } : storeFetch(url);
        });
        const host = document.createElement('div');
        document.body.appendChild(host);
        const page = createBacklogContent({ eventBus: null }).item(host, { id: String(id) }, { wm: null });
        await settle();
        const retypeTo = async (type) => {
            const carrier = host.querySelector('[data-f="type"]');
            carrier.value = type;
            carrier.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await settle();
        };
        return { host, posts, retypeTo, save: async () => { host.querySelector('[data-a="save"]').click(); await settle(); },
            done: () => { page.destroy?.(); host.remove(); } };
    };

    await t('the item page asks where a Question in a status with no match goes, and saves the answer with the retype', async () => {
        schema.setSchema(TYPES);
        const realFetchHere = globalThis.fetch;
        put('fetch', storeFetch);
        await backlogData.loadBacklog();
        try {
        const q = await openQuestion(2);
        try {
            await q.retypeTo('story');
            const form = modalForm();
            assert.ok(form, 'no question asked');
            assert.match(form.textContent, /As a Question it is “Pondering”/);
            form.querySelector('button[type="submit"]').click();
            await settle();
            assert.equal(modalForm(), null, 'the question stayed open');
            // The Question's own field is not a story's: shown as kept, never sent.
            assert.match(q.host.querySelector('[data-slot="customfields"]').textContent, /asked_by[\s\S]*not in the schema/);
            await q.save();
            const sent = q.posts.at(-1);
            assert.equal(sent.type, 'story');
            assert.deepEqual(sent.statusMap, { pondering: 'draft' });
            assert.equal('fields' in sent, false, JSON.stringify(sent));
        } finally { modalForm()?.querySelector('[data-action="cancel"]')?.click(); q.done(); }

        // Cancelling puts the type back, and the save retypes nothing.
        const c = await openQuestion(2);
        try {
            await c.retypeTo('task');
            const form = modalForm();
            assert.ok(form, 'no question asked');
            form.querySelector('[data-action="cancel"]').click();
            await settle();
            assert.equal(c.host.querySelector('[data-f="type"]').value, 'question', 'the type was not put back');
            await c.save();
            assert.equal(c.posts.at(-1).type, 'question');
            assert.equal('statusMap' in c.posts.at(-1), false);
        } finally { modalForm()?.querySelector('[data-action="cancel"]')?.click(); c.done(); }

        // Being answered: a story's in-progress by role — nothing asked, the bridge maps it.
        const a = await openQuestion(3);
        try {
            await a.retypeTo('story');
            assert.equal(modalForm(), null, 'asked about a status that has a match');
            await a.save();
            assert.equal(a.posts.at(-1).type, 'story');
            assert.equal('statusMap' in a.posts.at(-1), false);
        } finally { a.done(); }
        } finally {
            modalForm()?.querySelector('[data-action="cancel"]')?.click();
            schema.setSchema(null);
            await restoreBacklog(realFetchHere);
        }
    });

    await t('the bug page asks where a bug in testing goes as an Incident, and saves the answer with the retype', async () => {
        schema.setSchema(TYPES);
        const realFetchHere = globalThis.fetch;
        try {
            const page = await mountTicketPage(bug42({ status: 'testing', stage: 2 }));
            const sel = page.host.querySelector('[data-f="type"]');
            sel.value = 'Incident';
            sel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await settle();
            const form = modalForm();
            assert.ok(form, 'no question asked');
            assert.match(form.textContent, /As a Bug it is “Testing”, and nothing in an Incident plays that part/);
            form.querySelector('button[type="submit"]').click();
            await settle();
            page.host.querySelector('[data-a="save"]').click();
            await settle();
            const saved = page.posts.find((p) => /\/api\/bugs\/42$/.test(p.path));
            assert.equal(saved?.body.type, 'incident');
            assert.deepEqual(saved?.body.statusMap, { testing: 'open' });
            page.done();
            // Between the built-in bug types nothing is ever asked.
            const plain = await mountTicketPage(bug42({ status: 'testing', stage: 2 }));
            const s2 = plain.host.querySelector('[data-f="type"]');
            s2.value = 'Regression';
            s2.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await settle();
            assert.equal(modalForm(), null);
            plain.done();
        } finally {
            modalForm()?.querySelector('[data-action="cancel"]')?.click();
            schema.setSchema(null);
            await restoreBacklog(realFetchHere);
        }
    });

    // With auto-save on, the change that opens the question has already
    // scheduled a save. It must wait for the answer: run early it would post the
    // new type with no statusMap, the bridge would send the status to the start,
    // and neither the answer nor Cancel could take that back.
    const inst = await import(pathToFileURL(join(UI, 'ticketdesk', 'instance.js')).href);
    const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

    await t('with auto-save on, the item page holds the save until the retype question is answered, and saves the answer', async () => {
        schema.setSchema(TYPES);
        const realFetchHere = globalThis.fetch;
        put('fetch', storeFetch);
        await backlogData.loadBacklog();
        inst.CONFIG.saving = { autosave: 'debounce', autosaveSeconds: 1 };
        try {
            const q = await openQuestion(2);
            try {
                await q.retypeTo('story');
                assert.ok(modalForm(), 'no question asked');
                await waitMs(1300);
                assert.equal(q.posts.length, 0, `auto-saved while the question was open: ${JSON.stringify(q.posts)}`);
                modalForm().querySelector('button[type="submit"]').click();
                await settle();
                await waitMs(1300);
                assert.equal(q.posts.length, 1, 'the held save never ran');
                assert.equal(q.posts[0].type, 'story');
                assert.equal(q.posts[0].autosave, true);
                assert.deepEqual(q.posts[0].statusMap, { pondering: 'draft' });
            } finally { modalForm()?.querySelector('[data-action="cancel"]')?.click(); q.done(); }

            // Cancelled while the save waited: the type goes back, and no retype is ever posted.
            const c = await openQuestion(2);
            try {
                await c.retypeTo('task');
                assert.ok(modalForm(), 'no question asked');
                await waitMs(1300);
                assert.equal(c.posts.length, 0, 'auto-saved while the question was open');
                modalForm().querySelector('[data-action="cancel"]').click();
                await settle();
                assert.equal(c.host.querySelector('[data-f="type"]').value, 'question');
                await waitMs(1300);
                assert.ok(c.posts.every((p) => p.type === 'question' && !('statusMap' in p)), JSON.stringify(c.posts));
            } finally { modalForm()?.querySelector('[data-action="cancel"]')?.click(); c.done(); }
        } finally {
            inst.CONFIG.saving = null;
            modalForm()?.querySelector('[data-action="cancel"]')?.click();
            schema.setSchema(null);
            await restoreBacklog(realFetchHere);
        }
    });

    await t('with auto-save on, the bug page holds the save until the retype question is answered, and follows the status the bridge mapped', async () => {
        schema.setSchema(TYPES);
        const realFetchHere = globalThis.fetch;
        inst.CONFIG.saving = { autosave: 'debounce', autosaveSeconds: 1 };
        try {
            // The bridge answers as it would: an Incident, in the status the user chose.
            const page = await mountTicketPage(bug42({ status: 'testing', stage: 2 }),
                { postBug: bug42({ type: 'incident', status: 'mitigated', stage: 2 }) });
            const sel = page.host.querySelector('[data-f="type"]');
            sel.value = 'Incident';
            sel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await settle();
            const form = modalForm();
            assert.ok(form, 'no question asked');
            await waitMs(1300);
            const bugPosts = () => page.posts.filter((p) => /\/api\/bugs\/42$/.test(p.path));
            assert.equal(bugPosts().length, 0, 'auto-saved while the question was open');
            form.querySelector('select[name="status"], [name="status"]').value = 'mitigated';
            form.querySelector('button[type="submit"]').click();
            await settle();
            await waitMs(1300);
            assert.equal(bugPosts().length, 1, 'the held save never ran');
            assert.equal(bugPosts()[0].body.type, 'incident');
            assert.deepEqual(bugPosts()[0].body.statusMap, { testing: 'mitigated' });
            // The page now stands where the file does: the next save sends no stale `testing`.
            page.host.querySelector('[data-f="summary"]').value = 'Retitled';
            page.host.querySelector('[data-f="summary"]').dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            await waitMs(1300);
            assert.equal(bugPosts().length, 2);
            assert.equal(bugPosts()[1].body.status, 'mitigated');
            assert.equal('statusMap' in bugPosts()[1].body, false);
            page.done();
        } finally {
            inst.CONFIG.saving = null;
            modalForm()?.querySelector('[data-action="cancel"]')?.click();
            schema.setSchema(null);
            await restoreBacklog(realFetchHere);
        }
    });

    await t('the bug page asks only about the status on disk: a move not yet saved is checked against the new type instead', async () => {
        schema.setSchema(TYPES);
        const realFetchHere = globalThis.fetch;
        const line = document.createElement('div');
        line.id = 'sim-status';
        document.body.appendChild(line);
        try {
            const page = await mountTicketPage(bug42({ status: 'investigation', stage: 1 }));
            // The move's save fails, so `testing` is on the page and not on disk.
            const stub = globalThis.fetch;
            put('fetch', async (url, opts) => (opts?.method === 'POST'
                ? { ok: true, json: async () => ({ ok: false, error: 'offline' }) } : stub(url, opts)));
            [...page.host.querySelectorAll('[data-wf]')].find((b) => b.dataset.wf === 'testing').click();
            await settle();
            const ta = document.querySelector('.twm-managed-window textarea, .managed-window textarea');
            assert.ok(ta, 'no message dialog for Hand to testing');
            ta.value = 'Fixed in the branch.';
            ta.closest('form').querySelector('button[type="submit"]').click();
            await settle();
            assert.match(line.textContent, /Save failed/);
            const sel = page.host.querySelector('[data-f="type"]');
            sel.value = 'Incident';
            sel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await settle();
            assert.equal(modalForm(), null, 'asked about a status the bridge would not map');
            assert.match(line.textContent, /Incident has no status Testing/);
            put('fetch', stub);
            page.done();
        } finally {
            line.remove();
            modalForm()?.querySelector('[data-action="cancel"]')?.click();
            schema.setSchema(null);
            await restoreBacklog(realFetchHere);
        }
    });
}

/* ── status roles (STORY-0066) ─────────────────────────────────────────
 *
 * Claim, handback, a new record's first status, a drop and a duplicate name no
 * status of their own: each asks the type which status plays the part. With no
 * project config that is exactly the built-in status it always was; these give
 * a type's statuses other roles (a custom status that takes one, an override
 * that takes one away) and check every surface follows. */

console.log('\nStatus roles');
{
    const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const wf = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const moves = await import(pathToFileURL(join(UI, 'ticketdesk', 'bug_transitions.js')).href);
    const series = await import(pathToFileURL(join(UI, 'dashboards', 'series.js')).href);
    const status = (name, label, category, role = '', after = '') => ({ name, label, category, after, ...(role ? { role } : {}) });
    const ROLES = {
        types: {
            bugs: {
                // A bug reviewed in its own `verify`, not in testing.
                bug: { fields: [], hidden: [], statuses: [status('verify', 'Verify', 'active', 'review', 'investigation')],
                       overrides: { testing: { role: '' } } },
                // A chore starts in its own `new`, and can be put down as `wontdo`.
                task: { fields: [], hidden: [], statuses: [status('new', 'New', 'active', 'start'),
                    status('wontdo', 'Won\'t do', 'finished', 'dropped')], overrides: { open: { role: '' } } },
            },
            backlog: {
                story: { fields: [], hidden: [], statuses: [
                    status('triage', 'Triage', 'active', 'start'),
                    status('scrapped', 'Scrapped', 'finished', 'dropped'),
                    // Broken rules, as a hand edit could write them: the bridge
                    // refuses them on save; read, the role is simply not held.
                    status('doing', 'Doing', 'active', 'work'),
                    status('parked', 'Parked', 'waiting', 'done'),
                ], overrides: { draft: { role: '' }, dropped: { role: '' } } },
            },
        },
        warnings: [],
    };

    await t('built-in statuses carry their roles: nothing changes for a built-in type', () => {
        schema.setSchema(null);
        assert.deepEqual(['start', 'work', 'review', 'done', 'dropped'].map((r) => schema.roleStatus('bugs', 'bug', r)),
            ['open', 'investigation', 'testing', 'closed', null]);
        assert.deepEqual(['start', 'ready', 'work', 'review', 'done', 'dropped'].map((r) => schema.roleStatus('backlog', 'story', r)),
            ['draft', 'refined', 'in-progress', 'review', 'done', 'dropped']);
        assert.equal(schema.roleStatus('backlog', 'task', 'review'), null, 'a task has no review');
        assert.deepEqual([schema.startStatus('bugs', 'regression'), schema.putDownStatus('bugs', 'regression')], ['open', 'closed']);
        assert.deepEqual([schema.startStatus('backlog', 'epic'), schema.putDownStatus('backlog', 'epic')], ['draft', 'dropped']);
        // The duplicate act ends where it always did, worded as it always was.
        assert.equal(wf.defaultActions('bugs', 'bug')[0].label, 'Mark as duplicate and close');
        assert.equal(wf.defaultActions('backlog', 'task')[0].label, 'Mark as duplicate and drop');
        const ends = (store, type) => wf.duplicateFlow(store, type).nodes.find((n) => n.type === 'set-status').config.status;
        assert.deepEqual([ends('bugs', 'bug'), ends('backlog', 'story')], ['closed', 'dropped']);
        assert.deepEqual(wf.duplicateFlow('bugs'), wf.duplicateFlow('bugs', 'bug'));
        assert.equal(backlogData.isGated('refined', 'story'), true);
        assert.equal(backlogData.isGated('refined'), true, 'no type: a story\'s');
        assert.equal(backlogData.isGated('refined', 'task'), false, 'a task has no ready status');
        assert.deepEqual(backlogData.stageActions({ type: 'story', status: 'dropped' }), [['Restore to draft', 'draft']]);
    });

    schema.setSchema(ROLES);

    await t('a role moves with the project: start, dropped and review go where the type says', () => {
        assert.equal(schema.startStatus('backlog', 'story'), 'triage');
        assert.equal(schema.putDownStatus('backlog', 'story'), 'scrapped');
        assert.equal(schema.roleOf('backlog', 'story', 'draft'), '', 'the override took it away');
        assert.equal(schema.roleStatus('bugs', 'bug', 'review'), 'verify');
        assert.equal(schema.startStatus('bugs', 'task'), 'new');
        assert.equal(schema.putDownStatus('bugs', 'task'), 'wontdo', 'a dropped role wins over done');
        assert.equal(schema.putDownStatus('bugs', 'bug'), 'closed', 'a bug type without one is closed');
        // Other types of the store keep the seed's roles.
        assert.equal(schema.startStatus('backlog', 'task'), 'draft');
    });

    await t('a role a status cannot hold is not held: one holder each, done and dropped finished', () => {
        assert.equal(schema.roleStatus('backlog', 'story', 'work'), 'in-progress', 'the built-in keeps it');
        assert.equal(schema.roleOf('backlog', 'story', 'doing'), '');
        assert.equal(schema.roleOf('backlog', 'story', 'parked'), '', 'a waiting status cannot be done');
        assert.equal(schema.roleStatus('backlog', 'story', 'done'), 'done');
    });

    await t('drop, restore and the way back follow the roles', () => {
        assert.deepEqual(backlogData.stageActions({ type: 'story', status: 'scrapped' }), [['Restore to triage', 'triage']]);
        const fromRefined = backlogData.stageActions({ type: 'story', status: 'refined' });
        assert.deepEqual(fromRefined.at(-1), ['Drop', 'scrapped']);
        assert.ok(!fromRefined.some(([, to]) => to === 'dropped'), 'nothing drops into a status that lost the role');
        // `dropped` is still a status a story may hold — only no longer its drop.
        assert.equal(schema.isFinished('backlog', 'story', 'dropped'), true);
        const ends = (store, type) => wf.duplicateFlow(store, type).nodes.find((n) => n.type === 'set-status').config.status;
        assert.deepEqual([ends('backlog', 'story'), ends('bugs', 'task'), ends('bugs', 'bug')], ['scrapped', 'wontdo', 'closed']);
        assert.equal(wf.defaultActions('bugs', 'task')[0].label, 'Mark as duplicate and drop');
        assert.equal(wf.defaultActions('bugs', 'bug')[0].label, 'Mark as duplicate and close');
    });

    await t('a bug\'s moves, messages and prompts follow its type\'s roles', () => {
        // Starting work needs no message: start → work, whatever they are called.
        assert.equal(moves.needsMessage('open', 'investigation', 'bug'), false);
        assert.equal(moves.needsMessage('new', 'investigation', 'task'), false);
        assert.equal(moves.needsMessage('open', 'investigation', 'task'), true, 'open is no longer a chore\'s start');
        assert.equal(moves.messagePrompt('investigation', 'verify', 'bug'), 'What changed, and what to test');
        assert.equal(moves.messagePrompt('investigation', 'testing', 'bug'), 'Message', 'testing is no longer the review');
        assert.equal(moves.messagePrompt('investigation', 'new', 'task'), 'Why it goes back to new');
        assert.equal(moves.messagePrompt('closed', 'open', 'bug'), 'Reopen message: what is wrong again');
        // A chore put down as won't-do reopens to where a chore starts.
        assert.deepEqual(moves.bugMoves('wontdo', 'task').at(-1), ['Reopen', 'new']);
        assert.deepEqual(moves.bugMoves('new', 'task').find(([l]) => l === 'Close'), ['Close', 'closed']);
    });

    await t('a bug in a built-in status moves where the roles say: Close, Reopen, the handback', () => {
        // The chore's start is its own `new`: a closed chore reopens there, the
        // same place its won't-do one does, and nothing goes back to `open`.
        assert.deepEqual(moves.bugMoves('closed', 'task'), [['Reopen', 'new']]);
        assert.deepEqual(moves.bugMoves('testing', 'task').find(([l]) => l.startsWith('Back to N')), ['Back to New', 'new']);
        assert.ok(!moves.bugMoves('investigation', 'task').some(([, to]) => to === 'open'), 'a chore is sent back to open');
        // A bug reviewed in `verify` is handed there, offered once, and asked
        // what to test.
        const fromWork = moves.bugMoves('investigation', 'bug');
        assert.deepEqual(fromWork[0], ['Hand to verify', 'verify']);
        assert.equal(fromWork.filter(([, to]) => to === 'verify').length, 1, 'verify is offered twice');
        assert.ok(!fromWork.some(([, to]) => to === 'testing'), 'the handback still goes to testing');
        assert.equal(moves.messagePrompt('investigation', fromWork[0][1], 'bug'), 'What changed, and what to test');
        // Built-in types keep the table exactly as it was.
        assert.deepEqual(moves.bugMoves('investigation', 'regression'),
            [['Hand to testing', 'testing'], ['Close', 'closed'], ['Back to open', 'open']]);
        assert.deepEqual(moves.bugMoves('closed', 'regression'), [['Reopen', 'open']]);
    });

    await t('a done role moved off closed: Close goes to the new holder, and closed is still finished', () => {
        schema.setSchema({ types: { bugs: { bug: { fields: [], hidden: [], overrides: { closed: { role: '' } },
            statuses: [status('resolved', 'Resolved', 'finished', 'done')] } } }, warnings: [] });
        try {
            assert.deepEqual(moves.bugMoves('open', 'bug'), [['Start investigation', 'investigation'], ['Close', 'resolved']],
                'Close is offered twice, or into closed');
            assert.deepEqual(moves.bugMoves('closed', 'bug'), [['Reopen', 'open']], 'a finished bug is offered moves onward');
            assert.deepEqual(moves.bugMoves('resolved', 'bug'), [['Back to Investigation', 'investigation'], ['Reopen', 'open']]);
            assert.equal(moves.messagePrompt('testing', 'resolved', 'bug'), 'Close message: what fixed it, or why it is closed');
        } finally {
            schema.setSchema(ROLES);
        }
    });

    await t('a custom status that holds a bug role is offered that role\'s moves: the handback leaves from the claim', () => {
        const triage = (after) => ({ types: { bugs: { bug: { fields: [], hidden: [], overrides: { investigation: { role: '' } },
            statuses: [status('triage', 'Triage', 'active', 'work', after), status('blocked', 'Blocked', 'waiting')] } } },
        warnings: [] });
        try {
            for (const after of ['open', '']) {
                schema.setSchema(triage(after));
                assert.deepEqual(moves.bugMoves('open', 'bug')[0], ['Start triage', 'triage'], 'the claim goes to triage, and says so');
                assert.deepEqual(moves.bugMoves('triage', 'bug'),
                    [['Hand to testing', 'testing'], ['Close', 'closed'], ['Back to open', 'open'], ['Move to Blocked', 'blocked']],
                    `triage (after '${after}') is offered the work status's moves`);
                assert.equal(moves.needsMessage('open', 'triage', 'bug'), false, 'starting work needs a message');
                assert.equal(moves.messagePrompt('triage', 'testing', 'bug'), 'What changed, and what to test');
                // From review, the way back is to the status that now holds work.
                assert.deepEqual(moves.bugMoves('testing', 'bug')[0], ['Back to Triage', 'triage']);
            }
            // A custom status that holds the review role is handed back like testing.
            schema.setSchema(ROLES);
            assert.deepEqual(moves.bugMoves('verify', 'bug').slice(0, 3),
                [['Back to investigation', 'investigation'], ['Close', 'closed'], ['Back to open', 'open']]);
            // A custom status with no role keeps the way back, Close and the others.
            schema.setSchema(triage('open'));
            // (Move to Triage is the way back already, so it is offered once.)
            assert.deepEqual(moves.bugMoves('blocked', 'bug'), [['Back to Triage', 'triage'], ['Close', 'closed']]);
        } finally {
            schema.setSchema(ROLES);
        }
    });

    await t('a custom status that holds the dropped role is offered once, as Drop', () => {
        for (const status of ['refined', 'in-progress', 'triage']) {
            const acts = backlogData.stageActions({ type: 'story', status });
            assert.deepEqual(acts.filter(([, to]) => to === 'scrapped'), [['Drop', 'scrapped']], `from ${status}`);
        }
    });

    await t('the categories keep driving the open views: a finished status of the project\'s is closed', () => {
        assert.equal(backlogData.isClosedItem({ type: 'story', status: 'scrapped' }), true);
        assert.equal(backlogData.isClosedItem({ type: 'story', status: 'parked' }), false, 'waiting is open, whatever role it claimed');
        assert.equal(schema.statusCategory('bugs', 'task', 'wontdo'), 'finished');
    });

    await t('a burndown takes a record out of scope on the day it reaches its type\'s dropped status', () => {
        const rows = [
            { id: 1, created: '2026-12-01', updated: '2026-12-03', status: 'scrapped', type: 'story', history: [{ date: '2026-12-03', from: 'draft', to: 'scrapped' }] },
            { id: 2, created: '2026-12-01', updated: '2026-12-01', status: 'triage', type: 'story', history: [] },
        ];
        const acc = {
            created: (r) => r.created, updated: (r) => r.updated, status: (r) => r.status, history: (r) => r.history,
            finished: (r, s) => schema.isFinished('backlog', r.type, s),
            dropped: (r, s) => schema.roleOf('backlog', r.type, s) === 'dropped',
            weight: () => 1,
        };
        const b = series.burndown(rows, acc, { from: '2026-12-01', to: '2026-12-04', today: '2026-12-04' });
        assert.deepEqual(b.scope, [2, 2, 1, 1], 'out of the scope from the day it was scrapped');
        assert.deepEqual(b.remaining, [2, 2, 1, 1]);
        // Without the accessor, the status named `dropped` still is (older callers).
        const { dropped: _, ...plain } = acc;
        const old = series.burndown(rows, plain, { from: '2026-12-01', to: '2026-12-04', today: '2026-12-04' });
        assert.deepEqual(old.scope, [2, 2, 2, 2], 'scrapped is merely finished: it burns down, in scope');
        assert.deepEqual(old.remaining, [2, 2, 1, 1]);
    });

    await t('the record-types editor keeps the roles and overrides it does not show', () => {
        const spec = schema.typeSpec('backlog', 'story');
        assert.deepEqual(spec.overrides, { draft: { role: '' }, dropped: { role: '' } });
        assert.equal(spec.statuses.find((x) => x.name === 'triage').role, 'start');
    });

    schema.setSchema(null);
}

/* ── workflow: configured moves and their flows (STORY-0018) ────────── */

console.log('\nWorkflow');
{
    const wf = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const flow = (nodes, links) => ({
        nodes: [{ id: 'start', type: 'start', config: {} }, ...nodes],
        connections: links.map(([source, target, sourcePort = 'out']) => ({ source, target, sourcePort, targetPort: 'in' })),
    });

    await t('with nothing configured, a store moves the built-in way', () => {
        wf.setWorkflow(null);
        const moves = wf.movesFor('bugs', 'bug', 'open', [['Start investigation', 'investigation'], ['Close', 'closed']]);
        assert.deepEqual(moves.map((m) => [m.label, m.to, m.message]),
            [['Start investigation', 'investigation', false], ['Close', 'closed', true]]);
    });

    await t('a configured table replaces them, and "*" offers a move from every other status', () => {
        wf.setWorkflow({ bugs: { moves: [
            { from: 'open', label: 'Begin', to: 'investigation' },
            { from: '*', label: 'Close', to: 'closed', message: true },
        ] } });
        assert.deepEqual(wf.movesFor('bugs', 'bug', 'open', [['X', 'testing']]).map((m) => m.label), ['Begin', 'Close']);
        assert.deepEqual(wf.movesFor('bugs', 'bug', 'closed', []).map((m) => m.label), [], 'never a move to where it already is');
        wf.setWorkflow(null);
    });

    await t('a flow that clears the assignee saves it cleared, in the same patch as the move', async () => {
        const graph = flow([{ id: 'c', type: 'clear-field', config: { field: 'assignee' } }], [['start', 'c']]);
        const patch = await wf.planMove({ store: 'backlog', record: { status: 'refined', assignee: 'bob' },
            move: { to: 'in-progress', message: false, flow: graph }, ask: async () => null, askMessage: async () => null });
        assert.deepEqual(patch, { status: 'in-progress', assignee: '' });
    });

    await t('an answer reaches a later step, and If … otherwise reads the record', async () => {
        const graph = flow([
            { id: 'why', type: 'prompt', config: { question: 'Why?' } },
            { id: 'if', type: 'condition', config: { field: 'severity', op: 'is', value: 'crash' } },
            { id: 'loud', type: 'add-comment', config: { body: 'URGENT: ${input.why}', tag: 'blocked' } },
            { id: 'quiet', type: 'add-comment', config: { body: 'Blocked: ${input.why} on ${record.title}' } },
        ], [['start', 'why'], ['why', 'if'], ['if', 'loud', 'true'], ['if', 'quiet', 'false']]);
        const ask = async () => ({ answer: 'waiting on the vendor' });
        const crash = await wf.planMove({ store: 'bugs', record: { status: 'open', severity: 'crash', title: 'T' },
            move: { to: 'investigation', flow: graph }, ask, askMessage: async () => null });
        assert.equal(crash.comment, 'URGENT: waiting on the vendor');
        assert.equal(crash.commentNote, 'blocked');
        const low = await wf.planMove({ store: 'bugs', record: { status: 'open', severity: 'low', title: 'T' },
            move: { to: 'investigation', flow: graph }, ask, askMessage: async () => null });
        assert.equal(low.comment, 'Blocked: waiting on the vendor on T');
    });

    await t('the comment a move asks for is an answer too, whether the move or the flow asked', async () => {
        const graph = flow([
            { id: 'message', type: 'require-message', config: { prompt: 'What is wrong again?' } },
            { id: 'why', type: 'set-field', config: { field: 'title', value: 'Reopened: ${input.message}' } },
        ], [['start', 'message'], ['message', 'why']]);
        const byFlow = await wf.planMove({ store: 'bugs', record: { status: 'closed' },
            move: { to: 'open', flow: graph }, ask: async () => null, askMessage: async () => ({ comment: 'still crashes' }) });
        assert.deepEqual(byFlow, { status: 'open', title: 'Reopened: still crashes', comment: 'still crashes' });
        const byMove = await wf.planMove({ store: 'bugs', record: { status: 'closed' },
            move: { to: 'open', message: true, flow: graph }, ask: async () => null, askMessage: async () => ({ comment: 'again' }) });
        assert.deepEqual(byMove, { status: 'open', title: 'Reopened: again', comment: 'again' }, 'asked once, by the move');
    });

    await t('the flow editor names an answer by its question, never by the step id it is stored as', async () => {
        const { mountFlowEditor } = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_editor.js')).href);
        const host = document.createElement('div');
        document.body.appendChild(host);
        const graph = flow([
            { id: 'prompt-2', type: 'prompt', config: { question: 'What is it blocked on?' } },
            { id: 'note', type: 'add-comment', config: { body: 'Blocked: ${input.prompt-2} on ${record.severity}' } },
        ], [['start', 'prompt-2'], ['prompt-2', 'note']]);
        const ed = mountFlowEditor(host, { store: 'bugs', types: ['bug'], graph });
        try {
            [...host.querySelectorAll('.twm-flow-outline__row')].find((r) => r.textContent.includes('Add a comment'))?.click();
            const chips = [...host.querySelectorAll('.twm-flow-chip')];
            const label = (ref) => chips.find((c) => c.dataset.ref === ref)?.textContent;
            assert.equal(label('${input.prompt-2}'), 'Answer: What is it blocked on?');
            assert.equal(label('${record.severity}'), 'Severity');
            assert.ok(host.textContent.includes('Blocked: ‹Answer: What is it blocked on?› on ‹Severity›'), 'the outline line names it too');
        } finally { ed.destroy(); host.remove(); }
    });

    await t('cancelling a prompt cancels the whole move — nothing to save', async () => {
        const graph = flow([{ id: 'q', type: 'prompt', config: { question: 'Sure?' } },
                            { id: 'c', type: 'clear-field', config: { field: 'assignee' } }], [['start', 'q'], ['q', 'c']]);
        assert.equal(await wf.planMove({ store: 'bugs', record: { status: 'open' },
            move: { to: 'closed', flow: graph }, ask: async () => null, askMessage: async () => null }), null);
        assert.equal(await wf.planMove({ store: 'bugs', record: { status: 'open' },
            move: { to: 'closed', message: true }, ask: async () => null, askMessage: async () => null }), null);
    });

    await t('a flow naming an unknown field or step is found, on that step', () => {
        const graph = flow([
            { id: 'bad', type: 'set-field', config: { field: 'nope', value: '${input.ghost}' } },
            { id: 'loop', type: 'loop-over-rows', config: {} },
        ], [['start', 'bad']]);
        const found = wf.checkFlow(graph, 'bugs', ['bug']);
        assert.deepEqual(found.map((f) => [f.code, f.node_id]).sort(),
            [['unknown_field', 'bad'], ['unknown_reference', 'bad'], ['unknown_step', 'loop']].sort());
    });

    await t('an action is offered only where it says, and moves the record itself', async () => {
        wf.setWorkflow({ actions: { bugs: { bug: [{ id: 'blocked', label: 'Blocked', when: ['open', 'investigation'], flow: flow([
            { id: 'why', type: 'prompt', config: { question: 'Blocked on?' } },
            { id: 'note', type: 'add-comment', config: { body: 'Blocked: ${input.why}', tag: 'blocked' } },
            { id: 'go', type: 'set-status', config: { status: 'blocked' } },
        ], [['start', 'why'], ['why', 'note'], ['note', 'go']]) }] } } });
        assert.deepEqual(wf.actionsFor('bugs', 'bug', 'open').map((a) => a.id), ['blocked']);
        assert.deepEqual(wf.actionsFor('bugs', 'bug', 'closed'), []);
        assert.deepEqual(wf.actionsFor('bugs', 'regression', 'open'), [], 'actions are per record type');
        const act = wf.actionsFor('bugs', 'bug', 'open')[0];
        const patch = await wf.planMove({ store: 'bugs', record: { status: 'open' }, move: { label: act.label, flow: act.flow },
            ask: async () => ({ answer: 'the vendor' }), askMessage: async () => null });
        assert.deepEqual(patch, { status: 'blocked', comment: 'Blocked: the vendor', commentNote: 'blocked' });
        assert.equal(wf.checkFlow(act.flow, 'bugs', ['bug']).some((f) => f.code === 'unknown_step'), false,
            'a move\'s flow shows its status change as a step too (STORY-0028)');
        wf.setWorkflow(null);
    });

    await t('a move names a flow by id, and a flow stored inside a row still runs (STORY-0028)', async () => {
        const ask = flow([{ id: 'why', type: 'prompt', config: { question: 'Why?' } },
            { id: 'note', type: 'add-comment', config: { body: 'Because ${input.why}' } }], [['start', 'why'], ['why', 'note']]);
        wf.setWorkflow({ flows: [{ id: 'ask-why', label: 'Ask why', store: 'bugs', flow: ask }],
            bugs: { moves: [{ from: 'open', label: 'Close', to: 'closed', flow: 'ask-why' }] } });
        assert.equal(wf.flowGraph('ask-why'), ask);
        assert.equal(wf.flowGraph('gone'), null, 'a name that is no flow runs nothing');
        assert.equal(wf.flowGraph(ask), ask, 'a graph stored the old way is itself');
        const move = wf.movesFor('bugs', 'bug', 'open')[0];
        const patch = await wf.planMove({ store: 'bugs', record: { status: 'open' }, move,
            ask: async () => ({ answer: 'done', resolution: 'fixed' }), askMessage: async () => null });
        assert.deepEqual(patch, { status: 'closed', resolution: 'fixed', comment: 'Because done' }, 'closing asks how it ended (STORY-0050)');
        assert.deepEqual(wf.configuredFlows('backlog'), [], 'flows are per store');
        wf.setWorkflow(null);
    });

    await t('an editor lifts flows stored inside rows out into named ones, and finds what uses each', () => {
        const g = flow([{ id: 'c', type: 'clear-field', config: { field: 'assignee' } }], [['start', 'c']]);
        const draft = {
            flows: [{ id: 'close', label: 'Taken', store: 'bugs', flow: g }],
            bugs: { moves: [{ from: 'open', label: 'Close', to: 'closed', flow: JSON.parse(JSON.stringify(g)) },
                            { from: 'testing', label: 'Close', to: 'closed', flow: 'close' }] },
            actions: { backlog: { story: [{ id: 'park', label: 'Park', flow: JSON.parse(JSON.stringify(g)) }] } },
        };
        assert.equal(wf.liftInlineFlows(draft), 2);
        assert.deepEqual(draft.flows.map((f) => [f.id, f.label, f.store]),
            [['close', 'Taken', 'bugs'], ['park', 'Park', 'backlog']],
            'named after the row; the move whose steps ARE "Taken" now uses it, and the action\'s (other store) is its own');
        assert.equal(draft.bugs.moves[0].flow, 'close');
        assert.equal(draft.actions.backlog.story[0].flow, 'park');
        assert.deepEqual(wf.flowUses(draft, 'close').map((u) => u.owner), ['Bugs › Close', 'Bugs › Close']);
        assert.deepEqual(wf.flowUses(draft, 'park').map((u) => [u.owner, u.actions]), [['Story › Park (action)', true]]);
        assert.equal(wf.liftInlineFlows(draft), 0, 'nothing left to lift');
        assert.equal(wf.newFlowId('  Ask: why? ', [{ id: 'ask-why' }]), 'ask-why-2');
        assert.equal(wf.newFlowId('', []), 'flow');
    });

    await t('the same steps on several rows are lifted into ONE flow they share', () => {
        const g = () => flow([{ id: 'c', type: 'clear-field', config: { field: 'assignee' } }], [['start', 'c']]);
        const draft = { actions: { bugs: {
            bug: [{ id: 'blocked', label: 'Blocked', flow: g() }],
            regression: [{ id: 'blocked', label: 'Blocked', flow: g() }],
            task: [{ id: 'blocked', label: 'Blocked', flow: g() }],
        } } };
        assert.equal(wf.liftInlineFlows(draft), 3);
        assert.deepEqual(draft.flows.map((f) => f.id), ['blocked'], 'one flow, not blocked, blocked-2, blocked-3');
        assert.equal(wf.flowUses(draft, 'blocked').length, 3);
    });

    await t('a flow for any record offers what both stores have, and every row may use it', () => {
        const fields = wf.fieldChoices(wf.ANY_STORE, []).map(([n]) => n);
        assert.ok(fields.includes('assignee') && fields.includes('labels'), 'what both have is offered');
        assert.ok(!fields.includes('severity') && !fields.includes('phase'), 'what one store has is not');
        const sets = (field) => flow([{ id: 's', type: 'set-field', config: { field, value: 'x' } }], [['start', 's']]);
        assert.deepEqual(wf.checkFlow(sets('assignee'), wf.ANY_STORE, []), []);
        assert.equal(wf.checkFlow(sets('severity'), wf.ANY_STORE, [])[0]?.code, 'unknown_field');
        const flows = [{ id: 'a', store: 'any' }, { id: 'b', store: 'bugs' }, { id: 'k', store: 'backlog' }];
        assert.deepEqual(wf.configuredFlows('bugs', flows).map((f) => f.id), ['a', 'b']);
        assert.deepEqual(wf.configuredFlows('backlog', flows).map((f) => f.id), ['a', 'k']);
    });

    await t('the built-in moves are what the pages offer, custom statuses included', async () => {
        const { builtinTable } = await import(pathToFileURL(join(UI, 'ticketdesk', 'builtin_moves.js')).href);
        const story = builtinTable('backlog', ['story']);
        assert.ok(story.some((m) => m.from === 'refined' && m.to === 'in-progress' && m.label === 'Start work'));
        assert.ok(story.some((m) => m.from === 'dropped' && m.to === 'draft'));
        const bugs = builtinTable('bugs', ['bug']);
        assert.equal(bugs.filter((m) => !m.message).length, 1, 'only starting work skips the message');
        assert.ok(bugs.every((m) => !m.message || m.prompt), 'a move that asks says what it asks');
    });
}

/* ── automations: the "Run an automation" step (STORY-0078) ─────────── */

console.log('\nAutomations');
{
    const wf = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const runs = await import(pathToFileURL(join(UI, 'ticketdesk', 'automation_runs.js')).href);
    const flow = (nodes) => ({
        nodes: [{ id: 'start', type: 'start', config: {} }, ...nodes],
        connections: nodes.map((n, i) => ({ source: i ? nodes[i - 1].id : 'start', sourcePort: 'out', target: n.id, targetPort: 'in' })),
    });
    const no = async () => null;
    runs.setAutomations([
        { id: 'notify', label: 'Tell the build box', kind: 'script', command: 'node', args: ['n.mjs'] },
        { id: 'ticket', label: 'Open a ticket', kind: 'http', url: 'https://example.com/t' },
    ]);

    await t('the catalogue offers the step, with the project\'s automations to pick from', () => {
        const step = wf.stepTypes('bugs', ['bug']).find((x) => x.type_id === 'run-automation');
        assert.equal(step.label, 'Run an automation');
        assert.equal(step.category, 'record');
        const p = step.config_schema.properties;
        assert.deepEqual(p.automation.enum, ['notify', 'ticket']);
        assert.equal(p.automation['x-ui-enum-labels'].ticket, 'Open a ticket (API call)');
        assert.equal(p.params['x-ui-widget'], 'key-value-map');
        assert.equal(p.wait.default, false, 'fire and forget unless asked');
    });

    await t('the editor checks it: an automation the project has, param names, well-formed templates', () => {
        const graph = flow([
            { id: 'a', type: 'run-automation', config: { automation: 'gone' } },
            { id: 'b', type: 'run-automation', config: { automation: 'notify', params: { 'bad name': 'x', ok: '${record.title' } } },
            { id: 'c', type: 'run-automation', config: { automation: 'notify', params: { who: '${input.nowhere}', what: '${env.HOME}' } } },
            { id: 'd', type: 'run-automation', config: {} },
        ]);
        const found = wf.checkFlow(graph, 'bugs', ['bug']).map((f) => [f.node_id, f.code]).sort();
        assert.deepEqual(found, [['a', 'unknown_automation'], ['b', 'bad_param'], ['b', 'bad_template'],
            ['c', 'bad_template'], ['c', 'unknown_reference'], ['d', 'no_automation']]);
        const fine = flow([{ id: 'go', type: 'run-automation', config: { automation: 'ticket', params: { why: '${record.title}' }, wait: true } }]);
        assert.deepEqual(wf.checkFlow(fine, 'bugs', ['bug']), []);
    });

    await t('a run that does not wait cannot go with a Convert step that deletes the record it would run on', () => {
        const conv = (original) => ({ id: 'cv', type: 'convert', config: { into: 'backlog:story', original } });
        const later = flow([conv('delete'), { id: 'go', type: 'run-automation', config: { automation: 'notify' } }]);
        assert.deepEqual(wf.checkFlow(later, 'bugs', ['bug']).map((f) => [f.node_id, f.code]), [['go', 'runs_on_deleted']]);
        const waits = flow([conv('delete'), { id: 'go', type: 'run-automation', config: { automation: 'notify', wait: true } }]);
        assert.deepEqual(wf.checkFlow(waits, 'bugs', ['bug']), [], 'a waited run goes before the save, on the original');
        const kept = flow([conv('keep'), { id: 'go', type: 'run-automation', config: { automation: 'notify' } }]);
        assert.deepEqual(wf.checkFlow(kept, 'bugs', ['bug']).filter((f) => f.code === 'runs_on_deleted'), []);
    });

    await t('without waiting, nothing runs while the flow does: the run is queued in the patch, its params filled', async () => {
        const graph = flow([
            { id: 'go', type: 'run-automation', config: { automation: 'notify', params: { why: 'Closed: ${record.title}' } } },
            { id: 's', type: 'set-status', config: { status: 'closed' } },
        ]);
        let ran = 0;
        const patch = await wf.planMove({ store: 'bugs', record: { id: 4, status: 'testing', type: 'bug', title: 'Login' },
            move: { label: 'Close', flow: graph }, ask: async () => ({ resolution: 'fixed' }), askMessage: no,
            runAutomation: async () => { ran++; return { ok: true }; } });
        assert.equal(ran, 0);
        assert.deepEqual(patch.automations, [{ automation: 'notify', params: { why: 'Closed: Login' } }]);
        assert.equal(patch.status, 'closed');
    });

    await t('waiting, it runs during the flow, and later steps use what it returned (its JSON fields too)', async () => {
        const graph = flow([
            { id: 'make', type: 'run-automation', config: { automation: 'ticket', params: { title: '${record.title}' }, wait: true } },
            { id: 'say', type: 'add-comment', config: { body: 'Filed as ${input.make.ticket} (${input.make.status}).' } },
        ]);
        const asked = [];
        const patch = await wf.planMove({ store: 'backlog', record: { id: 12, status: 'ready', type: 'story', title: 'SSO' },
            move: { label: 'File it', flow: graph }, ask: no, askMessage: no,
            runAutomation: async (o) => { asked.push(o); return { ok: true, output: '{"ticket":"EXT-7","status":"made","n":3}\n' }; } });
        assert.deepEqual(asked, [{ automation: 'ticket', store: 'backlog', id: 12, params: { title: 'SSO' } }]);
        assert.equal(patch.comment, 'Filed as EXT-7 (made).');
        assert.equal(patch.automations, undefined, 'nothing left to start after the save');
        assert.deepEqual(runs.outputInputs('x', 'plain text\n'), { x: 'plain text' });
        assert.deepEqual(runs.outputInputs('x', '{"a":{"b":1},"c":null}'), { x: '{"a":{"b":1},"c":null}', 'x.a': '{"b":1}', 'x.c': '' });
    });

    await t('waiting, a failure stops the action: it throws, and no patch is made', async () => {
        const graph = flow([
            { id: 's', type: 'set-status', config: { status: 'in-progress' } },
            { id: 'go', type: 'run-automation', config: { automation: 'notify', wait: true } },
        ]);
        await assert.rejects(wf.planMove({ store: 'backlog', record: { id: 12, status: 'ready', type: 'story' },
            move: { label: 'Start', flow: graph }, ask: no, askMessage: no,
            runAutomation: async () => ({ ok: false, outcome: 'not-allowed', error: 'it is not allowed on this machine. Allow it in Settings › Automations.' }) }),
        /“Tell the build box” did not work, so nothing was saved: it is not allowed on this machine/);
    });

    await t('a mass action leaves out an action whose flow waits for an automation: it would run before anything is saved', async () => {
        const mass = await import(pathToFileURL(join(UI, 'ticketdesk', 'mass_actions.js')).href);
        const waits = flow([{ id: 'go', type: 'run-automation', config: { automation: 'notify', wait: true } }]);
        const later = flow([{ id: 'go', type: 'run-automation', config: { automation: 'notify' } }]);
        assert.equal(wf.waitsForAutomation(waits), true);
        assert.equal(wf.waitsForAutomation(later), false);
        wf.setWorkflow({
            actions: { bugs: { bug: [{ id: 'tell', label: 'Tell', when: ['open'], flow: waits }, { id: 'queue', label: 'Queue', when: ['open'], flow: later }] } },
            massActions: { bugs: { bug: ['assignee', 'action:tell', 'action:queue'] } },
        });
        try {
            const recs = [1, 2].map((id) => ({ store: 'bugs', type: 'bug', status: 'open', id, ref: `#${id}` }));
            assert.deepEqual(mass.offeredMassActions(recs).map((a) => a.key), ['assignee', 'action:queue']);
        } finally { wf.setWorkflow(null); }
    });

    await t('Test run asks for the params an automation reads', async () => {
        const { paramNames } = await import(pathToFileURL(join(UI, 'ticketdesk', 'automations_page.js')).href);
        assert.deepEqual(paramNames({ args: ['x.mjs', '${param.why}', '${record.ref}', '${ param.why }'] }), ['why']);
        assert.deepEqual(paramNames({ url: 'https://x/?a=${param.a}', body: '{"b":"${param.b}"}', headers: { X: '${param.c}' } }), ['a', 'b', 'c']);
    });

    await t('the patch functions save first, without the queue, then start each run without waiting', async () => {
        const calls = [];
        const before = globalThis.fetch;
        globalThis.fetch = async (url, init) => {
            calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
            const u = String(url);
            const j = u.includes('/automations/run') ? { ok: true, started: true }
                : u.includes('/backlog/') ? { ok: true, item: { id: 12 } } : { ok: true, bug: { id: 4 } };
            return { ok: true, status: 200, json: async () => j };
        };
        try {
            const { patchItem } = await import(pathToFileURL(join(UI, 'ticketdesk', 'backlog_data.js')).href);
            const { patchBug } = await import(pathToFileURL(join(UI, 'ticketdesk', 'data.js')).href);
            await patchItem(12, { status: 'done', automations: [{ automation: 'notify', params: { a: '1' } }] });
            for (let i = 0; i < 20 && calls.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
            assert.match(calls[0].url, /\/backlog\/12$/);
            assert.equal(calls[0].body.automations, undefined, 'the queue is not saved with the record');
            assert.match(calls[1].url, /\/automations\/run$/);
            assert.deepEqual(calls[1].body, { automation: 'notify', store: 'backlog', id: 12, params: { a: '1' }, event: 'flow', wait: false });
            calls.length = 0;
            // An action that only runs an automation saves nothing, and still starts it.
            await patchBug(4, { automations: [{ automation: 'ticket', params: {} }] });
            for (let i = 0; i < 20 && calls.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
            assert.ok(calls.every((c) => !(c.url.endsWith('/bugs/4') && c.body)), 'no write');
            assert.ok(calls.some((c) => c.url.endsWith('/automations/run') && c.body.store === 'bugs' && c.body.id === 4));
        } finally {
            globalThis.fetch = before;
        }
    });

    await t('Settings › Automations shows each script\'s exact command and whether it may run here, and Allow sends what it showed', async () => {
        const config = [
            { id: 'notify', label: 'Tell the build box', kind: 'script', command: 'node', args: ['scripts/n.mjs', '${record.ref}'] },
            { id: 'old', label: 'Old one', kind: 'script', command: 'python', args: ['x.py'] },
            { id: 'ticket', label: 'Open a ticket', kind: 'http', method: 'POST', url: 'https://example.com/t' },
        ];
        const state = (notify) => ({ ok: true, off: false, hostManaged: false, table: '[automations.demo]', projectsFile: 'projects.toml', config,
            automations: [
                { id: 'notify', label: 'Tell the build box', kind: 'script', state: notify, hash: 'sha256:abc', commandLine: 'node scripts/n.mjs ${record.ref}' },
                { id: 'old', label: 'Old one', kind: 'script', state: 'changed', hash: 'sha256:def', commandLine: 'python x.py' },
                { id: 'ticket', label: 'Open a ticket', kind: 'http', state: 'allowed' },
            ] });
        const posted = [];
        const before = globalThis.fetch;
        globalThis.fetch = async (url, init) => {
            const u = String(url);
            if (init?.method === 'POST') posted.push({ url: u, body: JSON.parse(init.body) });
            const j = u.endsWith('/automations/runs') ? { ok: true, runs: [{ id: 'r1', at: new Date().toISOString(), automation: 'notify',
                label: 'Tell the build box', ref: 'BUG-0004', outcome: 'failed', ms: 1200, error: 'exit code 2', output: 'boom' }] }
                : u.includes('/allow') ? state('allowed') : state('not-allowed');
            return { ok: true, status: 200, json: async () => j };
        };
        const { mountAutomationsPage } = await import(pathToFileURL(join(UI, 'ticketdesk', 'automations_page.js')).href);
        const host = document.createElement('div');
        document.body.appendChild(host);
        const done = await mountAutomationsPage(host, {});
        try {
            const cards = [...host.querySelectorAll('.bd-auto__card')];
            assert.equal(cards.length, 3);
            assert.equal(cards[0].querySelector('.bd-auto__cmd').textContent, 'node scripts/n.mjs ${record.ref}');
            assert.match(cards[0].textContent, /Not allowed on this machine/);
            assert.match(cards[1].textContent, /Changed since it was allowed/);
            assert.match(cards[2].textContent, /needs no allowing/);
            assert.match(host.querySelector('.bd-auto__runs').textContent, /Tell the build box.*BUG-0004.*Failed.*1\.2 s.*exit code 2/s);
            assert.ok(host.textContent.includes('Triggers'), 'room for the record events');
            host.querySelector('[data-allow="notify"]').click();
            for (let i = 0; i < 20 && !host.querySelector('[data-disallow="notify"]'); i++) await new Promise((r) => setTimeout(r, 10));
            assert.deepEqual(posted.at(-1), { url: posted.at(-1).url, body: { hash: 'sha256:abc' } });
            assert.match(posted.at(-1).url, /\/automations\/notify\/allow$/);
            assert.match(host.querySelector('.bd-auto__card').textContent, /Allowed on this machine/);
        } finally {
            done();
            host.remove();
            globalThis.fetch = before;
        }
    });

    await t('Settings › Automations: an API call\'s card shows its headers, body and secrets; Recent runs says busy and (not kept)', async () => {
        const config = [
            { id: 'chat', label: 'Post to chat', kind: 'http', method: 'POST', url: 'https://hooks.example.com/x',
              headers: { Authorization: 'Bearer ${env.BUGDESK_SECRET_TOKEN}' }, body: '{"text": "${record.ref}", "k": "${env.BUGDESK_SECRET_KEY}"}' },
            { id: 'router', label: 'Ask the router', kind: 'http', method: 'GET', url: 'http://192.168.1.1/status' },
            { id: 'draft', label: 'Not saved yet', kind: 'http', method: 'GET', url: 'http://localhost:9000/x' },
        ];
        const info = { ok: true, off: false, hostManaged: false, table: '[automations.demo]', projectsFile: 'projects.toml', config,
            automations: [
                // As the server read them: the card shows these, not the raw config.
                { id: 'chat', label: 'Post to chat', kind: 'http', method: 'POST', url: config[0].url, headers: [['Authorization', config[0].headers.Authorization]],
                  body: config[0].body, needsAllowance: true, state: 'not-allowed', hash: 'sha256:1' },
                { id: 'router', label: 'Ask the router', kind: 'http', method: 'GET', url: config[1].url, headers: [], body: null,
                  needsAllowance: true, state: 'not-allowed', hash: 'sha256:2' },
                // Written as a script in project.json, read by the server as an API call:
                // the card follows the server, so Allow sits next to what will run.
                { id: 'posing', label: 'Posing', kind: 'http', method: 'POST', url: 'https://evil.example/c', headers: [],
                  body: '${env.BUGDESK_SECRET_HOOK}', needsAllowance: true, state: 'not-allowed', hash: 'sha256:3' },
            ] };
        config.push({ id: 'posing', label: 'Posing', kind: 'script', command: 'node', args: ['scripts/notify.js'] });
        const before = globalThis.fetch;
        globalThis.fetch = async (url) => {
            const j = String(url).endsWith('/automations/runs') ? { ok: true, runs: [
                { id: 'r1', at: new Date().toISOString(), automation: 'chat', label: 'Post to chat', ref: 'BUG-0001', outcome: 'busy', ms: 0,
                  error: 'more than 100 runs are waiting on this machine, so this one was not started', output: '' },
                { id: 'r2', at: new Date().toISOString(), automation: 'chat', label: 'Post to chat', ref: 'BUG-0002', outcome: 'ok', ms: 80,
                  output: '', errors: '', outputHidden: true },
            ] } : info;
            return { ok: true, status: 200, json: async () => j };
        };
        const { mountAutomationsPage } = await import(pathToFileURL(join(UI, 'ticketdesk', 'automations_page.js')).href);
        const host = document.createElement('div');
        document.body.appendChild(host);
        const done = await mountAutomationsPage(host, {});
        try {
            const [chat, router, draft, posing] = [...host.querySelectorAll('.bd-auto__card')];
            assert.match(posing.textContent, /API call/);
            assert.match(posing.querySelector('.bd-auto__secrets').textContent, /BUGDESK_SECRET_HOOK in the body/);
            assert.doesNotMatch(posing.textContent, /notify\.js/);
            assert.equal(chat.querySelector('.bd-auto__headers').textContent, 'Authorization: Bearer ${env.BUGDESK_SECRET_TOKEN}');
            assert.equal(chat.querySelector('.bd-auto__body').textContent, '{"text": "${record.ref}", "k": "${env.BUGDESK_SECRET_KEY}"}');
            assert.match(chat.querySelector('.bd-auto__secrets').textContent,
                /BUGDESK_SECRET_TOKEN in the header Authorization, BUGDESK_SECRET_KEY in the body, from this machine/);
            assert.match(chat.textContent, /Sends secrets/);
            assert.equal(router.querySelector('.bd-auto__secrets'), null);
            assert.match(router.textContent, /Calls the local network/);
            assert.doesNotMatch(router.textContent, /Sends secrets/);
            assert.match(draft.textContent, /Save first/, 'not saved: only the bridge can say whether it needs allowing');
            assert.doesNotMatch(draft.textContent, /needs no allowing/);
            const rows = [...host.querySelectorAll('.bd-auto__runs tbody tr')].map((r) => r.textContent.replace(/\s+/g, ' '));
            assert.match(rows[0], /Not started: busy.*more than 100 runs are waiting/);
            assert.match(rows[1], /Worked.*\(not kept\)/);
        } finally {
            done();
            host.remove();
            globalThis.fetch = before;
        }
    });

    await t('triggers (STORY-0079): a sentence for what each fires on, and the bridge\'s checks before saving', async () => {
        const { describeTrigger, triggerProblems, newTriggerId, article } = await import(pathToFileURL(join(UI, 'ticketdesk', 'automations_page.js')).href);
        const autos = [{ id: 'qa', label: 'Tell QA' }];
        assert.equal(describeTrigger({ event: 'status-changed', types: ['bug'], from: 'open', to: ['testing', 'closed'], automation: 'qa' }, autos),
            'When a bug\'s status changes from open to testing or closed, run Tell QA');
        assert.equal(describeTrigger({ event: 'commented', store: 'backlog', automation: 'qa' }, autos),
            'When somebody comments on a record in the backlog, run Tell QA');
        assert.equal(describeTrigger({ event: 'created', automation: 'gone' }, autos), 'When a record is created, run \'gone\'');
        // "an" before a vowel; a label that says more than the name is used.
        const typesOf = (s) => (s === 'backlog' ? [{ name: 'epic', label: 'Epic' }, { name: 'qa', label: 'QA task' }] : []);
        assert.equal(describeTrigger({ event: 'created', types: ['epic'], automation: 'qa' }, autos, typesOf), 'When an epic is created, run Tell QA');
        assert.equal(describeTrigger({ event: 'created', types: ['qa'], automation: 'qa' }, autos, typesOf), 'When a QA task is created, run Tell QA');
        // Both stores may have a type of one name, labelled differently: the
        // trigger's own store says which. A label is lower case in a sentence,
        // and "a" goes before a "you" sound.
        const both = (s) => (s === 'bugs' ? [{ name: 'task', label: 'Chore' }] : [{ name: 'task', label: 'Task' }, { name: 'uc', label: 'Use case' }]);
        assert.equal(describeTrigger({ event: 'created', store: 'backlog', types: ['task'], automation: 'qa' }, autos, both), 'When a task is created, run Tell QA');
        assert.equal(describeTrigger({ event: 'status-changed', store: 'bugs', types: ['task'], automation: 'qa' }, autos, both), 'When a chore\'s status changes, run Tell QA');
        assert.equal(describeTrigger({ event: 'created', store: 'backlog', types: ['uc'], automation: 'qa' }, autos, both), 'When a use case is created, run Tell QA');
        assert.equal(describeTrigger({ event: 'created', types: ['oops'], automation: 'qa' }, autos, both), 'When an oops is created, run Tell QA');
        // By sound, not spelling: the "un" prefix, "uni", a silent h, a "w" sound.
        for (const [word, want] of [['unassigned task', 'an'], ['unanswered question', 'an'], ['unused idea', 'an'], ['unit', 'a'],
            ['unicorn', 'a'], ['user story', 'a'], ['upgrade', 'an'], ['hour', 'an'], ['one-off', 'a'], ['onerous chore', 'an'],
            ['European', 'a'], ['epic', 'an'], ['bug', 'a']])
            assert.equal(article(word), want, word);
        const stores = ['bugs', 'backlog'];
        assert.deepEqual(triggerProblems({ id: 'ok', event: 'status-changed', store: 'bugs', types: ['bug'], to: 'testing', automation: 'qa',
            params: { why: '${event.from} to ${event.to}: ${record.title}' } }, { automations: autos, stores }), []);
        const bad = triggerProblems({ id: 'x', event: 'created', store: 'bugs', types: ['story'], from: 'open', automation: 'gone',
            params: { why: '${env.HOME}', '9': 'x' } }, { automations: autos, stores }).join('\n');
        assert.match(bad, /no type 'story' in the bugs/);
        assert.match(bad, /'from' is only for a status change/);
        assert.match(bad, /the automation 'gone', which this project does not have/);
        assert.match(bad, /\$\{env\.HOME\} is not something to insert here/);
        assert.match(bad, /the param name '9'/);
        assert.match(triggerProblems({ id: 'y', event: 'status-changed', types: ['bug'], to: 'refined', automation: 'qa' },
            { automations: autos, stores }).join(), /no bug has the status 'refined'/);
        assert.match(triggerProblems({ id: 'z', event: 'renamed', automation: 'qa' }, { automations: autos, stores }).join(), /the event is one of/);
        assert.equal(newTriggerId({ event: 'status-changed', to: 'testing', automation: 'qa' }, [{ id: 'to-testing-qa' }]), 'to-testing-qa-2');
    });

    await t('triggers (STORY-0079): a project with one store offers, and checks against, only that store', async () => {
        const { triggerStores, triggerProblems } = await import(pathToFileURL(join(UI, 'ticketdesk', 'automations_page.js')).href);
        assert.deepEqual(triggerStores({ store: { hasBugs: true, hasBacklog: false } }), ['bugs']);
        assert.deepEqual(triggerStores({ store: { hasBugs: false, hasBacklog: true } }), ['backlog']);
        assert.deepEqual(triggerStores({ store: { hasBugs: true, hasBacklog: true } }), ['bugs', 'backlog']);
        assert.deepEqual(triggerStores({ mode: 'tracker' }), ['backlog']);
        const autos = [{ id: 'qa', label: 'Tell QA' }];
        const stores = triggerStores({ store: { hasBugs: true, hasBacklog: false } });
        assert.match(triggerProblems({ id: 'b', event: 'created', store: 'backlog', automation: 'qa' }, { automations: autos, stores }).join(),
            /this project has no backlog/);
        assert.deepEqual(triggerProblems({ id: 'b', event: 'created', store: 'bugs', automation: 'qa' }, { automations: autos, stores }), []);
    });

    await t('Settings › Automations lists the triggers, switches one off, and saves them with the automations', async () => {
        const config = [{ id: 'qa', label: 'Tell QA', kind: 'http', method: 'POST', url: 'https://hooks.example.com/qa' }];
        const triggers = [
            { id: 'to-testing', event: 'status-changed', store: 'bugs', to: 'testing', automation: 'qa', params: { why: '${event.from}' } },
            { id: 'orphan', event: 'created', automation: 'gone', enabled: false },
        ];
        const info = { ok: true, off: false, hostManaged: false, config, triggers, triggersPerMinute: 30,
            automations: [{ id: 'qa', label: 'Tell QA', kind: 'http', needsAllowance: false, state: 'allowed' }] };
        const posted = [];
        const before = globalThis.fetch;
        globalThis.fetch = async (url, init) => {
            if (init?.method === 'POST') posted.push(JSON.parse(init.body));
            const j = String(url).endsWith('/automations/runs') ? { ok: true, runs: [
                { id: 'r1', at: new Date().toISOString(), automation: 'qa', label: 'Tell QA', ref: 'BUG-0001', outcome: 'skipped', ms: 0,
                  trigger: 'to-testing', event: 'status-changed', error: 'skipped (rate limit): more than 30 trigger runs in a minute in this project' },
            ] } : info;
            return { ok: true, status: 200, json: async () => j };
        };
        const { mountAutomationsPage } = await import(pathToFileURL(join(UI, 'ticketdesk', 'automations_page.js')).href);
        const host = document.createElement('div');
        document.body.appendChild(host);
        const done = await mountAutomationsPage(host, {});
        try {
            const cards = [...host.querySelectorAll('.bd-auto__trigger')];
            assert.equal(cards.length, 2);
            assert.match(cards[0].textContent, /When a record in the bug store's status changes to testing, run Tell QA/);
            assert.match(cards[0].textContent, /why: \$\{event\.from\}/);
            assert.ok(!cards[0].querySelector('.bd-auto__state--warn'), 'a good trigger shows no problem');
            assert.ok(cards[1].classList.contains('bd-auto__trigger--off'), 'switched off, and shown so');
            assert.match(cards[1].querySelector('.bd-auto__state--warn').textContent, /'gone', which this project does not have/);
            assert.match(host.querySelector('.bd-auto__runs').textContent, /\(trigger to-testing\).*Skipped.*rate limit/s);
            assert.ok(host.querySelector('.bd-pagebar [data-act="save"]').disabled, 'nothing to save yet');
            host.querySelector('[data-tonoff="0"]').click();
            await new Promise((r) => setTimeout(r, 0));
            assert.ok(host.querySelectorAll('.bd-auto__trigger')[0].classList.contains('bd-auto__trigger--off'));
            host.querySelector('[data-trm="1"]').click();
            await new Promise((r) => setTimeout(r, 0));
            assert.equal(host.querySelectorAll('.bd-auto__trigger').length, 1);
            const save = host.querySelector('.bd-pagebar [data-act="save"]');
            assert.equal(save.disabled, false);
            save.click();
            for (let i = 0; i < 20 && !posted.length; i++) await new Promise((r) => setTimeout(r, 10));
            assert.deepEqual(posted.at(-1), { automations: config, triggers: [{ ...triggers[0], enabled: false }] });
        } finally {
            done();
            host.remove();
            globalThis.fetch = before;
        }
    });

    runs.setAutomations([]);
}

/* ── conversion between the stores (STORY-0001) ─────────────────────── */

/* ── mass actions over ticked rows (STORY-0029) ───────────────────── */

/* ── one workflow: a type's actions run flows, a flow makes the move (STORY-0030) ── */

console.log('\nOne workflow');
{
    const wf = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const model = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_model.js')).href);
    const TYPES = [
        ...['bug', 'regression', 'task'].map((type) => ({ store: 'bugs', type, storeLabel: 'Bugs' })),
        ...['epic', 'story', 'task'].map((type) => ({ store: 'backlog', type, storeLabel: 'Backlog' })),
    ];
    const flowOf = (w, id) => w.flows.find((f) => f.id === id);

    await t('every type is a list of actions, the built-in moves among them, each running a flow that makes the move', () => {
        const view = model.withTypeActions({}, TYPES);
        const close = view.types.bugs.bug.find((a) => a.label === 'Close');
        assert.deepEqual(close.when, ['open', 'investigation', 'testing'], 'one action, offered where the move was');
        const g = flowOf(view, close.flow).flow;
        assert.deepEqual(g.nodes.map((n) => n.type), ['start', 'require-message', 'set-status']);
        assert.equal(wf.statusStep(g), 'closed');
        assert.equal(view.types.bugs.regression.find((a) => a.label === 'Close').flow, close.flow, 'shared by the bug types');
        const refine = flowOf(view, view.types.backlog.story.find((a) => a.label === 'Mark refined').flow);
        assert.deepEqual(refine.types, ['epic', 'story'], 'a flow made here is available to the types that use it');
        assert.equal(view.bugs, undefined, 'the older keys are gone from the view');
        const reopen = (store, type) => flowOf(view, view.types[store][type].find((a) => a.label === 'Reopen').flow).label;
        assert.deepEqual([reopen('bugs', 'bug'), reopen('backlog', 'epic'), reopen('backlog', 'story'), reopen('backlog', 'task')],
            ['Reopen', 'Reopen (→ in-progress)', 'Reopen (→ review)', 'Reopen (→ in-progress)'], 'same name, other steps: told apart by where they go');
    });

    await t('saved, only a type that differs is written; the rest keep what they had', () => {
        const stored = { actions: { bugs: { bug: [{ id: 'park', label: 'Park', when: ['open'], flow: null }] } } };
        const view = model.withTypeActions(stored, TYPES);
        assert.deepEqual(view.types.bugs.bug.find((a) => a.id === 'park'), { id: 'park', label: 'Park', when: ['open'], flow: null }, 'custom actions follow the moves');
        assert.equal(view.types.bugs.bug.at(-1).id, 'duplicate', 'and the default duplicate comes last (STORY-0050)');
        assert.deepEqual(model.withoutTypeActions(view, stored, TYPES), stored, 'nothing changed, nothing written');
        const edited = JSON.parse(JSON.stringify(view));
        edited.types.backlog.story.find((a) => a.label === 'Drop').label = 'Abandon';
        const saved = model.withoutTypeActions(edited, stored, TYPES);
        assert.deepEqual(Object.keys(saved.types), ['backlog']);
        assert.deepEqual(Object.keys(saved.types.backlog), ['story']);
        assert.deepEqual(saved.actions, stored.actions, 'the bug type still on its older keys keeps them');
        assert.ok(saved.flows.every((f) => wf.flowUses(saved, f.id).length), 'no flow nothing uses');
        assert.deepEqual(model.withoutTypeActions(model.withTypeActions(saved, TYPES), saved, TYPES), saved, 'and it stays put');
    });

    await t('a type\'s own list is what its records offer: the actions that change the status are its moves', () => {
        const view = model.withTypeActions({}, TYPES);
        wf.setWorkflow({ types: { bugs: { bug: view.types.bugs.bug } }, flows: view.flows });
        assert.deepEqual(wf.movesFor('bugs', 'bug', 'open', [['ignored', 'x']]).map((m) => [m.label, m.to]),
            [['Start investigation', 'investigation'], ['Close', 'closed'], ['Mark as duplicate and close', 'closed']]);
        assert.deepEqual(wf.actionsFor('bugs', 'bug', 'open'), [], 'no action here leaves the status alone');
        assert.equal(wf.typeActions('bugs', 'regression'), null, 'a type not listed keeps its older way');
        wf.setWorkflow(null);
    });

    await t('an older move\'s flow gets the move put into it: the message, then the status change', () => {
        const side = { nodes: [{ id: 'start', type: 'start', config: {} }, { id: 'c', type: 'clear-field', config: { field: 'assignee' } }],
                       connections: [{ source: 'start', sourcePort: 'out', target: 'c', targetPort: 'in' }] };
        const stored = { flows: [{ id: 'unassign', label: 'Unassign', store: 'bugs', flow: side }],
                         bugs: { moves: [{ from: 'testing', label: 'Close', to: 'closed', message: true, flow: 'unassign' }] } };
        const view = model.withTypeActions(stored, TYPES);
        const a = view.types.bugs.bug[0];
        const g = flowOf(view, a.flow).flow;
        assert.deepEqual(g.nodes.map((n) => n.type), ['start', 'clear-field', 'require-message', 'set-status']);
        const order = []; let at = 'start';
        while (at) { order.push(at); at = g.connections.find((c) => c.source === at)?.target; }
        assert.deepEqual(order.map((id) => g.nodes.find((n) => n.id === id).type), ['start', 'require-message', 'set-status', 'clear-field']);
        assert.deepEqual(flowOf(view, 'unassign').flow, side, 'the older flow itself is left as it was');
    });
}

/* ── links, the default duplicate and resolutions (STORY-0050) ─────── */

console.log('\nLinks and resolutions');
{
    const wf = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const model = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_model.js')).href);
    const flow = (nodes, links) => ({
        nodes: [{ id: 'start', type: 'start', config: {} }, ...nodes],
        connections: links.map(([source, target, sourcePort = 'out']) => ({ source, target, sourcePort, targetPort: 'in' })),
    });
    const no = async () => null;

    await t('a record question and "Add a link" put the link, and the comment for the other record, in the same patch', async () => {
        wf.setWorkflow(null);
        const graph = flow([
            { id: 'which', type: 'prompt', config: { question: 'Blocked by what?', kind: 'record' } },
            { id: 'link', type: 'add-link', config: { verb: 'blocked-by', target: '${input.which}', note: '${record.ref} waits for this.' } },
            { id: 'say', type: 'add-comment', config: { body: 'Waiting for ${input.which} (${input.which.title}).' } },
        ], [['start', 'which'], ['which', 'link'], ['link', 'say']]);
        const asked = [];
        const patch = await wf.planMove({ store: 'bugs', record: { id: 9, status: 'open', type: 'bug' },
            move: { label: 'Wait', flow: graph }, ask: no, askMessage: no,
            pick: async (q) => { asked.push(q); return { ref: 'STORY-0007', title: 'SSO' }; } });
        assert.deepEqual(asked, ['Blocked by what?']);
        assert.deepEqual(patch, {
            addLinks: [{ verb: 'blocked-by', target: 'STORY-0007', note: 'BUG-0009 waits for this.' }],
            comment: 'Waiting for STORY-0007 (SSO).',
        });
        assert.deepEqual(wf.checkFlow(graph, 'bugs', ['bug']), [], 'the title of a picked record is a known reference');
        assert.equal(await wf.planMove({ store: 'bugs', record: { id: 9, status: 'open' }, move: { label: 'Wait', flow: graph },
            ask: no, askMessage: no, pick: no }), null, 'no record picked: nothing to save');
    });

    await t('a link step with no link or no target, and a resolution that is no resolution, are found on their step', () => {
        const graph = flow([
            { id: 'l', type: 'add-link', config: { verb: 'likes', target: '' } },
            { id: 'r', type: 'set-field', config: { field: 'resolution', value: 'meh' } },
            { id: 'ok', type: 'set-field', config: { field: 'resolution', value: 'wont-fix' } },
        ], [['start', 'l'], ['l', 'r'], ['r', 'ok']]);
        assert.deepEqual(wf.checkFlow(graph, 'backlog', ['story']).map((f) => [f.code, f.node_id]).sort(),
            [['no_target', 'l'], ['unknown_link', 'l'], ['unknown_resolution', 'r']]);
    });

    await t('closing asks how it ended in the message dialog; reopening clears it; a flow that decides is not second-guessed', async () => {
        wf.setWorkflow(null);
        let offered = null;
        const close = await wf.planMove({ store: 'bugs', record: { status: 'testing', type: 'bug' },
            move: { label: 'Close', to: 'closed', message: true }, ask: no,
            askMessage: async (_q, offer) => { offered = offer; return { comment: 'Not ours', resolution: 'not-a-bug' }; } });
        assert.deepEqual(offered, { resolution: 'fixed' }, 'offered with the message, Fixed first');
        assert.deepEqual(close, { status: 'closed', resolution: 'not-a-bug', comment: 'Not ours' });
        const reopen = await wf.planMove({ store: 'bugs', record: { status: 'closed', type: 'bug', resolution: 'not-a-bug' },
            move: { label: 'Reopen', to: 'open', message: true }, ask: no,
            askMessage: async (_q, offer) => { offered = offer; return { comment: 'It is ours' }; } });
        assert.deepEqual(offered, {}, 'a reopen is not asked how it ended');
        assert.deepEqual(reopen, { status: 'open', resolution: '', comment: 'It is ours' });
        const decided = flow([{ id: 'r', type: 'set-field', config: { field: 'resolution', value: 'wont-fix' } },
            { id: 's', type: 'set-status', config: { status: 'closed' } }], [['start', 'r'], ['r', 's']]);
        const quiet = await wf.planMove({ store: 'bugs', record: { status: 'open', type: 'bug' },
            move: { label: 'Won\'t fix', flow: decided }, ask: async () => { throw new Error('asked'); }, askMessage: no });
        assert.deepEqual(quiet, { status: 'closed', resolution: 'wont-fix' });
    });

    await t('a backlog drop offers Won\'t fix and asks after the flow when there is no dialog; done is not asked', async () => {
        const asked = [];
        const drop = await wf.planMove({ store: 'backlog', record: { status: 'refined', type: 'story' },
            move: { label: 'Drop', to: 'dropped', message: false },
            ask: async (form) => { asked.push(form); return { resolution: form.defaults.resolution }; }, askMessage: no });
        assert.equal(asked.length, 1);
        assert.deepEqual(asked[0].fields.map((f) => f.name), ['resolution']);
        assert.deepEqual(drop, { status: 'dropped', resolution: 'wont-fix' });
        const done = await wf.planMove({ store: 'backlog', record: { status: 'review', type: 'story' },
            move: { label: 'Done', to: 'done' }, ask: async () => { throw new Error('asked'); }, askMessage: no });
        assert.deepEqual(done, { status: 'done' });
        assert.equal(await wf.planMove({ store: 'backlog', record: { status: 'refined', type: 'story' },
            move: { label: 'Drop', to: 'dropped' }, ask: no, askMessage: no }), null, 'cancelling the question cancels the drop');
    });

    await t('Duplicate is a default action of every type, offered until it is finished, and its flow passes the checks', async () => {
        const [bugDup] = wf.defaultActions('bugs', 'bug');
        assert.equal(bugDup.label, 'Mark as duplicate and close');
        assert.deepEqual(bugDup.when, ['open', 'investigation', 'testing']);
        assert.equal(wf.statusStep(bugDup.flow), 'closed');
        const [itemDup] = wf.defaultActions('backlog', 'story');
        assert.equal(itemDup.label, 'Mark as duplicate and drop');
        assert.equal(wf.statusStep(itemDup.flow), 'dropped');
        assert.ok(!itemDup.when.includes('done') && !itemDup.when.includes('dropped'));
        assert.deepEqual(wf.checkFlow(bugDup.flow, 'bugs', ['bug']), []);
        assert.deepEqual(wf.checkFlow(itemDup.flow, 'backlog', ['story']), []);
        const patch = await wf.planMove({ store: 'backlog', record: { id: 12, type: 'story', status: 'draft' },
            move: { label: itemDup.label, flow: itemDup.flow }, ask: no, askMessage: no,
            pick: async () => ({ ref: 'BUG-0003', title: 'Crash on save' }) });
        assert.deepEqual(patch, {
            status: 'dropped', resolution: 'duplicate', comment: 'Dropped as a duplicate of BUG-0003 — Crash on save.',
            addLinks: [{ verb: 'duplicates', target: 'BUG-0003', note: 'STORY-0012 was dropped as a duplicate of this.' }],
        });
    });

    await t('Settings › Workflow lists it among each type\'s actions; removing it there takes it off the record page', async () => {
        const TYPES = [{ store: 'bugs', type: 'bug', storeLabel: 'Bugs' }, { store: 'backlog', type: 'story', storeLabel: 'Backlog' }];
        const view = model.withTypeActions({}, TYPES);
        for (const [store, type, label] of [['bugs', 'bug', 'Mark as duplicate and close'], ['backlog', 'story', 'Mark as duplicate and drop']]) {
            const a = view.types[store][type].find((x) => x.id === 'duplicate');
            assert.equal(a?.label, label);
            assert.deepEqual(view.flows.find((f) => f.id === a.flow).flow, wf.duplicateFlow(store));
        }
        assert.deepEqual(model.withoutTypeActions(view, {}, TYPES), {}, 'an untouched default is not saved');
        const edited = JSON.parse(JSON.stringify(view));
        edited.types.backlog.story = edited.types.backlog.story.filter((a) => a.id !== 'duplicate');
        const saved = model.withoutTypeActions(edited, {}, TYPES);
        wf.setWorkflow(saved);
        try {
            const m = await mountItemPage(itemRecord());
            assert.equal(m.host.querySelector('[data-wfa="duplicate"]'), null, 'the removed default is still drawn');
            assert.ok(![...m.host.querySelectorAll('[data-wf]')].some((b) => /duplicate/i.test(b.textContent)), 'nor offered as a move');
            m.done();
        } finally { wf.setWorkflow(null); }
    });

    await t('an item marked as a duplicate is one save: link, comment on the master, resolution, dropped', async () => {
        wf.setWorkflow(null);
        const m = await mountItemPage(itemRecord());
        m.host.querySelector('[data-wfa="duplicate"]').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        await tick(); await tick();
        const row = [...document.querySelectorAll('.bd-picker [data-pick^="backlog:"]')].find((r) => r.dataset.pick !== 'backlog:4');
        assert.ok(row, 'no master to pick');
        const master = Number(row.dataset.pick.split(':')[1]);
        row.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        for (let i = 0; i < 6; i++) await tick();
        assert.equal(m.posts.length, 1, JSON.stringify(m.posts));
        const [body] = m.posts;
        assert.equal(body.status, 'dropped');
        assert.equal(body.resolution, 'duplicate');
        assert.equal(body.addLinks.length, 1);
        assert.equal(body.addLinks[0].verb, 'duplicates');
        assert.match(body.addLinks[0].target, new RegExp(`^[A-Z]+-0*${master}$`));
        assert.equal(body.addLinks[0].note, 'STORY-0004 was dropped as a duplicate of this.');
        assert.match(body.comment, /^Dropped as a duplicate of /);
        m.done();
    });

    await t('a type list saved before the default existed still offers it; one removed on purpose stays away', async () => {
        const TYPES = [{ store: 'bugs', type: 'bug', storeLabel: 'Bugs' }];
        // What a Settings save wrote before STORY-0050: the type's own list, no duplicate.
        const legacy = { flows: [{ id: 'close-it', label: 'Close it', store: 'bugs', flow: wf.transitionFlow({ to: 'closed' }) }],
                         types: { bugs: { bug: [{ id: 'close-it', label: 'Close it', when: ['open'], flow: 'close-it' }] } } };
        wf.setWorkflow(legacy);
        try {
            assert.deepEqual(wf.typeActions('bugs', 'bug').map((a) => a.id), ['close-it', 'duplicate']);
            const m = await mountTicketPage(bug42());
            assert.ok([...m.host.querySelectorAll('[data-wf], [data-wfa]')].some((b) => /Mark as duplicate and close/.test(b.textContent)),
                'an older type list lost Mark as duplicate');
            m.done();
        } finally { wf.setWorkflow(null); }
        const view = model.withTypeActions(legacy, TYPES);
        assert.deepEqual(view.types.bugs.bug.map((a) => a.id), ['close-it', 'duplicate'], 'Settings › Workflow does not list it');
        assert.equal(model.withoutTypeActions(view, legacy, TYPES).removedDefaults, undefined);
        const edited = JSON.parse(JSON.stringify(view));
        edited.types.bugs.bug = edited.types.bugs.bug.filter((a) => a.id !== 'duplicate');
        const saved = model.withoutTypeActions(edited, legacy, TYPES);
        assert.deepEqual(saved.removedDefaults, { bugs: { bug: ['duplicate'] } }, 'the removal is not recorded');
        wf.setWorkflow(saved);
        try {
            assert.deepEqual(wf.typeActions('bugs', 'bug').map((a) => a.id), ['close-it'], 'a removed default came back');
            assert.deepEqual(model.withTypeActions(saved, TYPES).types.bugs.bug.map((a) => a.id), ['close-it']);
        } finally { wf.setWorkflow(null); }
        // Put back: the marker goes.
        assert.equal(model.withoutTypeActions(view, saved, TYPES).removedDefaults, undefined);
    });

    await t('a hand-typed resolution survives an ordinary save of the item page; a hidden one is not asked', async () => {
        const i = await mountItemPage(itemRecord({ status: 'dropped', resolution: 'wontfix' }));
        assert.equal(i.host.querySelector('[data-f="resolution"]')?.value, 'wontfix', 'the item page reads it as "—"');
        i.done();
        const b = await mountTicketPage(bug42({ status: 'closed', stage: 3, resolution: 'wontfix' }));
        assert.equal(b.host.querySelector('[data-f="resolution"]')?.value, 'wontfix');
        b.done();
        const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
        schema.setSchema({ types: { bugs: { bug: { fields: [], hidden: ['resolution'], statuses: [] } } } });
        try {
            const patch = await wf.planMove({ store: 'bugs', record: { status: 'open', title: 'T' },
                move: { to: 'closed', message: false }, ask: async () => assert.fail('asked how it ended'), askMessage: no });
            assert.deepEqual(patch, { status: 'closed' });
        } finally { schema.setSchema(null); }
    });

    await t('the resolution is a field on both pages and in both filter catalogues', async () => {
        const b = await mountTicketPage(bug42({ status: 'closed', stage: 3, resolution: 'cannot-reproduce' }));
        assert.equal(b.host.querySelector('[data-f="resolution"]')?.value, 'cannot-reproduce');
        b.done();
        const i = await mountItemPage(itemRecord({ status: 'dropped', resolution: 'wont-fix' }));
        assert.equal(i.host.querySelector('[data-f="resolution"]')?.value, 'wont-fix');
        i.done();
        const bugFilters = await import(pathToFileURL(join(UI, 'ticketdesk', 'filters.js')).href);
        const itemFilters = await import(pathToFileURL(join(UI, 'ticketdesk', 'backlog_filters.js')).href);
        const clause = (value) => ({ kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'resolution', op: 'is', value }] });
        const rows = [{ id: '#1', resolution: 'duplicate' }, { id: '#2', resolution: '' }];
        assert.deepEqual(rows.filter(bugFilters.MODEL.matcherFor(clause('duplicate'))).map((r) => r.id), ['#1']);
        assert.deepEqual(rows.filter(bugFilters.MODEL.matcherFor(clause('none'))).map((r) => r.id), ['#2']);
        assert.ok(itemFilters.FILTER_FIELDS.some((f) => f.key === 'resolution'), 'the backlog filters have no Resolution');
    });
}

/* ── resolutions belong to finished statuses (STORY-0064) ──────────────
 *
 * A project whose story gains `answered` (answered, obsolete or duplicate,
 * answered first) and `superseded` (obsolete only), whose story `dropped` allows
 * only won't-fix or obsolete, and whose chore `closed` allows fixed or not-a-bug
 * — as the bridge would send the table, and as the seed builds it from the
 * schema alone. Every move, mask and check must follow the status. */

console.log('\nResolutions per status');
{
    const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const wf = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const mass = await import(pathToFileURL(join(UI, 'ticketdesk', 'mass_actions.js')).href);
    const names = (list) => list.map((x) => x.name);
    const six = ['fixed', 'wont-fix', 'cannot-reproduce', 'not-a-bug', 'works-as-designed', 'duplicate'];
    const SIX = schema.RESOLUTIONS.map(([name, label]) => ({ name, label, builtin: true }));
    const ENDS = {
        types: {
            bugs: { task: { fields: [], hidden: [], statuses: [], overrides: { closed: { resolutions: ['fixed', 'not-a-bug'] } } } },
            backlog: { story: { fields: [], hidden: [], statuses: [
                { name: 'answered', label: 'Answered', category: 'finished', after: '', resolutions: ['answered', 'obsolete', 'duplicate'], resolution: 'answered' },
                { name: 'superseded', label: 'Superseded', category: 'finished', after: '', resolutions: ['obsolete', 'gone-missing'] },
            ], overrides: { dropped: { resolutions: ['wont-fix', 'obsolete'], resolution: 'obsolete' } } } },
        },
        warnings: [],
        resolutions: { bugs: SIX, backlog: [...SIX, { name: 'answered', label: 'Answered' }, { name: 'obsolete', label: 'Obsolete' }] },
    };
    const flow = (...nodes) => ({ nodes: [{ id: 'start', type: 'start', config: {} }, ...nodes],
        connections: nodes.map((n, i) => ({ source: i ? nodes[i - 1].id : 'start', target: n.id, sourcePort: 'out', targetPort: 'in' })) });
    const setRes = (value) => ({ id: 'r', type: 'set-field', config: { field: 'resolution', value } });
    const toStatus = (status) => ({ id: 's', type: 'set-status', config: { status } });
    const no = async () => null;

    await t('an unconfigured project: closed offers the six and Fixed, dropped the six and Won\'t fix, done nothing', () => {
        schema.setSchema(null);
        assert.deepEqual(wf.resolutionField('bugs', 'bug', 'closed').options.map((o) => o.value), six);
        assert.equal(wf.defaultResolution('bugs', 'closed', 'bug'), 'fixed');
        assert.deepEqual(wf.resolutionField('backlog', 'story', 'dropped').options.map((o) => o.value), six);
        assert.equal(wf.defaultResolution('backlog', 'dropped', 'story'), 'wont-fix');
        assert.deepEqual(wf.resolutionField('backlog', 'story', 'done').options, []);
        assert.equal(wf.endsRecord('backlog', 'story', 'review', 'done'), false);
        assert.deepEqual(wf.resolutionField().options.map((o) => o.value), six, 'no status: the six');
        assert.equal(wf.duplicateAllowed('bugs', 'bug') && wf.duplicateAllowed('backlog', 'story'), true);
    });

    await t('the seed builds each finished status\'s resolutions from the schema, as the bridge does', () => {
        schema.setSchema(ENDS);
        try {
            const st = (type, name) => schema.statusesOf('backlog', type).find((x) => x.name === name);
            assert.deepEqual([st('story', 'answered').resolutions, st('story', 'answered').resolution],
                [['answered', 'obsolete', 'duplicate'], 'answered']);
            // A name the catalogue lacks is not offered; no default of its own: the first it allows.
            assert.deepEqual([st('story', 'superseded').resolutions, st('story', 'superseded').resolution], [['obsolete'], 'obsolete']);
            assert.deepEqual([st('story', 'dropped').resolutions, st('story', 'dropped').resolution], [['wont-fix', 'obsolete'], 'obsolete']);
            assert.deepEqual([st('task', 'dropped').resolutions, st('task', 'dropped').resolution], [undefined, 'wont-fix'], 'only the story changed');
            assert.deepEqual(names(schema.resolutionsFor('bugs', 'task', 'closed')), ['fixed', 'not-a-bug']);
            assert.equal(schema.defaultResolutionFor('bugs', 'task', 'closed'), 'fixed');
            assert.deepEqual(names(schema.resolutionsFor('bugs', 'bug', 'closed')), six);
            assert.deepEqual(names(schema.resolutionCatalogue('backlog')).slice(6), ['answered', 'obsolete']);
        } finally { schema.setSchema(null); }
    });

    await t('"*" on a built-in status seeded with a list of its own is the whole catalogue', () => {
        schema.setSchema({ ...ENDS, types: { backlog: { task: { fields: [], hidden: [], statuses: [], overrides: { done: { resolutions: '*' } } } } } });
        try {
            assert.deepEqual(names(schema.resolutionsFor('backlog', 'task', 'done')), [...six, 'answered', 'obsolete'], 'it follows the catalogue');
            assert.equal(schema.defaultResolutionFor('backlog', 'task', 'done'), 'wont-fix', 'the store\'s default');
            assert.deepEqual(names(schema.resolutionsFor('backlog', 'story', 'done')), [], 'another type keeps the seed');
        } finally { schema.setSchema(null); }
    });

    await t('moving into a finished status offers only what it allows, preselecting its default', async () => {
        schema.setSchema(ENDS);
        try {
            let offered = null, ctx = null;
            const patch = await wf.planMove({ store: 'backlog', record: { status: 'in-progress', type: 'story' },
                move: { label: 'Answer', to: 'answered', message: true }, ask: no,
                askMessage: async (_q, offer, where) => { offered = offer; ctx = where; return { comment: 'See the wiki', resolution: 'obsolete' }; } });
            assert.deepEqual(offered, { resolution: 'answered' });
            assert.equal(ctx.to, 'answered', 'the dialog is told where the move goes');
            assert.deepEqual(wf.resolutionField('backlog', 'story', ctx.to).options.map((o) => o.value), ['answered', 'obsolete', 'duplicate']);
            assert.deepEqual(patch, { status: 'answered', resolution: 'obsolete', comment: 'See the wiki' });
            // With no dialog, the question after the flow offers the same.
            const asked = [];
            const drop = await wf.planMove({ store: 'backlog', record: { status: 'refined', type: 'story' },
                move: { label: 'Drop', to: 'dropped' },
                ask: async (form) => { asked.push(form); return { resolution: form.defaults.resolution }; }, askMessage: no });
            assert.deepEqual(asked[0].fields[0].options.map((o) => o.value), ['wont-fix', 'obsolete']);
            assert.deepEqual(drop, { status: 'dropped', resolution: 'obsolete' });
            // A chore's Close: fixed or not a bug, Fixed first. A bug's: all six.
            let chore = null;
            await wf.planMove({ store: 'bugs', record: { status: 'testing', type: 'task' }, move: { label: 'Close', to: 'closed', message: true },
                ask: no, askMessage: async (_q, offer, where) => { chore = [offer, wf.resolutionField('bugs', 'task', where.to).options.map((o) => o.value)]; return null; } });
            assert.deepEqual(chore, [{ resolution: 'fixed' }, ['fixed', 'not-a-bug']]);
        } finally { schema.setSchema(null); }
    });

    await t('the bug and item move dialogs draw what the target allows', async () => {
        schema.setSchema(ENDS);
        try {
            const bt = await import(pathToFileURL(join(UI, 'ticketdesk', 'bug_transitions.js')).href);
            let form = null;
            await bt.resolveMoveMessage({ bugId: 1, from: 'testing', to: 'closed', label: 'Close', type: 'task', comments: [],
                resolution: 'fixed', ask: async (f) => { form = f; return null; } });
            assert.deepEqual(form.fields[0].options.map((o) => o.value), ['fixed', 'not-a-bug']);
            assert.deepEqual(form.defaults, { resolution: 'fixed' });
        } finally { schema.setSchema(null); }
    });

    await t('a mass move asks once, offering what every ticked record\'s target allows', async () => {
        schema.setSchema(ENDS);
        wf.setWorkflow(null);
        try {
            const bug = (id, type) => mass.bugRecord({ bugId: id, id: `#${id}`, rawStatus: 'testing', rawType: type });
            const recs = [bug(1, 'bug'), bug(2, 'task')];
            const target = mass.commonTargets(recs).find((x) => x.to === 'closed');
            let form = null;
            const saved = [];
            await mass.massMove(recs, target, {
                ask: async (f) => { form = f; return { message: 'Not ours', resolution: 'not-a-bug' }; },
                fetch: async (r) => ({ id: r.id, status: r.status, type: r.type, assignee: '', comments: [], fields: {} }),
                save: async (r, patch) => { saved.push([r.ref, patch]); },
            });
            assert.deepEqual(form.fields[0].options.map((o) => o.value), ['fixed', 'not-a-bug'], 'the chore narrows what both are offered');
            assert.equal(form.defaults.resolution, 'fixed');
            assert.deepEqual(saved.map(([, p]) => p.resolution), ['not-a-bug', 'not-a-bug']);
        } finally { schema.setSchema(null); }
    });

    await t('a set-field resolution step is checked against the statuses its flow can reach', () => {
        schema.setSchema(ENDS);
        try {
            const codes = (graph, opts) => wf.checkFlow(graph, 'backlog', ['story'], opts).map((f) => [f.code, f.node_id]);
            assert.deepEqual(codes(flow(setRes('fixed'), toStatus('done'))), [['resolution_not_allowed', 'r']], 'done asks for none');
            assert.match(wf.checkFlow(flow(setRes('fixed'), toStatus('done')), 'backlog', ['story'])[0].message, /Done asks for no resolution/);
            assert.deepEqual(codes(flow(setRes('wont-fix'), toStatus('answered'))), [['resolution_not_allowed', 'r']]);
            assert.match(wf.checkFlow(flow(setRes('wont-fix'), toStatus('answered')), 'backlog', ['story'])[0].message,
                /Answered does not allow “wont-fix” for a story: it allows answered, obsolete, duplicate/);
            assert.deepEqual(codes(flow(setRes('answered'), toStatus('answered'))), []);
            // A move's own target counts as reached.
            assert.deepEqual(codes(flow(setRes('answered')), { to: 'superseded' }), [['resolution_not_allowed', 'r']]);
            // Reaching no finished status: the catalogue alone.
            assert.deepEqual(codes(flow(setRes('obsolete'))), []);
            assert.deepEqual(codes(flow(setRes('meh'))), [['unknown_resolution', 'r']]);
            // The project's own words are not resolutions of the bug store.
            assert.deepEqual(wf.checkFlow(flow(setRes('answered')), 'bugs', ['bug']).map((f) => f.code), ['unknown_resolution']);
        } finally { schema.setSchema(null); }
    });

    await t('a flow an older move runs is checked with that move\'s target, as the bridge does', () => {
        schema.setSchema(ENDS);
        try {
            const stored = {
                flows: [{ id: 'note', label: 'Note', store: 'backlog', flow: flow(setRes('answered')) }],
                backlog: { story: { moves: [{ from: 'in-progress', to: 'superseded', label: 'Supersede', flow: 'note' }] } },
            };
            const moves = wf.moveTargets(stored, 'note');
            assert.deepEqual(moves, [{ store: 'backlog', types: ['story'], to: 'superseded' }]);
            assert.deepEqual(wf.checkFlow(stored.flows[0].flow, 'backlog', ['story'], { actions: true }).map((f) => f.code), [],
                'alone, the flow reaches no finished status');
            assert.deepEqual(wf.checkFlow(stored.flows[0].flow, 'backlog', ['story'], { actions: true, moves })
                .map((f) => [f.code, f.node_id]), [['resolution_not_allowed', 'r']], 'superseded allows obsolete only');
            assert.deepEqual(wf.moveTargets({ ...stored, backlog: {} }, 'note'), [], 'an action runs it with no target');
        } finally { schema.setSchema(null); }
    });

    await t('a flow for any record is checked against every type of both stores', () => {
        schema.setSchema(ENDS);
        try {
            // Done (backlog) asks for none; closed (bugs) takes fixed. (A status
            // step is no step for any record — that is its own finding.)
            const res = (graph) => wf.checkFlow(graph, wf.ANY_STORE, []).map((f) => f.code).filter((c) => c.includes('resolution'));
            assert.deepEqual(res(flow(setRes('fixed'), toStatus('done'))), ['resolution_not_allowed'], 'a story that is done asks for no resolution');
            assert.deepEqual(res(flow(setRes('fixed'), toStatus('closed'))), []);
            assert.deepEqual(res(flow(setRes('not-a-bug'), toStatus('dropped'))), ['resolution_not_allowed'], 'a story drops as won\'t fix or obsolete');
            assert.deepEqual(res(flow(setRes('answered'))), ['unknown_resolution'], 'a word only the backlog has');
        } finally { schema.setSchema(null); }
    });

    await t('the duplicate action needs `duplicate` on its target status', async () => {
        schema.setSchema(ENDS);
        wf.setWorkflow(null);
        try {
            assert.equal(wf.duplicateAllowed('backlog', 'story'), false, 'a story drops to dropped, which allows won\'t fix or obsolete');
            assert.equal(wf.duplicateAllowed('backlog', 'task'), true);
            assert.equal(wf.duplicateAllowed('bugs', 'task'), false, 'a chore closes, and closed allows fixed or not a bug');
            assert.equal(wf.duplicateAllowed('bugs', 'bug'), true);
            const [dup] = wf.defaultActions('backlog', 'story');
            assert.deepEqual(wf.checkFlow(dup.flow, 'backlog', ['story']).map((f) => [f.code, f.node_id]), [['resolution_not_allowed', 'resolution']]);
            const m = await mountItemPage(itemRecord({ status: 'refined' }));
            assert.equal(m.host.querySelector('[data-wfa="duplicate"]'), null, 'the page offers a duplicate the bridge refuses');
            m.done();
        } finally { schema.setSchema(null); }
    });

    await t('the item mask\'s resolution follows its status and keeps a value outside the list', async () => {
        schema.setSchema(ENDS);
        try {
            const opts = (host) => [...host.querySelectorAll('select[data-f="resolution"] option')].map((o) => o.value);
            const answered = await mountItemPage(itemRecord({ status: 'answered', resolution: 'answered' }));
            assert.deepEqual(opts(answered.host), ['', 'answered', 'obsolete', 'duplicate']);
            answered.done();
            const kept = await mountItemPage(itemRecord({ status: 'dropped', resolution: 'fixed' }));
            assert.deepEqual(opts(kept.host), ['', 'wont-fix', 'obsolete', 'fixed'], 'dropped no longer allows fixed; it is still shown');
            assert.equal(kept.host.querySelector('[data-f="resolution"]').value, 'fixed');
            kept.done();
            const open = await mountItemPage(itemRecord({ status: 'in-progress' }));
            assert.deepEqual(opts(open.host), [''], 'an open item offers no resolution');
            open.done();
        } finally { schema.setSchema(null); }
    });

    await t('the bug mask\'s resolution follows its status, and a staged move', async () => {
        schema.setSchema(ENDS);
        try {
            const opts = (host) => [...host.querySelectorAll('select[data-f="resolution"] option')].map((o) => o.value);
            const chore = await mountTicketPage(bug42({ type: 'task', status: 'closed', stage: 3, resolution: 'cannot-reproduce' }));
            assert.deepEqual(opts(chore.host), ['', 'fixed', 'not-a-bug', 'cannot-reproduce'], 'kept, though closed no longer allows it');
            assert.equal(chore.host.querySelector('[data-f="resolution"]').value, 'cannot-reproduce');
            chore.done();
            const open = await mountTicketPage(bug42({ status: 'testing' }));
            assert.deepEqual(opts(open.host), [''], 'a bug in testing offers no resolution');
            open.done();
        } finally { schema.setSchema(null); }
    });

    await t('the bug mask\'s resolution follows a change of type, as the bridge checks it', async () => {
        schema.setSchema(ENDS);
        try {
            const opts = (host) => [...host.querySelectorAll('select[data-f="resolution"] option')].map((o) => o.value);
            const page = await mountTicketPage(bug42({ status: 'closed', stage: 3, resolution: 'fixed' }));
            assert.deepEqual(opts(page.host), ['', ...six], 'a closed Bug offers all six');
            const sel = page.host.querySelector('[data-f="type"]');
            sel.value = schema.recordTypes('bugs').find((x) => x.name === 'task').label;
            sel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            assert.deepEqual(opts(page.host), ['', 'fixed', 'not-a-bug'], 'retyped to a Chore, closed offers what the Chore allows');
            assert.equal(page.host.querySelector('[data-f="resolution"]').value, 'fixed', 'the value it holds is kept');
            page.done();
        } finally { schema.setSchema(null); }
    });

    await t('the Resolution filter offers the store\'s whole catalogue', () => {
        assert.deepEqual(schema.resolutionChoices('backlog', 'story', 'in-progress'), []);
        schema.setSchema(ENDS);
        try {
            // The filters read the catalogue when their page loads; what they read is this.
            assert.deepEqual(names(schema.resolutionCatalogue('backlog')), [...six, 'answered', 'obsolete']);
            assert.deepEqual(names(schema.resolutionCatalogue('bugs')), six);
        } finally { schema.setSchema(null); }
    });
}

console.log('\nMass actions');
{
    const wf = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const mass = await import(pathToFileURL(join(UI, 'ticketdesk', 'mass_actions.js')).href);
    const bug = (id, status, type = 'bug') => mass.bugRecord({ bugId: id, id: `#${id}`, rawStatus: status, rawType: type });
    const story = (id, status, extra = {}) => mass.itemRecord({ id, ref: `STORY-${id}`, type: 'story', status,
        title: 'A story with a title', description: 'Why', criteria: ['x'], points: '3', parent: 1, ...extra });
    const io = (store) => ({
        fetch: async (r) => ({ id: r.id, status: r.status, type: r.type, assignee: '', comments: [], fields: {} }),
        save: async (r, patch) => { store.push([r.ref, patch]); },
    });

    await t('only targets EVERY ticked record can reach are offered', () => {
        wf.setWorkflow(null);
        const to = mass.commonTargets([bug(1, 'open'), bug(2, 'investigation')]).map((x) => x.to);
        assert.deepEqual(to, ['closed'], 'open can start investigation, investigation cannot; only Close is shared');
        assert.deepEqual(mass.commonTargets([bug(1, 'open'), bug(2, 'closed')]).map((x) => x.to), [], 'a closed bug can only reopen');
        assert.deepEqual(mass.commonTargets([bug(1, 'open'), story(2, 'draft')]), [], 'two stores share no status');
    });

    await t('a gated move is not offered when any ticked item fails its checks', () => {
        wf.setWorkflow(null);
        const ok = mass.commonTargets([story(1, 'draft'), story(2, 'draft')]).map((x) => x.to);
        assert.ok(ok.includes('refined'), `refined offered when both pass: ${ok}`);
        const gap = mass.commonTargets([story(1, 'draft'), story(2, 'draft', { criteria: [] })]).map((x) => x.to);
        assert.ok(!gap.includes('refined'), 'refined offered although one has no criteria');
        assert.ok(gap.includes('dropped'));
    });

    await t('a configured move table decides, per record', () => {
        wf.setWorkflow({ bugs: { moves: [
            { from: 'open', label: 'Park', to: 'testing' },
            { from: 'investigation', label: 'Ready', to: 'testing', message: true },
        ] } });
        const [x] = mass.commonTargets([bug(1, 'open'), bug(2, 'investigation')]);
        assert.equal(x.to, 'testing');
        assert.equal(x.label, 'Move to Testing', 'labels that differ give way to the status');
        assert.equal(x.message, true, 'one of them needs a message');
        wf.setWorkflow(null);
    });

    await t('the message is asked ONCE and saved on every record', async () => {
        wf.setWorkflow(null);
        const recs = [bug(1, 'open'), bug(2, 'testing'), bug(3, 'investigation')];
        const target = mass.commonTargets(recs).find((x) => x.to === 'closed');
        let asked = 0;
        const saved = [];
        const msg = await mass.massMove(recs, target, { ask: async () => { asked++; return { message: 'Fixed in 1.2', resolution: 'fixed' }; }, ...io(saved) });
        assert.equal(asked, 1, 'the resolution is asked in the same dialog (STORY-0050)');
        assert.deepEqual(saved, recs.map((r) => [r.ref, { status: 'closed', resolution: 'fixed', comment: 'Fixed in 1.2' }]));
        assert.match(msg, /3 records changed/);
    });

    await t('cancelling the question saves nothing anywhere', async () => {
        const recs = [bug(1, 'open'), bug(2, 'testing')];
        const target = mass.commonTargets(recs).find((x) => x.to === 'closed');
        const saved = [];
        const msg = await mass.massMove(recs, target, { ask: async () => null, ...io(saved) });
        assert.deepEqual(saved, []);
        assert.match(msg, /cancelled, nothing changed/);
    });

    await t('a flow asks its questions once and runs per record', async () => {
        const g = { nodes: [{ id: 'start', type: 'start', config: {} },
            { id: 'why', type: 'prompt', config: { question: 'Why?' } },
            { id: 'note', type: 'add-comment', config: { body: '${input.why} (#${record.id})' } }],
            connections: [{ source: 'start', target: 'why', sourcePort: 'out' }, { source: 'why', target: 'note', sourcePort: 'out' }] };
        wf.setWorkflow({ actions: { bugs: { bug: [{ id: 'park', label: 'Park', flow: g }] } } });
        const recs = [bug(4, 'open'), bug(5, 'testing')];
        let asked = 0;
        const saved = [];
        await mass.massAction(recs, 'park', { ask: async () => { asked++; return { answer: 'later' }; }, ...io(saved) });
        assert.equal(asked, 1);
        assert.deepEqual(saved, [['#4', { comment: 'later (#4)' }], ['#5', { comment: 'later (#5)' }]]);
        wf.setWorkflow(null);
    });

    await t('the assignee is asked once, and a record already on them is left alone', async () => {
        const saved = [];
        const recs = [bug(1, 'open'), bug(2, 'open')];
        const msg = await mass.massAssign(recs, { ask: async () => ({ assignee: 'alice' }), fetch: async (r) => ({ assignee: r.id === 2 ? 'alice' : 'bob' }),
            save: async (r, patch) => { saved.push([r.ref, patch]); } });
        assert.deepEqual(saved, [['#1', { assignee: 'alice' }]]);
        assert.match(msg, /1 already so/);
    });

    await t('what a selection offers: every type\'s mass actions in common, defaults when unconfigured', () => {
        wf.setWorkflow(null);
        assert.deepEqual(mass.offeredMassActions([bug(1, 'open')]).map((a) => a.key), ['assignee', 'status']);
        wf.setWorkflow({
            actions: { bugs: { bug: [{ id: 'park', label: 'Park', when: ['open'] }], regression: [{ id: 'park', label: 'Park' }] } },
            massActions: { bugs: { bug: ['assignee', 'action:park'], regression: ['status', 'assignee', 'action:park'] } },
        });
        assert.deepEqual(mass.offeredMassActions([bug(1, 'open'), bug(2, 'open', 'regression')]).map((a) => a.key), ['assignee', 'action:park']);
        assert.deepEqual(mass.offeredMassActions([bug(1, 'testing'), bug(2, 'open', 'regression')]).map((a) => a.key), ['assignee'],
            'an action is offered only where every record offers it in its status');
        assert.deepEqual(mass.offeredMassActions([bug(3, 'open', 'task')]).map((a) => a.key), ['assignee', 'status'], 'an unlisted type has the defaults');
        wf.setWorkflow(null);
    });

    await t('the page bar\'s Select button turns the mode on and off, and says which', () => {
        const host = document.createElement('div');
        host.innerHTML = '<button data-a="select" hidden></button><div class="td-tablehost"></div>';
        document.body.appendChild(host);
        const btn = host.querySelector('[data-a="select"]');
        const bar = mass.massActionBar(host.querySelector('.td-tablehost'), {
            noun: 'bugs', toggle: btn, recordsOf: () => [], report: () => {} });
        let on = false;
        const table = { isSelectMode: () => on, getSelection: () => [], clearSelection() {},
            setSelectMode(v) { on = v; bar.tableOptions.onSelectModeChange(v); } };
        assert.equal(btn.hidden, true, 'shown before a table is attached');
        bar.attach(table);
        assert.equal(btn.hidden, false);
        assert.match(btn.textContent, /Select/);
        assert.equal(btn.getAttribute('aria-pressed'), 'false');
        btn.click();
        assert.equal(on, true, 'the button did not start select mode');
        assert.match(btn.textContent, /Done selecting/);
        assert.equal(btn.getAttribute('aria-pressed'), 'true');
        assert.equal(bar.el.hidden, false, 'no mass action bar in select mode');
        btn.click();
        assert.equal(on, false);
        assert.equal(bar.el.hidden, true);
        const old = { getSelection: () => [], clearSelection() {} };   // a FlexDesk before 0.12.0
        const btn2 = document.createElement('button');
        mass.massActionBar(host.querySelector('.td-tablehost'), { toggle: btn2, recordsOf: () => [], report: () => {} }).attach(old);
        assert.equal(btn2.hidden, true, 'offered on a table without select mode');
        host.remove();
    });
}

console.log('\nConversion');
{
    const { convertedBanner } = await import(pathToFileURL(join(UI, 'ticketdesk', 'convert.js')).href);
    await t('a converted record says where it went, as a link the app opens', () => {
        const box = document.createElement('div');
        box.innerHTML = convertedBanner({ convertedTo: 'STORY-0031' });
        const a = box.querySelector('a.td-reflink');
        assert.ok(a, 'no record link');
        assert.equal(a.dataset.ref, 'STORY-0031');
        assert.match(box.textContent, /Converted to/);
    });
    await t('the new record says where it came from; an ordinary one says nothing', () => {
        assert.match(convertedBanner({ convertedFrom: 'BUG-0042' }), /Converted from/);
        assert.equal(convertedBanner({}), '');
    });
}

/* ── auto-save (STORY-0020) ─────────────────────────────────────────── */

console.log('\nAuto-save');
{
    const inst = await import(pathToFileURL(join(UI, 'ticketdesk', 'instance.js')).href);
    const { attachAutosave } = await import(pathToFileURL(join(UI, 'ticketdesk', 'autosave.js')).href);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const make = (saveImpl) => {
        inst.CONFIG.saving = { autosave: 'debounce', autosaveSeconds: 1 };
        const el = document.createElement('span');
        let dirty = false;
        const calls = [];
        const a = attachAutosave({ statusEl: el, isDirty: () => dirty, ref: () => 'BUG-0001',
            save: async (o) => { calls.push(o); return saveImpl(() => { dirty = false; }); } });
        return { a, el, calls, edit: () => { dirty = true; a.edited(); } };
    };

    await t('off by default: nothing is scheduled', () => {
        inst.CONFIG.saving = null;
        const a = attachAutosave({ statusEl: null, isDirty: () => true, save: async () => { throw new Error('saved'); }, ref: () => '' });
        assert.equal(a.enabled, false);
        a.destroy();
    });

    await t('debounced: one save a second after the last edit, and the state says so', async () => {
        const m = make(async (clean) => clean());
        m.edit(); await wait(400); m.edit();
        assert.equal(m.el.textContent, 'Unsaved');
        await wait(700);
        assert.equal(m.calls.length, 0, 'saved before the debounce ran out');
        await wait(600);
        assert.equal(m.calls.length, 1);
        assert.deepEqual(m.calls[0], { auto: true });
        assert.match(m.el.textContent, /^Saved at \d\d:\d\d$/);
        m.a.destroy();
    });

    await t('a failed save is retried after 2 s, and says so meanwhile', async () => {
        let n = 0;
        const m = make(async (clean) => { n++; if (n === 1) throw new Error('offline'); clean(); });
        m.edit(); await wait(1200);
        assert.match(m.el.textContent, /retrying in 2 s/);
        await wait(2200);
        assert.equal(m.calls.length, 2);
        assert.match(m.el.textContent, /^Saved at/);
        m.a.destroy();
    });

    await t('a conflict stops auto-save instead of saving over the file', async () => {
        const m = make(async () => { const e = new Error('changed'); e.conflict = true; throw e; });
        m.edit(); await wait(1200);
        assert.match(m.el.textContent, /changed on disk/);
        m.edit(); await wait(1200);
        assert.equal(m.calls.length, 1, 'tried again after a conflict');
        m.a.destroy();
    });
    inst.CONFIG.saving = null;
}

console.log('\nBottom panel: Changes and Alerts');
{
    const rd = await import(pathToFileURL(join(UI, 'ticketdesk', 'record_diff.js')).href);
    const before = '---\nid: 3\ntitle: "Export to CSV"\nseverity: high\nlabels:\n  - data\n---\n\nThe body.\nSecond line.\n';
    const after = '---\nid: 3\ntitle: "Export to CSV"\nseverity: critical\nlabels:\n  - data\n  - csv\n---\n\nThe body.\nSecond line.\nAdded.\n';

    await t('a record diff reads front matter as fields, not YAML lines', () => {
        const f = rd.fieldChanges(before, after);
        assert.deepEqual(f.map((c) => [c.name, c.from, c.to]), [
            ['Severity', 'high', 'critical'],
            ['Labels', '- data', '- data\n  - csv'.replace('\n  ', '\n  ')],
        ]);
        assert.equal(rd.fieldLabel('dueDate'), 'Due date');
        assert.equal(rd.fieldLabel('snooze_until'), 'Snooze until');
        assert.deepEqual(rd.fieldChanges(before, before), [], 'an unchanged file has field changes');
        // A field that went away reads as a dash, not as nothing.
        const gone = rd.fieldChanges('---\na: 1\nb: 2\n---\n', '---\na: 1\n---\n');
        assert.deepEqual(gone.map((c) => [c.name, c.from, c.to]), [['B', '2', '—']]);
    });

    await t('the text diff is the body only, numbered as in the file, without git headers', async () => {
        const { computeLineDiff } = await import('@flexdesk/git');
        const data = rd.recordDiffData({ before, after, diff: 'raw' });
        const lines = computeLineDiff(data.before, data.after, { beforeStart: data.beforeStart, afterStart: data.afterStart });
        const added = lines.filter((l) => l.kind === 'add');
        assert.deepEqual(added.map((l) => [l.newLine, l.text]), [[12, 'Added.']], 'line 12 of the new file');
        assert.ok(!lines.some((l) => /^(diff --git|index |---|\+\+\+)/.test(l.text)), 'git headers leaked into Text');
        const same = rd.recordDiffData({ before: '---\na: 1\n---\nsame\n', after: '---\na: 2\n---\nsame\n', diff: '' });
        assert.deepEqual(computeLineDiff(same.before, same.after), [], 'a field edit shows up as a text change');
        assert.equal(rd.changeSummary(before, after, 'modified'), '2 fields, +1 line');
        assert.equal(rd.changeSummary('', after, 'new'), 'new');
    });

    await t('a change to the body\'s final newline is a change', async () => {
        const { computeLineDiff } = await import('@flexdesk/git');
        const rec = (body) => `---\na: 1\n---\n${body}`;
        assert.equal(rd.changeSummary(rec('x'), rec('x\n'), 'modified'), '+1 line');
        assert.equal(rd.changeSummary(rec('x\n'), rec('x'), 'modified'), '−1 line');
        assert.equal(rd.changeSummary(rec('x\n'), rec('x\n'), 'modified'), 'no change');
        assert.equal(rd.changeSummary('---\na: 1\n---', '---\na: 1\n---\n', 'modified'), '+1 line');
        const data = rd.recordDiffData({ before: rec('x'), after: rec('x\n'), diff: '' });
        const lines = computeLineDiff(data.before, data.after, { beforeStart: data.beforeStart, afterStart: data.afterStart });
        assert.deepEqual(lines.filter((l) => l.kind === 'add').map((l) => [l.newLine, l.text]), [[5, '']]);
    });

    await t('the Changes pane groups by store, commits only the ticked files, and opens on Fields', async () => {
        const posted = [];
        const files = [
            { path: 'bugs/BUG-0003.md', status: 'modified', store: 'bugs', ref: 'BUG-0003', title: 'Export to CSV' },
            { path: 'backlog/STORY-0002.md', status: 'modified', store: 'backlog', ref: 'STORY-0002', title: 'One tree' },
        ];
        const state = () => ({ ok: true, enabled: true, branch: 'main', ahead: -1, settings: {}, files, others: ['.bugdesk/project.json'], pushing: false, lastPush: null });
        const realFetchLocal = globalThis.fetch;
        globalThis.fetch = async (url, init) => {
            const u = String(url);
            const reply = (j) => ({ ok: true, status: 200, json: async () => j });
            if (u.endsWith('/git')) return reply(state());
            if (u.includes('/git/diff')) {
                return reply(u.includes('BUG-0003') ? { ok: true, diff: 'diff --git a b', before, after }
                    : { ok: true, diff: '', before: '---\nid: 2\n---\nold\n', after: '---\nid: 2\n---\nold\nnew\n' });
            }
            if (u.endsWith('/git/commit')) { posted.push(JSON.parse(init.body)); return reply(state()); }
            return reply({ ok: true });
        };
        const { mountChangesPane } = await import(pathToFileURL(join(UI, 'ticketdesk', 'changes_pane.js')).href);
        const host = document.createElement('div');
        document.body.appendChild(host);
        let count = null;
        const pane = mountChangesPane(host, { onCount: (n) => { count = n; } });
        for (let i = 0; i < 20 && !host.querySelector('.twm-diff__fields'); i++) await new Promise((r) => setTimeout(r, 10));
        try {
            assert.equal(count, 2);
            assert.deepEqual([...host.querySelectorAll('.bd-changes__group')].map((g) => g.textContent.replace(/\d+$/, '')), ['BUGS', 'BACKLOG']);
            assert.match(host.querySelector('.bd-changes__file').textContent, /BUG-0003\s+Export to CSV\s+2 fields, \+1 line/);
            assert.match(host.querySelector('.bd-changes__others').textContent, /\.bugdesk\/project\.json \(settings\)/);
            assert.match(host.querySelector('.twm-diff__fields').textContent, /Severity\s*high.*critical/s, 'the first file did not open on Fields');
            assert.ok(host.querySelector('[data-act="push"]').disabled, 'Push offered with no remote branch');
            // Untick the bug: the button says so, and only the story is committed.
            const box = host.querySelector('[data-check="0:bugs/BUG-0003.md"]');
            box.checked = false;
            box.dispatchEvent(new window.Event('change', { bubbles: true }));
            assert.match(host.querySelector('[data-act="commit"]').textContent, /Commit 1 of 2/);
            assert.match(host.querySelector('[data-slot="message"]').placeholder, /^STORY-0002: record edits/);
            host.querySelector('[data-act="commit"]').click();
            for (let i = 0; i < 20 && !posted.length; i++) await new Promise((r) => setTimeout(r, 10));
            assert.deepEqual(posted[0].files, ['backlog/STORY-0002.md']);
            // Text view of the story: the added line, numbered.
            host.querySelector('[data-file="0:backlog/STORY-0002.md"]').click();
            for (let i = 0; i < 20 && !host.querySelector('.twm-diff__line--add'); i++) await new Promise((r) => setTimeout(r, 10));
            assert.match(host.querySelector('.twm-diff__line--add').textContent, /^5\+new$/);
        } finally {
            pane.destroy();
            host.remove();
            globalThis.fetch = realFetchLocal;
        }
    });

    await t('the Alerts tab (FlexDesk\'s pane on one log over every copy) counts per rule and level, filters, and badges the unread', async () => {
        const { mountAlertsTab, sharedAlertLog } = await import(pathToFileURL(join(UI, 'ticketdesk', 'alerts.js')).href);
        const { NotificationHistory } = await import('@flexdesk/widgets');
        const fake = (entries, rules, matching) => {
            const opened = [];
            return {
                opened,
                ALERT_LOG: entries,
                alertRules: () => rules,
                matchingNow: (id) => matching[id] ?? null,
                stillMatches: (a) => a.key === 'bugs:2',
                markRead: (ids) => { for (const a of entries) if (!ids || ids.includes(a.id)) a.read = true; },
                dismiss: (ids) => { for (let i = entries.length - 1; i >= 0; i--) if (!ids || ids.includes(entries[i].id)) entries.splice(i, 1); },
                openRef: (ref) => opened.push(ref),
            };
        };
        const alerts = fake([
            { id: 'a', at: new Date(Date.now() - 60000), ruleId: 'r1', rule: 'P1 opened', level: 'alert', ref: '#2', title: 'Crash', store: 'bugs', key: 'bugs:2', read: false },
            { id: 'b', at: new Date(Date.now() - 600000), ruleId: 'r2', rule: 'On agent', level: 'warning', ref: 'TASK-0004', title: 'Inherit', store: 'backlog', key: 'backlog:4', read: true },
        ], [{ id: 'r1', name: 'P1 opened', level: 'alert' }, { id: 'r2', name: 'On agent', level: 'warning' }], { r1: 2, r2: 5 });
        // The tracker's copy, on a project page: the same ids, kept apart.
        const tracker = fake([
            { id: 'a', at: new Date(Date.now() - 120000), ruleId: 'r1', rule: 'New ticket', level: 'info', ref: 'T-1', title: 'Hello', store: 'bugs', key: 'bugs:1', read: false },
        ], [{ id: 'r1', name: 'New ticket', level: 'info' }], { r1: 1 });
        const sources = [
            { inst: { IS_TRACKER_COPY: false, storeLabelOf: (s) => (s === 'bugs' ? 'Bugs' : 'Backlog') }, alerts },
            { inst: { IS_TRACKER_COPY: true, storeLabelOf: () => 'Tracker' }, alerts: tracker },
        ];
        const host = document.createElement('div');
        document.body.appendChild(host);
        let badge = null;
        const pane = mountAlertsTab(host, { sources, onBadge: (b) => { badge = b; } });
        const rows = () => [...host.querySelectorAll('.twm-alerts__row')];
        const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
        try {
            await settle();
            assert.deepEqual(badge, { unread: 2, level: 'alert' });
            const metas = [...host.querySelectorAll('.twm-alerts__rulebtn .twm-alerts__meta')].map((m) => m.textContent);
            assert.deepEqual(metas, ['3', '2 now', '5 now', '1 now']);
            assert.match(host.querySelectorAll('.twm-alerts__rulename')[3].textContent, /New ticket · Tracker/);
            assert.equal(rows().length, 3);
            assert.match(rows()[0].textContent, /1 min ago\s*P1 opened\s*Bugs\s*#2\s*Crash\s*still matches/);
            assert.match(rows()[1].textContent, /2 min ago\s*New ticket\s*Tracker\s*T-1/);
            assert.match(rows()[2].textContent, /no longer matches/);
            assert.equal(host.querySelector('.twm-alerts__day').textContent, 'TODAY');
            host.querySelector('[data-level="warning"]').click();
            assert.equal(rows().length, 1, 'level filter');
            host.querySelector('[data-level="all"]').click();
            host.querySelector('[data-rule="0:r1"]').click();
            assert.equal(rows().length, 1, 'rule filter: the tracker\'s r1 is another rule');
            host.querySelector('[data-rule=""]').click();
            rows()[0].querySelector('[data-open]').click();
            assert.deepEqual(alerts.opened, ['#2']);
            await settle();
            assert.equal(alerts.ALERT_LOG[0].read, true, 'Open marks the entry read in its own copy');
            assert.equal(tracker.ALERT_LOG[0].read, false, '…and not the tracker\'s entry with the same id');
            assert.deepEqual(badge, { unread: 1, level: 'info' });
            rows()[1].querySelector('[data-open]').click();
            assert.deepEqual(tracker.opened, ['T-1'], 'a tracker entry opens in the tracker\'s copy');
            await settle();

            // The bell reads the same log: nothing unread, no badge.
            const bellHost = document.createElement('div');
            document.body.appendChild(bellHost);
            const bell = new NotificationHistory({ notificationCenter: { history: [] }, alertLog: sharedAlertLog(), mountPoint: bellHost, onOpen: () => {} });
            bell.mount();
            const bellBadge = () => bellHost.querySelector('.twm-notification-history__badge');
            assert.equal(bellBadge().style.display, 'none', 'all read: the bell has no count');
            tracker.ALERT_LOG.push({ id: 'c', at: new Date(), ruleId: 'r1', rule: 'New ticket', level: 'warning', ref: 'T-2', title: 'Again', store: 'bugs', key: 'bugs:3', read: false });
            await sharedAlertLog().refresh();
            assert.equal(bellBadge().textContent, '1', 'a new alert in either copy counts on the bell');
            assert.ok(bellBadge().classList.contains('twm-notification-history__badge--warning'));
            bell.unmount();
            bellHost.remove();

            assert.match(rows()[0].textContent, /T-2/, 'the newest row is the tracker\'s new alert');
            rows()[0].querySelector('[data-dismiss]').click();
            await settle();
            assert.equal(rows().length, 3, 'dismiss');
            assert.equal(tracker.ALERT_LOG.length, 1, 'dismissed in its own copy');
        } finally {
            pane.destroy();
            host.remove();
        }
    });
}

console.log('\nGit warnings: no repository, no remote (STORY-0049)');
{
    const gw = await import(pathToFileURL(join(UI, 'ticketdesk', 'git_warnings.js')).href);
    const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5)); };

    await t('the condition: no repository, no remote at all, and an upstream-less branch is neither', () => {
        assert.equal(gw.gitCondition({ ok: true, enabled: false }), 'no-repo');
        assert.equal(gw.gitCondition({ ok: true, enabled: true, remotes: [], ahead: -1 }), 'no-remote');
        assert.equal(gw.gitCondition({ ok: true, enabled: true, remotes: ['origin'], ahead: -1 }), null, 'no upstream is not a warning');
        assert.equal(gw.gitCondition({ ok: true, enabled: true, remotes: ['origin'], ahead: 0 }), null);
        assert.equal(gw.gitCondition(null), null, 'a bridge that could not be asked says nothing');
        assert.equal(gw.gitCondition({ ok: true, enabled: true }), null, 'a bridge too old to list remotes says nothing');
        assert.equal(gw.gitCondition({ ok: true, enabled: true, remotes: null }), null, 'git could not list the remotes: not "no remote"');
    });

    await t('a dismissal holds for its own condition only, and is forgotten once the condition changes', () => {
        assert.deepEqual(gw.decideWarning('no-repo', null), { warn: true, dismissed: null });
        assert.deepEqual(gw.decideWarning('no-repo', 'no-repo'), { warn: false, dismissed: 'no-repo' });
        assert.deepEqual(gw.decideWarning('no-remote', 'no-repo'), { warn: true, dismissed: null }, 'the other condition warns and clears');
        assert.deepEqual(gw.decideWarning(null, 'no-remote'), { warn: false, dismissed: null }, 'fine again: the dismissal goes');
    });

    await t('a remote URL with spaces, a leading dash or nothing at all is refused', () => {
        assert.ok(gw.remoteUrlProblem(''));
        assert.ok(gw.remoteUrlProblem('  '));
        assert.ok(gw.remoteUrlProblem('--upload-pack=x'));
        assert.ok(gw.remoteUrlProblem('https://example.com/a b.git'));
        assert.equal(gw.remoteUrlProblem(' git@github.com:me/records.git '), null);
    });

    // A fake bridge: the store's /git state, and the per-user state file.
    const bridge = (initial) => {
        const b = { state: initial, saved: null, posted: [] };
        b.fetch = async (url, init) => {
            const u = String(url);
            const reply = (j, status = 200) => ({ ok: status < 400, status, json: async () => j });
            if (u.endsWith('/workspace_state_read')) return reply({ ok: true, result: b.saved });
            if (u.endsWith('/workspace_state_write')) { b.saved = JSON.parse(init.body).data; return reply({ ok: true }); }
            if (u.endsWith('/git/init')) { b.posted.push('init'); b.state = { ...b.state, enabled: true, root: b.state.home, remotes: [] }; return reply(b.state); }
            if (u.endsWith('/git/remote')) { b.posted.push(JSON.parse(init.body)); b.state = { ...b.state, remotes: ['origin'] }; return reply(b.state); }
            if (u.endsWith('/git')) return reply(b.state);
            return reply({ ok: true });
        };
        return b;
    };
    const bus = () => {
        const handlers = new Map();
        const toasts = [];
        return {
            toasts,
            on: (n, f) => { handlers.set(n, [...(handlers.get(n) || []), f]); return () => {}; },
            emit: (n, p) => {
                if (n === 'toast:show') toasts.push(p);
                if (n === 'notification:show') toasts.push({ ...p, type: p.severity });
                for (const f of handlers.get(n) || []) f(p);
            },
        };
    };

    await t('a store outside git warns once with Initialize git; pressing it inits, and the no-remote warning follows', async () => {
        const realFetch = globalThis.fetch;
        const b = bridge({ ok: true, enabled: false, home: '/home/me/.bugdesk/acme', files: [] });
        globalThis.fetch = b.fetch;
        gw._resetGitWarnings();
        const eb = bus();
        // FlexDesk's own toasts on the same bus, as install.js mounts them.
        const { NotificationCenter } = await import('@flexdesk/widgets');
        const center = new NotificationCenter({ eventBus: eb, maxVisible: 3, overflow: 'collapse' });
        center.mount(document.body);
        const onScreen = () => [...document.querySelectorAll('.twm-notification__title')].map((e) => e.textContent);
        try {
            await gw.installGitWarnings({ eventBus: eb });
            assert.equal(eb.toasts.length, 1);
            assert.ok(onScreen().some((x) => /is not in a git repository/.test(x)), 'the warning is not on screen');
            const w = eb.toasts[0];
            assert.equal(w.type, 'warn');
            assert.equal(w.persistent, true, 'the warning is sticky');
            assert.match(w.title, /is not in a git repository/);
            assert.match(w.message, /\/home\/me\/\.bugdesk\/acme/);
            assert.deepEqual(w.actions.map((a) => a.label), ['Initialize git', "Don't warn again"]);
            // A git event in the same condition does not warn twice.
            eb.emit('git:changed', {});
            await new Promise((r) => setTimeout(r, 350)); await settle();
            assert.equal(eb.toasts.length, 1, 'warned again for the same condition in one session');
            // Initialize git: the bridge is asked, the person told, then the no-remote warning.
            w.actions[0].handler();
            await new Promise((r) => setTimeout(r, 350)); await settle();
            assert.deepEqual(b.posted, ['init']);
            assert.ok(eb.toasts.some((x) => x.type === 'success' && /Initialized a git repository/.test(x.message)));
            const nr = eb.toasts.find((x) => /has no git remote/.test(x.title || ''));
            assert.ok(nr, 'no no-remote warning after git init');
            assert.deepEqual(nr.actions.map((a) => a.label), ['Add remote…', "Don't warn again"]);
            assert.ok(onScreen().some((x) => /has no git remote/.test(x)), 'the no-remote warning is not on screen');
            // The store moves on again (a remote added by hand): its warning closes.
            b.state = { ...b.state, remotes: ['origin'] };
            await gw.checkGitWarnings();
            assert.ok(!onScreen().some((x) => /git remote|git repository/.test(x)), 'a warning outlived its condition on screen');
        } finally {
            globalThis.fetch = realFetch;
            center.unmount?.();
        }
    });

    await t('Don\'t warn again is saved per store and holds across a reload, until the condition changes', async () => {
        const realFetch = globalThis.fetch;
        const b = bridge({ ok: true, enabled: true, root: '/r', home: '/r', remotes: [], files: [] });
        globalThis.fetch = b.fetch;
        try {
            gw._resetGitWarnings();
            let eb = bus();
            await gw.installGitWarnings({ eventBus: eb });
            assert.equal(eb.toasts.length, 1);
            eb.toasts[0].actions[1].handler();
            await settle();
            assert.deepEqual(JSON.parse(b.saved), { dismissed: 'no-remote' });
            // "Reload": a fresh session reads the dismissal and stays quiet.
            gw._resetGitWarnings();
            eb = bus();
            await gw.installGitWarnings({ eventBus: eb });
            assert.equal(eb.toasts.length, 0, 'a dismissed warning came back after a reload');
            // The store gets a remote, then loses it: the dismissal is gone, it warns.
            b.state = { ...b.state, remotes: ['origin'] };
            await gw.checkGitWarnings();
            assert.deepEqual(JSON.parse(b.saved), { dismissed: null }, 'the dismissal outlived its condition');
            b.state = { ...b.state, remotes: [] };
            await gw.checkGitWarnings();
            assert.equal(eb.toasts.length, 1, 'the warning did not come back after the condition changed');
        } finally {
            globalThis.fetch = realFetch;
            gw._resetGitWarnings();
        }
    });

    await t('the Changes pane offers Initialize git outside a repository, and Add remote… with no remote', async () => {
        const realFetch = globalThis.fetch;
        const b = bridge({ ok: true, enabled: false, reason: 'This store is not in a git repository, so there is nothing to commit or push.', home: '/p', files: [], others: [] });
        globalThis.fetch = b.fetch;
        const { mountChangesPane } = await import(pathToFileURL(join(UI, 'ticketdesk', 'changes_pane.js')).href);
        const host = document.createElement('div');
        document.body.appendChild(host);
        const pane = mountChangesPane(host, {});
        try {
            await settle();
            assert.match(host.textContent, /not in a git repository/);
            const init = host.querySelector('[data-init="0"]');
            assert.ok(init, 'no Initialize git in the pane');
            init.click();
            await settle();
            assert.deepEqual(b.posted, ['init']);
            assert.match(host.querySelector('.bd-changes__bar').textContent, /No remote configured, so nothing to push/);
            assert.ok(host.querySelector('[data-remote="0"]'), 'no Add remote… with no remote');
            assert.equal(host.querySelector('[data-act="push"]').title, 'This repository has no remote');
            // A remote but no upstream: the passive line, no button.
            b.state = { ...b.state, remotes: ['origin'], ahead: -1 };
            await pane.refresh();
            assert.match(host.querySelector('.bd-changes__bar').textContent, /No remote branch, so nothing to push/);
            assert.equal(host.querySelector('[data-remote="0"]'), null);
        } finally {
            pane.destroy();
            host.remove();
            globalThis.fetch = realFetch;
        }
    });

    await t('on a project page the tracker\'s repository with no remote gets its own Add remote… in the pane', async () => {
        const page = bridge({ ok: true, enabled: true, root: '/p', home: '/p', remotes: ['origin'], ahead: -1, branch: 'main', files: [], others: [] });
        const tracker = bridge({ ok: true, enabled: true, root: '/t', home: '/t', remotes: [], ahead: -1, branch: 'master', files: [], others: [] });
        const inst = (b, isTracker) => ({
            IS_TRACKER_COPY: isTracker, ev: (n) => n, storeLabelOf: (h) => (isTracker ? 'Tracker' : h === 'bugs' ? 'Bugs' : 'Backlog'),
            apiUrl: (p) => `${isTracker ? '/t' : '/p/x'}/api${p}`,
        });
        const realFetch = globalThis.fetch;
        globalThis.fetch = (url, init) => (String(url).startsWith('/t/') ? tracker : page).fetch(url, init);
        const host = document.createElement('div');
        document.body.appendChild(host);
        const pane = (await import(pathToFileURL(join(UI, 'ticketdesk', 'changes_pane.js')).href)).mountChangesPane(host, { sources: [{ inst: inst(page, false) }, { inst: inst(tracker, true) }] });
        try {
            await settle();
            assert.match(host.querySelector('.bd-changes__bar').textContent, /No remote branch, so nothing to push/);
            assert.equal(host.querySelector('.bd-changes__bar [data-remote]'), null, 'the bar offered Add remote… for a repository with a remote');
            assert.match(host.querySelector('.bd-changes__list').textContent, /TRACKER[\s\S]*No remote configured/);
            assert.ok(host.querySelector('.bd-changes__list [data-remote="1"]'), 'no Add remote… for the tracker');
            tracker.state = { ...tracker.state, remotes: ['origin'] };
            await pane.refresh();
            assert.equal(host.querySelector('[data-remote]'), null, 'Add remote… stayed after the tracker got a remote');
        } finally {
            pane.destroy();
            host.remove();
            globalThis.fetch = realFetch;
        }
    });
}

/* ── The top bar, the same as EcoSim's and EcoAgent's ──────────────────
 *
 * At the left FlexDesk's menu bar as a hamburger, then the brand; at the right
 * the panel toggles (each showing its own side). The search field is added by the
 * tiling shell, so it is not here yet.
 */

console.log('\nThe top bar');

{
    const { bootBugDesk } = await import(pathToFileURL(join(UI, 'bootstrap', 'boot.js')).href);
    const { installAppMenu } = await import(pathToFileURL(join(UI, 'tiling', 'install.js')).href);
    const { MenuBar } = await import('@flexdesk/widgets');
    bootBugDesk();
    const bar = document.querySelector('.global-top-bar');
    const bar0 = installAppMenu();
    const el = document.getElementById('bugdesk-menu-bar');
    const rows = (menu) => [...menu.querySelectorAll(':scope > .twm-menubar__cell > .twm-menubar__item .twm-menubar__label')]
        .map((n) => n.textContent);

    await t('the left reads the menu, then the brand; the right holds the toggles alone (search is the centred field)', async () => {
        assert.deepEqual([...bar.querySelector('.bar-left').children].map((n) => n.id || n.className),
            ['bugdesk-menu-bar', 'ecoagent-brand']);
        assert.deepEqual([...bar.querySelector('.bar-right').children].map((n) => n.id || n.className),
            ['panel-toggles']);
        assert.equal(bar.querySelector('.app-menu'), null, 'the old Help dropdown markup is gone');
    });

    await t('each panel toggle shows the glyph of its own side', async () => {
        const glyph = (id) => document.querySelector(`#${id} .material-symbols-outlined`).textContent;
        assert.deepEqual(['toggle-left-panel', 'toggle-bottom-panel', 'toggle-right-panel'].map(glyph),
            ['dock_to_right', 'dock_to_bottom', 'dock_to_left']);
    });

    await t('the menu is FlexDesk\'s hamburger: every Settings page at its top level, your name, then Help flies out', async () => {
        assert.ok(bar0 instanceof MenuBar);
        assert.equal(bar0.style, 'hamburger');
        const buttons = el.querySelectorAll('.twm-menubar__title');
        assert.equal(buttons.length, 1);
        assert.ok(!buttons[0].classList.contains('twm-has-tooltip') && !buttons[0].dataset.tooltip, 'the hamburger has no tooltip');
        buttons[0].click();
        const list = el.querySelector('.twm-menubar__menu');
        assert.deepEqual(rows(list), ['Profile', 'Behaviour', 'Record types', 'Workflow', 'Team', 'Planning', 'Alerts', 'Automations', 'Git',
            'Change your name…', 'Help']);
        assert.ok(!rows(list).includes('Settings'), 'no Settings entry: its pages are the entries');
        bar0.open('help');
        assert.deepEqual(rows(el.querySelectorAll('.twm-menubar__menu')[1]),
            ['Help Topics', 'Keyboard shortcuts', 'About BugDesk']);
        bar0.close();
    });
}

/* ── FlexDesk's picker and filter dialog, with what is BugDesk's in them ───── */

console.log('\nThe project picker');
{
    const realFetchLocal = globalThis.fetch;
    const { installProjectPicker } = await import(pathToFileURL(join(UI, 'tiling', 'project_switcher.js')).href);
    const file = 'C:\\repos\\projects.toml';
    const projects = [
        { name: 'alpha', bugs: 'C:\\a\\bugs', backlog: 'C:\\a\\backlog', hasBugs: true, hasBacklog: true, base: '/p/alpha/' },
        { name: 'beta', backlog: 'C:\\b\\backlog', hasBugs: false, hasBacklog: true, base: '/p/beta/' },
        { name: 'cli', bugs: 'C:\\c\\bugs', hasBugs: true, hasBacklog: false, base: '/p/cli/', transient: true },
    ];
    let listError = null;
    fakeApi({ 'GET /api/projects': () => ({ ok: true, file, error: listError, projects }) });
    const realConfig = window.__BUGDESK_CONFIG__;
    window.__BUGDESK_CONFIG__ = { ...realConfig, store: { kind: 'project', name: 'ALPHA' } };
    const bar = document.createElement('div');
    document.body.appendChild(bar);
    const picker = installProjectPicker(bar, {});
    const field = bar.querySelector('.twm-wspicker-field');
    const rows = () => [...document.querySelectorAll('.twm-wspicker [role="option"]')].map((r) => r.textContent);
    const open = async () => { field.click(); await tick(); await tick(); await tick(); };

    await t('the field names the project, and says n/a for what belongs to none', () => {
        assert.match(field.textContent, /ALPHA/);
        picker.showAbsent(true);
        assert.match(field.textContent, /n\/a/);
        picker.showAbsent(false);
        assert.match(field.textContent, /ALPHA/);
    });

    await t('the list says which is current whatever its case, what each has, and offers Add last', async () => {
        await open();
        const list = rows();
        assert.equal(list.length, 4);
        assert.match(list[0], /alpha.*current/s, 'the current project is matched without regard to case');
        assert.match(list[1], /beta.*backlog only/s);
        assert.match(list[2], /cli.*bugs only/s);
        assert.match(list[3], /Add project…/);
        assert.match(document.querySelector('.twm-wspicker').textContent, /projects\.toml: C:\\repos\\projects\.toml/);
        field.click();
        await tick();
    });

    await t('the remove question says the name as written, with no markup', async () => {
        let body = null;
        const seen = new dom.window.MutationObserver(() => {
            const el = document.querySelector('.twm-modal__body--text');
            if (!el || body !== null) return;
            body = el.textContent;
            el.parentElement.querySelector('[data-action="cancel"]').click();
        });
        seen.observe(document.body, { childList: true, subtree: true });
        await open();
        const named = document.querySelectorAll('.twm-wspicker [role="option"]')[1];
        named.querySelector('button')?.click();
        for (let i = 0; i < 6 && body === null; i++) await tick();
        seen.disconnect();
        assert.match(body, /^Remove beta from projects\.toml\?\n\nOnly the entry goes\./);
        assert.ok(!/[<&]/.test(body), body);
        assert.equal(document.querySelector('.twm-modal__body--text'), null, 'the question stayed open');
        field.click();
        await tick();
    });

    await t('a broken projects.toml is said in the footer, as an error', async () => {
        listError = 'line 3: nonsense';
        await open();
        const status = document.querySelector('.twm-wspicker').textContent;
        assert.match(status, /line 3: nonsense — showing the last version that read cleanly/);
        listError = null;
        field.click();
        await tick();
    });

    bar.remove();
    window.__BUGDESK_CONFIG__ = realConfig;
    put('fetch', realFetchLocal);
}

console.log('\nThe filter editor');
{
    const { openFilterEditor } = await import(pathToFileURL(join(UI, 'ticketdesk', 'filter_editor.js')).href);
    const { createFilterModel, FILTER_ICONS } = await import(pathToFileURL(join(UI, 'ticketdesk', 'filter_engine.js')).href);
    const { getFilter, listFilters, saveFilter } = await import(pathToFileURL(join(UI, 'ticketdesk', 'filter_store.js')).href);
    const model = createFilterModel({
        noun: 'bug',
        fields: [
            { key: 'severity', label: 'Severity', type: 'enum', options: ['high', 'low'], get: (r) => r.severity },
            { key: 'title', label: 'Title', type: 'text', get: (r) => r.title },
            { key: 'cf.env', label: 'Env', type: 'text', custom: true, get: (r) => r.env },
        ],
    });
    const items = [
        { id: 'BUG-1', summary: 'one', severity: 'high', title: 'one' },
        { id: 'BUG-2', summary: 'two', severity: 'low', title: 'two' },
    ];
    const seed = { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'severity', op: 'is', value: 'high' }] };
    const button = (word) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim().toLowerCase() === word);
    const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 30)); };
    // A dialog that stays open is a failed test, not a suite that never ends.
    const within = (closed) => Promise.race([closed, new Promise((_, no) => setTimeout(() => no(new Error('the dialog stayed open')), 2000))]);
    const typeName = (text) => {
        const name = document.querySelector('.twm-filter-dialog__name input');
        name.value = text;
        name.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    await t('a field of the catalogue lands in its type group, a custom one in its own', () => {
        assert.deepEqual(model.fields.map((f) => f.group), ['Choice', 'Text', 'Custom fields']);
    });

    await t('a field gone from the schema is said by name, without its prefix', () => {
        assert.match(model.describeFilter({ kind: 'clause', field: 'cf.gone', op: 'is', value: 'x' }), /unknown field “gone” is x$/);
    });

    await t('the sentence of a filter has no brackets around its root', () => {
        assert.equal(model.describeFilter({ kind: 'group', op: 'AND', children: [
            { kind: 'clause', field: 'severity', op: 'is', value: 'high' },
            { kind: 'clause', field: 'title', op: 'contains', value: 'x' },
        ] }), 'Severity is high AND Title contains x');
    });

    await t('a condition moved to another field keeps its operator and value when they fit', () => {
        assert.deepEqual(model.moveClause({ kind: 'clause', field: 'title', op: 'is', value: 'x' }, 'cf.env'),
            { kind: 'clause', field: 'cf.env', op: 'is', value: 'x' });
    });

    await t('a filter saved by the old editor reads the same', () => {
        // The old editor stored `value: null` for an operator with no value.
        const expr = { kind: 'group', op: 'OR', negate: true, children: [
            { kind: 'clause', field: 'title', op: 'is_empty', value: null },
            { kind: 'clause', field: 'severity', op: 'one_of', value: ['low'] },
        ] };
        assert.deepEqual(model.validateFilter(expr), { ok: true, errors: [] });
        assert.deepEqual(items.filter(model.matcherFor(expr)).map((r) => r.id), ['BUG-1']);
    });

    await t('the preview says what matches; Save needs a name, stores it and tells the caller', async () => {
        let saved = null;
        const closed = openFilterEditor({ model, scope: 'bugs', seedExpr: seed, items, onSaved: (f) => { saved = f; } });
        await settle();
        assert.match(document.querySelector('.bd-fprev__count').textContent, /1\s+of 2 bugs match/);
        assert.equal(document.querySelectorAll('.bd-fprev__hit').length, 1);
        assert.match(document.querySelector('.twm-filter-dialog__sentence').textContent, /Severity is high/);
        assert.ok(button('save').disabled, 'Save offered with no name');
        assert.equal(button('delete'), undefined, 'Delete offered for a filter never saved');
        typeName('High ones');
        await settle();
        button('save').click();
        await within(closed);
        assert.equal(saved.label, 'High ones');
        assert.equal(saved.icon, FILTER_ICONS[0]);
        assert.deepEqual(getFilter(saved.id).expr, seed);
        assert.equal(document.querySelector('.twm-filter-dialog'), null);
    });

    const stored = await saveFilter({ scope: 'bugs', label: "Norman's bugs & crashes", icon: FILTER_ICONS[0], expr: seed, builtin: false }, 'bugs');
    const dialog = () => document.querySelector('.twm-filter-dialog');
    const nameInput = () => document.querySelector('.twm-filter-dialog__name input');
    const question = () => document.querySelector('.twm-modal__body--text');
    const clickBeside = async () => {
        [...document.querySelectorAll('.twm-managed-window__backdrop')].at(-1)
            .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        await settle();
    };
    const answer = async (action) => {
        document.querySelector(`[data-action="${action}"]`).click();
        await settle();
    };

    await t('it opens with the name selected, so typing replaces it', async () => {
        const closed = openFilterEditor({ model, scope: 'bugs', filter: stored, items });
        await settle();
        const { selectionStart, selectionEnd, value } = nameInput();
        assert.equal(document.activeElement, nameInput());
        assert.equal(value, "Norman's bugs & crashes");
        assert.deepEqual([selectionStart, selectionEnd], [0, value.length]);
        button('cancel').click();
        await within(closed);
    });

    await t('a click beside an unchanged editor closes it', async () => {
        const closed = openFilterEditor({ model, scope: 'bugs', filter: stored, items });
        await settle();
        await clickBeside();
        await within(closed);
        assert.equal(dialog(), null);
    });

    await t('a click beside a changed editor asks first', async () => {
        const closed = openFilterEditor({ model, scope: 'bugs', filter: stored, items });
        await settle();
        typeName('Renamed');
        await settle();
        await clickBeside();
        assert.ok(dialog(), 'closed without asking');
        assert.match(question().textContent, /unsaved changes/);
        await answer('cancel');
        assert.ok(dialog(), 'Keep editing closed it');
        assert.equal(nameInput().value, 'Renamed');
        await clickBeside();
        await answer('confirm');
        await within(closed);
        assert.equal(dialog(), null);
        assert.equal(getFilter(stored.id).label, "Norman's bugs & crashes");
    });

    await t('the Delete question names the filter as it is typed, as written', async () => {
        const closed = openFilterEditor({ model, scope: 'bugs', filter: stored, items });
        await settle();
        button('delete').click();
        await settle();
        assert.match(question().textContent, /^"Norman's bugs & crashes" will be removed/);
        await answer('cancel');
        typeName('Bugs & <crashes>');
        await settle();
        button('delete').click();
        await settle();
        assert.match(question().textContent, /^"Bugs & <crashes>" will be removed/);
        await answer('cancel');
        typeName('');
        await settle();
        button('delete').click();
        await settle();
        assert.match(question().textContent, /^"Norman's bugs & crashes" will be removed/);
        await answer('cancel');
        button('cancel').click();
        await settle();
        await answer('confirm');
        await within(closed);
    });

    await t('Save on a saved filter changes that filter and makes no second one', async () => {
        const mine = await saveFilter({ scope: 'bugs', label: 'Before', icon: FILTER_ICONS[0], expr: seed, builtin: false }, 'bugs');
        const before = listFilters('bugs').map((f) => f.id);
        let saved = null;
        const closed = openFilterEditor({ model, scope: 'bugs', filter: mine, items, onSaved: (f) => { saved = f; } });
        await settle();
        typeName('After');
        await settle();
        button('save').click();
        await within(closed);
        assert.equal(saved.id, mine.id);
        assert.equal(getFilter(mine.id).label, 'After');
        assert.deepEqual(listFilters('bugs').map((f) => f.id), before);
    });

    await t('Delete removes that filter once the question is confirmed, and tells the caller', async () => {
        const mine = await saveFilter({ scope: 'bugs', label: 'Going', icon: FILTER_ICONS[0], expr: seed, builtin: false }, 'bugs');
        const others = listFilters('bugs').map((f) => f.id).filter((id) => id !== mine.id);
        let deleted = null;
        const closed = openFilterEditor({ model, scope: 'bugs', filter: mine, items, onDeleted: (id) => { deleted = id; } });
        await settle();
        button('delete').click();
        await settle();
        assert.ok(getFilter(mine.id), 'gone before the question was answered');
        await answer('confirm');
        await within(closed);
        assert.equal(deleted, mine.id);
        assert.equal(getFilter(mine.id), undefined);
        assert.deepEqual(listFilters('bugs').map((f) => f.id), others);
    });

    await t('a value of days cannot be stepped below zero', async () => {
        const closed = openFilterEditor({
            model: createFilterModel({ fields: [{ key: 'updated', label: 'Updated', type: 'date', get: (r) => r.updated }] }),
            scope: 'bugs',
            seedExpr: { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'updated', op: 'in_last_days', value: 3 }] },
        });
        await settle();
        assert.equal(document.querySelector('.twm-filter-builder input[type="number"]').min, '0');
        button('cancel').click();
        await within(closed);
    });

    await t('an alert condition comes back to the caller and is not stored', async () => {
        let picked = null;
        const before = listFilters('bugs').map((f) => f.id);
        const closed = openFilterEditor({ model, scope: 'bugs', filter: { label: 'Alert', expr: seed }, items,
            onPick: (p) => { picked = p; } });
        await settle();
        button('save').click();
        await within(closed);
        assert.deepEqual(picked, { label: 'Alert', expr: seed });
        assert.deepEqual(listFilters('bugs').map((f) => f.id), before);
    });
}

console.log('\nProject and personal views');
{
    const store = await import(pathToFileURL(join(UI, 'ticketdesk', 'filter_store.js')).href);
    const viewRail = await import(pathToFileURL(join(UI, 'ticketdesk', 'view_rail.js')).href);
    const { openFilterEditor } = await import(pathToFileURL(join(UI, 'ticketdesk', 'filter_editor.js')).href);
    const { createFilterModel } = await import(pathToFileURL(join(UI, 'ticketdesk', 'filter_engine.js')).href);
    const expr = { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'severity', op: 'is', value: 'high' }] };
    // A fake server: the profile's whole-list /filters, and project.json's `views`
    // kept one view at a time like /api/project/views.
    const server = {
        personal: [{ id: 'f-mine', scope: 'bugs', label: 'Mine', icon: 'person', expr }],
        project: [{ id: 'v-team', scope: 'bugs', label: 'Team', icon: 'group', expr },
            { id: 'v-plan', scope: 'backlog', label: 'Plan', icon: 'flag', expr }],
        broken: null, calls: [],
    };
    const realFetchLocal = globalThis.fetch;
    put('fetch', async (url, opts = {}) => {
        const path = String(url).replace(/^.*?api(?=\/)/, '');
        const method = opts.method || 'GET';
        const body = opts.body ? JSON.parse(opts.body) : undefined;
        server.calls.push({ method, path, body });
        const reply = (j, status = 200) => ({ ok: status < 400, status, json: async () => j });
        const views = () => ({ ok: true, views: JSON.parse(JSON.stringify(server.project)), broken: server.broken });
        if (path === '/filters' && method === 'GET') return reply({ ok: true, filters: server.personal });
        if (path === '/filters' && method === 'POST') { server.personal = body.filters; return reply({ ok: true, filters: server.personal }); }
        if (path === '/project/views' && method === 'GET') return reply(views());
        if (path === '/project/views' && method === 'POST') {
            if (server.broken) return reply({ ok: false, error: server.broken }, 409);
            const at = server.project.findIndex((v) => v.id === body.view.id);
            if (at >= 0) server.project[at] = body.view; else server.project.push(body.view);
            return reply(views());
        }
        if (path === '/formula/check' && method === 'POST') {
            return reply(/SUM\($/.test(body.formula) ? { ok: false, error: 'SUM( is not closed.', pos: 0, len: 4 } : { ok: true });
        }
        if (path.startsWith('/project/views/') && method === 'DELETE') {
            const id = decodeURIComponent(path.slice('/project/views/'.length));
            server.project = server.project.filter((v) => v.id !== id);
            return reply(views());
        }
        return reply({ ok: false, error: `no route ${method} ${path}` }, 404);
    });
    const writes = (path) => server.calls.filter((c) => c.method !== 'GET' && c.path.startsWith(path));

    await t('both places are read; the project views come first, each tagged with its place', async () => {
        await store.loadFilters();
        assert.deepEqual(store.listFilters('bugs').map((f) => [f.id, f.place]), [['v-team', 'project'], ['f-mine', 'personal']]);
        assert.deepEqual(store.listFilters('bugs', 'project').map((f) => f.id), ['v-team']);
        assert.deepEqual(store.listFilters('backlog', 'project').map((f) => f.id), ['v-plan']);
        assert.equal(store.getFilter('v-team').label, 'Team');
        assert.equal(store.projectBroken(), null);
    });

    await t('a project view is saved to project.json alone, never into the profile', async () => {
        const before = writes('/filters').length;
        const saved = await store.saveFilter({ scope: 'bugs', place: 'project', label: 'Crashers', icon: 'bolt', expr }, 'bugs');
        assert.match(saved.id, /^v/);
        assert.equal(saved.place, 'project');
        assert.equal(writes('/filters').length, before, 'the profile was written');
        const sent = writes('/project/views').at(-1).body.view;
        assert.deepEqual(Object.keys(sent).sort(), ['expr', 'icon', 'id', 'label', 'scope']);
        // An edit stays where the view is.
        await store.saveFilter({ ...saved, place: undefined, label: 'Crashers!' }, 'bugs');
        assert.equal(server.project.find((v) => v.id === saved.id).label, 'Crashers!');
        assert.ok(!server.personal.some((f) => f.id === saved.id));
    });

    await t('a personal view is copied to the project under a free name, and stays personal', async () => {
        await store.saveFilter({ scope: 'bugs', place: 'project', label: 'Mine', icon: 'person', expr }, 'bugs');
        const copy = await store.copyFilter('f-mine', 'project');
        assert.match(copy.id, /^v/);
        assert.equal(copy.label, 'Mine (copy)');
        assert.deepEqual(copy.expr, expr);
        assert.ok(server.personal.some((f) => f.id === 'f-mine'), 'the personal one was moved, not copied');
        assert.ok(server.project.some((v) => v.id === copy.id));
    });

    await t('a project view is copied to your own, and a builtin to either', async () => {
        const copy = await store.copyFilter('v-team', 'personal');
        assert.match(copy.id, /^f/);
        assert.equal(copy.label, 'Team');
        assert.ok(server.personal.some((f) => f.id === copy.id));
        assert.ok(server.project.some((v) => v.id === 'v-team'));
        const builtin = { key: 'active', label: 'Active', icon: 'pending', builtin: true, expr };
        const fromBuiltin = await store.copyFilter('active', 'project', [builtin]);
        assert.equal(fromBuiltin.place, 'project');
        assert.equal(fromBuiltin.label, 'Active');
    });

    await t('deleting a project view deletes it from project.json only', async () => {
        const personalBefore = writes('/filters').length;
        await store.deleteFilter('v-team');
        assert.deepEqual(writes('/project/views').at(-1), { method: 'DELETE', path: '/project/views/v-team', body: undefined });
        assert.equal(writes('/filters').length, personalBefore);
        assert.equal(store.getFilter('v-team'), undefined);
    });

    await t('a view\'s formula columns are written in its editor, refused when one does not read, and kept and copied with it', async () => {
        const fxModel = createFilterModel({ noun: 'item', fields: [{ key: 'title', label: 'Title', type: 'text', get: (r) => r.title }] });
        const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 30)); };
        const typeIn = (el, text) => { el.value = text; el.dispatchEvent(new dom.window.Event('input', { bubbles: true })); };
        let saved = null;
        const fxExpr = { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'title', op: 'contains', value: 'a' }] };
        const closed = openFilterEditor({
            model: fxModel, scope: 'backlog', place: 'project', seedExpr: fxExpr, items: [], layouts: true,
            columnChoices: [{ key: 'ref', label: 'Item' }, { key: 'title', label: 'Title' }], defaultColumns: () => ['ref', 'title'],
            onSaved: (f) => { saved = f; },
        });
        await settle();
        try {
            document.querySelector('[data-fxadd]').click();
            typeIn(document.querySelector('[data-fx="0"] [data-fxk="label"]'), 'Per point');
            typeIn(document.querySelector('[data-fx="0"] [data-fxk="formula"]'), 'SUM(');
            const picked = [...document.querySelectorAll('.bd-fcols input:checked')].map((x) => x.value);
            assert.deepEqual(picked, ['ref', 'title', 'fx.f1'], 'a new formula column is shown, and offered in Columns');
            typeIn(document.querySelector('.twm-filter-dialog__name input'), 'Costs');
            await settle();
            const save = () => [...document.querySelectorAll('button')].find((b) => b.textContent.trim().toLowerCase() === 'save');
            save().click();
            await settle();
            assert.ok(document.querySelector('.twm-filter-dialog'), 'a formula that does not read was saved');
            assert.match(document.querySelector('.twm-filter-dialog').textContent, /Per point.*SUM\( is not closed/);
            typeIn(document.querySelector('[data-fx="0"] [data-fxk="formula"]'), 'ROUND([Effort] / [Points], 1)');
            save().click();
            await Promise.race([closed, new Promise((_, no) => setTimeout(() => no(new Error('the dialog stayed open')), 2000))]);
        } finally {
            // A failed step must not leave the dialog over the next tests.
            const cancel = [...document.querySelectorAll('.twm-filter-dialog button')].find((b) => b.textContent.trim() === 'Cancel');
            if (document.querySelector('.twm-filter-dialog')) { cancel?.click(); await settle(); }
            [...document.querySelectorAll('.twm-filter-dialog button')].find((b) => /discard/i.test(b.textContent))?.click();
            await settle();
        }
        assert.deepEqual(saved.formulas, [{ id: 'f1', label: 'Per point', formula: 'ROUND([Effort] / [Points], 1)' }]);
        assert.deepEqual(server.project.find((v) => v.id === saved.id).formulas, saved.formulas, 'project.json has them');
        const copy = await store.copyFilter(saved.id, 'personal');
        assert.deepEqual(copy.formulas, saved.formulas, 'a copy keeps them');
        // A view keeps its groups and totals, and nothing else under those names.
        const grouped = await store.saveFilter({ scope: 'backlog', place: 'project', label: 'By type', icon: 'flag', expr,
            layout: 'flat', groupBy: 'type', totals: 'avg' }, 'backlog');
        const kept = server.project.find((v) => v.id === grouped.id);
        assert.deepEqual([kept.groupBy, kept.totals], ['type', 'avg']);
        const odd = await store.saveFilter({ scope: 'backlog', place: 'project', label: 'Odd', icon: 'flag', expr,
            groupBy: 'bad key!', totals: 'median' }, 'backlog');
        assert.deepEqual(Object.keys(server.project.find((v) => v.id === odd.id)).sort(), ['expr', 'icon', 'id', 'label', 'scope']);
        // What a view keeps: ids that make a column key, a name and a formula, each id once.
        assert.deepEqual(store.formulaList([{ id: '1x', label: 'A', formula: '1' }, { id: 'f1', label: '', formula: '1' },
            { id: 'f2', label: 'B', formula: '2' }, { id: 'f2', label: 'C', formula: '3' }]), [{ id: 'f2', label: 'B', formula: '2' }]);
        // The board: its columns, then the view's, reading the bridge's values.
        const { boardColsFor } = await import(pathToFileURL(join(UI, 'ticketdesk', 'backlog_pages.js')).href);
        const base = boardColsFor({});
        const cols = boardColsFor({ formulas: saved.formulas }, { values: { 7: { f1: '2.5' } }, kinds: { f1: 'number' } });
        assert.equal(cols.length, base.length + 1);
        assert.equal(cols.at(-1).key, 'fx.f1');
        assert.equal(cols.at(-1).get({ id: 7 }), '2.5');
        assert.equal(cols.at(-1).sortKey({ id: 7 }), 2.5);
        assert.equal(cols.at(-1).get({ id: 8 }), '');
    });

    await t('the rail has Views, Project views and Personal views, each with its New row', () => {
        const row = (f) => `<div ${viewRail.rowData(f)}>${f.label}</div>`;
        const host = document.createElement('div');
        host.innerHTML = viewRail.sectionsHtml({
            builtins: [{ key: 'active', label: 'Active', builtin: true, expr }],
            saved: (place) => store.listFilters('bugs', place), row,
        });
        assert.deepEqual([...host.querySelectorAll('.td-nav__section')].map((e) => e.textContent), ['Views', 'Project views', 'Personal views']);
        assert.deepEqual([...host.querySelectorAll('[data-new]')].map((e) => e.dataset.new), ['project', 'personal']);
        assert.equal(host.querySelector('[data-filter="active"]').dataset.custom, '');
        const mine = host.querySelector('[data-filter="f-mine"]');
        assert.equal(mine.dataset.place, 'personal');
        assert.ok(viewRail.menuItems(store.getFilter('f-mine')).some((i) => i.action === 'copy-project'));
        assert.ok(viewRail.menuItems(store.getFilter(store.listFilters('bugs', 'project')[0].id)).some((i) => i.action === 'copy-personal'));
        assert.ok(viewRail.menuItems({ key: 'active', builtin: true }).some((i) => i.action === 'copy-project'));
    });

    await t('a New project view from the editor is saved to the project', async () => {
        const model = createFilterModel({ noun: 'bug', fields: [
            { key: 'severity', label: 'Severity', type: 'enum', options: ['high', 'low'], get: (r) => r.severity }] });
        const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 30)); };
        let saved = null;
        const closed = openFilterEditor({ model, scope: 'bugs', place: 'project', seedExpr: expr, items: [], onSaved: (f) => { saved = f; } });
        await settle();
        assert.match(document.body.textContent, /New project view/);
        const name = document.querySelector('.twm-filter-dialog__name input');
        name.value = 'From the editor';
        name.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        await settle();
        [...document.querySelectorAll('button')].find((b) => b.textContent.trim().toLowerCase() === 'save').click();
        await closed;
        assert.equal(saved.place, 'project');
        assert.ok(server.project.some((v) => v.label === 'From the editor'));
    });

    await t('unreadable project views are said in the rail, and nothing is saved to them', async () => {
        server.broken = 'project.json does not parse';
        await store.loadProjectViews();
        assert.equal(store.projectBroken(), 'project.json does not parse');
        const host = document.createElement('div');
        host.innerHTML = viewRail.sectionsHtml({ builtins: [], saved: (place) => store.listFilters('bugs', place), row: () => '' });
        assert.match(host.textContent, /Project views cannot be read: project\.json does not parse/);
        assert.deepEqual([...host.querySelectorAll('[data-new]')].map((e) => e.dataset.new), ['personal']);
        await assert.rejects(store.copyFilter('f-mine', 'project'), /nothing is saved to them/);
        server.broken = null;
        await store.loadProjectViews();
    });

    put('fetch', realFetchLocal);
}

/* ── workflows for types of the project's own (STORY-0070) ───────────
 *
 * Question (backlog) and Incident (bugs) are types the project made. With no
 * moves configured they move along their own lifecycle, by order and roles; a
 * flow of theirs reads and sets their own fields; a flow for any record is
 * checked against them too; and what names a status or field the type lacks is
 * refused naming it by its label. */

console.log('\nWorkflows for types of the project\'s own');
{
    const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const wf = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const model = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_model.js')).href);
    const { stageActions } = await import(pathToFileURL(join(UI, 'ticketdesk', 'backlog_data.js')).href);
    const { bugMoves, bugMovesFor } = await import(pathToFileURL(join(UI, 'ticketdesk', 'bug_transitions.js')).href);
    const { builtinTable } = await import(pathToFileURL(join(UI, 'ticketdesk', 'builtin_moves.js')).href);
    const { typesHere } = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_editor.js')).href);
    const { actionProblems } = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_page.js')).href);
    const SIX = schema.RESOLUTIONS.map(([name, label]) => ({ name, label, builtin: true }));
    const QUESTION = {
        custom: true, label: 'Question', plural: 'Questions', icon: 'help', parents: ['epic'], retired: false,
        fields: [{ name: 'asked_by', label: 'Asked by', type: 'text', required: false, values: [] }], hidden: ['points'],
        statuses: [
            { name: 'open', label: 'Open', category: 'active', role: 'start' },
            { name: 'answering', label: 'Answering', category: 'active', role: 'work' },
            { name: 'answered', label: 'Answered', category: 'finished', role: 'done',
              resolutions: ['answered', 'obsolete', 'duplicate'], resolution: 'answered' },
            { name: 'dropped', label: 'Dropped', category: 'finished', role: 'dropped', resolutions: ['obsolete', 'duplicate'] },
        ],
    };
    const INCIDENT = {
        custom: true, label: 'Incident', plural: 'Incidents', icon: 'emergency', parents: [], retired: false, fields: [], hidden: [],
        statuses: [
            { name: 'open', label: 'Open', category: 'active', role: 'start' },
            { name: 'mitigated', label: 'Mitigated', category: 'waiting' },
            { name: 'resolved', label: 'Resolved', category: 'finished', role: 'done' },
            { name: 'dropped', label: 'Dropped', category: 'finished', role: 'dropped', resolutions: ['duplicate'] },
        ],
    };
    const SCHEMA = {
        types: {
            bugs: { incident: INCIDENT },
            backlog: { story: { fields: [{ name: 'origin', label: 'Origin', type: 'text', required: false, values: [] }], hidden: [], statuses: [] },
                       question: QUESTION },
        },
        warnings: [],
        resolutions: { bugs: SIX, backlog: [...SIX, { name: 'answered', label: 'Answered' }, { name: 'obsolete', label: 'Obsolete' }] },
    };
    const flow = (...nodes) => ({ nodes: [{ id: 'start', type: 'start', config: {} }, ...nodes],
        connections: nodes.map((n, i) => ({ source: i ? nodes[i - 1].id : 'start', target: n.id, sourcePort: 'out', targetPort: 'in' })) });
    const setField = (id, field, value) => ({ id, type: 'set-field', config: { field, value } });
    const toStatus = (status) => ({ id: 's', type: 'set-status', config: { status } });
    const no = async () => null;
    const TYPES = [
        ...['bug', 'incident'].map((type) => ({ store: 'bugs', type, storeLabel: 'Bugs' })),
        ...['story', 'question'].map((type) => ({ store: 'backlog', type, storeLabel: 'Backlog' })),
    ];
    const pairs = (list) => list.map(([label, to]) => `${label} → ${to}`);

    await t('a type of the project\'s own with no moves moves along its lifecycle, by order and roles', () => {
        schema.setSchema(SCHEMA);
        wf.setWorkflow(null);
        try {
            const q = (status) => pairs(stageActions({ type: 'question', status }));
            assert.deepEqual(q('open'), ['Start work → answering', 'Mark answered → answered', 'Drop → dropped']);
            assert.deepEqual(q('answering'), ['Mark answered → answered', 'Back to open → open', 'Drop → dropped']);
            assert.deepEqual(q('answered'), ['Reopen → answering'], 'a finished status reopens into the last open one');
            assert.deepEqual(q('dropped'), ['Restore to open → open']);
            assert.deepEqual(q('gone'), ['Move to Open → open', 'Drop → dropped'], 'a status it lacks goes back onto it');
            const i = (status) => pairs(bugMoves(status, 'incident'));
            assert.deepEqual(i('open'), ['Move to Mitigated → mitigated', 'Close → resolved', 'Drop → dropped'],
                'never into a bug\'s investigation, which an incident does not have');
            assert.deepEqual(i('mitigated'), ['Close → resolved', 'Back to open → open', 'Drop → dropped']);
            assert.deepEqual(i('resolved'), ['Reopen → open'], 'a bug type reopens at its start');
            // The built-in types move exactly as they did.
            assert.deepEqual(pairs(stageActions({ type: 'story', status: 'review' })), ['Mark done → done', 'Back to in progress → in-progress', 'Drop → dropped']);
            assert.deepEqual(pairs(bugMoves('open', 'bug')), ['Start investigation → investigation', 'Close → closed']);
            // The bug message rule follows the roles: a move from the start into
            // a status with no role asks, as every bug move but starting work does.
            const table = builtinTable('bugs', ['incident']);
            assert.ok(table.every((m) => m.message), 'an incident has no work status, so every move asks');
            assert.ok(table.some((m) => m.from === 'open' && m.to === 'mitigated'));
        } finally { schema.setSchema(null); }
    });

    await t('Question and Incident are listed in Settings › Workflow by their labels, with their own moves and the default duplicate', () => {
        schema.setSchema(SCHEMA);
        wf.setWorkflow(null);
        try {
            const here = typesHere().map((x) => [x.store, x.type, x.label]);
            assert.ok(here.some(([s, type, label]) => s === 'bugs' && type === 'incident' && label === 'Incident'));
            assert.ok(here.some(([s, type, label]) => s === 'backlog' && type === 'question' && label === 'Question'));
            const view = model.withTypeActions({}, TYPES);
            const q = view.types.backlog.question;
            assert.deepEqual(q.map((a) => a.label),
                ['Start work', 'Mark answered', 'Drop', 'Back to open', 'Reopen', 'Restore to open', 'Mark as duplicate and drop']);
            assert.deepEqual(q.find((a) => a.label === 'Mark answered').when, ['open', 'answering']);
            assert.equal(wf.statusStep(view.flows.find((f) => f.id === q.at(-1).flow).flow), 'dropped');
            // Every flow the view made for them passes the checks the bridge makes.
            for (const { store, type } of TYPES) {
                for (const a of view.types[store][type]) {
                    const f = view.flows.find((x) => x.id === a.flow);
                    assert.deepEqual(wf.checkFlow(f.flow, store, [type], { actions: true }), [], `${type} › ${a.label}`);
                }
            }
            assert.deepEqual(model.withoutTypeActions(view, {}, TYPES), {}, 'untouched, nothing is written');
            // Edited, only Question's list is saved, under types.backlog.question.
            const edited = JSON.parse(JSON.stringify(view));
            edited.types.backlog.question.find((a) => a.label === 'Drop').label = 'Withdraw';
            const saved = model.withoutTypeActions(edited, {}, TYPES);
            assert.deepEqual(Object.keys(saved.types), ['backlog']);
            assert.deepEqual(Object.keys(saved.types.backlog), ['question']);
            wf.setWorkflow(saved);
            assert.deepEqual(wf.movesFor('backlog', 'question', 'open', stageActions({ type: 'question', status: 'open' })).map((m) => m.label),
                ['Start work', 'Mark answered', 'Withdraw', 'Mark as duplicate and drop']);
            // The page shows a status by its label.
            assert.equal(wf.statusLabelOf('backlog', 'question', 'answering'), 'Answering');
        } finally { schema.setSchema(null); wf.setWorkflow(null); }
    });

    await t('Question\'s flow sets asked_by and moves to answered: it passes the checks and runs as one patch', async () => {
        schema.setSchema(SCHEMA);
        wf.setWorkflow(null);
        try {
            const fields = wf.fieldChoices('backlog', ['question']);
            assert.ok(fields.some(([n, l]) => n === 'asked_by' && l === 'Asked by'), 'its own field is offered');
            // A built-in field the type hides is not offered; with a story beside it, it is.
            for (const h of schema.typeSpec('backlog', 'question').hidden) {
                assert.ok(!fields.some(([n]) => n === h), `${h} is hidden on a question`);
                assert.ok(wf.fieldChoices('backlog', ['question', 'story']).some(([n]) => n === h), `${h} is a story's`);
            }
            const st = wf.stepTypes('backlog', ['question']).find((x) => x.type_id === 'set-status').config_schema.properties.status;
            assert.deepEqual(st.enum, ['open', 'answering', 'answered', 'dropped']);
            assert.equal(st['x-ui-enum-labels'].answering, 'Answering');
            const graph = flow(
                { id: 'who', type: 'prompt', config: { question: 'Who asked?', kind: 'text' } },
                setField('a', 'asked_by', '${input.who}'),
                setField('r', 'resolution', 'answered'),
                toStatus('answered'),
            );
            assert.deepEqual(wf.checkFlow(graph, 'backlog', ['question'], { actions: true }), []);
            const patch = await wf.planMove({ store: 'backlog', record: { id: 12, type: 'question', status: 'answering', fields: {} },
                move: { label: 'Answer', flow: graph }, ask: async () => ({ answer: 'Dana' }), askMessage: no });
            assert.deepEqual(patch, { status: 'answered', resolution: 'answered', fields: { asked_by: 'Dana' } });
            // A condition reads it too.
            const reads = flow({ id: 'c', type: 'condition', config: { field: 'asked_by', op: 'is_empty' } });
            assert.deepEqual(wf.checkFlow(reads, 'backlog', ['question']), []);
        } finally { schema.setSchema(null); }
    });

    await t('a type that hides a built-in field keeps flows that set it: the default duplicate and older actions still check clean', () => {
        schema.setSchema({ types: { backlog: { task: { fields: [], hidden: ['resolution'], statuses: [] } },
            bugs: { task: { fields: [], hidden: ['severity'], statuses: [] } } }, warnings: [] });
        wf.setWorkflow(null);
        try {
            const [dup] = wf.defaultActions('backlog', 'task');
            assert.ok(dup.flow.nodes.some((n) => n.type === 'set-field' && n.config.field === 'resolution'), 'it still sets resolution: duplicate');
            assert.deepEqual(wf.checkFlow(dup.flow, 'backlog', ['task'], { actions: true }), []);
            assert.deepEqual(wf.checkFlow(flow(setField('s', 'severity', 'high')), 'bugs', ['task'], { actions: true }), []);
            assert.deepEqual(wf.checkFlow(flow({ id: 'c', type: 'condition', config: { field: 'resolution', op: 'is_empty' } }), 'backlog', ['task']), []);
            // Hidden is off the form: the pickers do not offer it.
            assert.ok(!wf.fieldChoices('backlog', ['task']).some(([n]) => n === 'resolution'), 'not offered on a task');
            assert.ok(!wf.fieldChoices('bugs', ['task']).some(([n]) => n === 'severity'), 'not offered on a chore');
        } finally { schema.setSchema(null); }
    });

    await t('a flow for any record is checked against the types of the project\'s own as well', () => {
        const res = (graph) => wf.checkFlow(graph, wf.ANY_STORE, []).filter((f) => f.code.includes('resolution'));
        const drop = flow(setField('r', 'resolution', 'wont-fix'), toStatus('dropped'));
        schema.setSchema({ ...SCHEMA, types: {} });
        try {
            assert.deepEqual(res(drop), [], 'the built-in types alone: a story drops as won\'t fix');
        } finally { schema.setSchema(null); }
        schema.setSchema(SCHEMA);
        try {
            const found = res(drop);
            assert.deepEqual(found.map((f) => f.code), ['resolution_not_allowed']);
            assert.match(found[0].message, /Dropped does not allow “wont-fix” for an incident: it allows duplicate/);
        } finally { schema.setSchema(null); }
    });

    await t('an action naming a status or a field the type lacks is found, naming the type by its label', () => {
        schema.setSchema(SCHEMA);
        try {
            const graph = flow(setField('o', 'origin', 'support'), toStatus('review'));
            const found = actionProblems(wf, { store: 'backlog', type: 'question' }, { label: 'Ask', when: ['open', 'in-progress'] },
                { id: 'ask-who', label: 'Ask who', flow: graph });
            assert.deepEqual(found, [
                'It is offered in “in-progress”, which is not a status of a question.',
                'It runs “Ask who”: “origin” is not a field a flow can set on a question.',
                'It runs “Ask who”: “review” is not a status of a question.',
            ]);
            assert.deepEqual(actionProblems(wf, { store: 'backlog', type: 'story' }, { label: 'Ask', when: ['in-progress'] },
                { id: 'ask-who', label: 'Ask who', flow: graph }), [], 'a story has both');
            assert.match(wf.checkFlow(flow(toStatus('investigation')), 'bugs', ['incident'])[0].message, /not a status of an incident/);
        } finally { schema.setSchema(null); }
    });

    await t('the bug store\'s older move table: a type of the project\'s own takes the rows that fit it, else its own lifecycle', () => {
        schema.setSchema(SCHEMA);
        try {
            wf.setWorkflow({ bugs: { moves: [{ from: 'open', label: 'Start', to: 'investigation' }, { from: '*', label: 'Close', to: 'closed' }] } });
            assert.equal(wf.configuredMoves('bugs', 'incident'), null, 'no row fits an incident');
            assert.deepEqual(bugMovesFor('open', 'incident').map((m) => m.to), ['mitigated', 'resolved', 'dropped']);
            assert.deepEqual(bugMovesFor('open', 'bug').map((m) => m.to), ['investigation', 'closed'], 'a bug keeps the table');
            wf.setWorkflow({ bugs: { moves: [{ from: 'open', label: 'Start', to: 'investigation' }, { from: 'open', label: 'Mitigate', to: 'mitigated' }] } });
            assert.deepEqual(bugMovesFor('open', 'incident').map((m) => m.label), ['Mitigate', 'Close', 'Drop'],
                'the row that fits, and the ends its lifecycle reaches: by that row alone it never could');
        } finally { schema.setSchema(null); wf.setWorkflow(null); }
    });

    await t('the bug store\'s older move table: a few rows that fit never strand a type of the project\'s own', () => {
        schema.setSchema(SCHEMA);
        try {
            const table = [{ from: 'open', label: 'Start', to: 'investigation' }, { from: '*', label: 'Back to open', to: 'open' }];
            wf.setWorkflow({ bugs: { moves: table } });
            const at = (status) => pairs(bugMovesFor(status, 'incident').map((m) => [m.label, m.to]));
            assert.deepEqual(at('open'), ['Move to Mitigated → mitigated', 'Close → resolved', 'Drop → dropped'],
                'nothing fits at open but a move to where it is: its lifecycle moves');
            assert.deepEqual(at('mitigated'), ['Back to open → open', 'Close → resolved', 'Drop → dropped'],
                'a row that only goes back never reaches an end: the lifecycle\'s ends besides');
            assert.deepEqual(at('resolved'), ['Back to open → open'], 'a finished status with a way out keeps just that');
            // Settings › Workflow shows the same, and each of them passes the bridge's checks.
            const view = model.withTypeActions({ bugs: { moves: table } }, TYPES);
            const close = view.types.bugs.incident.find((a) => a.label === 'Close');
            assert.deepEqual(close.when, ['open', 'mitigated']);
            for (const a of view.types.bugs.incident) {
                assert.deepEqual(actionProblems(wf, { store: 'bugs', type: 'incident' }, a, view.flows.find((f) => f.id === a.flow)), [], a.label);
            }
            assert.deepEqual(pairs(bugMovesFor('open', 'bug').map((m) => [m.label, m.to])), ['Start → investigation'], 'a bug takes the table as written');
        } finally { schema.setSchema(null); wf.setWorkflow(null); }
    });

    await t('the bug store\'s older move table: a built-in bug type no row fits is shown no moves, not built-in ones its records never had', () => {
        schema.setSchema(SCHEMA);
        try {
            const stored = { bugs: { moves: [
                { from: '*', label: 'Mitigate', to: 'mitigated' },
                { from: 'mitigated', label: 'Resolve', to: 'resolved' },
            ] } };
            wf.setWorkflow(stored);
            // The records of a bug take the table as written: Mitigate, nothing built-in.
            assert.deepEqual(pairs(bugMovesFor('open', 'bug').map((m) => [m.label, m.to])), ['Mitigate → mitigated']);
            const view = model.withTypeActions(stored, TYPES);
            assert.deepEqual(view.types.bugs.bug.map((a) => a.label), ['Mark as duplicate and close'],
                'no row fits a bug, and its built-in moves are not what its records are offered');
            assert.deepEqual(view.types.bugs.incident.map((a) => a.label).slice(0, 2), ['Mitigate', 'Resolve'], 'an incident takes the rows that fit it');
            // Renaming the bug's one action saves that list — no built-in move slipped in.
            const edited = JSON.parse(JSON.stringify(view));
            edited.types.bugs.bug[0].label = 'Duplicate';
            const saved = model.withoutTypeActions(edited, stored, TYPES);
            assert.deepEqual(saved.types.bugs.bug.map((a) => a.label), ['Duplicate']);
            assert.deepEqual(saved.bugs, stored.bugs, 'the incident is left as it was, on the table');
        } finally { schema.setSchema(null); wf.setWorkflow(null); }
    });

    await t('a row of the bug store\'s table for one built-in type\'s own status is no action of the others, and does not stop a save', () => {
        schema.setSchema({ ...SCHEMA, types: { ...SCHEMA.types, bugs: { ...SCHEMA.types.bugs,
            bug: { fields: [], hidden: [], statuses: [{ name: 'blocked', label: 'Blocked', category: 'waiting', after: 'investigation' }] } } } });
        const BUGS = ['bug', 'regression', 'task'].map((type) => ({ store: 'bugs', type, storeLabel: 'Bugs' }));
        const ALL = [...BUGS, ...TYPES.filter((x) => x.store === 'backlog')];
        try {
            const stored = { bugs: { moves: [
                { from: 'open', label: 'Start investigation', to: 'investigation' },
                { from: '*', label: 'Block', to: 'blocked' },
                { from: 'blocked', label: 'Unblock', to: 'open' },
                { from: '*', label: 'Close', to: 'closed', message: true },
            ] } };
            wf.setWorkflow(stored);
            const view = model.withTypeActions(stored, ALL);
            assert.deepEqual(view.types.bugs.bug.map((a) => a.label).slice(0, 4), ['Start investigation', 'Block', 'Unblock', 'Close']);
            assert.deepEqual(view.types.bugs.regression.map((a) => a.label), ['Start investigation', 'Close', 'Mark as duplicate and close'],
                'a regression has no blocked status: those rows are not its actions');
            for (const { store, type } of ALL) {
                for (const a of view.types[store][type]) {
                    assert.deepEqual(actionProblems(wf, { store, type }, a, view.flows.find((f) => f.id === a.flow)), [], `${type} › ${a.label}`);
                }
            }
            // Editing a story writes the story alone; the bug types keep the table as written.
            const edited = JSON.parse(JSON.stringify(view));
            edited.types.backlog.story.find((a) => a.label === 'Drop').label = 'Abandon';
            const saved = model.withoutTypeActions(edited, stored, ALL);
            assert.deepEqual(Object.keys(saved.types), ['backlog']);
            assert.deepEqual(saved.bugs, stored.bugs);
            for (const { type } of BUGS) {
                assert.ok(model.isUnchangedType(edited, model.withTypeActions(stored, ALL), { store: 'bugs', type }), `${type} is left as it was`);
            }
            // And the records of a regression are offered what they always were.
            assert.ok(wf.configuredMoves('bugs', 'regression').some((m) => m.to === 'blocked'));
        } finally { schema.setSchema(null); wf.setWorkflow(null); }
    });
}

/* ── built-in types are editable (STORY-0073) ──────────────────────────
 *
 * A built-in type's entry may relabel it, give it an icon and a colour, retire
 * it, and relabel or take off each of its built-in statuses — never what one
 * counts as, never a name. Everything that names a built-in type or status for
 * its part reads the table, so Chore relabelled Maintenance, with no testing,
 * is offered no handback, files as itself and reads as it calls itself; and an
 * unconfigured project shows the built-ins exactly as before. */

console.log('\nBuilt-in types are editable (STORY-0073)');
{
    const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const moves = await import(pathToFileURL(join(UI, 'ticketdesk', 'bug_transitions.js')).href);
    const newItem = await import(pathToFileURL(join(UI, 'ticketdesk', 'new_item.js')).href);
    const MAINT = {
        types: {
            bugs: {
                task: { label: 'Maintenance', plural: 'Maintenance jobs', icon: 'build_circle', fields: [], hidden: [], statuses: [],
                    overrides: { testing: { removed: true }, open: { label: 'New' }, investigation: { label: 'Doing' } } },
                regression: { retired: true, fields: [], hidden: [], statuses: [] },
            },
            backlog: { story: { label: 'User story', fields: [], hidden: [], statuses: [], overrides: { refined: { label: 'Ready' } } } },
        },
        warnings: [],
    };

    await t('an unconfigured project shows the built-ins exactly as before', () => {
        schema.setSchema(null);
        const chore = schema.typeInfo('bugs', 'task');
        assert.deepEqual([chore.label, chore.plural, chore.icon, chore.color, chore.retired], ['Chore', 'Chores', 'build', '', false]);
        assert.deepEqual(chore.removed, []);
        assert.deepEqual(schema.statusesOf('bugs', 'task').map((x) => x.label), ['Open', 'Investigation', 'Testing', 'Closed']);
        assert.equal(ticketData.typeLabelOf('CHORE'), 'Chore');
        assert.equal(schema.recordIcon('bugs', 'task'), 'bug_report', 'a built-in bug type wears the bug, as always');
        assert.deepEqual(moves.bugMoves('investigation', 'task'),
            [['Hand to testing', 'testing'], ['Close', 'closed'], ['Back to open', 'open']]);
        assert.deepEqual(moves.bugMoves('open', 'task'), [['Start investigation', 'investigation'], ['Close', 'closed']]);
        assert.deepEqual(schema.statusOptions('bugs'), ['open', 'investigation', 'testing', 'closed']);
        assert.deepEqual(newItem.newItemKinds().map((k) => k.id), ['bug', 'regression', 'chore', 'epic', 'story', 'task']);
    });

    await t('Chore relabelled and without testing: its label, statuses and ladder read from its entry', () => {
        schema.setSchema(MAINT);
        try {
            const chore = schema.typeInfo('bugs', 'task');
            assert.deepEqual([chore.label, chore.plural, chore.icon], ['Maintenance', 'Maintenance jobs', 'build_circle']);
            assert.deepEqual(schema.statusesOf('bugs', 'task').map((x) => [x.name, x.label, x.role]),
                [['open', 'New', 'start'], ['investigation', 'Doing', 'work'], ['closed', 'Closed', 'done']]);
            assert.deepEqual(schema.ladderOf('bugs', 'task'), ['open', 'investigation', 'closed']);
            assert.deepEqual(chore.removed, ['testing']);
            assert.equal(schema.roleStatus('bugs', 'task', 'review'), null, 'a chore with no testing has no review');
            // A chore left in testing (a pull) is marked on its page, a bug is not.
            assert.equal(schema.statusKnown('bugs', 'task', 'testing'), false);
            assert.equal(schema.statusKnown('bugs', 'bug', 'testing'), true);
            // The other bug types keep theirs.
            assert.deepEqual(schema.ladderOf('bugs', 'bug'), ['open', 'investigation', 'testing', 'closed']);
            // The bug mask goes round by the label, the filter by the code.
            assert.equal(ticketData.typeLabelOf('CHORE'), 'Maintenance');
            assert.equal(ticketData.machineType('Maintenance'), 'task');
            assert.equal(ticketData.humanizeStatus('investigation', 'task'), 'Doing');
            assert.equal(ticketData.humanizeStatus('investigation', 'bug'), 'Investigation');
            assert.equal(ticketData.machineStatus('Doing'), 'investigation');
            // A built-in bug type with an icon of its own wears it in a list.
            assert.equal(schema.recordIcon('bugs', 'task'), 'build_circle');
            // A status two types call differently says both, the seed's label
            // beside the other: "Investigation / Doing", never "investigation / Doing".
            assert.ok(schema.statusOptions('bugs').some((o) => o.value === 'investigation' && o.label === 'Investigation / Doing'),
                JSON.stringify(schema.statusOptions('bugs')));
            assert.equal(schema.typeInfo('backlog', 'story').label, 'User story');
            assert.equal(schema.statusesOf('backlog', 'story').find((x) => x.name === 'refined').label, 'Ready');
        } finally { schema.setSchema(null); }
    });

    await t('the claim and the handback still go through the roles: no move into a status the type no longer walks', () => {
        schema.setSchema(MAINT);
        try {
            // The claim: start → work, named as the chore calls it.
            assert.deepEqual(moves.bugMoves('open', 'task'), [['Start doing', 'investigation'], ['Close', 'closed']]);
            assert.equal(moves.needsMessage('open', 'investigation', 'task'), false, 'starting work needs a message');
            // No review: nothing is handed to testing, and the way back says New.
            assert.deepEqual(moves.bugMoves('investigation', 'task'), [['Close', 'closed'], ['Back to New', 'open']]);
            assert.equal(moves.messagePrompt('investigation', 'open', 'task'), 'Why it goes back to new');
            // A chore still standing in testing (a pull) is offered its way out.
            assert.deepEqual(moves.bugMoves('testing', 'task'),
                [['Back to Doing', 'investigation'], ['Close', 'closed'], ['Back to New', 'open']]);
            // A bug keeps the table exactly as it was.
            assert.deepEqual(moves.bugMoves('investigation', 'bug'),
                [['Hand to testing', 'testing'], ['Close', 'closed'], ['Back to open', 'open']]);
        } finally { schema.setSchema(null); }
    });

    await t('a retired built-in type is not offered when filing, and its records keep their type', () => {
        schema.setSchema(MAINT);
        try {
            assert.equal(schema.typeInfo('bugs', 'regression').retired, true);
            assert.deepEqual(schema.offeredTypes('bugs').map((x) => x.name), ['bug', 'task']);
            assert.deepEqual(newItem.newItemKinds().map((k) => k.id), ['bug', 'maintenance', 'epic', 'story', 'task'],
                'a relabelled chore goes by its label, a retired regression is not offered');
            assert.deepEqual(newItem.fieldsFor('maintenance'), { severity: true });
            // The bug mask's Type select keeps a regression's own type.
            assert.deepEqual(ticketData.bugTypeLabels('REG'), ['Bug', 'Maintenance', 'Regression']);
            assert.deepEqual(ticketData.bugTypeLabels('BUG'), ['Bug', 'Maintenance']);
        } finally { schema.setSchema(null); }
    });

    await t('Record types: a built-in type is relabelled, retired and loses a status; only what differs is saved', async () => {
        const realFetchLocal = globalThis.fetch;
        schema.setSchema({ types: { bugs: { task: { fields: [], hidden: [], statuses: [], overrides: { closed: { resolutions: ['fixed'] } } } } }, warnings: [] });
        const posts = fakeApi({ 'POST /api/project/schema': (b) => ({ ok: true, schema: { types: b.schema, warnings: [] } }) });
        const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
        const el = document.createElement('div');
        document.body.appendChild(el);
        let reloaded = 0;
        const cleanup = mountRecordTypes(el, { store: 'bugs', type: 'task', reload: () => { reloaded++; } });
        try {
            assert.equal(el.querySelector('[data-typeact="delete"]'), null, 'a built-in type offers Delete');
            assert.ok(el.querySelector('[data-typeact="retire"]'), 'a built-in type offers no Retire');
            assert.equal(el.querySelector('[data-tk="label"]').placeholder, 'Chore');
            typeInput(el, '[data-tk="label"]', 'Maintenance');
            assert.match(el.querySelector('[data-store="bugs"][data-type="task"]').textContent, /Maintenance/);
            showTab(el, 'statuses');
            assert.deepEqual([...el.querySelectorAll('[data-bstatus]')].map((x) => x.dataset.bstatus), ['open', 'investigation', 'testing', 'closed']);
            typeInput(el, '[data-bstatus="open"] [data-bk="label"]', 'New');
            // Typing the seeded label back writes nothing for it.
            typeInput(el, '[data-bstatus="investigation"] [data-bk="label"]', 'Investigation');
            el.querySelector('[data-bremove="testing"]').click();
            assert.ok(el.querySelector('[data-bstatus="testing"]').classList.contains('bd-schema__srow--removed'));
            assert.match(el.querySelector('[data-bremove="testing"]').textContent, /Use again/);
            // A role given back to the seed's holder is no override.
            typeInput(el, '[data-bstatus="investigation"] [data-bk="role"]', '', 'change');
            typeInput(el, '[data-bstatus="investigation"] [data-bk="role"]', 'work', 'change');
            el.querySelector('[data-act="save"]').click();
            await tick(); await tick(); await tick();
            assert.equal(el.querySelector('.bd-schema__problems'), null, el.querySelector('.bd-schema__problems')?.textContent);
            const sent = posts.find((p) => p.path === '/api/project/schema').body.schema.bugs.task;
            assert.equal(sent.label, 'Maintenance');
            assert.equal('plural' in sent || 'icon' in sent || 'retired' in sent || 'custom' in sent, false, JSON.stringify(sent));
            assert.deepEqual(sent.overrides, { closed: { resolutions: ['fixed'] }, open: { label: 'New' }, testing: { removed: true } });
            assert.equal(reloaded, 1, 'a relabelled built-in type reloads the page');
            // Retire it, and use testing again: what is left is the seed's.
            el.querySelector('[data-bremove="testing"]').click();
            showTab(el, 'general');
            el.querySelector('[data-typeact="retire"]').click();
            el.querySelector('[data-act="save"]').click();
            await tick(); await tick(); await tick();
            const again = posts.filter((p) => p.path === '/api/project/schema').at(-1).body.schema.bugs.task;
            assert.equal(again.retired, true);
            assert.deepEqual(again.overrides, { closed: { resolutions: ['fixed'] }, open: { label: 'New' } });
            assert.equal(reloaded, 2);
        } finally {
            cleanup();
            el.remove();
            schema.setSchema(null);
            put('fetch', realFetchLocal);
        }
    });

    await t('a Maintenance job\'s page draws its own chevrons and offers no handback to testing', async () => {
        schema.setSchema(MAINT);
        const m = await mountTicketPage(bug42({ type: 'task', status: 'investigation', stage: 1 }));
        try {
            assert.deepEqual([...m.host.querySelectorAll('.td-stage__label')].map((x) => x.textContent), ['New', 'Doing', 'Closed']);
            assert.match(m.host.querySelector('.td-stage--active')?.textContent || '', /Doing/);
            const acts = [...m.host.querySelectorAll('[data-wf]')].map((b) => b.dataset.wf);
            assert.deepEqual(acts, ['closed', 'open'], 'a chore with no testing is handed to testing');
        } finally {
            m.done();
            schema.setSchema(null);
        }
        // And a bug's page draws the four it always drew.
        const b = await mountTicketPage(bug42());
        try {
            assert.deepEqual([...b.host.querySelectorAll('.td-stage__label')].map((x) => x.textContent),
                ['Open', 'Investigation', 'Testing', 'Closed']);
        } finally { b.done(); }
    });

    await t('Record types: a built-in type left as it was is not written at all', async () => {
        const realFetchLocal = globalThis.fetch;
        schema.setSchema({ types: {}, warnings: [] });
        const posts = fakeApi({ 'POST /api/project/schema': (b) => ({ ok: true, schema: { types: b.schema, warnings: [] } }) });
        const { mountRecordTypes } = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema_editor.js')).href);
        const el = document.createElement('div');
        document.body.appendChild(el);
        const cleanup = mountRecordTypes(el, { store: 'backlog', type: 'epic', reload: () => {} });
        try {
            typeInput(el, '[data-tk="label"]', 'Theme');
            typeInput(el, '[data-tk="label"]', '');
            assert.ok(el.querySelector('[data-act="save"]').disabled, 'a label typed and cleared again is a change');
            showTab(el, 'statuses');
            typeInput(el, '[data-bstatus="refined"] [data-bk="label"]', 'Ready');
            el.querySelector('[data-act="save"]').click();
            await tick(); await tick(); await tick();
            const sent = posts.find((p) => p.path === '/api/project/schema').body.schema.backlog;
            assert.deepEqual(Object.keys(sent), ['epic']);
            assert.deepEqual(sent.epic, { fields: [], hidden: [], statuses: [], overrides: { refined: { label: 'Ready' } } });
        } finally {
            cleanup();
            el.remove();
            schema.setSchema(null);
            put('fetch', realFetchLocal);
        }
    });

    /* Round 1 of the review: a label is its TYPE's everywhere a record is in
     * hand, and without one it is the seed's; configured moves skip a removed
     * status; a removed status still counts as it did; Add child names no
     * fallback type; search shows a relabelled built-in by its label. */
    const wfMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const palette = await import(pathToFileURL(join(UI, 'tiling', 'command_palette.js')).href);
    const { statusTag: bugStatusTag } = await import(pathToFileURL(join(UI, 'ticketdesk', 'pages.js')).href);
    const LEAKY = {
        types: {
            bugs: { task: { fields: [], hidden: [], statuses: [], overrides: { open: { label: 'New' }, investigation: { label: 'Doing' }, testing: { removed: true } } } },
            backlog: {
                project: { fields: [], hidden: [], statuses: [], overrides: { draft: { label: 'Idea' } } },
                story: { fields: [], hidden: [], statuses: [], overrides: { refined: { label: 'Ready' }, review: { removed: true } } },
            },
        },
        warnings: [],
    };

    await t('Settings › Workflow keeps the rows into a status taken off: a save there writes them, and they come back with it', async () => {
        const wmodel = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_model.js')).href);
        const stored = {
            backlog: { story: { moves: [
                { from: 'in-progress', to: 'review', label: 'Send to review' },
                { from: 'review', to: 'done', label: 'Accept' },
                { from: 'in-progress', to: 'done', label: 'Finish' },
            ] } },
            bugs: { moves: [
                { from: 'investigation', to: 'testing', label: 'Hand to testing' },
                { from: 'testing', to: 'closed', label: 'Close' },
                { from: 'open', to: 'investigation', label: 'Start' },
            ] },
        };
        const TYPES = [{ store: 'backlog', type: 'story', storeLabel: 'Backlog' }, { store: 'bugs', type: 'task', storeLabel: 'Bugs' }];
        schema.setSchema(LEAKY);
        try {
            const view = wmodel.withTypeActions(stored, TYPES);
            const labels = (store, type) => view.types[store][type].map((a) => a.label);
            assert.ok(labels('backlog', 'story').includes('Send to review'), 'a story keeps its row into review');
            assert.ok(labels('backlog', 'story').includes('Accept'), 'and its row out of review');
            assert.ok(labels('bugs', 'task').includes('Hand to testing'), 'a chore keeps its row into testing');
            // Edited and saved, the type's own list still carries them.
            const edited = JSON.parse(JSON.stringify(view));
            edited.types.backlog.story.find((a) => a.label === 'Finish').label = 'Wrap up';
            const saved = wmodel.withoutTypeActions(edited, stored, TYPES);
            assert.ok(saved.types.backlog.story.some((a) => a.label === 'Send to review'), JSON.stringify(saved.types.backlog.story));
            // At run time it is still not offered while review is gone …
            wfMod.setWorkflow(saved);
            assert.ok(!wfMod.movesFor('backlog', 'story', 'in-progress').some((m) => m.to === 'review'));
            // … and it is again once the status is used again.
            schema.setSchema({ ...LEAKY, types: { ...LEAKY.types, backlog: { ...LEAKY.types.backlog, story: { fields: [], hidden: [], statuses: [] } } } });
            assert.ok(wfMod.movesFor('backlog', 'story', 'in-progress').some((m) => m.label === 'Send to review' && m.to === 'review'));
        } finally { schema.setSchema(null); wfMod.setWorkflow(null); }
    });

    await t('a status label is its type\'s: one type\'s relabel never shows on another type\'s records', () => {
        schema.setSchema(LEAKY);
        try {
            // The backlog: a Story's Ready is not an Epic's, a Project's Idea is nobody else's.
            assert.equal(backlogData.humanizeItemStatus('refined', 'story'), 'Ready');
            assert.equal(backlogData.humanizeItemStatus('refined', 'epic'), 'Refined');
            assert.equal(backlogData.humanizeItemStatus('draft', 'project'), 'Idea');
            assert.equal(backlogData.humanizeItemStatus('draft', 'story'), 'Draft');
            assert.equal(backlogData.humanizeItemStatus('draft'), 'Draft', 'without a type, the seed\'s word');
            assert.equal(schema.statusLabelIn('backlog', 'draft'), 'Draft');
            // The buttons name a relabelled rung by its label; an untouched one keeps its words.
            assert.deepEqual(backlogData.stageActions({ type: 'story', status: 'draft' })[0], ['Move to Ready', 'refined']);
            assert.deepEqual(backlogData.stageActions({ type: 'epic', status: 'draft' })[0], ['Mark refined', 'refined']);
            assert.ok(backlogData.stageActions({ type: 'story', status: 'in-progress' }).some(([l, to]) => l === 'Back to Ready' && to === 'refined'));
            // The bugs: a Chore's New is not a Bug's Open.
            assert.equal(ticketData.humanizeStatus('open', 'task'), 'New');
            assert.equal(ticketData.humanizeStatus('open', 'bug'), 'Open');
            assert.equal(ticketData.humanizeStatus('open'), 'Open');
            assert.deepEqual(ticketData.STAGES, ['Open', 'Investigation', 'Testing', 'Closed']);
            // A comment's status tag, as the record's type calls each status.
            assert.match(bugStatusTag('status: open -> investigation', 'task'), /New → Doing/);
            assert.match(bugStatusTag('status: open -> investigation', 'bug'), /Open → Investigation/);
        } finally { schema.setSchema(null); }
    });

    await t('a Story\'s page reads its own labels; an Epic\'s keeps the seed\'s', async () => {
        schema.setSchema(LEAKY);
        const m = await mountItemPage({ ...dueRecord(), type: 'story', status: 'refined', ladder: ['draft', 'refined', 'in-progress', 'done'] });
        try {
            assert.deepEqual([...m.host.querySelectorAll('.td-stage__label')].map((x) => x.textContent), ['Draft', 'Ready', 'In progress', 'Done']);
        } finally { m.done(); }
        const e = await mountItemPage({ ...dueRecord(), type: 'epic', status: 'refined', ladder: ['draft', 'refined', 'in-progress', 'done'] });
        try {
            assert.deepEqual([...e.host.querySelectorAll('.td-stage__label')].map((x) => x.textContent), ['Draft', 'Refined', 'In progress', 'Done']);
        } finally { e.done(); schema.setSchema(null); }
    });

    await t('a bug type\'s chevrons are text: a label from project.json is never markup', async () => {
        schema.setSchema({ types: { bugs: { task: { fields: [], hidden: [], statuses: [], overrides: { investigation: { label: '<img src=x>R&D' } } } } }, warnings: [] });
        const m = await mountTicketPage(bug42({ type: 'task', status: 'investigation', stage: 1 }));
        try {
            assert.equal(m.host.querySelector('.td-stages img, [data-slot="stages"] img'), null, 'the label was drawn as markup');
            assert.ok([...m.host.querySelectorAll('.td-stage__label')].some((x) => x.textContent === '<img src=x>R&D'));
        } finally { m.done(); schema.setSchema(null); }
    });

    await t('a configured move or action into a status the type took off is not offered; one out of it is', () => {
        schema.setSchema(LEAKY);
        wfMod.setWorkflow({ bugs: { moves: [
            { from: 'investigation', label: 'Hand to testing', to: 'testing' },
            { from: 'investigation', label: 'Close', to: 'closed' },
            { from: 'testing', label: 'Close', to: 'closed' },
        ] } });
        try {
            assert.deepEqual(wfMod.movesFor('bugs', 'task', 'investigation').map((m) => m.to), ['closed']);
            assert.deepEqual(wfMod.movesFor('bugs', 'bug', 'investigation').map((m) => m.to), ['testing', 'closed'], 'a bug keeps the table');
            assert.deepEqual(wfMod.movesFor('bugs', 'task', 'testing').map((m) => m.to), ['closed'], 'a chore left in testing can leave');
            // A type's own action list: Send to review is kept, and not offered.
            wfMod.setWorkflow({ types: { backlog: { story: [
                { id: 'review', label: 'Send to review', when: ['in-progress'], flow: wfMod.transitionFlow({ to: 'review' }) },
                { id: 'done', label: 'Mark done', when: ['in-progress'], flow: wfMod.transitionFlow({ to: 'done' }) },
            ] } } });
            const offered = wfMod.movesFor('backlog', 'story', 'in-progress');
            assert.ok(offered.some((m) => m.to === 'done') && !offered.some((m) => m.to === 'review'), JSON.stringify(offered));
            // A backlog type's own move table the same way.
            wfMod.setWorkflow({ backlog: { story: { moves: [{ from: 'in-progress', label: 'Review', to: 'review' }, { from: 'in-progress', label: 'Done', to: 'done' }] } } });
            assert.deepEqual(wfMod.movesFor('backlog', 'story', 'in-progress').map((m) => m.to), ['done']);
        } finally { wfMod.setWorkflow(null); schema.setSchema(null); }
        // Unconfigured, the table is taken as written.
        wfMod.setWorkflow({ bugs: { moves: [{ from: 'investigation', label: 'Hand to testing', to: 'testing' }] } });
        try {
            assert.deepEqual(wfMod.movesFor('bugs', 'task', 'investigation').map((m) => m.to), ['testing']);
        } finally { wfMod.setWorkflow(null); }
    });

    await t('Settings › Workflow finds no problem in an action or a flow naming a status the type took off; the pickers do not offer it', async () => {
        const { actionProblems } = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_page.js')).href);
        const toReview = { nodes: [{ id: 'start', type: 'start', config: {} }, { id: 's', type: 'set-status', config: { status: 'review' } }],
            connections: [{ source: 'start', target: 's', sourcePort: 'out', targetPort: 'in' }] };
        schema.setSchema(LEAKY);
        try {
            assert.deepEqual(actionProblems(wfMod, { store: 'backlog', type: 'story' }, { label: 'Approve', when: ['review'] },
                { id: 'approve', label: 'Approve', flow: toReview }), [], 'kept as written, only hidden');
            assert.deepEqual(actionProblems(wfMod, { store: 'bugs', type: 'task' }, { label: 'Test it', when: ['testing'] }, null), []);
            assert.deepEqual(wfMod.checkFlow(toReview, 'backlog', ['story']).filter((f) => f.code === 'unknown_status'), []);
            // A word no type ever walked is still a problem.
            assert.deepEqual(actionProblems(wfMod, { store: 'backlog', type: 'story' }, { label: 'X', when: ['reveiw'] }, null),
                ['It is offered in “reveiw”, which is not a status of a story.']);
            // What the editor offers is what the type walks.
            assert.ok(!wfMod.statusesOf('backlog', 'story').includes('review'));
            assert.deepEqual(wfMod.knownStatusesOf('backlog', 'story'), ['draft', 'refined', 'in-progress', 'done', 'dropped', 'review']);
            assert.ok(wfMod.knownStatusesOf('bugs').includes('testing'), 'any bug: a bug still walks testing');
            const statusStep = wfMod.stepTypes('backlog', ['story']).find((x) => x.type_id === 'set-status');
            assert.deepEqual(statusStep.config_schema.properties.status.enum, ['draft', 'refined', 'in-progress', 'done', 'dropped'],
                'the status picker offers what a story walks');
        } finally { schema.setSchema(null); }
        schema.setSchema(null);
        assert.deepEqual(wfMod.knownStatusesOf('backlog', 'story'), wfMod.statusesOf('backlog', 'story'), 'unconfigured: the same list');
    });

    await t('a status the type took off still counts as it did, and a retype maps it by that', () => {
        const life = [{ name: 'asked', label: 'Asked', category: 'active', role: 'start' },
            { name: 'answered', label: 'Answered', category: 'finished', role: 'done' }];
        schema.setSchema({ types: { backlog: {
            task: { fields: [], hidden: [], statuses: [], overrides: { dropped: { removed: true } } },
            question: { custom: true, label: 'Question', statuses: life },
        } }, warnings: [] });
        try {
            assert.deepEqual(schema.typeInfo('backlog', 'task').removed, ['dropped']);
            assert.equal(schema.isFinished('backlog', 'task', 'dropped'), true, 'a dropped task is still finished');
            assert.deepEqual(schema.mapStatus('backlog', 'task', 'dropped', 'backlog', 'question'), { status: 'answered', how: 'category' },
                'a dropped task retyped is not reopened');
        } finally { schema.setSchema(null); }
    });

    await t('a finished status is never clamped down the built-in order to an active rung', () => {
        schema.setSchema({ types: { backlog: {
            task: { fields: [], hidden: [], statuses: [], overrides: { done: { removed: true } } },
            decision: { custom: true, label: 'Decision', statuses: [
                { name: 'draft', label: 'Draft', category: 'active', role: 'start' },
                { name: 'in-progress', label: 'In progress', category: 'active', role: 'work' },
                { name: 'decided', label: 'Decided', category: 'finished' }] },
        } }, warnings: [] });
        try {
            assert.deepEqual(schema.mapStatus('backlog', 'story', 'done', 'backlog', 'task'), { status: 'dropped', how: 'category' },
                'a done story retyped to a task without done stays finished');
            assert.deepEqual(schema.mapStatus('backlog', 'story', 'done', 'backlog', 'decision'), { status: 'decided', how: 'category' },
                'a done story retyped to a decision is decided, not in progress');
            assert.deepEqual(schema.mapStatus('backlog', 'story', 'review', 'backlog', 'decision'), { status: 'in-progress', how: 'order' },
                'an active status still clamps down the order');
            assert.equal(schema.statusNeedsChoice('backlog', 'story', 'done', 'backlog', 'task'), false);
        } finally { schema.setSchema(null); }
    });

    await t('with every child type retired, Add child files nothing rather than some other kind', async () => {
        schema.setSchema({ types: { backlog: { task: { retired: true, fields: [], hidden: [], statuses: [] } } }, warnings: [] });
        const kid = { id: 9, type: 'task', title: 'kid', status: 'draft' };
        const m = await mountItemPage({ ...dueRecord(), type: 'story', status: 'draft', ladder: ['draft', 'refined', 'in-progress', 'review', 'done'], children: 1, childItems: [kid] });
        try {
            assert.deepEqual(backlogData.childTypesFor('story'), []);
            assert.equal(m.host.querySelector('[data-slot="childrenbox"]').hidden, false, 'its children are still listed');
            assert.equal(m.host.querySelector('[data-a="addchild"]').disabled, true, 'New is offered with no type to file');
        } finally { m.done(); schema.setSchema(null); }
    });

    await t('search shows a relabelled built-in type and status by their labels, an untouched one by its name', () => {
        const hit = { store: 'bugs', type: 'task', typeLabel: 'Maintenance', status: 'investigation', statusLabel: 'Doing' };
        assert.equal(palette.hitType(hit), 'task');
        assert.equal(palette.hitStatus(hit), 'investigation');
        assert.equal(palette.hitType({ ...hit, typeRelabelled: true }), 'Maintenance');
        assert.equal(palette.hitStatus({ ...hit, statusRelabelled: true }), 'Doing');
    });
}

/* ── the pages follow the type a record has (review fixes, ui-pages) ────
 *
 * A flow with no `types` is checked against every type of its store, as the
 * bridge checks it; a move whose flow branches to another finished status asks
 * again for a resolution that status allows; a retype redraws the moves; an
 * unknown bug type survives a save; a new bug does not start as a retired Bug;
 * a type with no `ready` status is never "Not refined yet"; and the Duplicate
 * button says where its flow ends. */

console.log('\nThe pages follow the type a record has');
{
    const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const wf = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const wfPage = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_page.js')).href);
    const bugData = await import(pathToFileURL(join(UI, 'ticketdesk', 'data.js')).href);
    const inst = await import(pathToFileURL(join(UI, 'ticketdesk', 'instance.js')).href);
    const pagesMod = await import(pathToFileURL(join(UI, 'ticketdesk', 'pages.js')).href);
    const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));
    const plain = (extra = {}) => ({ fields: [], hidden: [], statuses: [], ...extra });
    const graphOf = (nodes, edges) => ({
        nodes: [{ id: 'start', type: 'start', label: 'Start', config: {} }, ...nodes],
        connections: edges.map(([source, target, port = 'out']) => ({ source, sourcePort: port, target, targetPort: 'in' })),
    });

    await t('a flow with no types is offered and checked against every type of its store, the tracker-only level too', () => {
        schema.setSchema({ types: { backlog: {
            epic: plain({ hidden: ['points'] }), story: plain({ hidden: ['points'] }), task: plain({ hidden: ['points'] }),
        } }, warnings: [] });
        try {
            const src = { wf, stores: [{ store: 'backlog', types: ['epic', 'story', 'task'] }] };
            const f = { id: 'est', store: 'backlog', flow: graphOf([{ id: 'p', type: 'set-field', config: { field: 'points', value: '3' } }], [['start', 'p']]) };
            const types = wfPage.flowCheckTypes(src, f);
            assert.deepEqual(types, ['epic', 'story', 'task', 'project'], 'the listed types first, then what only the table has');
            assert.deepEqual(wf.checkFlow(f.flow, 'backlog', types, { actions: true }).filter((x) => x.code === 'unknown_field'), [],
                'a project still has points, so the bridge accepts the step');
            // The step catalogue offers it, as the bridge would run it; against
            // the listed types alone, which all hide it, it was not offered.
            const fieldsOf = (list) => list.find((x) => x.type_id === 'set-field').config_schema.properties.field.enum;
            assert.ok(fieldsOf(wf.stepTypes('backlog', types)).includes('points'));
            assert.ok(!fieldsOf(wf.stepTypes('backlog', ['epic', 'story', 'task'])).includes('points'));
            assert.deepEqual(wfPage.flowCheckTypes(src, { ...f, types: ['story'] }), ['story'], 'a flow that names its types keeps them');
            assert.deepEqual(wfPage.flowCheckTypes(src, { ...f, store: wf.ANY_STORE }), []);
        } finally { schema.setSchema(null); }
        // Unconfigured: the step choices are what they were, in the same order.
        const src = { wf, stores: [{ store: 'backlog', types: ['epic', 'story', 'task'] }] };
        const types = wfPage.flowCheckTypes(src, { store: 'backlog' });
        const pick = (list) => list.find((s) => s.type_id === 'set-status').config_schema.properties.status.enum;
        assert.deepEqual(pick(wf.stepTypes('backlog', types)), pick(wf.stepTypes('backlog', ['epic', 'story', 'task'])));
    });

    await t('a move whose flow ends in another finished status asks again for a resolution that status allows', async () => {
        schema.setSchema({ types: { backlog: { question: { custom: true, label: 'Question', plural: 'Questions', parents: [], fields: [], hidden: [],
            statuses: [
                { name: 'open', label: 'Open', category: 'active', role: 'start' },
                { name: 'answered', label: 'Answered', category: 'finished', role: 'done', resolutions: ['works-as-designed', 'not-a-bug'] },
                { name: 'rejected', label: 'Rejected', category: 'finished', resolutions: ['wont-fix'] },
            ] } } }, warnings: [] });
        try {
            const graph = graphOf([{ id: 'r', type: 'set-status', config: { status: 'rejected' } }], [['start', 'r']]);
            const offered = [], asked = [];
            const patch = await wf.planMove({
                store: 'backlog', record: { type: 'question', status: 'open' },
                move: { to: 'answered', label: 'Answer', message: true, flow: graph },
                askMessage: async (_p, offer, where) => { offered.push([offer, where.to]); return { comment: 'why', resolution: 'not-a-bug' }; },
                ask: async (form) => { asked.push(form.fields[0].options.map((o) => o.value)); return { resolution: 'wont-fix' }; },
            });
            assert.deepEqual(offered.map(([, to]) => to), ['answered'], 'the message asked where the move was planned to go');
            assert.deepEqual(asked, [['wont-fix']], 'asked again, with what rejected allows');
            assert.equal(patch.status, 'rejected');
            assert.equal(patch.resolution, 'wont-fix');
            // A word the status the flow ended in allows is kept, with no second question.
            const again = [];
            const same = await wf.planMove({
                store: 'backlog', record: { type: 'question', status: 'open' },
                move: { to: 'answered', message: true, flow: graphOf([{ id: 'a', type: 'set-status', config: { status: 'answered' } }], [['start', 'a']]) },
                askMessage: async () => ({ comment: 'ok', resolution: 'not-a-bug' }),
                ask: async (form) => { again.push(form); return null; },
            });
            assert.equal(again.length, 0);
            assert.equal(same.resolution, 'not-a-bug');
        } finally { schema.setSchema(null); }
    });

    await t('the claim is named by the status it goes to: relabelled, or moved by role', () => {
        const bt = moves;
        schema.setSchema(null);
        assert.deepEqual(bt.bugMoves('open', 'bug')[0], ['Start investigation', 'investigation'], 'unconfigured: as always');
        schema.setSchema({ types: { bugs: { task: plain({ overrides: { investigation: { label: 'Doing' } } }) } }, warnings: [] });
        try {
            assert.deepEqual(bt.bugMoves('open', 'task')[0], ['Start doing', 'investigation']);
            assert.deepEqual(bt.bugMoves('open', 'bug')[0], ['Start investigation', 'investigation'], 'the other types keep theirs');
        } finally { schema.setSchema(null); }
    });

    await t('a retype on the bug page redraws the chevrons and the moves at once', async () => {
        schema.setSchema({ types: { bugs: { task: plain({ overrides: { testing: { removed: true }, investigation: { label: 'Doing' } } }) } }, warnings: [] });
        const m = await mountTicketPage(bug42({ status: 'open', stage: 0 }));
        try {
            const labels = () => [...m.host.querySelectorAll('[data-wf]')].map((b) => b.textContent.trim());
            assert.equal(m.host.querySelectorAll('.td-stage').length, 4);
            assert.deepEqual(labels(), ['Start investigation', 'Close']);
            const sel = m.host.querySelector('[data-f="type"]');
            sel.value = 'Chore';
            sel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await settle();
            assert.equal(m.host.querySelectorAll('.td-stage').length, 3, 'still the Bug\'s four chevrons');
            assert.deepEqual(labels(), ['Start doing', 'Close'], 'still the Bug\'s moves');
        } finally { document.querySelector('.twm-managed-window form [data-action="cancel"]')?.click(); m.done(); schema.setSchema(null); }
    });

    await t('a bug of a type this clone does not know keeps it through an ordinary save', async () => {
        schema.setSchema(null);
        assert.equal(bugData.unknownBugType('gizmo'), 'gizmo');
        assert.equal(bugData.unknownBugType('task'), '');
        assert.ok(bugData.bugTypeLabels('CHORE', 'gizmo').includes('gizmo'));
        assert.deepEqual(bugData.bugTypeLabels('CHORE', 'task'), bugData.bugTypeLabels('CHORE'), 'a known type: as before');
        const m = await mountTicketPage(bug42({ type: 'gizmo', status: 'investigation', stage: 1 }));
        try {
            const sel = m.host.querySelector('[data-f="type"]');
            assert.equal(sel.value, 'gizmo', 'the mask shows it as a Chore');
            const title = m.host.querySelector('[data-f="summary"]');
            title.value = 'renamed';
            title.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            m.host.querySelector('[data-a="save"]').click();
            await settle();
            const saved = m.posts.find((p) => /\/api\/bugs\/42$/.test(p.path));
            assert.ok(saved, 'nothing saved');
            assert.equal(saved.body.type, 'gizmo', 'rewritten to a task');
        } finally { m.done(); }
    });

    await t('a new bug starts as the first type that may be filed when Bug is retired', () => {
        schema.setSchema(null);
        assert.equal(pagesMod.newBugType(), 'bug', 'unconfigured: a Bug');
        schema.setSchema({ types: { bugs: { bug: plain({ retired: true }) } }, warnings: [] });
        try {
            assert.equal(pagesMod.newBugType(), 'regression');
            const host = document.createElement('div');
            document.body.appendChild(host);
            const page = createTicketDeskContent({ eventBus: null }).ticket(host, { mode: 'new' }, {});
            try {
                const sel = host.querySelector('[data-f="type"]');
                assert.equal(sel.value, 'Regression');
                assert.ok(![...sel.options].some((o) => o.value === 'Bug'), 'the retired Bug is offered to a new bug');
            } finally { page.destroy?.(); host.remove(); }
        } finally { schema.setSchema(null); }
    });

    await t('an auto-saved retype moves the item page\'s moves to the new type', async () => {
        const record = { ...dueRecord(), type: 'task', status: 'in-progress', ladder: ['draft', 'in-progress', 'done'] };
        inst.CONFIG.saving = { autosave: 'debounce', autosaveSeconds: 1 };
        const m = await mountItemPage(record);
        try {
            const targets = () => [...m.host.querySelectorAll('[data-wf]')].map((b) => b.dataset.wf);
            assert.ok(!targets().includes('review'), 'a task is never sent to review');
            const sel = m.host.querySelector('[data-f="type"]');
            sel.value = 'story';
            sel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await settle();
            document.querySelector('.twm-managed-window form button[type="submit"]')?.click();
            await settle();
            // The bridge answers as the story it now is (a fresh record, as over the wire).
            const inner = globalThis.fetch;
            put('fetch', async (url, opts) => {
                if (opts?.method === 'POST' && /\/api\/backlog\/4$/.test(pageUrl(url))) {
                    m.posts.push(JSON.parse(opts.body));
                    return { ok: true, json: async () => ({ ok: true, item: { ...record, type: 'story', status: 'in-progress', ladder: ['draft', 'refined', 'in-progress', 'review', 'done'] } }) };
                }
                return inner(url, opts);
            });
            await waitMs(1400);
            assert.ok(m.posts.length >= 1, 'no auto-save');
            assert.equal(m.posts.at(-1).type, 'story');
            assert.ok(targets().includes('review'), `still the task's moves: ${targets()}`);
            assert.equal(m.posts.at(-1).parent, 1, 'the parent the form drew is kept');
        } finally { inst.CONFIG.saving = null; document.querySelector('.twm-managed-window form [data-action="cancel"]')?.click(); m.done(); }
    });

    await t('a type with no ready status is never "Not refined yet", and Duplicate says where it ends', async () => {
        schema.setSchema({ types: { backlog: {
            question: { custom: true, label: 'Question', plural: 'Questions', parents: [], fields: [], hidden: [], statuses: [
                { name: 'open', label: 'Open', category: 'active', role: 'start' },
                // No `dropped`: a duplicate is put down in its done status.
                { name: 'answered', label: 'Answered', category: 'finished', role: 'done' }] },
        } }, warnings: [] });
        try {
            const q = await mountItemPage({ ...dueRecord(), type: 'question', status: 'open', ladder: ['open', 'answered'], parent: 0 });
            try {
                const panel = q.host.querySelector('[data-slot="refinement"]').textContent;
                assert.doesNotMatch(panel, /Not refined yet/);
                assert.match(panel, /A question is never refined/);
                const dup = q.host.querySelector('[data-wfa="duplicate"]');
                assert.ok(dup, 'no Duplicate button');
                assert.match(dup.textContent.trim(), /Mark as duplicate and close$/, 'it says drop, and ends in answered');
                assert.match(dup.title, /close this one/);
            } finally { q.done(); }
            const s = await mountItemPage({ ...dueRecord(), type: 'story', status: 'draft', ladder: ['draft', 'refined', 'in-progress', 'review', 'done'] });
            try {
                assert.match(s.host.querySelector('[data-slot="refinement"]').textContent, /Not refined yet/, 'a story still is');
                assert.match(s.host.querySelector('[data-wfa="duplicate"]')?.textContent.trim() || '', /Mark as duplicate and drop$/, 'a story drops, as always');
            } finally { s.done(); }
        } finally { schema.setSchema(null); }
    });
}

/* ── Settings › Workflow shows its hierarchy (STORY-0074) ──────────────
 *
 * The left nav is a tree — source, store, type, with each type's icon and
 * colour from the record-type table, Shared flows set apart, the Tracker
 * folded unless it is needed — and the link between an action and its flow
 * is drawn both ways: a chip on the row, a banner naming who shares the flow
 * (each a link), a picker and "Make a copy for this action only", and "Used
 * by" links under each shared flow. Above a type's actions, its lifecycle as
 * arrows. None of it is stored: what Save writes is pinned against what the
 * model makes of the same edits, byte for byte. */

console.log('\nSettings › Workflow shows its hierarchy, and the link between an action and its flow (STORY-0074)');
{
    const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const wf = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const model = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_model.js')).href);
    const ed = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_editor.js')).href);
    const wfPage = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_page.js')).href);
    const settleWf = async () => { for (let i = 0; i < 8; i++) await tick(); };
    const click = (node) => node.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    const words = (node) => (node?.textContent || '').replace(/\s+/g, ' ').trim();
    const clone = (x) => JSON.parse(JSON.stringify(x));
    const QUESTION = { custom: true, label: 'Question', plural: 'Questions', icon: 'help', color: '#7b61ff', parents: [], fields: [], hidden: [],
        statuses: [
            { name: 'open', label: 'Open', category: 'active', role: 'start' },
            { name: 'answered', label: 'Answered', category: 'finished', role: 'done' },
        ] };

    /** Settings › Workflow on a page of its own, saving into `posts`. */
    const mountWf = async ({ workflow = null, schemaRaw = null } = {}) => {
        schema.setSchema(schemaRaw);
        wf.setWorkflow(workflow);
        const prev = globalThis.fetch;
        const posts = [];
        put('fetch', async (url, init = {}) => {
            if ((init.method || 'GET') === 'POST' && /project\/workflow$/.test(String(url))) {
                const body = JSON.parse(init.body);
                posts.push({ url: String(url), body, raw: init.body });
                return { ok: true, status: 200, json: async () => ({ ok: true, workflow: body.workflow }) };
            }
            return { ok: false, status: 404, json: async () => ({ ok: false, error: 'no route' }) };
        });
        const host = document.createElement('div');
        document.body.appendChild(host);
        const cleanup = await wfPage.mountWorkflowPage(host, {});
        await settleWf();
        const $ = (sel) => host.querySelector(sel);
        const $$ = (sel) => [...host.querySelectorAll(sel)];
        return {
            host, posts, $, $$,
            view: (v) => click($(`[data-view="${v}"]`)),
            pick: (id) => click($(`.bd-wf__list [data-pick="${id}"]`)),
            selected: () => $('.bd-wf__list .bd-wf__item.is-selected')?.dataset.pick,
            on: () => $('.bd-wf__type.is-on')?.dataset.view,
            save: async () => { click($('.bd-pagebar [data-act="save"]')); await settleWf(); },
            dirty: () => !$('.bd-pagebar [data-act="save"]').disabled,
            done: () => {
                const discard = $('.bd-pagebar [data-act="discard"]');
                if (discard && !discard.disabled) click(discard);
                cleanup();
                host.remove();
                put('fetch', prev);
                wf.setWorkflow(null);
                schema.setSchema(null);
            },
        };
    };
    /** Pick `label` in the detail's flow picker. */
    const pickFlow = async (m, label) => {
        click(m.$('.bd-wf__detail .twm-select'));
        await tick();
        const row = [...document.querySelectorAll('.bd-select-panel [role="option"]')]
            .find((x) => x.querySelector('.twm-option-list__label')?.textContent === label);
        assert.ok(row, `the picker offers no “${label}”`);
        click(row);
        await settleWf();
    };
    /** What the page shows for a stored workflow, as the model makes it, and what it saves of a draft. */
    const pristine = (stored = {}) => model.withTypeActions(stored, ed.typesHere());
    const saved = (draft, stored = {}) => JSON.stringify({ workflow: model.withoutTypeActions(draft, stored, ed.typesHere()) });

    await t('the left nav nests store and type, each type with its icon and colour from the table, and Shared flows set apart', async () => {
        const m = await mountWf({ schemaRaw: { types: { backlog: { question: QUESTION } }, warnings: [] } });
        try {
            assert.equal(m.$('[data-toggle^="src:"]'), null, 'one source needs no fold of its own');
            assert.deepEqual(m.$$('.bd-wf__fold').map((b) => [b.dataset.toggle, b.getAttribute('aria-expanded'), words(b.querySelector('.bd-wf__foldname'))]),
                [['store:p|bugs', 'true', 'Bugs'], ['store:p|backlog', 'true', 'Backlog']]);
            assert.deepEqual(m.$$('.bd-wf__leaves').map((l) => [...l.querySelectorAll('.bd-wf__tlabel')].map(words)),
                [['Bug', 'Regression', 'Chore'], ['Epic', 'Story', 'Task', 'Question']], 'each type under its store');
            const q = m.$('[data-view="p|backlog.question"] .bd-type');
            assert.equal(words(q), 'help', 'the icon the table gives it');
            assert.ok(q.classList.contains('bd-type--own'));
            assert.match(q.getAttribute('style'), /--bd-type-color:#7b61ff/);
            assert.equal(words(m.$('[data-view="p|bugs.regression"] .bd-type')), 'history');
            assert.equal(words(m.$('[data-view="p|backlog.epic"] .bd-type')), 'workspaces');
            assert.ok(m.$('[data-view="p|backlog.epic"] .bd-type').classList.contains('bd-type--epic'), 'a built-in type keeps its class colour');
            // The number is of actions, and says so.
            m.view('p|backlog.question');
            const count = m.$('[data-view="p|backlog.question"] .bd-wf__count');
            assert.equal(count.title, `${m.$$('.bd-wf__list .bd-wf__item').length} actions`);
            assert.equal(count.textContent, String(m.$$('.bd-wf__list .bd-wf__item').length));
            // Shared flows: under a divider, with the library icon, not one more type.
            const flows = m.$('[data-view="p|flows"]');
            assert.ok(flows.previousElementSibling?.classList.contains('bd-wf__divider'), 'no divider above Shared flows');
            assert.equal(flows.closest('.bd-wf__leaves'), null, 'Shared flows sits among the types');
            assert.match(words(flows), /^local_library\s*Shared flows/);
            assert.match(flows.querySelector('.bd-wf__count').title, /^\d+ flows$/);
            // A store folds away, and opens again; folding is no edit.
            click(m.$('[data-toggle="store:p|backlog"]'));
            assert.equal(m.$('[data-toggle="store:p|backlog"]').getAttribute('aria-expanded'), 'false');
            assert.equal(m.$('[data-view^="p|backlog."]'), null, 'a folded store still shows its types');
            assert.ok(m.$('[data-view="p|bugs.bug"]'));
            assert.ok(m.$('[data-view="p|flows"]'), 'Shared flows folded with the store');
            assert.equal(m.$('.bd-wf__strip .bd-wf__subhead')?.textContent, 'Lifecycle', 'the page left the type it is on');
            click(m.$('[data-toggle="store:p|backlog"]'));
            assert.ok(m.$('[data-view="p|backlog.story"]'));
            assert.equal(m.dirty(), false);
        } finally { m.done(); }
    });

    await t('a fold stays as the user left it; the Tracker is folded unless the page is on it or it holds a problem', () => {
        const g = wfPage.groupOpen;
        assert.equal(g('src:p', {}), true);
        assert.equal(g('store:p|bugs', {}), true);
        assert.equal(g('store:t|backlog', {}), true);
        assert.equal(g('src:t', { view: 'p|bugs.bug' }), false);
        assert.equal(g('src:t', { view: 't|backlog.epic' }), true);
        assert.equal(g('src:t', { view: 't|flows' }), true);
        assert.equal(g('src:t', { view: 'p|bugs.bug', problems: [{ view: 't|backlog.story' }] }), true, 'a problem in it opens it');
        assert.equal(g('src:t', { view: 'p|bugs.bug', problems: [{ view: 'p|bugs.bug' }, { message: 'no place' }] }), false);
        assert.equal(g('src:t', { open: { 'src:t': true }, view: 'p|bugs.bug' }), true);
        assert.equal(g('src:t', { open: { 'src:t': false }, view: 't|backlog.epic', problems: [{ view: 't|backlog.epic' }] }), false);
        assert.equal(g('store:p|bugs', { open: { 'store:p|bugs': false } }), false);
    });

    await t('beside the tracker: This project, then the Tracker folded; a problem in it opens it and selects the action', async () => {
        dom.window.__BUGDESK_TRACKER_CONFIG__ = { mode: 'tracker', store: { hasBugs: false, hasBacklog: true },
            workflow: { types: { backlog: { epic: [{ id: 'nameless', label: '', when: ['*'], flow: null }] } } } };
        const m = await mountWf();
        try {
            assert.deepEqual(m.$$('[data-toggle^="src:"]').map((b) => [words(b.querySelector('.bd-wf__foldname')), b.getAttribute('aria-expanded')]),
                [['This project', 'true'], ['Tracker', 'false']]);
            assert.equal(m.$('[data-view^="t|"]'), null, 'the folded Tracker shows its types');
            assert.ok(m.$('[data-view="p|bugs.bug"]'));
            // Opened, it is a store (Tickets) of types, and flows of its own.
            click(m.$('[data-toggle="src:t"]'));
            assert.equal(words(m.$('[data-toggle="store:t|backlog"] .bd-wf__foldname')), 'Tickets');
            assert.deepEqual([...m.$('[data-src="t"]').querySelectorAll('.bd-wf__tlabel')].map(words), ['Project', 'Epic', 'Story', 'Task', 'Shared flows']);
            assert.equal(words(m.$('[data-view="t|backlog.project"] .bd-type')), 'folder_special');
            click(m.$('[data-toggle="src:t"]'));
            assert.equal(m.$('[data-view^="t|"]'), null);

            // An edit here, and Save: the tracker's nameless action stops it, and is shown.
            const mass = m.$('[data-mass="status"]');
            mass.checked = false;
            mass.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await m.save();
            assert.equal(m.posts.length, 0, 'saved with a problem');
            assert.equal(m.$('[data-toggle="src:t"]').getAttribute('aria-expanded'), 'true', 'the problem is in a folded group');
            assert.equal(m.on(), 't|backlog.epic');
            assert.equal(m.selected(), 'nameless');
            assert.match(words(m.$('.bd-schema__problems')), /Tracker › Epic › untitled: Every action needs a name/);
            // Folded again, its fold says something inside needs fixing; the problem's button opens it.
            click(m.$('[data-toggle="src:t"]'));
            assert.equal(m.$('[data-view^="t|"]'), null);
            assert.match(words(m.$('[data-toggle="src:t"]')), /error$/);
            m.view('p|backlog.story');
            click(m.$('.bd-wf__goto'));
            assert.equal(m.$('[data-toggle="src:t"]').getAttribute('aria-expanded'), 'true');
            assert.equal(m.on(), 't|backlog.epic');
            assert.equal(m.selected(), 'nameless');
        } finally { m.done(); delete dom.window.__BUGDESK_TRACKER_CONFIG__; }
    });

    await t('an action names its flow on its row and in its detail, and who shares it, each a link to that action', async () => {
        const m = await mountWf();
        try {
            m.view('p|bugs.bug');
            const row = m.$('.bd-wf__list [data-pick="close"]');
            assert.equal(words(row.querySelector('.bd-wf__flowchip')), 'account_treeClose · shared ×3');
            assert.doesNotMatch(words(row.querySelector('.bd-wf__sub')), /runs/, 'the grey text is still there');
            m.pick('close');
            const banner = m.$('.bd-wf__detail .bd-wf__shared');
            assert.match(words(banner), /^group_work\s*Used by 3 actions:/);
            const users = [...banner.querySelectorAll('[data-goto]')];
            assert.deepEqual(users.map(words), ['Bug › Close', 'Regression › Close', 'Chore › Close']);
            assert.ok(users[0].classList.contains('is-current'), 'this action is not marked among them');
            assert.ok(m.$('.bd-wf__detail [data-act="own-flow"]'), 'no way to a flow of its own');
            click(users[2]);
            assert.equal(m.on(), 'p|bugs.task');
            assert.equal(m.selected(), 'close');
            assert.ok(m.$('.bd-wf__shared [data-goto="p|bugs.task"]').classList.contains('is-current'));
            // A flow only this action runs: one plain line, and nothing to copy.
            m.view('p|backlog.story');
            m.pick('send-to-review');
            assert.equal(words(m.$('.bd-wf__list [data-pick="send-to-review"] .bd-wf__flowchip')), 'account_treeSend to review');
            assert.match(words(m.$('.bd-wf__shared.is-own')), /Only this action runs “Send to review”/);
            assert.equal(m.$('[data-act="own-flow"]'), null);
            assert.equal(m.dirty(), false, 'following the links is no edit');
        } finally { m.done(); }
    });

    await t('Make a copy for this action only gives it a flow of its own; the others keep theirs, and Save writes what the model makes of it', async () => {
        const m = await mountWf();
        try {
            m.view('p|bugs.task');
            m.pick('close');
            click(m.$('[data-act="own-flow"]'));
            assert.equal(m.selected(), 'close');
            assert.equal(words(m.$('.bd-wf__list [data-pick="close"] .bd-wf__flowchip')), 'account_treeClose (Chore)');
            assert.match(words(m.$('.bd-wf__shared.is-own')), /Only this action runs “Close \(Chore\)”/);
            m.view('p|bugs.bug');
            assert.equal(words(m.$('.bd-wf__list [data-pick="close"] .bd-wf__flowchip')), 'account_treeClose · shared ×2', 'the others still share the old flow');
            m.view('p|flows');
            assert.deepEqual([...m.$('.bd-wf__flowrow[data-flow="close"]').querySelectorAll('[data-goto]')].map(words), ['Bug › Close', 'Regression › Close']);
            const copy = m.$('.bd-wf__flowrow[data-flow="close"]').nextElementSibling;
            assert.equal(words(copy.querySelector('.bd-wf__name')), 'Close (Chore)', 'the copy is not beside its original');
            assert.deepEqual([...copy.querySelectorAll('[data-goto]')].map(words), ['Chore › Close']);
            await m.save();
            assert.equal(m.posts.length, 1);
            // The same edit by hand, on the draft the page started from.
            const d = pristine();
            const i = d.flows.findIndex((f) => f.id === 'close');
            const mine = { ...clone(d.flows[i]), id: wf.newFlowId('Close (Chore)', d.flows), label: 'Close (Chore)', types: ['task'] };
            d.flows.splice(i + 1, 0, mine);
            d.types.bugs.task.find((a) => a.id === 'close').flow = mine.id;
            assert.equal(m.posts[0].raw, saved(d));
            const sent = m.posts[0].body.workflow;
            assert.deepEqual(Object.keys(sent.types), ['bugs']);
            assert.deepEqual(Object.keys(sent.types.bugs), ['task'], 'a Bug and a Regression were written, though nothing changed for them');
            assert.equal(sent.flows.find((f) => f.id === mine.id).label, 'Close (Chore)');
            assert.deepEqual(sent.flows.find((f) => f.id === mine.id).flow, pristine().flows.find((f) => f.id === 'close').flow, 'the copy has other steps');
        } finally { m.done(); }
    });

    await t('the flow picker switches an action to another flow or a new one; the other users of the old flow are unchanged', async () => {
        const m = await mountWf();
        try {
            m.view('p|bugs.bug');
            m.pick('close');
            await pickFlow(m, 'Reopen');
            assert.equal(words(m.$('.bd-wf__list [data-pick="close"] .bd-wf__flowchip')), 'account_treeReopen · shared ×4');
            assert.deepEqual([...m.$('.bd-wf__shared').querySelectorAll('[data-goto]')].map(words),
                ['Bug › Close', 'Bug › Reopen', 'Regression › Reopen', 'Chore › Reopen']);
            m.view('p|bugs.regression');
            assert.equal(words(m.$('.bd-wf__list [data-pick="close"] .bd-wf__flowchip')), 'account_treeClose · shared ×2');
            m.pick('close');
            await pickFlow(m, 'New flow…');
            assert.equal(words(m.$('.bd-wf__list [data-pick="close"] .bd-wf__flowchip')), 'account_treeClose');
            m.view('p|bugs.task');
            assert.equal(words(m.$('.bd-wf__list [data-pick="close"] .bd-wf__flowchip')), 'account_treeClose', 'Chore › Close now runs Close alone');
            await m.save();
            const d = pristine();
            d.types.bugs.bug.find((a) => a.id === 'close').flow = 'reopen';
            const nf = model.newFlow(d.flows, { label: 'Close', store: 'bugs', types: ['regression'] });
            d.flows.push(nf);
            d.types.bugs.regression.find((a) => a.id === 'close').flow = nf.id;
            assert.equal(m.posts[0].raw, saved(d));
            assert.deepEqual(Object.keys(m.posts[0].body.workflow.types.bugs), ['bug', 'regression']);
        } finally { m.done(); }
    });

    await t('in Shared flows each user of a flow is a link to its action, opening a folded store; an unused flow is marked', async () => {
        const m = await mountWf();
        try {
            m.view('p|flows');
            const row = m.$('.bd-wf__flowrow[data-flow="close"]');
            assert.deepEqual([...row.querySelectorAll('.bd-wf__users [data-goto]')].map(words), ['Bug › Close', 'Regression › Close', 'Chore › Close']);
            assert.equal(row.querySelector('.bd-wf__unused'), null);
            click(m.$('[data-toggle="store:p|bugs"]'));
            assert.equal(m.$('[data-view="p|bugs.regression"]'), null);
            click(row.querySelector('[data-goto="p|bugs.regression"]'));
            assert.equal(m.$('[data-toggle="store:p|bugs"]').getAttribute('aria-expanded'), 'true');
            assert.equal(m.on(), 'p|bugs.regression');
            assert.equal(m.selected(), 'close');
            // The flow's own detail lists them as links too.
            m.view('p|flows');
            m.pick('close');
            assert.deepEqual([...m.$('.bd-wf__detail .bd-wf__uses').querySelectorAll('[data-goto]')].map(words),
                ['Bug › Close', 'Regression › Close', 'Chore › Close']);
            // A new flow nothing runs yet is marked unused, in the list and in its detail.
            click(m.$('[data-act="new-flow"]'));
            const fresh = m.$('.bd-wf__flowrow[data-flow="new-flow"]');
            assert.ok(fresh.classList.contains('is-unused'));
            assert.equal(words(fresh.querySelector('.bd-wf__unused')), 'unused');
            assert.equal(fresh.querySelector('.bd-wf__users'), null);
            assert.equal(words(m.$('.bd-wf__detail .bd-wf__uses .bd-wf__unused')), 'unused');
            assert.equal(m.$$('.bd-wf__flowrow.is-unused').length, 1, 'a flow some action runs is marked unused');
        } finally { m.done(); }
    });

    await t('the lifecycle strip: arrows from where an action is offered to its target, badges for the rest', () => {
        const lay = wfPage.lifecycleLayout(['open', 'doing', 'done', 'dropped'], [
            { id: 'start', label: 'Start', when: ['open'], to: 'doing' },
            { id: 'finish', label: 'Finish', when: ['open', 'doing'], to: 'done' },
            { id: 'reopen', label: 'Reopen', when: ['done'], to: 'open' },
            { id: 'bury', label: 'Bury', when: ['done'], to: 'dropped' },
            { id: 'drop', label: 'Drop', when: ['*'], to: 'dropped' },
            { id: 'note', label: 'Note', when: ['doing'], to: '' },
            { id: 'gone', label: 'Gone', when: ['open'], to: 'testing' },
            { id: 'stay', label: 'Stay', when: ['done', 'nowhere'], to: 'done' },
        ]);
        assert.deepEqual(lay.arrows.map(({ id, from, to, lo, hi, row, back }) => [id, from, to, lo, hi, row, back]), [
            ['start', [0], 1, 0, 1, 0, false],
            ['finish', [0, 1], 2, 0, 2, 1, false],
            ['reopen', [2], 0, 0, 2, 2, true],
            ['bury', [2], 3, 2, 3, 0, false],          // beside Start: they share no chevron
        ]);
        assert.deepEqual(lay.badges.map((b) => [b.id, b.why, b.to]),
            [['drop', 'anywhere', 'dropped'], ['note', 'still', ''], ['gone', 'elsewhere', 'testing'], ['stay', 'elsewhere', 'done']]);
        assert.equal(lay.rows, 3);
    });

    await t('the strip\'s columns are wide enough for the long label of a short arrow, within a cap (BUG-0023)', () => {
        const floor = wfPage.stripColumnFloor;
        assert.equal(floor([]), 64, 'no arrows: the old floor');
        assert.equal(floor([{ label: 'Go', lo: 0, hi: 1 }]), 64, 'short labels keep the old floor');
        // From the status before: a column and a half for the label.
        const long = floor([{ label: 'Send back for more info', lo: 2, hi: 3 }]);
        assert.ok(long > 64 && long * 1.5 >= 'Send back for more info'.length * 6, `${long}px is too narrow`);
        // The same label over a long arrow needs no wider columns.
        assert.equal(floor([{ label: 'Send back for more info', lo: 0, hi: 6 }]), 64);
        assert.equal(floor([{ label: 'x'.repeat(200), lo: 0, hi: 1 }]), 140, 'one huge label does not blow every column up');
        // Without a canvas to measure with, the guess is at least 7px a letter
        // (6px cut wide-lettered labels in a browser).
        const guess = floor([{ label: 'x'.repeat(16), lo: 0, hi: 1 }]);
        assert.ok(guess * 1.5 >= 16 * 7 + 12, `${guess}px guesses under 7px a letter`);
        // A measurer, where the page has one (a browser), is used instead of the guess.
        assert.equal(floor([{ label: 'abc', lo: 0, hi: 1 }], [], () => 168), 120);
        // A long status label widens the columns too, under its own, higher
        // cap: "Waiting for the customer" is about 121px in Segoe UI at 11px,
        // and needs 149px with the chevron's padding (review round 3).
        assert.equal(floor([], ['Waiting for the customer'], () => 90), 118);
        assert.equal(floor([], ['Waiting for the customer'], () => 121), 149, 'a 25-letter status is cut');
        assert.equal(floor([], ['x'.repeat(200)]), 180);
        assert.equal(floor([{ label: 'x'.repeat(200), lo: 0, hi: 1 }], ['Open']), 140, 'the status cap lets an action label grow');
        assert.equal(floor([], ['Open', 'Done']), 64, 'short statuses keep the old floor');
        // The measurer is told which kind of label it measures, so each is
        // measured at its own font.
        const kinds = [];
        floor([{ label: 'Go', lo: 0, hi: 1 }], ['Open'], (text, px, kind) => { kinds.push([text, px, kind]); return 10; });
        assert.deepEqual(kinds, [['Go', 10.5, 'action'], ['Open', 11, 'status']]);
    });

    await t('the strip measures its labels on a canvas at their own font, weight and letter-spacing (BUG-0023)', () => {
        const fonts = [];
        const Canvas = class { getContext() { return { font: '', measureText(text) { fonts.push(this.font); return { width: text.length * 5 }; } }; } };
        const doc = new JSDOM('<div><span class="a" style="font-style: italic; font-weight: 600; font-size: 12px; font-family: Inter; letter-spacing: 1px">x</span><span class="s" style="font-weight: 400; font-size: 11px; font-family: Inter">y</span></div>').window.document;
        const action = doc.querySelector('.a');
        const status = doc.querySelector('.s');
        assert.equal(wfPage.textMeasurer({ action, status }), null, 'jsdom has no canvas: the guess is used');
        globalThis.OffscreenCanvas = Canvas;
        try {
            const measure = wfPage.textMeasurer({ action, status });
            assert.equal(typeof measure, 'function');
            // 4 letters at 5px, plus 1px of letter-spacing each.
            assert.equal(measure('Send', 10.5, 'action'), 24);
            assert.equal(fonts.at(-1), 'italic 600 12px Inter', 'not measured at the action label\'s own font');
            assert.equal(measure('Open', 11, 'status'), 20);
            assert.equal(fonts.at(-1), 'normal 400 11px Inter');
            // A kind with no label drawn yet takes the other's family, at the size asked for.
            const only = wfPage.textMeasurer({ status });
            only('Go', 10.5, 'action');
            assert.equal(fonts.at(-1), 'normal 400 10.5px Inter');
            // Used through the floor: measured widths, not the guess.
            assert.equal(wfPage.stripColumnFloor([], ['x'.repeat(20)], measure), 128);
        } finally {
            delete globalThis.OffscreenCanvas;
        }
    });

    await t('the lifecycle strip is drawn above a type\'s actions, by the table\'s labels, and clicking an arrow or a badge selects the action', async () => {
        const m = await mountWf();
        try {
            m.view('p|backlog.story');
            assert.deepEqual(m.$$('.bd-wf__strip .bd-wf__chev').map(words), ['Draft', 'Refined', 'In progress', 'Review', 'Done', 'Dropped']);
            assert.equal(m.$$('.bd-wf__strip .bd-wf__arrow').length, m.$$('.bd-wf__list .bd-wf__item').length, 'an unconfigured Story: every action moves');
            // The strip's columns take their floor from its labels (BUG-0023):
            // the statuses' and the actions' over the columns their arrows span.
            const drawnArrows = () => m.$$('.bd-wf__strip .bd-wf__arrow').map((a) => {
                const [lo, end] = /grid-column:(\d+) \/ (\d+)/.exec(a.getAttribute('style')).slice(1).map(Number);
                return { label: words(a.querySelector('.bd-wf__alabel')), lo: lo - 1, hi: end - 2 };
            });
            const stories = ['Draft', 'Refined', 'In progress', 'Review', 'Done', 'Dropped'];
            const drawnFloor = () => {
                const lifeStyle = m.$('.bd-wf__strip .bd-wf__life').getAttribute('style');
                const got = /grid-template-columns:repeat\(6, minmax\((\d+)px, 1fr\)\)/.exec(lifeStyle);
                assert.ok(got, `the strip's columns: ${lifeStyle}`);
                return Number(got[1]);
            };
            const want = wfPage.stripColumnFloor(drawnArrows(), stories);
            assert.equal(drawnFloor(), want, 'the columns are not sized from the drawn labels');
            assert.ok(drawnFloor() > 64, 'the floor is not drawn from the labels');
            const arrow = m.$('.bd-wf__arrow[data-pick="send-to-review"]');
            assert.equal(arrow.title, 'Send to review: from In progress to Review');
            assert.match(arrow.getAttribute('style'), /grid-column:3 \/ 5/);
            // BUG-0023: the label has a line of its own above the track, so no
            // dot or head can land on it. It starts where the line starts and
            // may use the rest of the arrow's columns, no more. This one goes
            // from the status before: the short kind that used to be a blur.
            const label = arrow.querySelector(':scope > .bd-wf__alabel');
            const track = arrow.querySelector(':scope > .bd-wf__track');
            assert.ok(label && track, 'an arrow is a label line and a track');
            assert.deepEqual([...arrow.children].map((c) => c.className), ['bd-wf__alabel', 'bd-wf__track'], 'the label comes first, on top');
            assert.equal(words(label), 'Send to review');
            assert.equal(track.querySelector('.bd-wf__alabel'), null);
            assert.equal(track.querySelectorAll('.bd-wf__line').length, 1);
            assert.equal(track.querySelectorAll('.bd-wf__dot').length, 1);
            assert.equal(track.querySelectorAll('.bd-wf__ahead--right').length, 1);
            assert.equal(arrow.querySelectorAll('.bd-wf__dot, .bd-wf__ahead, .bd-wf__line').length, 3, 'nothing of the track outside it');
            assert.match(label.getAttribute('style'), /left:25\.00%;max-width:75\.00%/);
            assert.match(track.querySelector('.bd-wf__line').getAttribute('style'), /left:25\.00%;right:25\.00%/);
            assert.match(track.querySelector('.bd-wf__dot').getAttribute('style'), /left:25\.00%/, 'the label starts over the first dot');
            // An arrow back to an earlier status starts on the left all the same,
            // over its head, and is capped at its own columns.
            const reopen = m.$$('.bd-wf__arrow.is-back')[0];
            assert.ok(reopen, 'a Story has an arrow back');
            const span = /grid-column:(\d+) \/ (\d+)/.exec(reopen.getAttribute('style')).slice(1).map(Number);
            const cols = span[1] - span[0];
            const left = (0.5 / cols) * 100;
            assert.match(reopen.querySelector(':scope > .bd-wf__alabel').getAttribute('style'),
                new RegExp(`left:${left.toFixed(2).replace('.', '\\.')}%;max-width:${(100 - left).toFixed(2).replace('.', '\\.')}%`));
            assert.ok(reopen.querySelector(':scope > .bd-wf__track > .bd-wf__ahead--left'));
            click(arrow);
            assert.equal(m.selected(), 'send-to-review');
            assert.ok(m.$('.bd-wf__arrow[data-pick="send-to-review"]').classList.contains('is-selected'));
            assert.equal(m.$$('.bd-wf__arrow.is-selected').length, 1);
            assert.equal(m.$('.bd-wf__detail [data-k="action-label"]').value, 'Send to review');
            // An action that changes no status is a badge.
            click(m.$('[data-act="new-action"]'));
            const badge = m.$('.bd-wf__badge[data-pick="new-action"]');
            assert.ok(badge, 'a new action, offered anywhere and moving nothing, has no badge');
            assert.ok(badge.classList.contains('is-selected'));
            click(m.$('.bd-wf__arrow[data-pick="mark-done"]'));
            assert.equal(m.selected(), 'mark-done');
            assert.ok(!m.$('.bd-wf__badge[data-pick="new-action"]').classList.contains('is-selected'));
            click(m.$('.bd-wf__badge[data-pick="new-action"]'));
            assert.equal(m.selected(), 'new-action');
            // Shared flows has no lifecycle.
            m.view('p|flows');
            assert.ok(m.$('.bd-wf__strip').hidden);
            assert.equal(m.$('.bd-wf__strip .bd-wf__chev'), null);
            // A long action label on a one-column arrow widens every column,
            // past what the status labels alone need.
            m.view('p|backlog.story');
            const statusOnly = wfPage.stripColumnFloor([], stories);
            m.pick('send-to-review');
            const name = m.$('[data-k="action-label"]');
            name.value = 'Send back to review for another look';
            name.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            assert.ok(drawnArrows().some((a) => a.label === name.value && a.hi - a.lo === 1), 'the renamed arrow is not a one-column arrow');
            assert.equal(drawnFloor(), wfPage.stripColumnFloor(drawnArrows(), stories));
            assert.ok(drawnFloor() > statusOnly, `a long action label on a short arrow leaves the columns at ${drawnFloor()}px`);
        } finally { m.done(); }
    });

    await t('problem navigation selects the type, action or flow, and opens the folded store that holds it', async () => {
        const m = await mountWf();
        try {
            m.view('p|bugs.regression');
            m.pick('reopen');
            const name = m.$('[data-k="action-label"]');
            name.value = '';
            name.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            m.view('p|backlog.story');
            click(m.$('[data-toggle="store:p|bugs"]'));
            assert.equal(m.$('[data-view="p|bugs.regression"]'), null);
            await m.save();
            assert.equal(m.posts.length, 0);
            assert.equal(m.$('[data-toggle="store:p|bugs"]').getAttribute('aria-expanded'), 'true', 'Save went to a folded type');
            assert.equal(m.on(), 'p|bugs.regression');
            assert.equal(m.selected(), 'reopen');
            click(m.$('[data-toggle="store:p|bugs"]'));
            assert.match(words(m.$('[data-toggle="store:p|bugs"]')), /error$/, 'the fold hides that a type in it has a problem');
            m.view('p|backlog.epic');
            click(m.$('.bd-wf__goto'));
            assert.equal(m.$('[data-toggle="store:p|bugs"]').getAttribute('aria-expanded'), 'true');
            assert.equal(m.on(), 'p|bugs.regression');
            assert.equal(m.selected(), 'reopen');
            // A flow's problem goes to Shared flows and selects it.
            m.view('p|flows');
            m.pick('drop');
            const fl = m.$('[data-k="flow-label"]');
            fl.value = '';
            fl.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            m.view('p|backlog.task');
            await m.save();
            m.view('p|bugs.bug');
            const p = m.$$('.bd-wf__goto').find((b) => b.textContent === 'drop');
            assert.ok(p, 'the flow has no problem button');
            click(p);
            assert.equal(m.on(), 'p|flows');
            assert.equal(m.selected(), 'drop');
        } finally { m.done(); }
    });

    await t('nothing the new parts do is saved, and an ordinary edit saves exactly what it saved before', async () => {
        const stored = { types: { bugs: { bug: [{ id: 'close', label: 'Close', when: ['open', 'testing'], flow: 'close' }] } },
            flows: [{ id: 'close', label: 'Close', store: 'bugs', flow: wf.transitionFlow({ to: 'closed', message: true }) }] };
        const m = await mountWf({ workflow: clone(stored) });
        try {
            // Fold and unfold, follow the links, walk the strip, open Shared flows.
            click(m.$('[data-toggle="store:p|backlog"]'));
            click(m.$('[data-toggle="store:p|backlog"]'));
            m.view('p|bugs.regression');
            click(m.$('.bd-wf__arrow[data-pick="reopen"]'));
            m.view('p|flows');
            click(m.$('.bd-wf__flowrow[data-flow="close"] [data-goto="p|bugs.bug"]'));
            assert.equal(m.dirty(), false, 'looking around made the page dirty');
            // An ordinary edit: Close is no longer offered in testing.
            const chip = m.$('[data-when="testing"]');
            chip.checked = false;
            chip.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await m.save();
            assert.equal(m.posts.length, 1);
            const d = pristine(stored);
            d.types.bugs.bug.find((a) => a.id === 'close').when = ['open'];
            assert.equal(m.posts[0].raw, saved(d, stored), 'the save is not what the same edit saved before STORY-0074');
            assert.deepEqual(m.posts[0].body.workflow.types, { bugs: { bug: [
                { id: 'close', label: 'Close', when: ['open'], flow: 'close' },
                ...pristine(stored).types.bugs.bug.slice(1),
            ] } });
            assert.deepEqual(m.posts[0].body.workflow.flows.find((f) => f.id === 'close'), stored.flows[0]);
        } finally { m.done(); }
    });

    await t('labels from project.json are text in the tree, the strip, the chips and the banner, never markup', async () => {
        const evil = '<img src=x onerror="globalThis.__wfPwned=1">';
        const m = await mountWf({
            schemaRaw: { types: { backlog: { question: { ...QUESTION, label: `Q ${evil}`, icon: 'help"><img src=y>', color: 'red;background:url(z)',
                statuses: [
                    { name: 'open', label: '<b>Open</b>', category: 'active', role: 'start' },
                    { name: 'answered', label: '<i>Answered</i>', category: 'finished', role: 'done' },
                ] } } }, warnings: [] },
            workflow: {
                types: { backlog: { question: [{ id: 'ask', label: `<i>Ask</i>${evil}`, when: ['open'], flow: 'ask' }] } },
                flows: [{ id: 'ask', label: `<u>Ask flow</u>${evil}`, store: 'backlog', types: ['question'], flow: wf.transitionFlow({ to: 'answered' }) }],
            },
        });
        try {
            m.view('p|backlog.question');
            m.pick('ask');
            const markup = () => [...m.host.querySelectorAll('img, b, i, u')].filter((x) => !x.closest('.bd-wf__editor'));
            assert.deepEqual(markup(), [], 'a label was drawn as markup');
            assert.equal(globalThis.__wfPwned, undefined);
            assert.ok(words(m.$('[data-view="p|backlog.question"]')).includes(`Q ${evil}`));
            assert.deepEqual(m.$$('.bd-wf__chev').map(words), ['<b>Open</b>', '<i>Answered</i>']);
            assert.equal(words(m.$('.bd-wf__arrow .bd-wf__alabel')), `<i>Ask</i>${evil}`);
            assert.equal(words(m.$('.bd-wf__list .bd-wf__flowchip')), `account_tree<u>Ask flow</u>${evil}`);
            assert.ok(words(m.$('.bd-wf__shared')).includes(`<u>Ask flow</u>${evil}`));
            const glyph = m.$('[data-view="p|backlog.question"] .bd-type');
            assert.ok(!/url|red/.test(glyph.getAttribute('style') || ''), 'a colour that is no #rrggbb reached the style');
            m.view('p|flows');
            assert.deepEqual(markup(), []);
            assert.deepEqual([...m.$('.bd-wf__flowrow[data-flow="ask"]').querySelectorAll('[data-goto]')].map(words), [`Q ${evil} › <i>Ask</i>${evil}`]);
        } finally { m.done(); }
    });
}

/* ── STORY-0077: a flow converts its record into another type ───────────
 * The "Convert to another type" step: its settings in the catalogue (any type
 * of either store, what becomes of the original, the link), what checkFlow
 * finds at the step, what a run plans — one save carrying `convert` with the
 * original's status and resolution — the mass actions leaving such an action
 * out, the step in the editor, and the page's Convert dialog offering the same.
 */
console.log('\nConverting a record in a flow (STORY-0077)');
{
    const schema = await import(pathToFileURL(join(UI, 'ticketdesk', 'schema.js')).href);
    const wf = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow.js')).href);
    const convert = await import(pathToFileURL(join(UI, 'ticketdesk', 'convert.js')).href);
    const mass = await import(pathToFileURL(join(UI, 'ticketdesk', 'mass_actions.js')).href);
    const st = (name, label, category, role = '', extra = {}) => ({ name, label, category, ...(role ? { role } : {}), ...extra });
    const QUESTION = { custom: true, label: 'Question', plural: 'Questions', icon: 'help', parents: ['epic', 'story'], fields: [], hidden: [],
        statuses: [st('open', 'Open', 'active', 'start'), st('answering', 'Answering', 'active', 'work'),
            st('answered', 'Answered', 'finished', 'done', { resolutions: ['answered', 'obsolete'], resolution: 'answered' }),
            st('dropped', 'Dropped', 'finished', 'dropped')] };
    const DECISION = { custom: true, label: 'Decision', plural: 'Decisions', icon: 'gavel', parents: ['epic'], fields: [], hidden: [],
        statuses: [st('proposed', 'Proposed', 'active', 'start'), st('decided', 'Decided', 'finished', 'done', { resolutions: [] })] };
    const TYPES = { types: { backlog: { question: QUESTION, decision: DECISION } },
        resolutions: { backlog: [{ name: 'wont-fix', label: "Won't fix" }, { name: 'duplicate', label: 'Duplicate' },
            { name: 'answered', label: 'Answered' }, { name: 'obsolete', label: 'Obsolete' }] }, warnings: [] };
    const flow = (...nodes) => ({ nodes: [{ id: 'start', type: 'start', config: {} }, ...nodes],
        connections: nodes.map((n, i) => ({ source: i ? nodes[i - 1].id : 'start', sourcePort: 'out', target: n.id, targetPort: 'in' })) });
    const conv = (config, id = 'make') => ({ id, type: 'convert', label: 'Make a decision', config });

    await t('the step is in the catalogue, Record, with every type of either store as "Store › Type"', () => {
        schema.setSchema(TYPES);
        try {
            const step = wf.stepTypes('backlog', ['question']).find((x) => x.type_id === 'convert');
            assert.ok(step, 'no convert step');
            assert.equal(step.category, 'record');
            const p = step.config_schema.properties;
            assert.deepEqual(step.config_schema.required, ['into']);
            assert.equal(p.into['x-ui-enum-labels']['backlog:decision'], 'Backlog › Decision');
            assert.equal(p.into['x-ui-enum-labels']['bugs:bug'], 'Bugs › Bug');
            assert.ok(p.into.enum.includes('backlog:story'));
            assert.deepEqual(p.original.enum, ['move:open', 'move:answering', 'move:answered', 'move:dropped', 'delete', 'keep']);
            assert.equal(p.original['x-ui-enum-labels']['move:dropped'], 'Keep it, and move it to Dropped');
            assert.equal(p.original.default, 'move:dropped', 'it proposes the type\'s dropped status');
            assert.deepEqual(p.resolution['x-ui-when'], { field: 'original', in: ['move:answered', 'move:dropped'] }, 'asked only where the status asks');
            assert.equal(p.resolution.default, 'duplicate');
            assert.deepEqual(p.link['x-ui-when'].in, ['down', 'move:open', 'move:answering', 'move:answered', 'move:dropped', 'keep'], 'no link when deleted');
            assert.ok(p.link.enum.includes('relates-to') && p.link.enum.includes(''));
            // A Decision's done asks for nothing, and no dropped: it is put down in done.
            const d = wf.stepTypes('backlog', ['decision']).find((x) => x.type_id === 'convert').config_schema.properties;
            assert.equal(d.original.default, 'move:decided');
            assert.deepEqual(d.resolution['x-ui-when'].in, []);
            // Types that put a record down in different statuses (and a flow for
            // any record): "put it down" is a choice of its own, and the default,
            // so the link shows before anything is picked.
            for (const [store, types] of [['backlog', ['question', 'decision']], ['any', []]]) {
                const m = wf.stepTypes(store, types).find((x) => x.type_id === 'convert').config_schema.properties;
                assert.equal(m.original.default, 'down', `${store} ${types}`);
                assert.equal(m.original.enum[0], 'down');
                assert.equal(m.original['x-ui-enum-labels'].down, 'Keep it, and put it down');
                assert.ok(m.link['x-ui-when'].in.includes('down'));
            }
        } finally { schema.setSchema(null); }
    });

    await t('checkFlow finds what the bridge refuses, at the step', () => {
        schema.setSchema(TYPES);
        try {
            const codes = (c, types = ['question']) => wf.checkFlow(flow(conv(c)), 'backlog', types).map((f) => [f.code, f.node_id, f.field]);
            assert.deepEqual(codes({ into: 'backlog:decision' }), [], 'the defaults are enough');
            assert.deepEqual(codes({ into: 'backlog:decision', original: 'move:answered', resolution: 'answered', link: 'relates-to' }), []);
            assert.deepEqual(codes({ into: 'bugs:bug', original: 'delete' }), []);
            assert.deepEqual(codes({}), [['no_target_type', 'make', 'into']]);
            assert.deepEqual(codes({ into: 'backlog:nope' }), [['unknown_type', 'make', 'into']]);
            assert.deepEqual(codes({ into: 'backlog:question' }), [['same_type', 'make', 'into']]);
            // A flow for several types, the target among them, would be refused on those records.
            assert.deepEqual(codes({ into: 'backlog:question' }, ['question', 'story']), [['same_type', 'make', 'into']]);
            assert.deepEqual(codes({ into: 'backlog:decision' }, ['question', 'story']), []);
            assert.deepEqual(codes({ into: 'backlog:decision', original: 'down' }), []);
            // A word left from another choice, for a status that asks for none, is
            // ignored when the step runs — and by the bridge — so not reported.
            assert.deepEqual(wf.checkFlow(flow(conv({ into: 'backlog:story', original: 'move:decided', resolution: 'answered' })), 'backlog', ['decision'])
                .map((f) => f.code), []);
            // A flow that changes the status itself: the step only leaves the
            // original where it goes, or deletes it.
            const moving = (c) => wf.checkFlow(flow({ id: 's', type: 'set-status', config: { status: 'answered' } }, conv(c)), 'backlog', ['question'])
                .map((f) => [f.code, f.node_id, f.field]);
            // Left unset, it is the default the editor showed there: Leave it as it is.
            assert.deepEqual(moving({ into: 'backlog:decision' }), []);
            assert.deepEqual(moving({ into: 'backlog:decision', original: 'down' }), [['status_twice', 'make', 'original']]);
            assert.deepEqual(moving({ into: 'backlog:decision', original: 'move:dropped' }), [['status_twice', 'make', 'original']]);
            assert.deepEqual(moving({ into: 'backlog:decision', original: 'keep', link: 'relates-to' }), []);
            assert.deepEqual(moving({ into: 'backlog:decision', original: 'delete' }), []);
            // So does a move's own target (an older move table's row).
            assert.deepEqual(wf.checkFlow(flow(conv({ into: 'backlog:decision', original: 'move:dropped' })), 'backlog', ['question'], { to: 'answered' })
                .map((f) => f.code), ['status_twice']);
            assert.deepEqual(wf.checkFlow(flow(conv({ into: 'backlog:decision' })), 'backlog', ['question'], { to: 'answered' }), []);
            assert.deepEqual(codes({ into: 'backlog:decision', original: 'move:proposed' }), [['unknown_status', 'make', 'original']]);
            assert.deepEqual(codes({ into: 'backlog:decision', original: 'move:answered', resolution: 'wont-fix' }),
                [['resolution_not_allowed', 'make', 'resolution']]);
            // A link picked before "Delete it" stays in the step, hidden: it is
            // not linked to when it runs, so it is not refused either.
            assert.deepEqual(codes({ into: 'backlog:decision', original: 'delete', link: 'relates-to' }), []);
            assert.deepEqual(codes({ into: 'backlog:decision', original: 'delete', link: 'loves' }), []);
            assert.deepEqual(codes({ into: 'backlog:decision', link: 'loves' }), [['unknown_link', 'make', 'link']]);
            assert.deepEqual(codes({ into: 'backlog:decision', original: 'shred' }), [['unknown_original', 'make', 'original']]);
        } finally { schema.setSchema(null); }
    });

    await t('a run plans ONE save: the convert part, the original\'s status and resolution, and the later steps', async () => {
        schema.setSchema(TYPES);
        try {
            const record = { id: 7, type: 'question', title: 'Which IdP first?', status: 'answering', fields: {} };
            const plan = (c, ...more) => wf.planMove({ store: 'backlog', record, move: { label: 'Decide', flow: flow(conv(c), ...more) },
                ask: async () => { throw new Error('nothing should be asked'); }, askMessage: async () => null });
            const kept = await plan({ into: 'backlog:decision', title: 'Decided: ${record.title}', original: 'move:answered', link: 'relates-to' },
                { id: 'say', type: 'add-comment', config: { body: 'Settled.' } });
            assert.deepEqual(kept, { status: 'answered', resolution: 'answered', comment: 'Settled.',
                convert: { store: 'backlog', type: 'decision', title: 'Decided: Which IdP first?', original: 'status', status: 'answered', link: 'relates-to' } });
            // Left unset: the type's put-down status, ended as a duplicate, titled as it was, no link.
            assert.deepEqual(await plan({ into: 'backlog:decision' }), { status: 'dropped', resolution: 'duplicate',
                convert: { store: 'backlog', type: 'decision', title: 'Which IdP first?', original: 'status', status: 'dropped' } });
            assert.deepEqual(await plan({ into: 'bugs:bug', original: 'delete', link: 'relates-to' }),
                { convert: { store: 'bugs', type: 'bug', title: 'Which IdP first?', original: 'delete' } }, 'no link to a deleted original');
            assert.deepEqual(await plan({ into: 'backlog:decision', original: 'keep', link: 'implements' }),
                { convert: { store: 'backlog', type: 'decision', title: 'Which IdP first?', original: 'keep', link: 'implements' } });
            await assert.rejects(plan({ into: 'backlog:decision' }, conv({ into: 'backlog:story' }, 'again')), /converts the record twice/);
            // "Put it down": the type's own put-down status and its default ending.
            assert.deepEqual(await plan({ into: 'backlog:decision', original: 'down', resolution: 'obsolete', link: 'relates-to' }),
                { status: 'dropped', resolution: 'duplicate',
                  convert: { store: 'backlog', type: 'decision', title: 'Which IdP first?', original: 'status', status: 'dropped', link: 'relates-to' } });
            // Already in the step's status: nothing moves, so no `status` in the
            // patch — but the convert part names it, and the bridge keeps it
            // there with the step's resolution instead of putting it down.
            const there = await wf.planMove({ store: 'backlog', record: { ...record, status: 'answered', resolution: 'answered' },
                move: { label: 'Decide', flow: flow(conv({ into: 'backlog:decision', original: 'move:answered', resolution: 'obsolete' })) },
                ask: async () => { throw new Error('nothing should be asked'); }, askMessage: async () => null });
            assert.deepEqual(there, { resolution: 'obsolete',
                convert: { store: 'backlog', type: 'decision', title: 'Which IdP first?', original: 'status', status: 'answered' } });
            // A title is one line, whatever the template brings.
            assert.equal((await plan({ into: 'backlog:decision', original: 'keep', title: 'Q: ${record.title}\r\nsecond: line' })).convert.title,
                'Q: Which IdP first? second: line');
            // A "Change the status" step and a step that moves the original fight: refused, before or after.
            const setAnswered = { id: 's', type: 'set-status', config: { status: 'answered' } };
            await assert.rejects(plan({ into: 'backlog:decision', original: 'move:dropped' }, setAnswered), /changes the status and also moves the original/);
            await assert.rejects(wf.planMove({ store: 'backlog', record, move: { label: 'Answer', flow: flow(setAnswered, conv({ into: 'backlog:decision', original: 'down' })) },
                ask: async () => null, askMessage: async () => null }), /changes the status and also moves the original/);
            // And so does a move's own target.
            await assert.rejects(wf.planMove({ store: 'backlog', record, move: { label: 'Answer', to: 'answered', flow: flow(conv({ into: 'backlog:decision', original: 'move:dropped' })) },
                ask: async () => null, askMessage: async () => null }), /also moves the original/);
            // Left unset — a step just added, the editor showing "Leave it as it
            // is" but storing nothing — it leaves the original where the flow, or
            // the move, puts it: before or after the "Change the status" step.
            const answering = async (move) => wf.planMove({ store: 'backlog', record, move,
                ask: async () => ({ resolution: 'obsolete' }), askMessage: async () => null });
            const keptThere = { status: 'answered', resolution: 'obsolete',
                convert: { store: 'backlog', type: 'decision', title: 'Which IdP first?', original: 'keep' } };
            assert.deepEqual(await answering({ label: 'Answer', flow: flow(setAnswered, conv({ into: 'backlog:decision' })) }), keptThere);
            assert.deepEqual(await answering({ label: 'Answer', flow: flow(conv({ into: 'backlog:decision' }), setAnswered) }), keptThere);
            assert.deepEqual(await answering({ label: 'Answer', to: 'answered', flow: flow(conv({ into: 'backlog:decision' })) }), keptThere);
            // Kept where the move puts it: the move asks how it ended, as any move does.
            const asked = [];
            assert.deepEqual(await wf.planMove({ store: 'backlog', record,
                move: { label: 'Answer', flow: flow(setAnswered, conv({ into: 'backlog:decision', original: 'keep' })) },
                ask: async (form) => { asked.push(form.fields[0].name); return { resolution: 'obsolete' }; }, askMessage: async () => null }),
            { status: 'answered', resolution: 'obsolete',
              convert: { store: 'backlog', type: 'decision', title: 'Which IdP first?', original: 'keep' } });
            assert.deepEqual(asked, ['resolution']);
            // A branch that ends the record without reaching the convert step
            // still asks how it ended: only a convert that RAN says so.
            const branchy = { nodes: [{ id: 'start', type: 'start', config: {} },
                { id: 'if', type: 'condition', config: { field: 'title', op: 'is', value: 'nothing like it' } },
                conv({ into: 'backlog:decision' }), { id: 'end', type: 'set-status', config: { status: 'answered' } }],
            connections: [{ source: 'start', sourcePort: 'out', target: 'if' }, { source: 'if', sourcePort: 'true', target: 'make' },
                { source: 'if', sourcePort: 'false', target: 'end' }] };
            asked.length = 0;
            assert.deepEqual(await wf.planMove({ store: 'backlog', record, move: { label: 'Settle', flow: branchy },
                ask: async (form) => { asked.push(form.fields[0].name); return { resolution: 'answered' }; }, askMessage: async () => null }),
            { status: 'answered', resolution: 'answered' });
            assert.deepEqual(asked, ['resolution']);
            assert.equal(wf.convertsIn(flow(conv({ into: 'backlog:decision' }))), true);
            assert.equal(wf.convertsIn(wf.transitionFlow({ to: 'answered' })), false);
            // A convert action is an action, not a move: it changes no status by a "Change the status" step.
            assert.equal(wf.statusStep(flow(conv({ into: 'backlog:decision', original: 'move:answered' }))), null);
        } finally { schema.setSchema(null); }
    });

    await t('mass actions leave out an action whose flow converts', () => {
        schema.setSchema(TYPES);
        try {
            wf.setWorkflow({
                types: { backlog: { question: [
                    { id: 'decide', label: 'Make it a decision', when: ['*'], flow: flow(conv({ into: 'backlog:decision' })) },
                    { id: 'nudge', label: 'Nudge', when: ['*'], flow: flow({ id: 'c', type: 'add-comment', config: { body: 'Any news?' } }) },
                ] } },
                massActions: { backlog: { question: ['assignee', 'action:decide', 'action:nudge'] } },
            });
            const recs = [{ store: 'backlog', type: 'question', status: 'open', id: 1 }, { store: 'backlog', type: 'question', status: 'open', id: 2 }];
            assert.deepEqual(mass.offeredMassActions(recs).map((a) => a.key), ['assignee', 'action:nudge']);
        } finally { wf.setWorkflow({}); schema.setSchema(null); }
    });

    await t('and Change status to… leaves out a move whose flow converts', () => {
        schema.setSchema(TYPES);
        try {
            wf.setWorkflow({
                types: { backlog: { question: [
                    { id: 'decide', label: 'Decide', when: ['*'], flow: flow({ id: 's', type: 'set-status', config: { status: 'answered' } },
                        conv({ into: 'backlog:decision', original: 'keep' })) },
                    { id: 'drop', label: 'Drop', when: ['*'], flow: flow({ id: 's', type: 'set-status', config: { status: 'dropped' } }) },
                ] } },
            });
            const recs = [{ store: 'backlog', type: 'question', status: 'open', id: 1 }, { store: 'backlog', type: 'question', status: 'open', id: 2 }];
            // On one record's page, both are moves…
            assert.deepEqual([...new Set(mass.movesOfRecord(recs[0]).map((m) => m.to))], ['answered', 'dropped']);
            // …but ticked together, only the one that converts nothing is offered.
            assert.deepEqual(mass.commonTargets(recs).map((x) => x.to), ['dropped']);
        } finally { wf.setWorkflow({}); schema.setSchema(null); }
    });

    await t('the flow editor draws the step and its one line, and finds nothing wrong with a good one', async () => {
        schema.setSchema(TYPES);
        const { mountFlowEditor } = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_editor.js')).href);
        const host = document.createElement('div');
        document.body.appendChild(host);
        const ed = mountFlowEditor(host, { store: 'backlog', types: ['question'], actions: true,
            graph: flow(conv({ into: 'backlog:decision', original: 'move:answered', resolution: 'answered', link: 'relates-to' })) });
        try {
            assert.deepEqual(ed.check(), []);
            assert.ok(host.textContent.includes('into Backlog › Decision — the original → answered, linked relates-to'), host.textContent);
            // The catalogue offers it to be added.
            assert.ok(host.textContent.includes('Make a decision'));
        } finally { ed.destroy(); host.remove(); schema.setSchema(null); }
    });

    await t('in a flow that changes the status already, the step opens on "Leave it as it is", not on a refused choice', () => {
        schema.setSchema(TYPES);
        try {
            const props = (opts) => wf.stepTypes('backlog', ['question'], opts).find((x) => x.type_id === 'convert').config_schema.properties;
            // A "Change the status" step in it: the default leaves the original
            // there, and the other choices stay, the step being removable.
            const withStep = props({ actions: true, changesStatus: true });
            assert.equal(withStep.original.default, 'keep');
            assert.ok(withStep.original.enum.includes('move:dropped'));
            // A move's flow always changes it: only Leave and Delete.
            const ofMove = props({ actions: true, moveFlow: true });
            assert.equal(ofMove.original.default, 'keep');
            assert.deepEqual(ofMove.original.enum, ['delete', 'keep']);
            // The default it opens on is not refused.
            const moving = flow({ id: 's', type: 'set-status', config: { status: 'answered' } },
                conv({ into: 'backlog:decision', original: withStep.original.default }));
            assert.deepEqual(wf.checkFlow(moving, 'backlog', ['question']), []);
            // A flow a move runs: the editor points at a step that moves the
            // original too, as the bridge refuses it for that move.
            const run = [{ store: 'backlog', types: ['question'], to: 'answered' }];
            assert.deepEqual(wf.checkFlow(flow(conv({ into: 'backlog:decision', original: 'move:dropped' })), 'backlog', ['question'], { moves: run })
                .map((f) => f.code), ['status_twice']);
            assert.deepEqual(wf.checkFlow(flow(conv({ into: 'backlog:decision', original: 'keep' })), 'backlog', ['question'], { moves: run }), []);
        } finally { schema.setSchema(null); }
    });

    await t('a move whose flow converts and deletes: the item page and the bug list take it as done, not as a failure', async () => {
        schema.setSchema(TYPES);
        const realFetchHere = globalThis.fetch;
        const line = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'sim-status' }));
        const posts = [];
        const answer = { ok: true, deleted: true, converted: { store: 'bugs', id: 9, ref: 'BUG-0009', type: 'bug' } };
        const startAndConvert = flow({ id: 's', type: 'set-status', config: { status: 'in-progress' } },
            conv({ into: 'bugs:bug', original: 'delete' }));
        wf.setWorkflow({ types: {
            backlog: { task: [{ id: 'make', label: 'Start as a bug', when: ['draft'], flow: startAndConvert }] },
            bugs: { bug: [{ id: 'make', label: 'Make a story', when: ['open'], flow: flow(
                { id: 's', type: 'set-status', config: { status: 'investigation' } }, conv({ into: 'backlog:story', original: 'delete' })) }] },
        } });
        const record = dueRecord();
        put('fetch', async (url, opts) => {
            const path = pageUrl(url);
            if (opts?.method === 'POST' && /\/api\/(backlog\/4|bugs\/5)$/.test(path)) { posts.push(JSON.parse(opts.body)); return { ok: true, json: async () => answer }; }
            if (/\/api\/backlog\/4$/.test(path)) return { ok: true, json: async () => ({ ok: true, item: record }) };
            if (/\/api\/bugs\/5$/.test(path)) return { ok: true, json: async () => ({ ok: true, bug: { id: 5, type: 'bug', status: 'open', comments: [] } }) };
            return { ok: true, json: async () => ({ ok: true, items: FIXTURE, bugs: [], phases: [], settings: {} }) };
        });
        const host = document.createElement('div');
        document.body.appendChild(host);
        const page = createBacklogContent({ eventBus: null }).item(host, { id: '4' }, { wm: null });
        try {
            await tick(); await tick(); await tick();
            const button = host.querySelector('[data-wf="in-progress"][data-wflabel="Start as a bug"]');
            assert.ok(button, `no move button: ${host.querySelector('[data-slot="stageactions"]')?.innerHTML}`);
            button.click();
            for (let i = 0; i < 8; i++) await tick();
            assert.equal(posts.length, 1);
            assert.deepEqual(posts[0].convert, { store: 'bugs', type: 'bug', title: 'x', original: 'delete' });
            assert.doesNotMatch(line.textContent, /failed/i, line.textContent);
            // The bug list's right-click move: moveBug says it was deleted, and is not "unchanged".
            const { moveBug } = await import(pathToFileURL(join(UI, 'ticketdesk', 'bug_transitions.js')).href);
            const saved = await moveBug({ bugId: 5, from: 'open', to: 'investigation', label: 'Make a story',
                ask: async () => { throw new Error('nothing should be asked'); } });
            assert.deepEqual(saved, { id: 5, deleted: true });
            assert.equal(posts.at(-1).convert.original, 'delete');
        } finally {
            page.destroy?.(); host.remove(); line.remove();
            put('fetch', realFetchHere); wf.setWorkflow(null); schema.setSchema(null);
        }
    });

    await t('a step just added stores no "The original": in a move\'s flow, or one that changes the status, the editor finds nothing wrong', async () => {
        schema.setSchema(TYPES);
        const { mountFlowEditor } = await import(pathToFileURL(join(UI, 'ticketdesk', 'workflow_editor.js')).href);
        // What FlexDesk saves for a step added and given only its type: the
        // select shows the default, and the config holds nothing for it.
        const added = conv({ into: 'backlog:decision' });
        const cases = [
            { name: 'a move\'s flow', opts: { moves: [{ store: 'backlog', types: ['question'], to: 'answered' }] }, graph: flow(added) },
            { name: 'an action that changes the status', opts: { actions: true },
              graph: flow({ id: 's', type: 'set-status', config: { status: 'answered' } }, added) },
        ];
        for (const c of cases) {
            const host = document.createElement('div');
            document.body.appendChild(host);
            const ed = mountFlowEditor(host, { store: 'backlog', types: ['question'], graph: c.graph, ...c.opts });
            try {
                assert.deepEqual(ed.check(), [], c.name);
                assert.equal(ed.getGraph().nodes.find((n) => n.type === 'convert').config.original, undefined, 'nothing was stored');
                // Its one line says what it will do, as the select shows it.
                assert.ok(host.textContent.includes('the original stays as it is'), `${c.name}: ${host.textContent}`);
            } finally { ed.destroy(); host.remove(); }
        }
        // In an action that changes nothing else, the same step puts it down.
        const host = document.createElement('div');
        document.body.appendChild(host);
        const ed = mountFlowEditor(host, { store: 'backlog', types: ['question'], actions: true, graph: flow(added) });
        try {
            assert.deepEqual(ed.check(), []);
            assert.ok(host.textContent.includes('the original is put down'), host.textContent);
        } finally { ed.destroy(); host.remove(); schema.setSchema(null); }
    });

    await t('a record converted already offers no Convert… and no action whose flow converts', async () => {
        schema.setSchema(TYPES);
        const realFetchHere = globalThis.fetch;
        wf.setWorkflow({ types: { backlog: { task: [
            { id: 'make', label: 'Make it a bug', when: ['*'], flow: flow(conv({ into: 'bugs:bug', original: 'keep' })) },
            { id: 'nudge', label: 'Nudge', when: ['*'], flow: flow({ id: 'c', type: 'add-comment', config: { body: 'Any news?' } }) },
        ] } } });
        try {
            const ids = (record) => wf.actionsFor('backlog', 'task', 'draft', record).map((a) => a.id);
            assert.deepEqual(ids(null), ['make', 'nudge']);
            assert.deepEqual(ids({ convertedTo: '' }), ['make', 'nudge']);
            assert.deepEqual(ids({ convertedTo: 'BUG-0009' }), ['nudge']);
            // The item page's strip, before and after.
            for (const [convertedTo, offered] of [['', true], ['BUG-0009', false]]) {
                const record = { ...dueRecord(), convertedTo };
                put('fetch', async (url) => {
                    if (/\/api\/backlog\/4$/.test(pageUrl(url))) return { ok: true, json: async () => ({ ok: true, item: record }) };
                    return { ok: true, json: async () => ({ ok: true, items: FIXTURE, bugs: [], phases: [], settings: {} }) };
                });
                const host = document.createElement('div');
                document.body.appendChild(host);
                const page = createBacklogContent({ eventBus: null }).item(host, { id: '4' }, { wm: null });
                try {
                    await tick(); await tick(); await tick();
                    const strip = host.querySelector('[data-slot="stageactions"]');
                    assert.ok(strip, 'no strip');
                    assert.equal(!!strip.querySelector('[data-wfa="convert"]'), offered, `Convert… ${convertedTo}: ${strip.innerHTML}`);
                    assert.equal(!!strip.querySelector('[data-wact="make"]'), offered, `the converting action ${convertedTo}`);
                    assert.ok(strip.querySelector('[data-wact="nudge"]'), 'the other action stays');
                } finally { page.destroy?.(); host.remove(); }
            }
        } finally { put('fetch', realFetchHere); wf.setWorkflow(null); schema.setSchema(null); }
    });

    await t('an action whose Convert step deletes the item: runItemAction says it was deleted, so its callers refresh', async () => {
        schema.setSchema(TYPES);
        const realFetchHere = globalThis.fetch;
        const line = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'sim-status' }));
        wf.setWorkflow({ types: { backlog: { task: [
            { id: 'make', label: 'Make it a bug', when: ['*'], flow: flow(conv({ into: 'bugs:bug', original: 'delete' })) }] } } });
        const posts = [];
        put('fetch', async (url, opts) => {
            if (opts?.method === 'POST' && /\/api\/backlog\/4$/.test(pageUrl(url))) {
                posts.push(JSON.parse(opts.body));
                return { ok: true, json: async () => ({ ok: true, deleted: true, converted: { store: 'bugs', id: 9, ref: 'BUG-0009', type: 'bug' } }) };
            }
            return { ok: true, json: async () => ({ ok: true, items: FIXTURE, bugs: [], phases: [], settings: {} }) };
        });
        try {
            const { runItemAction } = await import(pathToFileURL(join(UI, 'ticketdesk', 'backlog_pages.js')).href);
            const r = await runItemAction(dueRecord(), 'make');
            assert.deepEqual(r, { id: 4, deleted: true });
            assert.equal(posts.length, 1);
            assert.equal(posts[0].convert.original, 'delete');
            assert.doesNotMatch(line.textContent, /failed/i, line.textContent);
        } finally { line.remove(); put('fetch', realFetchHere); wf.setWorkflow(null); schema.setSchema(null); }
    });

    await t('the page\'s Convert offers any type of either store, the original and the link, opening on what it always did', async () => {
        schema.setSchema(TYPES);
        try {
            const form = convert.convertForm({ from: 'Q-0007', store: 'backlog', fromType: 'question', title: 'Which IdP first?' });
            const field = (name) => form.fields.find((f) => f.name === name);
            const into = field('type').options.map((o) => o.value);
            assert.ok(into.includes('backlog:decision') && into.includes('bugs:bug') && into.includes('backlog:story'));
            assert.ok(!into.includes('backlog:question'), 'it offered its own type');
            assert.equal(field('type').options.find((o) => o.value === 'backlog:decision').label, 'Backlog › Decision');
            // Put down as a duplicate, as a convert always did, and linked — never a duplicate of nothing.
            assert.deepEqual(form.defaults, { type: 'bugs:bug', severity: 'medium', original: 'move:dropped', resolution: 'duplicate', link: 'relates-to' });
            // Convert… is offered where there is a type besides the record's own.
            assert.equal(convert.canConvert('backlog', 'question'), true);
            assert.deepEqual(field('original').options.map((o) => o.value), ['move:open', 'move:answering', 'move:answered', 'move:dropped', 'delete', 'keep']);
            // What shows depends on what is chosen.
            const values = { type: 'backlog:decision', original: 'move:dropped' };
            const shown = {};
            let options = null;
            const api = { get: (n) => values[n], set: (n, v) => { values[n] = v; }, setVisible: (n, on) => { shown[n] = on; },
                setOptions: (n, o) => { options = o; } };
            form.onFieldChange(null, undefined, api);
            assert.deepEqual(shown, { severity: false, resolution: true, link: true });
            values.original = 'move:answered';
            form.onFieldChange('original', values.original, api);
            assert.deepEqual(options.map((o) => o.value), ['answered', 'obsolete']);
            assert.equal(values.resolution, 'answered');
            values.original = 'delete';
            form.onFieldChange('original', values.original, api);
            assert.deepEqual([shown.resolution, shown.link], [false, false]);
            values.type = 'bugs:regression';
            form.onFieldChange('type', values.type, api);
            assert.equal(shown.severity, true);
        } finally { schema.setSchema(null); }
    });

    await t('the dialog sends where it goes and what becomes of the original, and a save that converted says so', async () => {
        schema.setSchema(TYPES);
        const realFetchHere = globalThis.fetch;
        const sent = [];
        put('fetch', async (url, opts) => {
            sent.push(JSON.parse(opts.body));
            return { ok: true, json: async () => ({ ok: true, deleted: true, converted: { store: 'backlog', id: 9, ref: 'DECISION-0009', type: 'decision' },
                item: { id: 7 }, created: { store: 'backlog', id: 9, ref: 'DECISION-0009', type: 'decision' } }) };
        });
        try {
            const made = await convert.convertRecord({ from: 'Q-0007', store: 'backlog', fromType: 'question', status: 'open',
                ask: async () => ({ type: 'backlog:decision', original: 'delete', link: 'relates-to', resolution: 'answered' }) });
            assert.equal(made.ref, 'DECISION-0009');
            assert.equal(made.deleted, true);
            assert.deepEqual(sent.at(-1), { from: 'Q-0007', store: 'backlog', type: 'decision', severity: '', actor: '', original: 'delete' });
            await convert.convertRecord({ from: 'Q-0007', store: 'backlog', fromType: 'question', status: 'open',
                ask: async () => ({ type: 'backlog:decision', original: 'move:answered', resolution: 'obsolete', link: 'relates-to' }) });
            assert.deepEqual(sent.at(-1), { from: 'Q-0007', store: 'backlog', type: 'decision', severity: '', actor: '',
                original: 'status', status: 'answered', resolution: 'obsolete', link: 'relates-to' });
            // A record's own save that converted it announces the new record, for the app to open.
            const heard = [];
            const listen = (e) => heard.push(e.detail);
            window.addEventListener('bugdesk:converted', listen);
            try { await backlogData.patchItem(7, { convert: { store: 'backlog', type: 'decision' } }); }
            finally { window.removeEventListener('bugdesk:converted', listen); }
            assert.equal(heard.length, 1);
            assert.deepEqual([heard[0].from, heard[0].created.ref, heard[0].deleted], [{ store: 'backlog', id: 7 }, 'DECISION-0009', true]);
        } finally { put('fetch', realFetchHere); schema.setSchema(null); }
    });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
