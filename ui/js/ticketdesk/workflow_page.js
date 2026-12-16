/**
 * ticketdesk/workflow_page.js — Settings › Workflow: one page, no windows
 * (STORY-0030).
 *
 * A record type has ACTIONS; an action runs a FLOW; a flow's "Change the
 * status" step is the move. So the page reads left to right:
 *
 *   record types  →  the selected type's actions  →  the selected action's
 *                     (and its mass actions)          name, where it is offered,
 *                                                     its flow — edited in place
 *
 * and "Shared flows", under the types, lists every flow on its own: what it is
 * for (its records, and which of their types it is available to), and what
 * uses it. A flow is shared: change it here and every action that runs it
 * changes too.
 *
 * WHAT IS WHAT, AT A GLANCE (STORY-0074). The left column is a tree, not a
 * list: source (This project, Tracker), then store (Bugs, Backlog; the
 * tracker's Tickets), then the types, each wearing its icon and colour from
 * the record-type table, with how many ACTIONS it has. Each source's flows sit
 * under a divider as "Shared flows", with a library icon, because a flow is a
 * library entry that actions borrow, not a type. A store group folds; the
 * Tracker folds by default, unless the page is on it or it holds a problem,
 * and going to something inside a folded group (a problem's button, a "Used
 * by" link) opens it.
 *
 * The link between an action and its flow is drawn both ways. An action's row
 * wears a flow chip ("Close · shared ×3"); its detail picks the flow (this
 * one, another, a new one) and, when the flow is shared, says by whom — each
 * user a link to that action — with "Make a copy for this action only". A
 * shared flow lists the actions that use it as links, and one nothing runs is
 * marked unused.
 *
 * Above a type's actions, its lifecycle: the statuses as chevrons in order,
 * and each action that moves a record as an arrow from the statuses it is
 * offered in to the one it goes to (lifecycleLayout). An action offered in any
 * status, or that changes no status, is a badge beside it. Clicking either
 * selects the action.
 *
 * None of that is stored. The tree's folds, the chips and the strip only READ
 * the draft; Save writes exactly what it wrote before for the same edits.
 *
 * Every type is shown this way whatever is stored for it — the built-in moves
 * and a move table stored the older way are grouped into actions with flows
 * that do what they did (./workflow_model.js) — and one Save writes back only
 * the types that differ, into `.bugdesk/project.json`. Changes left unsaved
 * are still there when you come back to the page.
 *
 * Right-click an action or a flow for what else can be done with it.
 *
 * THE TRACKER TOO. A project page that shows the global tracker shows its
 * workflow here as well, under the project's: the tracker's types and its own
 * flows, kept in the tracker's own project.json. Each is a SOURCE — the copy of
 * these modules that serves that store (./instance.js), so a tracker type's
 * statuses, checks and save are the tracker's — and one Save writes each
 * source that changed.
 */

import { showContextMenu } from '@flexdesk/widgets';

import { esc } from './data.js';
import { appName } from '../core/app_identity.js';
import { CONFIG, IS_TRACKER_COPY, trackerModule } from './instance.js';
import { attachSelect } from './select_field.js';
import { pageBar, projectFoot } from './page_bar.js';
import * as WF from './workflow.js';
import * as MODEL from './workflow_model.js';
import * as ED from './workflow_editor.js';

const { ANY_STORE, DEFAULT_MASS_ACTIONS, statusStep } = WF;

const icon = (name) => `<span class="material-symbols-outlined">${name}</span>`;
const TONE = { [ANY_STORE]: 'violet', bugs: 'amber', backlog: 'teal' };
const NEW_FLOW = '__new__';

/** Unsaved changes, kept across leaving the page: `{bases, drafts, view, picked, open}`. */
let _kept = null;

/**
 * The workflows this page edits: this store's, and — on a project page that
 * shows the global tracker — the tracker's, through the tracker's copy of
 * these modules.
 */
async function loadSources() {
    const out = [{ id: 'p', label: null, wf: WF, model: MODEL, ed: ED }];
    if (!IS_TRACKER_COPY && CONFIG.mode !== 'tracker' && typeof window !== 'undefined' && window.__BUGDESK_TRACKER_CONFIG__) {
        try {
            const [wf, model, ed] = await Promise.all(
                ['workflow.js', 'workflow_model.js', 'workflow_editor.js'].map((f) => trackerModule(f)));
            out[0].label = 'This project';
            out.push({ id: 't', label: 'Tracker', wf, model, ed });
        } catch (err) {
            console.error('[workflow] the tracker\'s workflow could not be loaded', err);
        }
    }
    for (const src of out) {
        src.types = src.ed.typesHere();
        src.stores = src.ed.flowStoresHere();
    }
    return out;
}

/**
 * The type action a bridge refusal names, `{store, type, index}`, or null:
 * `workflow.types.backlog.follow-up[0]` is the first action of the backlog's
 * follow-up. A type of the project's own may have digits, '-' and '_' in its
 * name (STORY-0067), so the type is matched by the type-name rule.
 */
export function typeActionAt(where) {
    const m = /^workflow\.types\.([a-z]+)\.([a-z][a-z0-9_-]*)\[(\d+)\]/.exec(where || '');
    return m ? { store: m[1], type: m[2], index: Number(m[3]) } : null;
}

/**
 * The types a flow is checked (and its steps offered) against: the ones it
 * names, else every type of its store the record-type table has — the
 * tracker-only level too, as the bridge checks a flow with no `types`
 * (RecordWorkflow.Check). The types the page lists come first, so the steps'
 * choices keep their order; one only the table has adds what it has besides.
 */
export function flowCheckTypes(src, f) {
    if (f.store === ANY_STORE) return [];
    if (Array.isArray(f.types) && f.types.length) return f.types;
    const shown = src.stores.find((x) => x.store === f.store)?.types || [];
    const every = typeof src.wf.storeTypeNames === 'function' ? src.wf.storeTypeNames(f.store) : [];
    return [...shown, ...every.filter((t) => !shown.includes(t))];
}

/** The findings of a flow's check that depend on the TYPE it runs on: a field
 *  or a status the type does not have, a resolution its ends do not allow. */
const TYPE_FINDINGS = new Set(['unknown_field', 'unknown_status', 'resolution_not_allowed']);

/**
 * What is wrong with one action of a type, before the bridge is asked
 * (STORY-0070), as messages: a status it is offered in that the type does not
 * have, and what its flow does that the type cannot — a field it lacks, a
 * status it lacks, a resolution its ends do not allow. A flow is checked on
 * its own against every type it is available to, which lets through a step
 * that fits one of them and not another; the bridge checks it again for each
 * action that runs it (RecordWorkflow.CheckRef), and so does this. The type
 * is named by its label, as the bridge names it.
 *
 * @param {object} wf    the source's workflow.js (or a stand-in with the same functions)
 * @param {{store: string, type: string}} t
 * @param {{label?: string, when?: string[]}} action
 * @param {{label?: string, flow?: object}|null} flow  the named flow it runs
 */
export function actionProblems(wf, t, action, flow) {
    const out = [];
    // A built-in status the type took off still counts (STORY-0073): the
    // contract keeps an action offered in it as written, hidden until the
    // status is used again, and refuses no save for it.
    const known = (wf.knownStatusesOf || wf.statusesOf)(t.store, t.type);
    const these = wf.typeWithArticle(t.store, t.type);
    for (const s of Array.isArray(action.when) ? action.when : []) {
        if (s !== '*' && !known.includes(s)) out.push(`It is offered in “${s}”, which is not a status of ${these}.`);
    }
    if (flow?.flow) {
        const seen = new Set();
        for (const f of wf.checkFlow(flow.flow, t.store, [t.type], { actions: true })) {
            if (!TYPE_FINDINGS.has(f.code) || seen.has(f.message)) continue;
            seen.add(f.message);
            out.push(`It runs “${flow.label || flow.id}”: ${f.message}`);
        }
    }
    return out;
}

