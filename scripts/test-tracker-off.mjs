/**
 * test-tracker-off.mjs — the Tracker switched off for you (STORY-0043), in a
 * process of its own.
 *
 * Which chips exist is read ONCE, at module load (tiling/kind_taxonomy.js), so
 * the page config here says what /api/config says when a person has switched
 * the Tracker off: a tracker path, `available: false`, `switchedOff: true`. The
 * help, the tile notes and the switch itself read the config at call time, so
 * those are also checked with the Tracker on, and with it off for the machine.
 *
 * Needs jsdom, so the same node as test-dom.mjs (>= 22.12).
 */

import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { installFlexdeskAliases } from './flexdesk-aliases.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const UI = join(ROOT, 'ui', 'js');

installFlexdeskAliases();

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'http://127.0.0.1/p/demo/' });
const put = (key, value) => Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
put('window', dom.window);
for (const key of ['document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent',
                   'MouseEvent', 'KeyboardEvent', 'PointerEvent', 'getComputedStyle', 'location']) {
    if (dom.window[key]) put(key, dom.window[key]);
}
put('localStorage', dom.window.localStorage);
put('requestAnimationFrame', (fn) => setTimeout(() => fn(Date.now()), 0));
put('cancelAnimationFrame', (id) => clearTimeout(id));
class NoopObserver { observe() {} unobserve() {} disconnect() {} }
for (const key of ['ResizeObserver', 'IntersectionObserver']) { put(key, NoopObserver); dom.window[key] = NoopObserver; }

// A project page whose person has switched the Tracker off.
const OFF = { available: false, base: '/t/', path: '/home/x/tracker', switchedOff: true, machineOff: false };
const ON = { available: true, base: '/t/', path: '/home/x/tracker', switchedOff: false, machineOff: false };
const MACHINE_OFF = { available: false, base: '/t/', path: '/home/x/tracker', switchedOff: false, machineOff: true };
dom.window.__BUGDESK_CONFIG__ = {
    mode: 'bugs', app: 'bugdesk', humanAuthor: 'alice', agentAuthor: 'alice_agent',
    store: { kind: 'project', name: 'demo', hasBugs: true, hasBacklog: true, base: '/p/demo/' },
    tracker: { ...OFF },
};
const setTracker = (t) => { dom.window.__BUGDESK_CONFIG__.tracker = { ...t }; };

const calls = [];
let answer = { ok: true, preferences: { tracker: false }, tracker: OFF };
put('fetch', async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    return { ok: !!answer.ok, status: answer.ok ? 200 : 409, json: async () => answer };
});

let pass = 0, fail = 0;
const t = async (name, fn) => {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (err) { console.error(`  FAIL ${name}\n       ${err.stack || err.message}`); fail++; }
};
const mod = (p) => import(pathToFileURL(join(UI, p)).href);

const tax = await mod('tiling/kind_taxonomy.js');
const help = await mod('help/help_service.js');
const resolve = await mod('dashboards/resolve.js');
const identity = await mod('core/app_identity.js');
const setting = await mod('ticketdesk/tracker_setting.js');

console.log('\nThe Tracker switched off for you (STORY-0043)');

await t('no Tracker chip: Bugs and Backlog are the top bar, so F1 and F2 are theirs', () => {
    assert.equal(tax.MERGED_TRACKER, false);
    assert.deepEqual(tax.taxonomy.topNavEntries().map((e) => e.kind), ['bugs-home', 'backlog-home']);
    // Kept as kinds, without a chip, so a saved tracker tab says it is switched
    // off rather than being dropped from the layout.
    for (const k of ['tracker', 'tracker-tickets', 'tracker-item', 'tracker-new', 'tracker-dashboard']) {
        const meta = tax.taxonomy.meta(k);
        assert.ok(meta, `${k} is no longer a kind, so a saved tab of it is dropped`);
        assert.ok(!meta.isTopNav, `${k} is a chip`);
        assert.equal(meta.topNav, 'home');
    }
    assert.deepEqual([...tax.DASHBOARD_SECTIONS], ['bugs', 'backlog'], 'the Tracker still has a dashboards rail');
});

