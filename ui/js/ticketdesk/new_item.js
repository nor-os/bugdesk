/**
 * ticketdesk/new_item.js — "New item", the one place anything gets filed.
 *
 * BugDesk has two stores, and this is one mask spanning both. One Type select:
 *
 *     Bug · Regression · Chore          →  bugs/BUG-NNNN.md
 *     [Project ·] Epic · Story · Task   →  backlog/{PROJ,EPIC,STORY,TASK}-NNNN.md
 *
 * Project appears in TRACKER mode only — see ./backlog_data.js's TYPES. A type
 * of the project's own (Settings › Record types) is offered beside the built-in
 * ones of its store, with the fields its settings give it (STORY-0068).
 *
 * Picking the type picks the store, and the form follows it: a bug is asked for
 * a severity, a story for a parent and an estimate, an epic for the phase its
 * descendants inherit. Deciding which STORE something belongs in before saying
 * what it is would be backwards — the store is a property of the thing.
 *
 * A PAGE, NOT A DIALOG. Filing something is not a two-second confirmation: you
 * write a description, paste a screenshot into it, go and look the parent up,
 * come back. A modal makes all of that hostile — it traps focus, it cannot sit
 * open beside the thing you are describing, and it cannot be resized to fit a
 * paragraph. So this is a content kind (`new-item`) opening in a tab like any
 * other page, and the description is the same markdown editor the bug mask
 * uses, with the same paste-a-screenshot support.
 */

import { ev, has, KIND } from './instance.js';
import { mountTileBreadcrumb } from '@flexdesk/wm';
import { namespaceContent, taxonomy } from '../tiling/kind_taxonomy.js';
import { setKindPrefix } from '../core/page_config.js';
import { attachMarkdownEditor } from './md_editor.js';
import { attachTagInput } from './tag_input.js';
import { attachSelect, setRowVisible } from './select_field.js';
import { attachParentPicker } from './item_picker.js';
import { mountCustomFields } from './custom_fields.js';
import { isCustomType, isHidden, offeredTypes, recordTypes, typeInfo } from './schema.js';
import {
    HUMAN_AUTHOR, TICKETS, assigneeChoices, createBug, loadData, rememberAssignee,
} from './data.js';
import {
    ITEMS, PHASES, TRACKER,
    createItem, itemRef, loadBacklog, parentTypesFor,
} from './backlog_data.js';

const icon = (name) => `<span class="material-symbols-outlined">${name}</span>`;

/**
 * The Type select. `store` routes the create; `value` is what that store's
 * `type` field ends up holding.
 *
 * "Chore" is a bug whose stored type is `task` — see the note in ./data.js on
 * why the display name differs. It sits in the bug group because that is where
 * the record lives, and its kind is `chore`: a bug type whose name the backlog
 * also uses goes by its label, so one kind id never names two types. Should
 * that label be a type name too (a backlog type of the project's own called
 * `chore`), the kind is `bugs:<name>` instead. The schema refuses a type of
 * the project's own that takes a name the other store has, so only a built-in
 * name (`task`) is ever in both stores.
 */
const kindOf = (store, t) => {
    let id = t.name;
    if (store === 'bugs' && typeInfo('backlog', t.name)) {
        id = String(t.label || '').toLowerCase();
        if (!id || typeInfo('backlog', id) || typeInfo('bugs', id)) id = `bugs:${t.name}`;
    }
    return { id, label: t.label, store, value: t.name, icon: t.icon };
};

/**
 * The kinds the Type select offers, read from the record-type table when it is
 * asked (STORY-0068): every type that is not retired — a Question beside a
 * Story, an Incident beside a Bug — each store's in its order. `KINDS` below
 * is what it said when the page loaded, which on a page is the same list: a
 * save that adds or retires a type reloads it. The page itself asks again, so
 * whatever mounts it sees the table as it is.
 */