/**
 * Where each action of a type goes on its lifecycle strip (STORY-0074).
 *
 * `statuses` are the type's statuses in order (the chevrons); each action is
 * `{id, label, when, to}`, `to` being the status its flow's "Change the
 * status" step sets (workflow.js statusStep), or '' when it sets none. An
 * action is an ARROW when it is offered in named statuses and goes to one of
 * the type's: from the statuses it is offered in (the target itself left out —
 * a move is never offered where it goes) to its target. It is a BADGE when it
 * is offered in any status (`*`, or nothing ticked), changes no status, goes
 * to a status the type does not walk (one it took off, STORY-0073), or is
 * offered only where it already goes: there is no arrow to draw for those, and
 * `why` says which (`anywhere`, `still`, `elsewhere`).
 *
 * Arrows are packed into rows, first fit, so two that share no chevron sit
 * side by side and the strip stays short; two that touch the same chevron
 * never share a row, so neither hides the other's end. `lo`/`hi` are the
 * columns an arrow spans, `from` the columns it leaves, `to` the one it
 * enters, and `back` is true when every one of its starts is after its
 * target (Reopen, Back to …). Pure: the page draws it, the tests read it.
 *
 * @param {string[]} statuses
 * @param {{id: string, label?: string, when?: string[], to?: string}[]} actions
 * @returns {{arrows: object[], badges: object[], rows: number}}
 */
export function lifecycleLayout(statuses, actions) {
    const arrows = [];
    const badges = [];
    const rows = [];                                   // per row, the [lo, hi] spans it holds
    for (const a of actions || []) {
        const to = a.to ? statuses.indexOf(a.to) : -1;
        const anywhere = !Array.isArray(a.when) || !a.when.length || a.when.includes('*');
        const from = anywhere ? []
            : [...new Set(a.when.map((s) => statuses.indexOf(s)).filter((i) => i >= 0 && i !== to))].sort((x, y) => x - y);
        if (!a.to || to < 0 || !from.length) {
            badges.push({ id: a.id, label: a.label || '', to: a.to || '', why: !a.to ? 'still' : anywhere ? 'anywhere' : 'elsewhere' });
            continue;
        }
        const lo = Math.min(to, from[0]);
        const hi = Math.max(to, from[from.length - 1]);
        let row = rows.findIndex((spans) => spans.every(([l, h]) => h < lo || l > hi));
        if (row < 0) { row = rows.length; rows.push([]); }
        rows[row].push([lo, hi]);
        arrows.push({ id: a.id, label: a.label || '', from, to, lo, hi, row, back: from.every((i) => i > to) });
    }
    return { arrows, badges, rows: rows.length };
}

/**
 * How narrow a column of the lifecycle strip may get, in px (BUG-0023). An
 * arrow's label sits over its track and takes no room in the grid, so the
 * columns would otherwise size from the chevrons alone and a long label on a
 * short arrow ("Send back for more information", from the status before) be
 * cut to a few letters. A label has from its arrow's first column centre to
 * its last column's right edge, `hi - lo + 0.5` columns: the floor is the
 * widest label divided by that, and the strip scrolls sideways past it. A
 * status's chevron has its one column, less its padding and point, so the
 * longest status label counts too. Text is measured at the labels' own font
 * when the page can (`textWidth`); otherwise it is a generous guess, since
 * wide letters (W, M) run well past the average. The caps keep one very long
 * label from making every column huge — that one is cut and has its whole
 * text in the tooltip. A status label gets a higher cap than an action's: it
 * has a single column, so a cap of 140px would still cut an ordinary long
 * status ("Waiting for the customer" needs about 150px in Segoe UI), while
 * an action label over a one-column arrow can be far longer than that.
 *
 * @param {{label?: string, lo: number, hi: number}[]} arrows  from lifecycleLayout
 * @param {string[]} [chevrons]  the status labels
 * @param {(text: string, px: number, kind: 'action' | 'status') => number} [textWidth]
 *        px wide at a font size, for an action's or a status's label
 * @returns {number}
 */
export function stripColumnFloor(arrows, chevrons = [], textWidth = guessTextWidth) {
    const MIN = 64;
    const ACTION_MAX = 140;
    const STATUS_MAX = 180;
    let need = MIN;
    for (const x of arrows || []) {
        // 10.5px, with the label's 6px padding each side.
        const text = textWidth(x.label || 'Untitled', 10.5, 'action') + 12;
        need = Math.max(need, Math.min(ACTION_MAX, Math.ceil(text / (x.hi - x.lo + 0.5))));
    }
    // 11px, with the chevron's 14px padding each side.
    for (const s of chevrons || []) {
        need = Math.max(need, Math.min(STATUS_MAX, Math.ceil(textWidth(String(s || ''), 11, 'status') + 28)));
    }
    return need;
}

/** About 0.68em a letter (7px at 10.5px): above the average, so most labels with wide letters still fit. */
function guessTextWidth(text, px) {
    return text.length * px * 0.68;
}

let measureCtx = null;
let measureFrom = null;                            // the OffscreenCanvas class measureCtx came from
/**
 * A text measurer for the strip's labels, from a canvas, or null where there
 * is none to measure with (the guess is used then). Each kind is measured at
 * the font of a label of that kind already drawn (`els`): its style, weight,
 * size and family, plus its letter-spacing, so a bold or spaced label is not
 * measured narrower than it shows. Without such a label the family of the
 * other one is used, at the size the floor asks for.
 *
 * @param {{action?: Element | null, status?: Element | null}} els
 * @returns {((text: string, px: number, kind: 'action' | 'status') => number) | null}
 */
export function textMeasurer(els = {}) {
    const any = els.action || els.status;
    const win = any?.ownerDocument?.defaultView;
    const Canvas = win?.OffscreenCanvas ?? globalThis.OffscreenCanvas;
    if (!win || typeof Canvas === 'undefined') return null;
    if (!measureCtx || measureFrom !== Canvas) {
        measureCtx = new Canvas(1, 1).getContext('2d');
        measureFrom = Canvas;
    }
    if (!measureCtx) return null;
    const fontOf = (el) => {
        const cs = win.getComputedStyle(el || any);
        const spacing = parseFloat(cs.letterSpacing);
        return {
            style: cs.fontStyle || 'normal', weight: cs.fontWeight || '400',
            size: el ? parseFloat(cs.fontSize) || 0 : 0, family: cs.fontFamily || 'sans-serif',
            spacing: Number.isFinite(spacing) ? spacing : 0,
        };
    };
    const fonts = { action: fontOf(els.action), status: fontOf(els.status) };
    return (text, px, kind) => {
        const f = fonts[kind] || fonts.action;
        measureCtx.font = `${f.style} ${f.weight} ${f.size || px}px ${f.family}`;
        return measureCtx.measureText(text).width + f.spacing * [...text].length;
    };
}

/**
 * Whether a fold of the tree is open (STORY-0074). `key` is `src:<id>` (a
 * source: `p` the project, `t` the tracker) or `store:<id>|<store>`. A fold
 * the user opened or closed stays as they left it (`open`). Otherwise a store
 * is open, and so is a source, except the Tracker: it is folded away unless
 * the page is on one of its types or its flows (`view`), or one of `problems`
 * is in it — it is the other store's workflow, seldom what a project page
 * comes to edit, but never hidden while it needs fixing.
 *
 * @param {string} key
 * @param {{open?: object, view?: string, problems?: {view?: string}[]}} state
 */
export function groupOpen(key, { open = {}, view = '', problems = [] } = {}) {
    if (Object.hasOwn(open, key)) return !!open[key];
    if (!key.startsWith('src:')) return true;
    const id = key.slice(4);
    return id !== 't' || String(view || '').split('|')[0] === id
        || problems.some((p) => p?.view && p.view.startsWith(`${id}|`));
}

