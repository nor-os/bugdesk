/**
 * ticketdesk/schema_editor.js — Settings › Record types: the project's custom
 * fields, hidden built-in fields and custom statuses, per record type, and how
 * new records of each type are named and numbered.
 *
 * Modelled on Tables' Create table dialog (`../Tables/web/js/dialogs/
 * table_dialog.js`): the record types down the left, and for the chosen one a
 * row per field — name, label, type, required, and a choice field's values.
 * Below them, the built-in fields the type may hide and the statuses it adds.
 *
 * What it edits is `.bugdesk/project.json`'s `schema` (server/RecordSchema.cs)
 * and `numbering` (server/Numbering.cs), which are committed: everyone who pulls
 * the repo gets the same ones. It is drawn on the Settings page itself
 * (STORY-0032), like the workflow, with one Save for both. The bridge checks a
 * save strictly and refuses all of it on any problem, listing each; the list is
 * shown on the page and nothing typed is lost. Unsaved changes are still there
 * when you come back to the page.
 *
 * NUMBERING used to be an editor of its own, but a prefix belongs to a type:
 * each backlog type has one, and the bug types share one. The padding, first
 * number and increment belong to a store (a backlog's types share one number
 * sequence), so they are shown on every type of that store and edit the same
 * value. Nothing is renamed by a change: records keep the names they were
 * written under, and a prefix the save replaces stays readable, so links and
 * typed references to old records still resolve.
 *
 * A saved field or status keeps its NAME: records hold it as a frontmatter key
 * or a status value, and renaming the key would strand every value already
 * written. The label is what a person renames. Removing a field asks first and
 * leaves its values in the files.
 *
 * HOW A RECORD ENDS (STORY-0064). Each FINISHED status of the type — the
 * built-in ones (closed; done and dropped) and the project's own — says which
 * resolutions a record that ends there may have ended as, and which one a move
 * preselects: any in the catalogue, only some, or none at all (as backlog
 * `done` asks none). A custom status keeps them on itself; a built-in one in
 * the type's `overrides`, written only where it differs from the seed. The
 * CATALOGUE those come from is the store's — the six built-in words, then the
 * project's own, added and labelled here (`resolutions.<store>` in
 * project.json) — and is saved with the schema in one write, so a status may
 * allow a resolution the same save adds. A name the catalogue lacks (an entry
 * removed while a status still allows it) is refused by the bridge, by name.
 *
 * TYPES OF THE PROJECT'S OWN (STORY-0067). Each store's list has **New type**:
 * pick the store, then start blank (Open, then Done — somewhere to begin and
 * somewhere to end, the two statuses every type needs) or from a copy of a type
 * the store has, which copies its statuses with their roles and resolutions,
 * its fields, the built-ins it hides and — in the same save, through the
 * workflow — its moves and actions. Copied ONCE: nothing follows the original
 * afterwards. A type's name is fixed once it is created (records hold it as
 * their `type:`); its label, plural, icon, colour, parents and prefix are not.
 * Its lifecycle is an ordered list, each status with what it counts as and the
 * part it plays. **Retire** stops new records of it — it leaves New item and
 * every type picker — and keeps every record reading, showing and editing;
 * **Restore** brings it back. A type that still has records cannot be deleted,
 * only retired: the bridge refuses the delete and says so. A built-in type
 * shows its lifecycle too, read-only above the statuses the project adds.
 *
 * THE BUILT-IN TYPES ARE EDITABLE TOO (STORY-0073). Chore can be called
 * Maintenance, given an icon and a colour, and retired — never deleted: its
 * seed is in the code. Each of its built-in statuses can be relabelled, given
 * another role or none, or taken off the type (Remove; Use again undoes it),
 * but keeps its name and what it counts as. All of it is written in the type's
 * own entry — its label, plural, icon, colour and `retired`, and `overrides`
 * per status — and only where it differs from the seed, so a type put back as
 * it was writes nothing. The bridge refuses taking off a status records still
 * hold, naming how many, and a lifecycle left with no start or nothing
 * finished. A save that relabels, retires or removes reloads the page, as one
 * that changes a type of the project's own does.
 *
 * A new type's prefix is saved WITH the schema, in one write, since the type
 * must never exist without it; a built-in type's prefix is still the numbering's
 * own save. After a save that adds, removes, retires or redescribes a type the
 * page reloads: lists, pickers and filters that read the table when they load
 * must all see the new one.
 */

import { esc } from './data.js';
import { appName } from '../core/app_identity.js';
import { CONFIG, apiUrl } from './instance.js';
import {
    ANY_RESOLUTION, CATEGORY_LABEL, FIELD_TYPE_LABEL, ROLES, builtinStatusNames, childTypes, defaultPrefixOf, draftStatuses, fieldTypes, hideableFields,
    recordTypes, resolutionCatalogue, ruleBuiltins, saveSchema, schemaTypes, schemaWarnings, seededStatus, seededType, statusCategories,
    statusesOf, typeInfo, typeNameProblem,
} from './schema.js';
import { DEFAULT_BACKLOG_PREFIXES, DEFAULT_BUG_PREFIX } from './refs.js';
import { attachSelect } from './select_field.js';
import { pageBar, projectFoot } from './page_bar.js';
import { disposeFormulaEditors, markFormula, upgradeFormulaInputs } from './formula_editor.js';

const icon = (name) => `<span class="material-symbols-outlined">${name}</span>`;

/** What the note under a formula says before the bridge has checked it. */
const formulaNote = (text) => (String(text || '').trim()
    ? ''
    : 'Fields in brackets: [Points] * 2, [Assignee].[Day rate], SUM([Children].[Effort]), SUM([Rows].[Amount]).');

const FIELD_LABEL = {
    severity: 'Severity', subsystem: 'Subsystem', labels: 'Labels', links: 'Links',
    phase: 'Phase', due: 'Due', points: 'Points', resolution: 'Resolution',
};

/** What a status rule calls the built-in fields it may ask for. */
const RULE_BUILTIN_LABEL = {
    assignee: 'Assignee', reporter: 'Reporter', severity: 'Severity', subsystem: 'Subsystem', labels: 'Labels',
    due: 'Target date', points: 'Points', phase: 'Phase',
};

/** The tabs of a type, in order. */
const TABS = [
    ['general', 'General', 'badge'], ['fields', 'Fields', 'list_alt'], ['hierarchy', 'Hierarchy', 'account_tree'],
    ['statuses', 'Statuses', 'linear_scale'], ['rules', 'Status rules', 'rule'],
];

/** What hiding each built-in also switches off, said where the box is ticked. */
const HIDE_EFFECT = {
    due: 'also turns off overdue highlighting',
    points: 'also turns off the estimate check in refinement',
    severity: 'the queue then sorts by status and date instead',
    phase: 'phase grouping on the board is turned off',
    resolution: 'closing or dropping no longer asks how it ended',
};

/** What each role means, said where a status is given one (STORY-0066). */
const ROLE_LABEL = {
    start: 'Start — new records begin here', ready: 'Ready — refined, waiting to start', work: 'Work — being worked on',
    review: 'Review — handed back to check', done: 'Done — finished as planned', dropped: 'Dropped — put down unfinished',
};

/** A blank type's lifecycle: somewhere to begin and somewhere to end, the two
 *  statuses every type needs. The rest is the project's to add. */
const BLANK_LIFECYCLE = () => [
    { name: 'open', label: 'Open', category: 'active', role: 'start' },
    { name: 'done', label: 'Done', category: 'finished', role: 'done' },
];