await t('the help offers no Tracker topic, and its pages and keys leave it out', async () => {
    const svc = help.getHelpService();
    assert.ok(!('tracker' in svc.getTopics()), 'the Tracker topic is offered');
    assert.deepEqual(svc.searchTopics('ticketdesk'), [], 'search still finds the Tracker topic');
    await assert.rejects(svc.loadTopic('tracker'), /Unknown help topic/);
    const md = async (id) => (await svc.loadTopic(id)).markdown;
    const start = await md('getting-started');
    assert.ok(!start.includes('| **Tracker** |'), 'Getting started lists the Tracker chip');
    assert.match(start, /A missing page moves the later ones up a key\. The Tracker is switched off for you\. Switch it back on under Settings › You › Behaviour › Tracker\./);
    assert.ok(!/tracker\) plus every command/.test(start), 'the palette still searches the tracker');
    const keys = await md('keyboard-shortcuts');
    assert.match(keys, /\(Bugs, Backlog\) \| \*\*F1 … F2\*\* \|/);
    assert.ok(!/F1 … F3/.test(keys));
    const dash = await md('dashboards');
    assert.ok(!/Tracker|tracker tickets/.test(dash), 'Dashboards still names the Tracker');
});

await t('every help edit still matches its topic, so none can silently stop applying', () => {
    for (const [id, edits] of Object.entries(help.TRACKER_OFF_EDITS)) {
        for (const [from] of edits) assert.ok(help.HELP_TOPICS[id].markdown.includes(from), `${id} no longer says: ${from}`);
    }
});

await t('a tile over tracker records says the Tracker is switched off, and where to switch it on', () => {
    const r = resolve.check(null, { source: 'tracker', plot: 'count', field: 'assignee' });
    assert.match(r.empty, /switched off for you/);
    assert.match(r.empty, /Settings › You › Behaviour › Tracker/);
    assert.match(identity.trackerOffReason(), /switched off for you/);
});

await t('switched off for the machine, the note names projects.toml', () => {
    setTracker(MACHINE_OFF);
    try {
        assert.match(resolve.check(null, { source: 'tracker' }).empty, /enabled = false under \[tracker\] in projects\.toml/);
    } finally { setTracker(OFF); }
});

await t('with the Tracker on, the help lists it again (F1 … F3) and offers its topic', async () => {
    setTracker(ON);
    try {
        const svc = new help.HelpService();
        assert.ok('tracker' in svc.getTopics());
        assert.match((await svc.loadTopic('keyboard-shortcuts')).markdown, /F1 … F3/);
        assert.match((await svc.loadTopic('tracker')).markdown, /Settings › You › Behaviour › Tracker/);
        assert.equal(identity.trackerOffReason(), null);
    } finally { setTracker(OFF); }
});

await t('the switch: on and changeable normally, off when you switched it off', () => {
    assert.deepEqual(setting.trackerSwitchState({ mode: 'bugs', tracker: ON }), { offered: true, on: true, disabled: false, note: '' });
    assert.deepEqual(setting.trackerSwitchState({ mode: 'bugs', tracker: OFF }), { offered: true, on: false, disabled: false, note: '' });
});

await t('the switch: disabled under projects.toml\'s hard off and with no tracker; not offered in TicketDesk', () => {
    const hard = setting.trackerSwitchState({ mode: 'bugs', tracker: MACHINE_OFF });
    assert.equal(hard.on, false); assert.equal(hard.disabled, true); assert.match(hard.note, /projects\.toml/);
    const none = setting.trackerSwitchState({ mode: 'bugs', tracker: { available: false, path: null } });
    assert.equal(none.disabled, true); assert.match(none.note, /No tracker is set up/);
    assert.equal(setting.trackerSwitchState({ mode: 'tracker', tracker: { available: true, path: '/x' } }).offered, false);
});

const host = document.createElement('div');
document.body.appendChild(host);
const toggle = () => host.querySelector('[data-slot="tracker-toggle"]');
const tick = () => new Promise((r) => setTimeout(r, 0));