/**
 * A type's glyph in the tree: its icon from the record-type table, coloured as
 * the record lists colour it — a built-in type by its `bd-type--<name>` class
 * (every bug type by the bug's), a type with a colour of its own by that
 * colour as an inline variable (schema.js typeColorAttrs). The icon is a
 * Material Symbols NAME and the colour a `#rrggbb`; anything else a hand edit
 * put there is dropped, never written into the markup.
 */
function typeGlyph(t) {
    const name = String(t.icon || '').replace(/[^a-z0-9_]/g, '') || 'label';
    const color = /^#[0-9a-f]{6}$/i.test(String(t.color || '')) ? t.color : '';
    const cls = t.store === 'bugs' ? 'bug' : String(t.type || '').replace(/[^a-z0-9_-]/g, '');
    return `<span class="bd-type bd-type--${cls}${color ? ' bd-type--own' : ''}"${color ? ` style="--bd-type-color:${color}"` : ''} aria-hidden="true">${
        icon(name)}</span>`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Fill `el` with the workflow page. Returns its cleanup.
 * @param {HTMLElement} el
 * @param {object} [o]
 * @param {object} [o.eventBus]
 */
export async function mountWorkflowPage(el, { eventBus = null, actions = null } = {}) {
    const sources = await loadSources();
    const ANY = { store: ANY_STORE, label: 'Any record', types: [] };
    for (const src of sources) {
        src.stored = src.wf.workflowConfig();
        src.base = JSON.stringify(src.model.withTypeActions(src.stored, src.types));
        src.draft = JSON.parse(src.base);
    }
    const first = sources.find((x) => x.types.length) || sources[0];
    let view = first.types[0] ? `${first.id}|${first.types[0].store}.${first.types[0].type}` : `${first.id}|flows`;
    const picked = {};                                     // view -> selected action id / flow id
    // The tree's groups as the user left them: `src:<id>` and `store:<id>|<store>`
    // -> open. A group nobody touched follows isOpen's default.
    const open = {};
    let query = '';
    let problems = [];
    let note = '';
    if (_kept) {
        if (sources.every((x) => _kept.bases[x.id] === x.base)) {
            for (const x of sources) x.draft = _kept.drafts[x.id];
            view = _kept.view;
            Object.assign(picked, _kept.picked);
            Object.assign(open, _kept.open || {});
        } else note = 'Your unsaved workflow changes were dropped: the workflow was saved elsewhere meanwhile.';
        _kept = null;
    }
    let editor = null;
    let handles = [];

    // The source, store and type a view is about.
    const srcOf = (v = view) => sources.find((x) => x.id === v.split('|')[0]) || sources[0];
    const isFlows = (v = view) => v.endsWith('|flows');
    const keyOf = (src, t) => `${src.id}|${t.store}.${t.type}`;
    const S = () => srcOf();
    const flowsKey = (src = S()) => `${src.id}|flows`;
    const storeChoices = () => (S().stores.length > 1 ? [ANY, ...S().stores] : S().stores);
    const storeOf = (store) => (store === ANY_STORE ? ANY : S().stores.find((x) => x.store === store));
    const storeTypes = (store) => (store === ANY_STORE ? [] : storeOf(store)?.types || []);
    const typeLabel = (store, type) => S().types.find((t) => t.store === store && t.type === type)?.label || S().model.typeWord(store, type);

    /* ── the tree's groups ─────────────────────────────────────────── */

    const srcIdOf = (v) => String(v || '').split('|')[0];
    /** The store a type view is about, or '' for a source's Shared flows. */
    const storeOfView = (v) => (isFlows(v) ? '' : String(v || '').split('|')[1]?.split('.')[0] || '');
    const holdsProblem = (prefix) => problems.some((p) => p.view && p.view.startsWith(prefix));
    const isOpen = (key) => groupOpen(key, { open, view, problems });
    /** Open the groups that hold view `v`, so going there shows it. */
    const reveal = (v) => {
        const id = srcIdOf(v);
        open[`src:${id}`] = true;
        if (storeOfView(v)) open[`store:${id}|${storeOfView(v)}`] = true;
    };

    el.innerHTML = `
        <div class="bd-wf bd-proj">
            <div data-slot="problems"></div>
            <div class="bd-wf__split bd-surface">
                <nav class="bd-wf__types" data-slot="types" aria-label="Record types and shared flows"></nav>
                <div class="bd-wf__main">
                    <div class="bd-wf__strip" data-slot="strip"></div>
                    <div class="bd-wf__panes">
                        <div class="bd-wf__mid" data-slot="mid"></div>
                        <div class="bd-wf__detail" data-slot="detail"></div>
                    </div>
                </div>
            </div>
            ${projectFoot('Only what differs from the built-in way is saved.')}
        </div>`;
    const $ = (slot) => el.querySelector(`[data-slot="${slot}"]`);
    let saving = false;
    const bar = pageBar(actions, el.firstElementChild, async (act) => {
        if (act === 'discard') { for (const src of sources) src.draft = JSON.parse(src.base); problems = []; note = ''; renderAll(); return; }
        saving = true; renderState();
        try { await save(); } finally { saving = false; renderState(); }
    });

    /* ── reading the draft ─────────────────────────────────────────── */

    const typeOf = (v = view) => { const src = srcOf(v); return src.types.find((t) => keyOf(src, t) === v); };
    const listOf = (t, src = S()) => {
        const d = src.draft;
        d.types = d.types || {};
        d.types[t.store] = d.types[t.store] || {};
        d.types[t.store][t.type] = d.types[t.store][t.type] || [];
        return d.types[t.store][t.type];
    };
    const flowById = (id, src = S()) => (src.draft.flows || []).find((f) => f.id === id) || null;
    const dirtyOf = (src) => JSON.stringify(src.draft) !== src.base;
    const dirty = () => sources.some(dirtyOf);
    const flowUses = (id, src = S()) => src.wf.flowUses(src.draft, id);
    /** The older moves that run flow `id` once this source is saved — the
     *  types the page left as they were keep their move table, and the bridge
     *  checks each such move's flow against the move's target (STORY-0064). */
    const moveTargetsOf = (id, src = S()) =>
        src.wf.moveTargets?.(src.model.withoutTypeActions(src.draft, src.stored, src.types), id) || [];
    const usersOf = (id) => flowUses(id).map((u) => u.owner);
    const whenWord = (a) => (!Array.isArray(a.when) || !a.when.length || a.when.includes('*') ? 'any status' : a.when.join(', '));
    const flowTypes = (f) => flowCheckTypes(S(), f);

    /* ── rendering ─────────────────────────────────────────────────── */

    const renderState = () => bar.sync({ dirty: dirty(), busy: saving, note });

    const renderProblems = () => {
        $('problems').innerHTML = problems.length
            ? `<div class="bd-schema__problems" role="alert">${icon('error')}<ul>${problems.map((p, i) => `<li>${
                p.view ? `<button type="button" class="bd-wf__goto" data-problem="${i}">${esc(p.place || 'Show')}</button>: ` : ''}${esc(p.message)}</li>`).join('')}</ul></div>`
            : '';
    };

    /** A fold of the tree: a source or a store, with its chevron, and a
     *  problem mark when something inside it has one (seen while folded). */
    const fold = (key, label, { level, bad = false }) => {
        const on = isOpen(key);
        return `<button type="button" class="bd-wf__fold bd-wf__fold--${level}" data-toggle="${esc(key)}" aria-expanded="${on}">
            ${icon(on ? 'expand_more' : 'chevron_right')}<span class="bd-wf__foldname">${esc(label)}</span>${bad ? icon('error') : ''}</button>`;
    };

    /** A source's types by store, in the order the source lists them. */
    const storesOf = (src) => {
        const out = [];
        for (const t of src.types) {
            const g = out.find((x) => x.store === t.store);
            if (g) g.types.push(t);
            else out.push({ store: t.store, label: t.storeLabel || t.store, types: [t] });
        }
        return out;
    };

    const renderTypes = () => {
        let html = '';
        for (const src of sources) {
            // One source (no tracker beside it) needs no fold of its own: its stores are the top.
            const folded = src.label && !isOpen(`src:${src.id}`);
            html += `<div class="bd-wf__src" data-src="${esc(src.id)}">`;
            if (src.label) html += fold(`src:${src.id}`, src.label, { level: 'src', bad: holdsProblem(`${src.id}|`) });
            if (!folded) {
                html += `<div class="bd-wf__tree${src.label ? ' bd-wf__tree--nested' : ''}">`;
                for (const g of storesOf(src)) {
                    const key = `store:${src.id}|${g.store}`;
                    html += fold(key, g.label, { level: 'store', bad: holdsProblem(`${src.id}|${g.store}.`) });
                    if (!isOpen(key)) continue;
                    html += '<div class="bd-wf__leaves">';
                    for (const t of g.types) {
                        const k = keyOf(src, t);
                        const bad = problems.some((p) => p.view === k);
                        const n = listOf(t, src).length;
                        html += `<button type="button" class="bd-wf__type${view === k ? ' is-on' : ''}" data-view="${esc(k)}">
                            <span class="bd-wf__tname">${typeGlyph(t)}<span class="bd-wf__tlabel">${esc(t.label)}</span>${bad ? icon('error') : ''}</span>
                            <span class="bd-wf__count" title="${plural(n, 'action')}">${n}</span></button>`;
                    }
                    html += '</div>';
                }
                // The flows are a library the types borrow from, not one more type: set apart.
                const fk = flowsKey(src);
                const n = (src.draft.flows || []).length;
                html += `<div class="bd-wf__divider" role="separator"></div>
                    <button type="button" class="bd-wf__type bd-wf__type--flows${view === fk ? ' is-on' : ''}" data-view="${esc(fk)}">
                        <span class="bd-wf__tname">${icon('local_library')}<span class="bd-wf__tlabel">Shared flows</span>${
                            problems.some((p) => p.view === fk) ? icon('error') : ''}</span>
                        <span class="bd-wf__count" title="${plural(n, 'flow')}">${n}</span></button>`;
                html += '</div>';
            }
            html += '</div>';
        }
        $('types').innerHTML = html;
    };

    /**
     * The actions that run flow `id`, as links: `{label, view, pick}` — the
     * type and action to open — for every user the page lists. `label` is the
     * place, "Chore › Close", the type by its label in the table.
     */
    const usersLinks = (id, src = S()) => flowUses(id, src).map((u) => {
        const t = src.types.find((x) => x.store === u.store && x.type === u.type);
        return { label: u.owner, view: t ? keyOf(src, t) : '', pick: u.holder?.id || '' };
    });
    /** Those users as a row of chips, each a button that opens its type and action. */
    const userChips = (links) => links.map((l) => (l.view && l.pick
        ? `<button type="button" class="bd-wf__user${l.view === view && picked[view] === l.pick ? ' is-current' : ''}" data-goto="${esc(l.view)}"
              data-goto-pick="${esc(l.pick)}" title="Open ${esc(l.label)}">${esc(l.label)}</button>`
        : `<span class="bd-wf__user is-static">${esc(l.label)}</span>`)).join('');

    /** An action's flow, on its row: its name, and how many actions share it. */
    const flowChip = (f) => {
        if (!f) return `<span class="bd-wf__flowchip is-none">${icon('link_off')}<span>no flow</span></span>`;
        const n = flowUses(f.id).length;
        const name = f.label || f.id;
        return `<span class="bd-wf__flowchip${n > 1 ? ' is-shared' : ''}" title="${n > 1
            ? `Runs the flow “${esc(name)}”, which ${n} actions share`
            : `Runs the flow “${esc(name)}”, which no other action runs`}">${icon('account_tree')}<span>${esc(name)}${n > 1 ? ` · shared ×${n}` : ''}</span></span>`;
    };

    const actionItem = (t, a) => {
        const f = flowById(a.flow);
        const to = statusStep(f?.flow);
        const bad = problems.some((p) => p.view === keyOf(S(), t) && p.pick === a.id);
        return `<button type="button" class="bd-wf__item${picked[view] === a.id ? ' is-selected' : ''}" data-pick="${esc(a.id)}"
                    data-tone="${to ? 'teal' : 'violet'}" title="Right-click for more">
            <span class="bd-wf__chip">${icon(bad ? 'error' : to ? 'swap_horiz' : 'bolt')}</span>
            <span class="bd-wf__text">
                <span class="bd-wf__name">${esc(a.label || 'Untitled')}</span>
                <span class="bd-wf__sub">In ${esc(whenWord(a))}${to ? ` → ${esc(to)}` : ' · no status change'}</span>
                <span class="bd-wf__meta">${flowChip(f)}</span>
            </span>
        </button>`;
    };

    /**
     * The type's lifecycle above its actions: the statuses as chevrons, by
     * their labels in the table, and the actions as arrows or badges
     * (lifecycleLayout), each a button that selects its action.
     *
     * An arrow is two lines (BUG-0023): its label on top, starting where the
     * arrow starts, and under it the track with the line, the dots and the
     * head. Drawn on one line, the label sat on the arrow and the dots and
     * head ran over it — a short arrow was all label and head. The label may
     * run on to the right edge of the arrow's columns, never past it: an
     * arrow beside it in the same row starts in a later column.
     */
    const renderStrip = (t, list) => {
        const wf = S().wf;
        const statuses = wf.statusesOf(t.store, t.type);
        const labelOf = (s) => wf.statusLabelOf(t.store, t.type, s);
        const lay = lifecycleLayout(statuses, list.map((a) => ({ id: a.id, label: a.label, when: a.when, to: statusStep(flowById(a.flow)?.flow) })));
        const n = statuses.length;
        const columns = (measure) => `repeat(${Math.max(n, 1)}, minmax(${stripColumnFloor(lay.arrows, statuses.map(labelOf), measure)}px, 1fr))`;
        const at = (lo, hi, c) => (((c - lo) + 0.5) / (hi - lo + 1)) * 100;
        const finished = (s) => (wf.finished ? wf.finished(t.store, t.type, s) : false);
        const chevrons = statuses.map((s, i) => `<span class="bd-wf__chev${finished(s) ? ' is-finished' : ''}" data-status="${esc(s)}"
            style="grid-column:${i + 1};grid-row:1" title="${esc(labelOf(s))}">${esc(labelOf(s))}</span>`).join('');
        const arrows = lay.arrows.map((x) => {
            const w = (c) => at(x.lo, x.hi, c).toFixed(2);
            const dir = x.to === x.hi ? 'right' : x.to === x.lo ? 'left' : 'down';
            const words = `${x.label || 'Untitled'}: from ${x.from.map((i) => labelOf(statuses[i])).join(', ')} to ${labelOf(statuses[x.to])}`;
            // The label's box starts at the arrow's left end and is capped at
            // what is left of the arrow's columns from there.
            return `<button type="button" class="bd-wf__arrow${x.back ? ' is-back' : ''}${picked[view] === x.id ? ' is-selected' : ''}" data-pick="${esc(x.id)}"
                        style="grid-column:${x.lo + 1} / ${x.hi + 2};grid-row:${x.row + 2}" title="${esc(words)}" aria-label="${esc(words)}">
                <span class="bd-wf__alabel" style="left:${w(x.lo)}%;max-width:${(100 - at(x.lo, x.hi, x.lo)).toFixed(2)}%">${esc(x.label || 'Untitled')}</span>
                <span class="bd-wf__track">
                    <span class="bd-wf__line" style="left:${w(x.lo)}%;right:${(100 - at(x.lo, x.hi, x.hi)).toFixed(2)}%"></span>
                    ${x.from.map((c) => `<span class="bd-wf__dot" style="left:${w(c)}%"></span>`).join('')}
                    <span class="bd-wf__ahead bd-wf__ahead--${dir}" style="left:${w(x.to)}%"></span>
                </span>
            </button>`;
        }).join('');
        const badgeWord = (b) => (b.why === 'still' ? 'changes no status'
            : b.why === 'anywhere' ? `in any status → ${labelOf(b.to)}` : `→ ${labelOf(b.to)}`);
        const badges = lay.badges.map((b) => `<button type="button" class="bd-wf__badge${picked[view] === b.id ? ' is-selected' : ''}" data-pick="${esc(b.id)}"
                title="${esc(`${b.label || 'Untitled'}: ${badgeWord(b)}`)}">${icon(b.why === 'still' ? 'bolt' : 'swap_horiz')}<span>${esc(b.label || 'Untitled')}</span>${
                b.why === 'still' ? '' : `<span class="bd-wf__bto">${esc(b.why === 'anywhere' ? `any → ${labelOf(b.to)}` : `→ ${labelOf(b.to)}`)}</span>`}</button>`).join('');
        $('strip').hidden = false;
        $('strip').innerHTML = `
            <div class="bd-wf__striphead"><span class="bd-wf__subhead">Lifecycle</span>
                <span class="td-dim">— each arrow is an action, from where it is offered to where it goes</span></div>
            <div class="bd-wf__life" style="grid-template-columns:${columns()}">${chevrons}${arrows}</div>
            ${badges ? `<div class="bd-wf__badges"><span class="td-dim">In any status, or no status change:</span>${badges}</div>` : ''}`;
        // Drawn with the guess first: the labels' real font is only known once
        // they are on the page. Then measured at that font, and again once the
        // web fonts have loaded, since until then the canvas measures the
        // fallback font and the columns could come out too narrow.
        const life = $('strip').querySelector('.bd-wf__life');
        const fit = () => {
            if (!life.isConnected) return;
            const measure = textMeasurer({ action: life.querySelector('.bd-wf__alabel'), status: life.querySelector('.bd-wf__chev') });
            if (measure) life.style.gridTemplateColumns = columns(measure);
        };
        fit();
        const fonts = life.ownerDocument.fonts;
        if (fonts && fonts.status !== 'loaded') fonts.ready?.then(fit, () => {});
    };

    const massChoices = (t) => [
        ['assignee', 'Change assignee'],
        ['status', 'Change status to…'],
        // Not an action that converts its record (STORY-0077): that is done one record at a time.
        ...listOf(t).filter((a) => a.id && !statusStep(flowById(a.flow)?.flow) && !WF.convertsIn(flowById(a.flow)?.flow))
            .map((a) => [`action:${a.id}`, a.label || a.id]),
    ];
    const massOf = (t) => {
        const list = S().draft.massActions?.[t.store]?.[t.type];
        return Array.isArray(list) ? list : DEFAULT_MASS_ACTIONS;
    };
    const setMass = (t, list) => {
        const same = list.length === DEFAULT_MASS_ACTIONS.length && DEFAULT_MASS_ACTIONS.every((x) => list.includes(x));
        S().draft.massActions = S().draft.massActions || {};
        S().draft.massActions[t.store] = S().draft.massActions[t.store] || {};
        if (same) delete S().draft.massActions[t.store][t.type]; else S().draft.massActions[t.store][t.type] = list;
        if (!Object.keys(S().draft.massActions[t.store]).length) delete S().draft.massActions[t.store];
        if (!Object.keys(S().draft.massActions).length) delete S().draft.massActions;
    };

    const renderMid = () => {
        if (isFlows()) {
            $('strip').hidden = true;
            $('strip').innerHTML = '';
            const q = query.trim().toLowerCase();
            const all = S().draft.flows || [];
            const shown = all.filter((f) => !q || String(f.label || f.id).toLowerCase().includes(q));
            $('mid').innerHTML = `
                <div class="bd-wf__head"><h3>Shared flows${sources.length > 1 && S().label ? ` <span class="td-dim">— ${esc(S().label)}</span>` : ''}</h3>
                    <button type="button" class="ea-btn" data-act="new-flow">${icon('add')} New flow</button></div>
                <label class="bd-flows__search">${icon('search')}
                    <input type="search" data-k="query" value="${esc(query)}" placeholder="Find a flow" aria-label="Find a flow"></label>
                <div class="bd-wf__list">${!all.length ? '<p class="td-dim bd-flows__empty">No flows yet.</p>'
                    : !shown.length ? '<p class="td-dim bd-flows__empty">No flow matches.</p>'
                    : shown.map((f) => {
                        const users = usersLinks(f.id);
                        const bad = problems.some((p) => p.view === flowsKey() && p.pick === f.id);
                        const forWord = f.store === ANY_STORE ? 'Any record'
                            : `${storeOf(f.store)?.label || f.store}${Array.isArray(f.types) && f.types.length ? ` › ${f.types.map((x) => typeLabel(f.store, x)).join(', ')}` : ''}`;
                        // The row is the flow; under it, who uses it — each a way to that action.
                        return `<div class="bd-wf__flowrow${users.length ? '' : ' is-unused'}" data-flow="${esc(f.id)}">
                            <button type="button" class="bd-wf__item${picked[flowsKey()] === f.id ? ' is-selected' : ''}" data-pick="${esc(f.id)}"
                                    data-tone="${TONE[f.store] || 'grey'}" title="Right-click for more">
                            <span class="bd-wf__chip">${icon(bad ? 'error' : 'account_tree')}</span>
                            <span class="bd-wf__text"><span class="bd-wf__name">${esc(f.label || 'Untitled')}${
                                users.length ? '' : ' <span class="bd-wf__unused" title="No action runs this flow">unused</span>'}</span>
                                <span class="bd-wf__sub">${esc(forWord)} · ${esc(S().ed.stepsWord(f.flow))}</span></span>
                            </button>
                            ${users.length ? `<div class="bd-wf__users"><span class="td-dim">Used by</span>${userChips(users)}</div>` : ''}
                        </div>`;
                    }).join('')}</div>`;
            return;
        }
        const t = typeOf(view);
        const list = listOf(t);
        const mass = massOf(t);
        renderStrip(t, list);
        $('mid').innerHTML = `
            <div class="bd-wf__head"><h3>Actions on ${esc(S().wf.typeWithArticle(t.store, t.type))}</h3>
                <button type="button" class="ea-btn" data-act="new-action">${icon('add')} Add action</button></div>
            <div class="bd-wf__list">${list.length ? list.map((a) => actionItem(t, a)).join('')
                : `<p class="td-dim bd-flows__empty">No actions: ${esc(S().wf.typeWithArticle(t.store, t.type))} cannot be moved or acted on.</p>`}</div>
            <div class="bd-wf__mass">
                <div class="bd-wf__subhead">Mass actions <span class="td-dim">— offered when several ${esc((t.plural || `${t.label}s`).toLowerCase())} are ticked</span></div>
                ${massChoices(t).map(([v, label]) => `<label class="bd-wf__check"><input type="checkbox" data-mass="${esc(v)}" ${mass.includes(v) ? 'checked' : ''}> ${esc(label)}</label>`).join('')}
            </div>`;
    };

    const destroyDetail = () => {
        editor?.destroy();
        editor = null;
        for (const h of handles) { try { h.destroy(); } catch { /* gone */ } }
        handles = [];
    };

    /** The flow part of the detail: name, what it is for, what uses it, its
     *  steps. Under an action the banner above it says who shares it, so the
     *  "Used by" line is drawn only where the flow is opened on its own. */
    const flowPanel = (f, { removable = false } = {}) => {
        const uses = usersOf(f.id);
        const links = usersLinks(f.id);
        const inUse = new Set(flowUses(f.id).flatMap((u) => u.types || []));
        return `
            <div class="bd-wf__block">
                <div class="bd-schema__shead"><h4>Flow</h4>${removable ? '' : `<span class="bd-schema__cnt">${esc(f.label || '')}</span>`}
                    ${removable ? `<button type="button" class="ea-btn bd-flowsmgr__rm" data-act="remove-flow" ${uses.length ? 'disabled' : ''}
                        title="${uses.length ? `Used by ${uses.length}: give ${uses.length === 1 ? 'that action' : 'those actions'} another flow first` : 'Remove this flow'}">${icon('delete')} Remove</button>` : ''}</div>
                <div class="bd-wf__form">
                    <span>Name</span>
                    <input type="text" data-k="flow-label" value="${esc(f.label || '')}" placeholder="Close" aria-label="Flow name">
                    ${storeChoices().length > 1 ? '<span>For</span><select data-k="flow-store" aria-label="Which records"></select>' : ''}
                    ${f.store === ANY_STORE ? '' : `<span>Available to</span><div class="bd-wf__pills">${storeTypes(f.store).map((x) => {
                        const on = !Array.isArray(f.types) || !f.types.length || f.types.includes(x);
                        const locked = on && inUse.has(x);
                        return `<label class="bd-wf__chipcheck${on ? ' is-on' : ''}" title="${locked ? 'An action of this type runs it' : ''}">
                            <input type="checkbox" data-avail="${esc(x)}" ${on ? 'checked' : ''} ${locked ? 'disabled' : ''}> ${esc(typeLabel(f.store, x))}</label>`;
                    }).join('')}</div>`}
                </div>
                ${!removable ? '' : `<div class="bd-wf__uses">${links.length
                    ? `<span class="td-dim">Used by ${plural(links.length, 'action')}:</span>${userChips(links)}${
                        links.length > 1 ? '<span class="td-dim">— a change here changes them all.</span>' : ''}`
                    : '<span class="bd-wf__unused">unused</span><span class="td-dim">No action runs this flow yet.</span>'}</div>`}
            </div>
            <div class="bd-flowedit__host bd-wf__editor"></div>`;
    };

    /**
     * Under an action's flow picker: who else runs its flow. Shared, it is a
     * banner naming every action that uses it — this one too, marked — each a
     * link to that action, and the way out: a copy of the flow for this action
     * alone. Run by this action only, one plain line says so.
     */
    const sharedBanner = (f) => {
        const links = usersLinks(f.id);
        if (links.length < 2) {
            return `<div class="bd-wf__shared is-own td-dim">${icon('account_tree')}<span>Only this action runs “${esc(f.label || f.id)}”.</span></div>`;
        }
        return `<div class="bd-wf__shared" role="note">
            <div class="bd-wf__sharedhead">${icon('group_work')}<span>Used by ${plural(links.length, 'action')}:</span>${userChips(links)}</div>
            <div class="bd-wf__sharedfoot"><span class="td-dim">A change to its steps changes them all.</span>
                <button type="button" class="ea-btn" data-act="own-flow" title="Give this action a copy of “${esc(f.label || f.id)}” that only it runs">${
                    icon('content_copy')} Make a copy for this action only</button></div>
        </div>`;
    };

    const mountFlow = (f) => {
        const sel = $('detail').querySelector('[data-k="flow-store"]');
        if (sel) {
            const used = new Set(flowUses(f.id).map((u) => u.store));
            const allowed = storeChoices().filter((x) => x.store === ANY_STORE || [...used].every((s) => s === x.store));
            handles.push(attachSelect(sel, {
                value: f.store,
                options: allowed.map((x) => ({ value: x.store, label: x.label,
                    hint: x.store === ANY_STORE ? 'the fields every record has' : 'its own fields and statuses too' })),
                onChange: (v) => {
                    if (!v || v === f.store || !allowed.some((x) => x.store === v)) return;
                    f.store = v;
                    delete f.types;
                    note = '';
                    renderAll();
                },
            }));
        }
        editor = S().ed.mountFlowEditor($('detail').querySelector('.bd-wf__editor'), {
            store: f.store, types: flowTypes(f), graph: f.flow, actions: true, moves: moveTargetsOf(f.id),
            serverFindings: problems.filter((p) => p.flow === f.id && p.node_id),
            onChange: () => {
                f.flow = editor.getGraph();
                problems = problems.filter((p) => p.flow !== f.id);
                note = '';
                renderMid(); renderProblems(); renderState();
            },
        });
    };

    const renderDetail = () => {
        destroyDetail();
        if (isFlows()) {
            const f = flowById(picked[flowsKey()]);
            if (!f) { $('detail').innerHTML = '<p class="td-dim bd-flowsmgr__none">Pick a flow to edit its name, what it is for, and its steps.</p>'; return; }
            $('detail').innerHTML = flowPanel(f, { removable: true });
            mountFlow(f);
            return;
        }
        const t = typeOf(view);
        const a = listOf(t).find((x) => x.id === picked[view]);
        if (!a) { $('detail').innerHTML = `<p class="td-dim bd-flowsmgr__none">Pick an action to edit it and its flow.</p>`; return; }
        const any = !Array.isArray(a.when) || !a.when.length || a.when.includes('*');
        const f = flowById(a.flow);
        $('detail').innerHTML = `
            <div class="bd-wf__block">
                <div class="bd-schema__shead"><h4>Action</h4>
                    <button type="button" class="ea-btn" data-act="remove-action" title="Remove this action">${icon('delete')} Remove</button></div>
                <div class="bd-wf__form">
                <span>Name</span>
                <input type="text" data-k="action-label" value="${esc(a.label || '')}" placeholder="Close" aria-label="Action name">
                <span>Offered in</span>
                <div class="bd-wf__pills">
                    <label class="bd-wf__chipcheck${any ? ' is-on' : ''}"><input type="checkbox" data-when="*" ${any ? 'checked' : ''}> any status</label>
                    ${S().wf.statusesOf(t.store, t.type).map((s) => {
                        const on = !any && a.when.includes(s);
                        // A type's statuses by their labels: a type of the project's own names them in its own words.
                        const label = S().wf.statusLabelOf(t.store, t.type, s);
                        return `<label class="bd-wf__chipcheck${on ? ' is-on' : ''}" title="${esc(s)}"><input type="checkbox" data-when="${esc(s)}" ${on ? 'checked' : ''}> ${esc(label)}</label>`;
                    }).join('')}
                </div>
                <span>Runs</span>
                <select data-k="action-flow" aria-label="The flow it runs"></select>
                </div>
                ${f ? sharedBanner(f) : ''}
            </div>
            ${f ? flowPanel(f) : '<p class="td-dim bd-flowsmgr__none">This action runs no flow yet: pick one above, or make one.</p>'}`;
        // The picker: this flow, another the type may run, or a new one. Each
        // says how many actions run it, so a shared one is known before it is picked.
        const hintOf = (x) => {
            const n = flowUses(x.id).length;
            return `${S().ed.stepsWord(x.flow)} · ${x.id === a.flow ? 'this one' : n ? `used by ${n}` : 'unused'}`;
        };
        handles.push(attachSelect($('detail').querySelector('[data-k="action-flow"]'), {
            value: a.flow || '',
            allowNew: true,
            emptyLabel: 'No flow',
            newLabel: (typed) => `New flow “${typed}”`,
            optionsFor: () => [
                ...(S().draft.flows || []).filter((x) => S().model.flowAvailable(x, t.store, t.type))
                    .map((x) => ({ value: x.id, label: x.label || x.id, icon: 'account_tree', hint: hintOf(x) })),
                { value: NEW_FLOW, label: 'New flow…', icon: 'add' },
            ],
            onChange: (v) => {
                if (!v) return;
                if (v !== NEW_FLOW && flowById(v)) a.flow = v;
                else {
                    const nf = S().model.newFlow(S().draft.flows = S().draft.flows || [], { label: v === NEW_FLOW ? (a.label || 'New flow') : v, store: t.store, types: [t.type] });
                    S().draft.flows.push(nf);
                    a.flow = nf.id;
                }
                note = '';
                renderAll();
            },
        }));
        if (f) mountFlow(f);
    };

    const renderAll = () => {
        destroyDetail();
        if (!isFlows() && !typeOf(view)) view = first.types[0] ? keyOf(first, first.types[0]) : flowsKey(first);
        if (isFlows() && !flowById(picked[flowsKey()])) picked[flowsKey()] = S().draft.flows?.[0]?.id;
        if (!isFlows() && !listOf(typeOf(view)).some((a) => a.id === picked[view])) picked[view] = listOf(typeOf(view))[0]?.id;
        renderTypes(); renderMid(); renderProblems(); renderDetail(); renderState();
    };

    /** Go to a view — a type, or a source's Shared flows — and select `pick` in it. */
    const go = (v, pick) => {
        view = v;
        if (pick) picked[v] = pick;
        reveal(v);
        renderAll();
    };

    /* ── changing the draft ────────────────────────────────────────── */

    const touch = () => { note = ''; renderState(); };

    const addAction = () => {
        const t = typeOf(view);
        const list = listOf(t);
        const a = S().model.newAction(list);
        // A new action gets a flow of its own to fill in, made for this type.
        const f = S().model.newFlow(S().draft.flows = S().draft.flows || [], { label: a.label, store: t.store, types: [t.type] });
        S().draft.flows.push(f);
        a.flow = f.id;
        list.push(a);
        picked[view] = a.id;
        note = '';
        renderAll();
        const name = el.querySelector('[data-k="action-label"]');
        name?.focus(); name?.select();
    };

    /**
     * Give the selected action a flow of its own: a copy of the one it shares,
     * placed after it, available to this type alone (a flow for any record
     * stays one), and named after the action's place ("Close (Chore)"). Every
     * other action keeps the flow it ran, unchanged.
     */
    const copyFlowForAction = () => {
        const t = typeOf(view);
        const a = listOf(t).find((x) => x.id === picked[view]);
        const f = flowById(a?.flow);
        if (!a || !f) return;
        const flows = S().draft.flows;
        const word = S().model.typeWord(t.store, t.type);
        const owner = a.label && a.label !== f.label ? `${word} › ${a.label}` : word;
        const label = `${f.label || f.id} (${owner})`;
        const copy = { ...JSON.parse(JSON.stringify(f)), id: S().wf.newFlowId(label, flows), label };
        if (copy.store !== ANY_STORE) copy.types = [t.type];
        flows.splice(flows.indexOf(f) + 1, 0, copy);
        a.flow = copy.id;
        note = '';
        renderAll();
    };

    const actionMenu = (x, y, id) => {
        const t = typeOf(view);
        const list = listOf(t);
        const i = list.findIndex((a) => a.id === id);
        showContextMenu(x, y, [
            { label: 'Open', icon: 'open_in_new', action: 'open' },
            { label: 'Move up', icon: 'arrow_upward', action: 'up', disabled: i <= 0 },
            { label: 'Move down', icon: 'arrow_downward', action: 'down', disabled: i >= list.length - 1 },
            { label: 'Duplicate', icon: 'content_copy', action: 'duplicate' },
            { label: 'Edit its flow in Shared flows', icon: 'account_tree', action: 'flow', disabled: !list[i]?.flow },
            { separator: true },
            { label: 'Delete', icon: 'delete', action: 'delete', danger: true },
        ], (act) => {
            if (act === 'open') picked[view] = id;
            else if (act === 'up' || act === 'down') {
                const j = i + (act === 'up' ? -1 : 1);
                if (j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
            } else if (act === 'duplicate') {
                const copy = { ...JSON.parse(JSON.stringify(list[i])), ...S().model.newAction(list, `${list[i].label} (copy)`), flow: list[i].flow, when: [...(list[i].when || ['*'])] };
                list.splice(i + 1, 0, copy);
                picked[view] = copy.id;
            } else if (act === 'flow') { go(flowsKey(), list[i].flow); return; }
            else if (act === 'delete') {
                list.splice(i, 1);
                // A mass action naming it goes with it.
                setMass(t, massOf(t).filter((v) => v !== `action:${id}`));
                picked[view] = list[Math.min(i, list.length - 1)]?.id;
            }
            note = '';
            renderAll();
        });
    };

    const flowMenu = (x, y, id) => {
        const uses = usersOf(id).length;
        showContextMenu(x, y, [
            { label: 'Open', icon: 'open_in_new', action: 'open' },
            { label: 'Rename', icon: 'edit', action: 'rename' },
            { label: 'Duplicate', icon: 'content_copy', action: 'duplicate' },
            { separator: true },
            { label: uses ? `Delete — used by ${uses}` : 'Delete', icon: 'delete', action: 'delete', danger: true, disabled: !!uses },
        ], (act) => {
            const flows = S().draft.flows || [];
            const i = flows.findIndex((f) => f.id === id);
            if (i < 0) return;
            if (act === 'open') picked[flowsKey()] = id;
            else if (act === 'rename') { picked[flowsKey()] = id; renderAll(); const n = el.querySelector('[data-k="flow-label"]'); n?.focus(); n?.select(); return; }
            else if (act === 'duplicate') {
                const label = `${flows[i].label || 'Flow'} (copy)`;
                const copy = { ...JSON.parse(JSON.stringify(flows[i])), id: S().wf.newFlowId(label, flows), label };
                flows.splice(i + 1, 0, copy);
                picked[flowsKey()] = copy.id;
            } else if (act === 'delete' && !uses) {
                flows.splice(i, 1);
                picked[flowsKey()] = flows[Math.min(i, flows.length - 1)]?.id;
            }
            note = '';
            renderAll();
        });
    };

    /* ── saving ────────────────────────────────────────────────────── */

    const save = async () => {
        problems = [];
        note = '';
        for (const src of sources) {
            const where = (text) => (src.label && sources.length > 1 ? `${src.label} › ${text}` : text);
            // The types this save writes as lists of their own (withoutTypeActions):
            // the bridge checks those against their types, and so does this. A
            // type left as it was keeps its older keys, which the bridge checks
            // as it always has — against every bug type at once for the bug
            // store's one table — so its rows are not held against it here.
            const pristine = JSON.parse(src.base);
            const written = (t) => Array.isArray(src.stored?.types?.[t.store]?.[t.type])
                || !src.model.isUnchangedType(src.draft, pristine, t);
            for (const t of src.types) {
                const checked = written(t);
                for (const a of listOf(t, src)) {
                    const at = { view: keyOf(src, t), pick: a.id, place: where(`${t.label} › ${a.label || 'untitled'}`) };
                    if (!String(a.label || '').trim()) problems.push({ ...at, message: 'Every action needs a name.' });
                    const f = flowById(a.flow, src);
                    if (a.flow && !f) problems.push({ ...at, message: 'It runs a flow that is gone: pick another.' });
                    else if (f && !src.model.flowAvailable(f, t.store, t.type)) {
                        problems.push({ ...at, message: `It runs “${f.label}”, which is not available to ${src.wf.typeWithArticle(t.store, t.type)}.` });
                    }
                    // What the type does not have: a status it is offered in, a field or status its flow names.
                    if (checked) for (const message of actionProblems(src.wf, t, a, f)) problems.push({ ...at, message });
                }
            }
            for (const f of src.draft.flows || []) {
                const at = { view: flowsKey(src), pick: f.id, flow: f.id, place: where(f.label || f.id) };
                if (!String(f.label || '').trim()) problems.push({ ...at, message: 'Every flow needs a name.' });
                const types = flowCheckTypes(src, f);
                const found = src.wf.checkFlow(f.flow, f.store, types, { actions: true, moves: moveTargetsOf(f.id, src) });
                if (found.length) {
                    problems.push({ ...at, message: `${found.length} thing${found.length === 1 ? '' : 's'} to fix in its steps — see the list above the flow.` });
                }
            }
        }
        if (problems.length) {
            const p0 = problems[0];
            go(p0.view, p0.pick);
            return;
        }
        // Each workflow that changed, into its own project.json.
        for (const src of sources.filter(dirtyOf)) {
            const sent = src.model.withoutTypeActions(src.draft, src.stored, src.types);
            try {
                await src.wf.saveWorkflow(sent);
                src.stored = src.wf.workflowConfig();
                src.base = JSON.stringify(src.model.withTypeActions(src.stored, src.types));
                src.draft = JSON.parse(src.base);
            } catch (err) {
                // The bridge names a type's action, or a flow, by its place in what it was sent.
                const where = (text) => (src.label && sources.length > 1 ? `${src.label} › ${text}` : text);
                problems.push(...(err.problems?.length ? err.problems : [{ where: '', message: err.message || String(err) }]).map((p) => {
                    const ta = typeActionAt(p.where);
                    if (ta) {
                        const { store, type, index: i } = ta;
                        const t = src.types.find((x) => x.store === store && x.type === type);
                        const a = sent.types?.[store]?.[type]?.[Number(i)];
                        return { ...p, view: t ? keyOf(src, t) : null, pick: a?.id, place: t ? where(`${t.label} › ${a?.label || ''}`) : '',
                                 flow: p.node_id ? a?.flow : undefined };
                    }
                    const fl = /^workflow\.flows\[(\d+)\]/.exec(p.where || '');
                    if (fl) {
                        const f = sent.flows?.[Number(fl[1])];
                        return { ...p, view: flowsKey(src), pick: f?.id, flow: f?.id, place: where(f?.label || '') };
                    }
                    return { ...p, message: where(p.message) };
                }));
            }
        }
        if (problems.length) {
            const p0 = problems.find((p) => p.view);
            if (p0) { view = p0.view; if (p0.pick) picked[view] = p0.pick; reveal(view); }
        } else {
            eventBus?.emit?.('toast:show', { type: 'info', message: `Workflow saved to project.json. Reload ${appName()} for every page to use it.` });
        }
        renderAll();
    };

    /* ── events ────────────────────────────────────────────────────── */

    el.addEventListener('input', (e) => {
        const k = e.target.dataset.k;
        if (k === 'query') {
            query = e.target.value;
            renderMid();
            const q = el.querySelector('[data-k="query"]');
            q?.focus(); q?.setSelectionRange(q.value.length, q.value.length);
            return;
        }
        if (k === 'action-label') {
            const t = typeOf(view);
            const list = listOf(t);
            const a = list.find((x) => x.id === picked[view]);
            if (!a) return;
            const before = a.label;
            a.label = e.target.value;
            // Not saved yet: its id follows its name, and so does a flow of its
            // own that still has its name (the one Add action made for it).
            const saved = JSON.parse(S().base).types?.[t.store]?.[t.type]?.some((x) => x.id === a.id);
            if (!saved) {
                const id = S().model.newActionId(a.label, list.filter((x) => x !== a));
                setMass(t, massOf(t).map((v) => (v === `action:${a.id}` ? `action:${id}` : v)));
                a.id = id;
                picked[view] = id;
                const f = flowById(a.flow);
                if (f && f.label === before && flowUses(f.id).length === 1) {
                    f.label = a.label;
                    if (!JSON.parse(S().base).flows?.some((x) => x.id === f.id)) {
                        f.id = S().wf.newFlowId(f.label, S().draft.flows.filter((x) => x !== f));
                        a.flow = f.id;
                    }
                }
            }
            renderMid(); touch();
            return;
        }
        if (k === 'flow-label') {
            const id = isFlows() ? picked[flowsKey()] : listOf(typeOf(view)).find((x) => x.id === picked[view])?.flow;
            const f = flowById(id);
            if (f) { f.label = e.target.value; renderMid(); touch(); }
        }
    });

    el.addEventListener('change', (e) => {
        const tgt = e.target;
        if (tgt.dataset.when !== undefined) {
            const a = listOf(typeOf(view)).find((x) => x.id === picked[view]);
            if (!a) return;
            const s = tgt.dataset.when;
            const now = Array.isArray(a.when) && a.when.length && !a.when.includes('*') ? a.when : [];
            a.when = s === '*' ? (tgt.checked ? ['*'] : []) : tgt.checked ? [...now, s] : now.filter((x) => x !== s);
            if (!a.when.length) a.when = ['*'];
            note = '';
            renderAll();
            return;
        }
        if (tgt.dataset.avail !== undefined) {
            const id = isFlows() ? picked[flowsKey()] : listOf(typeOf(view)).find((x) => x.id === picked[view])?.flow;
            const f = flowById(id);
            if (!f) return;
            const all = storeTypes(f.store);
            const now = Array.isArray(f.types) && f.types.length ? f.types : all;
            const next = tgt.checked ? [...new Set([...now, tgt.dataset.avail])] : now.filter((x) => x !== tgt.dataset.avail);
            if (!next.length) { tgt.checked = true; return; }          // available to nothing is no flow at all
            if (next.length === all.length) delete f.types; else f.types = all.filter((x) => next.includes(x));
            note = '';
            renderAll();
            return;
        }
        if (tgt.dataset.mass !== undefined) {
            const t = typeOf(view);
            const v = tgt.dataset.mass;
            const now = massOf(t);
            setMass(t, tgt.checked ? [...now.filter((x) => x !== v), v] : now.filter((x) => x !== v));
            touch();
        }
    });

    el.addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (!b || b.disabled) return;
        if (b.dataset.toggle) { open[b.dataset.toggle] = !isOpen(b.dataset.toggle); renderTypes(); return; }
        if (b.dataset.view) { go(b.dataset.view); return; }
        // A "Used by" link: the type and the action, wherever they are in the tree.
        if (b.dataset.goto) { go(b.dataset.goto, b.dataset.gotoPick); return; }
        if (b.dataset.pick) { picked[view] = b.dataset.pick; renderAll(); return; }
        if (b.dataset.problem) {
            const p = problems[Number(b.dataset.problem)];
            if (p?.view) go(p.view, p.pick);
            return;
        }
        const act = b.dataset.act;
        if (act === 'new-action') { addAction(); return; }
        if (act === 'own-flow') { copyFlowForAction(); return; }
        if (act === 'new-flow') {
            const f = S().model.newFlow(S().draft.flows = S().draft.flows || [], { label: query.trim() || 'New flow', store: storeChoices()[0].store });
            S().draft.flows.push(f);
            picked[flowsKey()] = f.id;
            query = '';
            note = '';
            renderAll();
            const n = el.querySelector('[data-k="flow-label"]'); n?.focus(); n?.select();
            return;
        }
        if (act === 'remove-action') {
            const t = typeOf(view);
            const list = listOf(t);
            const i = list.findIndex((a) => a.id === picked[view]);
            if (i < 0) return;
            const id = list[i].id;
            list.splice(i, 1);
            setMass(t, massOf(t).filter((v) => v !== `action:${id}`));
            picked[view] = list[Math.min(i, list.length - 1)]?.id;
            note = '';
            renderAll();
            return;
        }
        if (act === 'remove-flow') {
            const flows = S().draft.flows || [];
            const i = flows.findIndex((f) => f.id === picked[flowsKey()]);
            if (i >= 0 && !flowUses(picked[flowsKey()]).length) { flows.splice(i, 1); picked[flowsKey()] = flows[Math.min(i, flows.length - 1)]?.id; }
            note = '';
            renderAll();
            return;
        }
    });

    el.addEventListener('contextmenu', (e) => {
        const item = e.target.closest('.bd-wf__item[data-pick]');
        if (!item) return;
        e.preventDefault();
        if (isFlows()) flowMenu(e.clientX, e.clientY, item.dataset.pick);
        else actionMenu(e.clientX, e.clientY, item.dataset.pick);
    });

    renderAll();

    return () => {
        if (dirty()) {
            _kept = { bases: Object.fromEntries(sources.map((x) => [x.id, x.base])),
                      drafts: Object.fromEntries(sources.map((x) => [x.id, x.draft])), view, picked: { ...picked }, open: { ...open } };
        }
        bar.remove();
        destroyDetail();
    };
}