export function newItemKinds() {
    return [
        // The types the record-type table offers here (./schema.js), each store's
        // in its order. Only what this project has: a project listed with only a
        // backlog files no bugs, and one with only bugs no epics — see storeHas.
        // NO BUG TYPES IN TRACKER MODE. A tracker has no bug store — it does not
        // live in a code repo at all — so they could only ever file into a
        // directory that does not exist. `project` is the mirror image: the level a
        // follow-up tracker hangs everything from, and in a plain backlog a menu
        // entry that could only ever file the wrong thing (the table offers it in
        // tracker mode only). The store still READS every type either way; this is
        // about what is OFFERED.
        ...(TRACKER ? [] : offeredTypes('bugs').map((t) => kindOf('bugs', t))),
        ...offeredTypes('backlog').map((t) => kindOf('backlog', t)),
    ].filter((k) => has(k.store === 'bugs' ? 'bugs' : 'backlog'));
}
export const KINDS = newItemKinds();
const kindById = (id) => {
    const kinds = newItemKinds();
    return kinds.find((k) => k.id === id) || kinds[0];
};

/**
 * Which fields each kind actually has — the one table both the form's
 * visibility and the submit's payload read, so a hidden field can never be sent
 * and a sent field can never be invisible. Built from the record-type table's
 * `newFields` (./schema.js, where the built-in types say what they are asked
 * for), for every type either store has — offered here or not — so a type the
 * table gains has a field map the moment it has an entry. Whether a kind has a
 * PARENT is derived, not listed: see fieldsFor.
 */
const fieldsTable = () => Object.fromEntries(['bugs', 'backlog'].flatMap((store) =>
    recordTypes(store).map((t) => [kindOf(store, t).id,
        Object.fromEntries((t.newFields || []).map((f) => [f, true]))])));
/** The table as the page loaded it; `fieldsFor` reads it afresh. */
export const FIELDS_FOR = fieldsTable();
const ADAPTIVE = ['severity', 'parent', 'phase', 'points', 'due', 'acceptance'];
/** The built-ins a project may hide per type (server/RecordSchema.cs's `Hideable`). */
const HIDEABLE = ['severity', 'phase', 'points', 'due', 'subsystem', 'labels'];

/**
 * The fields one kind actually has, with `parent` resolved against the
 * hierarchy rules rather than hardcoded a second time here.
 *
 * A Parent row is drawn when something this deployment OFFERS could hold the
 * new record. Both halves matter, and they are why this is derived rather than
 * listed:
 *
 *   - the format says an epic hangs off a project (`parentTypesFor`), so in
 *     tracker mode an epic gets a Parent row without a mode check in the table;
 *   - a plain backlog offers no project type, so filing an epic there would open
 *     a picker onto a level that cannot exist — the row is absent instead.
 *
 * The test is against the OFFERED types (./schema.js `offeredTypes`), not
 * against what happens to be in the store: chrome that appears and disappears
 * as records are created is chrome nobody can learn.
 * The item page is deliberately more permissive — an EXISTING record shows its
 * Parent control whenever the format allows one, because re-parenting something
 * that was mis-filed has to stay possible in either mode.
 */
export function fieldsFor(kindId) {
    const spec = { ...(fieldsTable()[kindId] || {}) };
    const kind = kindById(kindId);
    if (kind.store === 'backlog') {
        const offered = offeredTypes('backlog').map((t) => t.name);
        spec.parent = parentTypesFor(kind.value).some((t) => offered.includes(t));
    }
    return spec;
}

const toList = (v) => String(v ?? '').trim()
    ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : [];

/** Subsystems already in use, across BOTH stores — the vocabulary you are
 *  almost certainly picking from, with typing still allowed for a new one. */
const subsystemOptions = () => Array.from(new Set([
    ...TICKETS.map((t) => t.subsystem),
    ...ITEMS.map((i) => i.subsystem),
].filter(Boolean))).sort();

const setStatus = (msg) => {
    const el = document.getElementById('sim-status');
    if (el) el.textContent = msg;
};

/* ── the page ────────────────────────────────────────────────────── */