await t('Cancel on the confirm leaves the Tracker as it was and saves nothing', async () => {
    let asked = null, reloaded = 0;
    const stop = setting.mountTrackerSetting(host, {
        confirm: async (o) => { asked = o; return false; }, reload: () => { reloaded++; },
    });
    assert.equal(toggle().getAttribute('aria-checked'), 'false', 'switched off, the switch shows on');
    const before = calls.length;
    toggle().click();
    await tick(); await tick();
    assert.match(asked.title, /Switch the Tracker on/);
    assert.match(asked.message, /reloads/);
    assert.equal(calls.length, before, 'saved on Cancel');
    assert.equal(reloaded, 0);
    stop();
});

await t('OK saves your preference (on clears it back to the default) and reloads', async () => {
    let reloaded = 0;
    answer = { ok: true, preferences: {}, tracker: ON };
    const stop = setting.mountTrackerSetting(host, { confirm: async () => true, reload: () => { reloaded++; } });
    toggle().click();
    await tick(); await tick(); await tick();
    const last = calls.at(-1);
    assert.equal(last.method, 'POST');
    assert.match(last.url, /personal\/preferences$/);
    assert.deepEqual(last.body, { tracker: null });
    assert.equal(reloaded, 1);
    stop();
});

await t('switching off asks with "nothing is deleted" and posts tracker: false', async () => {
    let asked = null, reloaded = 0;
    dom.window.__BUGDESK_CONFIG__.tracker = { ...ON };
    const cfg = (await mod('ticketdesk/instance.js')).CONFIG;
    cfg.tracker = { ...ON };
    answer = { ok: true, preferences: { tracker: false }, tracker: OFF };
    const stop = setting.mountTrackerSetting(host, { confirm: async (o) => { asked = o; return true; }, reload: () => { reloaded++; } });
    assert.equal(toggle().getAttribute('aria-checked'), 'true');
    toggle().click();
    await tick(); await tick(); await tick();
    assert.match(asked.message, /Nothing is deleted/);
    assert.deepEqual(calls.at(-1).body, { tracker: false });
    assert.equal(reloaded, 1);
    stop();
});

await t('a refused save says so and does not reload', async () => {
    let reloaded = 0;
    answer = { ok: false, error: 'no user profile yet' };
    const stop = setting.mountTrackerSetting(host, { confirm: async () => true, reload: () => { reloaded++; } });
    toggle().click();
    await tick(); await tick(); await tick();
    assert.equal(reloaded, 0);
    assert.match(host.textContent, /Not saved: no user profile yet/);
    stop();
});

await t('with projects.toml\'s hard off the switch cannot be pressed', async () => {
    const cfg = (await mod('ticketdesk/instance.js')).CONFIG;
    cfg.tracker = { ...MACHINE_OFF };
    const stop = setting.mountTrackerSetting(host, { confirm: async () => { throw new Error('asked'); } });
    assert.equal(toggle().disabled, true);
    assert.match(host.textContent, /enabled = false under \[tracker\] in projects\.toml/);
    stop();
});

await t('Behaviour\'s Reset switches the Tracker back on, asking first; on already, it asks nothing', async () => {
    const cfg = (await mod('ticketdesk/instance.js')).CONFIG;
    cfg.tracker = { ...OFF };
    answer = { ok: true, preferences: {}, tracker: ON };
    let asked = null, reloaded = 0;
    assert.equal(await setting.resetTrackerSwitch({ confirm: async (o) => { asked = o; return true; }, reload: () => { reloaded++; } }), true);
    assert.match(asked.title, /Switch the Tracker on/);
    assert.deepEqual(calls.at(-1).body, { tracker: null });
    assert.equal(reloaded, 1);
    cfg.tracker = { ...ON };
    assert.equal(await setting.resetTrackerSwitch({ confirm: async () => { throw new Error('asked'); } }), false);
    cfg.tracker = { ...MACHINE_OFF };
    assert.equal(await setting.resetTrackerSwitch({ confirm: async () => { throw new Error('asked'); } }), false);
    const def = (await mod('core/settings.js')).BUGDESK_SETTINGS_SLICE.schema['bugdesk.tracker'];
    assert.equal(typeof def.reset, 'function', 'the Behaviour row has no reset');
});