/** A type name from its label, the way a status's is derived. */
const typeSlug = (label) => String(label || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/**
 * The workflow with `from`'s moves and actions copied to the new type `to`
 * (STORY-0067): its move table (`backlog.<type>`), its action list (`types`,
 * and the older `actions`), its mass actions and the defaults it removed — and
 * every flow limited to `from` made available to `to` too. Copied once, as the
 * statuses are. Returns a new object; `wf` is left as it was.
 */
export function copyTypeWorkflow(wf, store, from, to) {
    const out = JSON.parse(JSON.stringify(wf || {}));
    const copy = (holder) => {
        if (holder?.[from] !== undefined && holder[to] === undefined) holder[to] = JSON.parse(JSON.stringify(holder[from]));
    };
    if (store === 'backlog' && out.backlog) copy(out.backlog);
    for (const key of ['types', 'actions', 'massActions', 'removedDefaults']) copy(out[key]?.[store]);
    for (const f of Array.isArray(out.flows) ? out.flows : []) {
        if (Array.isArray(f.types) && f.types.includes(from) && !f.types.includes(to) && (f.store === store || f.store === 'any')) f.types.push(to);
    }
    return out;
}

/**
 * The workflow without anything of the deleted type `type`: its moves, actions,
 * mass actions and removed defaults, and its name in a flow's type list. A flow
 * that was for that type alone is left out too, unless something still runs it —
 * an empty list would make it every type's.
 */
export function dropTypeWorkflow(wf, store, type) {
    const out = JSON.parse(JSON.stringify(wf || {}));
    if (store === 'backlog' && out.backlog) delete out.backlog[type];
    for (const key of ['types', 'actions', 'massActions', 'removedDefaults']) if (out[key]?.[store]) delete out[key][store][type];
    if (Array.isArray(out.flows)) {
        const text = JSON.stringify({ ...out, flows: [] });
        out.flows = out.flows.filter((f) => {
            if (!Array.isArray(f.types) || !f.types.includes(type) || (f.store !== store && f.store !== 'any')) return true;
            f.types = f.types.filter((x) => x !== type);
            return f.types.length > 0 || text.includes(`"flow":"${f.id}"`);
        });
    }
    return out;
}

/** Numbering when project.json sets none — the server's defaults (Numbering.cs),
 *  with the record-type table's seeded prefixes (./refs.js). */
const NUMBERING_DEFAULT = {
    bugs: { prefix: DEFAULT_BUG_PREFIX, pad: 4, start: 1, step: 1 },
    backlog: { prefix: { ...DEFAULT_BACKLOG_PREFIXES }, pad: 4, start: 1, step: 1 },
};

/** Unsaved changes, kept across leaving the page: `{base, draft, num, curStore, curType}`. */
let _kept = null;

/** The stores this page can configure, with the types it offers for each. */
function storesHere() {
    const store = CONFIG.store || {};
    const out = [];
    if (store.hasBugs !== false && CONFIG.mode !== 'tracker') out.push('bugs');
    if (store.hasBacklog !== false) out.push('backlog');
    return out;
}

const STORE_LABEL = { bugs: 'Bugs', backlog: () => (CONFIG.mode === 'tracker' ? 'Tickets' : 'Backlog') };
const storeLabel = (s) => (typeof STORE_LABEL[s] === 'function' ? STORE_LABEL[s]() : STORE_LABEL[s]);

/** The schema as this page edits it: every store and type present — the
 *  built-in ones, then the project's own in the table's order — so switching
 *  types never meets a hole, and saved rows marked (their names are fixed). */
function schemaDraft(stores) {
    const had = schemaTypes();
    const draft = { ...had };
    for (const s of stores) {
        draft[s] = {};
        for (const info of recordTypes(s)) {
            const spec = had[s]?.[info.name] || {};
            draft[s][info.name] = {
                // A type of the project's own describes itself (STORY-0067).
                ...(info.custom ? {
                    custom: true, label: spec.label || info.label, plural: spec.plural || info.plural,
                    icon: spec.icon || '', color: spec.color || '', from: spec.from || info.from || '',
                    parents: [...(spec.parents || info.parents || [])], retired: !!(spec.retired ?? info.retired),
                    lifecycle: spec.lifecycle !== false,
                } : {
                    // What the project changes about a BUILT-IN type itself
                    // (STORY-0073): '' is the seed's own. Its parents are not
                    // edited here; a hand-written list is kept as it is.
                    label: spec.label || '', plural: spec.plural || '', icon: spec.icon || '', color: spec.color || '',
                    retired: spec.retired === true, ...(Array.isArray(spec.parents) ? { parents: [...spec.parents] } : {}),
                    // A built-in type with no lifecycle of its own (STORY-0083).
                    lifecycle: spec.lifecycle !== false,
                }),
                // What a move into each status asks for (Status rules).
                enter: JSON.parse(JSON.stringify(spec.enter && typeof spec.enter === 'object' ? spec.enter : {})),
                // The children it takes (STORY-0082): absent is any type.
                ...(Array.isArray(spec.children) ? { children: [...spec.children] } : {}),
                // Whether New offers it: off for a type made elsewhere (an Allocation).
                offerNew: spec.offerNew !== false,
                fields: (spec.fields || []).map((f) => ({ ...f, values: [...(f.values || [])], saved: true })),
                hidden: [...(spec.hidden || [])],
                statuses: (spec.statuses || []).map((x) => ({ ...x, saved: true })),
                // What the type changes about its built-in statuses: roles
                // (STORY-0066), resolutions (STORY-0064), and labels and the
                // ones it no longer walks (STORY-0073). Kept whole, so a save
                // never drops a key this page does not edit.
                overrides: JSON.parse(JSON.stringify(spec.overrides || {})),
            };
        }
    }
    return draft;
}

/**
 * What a BUILT-IN type's entry says about how it is called and drawn
 * (STORY-0073), `{label?, plural?, icon?}`: only what differs from its seed,
 * so a label, plural or icon typed back to the seed's writes nothing. A plural
 * that is the label with an s, when the label is written, is what the label
 * gives anyway and is left out too.
 */
export function builtinLook(store, type, sp) {
    const seed = seededType(store, type) || {};
    const said = (v) => String(v || '').trim();
    const label = said(sp?.label) && said(sp.label) !== seed.label ? said(sp.label) : '';
    const plural = said(sp?.plural);
    const derived = label ? `${label}s` : seed.plural;
    const icon = said(sp?.icon) && said(sp.icon) !== seed.icon ? said(sp.icon) : '';
    return {
        ...(label ? { label } : {}),
        ...(plural && plural !== derived ? { plural } : {}),
        ...(icon ? { icon } : {}),
    };
}

/** A custom bug type's own prefixes, from this copy's numbering (`{"*": …}`). */
const bugTypePrefixes = () => {
    const p = CONFIG.numbering?.bugs?.prefix;
    return p && typeof p === 'object' ? Object.fromEntries(Object.entries(p).filter(([k]) => k !== '*')) : {};
};

/** `map[key]` only when the map holds the key itself: a type may be called
 *  `constructor`, which a plain object answers from its prototype. */
const ownKey = (map, key) => (map && typeof map === 'object' && Object.hasOwn(map, key) ? map[key] : undefined);

/** Each custom type's prefix as this page edits it: the one numbering gives it,
 *  or '' — a backlog type then files under its name in capitals, a bug type
 *  under the store's shared prefix. */
const typePrefixDraft = (stores) => Object.fromEntries(stores.map((s) => [s, Object.fromEntries(
    recordTypes(s).filter((t) => t.custom).map((t) => [t.name, s === 'bugs'
        ? (ownKey(bugTypePrefixes(), t.name) || '')
        : String(ownKey(CONFIG.numbering?.backlog?.prefix, t.name) || '').toUpperCase()]))]));

/** The six built-in resolution words (RecordTypes.BuiltinResolutions). */
const BUILTIN_RESOLUTIONS = ['fixed', 'wont-fix', 'cannot-reproduce', 'not-a-bug', 'works-as-designed', 'duplicate'];

/** Each store's OWN resolutions, as this page edits them — the six built-in
 *  words are not the project's to change — with saved names marked (fixed). */
const catalogueDraft = (stores) => Object.fromEntries(stores.map((s) => [s,
    resolutionCatalogue(s).filter((r) => !r.builtin && !BUILTIN_RESOLUTIONS.includes(r.name))
        .map((r) => ({ name: r.name, label: r.label, saved: true }))]));

/** A resolution's name from its label, the way a status's is derived. */
const slugOf = (label) => String(label || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The numbering as this page edits it: numbers as strings, as typed. The
 *  built-in types' prefixes and the bug store's shared one; a custom type's is
 *  edited beside it (`typePrefixDraft`) and saved with the schema. */
function numberingDraft() {
    const cur = CONFIG.numbering || NUMBERING_DEFAULT;
    const bugs = { ...NUMBERING_DEFAULT.bugs, ...(cur.bugs || {}) };
    if (bugs.prefix && typeof bugs.prefix === 'object') bugs.prefix = bugs.prefix['*'] || DEFAULT_BUG_PREFIX;
    const builtin = (p) => Object.fromEntries(Object.entries(p || {}).filter(([k]) => Object.hasOwn(DEFAULT_BACKLOG_PREFIXES, k)));
    const back = { ...NUMBERING_DEFAULT.backlog, ...(cur.backlog || {}),
        prefix: { ...NUMBERING_DEFAULT.backlog.prefix, ...builtin(cur.backlog?.prefix) } };
    const nums = (x) => ({ pad: String(x.pad), start: String(x.start), step: String(x.step) });
    // The prefixes a save replaced, still read so old references resolve:
    // shown on Name and number, and sent back as they are.
    return {
        bugs: { prefix: bugs.prefix, ...nums(bugs), previous: [...(cur.bugs?.previous || [])] },
        backlog: { prefix: { ...back.prefix }, ...nums(back),
            previous: JSON.parse(JSON.stringify(cur.backlog?.previous || {})) },
    };
}

/**
 * Fill `el` with the Record types page. Returns its cleanup.
 * @param {HTMLElement} el
 * @param {object} [o]
 * @param {object} [o.eventBus]
 * @param {string} [o.store]   preselect a store
 * @param {string} [o.type]    and a type
 * @param {Function} [o.reload]  what a save that changed the types does next; a page reload by default
 */
export function mountRecordTypes(el, { eventBus = null, store = null, type = null, actions = null, reload = null } = {}) {
    const stores = storesHere();
    let draft = schemaDraft(stores);
    let num = numberingDraft();
    let cat = catalogueDraft(stores);
    let tp = typePrefixDraft(stores);
    let base = JSON.stringify({ draft, num, cat, tp });
    // The types this page made, `store:name` → the type copied ('' for blank),
    // and the saved ones it deleted: the workflow save follows both.
    let made = {};
    let gone = [];

    let curStore = stores.includes(store) ? store : stores[0];
    let curType = type && recordTypes(curStore).some((t) => t.name === type) ? type : recordTypes(curStore)[0].name;
    let note = '';
    if (_kept) {
        if (_kept.base === base) {
            ({ draft, num, cat, tp, made, gone } = _kept);
            if (!store) ({ curStore, curType } = _kept);
        } else note = 'Your unsaved changes to record types were dropped: they were saved elsewhere meanwhile.';
        _kept = null;
    }
    let confirmRemove = null;      // `field:<i>`, `status:<i>` or `type` awaiting a yes
    let problems = [];
    let selects = [];
    let saving = false;
    // The New type form while it is open: `{store, from, label, name, plural, prefix, icon, touched}`.
    let making = null;
    // The tab shown for the chosen type; kept when another type is picked.
    let tab = 'general';

    const page = document.createElement('div');
    page.className = 'bd-proj';
    const body = document.createElement('div');
    body.className = 'bd-schema bd-schema--page bd-surface';
    page.innerHTML = projectFoot();
    page.prepend(body);

    const spec = () => draft[curStore][curType];
    const isCustom = () => !!spec()?.custom;
    /** Moves and actions the made and deleted types still need: a Save whose
     *  workflow half failed leaves them, and the next Save writes them. */
    const flowPending = () => Object.keys(made).length > 0 || gone.length > 0;
    const dirty = () => JSON.stringify({ draft, num, cat, tp }) !== base || flowPending();
    /** What a type is called on this page: by its draft label — a built-in
     *  one's, when the page gave it none, its seed's (STORY-0073). */
    const labelOf = (s, t) => (draft[s][t]?.custom ? draft[s][t].label || t
        : draft[s][t]?.label || seededType(s, t)?.label || typeInfo(s, t)?.label || t);

    /** The bar's state and Save/Discard, without redrawing the page under the caret. */
    const bar = pageBar(actions, page, (act) => {
        if (act === 'save') { save(); return; }
        ({ draft, num, cat, tp } = JSON.parse(base));
        made = {}; gone = []; making = null;
        if (!draft[curStore]?.[curType]) curType = Object.keys(draft[curStore])[0];
        problems = []; note = ''; confirmRemove = null;
        render();
    });
    const syncBar = () => bar.sync({ dirty: dirty(), busy: saving, note });

    const typeNav = () => stores.map((s) => `
        <div class="bd-schema__group">${esc(storeLabel(s))}</div>
        ${Object.keys(draft[s]).map((t) => {
            const sp = draft[s][t];
            const n = sp.custom ? 0 : sp.fields.length + sp.statuses.length + sp.hidden.length;
            const on = !making && s === curStore && t === curType;
            return `<button type="button" class="bd-schema__type${on ? ' bd-schema__type--on' : ''}${sp.retired ? ' bd-schema__type--retired' : ''}"
                        data-store="${s}" data-type="${t}" aria-pressed="${on}">
                        ${esc(labelOf(s, t))}${sp.retired ? ' <span class="td-dim">retired</span>' : ''}${n ? `<span class="bd-schema__count">${n}</span>` : ''}
                    </button>`;
        }).join('')}
        <button type="button" class="bd-schema__type bd-schema__newtype" data-newtype="${s}">${icon('add')} New type</button>`).join('');

    /* ── a new type (STORY-0067) ──────────────────────────────────────── */

    /** The fields a typed label fills in until they are typed themselves. */
    const deriveMaking = () => {
        const m = making;
        if (!m.touched.name) m.name = typeSlug(m.label);
        if (!m.touched.plural) m.plural = m.label.trim() ? `${m.label.trim()}s` : '';
        if (!m.touched.prefix) m.prefix = m.store === 'backlog' ? defaultPrefixOf(m.name) : '';
    };

    const makingForm = () => {
        const m = making;
        const kinds = Object.keys(draft[m.store]).filter((t) => !draft[m.store][t].retired || t === m.from);
        const row = (k, label, value, hint, cls = '') => `
            <label class="ea-modal__row bd-schema__num">
                <span>${esc(label)}</span>
                <input type="text" class="${cls}" data-mk="${k}" value="${esc(value)}" aria-label="${esc(label)}">
                <span class="td-dim">${esc(hint)}</span>
            </label>`;
        return `
            <h3 class="bd-schema__h">New record type</h3>
            ${problems.length ? `<div class="bd-schema__problems" role="alert">${icon('error')}<ul>${
                problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
            <section class="bd-schema__new">
                ${stores.length > 1 ? `<label class="ea-modal__row bd-schema__num"><span>Store</span>
                    <select data-mk="store" aria-label="Store">${stores.map((s) =>
                        `<option value="${s}"${s === m.store ? ' selected' : ''}>${esc(storeLabel(s))}</option>`).join('')}</select>
                    <span class="td-dim">Its records share the store's folder, numbers, pages and filters.</span></label>` : ''}
                <label class="ea-modal__row bd-schema__num"><span>Start from</span>
                    <select data-mk="from" aria-label="Start from">
                        <option value=""${m.from ? '' : ' selected'}>Blank: Open, then Done</option>
                        ${kinds.map((t) => `<option value="${esc(t)}"${t === m.from ? ' selected' : ''}>A copy of ${esc(labelOf(m.store, t))}</option>`).join('')}
                    </select>
                    <span class="td-dim">A copy takes its statuses, fields, hidden fields, moves and actions once; nothing follows the original afterwards.</span></label>
                ${row('label', 'Label', m.label, 'What every list and picker calls it: Question.')}
                ${row('name', 'Name', m.name, 'Records hold it as their type, so it is fixed once the type is created. a-z, 0-9, - and _.', 'td-mono')}
                ${row('plural', 'Plural', m.plural, 'Questions.')}
                ${row('prefix', 'Prefix', m.prefix, m.store === 'bugs'
                    ? 'Letters only. Empty: it shares the bug prefix with every bug type.'
                    : 'Letters only, and never one another type uses or used.', 'td-mono')}
                ${row('icon', 'Icon', m.icon, 'A Material Symbols name, such as help. Empty: label.', 'td-mono')}
                <div class="bd-schema__newacts">
                    <button type="button" class="ea-btn ea-btn--primary" data-make="create">${icon('add')} Create type</button>
                    <button type="button" class="ea-btn" data-make="cancel">Cancel</button>
                    <span class="td-dim">It is saved to project.json with Save.</span>
                </div>
            </section>`;
    };

    /** A store's resolution catalogue as this page has it: built-ins, then its own. */
    const catalogueOf = (s) => [
        ...resolutionCatalogue(s).filter((r) => BUILTIN_RESOLUTIONS.includes(r.name)),
        ...cat[s].filter((r) => r.name || r.label).map((r) => ({ name: r.name || slugOf(r.label), label: r.label || r.name })),
    ];

    /** A type's lifecycle as this page has it, unsaved changes included: a
     *  custom type's own statuses; a built-in type's built-in ones as its draft
     *  overrides relabel, re-role or take them off, with the ones it adds
     *  placed among them as the table places them. */
    const draftLifecycle = (s, t) => {
        const sp = draft[s][t];
        if (sp.custom) return sp.statuses;
        return draftStatuses(s, t, sp, catalogueOf(s)) || statusesOf(s, t);
    };

    /** The new type's entry, blank or copied from `from` as it is on this page. */
    const newSpec = (m) => {
        const label = m.label.trim();
        const base0 = { custom: true, label, plural: m.plural.trim() || `${label}s`, icon: m.icon.trim(), color: '',
            from: m.from, parents: [], retired: false, fields: [], hidden: [], statuses: BLANK_LIFECYCLE(), overrides: {} };
        if (!m.from) return base0;
        const src = draft[m.store][m.from];
        const info = typeInfo(m.store, m.from);
        // A custom type's lifecycle is its own statuses; a built-in type's, its
        // effective statuses (built-in and added) as this page has them.
        const statuses = draftLifecycle(m.store, m.from).map((x) => ({
            name: x.name, label: x.label || x.name, category: x.category || 'active', role: x.role || '',
            ...(x.category === 'finished' && Array.isArray(x.resolutions) ? { resolutions: [...x.resolutions] } : {}),
            ...(x.category === 'finished' && x.resolution ? { resolution: x.resolution } : {}),
        }));
        return {
            ...base0, icon: m.icon.trim() || (src.custom ? src.icon : info?.icon) || '', color: src.custom ? src.color : info?.color || '',
            parents: [...(src.custom ? src.parents : info?.parents || [])],
            fields: src.fields.map(({ saved: _s, ...f }) => ({ ...f, values: [...(f.values || [])] })),
            hidden: [...src.hidden], statuses,
        };
    };

    const fieldRows = () => {
        const fields = spec().fields;
        if (!fields.length) return '<div class="td-dim bd-schema__empty">No custom fields on this type.</div>';
        return `<div class="bd-schema__fhdr"><span></span><span>Name</span><span>Label</span><span>Type</span>
                    <span>Required</span><span></span></div>`
            + fields.map((f, i) => {
                if (confirmRemove === `field:${i}`) {
                    return `<div class="bd-schema__confirm">
                        Remove <b>${esc(f.label || f.name)}</b>? Values already in records stay in the files.
                        <button type="button" class="ea-btn ea-btn--danger" data-yes="field:${i}">Remove</button>
                        <button type="button" class="ea-btn" data-no="1">Keep</button>
                    </div>`;
                }
                return `<div class="ea-modal__row bd-schema__frow" data-field="${i}">
                    <span class="bd-schema__move">
                        <button type="button" data-up="field:${i}" title="Move up" ${i === 0 ? 'disabled' : ''}>${icon('arrow_upward')}</button>
                        <button type="button" data-down="field:${i}" title="Move down" ${i === fields.length - 1 ? 'disabled' : ''}>${icon('arrow_downward')}</button>
                    </span>
                    <input type="text" class="td-mono" data-k="name" value="${esc(f.name)}" ${f.saved ? 'readonly title="A saved field keeps its name: records hold it as a key. Rename the label."' : ''}
                           placeholder="not_before" aria-label="Field name">
                    <input type="text" data-k="label" value="${esc(f.label || '')}" placeholder="Not before" aria-label="Label">
                    <select data-k="type" data-sel="field:${i}">${fieldTypes().map((t) =>
                        `<option value="${t}"${t === f.type ? ' selected' : ''}>${esc(FIELD_TYPE_LABEL[t] || t)}</option>`).join('')}</select>
                    <label class="bd-schema__req"><input type="checkbox" data-k="required" ${f.required ? 'checked' : ''}></label>
                    <button type="button" class="bd-schema__rm" data-rm="field:${i}" title="Remove this field">${icon('close')}</button>
                    ${f.type === 'choice' ? `
                    <div class="bd-schema__values">
                        <span class="td-dim">Values</span>
                        <input type="text" data-k="values" value="${esc((f.values || []).join(', '))}"
                               placeholder="low, medium, high" aria-label="Choice values, comma-separated">
                    </div>` : ''}
                    ${f.type === 'calculated' ? `
                    <div class="bd-schema__values bd-schema__formula">
                        <span class="td-dim">Formula</span>
                        <input type="text" class="td-mono" data-k="formula" data-formula value="${esc(f.formula || '')}"
                               placeholder="SUM([Children].[Effort])" aria-label="Formula" spellcheck="false">
                        <span class="bd-schema__fcheck td-dim" data-fcheck="${i}">${esc(formulaNote(f.formula))}</span>
                    </div>` : ''}
                </div>`;
            }).join('');
    };

    const hiddenRows = () => {
        const list = hideableFields(curStore);
        return list.map((name) => `
            <label class="bd-schema__hide">
                <input type="checkbox" data-hide="${name}" ${spec().hidden.includes(name) ? '' : 'checked'}>
                <span>${esc(FIELD_LABEL[name] || name)}</span>
                ${HIDE_EFFECT[name] ? `<span class="td-dim">— hiding it ${esc(HIDE_EFFECT[name])}</span>` : ''}
            </label>`).join('');
    };

    /** A status's role, as a plain select: none, or one of the parts a status plays. */
    const roleSelect = (st, attr = 'data-lk="role"') => `<select ${attr} aria-label="Role">
        <option value=""${st.role ? '' : ' selected'}>No role</option>
        ${ROLES.map((r) => `<option value="${r}"${r === st.role ? ' selected' : ''}>${esc(ROLE_LABEL[r] || r)}</option>`).join('')}</select>`;

    /**
     * The type's lifecycle as an ordered list, each status with what it counts
     * as and the part it plays. A built-in type's is read-only — its built-in
     * statuses are the seed's, the ones the project added placed among them —
     * and is shown above the statuses it adds.
     */
    const lifecycleList = () => `<ol class="bd-schema__life">${draftLifecycle(curStore, curType).map((x) => `
        <li><b>${esc(x.label)}</b> <code>${esc(x.name)}</code>
            <span class="td-dim">${esc(CATEGORY_LABEL[x.category] || x.category)}${x.role ? ` · ${esc(x.role)}` : ''}${x.custom ? ' · added' : ''}</span></li>`).join('')}</ol>`;

    /** The built-in statuses a built-in type walks, as seeded: its ladder, and
     *  `dropped` in the backlog. What its overrides may change. */
    const builtinWalks = () => {
        const seed = seededType(curStore, curType);
        return seed ? [...seed.ladder, ...(curStore === 'backlog' ? ['dropped'] : [])] : [];
    };

    /** Change one key of a built-in status's override; `undefined` takes the key
     *  away, and an override left saying nothing is not written at all. */
    const setOverride = (name, key, value) => {
        const sp = spec();
        sp.overrides = sp.overrides || {};
        const o = { ...(sp.overrides[name] || {}) };
        if (value === undefined) delete o[key]; else o[key] = value;
        if (Object.keys(o).length) sp.overrides[name] = o; else delete sp.overrides[name];
    };

    /**
     * A built-in type's own statuses, editable (STORY-0073): each keeps its name
     * (records hold it) and what it counts as (every open view reads that), and
     * may be relabelled, given another role or none, or taken off the type —
     * Remove, which the bridge refuses while records still stand in it, and
     * which "Use again" undoes. Only what differs from the seed is written, in
     * the type's `overrides`, so a type changed back is the seed again.
     */
    const builtinStatusRows = () => {
        const ov = spec().overrides || {};
        return `<div class="bd-schema__shdr bd-schema__shdr--builtin"><span>Name</span><span>Label</span><span>Counts as</span>
                    <span>Role</span><span></span></div>`
            + builtinWalks().map((n) => {
                const seed = seededStatus(curStore, n) || {};
                const o = ov[n] || {};
                const gone = o.removed === true;
                const role = typeof o.role === 'string' ? o.role : seed.role || '';
                return `<div class="ea-modal__row bd-schema__srow bd-schema__srow--builtin${gone ? ' bd-schema__srow--removed' : ''}" data-bstatus="${esc(n)}">
                    <code>${esc(n)}</code>
                    <input type="text" data-bk="label" value="${esc(o.label || '')}" placeholder="${esc(seed.label || n)}"
                           aria-label="Label of ${esc(n)}"${gone ? ' disabled' : ''}>
                    <span class="td-dim">${esc(CATEGORY_LABEL[seed.category] || seed.category || '')}</span>
                    ${gone ? '<span class="td-dim">Not used by this type</span>' : roleSelect({ role }, 'data-bk="role"')}
                    <button type="button" class="ea-btn" data-bremove="${esc(n)}"
                            title="${gone ? 'Walk this status again' : 'This type stops using the status. Refused while records still hold it.'}">${
                        gone ? `${icon('undo')} Use again` : `${icon('close')} Remove`}</button>
                </div>`;
            }).join('');
    };

    /** A custom type's lifecycle, editable: every status, in order. */
    const lifecycleRows = () => {
        const sts = spec().statuses;
        if (!sts.length) return '<div class="td-dim bd-schema__empty">No statuses yet. A type needs one to start in and one finished.</div>';
        return `<div class="bd-schema__shdr bd-schema__shdr--life"><span></span><span>Name</span><span>Label</span><span>Counts as</span>
                    <span>Role</span><span></span></div>`
            + sts.map((st, i) => {
                if (confirmRemove === `status:${i}`) {
                    return `<div class="bd-schema__confirm">
                        Remove the status <b>${esc(st.label || st.name)}</b>? It is refused while records still hold it.
                        <button type="button" class="ea-btn ea-btn--danger" data-yes="status:${i}">Remove</button>
                        <button type="button" class="ea-btn" data-no="1">Keep</button>
                    </div>`;
                }
                return `<div class="ea-modal__row bd-schema__srow bd-schema__srow--life" data-status="${i}">
                    <span class="bd-schema__move">
                        <button type="button" data-up="status:${i}" title="Move up" ${i === 0 ? 'disabled' : ''}>${icon('arrow_upward')}</button>
                        <button type="button" data-down="status:${i}" title="Move down" ${i === sts.length - 1 ? 'disabled' : ''}>${icon('arrow_downward')}</button>
                    </span>
                    <input type="text" class="td-mono" data-k="name" value="${esc(st.name)}" ${st.saved ? 'readonly title="A saved status keeps its name: records hold it. Rename the label."' : ''}
                           placeholder="answering" aria-label="Status name">
                    <input type="text" data-k="label" value="${esc(st.label || '')}" placeholder="Answering" aria-label="Label">
                    <select data-lk="category" aria-label="Counts as">${statusCategories().map((c) =>
                        `<option value="${c}"${c === st.category ? ' selected' : ''}>${esc(CATEGORY_LABEL[c] || c)}</option>`).join('')}</select>
                    ${roleSelect(st)}
                    <button type="button" class="bd-schema__rm" data-rm="status:${i}" title="Remove this status">${icon('close')}</button>
                </div>`;
            }).join('');
    };

    /**
     * Which types may sit under this one (STORY-0082) and, for a type of the
     * project's own, whether it walks a lifecycle of its own (STORY-0083).
     * "Any type" is no `children` key at all, which is how every type was
     * before; a list is a rule New child, a move and a retype follow.
     */
    const structureRows = (custom) => {
        const sp = spec();
        const all = Object.keys(draft[curStore]);
        const mode = !Array.isArray(sp.children) ? 'any' : sp.children.length ? 'only' : 'none';
        return `<div class="ea-modal__row bd-schema__parents"><span>Takes under it</span>
                <span><select data-childmode="1" aria-label="Which types may sit under it">
                    <option value="any"${mode === 'any' ? ' selected' : ''}>Any type</option>
                    <option value="only"${mode === 'only' ? ' selected' : ''}>Only these types</option>
                    <option value="none"${mode === 'none' ? ' selected' : ''}>Nothing</option></select>
                ${mode === 'only' ? all.map((t) => `<label><input type="checkbox" data-child="${esc(t)}"${sp.children.includes(t) ? ' checked' : ''}> ${esc(labelOf(curStore, t))}</label>`).join(' ') : ''}</span>
                <span class="td-dim">A rule: New child, a move and a retype offer and accept only these. Records already under it stay where they are.</span></div>
            <label class="ea-modal__row bd-schema__num"><span>Lifecycle</span>
                <span><input type="checkbox" data-lifecycle="1"${sp.lifecycle === false ? '' : ' checked'}> Walks a lifecycle of its own</span>
                <span class="td-dim">Off: one status, no moves; its records follow the record they sit under, never hold it open, and are not work of their own on a board (like an Allocation).${custom ? '' : ' Built-in types walk one unless this is turned off.'}</span></label>
            <label class="ea-modal__row bd-schema__num"><span>New</span>
                <span><input type="checkbox" data-offernew="1"${sp.offerNew === false ? '' : ' checked'}> Offered under New</span>
                <span class="td-dim">Off: the lists' New buttons and menus leave it out; its records are made where they belong (an Allocation from its parent's table).</span></label>`;
    };

    /** What the type is: its label, plural, icon, colour and parents, and
     *  Retire / Restore / Delete. Only for a type of the project's own. */
    const typeRows = () => {
        const sp = spec();
        const row = (k, label, value, hint, cls = '') => `
            <label class="ea-modal__row bd-schema__num">
                <span>${esc(label)}</span>
                <input type="text" class="${cls}" data-tk="${k}" value="${esc(value)}" aria-label="${esc(label)}">
                <span class="td-dim">${esc(hint)}</span>
            </label>`;
        const confirm = confirmRemove === 'type' ? `<div class="bd-schema__confirm">
                Delete the type <b>${esc(sp.label || curType)}</b>? It is refused while records still have it as their type: retire it then.
                <button type="button" class="ea-btn ea-btn--danger" data-yes="type">Delete</button>
                <button type="button" class="ea-btn" data-no="1">Keep</button>
            </div>` : '';
        return `${confirm}
            ${sp.retired ? `<div class="bd-schema__hint bd-schema__retired">${icon('inventory_2')} Retired: it is not offered when filing, and no new ${esc((sp.plural || '').toLowerCase())} can be made. Its records still read, show and edit.</div>` : ''}
            <label class="ea-modal__row bd-schema__num"><span>Name</span>
                <input type="text" class="td-mono" value="${esc(curType)}" readonly aria-label="Name">
                <span class="td-dim">Fixed: records hold it as their type.${sp.from ? ` Copied from ${esc(labelOf(curStore, sp.from))}.` : ''}</span></label>
            ${row('label', 'Label', sp.label || '', 'What every list and picker calls it.')}
            ${row('plural', 'Plural', sp.plural || '', 'A list of several.')}
            ${row('icon', 'Icon', sp.icon || '', 'A Material Symbols name. Empty: label.', 'td-mono')}
            ${row('color', 'Colour', sp.color || '', '#rrggbb, or empty.', 'td-mono')}`;
    };

    /**
     * Where the type stands in the hierarchy: the types it sits under (a guide
     * for pickers), the types it takes under it (a rule), whether it walks a
     * lifecycle and whether New offers it. A built-in type sits under its
     * seed's parents until the project ticks its own; Built-in puts them back.
     */
    const hierarchyRows = () => {
        const sp = spec();
        const custom = isCustom();
        const others = Object.keys(draft[curStore]).filter((t) => t !== curType);
        const own = Array.isArray(sp.parents);
        const seedParents = custom ? [] : (seededType(curStore, curType)?.parents || typeInfo(curStore, curType)?.parents || []);
        const parents = own ? sp.parents : seedParents;
        return `<div class="ea-modal__row bd-schema__parents"><span>Sits under</span>
                <span>${others.map((t) => `<label><input type="checkbox" data-parent="${esc(t)}"${parents.includes(t) ? ' checked' : ''}> ${esc(labelOf(curStore, t))}</label>`).join(' ')}
                ${!custom && own ? `<button type="button" class="ea-btn" data-parentsreset="1" title="Sit under the types the built-in ${esc(labelOf(curStore, curType))} sits under">${icon('undo')} Built-in</button>` : ''}</span>
                <span class="td-dim">The first ticked is where a picker looks first. None: it sits at the top level. A guide, never enforced.${!custom && !own ? ' Built-in: as shipped.' : ''}</span></div>
            ${structureRows(custom)}`;
    };

    /**
     * What a BUILT-IN type is called and how it looks (STORY-0073): each box
     * empty stands for the seed's own, shown as its placeholder. Retire stops
     * new records of it, as for a type of the project's own; there is no
     * Delete — its seed is in the code, and its records always read.
     */
    const builtinTypeRows = () => {
        const sp = spec();
        const seed = seededType(curStore, curType) || {};
        const plural = sp.plural || (sp.label ? `${sp.label}s` : seed.plural || '');
        const row = (k, label, value, placeholder, hint, cls = '') => `
            <label class="ea-modal__row bd-schema__num">
                <span>${esc(label)}</span>
                <input type="text" class="${cls}" data-tk="${k}" value="${esc(value)}" placeholder="${esc(placeholder)}" aria-label="${esc(label)}">
                <span class="td-dim">${esc(hint)}</span>
            </label>`;
        return `${sp.retired ? `<div class="bd-schema__hint bd-schema__retired">${icon('inventory_2')} Retired: it is not offered when filing, and no new ${esc(plural.toLowerCase())} can be made. Its records still read, show and edit.</div>` : ''}
            <label class="ea-modal__row bd-schema__num"><span>Name</span>
                <input type="text" class="td-mono" value="${esc(curType)}" readonly aria-label="Name">
                <span class="td-dim">Built in: records hold it as their type. It can be retired, never deleted.</span></label>
            ${row('label', 'Label', sp.label || '', seed.label || curType, `What every list and picker calls it. Empty: ${seed.label || curType}.`)}
            ${row('plural', 'Plural', sp.plural || '', sp.label ? `${sp.label}s` : seed.plural || '', 'A list of several.')}
            ${row('icon', 'Icon', sp.icon || '', seed.icon || '', `A Material Symbols name. Empty: ${seed.icon || 'its own'}.`, 'td-mono')}
            ${row('color', 'Colour', sp.color || '', '', '#rrggbb, or empty.', 'td-mono')}`;
    };

    /* ── status rules ────────────────────────────────────────────────── */

    /** The fields a status rule may name on this type: its own (not
     *  calculated) and the built-in ones a person fills in, unless hidden. */
    const ruleChoices = () => [
        ...spec().fields.filter((f) => f.name && f.type !== 'calculated').map((f) => ({ name: f.name, label: f.label || f.name })),
        ...ruleBuiltins(curStore).filter((b) => !spec().hidden.includes(b))
            .map((b) => ({ name: b, label: RULE_BUILTIN_LABEL[b] || b })),
    ];

    /**
     * Each status of the type, with the fields a move into it asks for: shown
     * in the move's dialog, filled with what the record has, and with Required
     * refused when left empty — by the bridge too, whoever saves.
     */
    const ruleRows = () => {
        const sp = spec();
        const choices = ruleChoices();
        const labelOfField = (n) => choices.find((c) => c.name === n)?.label || n;
        const statuses = draftLifecycle(curStore, curType).filter((x) => x.name);
        return `<div class="td-dim bd-schema__hint">A move into a status asks for the fields listed under it, in this order, filled with what the record has. A required one must be filled in: the move is refused while it is empty, whoever makes it. Finished statuses also ask how a record ended (Statuses tab), and a move's message is set in Settings › Workflow.</div>`
            + statuses.map((x) => {
                const list = sp.enter?.[x.name] || [];
                const free = choices.filter((c) => !list.some((e) => e.field === c.name));
                return `<div class="bd-schema__rule" data-rule="${esc(x.name)}">
                    <div class="bd-schema__rulehead"><b>${esc(x.label || x.name)}</b>
                        <span class="td-dim">${esc(CATEGORY_LABEL[x.category] || x.category || '')}</span>
                        ${free.length ? `<select data-ruleadd="${esc(x.name)}" aria-label="Ask for a field when moving to ${esc(x.label || x.name)}">
                            <option value="">Ask for a field…</option>
                            ${free.map((c) => `<option value="${esc(c.name)}">${esc(c.label)}</option>`).join('')}</select>` : ''}
                    </div>
                    ${list.length ? list.map((e, i) => `
                    <div class="ea-modal__row bd-schema__rulerow" data-rulei="${i}">
                        <span class="bd-schema__move">
                            <button type="button" data-ruleup="${esc(x.name)}:${i}" title="Move up" ${i === 0 ? 'disabled' : ''}>${icon('arrow_upward')}</button>
                            <button type="button" data-ruledown="${esc(x.name)}:${i}" title="Move down" ${i === list.length - 1 ? 'disabled' : ''}>${icon('arrow_downward')}</button>
                        </span>
                        <span class="${choices.some((c) => c.name === e.field) ? '' : 'td-unknown'}"
                              ${choices.some((c) => c.name === e.field) ? '' : 'title="Not a field this type can ask for any more: remove it. The save is refused until then."'}>${esc(labelOfField(e.field))}</span>
                        <label><input type="checkbox" data-rulereq="${esc(x.name)}:${i}"${e.required ? ' checked' : ''}> Required</label>
                        <button type="button" class="bd-schema__rm" data-rulerm="${esc(x.name)}:${i}" title="Stop asking for it">${icon('close')}</button>
                    </div>`).join('') : '<div class="td-dim bd-schema__empty">Asks for nothing more.</div>'}
                </div>`;
            }).join('');
    };

    const statusRows = () => {
        const sts = spec().statuses;
        // A built-in status the type no longer walks is nowhere to sit after.
        const builtins = builtinStatusNames(curStore).filter((b) => spec().overrides?.[b]?.removed !== true);
        const head = `<div class="td-dim bd-schema__builtin">Built in: ${builtins.map((b) => `<code>${esc(b)}</code>`).join(' ')}</div>`;
        if (!sts.length) return head + '<div class="td-dim bd-schema__empty">No custom statuses on this type.</div>';
        return head + `<div class="bd-schema__shdr"><span></span><span>Name</span><span>Label</span><span>Counts as</span>
                    <span>After</span><span>Role</span><span></span></div>`
            + sts.map((st, i) => {
                if (confirmRemove === `status:${i}`) {
                    return `<div class="bd-schema__confirm">
                        Remove the status <b>${esc(st.label || st.name)}</b>? It is refused while records still hold it.
                        <button type="button" class="ea-btn ea-btn--danger" data-yes="status:${i}">Remove</button>
                        <button type="button" class="ea-btn" data-no="1">Keep</button>
                    </div>`;
                }
                const afterOpts = ['', ...builtins, ...sts.filter((_, j) => j !== i).map((x) => x.name).filter(Boolean)];
                return `<div class="ea-modal__row bd-schema__srow" data-status="${i}">
                    <span class="bd-schema__move">
                        <button type="button" data-up="status:${i}" title="Move up" ${i === 0 ? 'disabled' : ''}>${icon('arrow_upward')}</button>
                        <button type="button" data-down="status:${i}" title="Move down" ${i === sts.length - 1 ? 'disabled' : ''}>${icon('arrow_downward')}</button>
                    </span>
                    <input type="text" class="td-mono" data-k="name" value="${esc(st.name)}" ${st.saved ? 'readonly title="A saved status keeps its name: records hold it. Rename the label."' : ''}
                           placeholder="blocked" aria-label="Status name">
                    <input type="text" data-k="label" value="${esc(st.label || '')}" placeholder="Blocked" aria-label="Label">
                    <select data-k="category" data-sel="status:${i}">${statusCategories().map((c) =>
                        `<option value="${c}"${c === st.category ? ' selected' : ''}>${esc(CATEGORY_LABEL[c] || c)}</option>`).join('')}</select>
                    <select data-k="after" data-sel="after:${i}">${afterOpts.map((a) =>
                        `<option value="${esc(a)}"${a === (st.after || '') ? ' selected' : ''}>${a ? esc(a) : 'Before the finished ones'}</option>`).join('')}</select>
                    ${roleSelect(st)}
                    <button type="button" class="bd-schema__rm" data-rm="status:${i}" title="Remove this status">${icon('close')}</button>
                </div>`;
            }).join('');
    };

    /* ── how a record ends (STORY-0064) ─────────────────────────────── */

    /** The store's whole catalogue as this page has it: built-ins, then its own. */
    const catalogueHere = () => catalogueOf(curStore);
    const resLabel = (n) => catalogueHere().find((r) => r.name === n)?.label || n;

    /**
     * The finished statuses of the type, as `{key, label, list, def}` — `key`
     * is `b:<name>` for a built-in (kept in `overrides`) or `c:<index>` for a
     * custom one; `list` null is "any resolution in the catalogue".
     */
    const finishedRows = () => {
        const sp = spec();
        // A custom type's statuses are all its own: none is kept in overrides.
        // A built-in type's as this page has them: one removed or put back
        // since the load is gone or back here at once.
        const builtins = (sp.custom ? [] : draftLifecycle(curStore, curType)).filter((x) => !x.custom && x.category === 'finished').map((x) => {
            const seed = seededStatus(curStore, x.name) || {};
            const o = sp.overrides?.[x.name] || {};
            return { key: `b:${x.name}`, label: x.label, builtin: true,
                list: o.resolutions === ANY_RESOLUTION ? null
                    : Array.isArray(o.resolutions) ? o.resolutions : (Array.isArray(seed.resolutions) ? seed.resolutions : null),
                def: o.resolution ?? seed.resolution ?? '' };
        });
        const custom = sp.statuses.map((st, i) => ({ st, i })).filter(({ st }) => st.category === 'finished' && (st.name || st.label))
            .map(({ st, i }) => ({ key: `c:${i}`, label: st.label || st.name, builtin: false,
                list: Array.isArray(st.resolutions) ? st.resolutions : null, def: st.resolution || '' }));
        return [...builtins, ...custom];
    };

    /** What the status preselects, as the bridge works it out (RecordTypes.Settle). */
    const effectiveDefault = (row) => {
        const allowed = row.list || catalogueHere().map((r) => r.name);
        if (row.def && allowed.includes(row.def)) return row.def;
        const store = curStore === 'bugs' ? 'fixed' : 'wont-fix';
        return !row.list && allowed.includes(store) ? store : allowed[0] || '';
    };

    /** Write one finished status's resolutions back into the draft. A built-in
     *  status's are written into `overrides` only where they differ from its seed. */
    const setResolutions = (key, list, def) => {
        const [kind, ref] = key.split(':');
        const allowed = list || catalogueHere().map((r) => r.name);
        if (def && !allowed.includes(def)) def = '';
        if (kind === 'c') {
            const st = spec().statuses[Number(ref)];
            if (list) st.resolutions = list; else delete st.resolutions;
            if (def && list?.length !== 0) st.resolution = def; else delete st.resolution;
            return;
        }
        const seed = seededStatus(curStore, ref) || {};
        const sp = spec();
        sp.overrides = sp.overrides || {};
        const o = { ...(sp.overrides[ref] || {}) };
        const seedList = Array.isArray(seed.resolutions) ? seed.resolutions : null;
        const same = JSON.stringify(list) === JSON.stringify(seedList);
        // "Any" on a status seeded with a list of its own (done asks none) is
        // "*": an override with no list means the seed's, and the catalogue
        // spelled out would stop following it when an entry is added or removed.
        if (same) delete o.resolutions; else o.resolutions = list || ANY_RESOLUTION;
        if (!def || def === (seed.resolution || '')) delete o.resolution; else o.resolution = def;
        if (Object.keys(o).length) sp.overrides[ref] = o; else delete sp.overrides[ref];
    };

    const resolutionRows = () => {
        const rows = finishedRows();
        const catalogue = catalogueHere();
        const own = cat[curStore];
        const catRows = own.map((r, i) => `
            <div class="ea-modal__row bd-schema__rrow" data-res="${i}">
                <input type="text" class="td-mono" data-rk="name" value="${esc(r.name)}" ${r.saved ? 'readonly title="A saved resolution keeps its name: records hold it. Rename the label."' : ''}
                       placeholder="answered" aria-label="Resolution name">
                <input type="text" data-rk="label" value="${esc(r.label || '')}" placeholder="Answered" aria-label="Resolution label">
                <button type="button" class="bd-schema__rm" data-rmres="${i}" title="Remove this resolution">${icon('close')}</button>
            </div>`).join('');
        const statusBlock = rows.map((row) => {
            const mode = row.list === null ? 'any' : row.list.length ? 'some' : 'none';
            const allowed = row.list || catalogue.map((r) => r.name);
            const def = effectiveDefault(row);
            return `<div class="bd-schema__ends" data-ends="${esc(row.key)}">
                <div class="bd-schema__endshead">
                    <b>${esc(row.label)}</b>${row.builtin ? ' <span class="td-dim">built in</span>' : ''}
                    <select data-endmode="${esc(row.key)}" aria-label="Which resolutions ${esc(row.label)} asks for">
                        <option value="any"${mode === 'any' ? ' selected' : ''}>Asks for any resolution</option>
                        <option value="some"${mode === 'some' ? ' selected' : ''}>Asks for one of these</option>
                        <option value="none"${mode === 'none' ? ' selected' : ''}>Asks for none</option>
                    </select>
                    ${mode === 'none' ? '' : `<label class="bd-schema__enddef">Preselected
                        <select data-enddef="${esc(row.key)}" aria-label="The resolution ${esc(row.label)} preselects">${allowed.map((n) =>
                            `<option value="${esc(n)}"${n === def ? ' selected' : ''}>${esc(resLabel(n))}</option>`).join('')}</select></label>`}
                </div>
                ${mode === 'some' ? `<div class="bd-schema__endpick">${catalogue.map((r) => `
                    <label><input type="checkbox" data-endpick="${esc(row.key)}" value="${esc(r.name)}"${row.list.includes(r.name) ? ' checked' : ''}> ${esc(r.label)}</label>`).join('')}
                    ${row.list.filter((n) => !catalogue.some((r) => r.name === n)).map((n) => `
                    <label class="td-unknown" title="'${esc(n)}' is not in the catalogue: add it there, or untick it. The save is refused until then.">
                        <input type="checkbox" data-endpick="${esc(row.key)}" value="${esc(n)}" checked> ${esc(n)}</label>`).join('')}
                </div>` : ''}
            </div>`;
        }).join('');
        return `
            <div class="td-dim bd-schema__hint">Moving a record into a finished status asks how it ended. Each one below offers the resolutions it allows, with one preselected; a status that asks for none asks nothing.</div>
            ${statusBlock || '<div class="td-dim bd-schema__empty">This type has no finished status.</div>'}
            <div class="bd-schema__shead bd-schema__shead--sub"><h4>Resolutions of every ${esc(storeLabel(curStore).toLowerCase())} type</h4>
                <button type="button" class="ea-btn" data-add="resolution">${icon('add')} Add resolution</button></div>
            <div class="td-dim bd-schema__builtin">Built in: ${BUILTIN_RESOLUTIONS.map((b) => `<code>${esc(b)}</code>`).join(' ')}</div>
            ${own.length ? catRows : '<div class="td-dim bd-schema__empty">No resolutions of the project\'s own.</div>'}`;
    };

    /** The prefix a new record of the current type would get, as typed. */
    const prefixShown = () => {
        const n = num[curStore];
        if (!isCustom()) return curStore === 'bugs' ? n.prefix : n.prefix[curType];
        return tp[curStore][curType] || (curStore === 'bugs' ? n.prefix : defaultPrefixOf(curType));
    };

    /** Name and number: the type's prefix, and its store's number sequence. */
    const numberingRows = () => {
        const n = num[curStore];
        const isBugs = curStore === 'bugs';
        const prefix = isCustom() ? tp[curStore][curType] : isBugs ? n.prefix : n.prefix[curType];
        const sample = `${String(prefixShown() || '').toUpperCase() || 'PREFIX'}-${String(Number(n.start) || 1).padStart(Number(n.pad) || 0, '0')}`;
        const shared = isBugs ? 'every bug type' : `every ${storeLabel(curStore).toLowerCase()} type — one number sequence`;
        const row = (k, label, value, hint) => `
            <label class="ea-modal__row bd-schema__num">
                <span>${esc(label)}</span>
                <input type="text" class="td-mono" data-num="${k}" value="${esc(value)}" aria-label="${esc(label)}">
                <span class="td-dim">${esc(hint)}</span>
            </label>`;
        return row('prefix', 'Prefix', prefix, isCustom()
                ? (isBugs ? `Letters only. Empty: it shares ${n.prefix || DEFAULT_BUG_PREFIX} with every bug type.`
                    : `Letters only, and never one another type uses or used. Empty: ${defaultPrefixOf(curType)}.`)
                : isBugs
                    ? 'Letters only. Shared by every bug type that has none of its own.'
                    : 'Letters only, and not one another type uses.')
            + `<div class="td-dim bd-schema__hint">Shared by ${esc(shared)}:</div>`
            + row('pad', 'Zero-padding', n.pad, 'Digits the number is padded to; 0 for none.')
            + row('start', 'First number', n.start, 'No new record is numbered below this.')
            + row('step', 'Increment', n.step, 'How far each new number is above the highest ever used.')
            + `<div class="td-dim bd-schema__sample">Next new one: <code data-slot="sample">${esc(sample)}</code> · existing records keep their names, and references to them keep working.</div>`
            + previousRows();
    };

    /**
     * The prefixes this type (a bug type: the bug store) was numbered under
     * before a save replaced them. They are still read, so a typed reference
     * like US-12 finds the record written then. Shown, never edited: a prefix
     * once used stays reserved, so no type is ever numbered under it again and
     * no reference ever finds two records (Numbering.Carry).
     */
    const previousRows = () => {
        const n = num[curStore];
        const list = curStore === 'bugs' ? (n.previous || []) : (n.previous?.[curType] || []);
        if (!list.length) return '';
        return `<div class="ea-modal__row bd-schema__num"><span>Used before</span>
            <span class="bd-schema__prev">${list.map((p) => `<span class="td-chip"><code>${esc(p)}</code></span>`).join(' ')}</span>
            <span class="td-dim">Earlier prefixes${curStore === 'bugs' ? ' of the bug types' : ''}: still read, so old references resolve, and reserved for good, so no new record is numbered under one again.</span></div>`;
    };

    /** A small count beside a tab's name, where one says something. */
    const tabCount = (k) => {
        const sp = spec();
        const n = k === 'fields' ? sp.fields.length
            : k === 'rules' ? Object.values(sp.enter || {}).reduce((m, l) => m + l.length, 0) : 0;
        return n ? ` <span class="bd-schema__count">${n}</span>` : '';
    };

    /** The chosen tab's sections for the current type. */
    const tabBody = (custom, typeLabel) => {
        if (tab === 'general') return `
                <section>
                    <div class="bd-schema__shead"><h4>Type</h4>
                        ${spec().retired
                            ? `<button type="button" class="ea-btn" data-typeact="restore">${icon('unarchive')} Restore</button>`
                            : `<button type="button" class="ea-btn" data-typeact="retire">${icon('inventory_2')} Retire</button>`}
                        ${custom ? `<button type="button" class="ea-btn" data-typeact="delete">${icon('delete')} Delete</button>` : ''}</div>
                    <div class="bd-schema__nums">${custom ? typeRows() : builtinTypeRows()}</div>
                </section>
                <section>
                    <div class="bd-schema__shead"><h4>Name and number</h4></div>
                    <div class="bd-schema__nums">${numberingRows()}</div>
                </section>`;
        if (tab === 'fields') return `
                <section>
                    <div class="bd-schema__shead"><h4>Custom fields</h4><span class="bd-schema__cnt">${spec().fields.length}</span>
                        <button type="button" class="ea-btn" data-add="field">${icon('add')} Add field</button></div>
                    <div class="bd-schema__fields">${fieldRows()}</div>
                </section>
                <section>
                    <div class="bd-schema__shead"><h4>Built-in fields shown</h4></div>
                    <div class="td-dim bd-schema__hint">Hiding a field only hides it. Its values stay in the records and come back when it is shown again.</div>
                    <div class="bd-schema__hides">${hiddenRows()}</div>
                </section>`;
        if (tab === 'hierarchy') return `
                <section>
                    <div class="bd-schema__shead"><h4>Hierarchy</h4></div>
                    <div class="bd-schema__nums">${hierarchyRows()}</div>
                </section>`;
        if (tab === 'rules') return `
                <section>
                    <div class="bd-schema__shead"><h4>Status rules</h4></div>
                    <div class="bd-schema__rules">${ruleRows()}</div>
                </section>`;
        return `${custom ? `<section>
                    <div class="bd-schema__shead"><h4>Lifecycle</h4><span class="bd-schema__cnt">${spec().statuses.length}</span>
                        <button type="button" class="ea-btn" data-add="status">${icon('add')} Add status</button></div>
                    <div class="td-dim bd-schema__hint">Every status a ${esc(typeLabel.toLowerCase())} can be in, in order. It needs one with the role Start, where a new one begins, and at least one that counts as finished. Done and Dropped belong to a finished status; the others do not.</div>
                    <div class="bd-schema__statuses">${lifecycleRows()}</div>
                </section>` : `<section>
                    <div class="bd-schema__shead"><h4>Lifecycle</h4></div>
                    ${lifecycleList()}
                    <div class="bd-schema__shead"><h4>Built-in statuses</h4></div>
                    <div class="td-dim bd-schema__hint">Rename a status, give its part to another status or to none, or stop using it. Its name stays (records hold it) and so does what it counts as. The type still needs a Start status and a finished one; a status records still hold cannot be removed.</div>
                    <div class="bd-schema__statuses bd-schema__builtins">${builtinStatusRows()}</div>
                    <div class="bd-schema__shead"><h4>Custom statuses</h4><span class="bd-schema__cnt">${spec().statuses.length}</span>
                        <button type="button" class="ea-btn" data-add="status">${icon('add')} Add status</button></div>
                    <div class="bd-schema__statuses">${statusRows()}</div>
                </section>`}
                <section>
                    <div class="bd-schema__shead"><h4>How a record ends</h4></div>
                    <div class="bd-schema__resolutions">${resolutionRows()}</div>
                </section>`;
    };

    const render = () => {
        for (const s of selects) { try { s.destroy(); } catch { /* gone */ } }
        selects = [];
        const warnings = schemaWarnings();
        const typeLabel = labelOf(curStore, curType);
        if (making) {
            body.innerHTML = `
                <nav class="bd-schema__nav" aria-label="Record types">${typeNav()}</nav>
                <div class="bd-schema__main">${makingForm()}</div>`;
            syncBar();
            return;
        }
        const custom = isCustom();
        body.innerHTML = `
            <nav class="bd-schema__nav" aria-label="Record types">${typeNav()}</nav>
            <div class="bd-schema__main">
                ${warnings.length ? `<div class="bd-schema__warn">${icon('warning')}<div>
                    The schema in project.json has problems, and those entries are not in effect:
                    <ul>${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div></div>` : ''}
                ${problems.length ? `<div class="bd-schema__problems" role="alert">${icon('error')}<ul>${
                    problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
                <h3 class="bd-schema__h">${esc(storeLabel(curStore))} › ${esc(typeLabel)}</h3>
                <div class="bd-schema__tabs" role="tablist" aria-label="${esc(typeLabel)}">${TABS.map(([k, label, ic]) => `
                    <button type="button" role="tab" class="bd-schema__tab${tab === k ? ' bd-schema__tab--on' : ''}" data-tab="${k}"
                            aria-selected="${tab === k}">${icon(ic)} ${esc(label)}${tabCount(k)}</button>`).join('')}</div>
                <div class="bd-schema__panel" role="tabpanel">${tabBody(custom, typeLabel)}</div>
            </div>`;
        syncBar();
        // Formulas in Monaco: highlighting, completion, the problem underlined.
        // This type's own fields, saved or not, are offered with the store's.
        upgradeFormulaInputs(body, {
            store: curStore,
            extraFields: () => spec().fields.filter((f) => f.name)
                .map((f) => ({ name: f.name, label: f.label || f.name, kind: f.type, detail: 'this type' })),
        });

        for (const el of body.querySelectorAll('select[data-sel]')) {
            const [kind, idx] = el.dataset.sel.split(':');
            const k = el.dataset.k;
            const opts = [...el.options].map((o) => ({ value: o.value, label: o.textContent }));
            selects.push(attachSelect(el, {
                options: opts, value: el.value,
                onChange: (v) => {
                    const row = kind === 'field' ? spec().fields[Number(idx)] : spec().statuses[Number(idx)];
                    row[k] = v;
                    // A choice field gets its values row; any other loses it. A
                    // status that becomes finished asks how a record ended; one
                    // that stops being finished asks nothing, so it says nothing.
                    if (kind === 'status' && k === 'category' && v !== 'finished') { delete row.resolutions; delete row.resolution; }
                    if ((kind === 'field' && k === 'type') || (kind === 'status' && k === 'category')) render(); else syncBar();
                },
            }));
        }
    };

    const renderNavOnly = () => {
        const nav = body.querySelector('.bd-schema__nav');
        if (nav) nav.innerHTML = typeNav();
    };

    const openMaking = (s) => {
        making = { store: s, from: '', label: '', name: '', plural: '', prefix: '', icon: '', touched: {} };
        problems = []; confirmRemove = null;
        render();
        body.querySelector('[data-mk="label"]')?.focus();
    };

    const createType = () => {
        const m = making;
        const name = m.name.trim();
        const taken = Object.keys(draft[m.store]);
        // The other store's types: as this page has them where it shows that
        // store, else as the table has them.
        const elsewhere = ['bugs', 'backlog'].filter((s) => s !== m.store).flatMap((s) =>
            (stores.includes(s) ? Object.keys(draft[s] || {}) : recordTypes(s).map((t) => t.name)));
        const wrong = [];
        if (!m.label.trim()) wrong.push('Give the type a label.');
        const bad = typeNameProblem(m.store, name, taken, elsewhere);
        if (bad) wrong.push(bad);
        if (m.prefix.trim() && !/^[A-Za-z]{1,12}$/.test(m.prefix.trim())) wrong.push(`The prefix '${m.prefix.trim()}' is not usable: letters only, at most 12.`);
        if (wrong.length) { problems = wrong; render(); return; }
        draft[m.store][name] = newSpec(m);
        // A backlog prefix that is the name in capitals is the default: left
        // unwritten, as a built-in type's default is.
        const prefix = m.prefix.trim().toUpperCase();
        tp[m.store][name] = m.store === 'backlog' && prefix === defaultPrefixOf(name) ? '' : prefix;
        made[`${m.store}:${name}`] = m.from;
        curStore = m.store; curType = name; making = null; problems = [];
        render();
    };

    /** Take the current type off the page; the save deletes it (and the bridge
     *  refuses that while records still have it). */
    const deleteType = () => {
        const key = `${curStore}:${curType}`;
        if (made[key] !== undefined) delete made[key];
        else gone.push({ store: curStore, type: curType });
        delete draft[curStore][curType];
        delete tp[curStore][curType];
        // No other type sits under it any more: its box is gone with it, so
        // nothing on the page could untick it, and the bridge would refuse
        // the save for a parent the store does not have.
        for (const sp of Object.values(draft[curStore])) {
            if (Array.isArray(sp.parents)) sp.parents = sp.parents.filter((p) => p !== curType);
        }
        curType = Object.keys(draft[curStore])[0];
        confirmRemove = null;
        render();
    };

    /** `status:index` of a rule row; a status name may hold no colon. */
    const splitRuleRef = (ref) => {
        const at = String(ref).lastIndexOf(':');
        return [ref.slice(0, at), Number(ref.slice(at + 1))];
    };

    const rowOf = (el) => {
        const f = el.closest('[data-field]');
        if (f) return spec().fields[Number(f.dataset.field)];
        const s = el.closest('[data-status]');
        if (s) return spec().statuses[Number(s.dataset.status)];
        return null;
    };

    body.addEventListener('input', (e) => {
        const mk = e.target.dataset?.mk;
        if (mk && making && e.target.tagName === 'INPUT') {
            making[mk] = e.target.value;
            making.touched[mk] = true;
            if (mk === 'name') making.name = making.name.trim().toLowerCase();
            deriveMaking();
            // The derived fields follow as the label is typed, without a redraw
            // under the caret.
            for (const k of ['name', 'plural', 'prefix']) {
                const x = body.querySelector(`[data-mk="${k}"]`);
                if (x && x !== e.target) x.value = making[k];
            }
            return;
        }
        if (e.target.dataset?.bk === 'label') {
            // A built-in status's label: written only where it differs from the seed's.
            const name = e.target.closest('[data-bstatus]').dataset.bstatus;
            const v = e.target.value.trim();
            setOverride(name, 'label', v && v !== seededStatus(curStore, name)?.label ? v : undefined);
            syncBar();
            return;
        }
        const tk = e.target.dataset?.tk;
        if (tk) {
            spec()[tk] = e.target.value;
            if (tk === 'label') renderNavOnly();
            syncBar();
            return;
        }
        const rk = e.target.dataset?.rk;
        if (rk) {
            const r = cat[curStore][Number(e.target.closest('[data-res]').dataset.res)];
            r[rk] = rk === 'name' ? e.target.value.trim().toLowerCase() : e.target.value;
            syncBar();
            return;
        }
        const nk = e.target.dataset?.num;
        if (nk) {
            const n = num[curStore];
            if (nk === 'prefix' && isCustom()) tp[curStore][curType] = e.target.value.trim().toUpperCase();
            else if (nk === 'prefix' && curStore !== 'bugs') n.prefix[curType] = e.target.value.trim();
            else n[nk] = e.target.value.trim();
            const sample = body.querySelector('[data-slot="sample"]');
            if (sample) sample.textContent = `${String(prefixShown() || '').toUpperCase() || 'PREFIX'}-${String(Number(n.start) || 1).padStart(Number(n.pad) || 0, '0')}`;
            syncBar();
            return;
        }
        const k = e.target.dataset?.k;
        const row = k ? rowOf(e.target) : null;
        if (!row) return;
        if (k === 'values') row.values = e.target.value.split(',').map((v) => v.trim()).filter(Boolean);
        else if (k === 'required') row.required = e.target.checked;
        else if (k === 'name') row.name = e.target.value.trim().toLowerCase();
        else row[k] = e.target.value;
        if (k === 'formula') checkFormula(e.target);
        syncBar();
    });

    /* A formula is checked as it is typed (STORY-0081), by the bridge that
     * will evaluate it, so the two can never disagree about what reads. */
    let formulaTimer = null;
    const checkFormula = (input) => {
        const note = input.closest('.bd-schema__formula')?.querySelector('[data-fcheck]');
        clearTimeout(formulaTimer);
        formulaTimer = setTimeout(async () => {
            const text = input.value;
            if (!note) return;
            if (!text.trim()) { note.textContent = formulaNote(text); note.classList.remove('bd-schema__fcheck--bad'); markFormula(input, null); return; }
            try {
                const res = await fetch(apiUrl('/formula/check'), {
                    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ formula: text }),
                });
                const j = await res.json();
                if (input.value !== text) return;
                note.textContent = j.ok ? 'Reads.' : `${j.error} (at character ${Number(j.pos) + 1})`;
                note.classList.toggle('bd-schema__fcheck--bad', !j.ok);
                if (!j.ok && !input.dataset.monaco && typeof input.setSelectionRange === 'function' && document.activeElement !== input) {
                    input.setSelectionRange(j.pos, j.pos + Math.max(1, j.len));
                }
                markFormula(input, j.ok ? null : j);
            } catch { /* offline: the save checks it */ }
        }, 300);
    };

    body.addEventListener('change', (e) => {
        const d = e.target.dataset || {};
        if (d.mk === 'store' || d.mk === 'from') {
            making[d.mk] = e.target.value;
            if (d.mk === 'store') { making.from = ''; deriveMaking(); }
            render();
            return;
        }
        if (d.bk === 'role') {
            // A built-in status's role: the seed's own is no override at all,
            // and '' (No role) takes it away (STORY-0066).
            const name = e.target.closest('[data-bstatus]').dataset.bstatus;
            const v = e.target.value;
            setOverride(name, 'role', v === (seededStatus(curStore, name)?.role || '') ? undefined : v);
            render();
            return;
        }
        if (d.bk) { syncBar(); return; }
        if (d.lk) {
            // A lifecycle row's category or role, from a plain select.
            const row = rowOf(e.target);
            if (!row) return;
            row[d.lk] = e.target.value;
            if (d.lk === 'category' && e.target.value !== 'finished') { delete row.resolutions; delete row.resolution; }
            render();
            return;
        }
        if (d.parent) {
            const sp = spec();
            // A built-in type's first tick starts from its seed's parents.
            const from = Array.isArray(sp.parents) ? sp.parents
                : (sp.custom ? [] : [...(seededType(curStore, curType)?.parents || typeInfo(curStore, curType)?.parents || [])]);
            sp.parents = from.filter((p) => p !== d.parent);
            if (e.target.checked) sp.parents.push(d.parent);
            syncBar();
            return;
        }
        if (d.childmode) {
            const sp = spec();
            const v = e.target.value;
            if (v === 'any') delete sp.children;
            else if (v === 'none') sp.children = [];
            else sp.children = Array.isArray(sp.children) && sp.children.length ? sp.children : childTypes(curStore, curType);
            render();
            return;
        }
        if (d.child) {
            const sp = spec();
            sp.children = (sp.children || []).filter((c) => c !== d.child);
            if (e.target.checked) sp.children.push(d.child);
            syncBar();
            return;
        }
        if (d.lifecycle) {
            const sp = spec();
            sp.lifecycle = e.target.checked;
            syncBar();
            return;
        }
        if (d.ruleadd) {
            // A field a move into this status asks for, not required at first.
            if (!e.target.value) return;
            const sp = spec();
            sp.enter = sp.enter || {};
            (sp.enter[d.ruleadd] = sp.enter[d.ruleadd] || []).push({ field: e.target.value, required: false });
            render();
            return;
        }
        if (d.rulereq) {
            const [st, i] = splitRuleRef(d.rulereq);
            const e2 = spec().enter?.[st]?.[i];
            if (e2) e2.required = e.target.checked;
            syncBar();
            return;
        }
        if (d.offernew) {
            spec().offerNew = e.target.checked;
            syncBar();
            return;
        }
        // A resolution named or relabelled is offered to the statuses once typed.
        if (d.rk) { render(); return; }
        if (d.endmode || d.enddef || d.endpick) {
            const key = d.endmode || d.enddef || d.endpick;
            const row = finishedRows().find((r) => r.key === key);
            if (!row) return;
            if (d.endmode) {
                // "One of these" starts from what the status preselects.
                const list = e.target.value === 'any' ? null : e.target.value === 'none' ? []
                    : (row.list?.length ? row.list : [effectiveDefault({ list: null, def: row.def })].filter(Boolean));
                setResolutions(key, list, row.def);
            } else if (d.enddef) setResolutions(key, row.list, e.target.value);
            else {
                const picked = [...body.querySelectorAll('[data-endpick]')]
                    .filter((x) => x.dataset.endpick === key && x.checked).map((x) => x.value);
                setResolutions(key, picked, row.def);
            }
            render();
            return;
        }
        if (e.target.dataset?.k === 'required') { const row = rowOf(e.target); if (row) row.required = e.target.checked; }
        const hide = e.target.dataset?.hide;
        if (hide) {
            const h = spec().hidden;
            const at = h.indexOf(hide);
            if (e.target.checked && at >= 0) h.splice(at, 1);
            if (!e.target.checked && at < 0) h.push(hide);
            renderNavOnly();
        }
        syncBar();
    });

    const move = (ref, by) => {
        const [kind, idx] = ref.split(':');
        const list = kind === 'field' ? spec().fields : spec().statuses;
        const i = Number(idx), j = i + by;
        if (j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
        render();
    };

    body.addEventListener('click', async (e) => {
        const t = e.target.closest('button');
        if (!t) return;
        if (t.dataset.store) {
            curStore = t.dataset.store; curType = t.dataset.type; confirmRemove = null; making = null; render(); return;
        }
        if (t.dataset.newtype) { openMaking(t.dataset.newtype); return; }
        if (t.dataset.tab) { tab = t.dataset.tab; confirmRemove = null; render(); return; }
        if (t.dataset.parentsreset) { delete spec().parents; render(); return; }
        if (t.dataset.ruleup || t.dataset.ruledown || t.dataset.rulerm) {
            const [st, i] = splitRuleRef(t.dataset.ruleup || t.dataset.ruledown || t.dataset.rulerm);
            const list = spec().enter?.[st];
            if (!list) return;
            if (t.dataset.rulerm) list.splice(i, 1);
            else {
                const j = i + (t.dataset.ruleup ? -1 : 1);
                if (j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
            }
            if (!list.length) delete spec().enter[st];
            render();
            return;
        }
        if (t.dataset.make === 'cancel') { making = null; problems = []; render(); return; }
        if (t.dataset.make === 'create') { createType(); return; }
        if (t.dataset.typeact === 'retire' || t.dataset.typeact === 'restore') {
            spec().retired = t.dataset.typeact === 'retire';
            render();
            return;
        }
        if (t.dataset.typeact === 'delete') {
            // A type this page made and never saved was in no file: it goes at once.
            if (made[`${curStore}:${curType}`] !== undefined) { deleteType(); return; }
            confirmRemove = 'type'; render(); return;
        }
        if (t.dataset.yes === 'type') { deleteType(); return; }
        if (t.dataset.bremove) {
            // Taking a built-in status off the type, or using it again (STORY-0073).
            const name = t.dataset.bremove;
            setOverride(name, 'removed', spec().overrides?.[name]?.removed === true ? undefined : true);
            render();
            return;
        }
        if (t.dataset.add === 'field') {
            spec().fields.push({ name: '', label: '', type: 'text', required: false, values: [] });
            render();
            body.querySelector(`[data-field="${spec().fields.length - 1}"] [data-k="name"]`)?.focus();
            return;
        }
        if (t.dataset.add === 'status') {
            spec().statuses.push({ name: '', label: '', category: 'waiting', after: '' });
            render();
            body.querySelector(`[data-status="${spec().statuses.length - 1}"] [data-k="name"]`)?.focus();
            return;
        }
        if (t.dataset.add === 'resolution') {
            cat[curStore].push({ name: '', label: '' });
            render();
            body.querySelector(`[data-res="${cat[curStore].length - 1}"] [data-rk="name"]`)?.focus();
            return;
        }
        if (t.dataset.rmres) {
            // Removing one rewrites no record; a status still allowing it is
            // refused by the save, by name.
            cat[curStore].splice(Number(t.dataset.rmres), 1);
            render();
            return;
        }
        if (t.dataset.up) { move(t.dataset.up, -1); return; }
        if (t.dataset.down) { move(t.dataset.down, 1); return; }
        if (t.dataset.rm) {
            const [kind, idx] = t.dataset.rm.split(':');
            const list = kind === 'field' ? spec().fields : spec().statuses;
            // An unsaved row was never in any file: remove it outright.
            if (!list[Number(idx)].saved) { list.splice(Number(idx), 1); render(); return; }
            confirmRemove = t.dataset.rm; render(); return;
        }
        if (t.dataset.yes) {
            const [kind, idx] = t.dataset.yes.split(':');
            (kind === 'field' ? spec().fields : spec().statuses).splice(Number(idx), 1);
            confirmRemove = null; render(); return;
        }
        if (t.dataset.no) { confirmRemove = null; render(); return; }
    });

    /** The draft as the bridge wants it: no `saved` markers, no empty rows. */
    const payload = () => {
        const out = {};
        for (const s of stores) {
            // Every store this page shows is named, even with nothing left in
            // it: the bridge keeps the file's entries for a store the request
            // leaves out (so a backlog-only page cannot take the bugs' away),
            // so leaving it out would quietly undo taking off its last field,
            // status or hidden flag. `{}` is a store set up with nothing in it,
            // as the bridge writes one — the defaults do not come back either.
            out[s] = {};
            // A type's parents name types of its store; one this page deleted
            // is not a parent any more (the bridge refuses an unknown one, and
            // there is no box left to untick).
            const here = new Set(Object.keys(draft[s]));
            for (const [t, sp] of Object.entries(draft[s])) {
                const fields = sp.fields
                    .filter((f) => f.name || f.label)
                    .map(({ name, label, type: ft, required, values, formula }) => ({
                        name: name || String(label || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''),
                        label, type: ft, required: ft === 'calculated' ? false : !!required, values: ft === 'choice' ? values : [],
                        ...(ft === 'calculated' ? { formula: String(formula || '').trim() } : {}),
                    }));
                // The children it takes (STORY-0082), only where it names them.
                const children = Array.isArray(sp.children) ? { children: sp.children.filter((c) => here.has(c)) } : {};
                // Status rules for the statuses it still walks, empty ones left out.
                const walks = new Set(draftLifecycle(s, t).map((x) => x.name).filter(Boolean));
                const enterList = Object.entries(sp.enter || {})
                    .filter(([st, l]) => walks.has(st) && l.length)
                    .map(([st, l]) => [st, l.map((x) => ({ field: x.field, ...(x.required ? { required: true } : {}) }))]);
                const enter = enterList.length ? { enter: Object.fromEntries(enterList) } : {};
                const statuses = sp.statuses
                    .filter((x) => x.name || x.label)
                    .map(({ name, label, category, after, role, resolutions, resolution }) => ({
                        name: name || String(label || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
                        // A custom type's lifecycle is in the order of the list.
                        label, category, ...(sp.custom ? {} : { after: after || '' }),
                        // A role written into project.json by hand is kept as it was.
                        ...(role ? { role } : {}),
                        // How a record ends here (STORY-0064): only a finished status asks.
                        ...(category === 'finished' && Array.isArray(resolutions) ? { resolutions } : {}),
                        ...(category === 'finished' && resolution ? { resolution } : {}),
                    }));
                if (sp.custom) {
                    // A type of the project's own is its entry, so it is always sent.
                    const label = String(sp.label || '').trim() || t;
                    out[s][t] = {
                        custom: true, label, plural: String(sp.plural || '').trim() || `${label}s`,
                        ...(String(sp.icon || '').trim() ? { icon: String(sp.icon).trim() } : {}),
                        ...(String(sp.color || '').trim() ? { color: String(sp.color).trim() } : {}),
                        ...(sp.from ? { from: sp.from } : {}),
                        parents: (sp.parents || []).filter((p) => here.has(p) && p !== t), ...children,
                        ...(sp.lifecycle === false ? { lifecycle: false } : {}),
                        ...(sp.offerNew === false ? { offerNew: false } : {}), retired: !!sp.retired,
                        fields, hidden: sp.hidden, statuses, ...enter,
                    };
                    continue;
                }
                const overrides = sp.overrides && Object.keys(sp.overrides).length ? sp.overrides : null;
                // What the project changes about the built-in type itself
                // (STORY-0073), only where it says something: an entry that
                // changes nothing is the seed, exactly, and is not written.
                const said = (v) => String(v || '').trim();
                const look = {
                    ...builtinLook(s, t, sp),
                    ...(said(sp.color) ? { color: said(sp.color) } : {}),
                    ...(Array.isArray(sp.parents) ? { parents: sp.parents.filter((p) => here.has(p) && p !== t) } : {}),
                    ...(sp.retired ? { retired: true } : {}),
                    ...(sp.offerNew === false ? { offerNew: false } : {}),
                    ...(sp.lifecycle === false ? { lifecycle: false } : {}),
                    ...children,
                };
                if (!fields.length && !statuses.length && !sp.hidden.length && !overrides && !Object.keys(look).length && !enter.enter) continue;
                out[s][t] = { ...look, fields, hidden: sp.hidden, statuses, ...(overrides ? { overrides } : {}), ...enter };
            }
        }
        // Keep what this page cannot show (a tracker's own types, say) as it was.
        const before = schemaTypes();
        for (const [s, types] of Object.entries(before)) if (!stores.includes(s)) out[s] = types;
        return out;
    };

    /** Each store's own resolutions as the bridge wants them: `{name, label}`,
     *  a name derived from the label where none was typed, empty rows left out. */
    const cataloguePayload = () => Object.fromEntries(stores.map((s) => [s, cat[s]
        .filter((r) => r.name || r.label)
        .map((r) => ({ name: r.name || slugOf(r.label), label: r.label || r.name }))]));

    /** The numbering as the bridge wants it, with the prefixes it still reads —
     *  the custom types' own included, as the bridge has them: those are saved
     *  with the schema, and a numbering save must not take them away. */
    const numberingPayload = () => {
        const cur = CONFIG.numbering || {};
        const int = (v) => (String(v).trim() === '' ? NaN : Number(v));
        const ownBugs = bugTypePrefixes();
        const ownBacklog = Object.fromEntries(Object.entries(cur.backlog?.prefix || {}).filter(([k]) => !Object.hasOwn(DEFAULT_BACKLOG_PREFIXES, k)));
        return {
            bugs: { prefix: Object.keys(ownBugs).length ? { '*': num.bugs.prefix, ...ownBugs } : num.bugs.prefix,
                    pad: int(num.bugs.pad), start: int(num.bugs.start), step: int(num.bugs.step),
                    previous: num.bugs.previous || [] },
            backlog: { prefix: { ...ownBacklog, ...num.backlog.prefix },
                       pad: int(num.backlog.pad), start: int(num.backlog.start), step: int(num.backlog.step),
                       previous: Object.fromEntries(Object.entries(num.backlog.previous || {}).filter(([, l]) => l.length)) },
        };
    };

    const saveNumbering = async () => {
        const res = await fetch(apiUrl('/project/numbering'), {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ numbering: numberingPayload() }),
        });
        const j = await res.json().catch(() => null);
        if (!res.ok || !j?.ok) {
            const err = new Error(`Numbering not saved: ${String(j?.error || `HTTP ${res.status}`).replace(/\n/g, ' · ')}`);
            throw err;
        }
        CONFIG.numbering = j.numbering;
    };

    /** The custom types' prefixes this save sets, `{store: {type: prefix}}`:
     *  every new type's, and any other whose prefix was changed. */
    const typePrefixPayload = (was) => {
        const out = {};
        for (const s of stores) {
            for (const [t, p] of Object.entries(tp[s] || {})) {
                // A new type given none needs no entry; an old one's change is
                // sent, '' included — and so is a made one's once it is saved.
                const fresh = made[`${s}:${t}`] !== undefined && ownKey(was.tp?.[s], t) === undefined;
                if (fresh ? p === '' : ownKey(was.tp?.[s], t) === p) continue;
                (out[s] = out[s] || {})[t] = p;
            }
        }
        return Object.keys(out).length ? out : null;
    };

    /** What a type IS, per store — the project's own types and how each is
     *  described. A save that changes it reloads the page; a built-in type's
     *  label, plural or icon typed back to its seed's changes nothing. */
    const typesKey = (d) => JSON.stringify(stores.map((s) => Object.entries(d[s] || {}).map(([t, sp]) => (sp.custom
        ? [t, sp.label, sp.plural, sp.icon, sp.color, sp.parents, sp.retired, sp.statuses.map((x) => [x.name, x.label, x.category, x.role || ''])]
        // A built-in type is redescribed by its label, plural, icon, colour,
        // retired flag and the statuses it relabels or stops using (STORY-0073).
        : [t, ...['label', 'plural', 'icon'].map((k) => builtinLook(s, t, sp)[k] || ''), sp.color || '', !!sp.retired,
            sp.parents || null, sp.lifecycle !== false,
            Object.entries(sp.overrides || {}).map(([n, o]) => [n, o.label || '', !!o.removed])]))));

    /** The workflow the made and deleted types need: each copy gets its
     *  original's moves and actions, each deleted type's go. Null when none. */
    const workflowChange = async () => {
        const copies = Object.entries(made).filter(([, from]) => from);
        if (!copies.length && !gone.length) return null;
        const wf = await import('./workflow.js');
        const before = wf.workflowConfig();
        let next = before;
        // The deleted types' first: a type deleted and made again under the
        // same name in one sitting must end with the copy's moves, not lose
        // them to the drop of the type it replaces.
        for (const { store: s, type: t } of gone) next = dropTypeWorkflow(next, s, t);
        for (const [key, from] of copies) {
            const [s, t] = key.split(':');
            next = copyTypeWorkflow(next, s, from, t);
        }
        return JSON.stringify(next) === JSON.stringify(before) ? null : { save: wf.saveWorkflow, next };
    };

    /** Each half is sent only if it changed: the schema (with the types'
     *  prefixes), the workflow the new and deleted types need, then the numbering. */
    const save = async () => {
        problems = []; note = '';
        saving = true;
        syncBar();
        const was = JSON.parse(base);
        const saved = [];
        // A Save that only writes the moves a failed one could not changed
        // the types too: the page has not reloaded for them yet.
        const typesChanged = typesKey(draft) !== typesKey(was.draft) || flowPending();
        try {
            const catChanged = JSON.stringify(cat) !== JSON.stringify(was.cat);
            const prefixes = typePrefixPayload(was);
            if (JSON.stringify(draft) !== JSON.stringify(was.draft) || catChanged || prefixes) {
                // The catalogue only when it changed, so a save of the fields
                // never rewrites a catalogue this page could not read whole.
                await saveSchema(payload(), catChanged ? cataloguePayload() : null, prefixes);
                saved.push('Record types');
                // What is in project.json now: its new fields' and statuses'
                // names are saved, so they are no longer editable.
                draft = schemaDraft(stores);
                cat = catalogueDraft(stores);
                tp = typePrefixDraft(stores);
            }
            // The moves and actions the made and deleted types need — again,
            // on a later Save, when the last one could not write them.
            const change = await workflowChange();
            if (change) {
                try {
                    await change.save(change.next);
                    if (!saved.length) saved.push('Record types');
                } catch (err) {
                    throw new Error(`The record types were saved, but their moves and actions were not: ${String(err.message || err).replace(/\n/g, ' · ')} Save again, or fix it in Settings › Workflow.`);
                }
            }
            made = {}; gone = [];
            if (JSON.stringify(num) !== JSON.stringify(was.num)) {
                await saveNumbering();
                saved.push('numbering');
                num = numberingDraft();
            }
        } catch (err) {
            problems = err.problems?.length ? err.problems : [err.message || String(err)];
        }
        saving = false;
        // What did save is the new base, so a half that failed stays unsaved.
        if (saved.includes('Record types')) { was.draft = schemaDraft(stores); was.cat = catalogueDraft(stores); was.tp = typePrefixDraft(stores); }
        if (saved.includes('numbering')) was.num = numberingDraft();
        base = JSON.stringify(was);
        if (!draft[curStore]?.[curType]) curType = Object.keys(draft[curStore])[0];
        if (saved.length && typesChanged && !problems.length) {
            // A new, retired or redescribed type: every list, picker and filter
            // that read the table when it loaded must read it again.
            eventBus?.emit?.('toast:show', { type: 'info', message: `Record types saved to project.json. ${appName()} reloads to use them.` });
            render();
            (reload || (() => window.location.reload()))();
            return;
        }
        if (saved.length) {
            eventBus?.emit?.('toast:show', {
                type: 'info',
                message: `${saved.join(' and ').replace(/^./, (c) => c.toUpperCase())} saved to project.json. Reload ${appName()} for every page to use ${saved.length > 1 ? 'them' : 'it'}.`,
            });
        }
        render();
        if (problems.length) body.querySelector('.bd-schema__problems')?.scrollIntoView({ block: 'nearest' });
    };

    render();
    el.replaceChildren(page);
    return () => {
        if (dirty()) _kept = { base, draft, num, cat, tp, made, gone, curStore, curType };
        bar.remove();
        for (const s of selects) { try { s.destroy(); } catch { /* gone */ } }
        disposeFormulaEditors(body);
    };
}