export function mountNewItem(host, props, ctx) {
    let kindId = kindById(props?.kind || 'bug').id;
    let parentId = Number(props?.parent) || 0;

    host.innerHTML = `
    <div class="td-page td-ticket">
        <div class="td-banner">${icon('add_circle')} <b>New item</b> — the Type decides which store it lands in.</div>
        <div class="td-mask">
            <section class="td-group">
                <div class="td-group__title">Record</div>
                <div class="td-group__body td-grid2">
                    <div class="td-field"><label class="td-req">Type</label>
                        <select class="ea-tin" data-f="kind"></select></div>
                    <div class="td-field"><label>Assignee</label>
                        <select class="ea-tin" data-f="assignee"></select></div>
                    <div class="td-field td-span2"><label class="td-req">Title</label>
                        <input class="ea-tin" data-f="title"></div>
                    <div class="td-field" data-row="severity"><label>Severity</label>
                        <select class="ea-tin" data-f="severity"></select></div>
                    <div class="td-field" data-row="parent"><label>Parent</label>
                        <input class="ea-tin" data-f="parent"></div>
                    <div class="td-field" data-row="phase"><label>Phase</label>
                        <select class="ea-tin" data-f="phase"></select></div>
                    <div class="td-field" data-row="points"><label>Estimate</label>
                        <input class="ea-tin" data-f="points" placeholder="e.g. 3"></div>
                    <div class="td-field" data-row="due"><label>Target date</label>
                        <input class="ea-tin" type="date" data-f="due"></div>
                    <div class="td-field" data-row="subsystem"><label>Subsystem</label>
                        <select class="ea-tin" data-f="subsystem"></select></div>
                    <div class="td-field td-span2" data-row="labels"><label>Labels</label>
                        <input class="ea-tin" data-f="labels"></div>
                </div>
            </section>
            <section class="td-group" data-slot="customfields"></section>
            <section class="td-group" data-row="acceptance">
                <div class="td-group__title">Acceptance criteria
                    <span class="td-dim">— one checkable outcome per line</span>
                </div>
                <div class="td-group__body">
                    <textarea class="ea-tin td-area" data-f="acceptance"
                        placeholder="- [ ] An unauthenticated user hitting /app is redirected to the IdP&#10;- [ ] A successful callback lands on the last page"></textarea>
                </div>
            </section>
            <section class="td-group">
                <div class="td-group__title">Description</div>
                <div class="td-group__body">
                    <textarea class="ea-tin td-area" data-f="description"
                        placeholder="Steps to reproduce, or the outcome this delivers. Paste a screenshot to attach it."></textarea>
                </div>
            </section>
        </div>
    </div>`;

    const $ = (sel) => host.querySelector(sel);
    const fval = (k) => host.querySelector(`[data-f="${k}"]`)?.value?.trim() ?? '';
    const row = (name) => host.querySelector(`[data-row="${name}"]`);

    /* ── controls ────────────────────────────────────────────────── */

    const selects = {};
    selects.kind = attachSelect($('[data-f="kind"]'), {
        options: newItemKinds().map((k) => ({ value: k.id, label: k.label, icon: k.icon })),
        value: kindId,
        onChange: (v) => { kindId = v; syncFields(); },
    });
    selects.assignee = attachSelect($('[data-f="assignee"]'), {
        optionsFor: assigneeChoices,
        value: '', emptyLabel: 'Unassigned', allowNew: true,
        // Naming somebody who is not on the roster yet ADDS them to it. The
        // alternative is an assignee nobody else's picker offers and no filter
        // matches — a name that exists only in one file.
        onChange: (v) => { rememberAssignee(v); },
    });
    selects.severity = attachSelect($('[data-f="severity"]'), {
        options: ['crash', 'high', 'medium', 'low'], value: 'medium',
    });
    selects.phase = attachSelect($('[data-f="phase"]'), {
        optionsFor: () => PHASES, value: props?.phase || '', allowNew: true,
        emptyLabel: 'No phase',
    });
    selects.subsystem = attachSelect($('[data-f="subsystem"]'), {
        optionsFor: subsystemOptions, value: '', allowNew: true, emptyLabel: 'unsorted',
    });

    const tagInput = attachTagInput(host.querySelector('[data-f="labels"]'), {
        suggestions: Array.from(new Set([
            ...TICKETS.flatMap((t) => t.labels || []),
            ...ITEMS.flatMap((i) => i.labels || []),
        ])).sort(),
    });

    // The same editor the bug mask uses: markdown toolbar, and pasting or
    // dropping an image uploads it and inserts the reference.
    const descEditor = attachMarkdownEditor(host.querySelector('[data-f="description"]'), {
        onStatus: setStatus, minHeight: 220,
    });

    /* ── parent ──────────────────────────────────────────────────────
     * The SHARED control (item_picker.js): a display plus a search button,
     * identical to the one on the item detail page. `typeOf` is read at click
     * time because the Type select above can change after this is built. */

    const parentPicker = attachParentPicker(host.querySelector('[data-f="parent"]'), {
        typeOf: () => kindById(kindId).value,
        value: parentId,
        onChange: (id) => { parentId = id; },
    });

    /* ── field visibility ────────────────────────────────────────── */

    /* ── custom fields ───────────────────────────────────────────────
     * The chosen type's own fields (Settings › Record types). Remounted when
     * the Type moves to the other store, whose fields are a different set. */

    let cf = null;
    let cfStore = '';
    const mountCF = () => {
        const kind = kindById(kindId);
        if (cf && cfStore === kind.store) { cf.setType(kind.value); return; }
        try { cf?.destroy(); } catch { /* gone */ }
        cfStore = kind.store;
        cf = mountCustomFields(host.querySelector('[data-slot="customfields"]'),
            { store: kind.store, type: kind.value, creating: true });
    };

    function syncFields() {
        const shown = fieldsFor(kindId);
        for (const f of ADAPTIVE) setRowVisible(row(f), !!shown[f]);
        // A built-in the project hides on this type (Settings › Record types) is
        // not drawn and not sent: the record gets the store's default for it.
        const kind = kindById(kindId);
        for (const f of HIDEABLE) {
            if (isHidden(kind.store, kind.value, f)) setRowVisible(row(f), false);
            else if (!ADAPTIVE.includes(f)) setRowVisible(row(f), true);
        }
        mountCF();
        const title = host.querySelector('[data-f="title"]');
        if (title) {
            title.placeholder = kindById(kindId).store === 'bugs'
                ? 'What is wrong?' : 'What outcome does this deliver?';
        }
    }
    syncFields();

    /* ── actions ─────────────────────────────────────────────────── */

    const actionsEl = ctx?.pageActions || null;
    if (actionsEl) {
        actionsEl.innerHTML = `
            <div class="td-floatactions">
                <button class="ea-btn" data-a="reset">${icon('undo')} Reset</button>
                <button class="ea-btn ea-btn--primary" data-a="create">${icon('add')} Create</button>
            </div>`;
    }

    const create = async () => {
        const title = fval('title');
        if (!title) {
            setStatus('Create failed: a title is required.');
            host.querySelector('[data-f="title"]')?.focus();
            return;
        }
        const chosen = kindById(kindId);
        const shown = fieldsFor(kindId);
        const hidden = (f) => isHidden(chosen.store, chosen.value, f);
        const fieldError = cf?.validate();
        if (fieldError) { setStatus(`Create failed: ${fieldError}`); return; }
        const fields = cf?.collect() || {};
        const btn = actionsEl?.querySelector('[data-a="create"]');
        if (btn) btn.disabled = true;
        try {
            let open;
            if (chosen.store === 'bugs') {
                const bug = await createBug({
                    title,
                    type: chosen.value,
                    severity: (!hidden('severity') && selects.severity.value()) || 'medium',
                    subsystem: (!hidden('subsystem') && selects.subsystem.value()) || 'unsorted',
                    assignee: selects.assignee.value() || HUMAN_AUTHOR,
                    labels: hidden('labels') ? [] : toList(fval('labels')),
                    links: [],
                    description: fval('description'),
                    fields,
                });
                await loadData();
                // A Bug, a Regression and a Chore say "Bug", as they always
                // have; a bug type of the project's own says what it is.
                setStatus(`${isCustomType('bugs', chosen.value) ? chosen.label : 'Bug'} #${bug.id} created.`);
                open = () => ctx.wm?.navigate?.('ticket',
                    { id: `#${bug.id}`, label: `#${bug.id} — ${bug.title}` }, { ctx, dest: 'origin' });
            } else {
                const item = await createItem({
                    title,
                    type: chosen.value,
                    // Only ever send what this kind actually has: a hidden field
                    // must not reach the record.
                    parent: shown.parent ? parentId : 0,
                    phase: shown.phase && !hidden('phase') ? selects.phase.value() : '',
                    points: shown.points && !hidden('points') ? fval('points') : '',
                    due: shown.due && !hidden('due') ? fval('due') : '',
                    // Written at CREATION, so a story can be filed already
                    // refined rather than filed and then immediately reopened to
                    // say what "done" means — which is when it is freshest.
                    acceptance: shown.acceptance ? fval('acceptance') : '',
                    assignee: selects.assignee.value(),
                    subsystem: (!hidden('subsystem') && selects.subsystem.value()) || 'unsorted',
                    labels: hidden('labels') ? [] : toList(fval('labels')),
                    description: fval('description'),
                    fields,
                });
                await loadBacklog();
                setStatus(`${itemRef(item)} created.`);
                open = () => ctx.wm?.navigate?.(KIND.item,
                    { id: String(item.id), label: `${itemRef(item)} — ${item.title}` }, { ctx, dest: 'origin' });
            }
            ctx.eventBus?.emit?.(ev('backlog:changed'), {});
            // Replace this page with what it made: the mask has done its job,
            // and leaving it open invites filing the same thing twice.
            open?.();
        } catch (err) {
            setStatus(`Create failed: ${err?.message || err}`);
            if (btn) btn.disabled = false;
        }
    };

    const reset = () => {
        host.querySelectorAll('input[data-f], textarea[data-f]').forEach((el) => { el.value = ''; });
        parentPicker.set(0);
        try { tagInput?.setTags([]); } catch { /* no carrier */ }
        selects.assignee.set('');
        selects.severity.set('medium');
        selects.phase.set('');
        selects.subsystem.set('');
        setStatus('Cleared.');
    };

    const onClick = (e) => {
        const act = e.target.closest('[data-a]')?.dataset.a;
        if (act === 'create') create();
        else if (act === 'reset') reset();
    };
    host.addEventListener('click', onClick);
    actionsEl?.addEventListener('click', onClick);

    requestAnimationFrame(() => host.querySelector('[data-f="title"]')?.focus());

    return {
        title: 'New item',
        destroy: () => {
            host.removeEventListener('click', onClick);
            actionsEl?.removeEventListener('click', onClick);
            for (const s of Object.values(selects)) { try { s.destroy(); } catch { /* gone */ } }
            try { parentPicker.destroy(); } catch { /* gone */ }
            try { tagInput?.destroy(); } catch { /* gone */ }
            try { descEditor?.destroy(); } catch { /* gone */ }
            try { cf?.destroy(); } catch { /* gone */ }
        },
    };
}