await t('the switch-off and switch-on dialogs say it in plain paragraphs, with no tags showing (BUG-0024)', async () => {
    // The real FlexDesk dialog, so what is checked is what a person reads:
    // openConfirm sets the message as text, which is why markup showed.
    for (const next of [false, true]) {
        const before = calls.length;
        const pending = setting.switchTracker(next, { reload: () => { throw new Error('reloaded on Cancel'); } });
        await tick(); await tick();
        const body = [...document.querySelectorAll('.twm-modal__body--text')].at(-1);
        assert.ok(body, `no ${next ? 'switch-on' : 'switch-off'} dialog`);
        const text = body.textContent;
        assert.ok(!/<\/?[a-z][^>]*>/i.test(text), `the dialog shows tags: ${text}`);
        assert.match(text, next ? /^BugDesk reloads to bring the Tracker back/ : /^BugDesk reloads to take the Tracker out/);
        assert.match(text, /\n\n/, 'its two paragraphs run together');
        if (!next) assert.match(text, /\n\nNothing is deleted/);
        // FlexDesk's confirm is a fixed 380 by 180 and does not grow with its
        // text; about 170 characters is the four lines that fit without
        // scrolling. jsdom lays nothing out, so the length stands in for it.
        assert.ok(text.length <= 170, `the message is ${text.length} characters, too long to fit the dialog`);
        const cancel = [...document.querySelectorAll('button')].filter((b) => /^Cancel$/i.test(b.textContent.trim())).at(-1);
        assert.ok(cancel, 'no Cancel button');
        cancel.click();
        assert.equal(await pending, false);
        assert.equal(calls.length, before, 'Cancel saved something');
    }
});

await t('no confirm dialog in ui/js passes markup as its message, which it would show as text (BUG-0024)', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const files = readdirSync(UI, { recursive: true }).filter((f) => String(f).endsWith('.js')).map((f) => join(UI, String(f)));
    // A confirm is found by what it is given, not by the name it is called
    // under: switchTracker calls openConfirm as `ask`, and a test passes its
    // own. So every object literal with a confirmLabel counts. One pass over
    // the file keeps the braces of each object, skipping comments, strings,
    // regexes and template text so a brace or quote in them is not counted.
    const confirmObjects = (src) => {
        const out = [];
        const braces = []; // [start, isConfirm] of each open "{" in code
        const modes = ['code']; // 'code' or 'tpl'; "${" in a template pushes code
        let prev = '';
        for (let i = 0; i < src.length; i++) {
            const c = src[i];
            if (modes.at(-1) === 'tpl') {
                if (c === '\\') i++;
                else if (c === '`') { modes.pop(); prev = '`'; }
                else if (c === '$' && src[i + 1] === '{') { modes.push('code'); braces.push([i + 1, false, 'interp']); i++; }
                continue;
            }
            if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
            if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 1; if (i <= 0) break; continue; }
            if (c === '\'' || c === '"') {
                for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
                prev = c; continue;
            }
            if (c === '`') { modes.push('tpl'); continue; }
            if (c === '/' && (prev === '' || '(,=:[!&|?{};'.includes(prev))) {
                // A regex literal, up to its closing slash outside a [class].
                let cls = false;
                for (i++; i < src.length; i++) {
                    if (src[i] === '\\') i++;
                    else if (src[i] === '[') cls = true;
                    else if (src[i] === ']') cls = false;
                    else if (src[i] === '/' && !cls) break;
                }
                prev = '/'; continue;
            }
            if (c === '{') braces.push([i, false, 'obj']);
            else if (c === '}') {
                const open = braces.pop();
                if (open?.[2] === 'interp') { modes.pop(); continue; }
                if (open?.[1]) out.push(src.slice(open[0], i + 1));
            } else if (c === 'c' && src.startsWith('confirmLabel', i) && !/\w/.test(src[i - 1] || '') && braces.length) {
                braces.at(-1)[1] = true;
            }
            if (!/\s/.test(c)) prev = c;
        }
        return out;
    };
    // A message held in a variable (`message,` or `message: what`) is checked
    // where that variable is set, in the same file.
    const messageText = (src, obj) => {
        const m = /\bmessage\s*(?::\s*([A-Za-z_$][\w$]*)\s*[,}]|[,}])/.exec(obj);
        if (!m) return { text: obj, resolved: false };
        const name = m[1] || 'message';
        const decl = new RegExp(`\\b(?:const|let|var)\\s+${name.replace(/\$/g, '\\$')}\\s*=([\\s\\S]*?);\\s*\\n`).exec(src);
        return { text: obj + (decl ? decl[1] : ''), resolved: !!decl };
    };
    // Real HTML tags only: a placeholder such as <name> in a hint is meant to be read.
    const tag = /<\/?(p|br|b|i|em|strong|span|div|code|a|ul|ol|li|small|pre|kbd)(\s[^>]*)?\/?>/i;
    const scan = (file, src) => confirmObjects(src).map((obj) => ({ file, obj, ...messageText(src, obj) }));

    // The scan itself first: a message built in a variable, under another name.
    const planted = scan('planted.js', "const what = '<p>Gone</p>';\nconst ok = await ask({ title: 'x', message: what, confirmLabel: 'Go' });\n");
    assert.equal(planted.length, 1, 'the scan missed a confirm called under another name');
    assert.ok(planted[0].resolved && tag.test(planted[0].text), 'the scan missed markup held in a variable');

    const found = files.flatMap((file) => scan(file, readFileSync(file, 'utf8')));
    assert.ok(found.length >= 8, `found only ${found.length} confirms; the scan is not finding them`);
    assert.ok(found.some((f) => f.file.endsWith('tracker_setting.js')), 'the Tracker switch\'s confirm was not found');
    assert.ok(found.filter((f) => f.resolved).length >= 2, 'messages held in variables were not followed');
    const bad = found.filter((f) => tag.test(f.text)).map((f) => `${f.file}: ${f.obj.slice(0, 120)}`);
    assert.deepEqual(bad, [], 'confirm messages are text; a blank line separates paragraphs');
});

await t('switched off for the machine, Getting started names projects.toml, not the switch you cannot press', async () => {
    setTracker(MACHINE_OFF);
    try {
        const start = (await new help.HelpService().loadTopic('getting-started')).markdown;
        assert.match(start, /enabled = false under \[tracker\] in projects\.toml/);
        assert.ok(!/Settings › You › Behaviour › Tracker/.test(start), 'it points at a disabled switch');
    } finally { setTracker(OFF); }
});

await t('in a project with only bugs, Keyboard lists the one page there is', async () => {
    const store = dom.window.__BUGDESK_CONFIG__.store;
    store.hasBacklog = false;
    try {
        const keys = (await new help.HelpService().loadTopic('keyboard-shortcuts')).markdown;
        assert.match(keys, /\(Bugs\) \| \*\*F1\*\* \|/);
    } finally { store.hasBacklog = true; }
});

await t('a tracker tile\'s settings keep its records and filter while the Tracker is off', async () => {
    const editor = await mod('dashboards/tile_editor.js');
    const binding = { source: 'tracker', filter: { key: 'overdue' }, plot: 'count' };
    const bugs = { id: 'bugs', label: 'Bugs' };
    const open = editor.openTileSettings({
        kind: 'kpi', config: { title: 'Overdue', binding },
        schema: { fields: [{ name: 'title', label: 'Title', type: 'text' }] }, sources: [bugs],
    });
    await tick();
    const form = [...document.querySelectorAll('form.twm-modal__form')].at(-1);
    assert.ok(form, 'no settings dialog');
    const sel = form.querySelector('select[name="bd_source"]');
    assert.deepEqual([...sel.options].map((o) => o.value), ['tracker'], 'it offers stores that would replace the tracker');
    assert.match(form.textContent, /switched off for you/);
    form.querySelector('input[name="title"]').value = 'Late';
    form.requestSubmit();
    const next = await open;
    assert.equal(next.title, 'Late');
    assert.deepEqual(next.binding, binding, 'Save rewrote the tile');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