/** The content kind, wrapped in the standard page shell. `kindPrefix` as for
 *  pages.js's createTicketDeskContent — embedded only. */
export function createNewItemContent({ eventBus, kindPrefix } = {}) {
    if (kindPrefix !== undefined) setKindPrefix(kindPrefix);
    return namespaceContent({
        [KIND.newItem]: (hostEl, props, ctx) => {
            hostEl.classList.add('twm-page-shell', 'td-shell');
            hostEl.innerHTML = '';
            const crumbSlot = document.createElement('div');
            crumbSlot.className = 'twm-page-shell__breadcrumb';
            const actionsSlot = document.createElement('div');
            actionsSlot.className = 'td-shell__actions';
            const contentSlot = document.createElement('div');
            contentSlot.className = 'twm-page-shell__content';
            hostEl.append(crumbSlot, actionsSlot, contentSlot);
            let crumb = null;
            try {
                crumb = mountTileBreadcrumb(KIND.newItem, props, { taxonomy, ...ctx, eventBus });
                crumbSlot.appendChild(crumb.el);
            } catch (err) { console.warn('[bugdesk] breadcrumb failed', err); }
            const ret = mountNewItem(contentSlot, props, { ...ctx, eventBus, pageActions: actionsSlot });
            return {
                title: ret.title,
                destroy: () => { try { crumb?.destroy?.(); } catch { /* gone */ } ret.destroy?.(); },
            };
        },
    });
}

/**
 * Open the New item page in a tab of the tile the caller came from.
 *
 * A tab, not a window and not a modal: it is a page you work in, and it belongs
 * beside whatever prompted you to file something.
 */
export function openNewItem(wm, { kind = '', parent = 0, phase = '', ctx = null } = {}) {
    // The default has to be a kind this deployment actually offers: `bug` in
    // tracker mode would open the mask on a type that is not in its own select.
    const props = { kind: kind || newItemKinds()[0]?.id, parent, phase, label: 'New item' };
    wm?.openInTabFromContext?.(ctx || {}, KIND.newItem, props);
}
