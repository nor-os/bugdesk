/**
 * ticketdesk/filter_editor.js — a BugDesk custom filter in FlexDesk's filter
 * dialog: its name, its icon and its expression, with a live preview of the
 * records the expression matches.
 *
 * What a filter means is the model's; the conditions, the focus trap and the
 * discard question are the dialog's. What is BugDesk's here is where a filter is
 * kept (./filter_store.js) and how a matching record reads in the preview.
 */

import { openFilterDialog } from '@flexdesk/widgets';
import { FILTER_ICONS } from './filter_engine.js';
import { saveFilter, deleteFilter } from './filter_store.js';
import { esc } from './data.js';
import { apiUrl } from './instance.js';
import { disposeFormulaEditors, markFormula, upgradeFormulaInputs } from './formula_editor.js';

/* Maximum number of matching records listed in the preview pane. */
const PREVIEW_LIMIT = 25;

/** One preview row. The bug shape is the default because it was the only shape
 *  when this existed; a caller over different rows passes `rowLabel` and gets the
 *  same list without a second renderer. */
const bugRowLabel = (t) => ({
    id: t.id,
    title: t.summary || '',
    status: t.status || '',
    dot: String(t.severity || '').toLowerCase() || 'low',
    dotTitle: t.severity || '',
});

const hitHtml = (r) => `
    <li class="bd-fprev__hit">
        <span class="bd-fprev__hitid">${esc(r.id ?? '')}</span>
        <span class="bd-fprev__dot bd-fprev__dot--${esc(r.dot || 'low')}" title="${esc(r.dotTitle || '')}"></span>
        <span class="bd-fprev__hittitle">${esc(r.title ?? '')}</span>
        <span class="bd-fprev__hitstatus">${esc(r.status ?? '')}</span>
    </li>`;

/**
 * Open the filter editor.
 *
 * @param {object}   o
 * @param {object?}  o.filter    existing filter to edit (Cancel is lossless).
 *                               Falsy → create mode.
 * @param {object?}  o.seedExpr  expression to pre-populate in create mode
 *                               (the queue's "Save as filter" button).
 * @param {object}   o.model     the bound filter model whose fields this
 *                               filter is written against — ./filters.js's for
 *                               a bug filter, ./backlog_filters.js's for a
 *                               backlog one.
 * @param {string}   o.scope     which store the saved filter belongs to
 *                               ('bugs' | 'backlog'). Keeps the two rails from
 *                               listing each other's filters.
 * @param {Array}    o.items     the rows driving the live preview.
 * @param {Function?} o.rowLabel one preview row → its display text. Defaults to
 *                               the bug shape; the backlog passes its own.
 * @param {Function?} o.onSaved  called with the persisted filter after Save.
 * @param {Function?} o.onDeleted called with the id after Delete.
 * @param {string?} o.place     where a NEW view is kept: 'personal' (the
 *                               default) or 'project'. An existing one stays
 *                               where it is (its own `place`).
 * @param {boolean?} o.layouts  offer "Show as: tree / flat list" (a backlog
 *                               view); the choice is the view's `layout`.
 * @param {string?}  o.layout   the layout a new view starts with.
 * @param {number?}  o.levels   the levels a new tree view opens with (0: all).
 * @param {Array?}   o.columnChoices `{ key, label }` of every column a view can
 *                               show: with `layouts`, a Columns picker.
 * @param {Function?} o.defaultColumns layout → the keys shown when a view
 *                               names none.
 * @param {Array?}   o.columns  the keys a NEW view starts with (the table as
 *                               shown); an existing one starts with its own.
 * @param {Array?}   o.groupChoices `{ key, label }` of the columns a flat list
 *                               can be grouped by: a Group by picker, and Totals.
 * @param {string?}  o.groupBy  the column a NEW view is grouped by.
 * @param {string?}  o.totals   the totals a NEW view shows ('sum', 'avg', 'min', 'max').
 * @param {Array?}   o.formulas the formula columns a NEW view starts with
 *                               (`{ id, label, formula }`); an existing one
 *                               starts with its own. With the Columns picker,
 *                               a Formula columns section edits them.
 * @param {Function?} o.onPick   a CONDITION for something else (an alert rule):
 *                               Save hands back `{label, expr}` and stores nothing
 *                               in the user's filters.
 */
export async function openFilterEditor({
    model, scope = 'bugs', filter = null, seedExpr = null, items = [], place = null,
    rowLabel = bugRowLabel, onSaved = null, onDeleted = null, onPick = null,
    layouts = false, layout = null, levels = 0, columnChoices = null, defaultColumns = null, columns = null,
    formulas = null, groupChoices = null, groupBy = null, totals = '',
} = {}) {
    if (!model) throw new Error('openFilterEditor needs a filter model');
    const id = filter && !filter.builtin ? (filter.id || null) : null;
    const label = filter?.label || '';
    const where = place || (filter && !filter.builtin && filter.place) || 'personal';
    const what = onPick ? 'filter' : (where === 'project' ? 'project view' : 'personal view');
    const noun = model.noun;
    let saved = null;

    // Tree or flat list: the head row above the conditions, for a backlog view.
    let chosenLayout = (filter?.layout || layout) === 'flat' ? 'flat' : 'tree';
    let chosenLevels = Number(filter ? filter.levels : levels) || 0;
    let chosenGroup = (filter ? filter.groupBy : groupBy) || '';
    let chosenTotals = (filter ? filter.totals : totals) || '';
    let head = null;
    if (layouts && !onPick) {
        head = document.createElement('div');
        head.className = 'bd-fhead';
        head.innerHTML = `<div class="bd-flayout"><span class="bd-flayout__label">Show as</span>
            <label><input type="radio" name="bd-flayout" value="tree"${chosenLayout === 'tree' ? ' checked' : ''}>
                Tree <span class="td-dim">— matches under what they belong to, folding</span></label>
            <label><input type="radio" name="bd-flayout" value="flat"${chosenLayout === 'flat' ? ' checked' : ''}>
                Flat list <span class="td-dim">— the matches alone, with a Parent column</span></label>
            <label class="bd-flevels"${chosenLayout === 'flat' ? ' hidden' : ''}
                   title="How many levels of the tree are open when the view opens; a folded row opens with a click">
                Levels open <select name="bd-flevels">
                    <option value="0"${chosenLevels ? '' : ' selected'}>All</option>
                    ${[1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}"${chosenLevels === n ? ' selected' : ''}>${n}</option>`).join('')}
                </select></label>
            ${groupChoices ? `<label class="bd-fgroup"${chosenLayout === 'flat' ? '' : ' hidden'}
                   title="The rows in groups by a column, each with a header that folds">
                Group by <select name="bd-fgroup"></select></label>
            <label class="bd-ftotals" title="A total of every number column, for each group and for the view">
                Totals <select name="bd-ftotals">
                    ${[['', 'None'], ['sum', 'Sum'], ['avg', 'Average'], ['min', 'Minimum'], ['max', 'Maximum']]
                        .map(([v, l]) => `<option value="${v}"${chosenTotals === v ? ' selected' : ''}>${l}</option>`).join('')}
                </select></label>` : ''}</div>`;
        head.addEventListener('change', (e) => {
            if (e.target.name === 'bd-flayout') {
                chosenLayout = e.target.value;
                head.querySelector('.bd-flevels').hidden = chosenLayout === 'flat';
                const g = head.querySelector('.bd-fgroup');
                if (g) g.hidden = chosenLayout !== 'flat';
            }
            if (e.target.name === 'bd-flevels') chosenLevels = Number(e.target.value) || 0;
            if (e.target.name === 'bd-fgroup') chosenGroup = e.target.value;
            if (e.target.name === 'bd-ftotals') chosenTotals = e.target.value;
        });
    }

    // Columns: ticked are shown, in the order kept (the table's, or the view's
    // own); a newly ticked one goes after them. Untouched, a view keeps no
    // columns and opens with the layout's defaults, which follow the layout.
    let chosenColumns = filter ? (filter.columns || null) : columns;
    // The view's own columns, each a formula (Formula columns, below Columns).
    const chosenFormulas = JSON.parse(JSON.stringify((filter ? filter.formulas : formulas) || []));
    const fxKey = (f) => `fx.${f.id}`;
    const named = () => chosenFormulas.filter((f) => f.label.trim() && f.formula.trim());
    /** Group by's choices: the board's columns, and the formula columns as written. */
    const drawGroup = () => {
        const sel = head?.querySelector('[name="bd-fgroup"]');
        if (!sel) return;
        const list = [...(groupChoices || []), ...named().map((f) => ({ key: fxKey(f), label: f.label.trim() }))];
        if (chosenGroup && !list.some((c) => c.key === chosenGroup)) chosenGroup = '';
        sel.innerHTML = `<option value="">None</option>${list
            .map((c) => `<option value="${esc(c.key)}"${c.key === chosenGroup ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}`;
    };
    drawGroup();
    let fxBox = null;
    if (head && columnChoices?.length && defaultColumns) {
        const box = document.createElement('div');
        box.className = 'bd-fcols';
        // A view naming no columns shows the layout's and every formula column.
        const shown = () => chosenColumns || [...defaultColumns(chosenLayout), ...named().map(fxKey)];
        const choices = () => [...columnChoices, ...named().map((f) => ({ key: fxKey(f), label: f.label.trim() }))];
        const draw = () => {
            const on = shown();
            box.innerHTML = `<span class="bd-flayout__label">Columns</span>
                ${choices().map((c) => `<label class="bd-fcols__col"><input type="checkbox" value="${esc(c.key)}"${on.includes(c.key) ? ' checked' : ''}>${esc(c.label)}</label>`).join('')}
                <button type="button" class="ea-btn bd-fcols__reset"${chosenColumns ? '' : ' hidden'}
                        title="Show the default columns for the layout">Defaults</button>`;
        };
        box.addEventListener('change', (e) => {
            if (e.target.type !== 'checkbox') return;
            const on = shown().filter((k) => k !== e.target.value);
            if (e.target.checked) on.push(e.target.value);
            // A view shows at least one column.
            if (!on.length) { e.target.checked = true; return; }
            chosenColumns = on;
            draw();
        });
        box.addEventListener('click', (e) => {
            if (!e.target.closest('.bd-fcols__reset')) return;
            chosenColumns = null;
            draw();
        });
        head.addEventListener('change', (e) => { if (e.target.name === 'bd-flayout') draw(); });
        draw();
        head.appendChild(box);

        /* Formula columns: a name and a formula each, written like a
           calculated field's (the same language and editor), worked out from
           every record when the view is shown. Nothing is stored on a record. */
        fxBox = document.createElement('div');
        fxBox.className = 'bd-ffx';
        const freeId = () => {
            let n = 1;
            while (chosenFormulas.some((f) => f.id === `f${n}`)) n++;
            return `f${n}`;
        };
        const drawFx = () => {
            disposeFormulaEditors(fxBox);
            fxBox.innerHTML = `<span class="bd-flayout__label">Formula columns</span>
                <div class="bd-ffx__list">${chosenFormulas.map((f, i) => `
                    <div class="bd-ffx__row" data-fx="${i}">
                        <input type="text" class="bd-ffx__label" data-fxk="label" value="${esc(f.label)}"
                               placeholder="Column name" aria-label="Column name">
                        <input type="text" class="bd-ffx__formula" data-fxk="formula" data-formula value="${esc(f.formula)}"
                               placeholder="[Effort] / [Points]" aria-label="Formula of ${esc(f.label || 'the column')}" spellcheck="false">
                        <button type="button" class="ea-btn bd-ffx__rm" data-fxrm="${i}" title="Remove this column">✕</button>
                    </div>`).join('')}</div>
                <button type="button" class="ea-btn bd-ffx__add" data-fxadd="1"
                        title="A column worked out from each record, e.g. ROUND([Effort] / [Points], 1)">+ Formula column</button>`;
            upgradeFormulaInputs(fxBox, { store: 'backlog' });
        };
        fxBox.addEventListener('input', (e) => {
            const row = e.target.closest('[data-fx]');
            const k = e.target.dataset?.fxk;
            if (!row || !k) return;
            chosenFormulas[Number(row.dataset.fx)][k] = e.target.value;
            if (k === 'formula') markFormula(e.target, null);
            draw();
            drawGroup();
        });
        fxBox.addEventListener('click', (e) => {
            const add = e.target.closest('[data-fxadd]');
            const rm = e.target.closest('[data-fxrm]');
            if (add) {
                chosenFormulas.push({ id: freeId(), label: '', formula: '' });
                drawFx();
                fxBox.querySelector(`[data-fx="${chosenFormulas.length - 1}"] [data-fxk="label"]`)?.focus();
            } else if (rm) {
                const [gone] = chosenFormulas.splice(Number(rm.dataset.fxrm), 1);
                if (chosenColumns) chosenColumns = chosenColumns.filter((k) => k !== fxKey(gone));
                drawFx();
                draw();
                drawGroup();
            }
        });
        drawFx();
        head.appendChild(fxBox);
    }

    /** Each formula column read by the bridge; the first that does not read
     *  is refused, by name, with its problem marked where it is. */
    const checkFormulas = async () => {
        for (const [i, f] of chosenFormulas.entries()) {
            if (!f.label.trim() && !f.formula.trim()) continue;
            if (!f.label.trim()) throw new Error('A formula column needs a name.');
            if (!f.formula.trim()) throw new Error(`The column “${f.label.trim()}” needs a formula.`);
            let j = null;
            try {
                const res = await fetch(apiUrl('/formula/check'), {
                    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ formula: f.formula }),
                });
                j = await res.json();
            } catch { continue; /* offline: the board says so when it is shown */ }
            if (j && !j.ok) {
                const input = fxBox?.querySelector(`[data-fx="${i}"] [data-fxk="formula"]`);
                if (input) markFormula(input, j);
                throw new Error(`The column “${f.label.trim()}”: ${j.error} (at character ${Number(j.pos) + 1})`);
            }
        }
    };

    const preview = (host, { expr }) => {
        const match = model.matcherFor(expr);
        const hits = items.filter((t) => match(t));
        const more = hits.length - PREVIEW_LIMIT;
        host.innerHTML = `
            <div class="bd-fprev__count">
                <b>${hits.length}</b> of ${items.length} ${esc(noun)}${items.length === 1 ? '' : 's'} match${hits.length === 1 ? 'es' : ''}
            </div>
            ${hits.length
                ? `<ul class="bd-fprev__list">${hits.slice(0, PREVIEW_LIMIT).map((t) => hitHtml(rowLabel(t) || {})).join('')}</ul>
                   ${more > 0 ? `<div class="bd-fprev__more">+ ${more} more not shown</div>` : ''}`
                : `<div class="bd-fprev__none">
                       <span class="material-symbols-outlined">search_off</span>
                       No ${esc(noun)} matches this filter.
                   </div>`}`;
    };

    const onSubmit = async ({ name, icon, expr }) => {
        if (onPick) return;
        await checkFormulas();
        const fxList = named().map((f) => ({ id: f.id, label: f.label.trim(), formula: f.formula.trim() }));
        try {
            saved = await saveFilter({
                id, scope, place: where, label: name, icon, expr, builtin: false,
                ...(layouts ? { layout: chosenLayout } : (filter?.layout ? { layout: filter.layout } : {})),
                ...(chosenColumns ? { columns: chosenColumns } : {}),
                ...(fxList.length ? { formulas: fxList } : {}),
                // Groups are a flat list's; totals either layout's.
                ...(groupChoices ? {
                    ...(chosenLayout === 'flat' && chosenGroup ? { groupBy: chosenGroup } : {}),
                    ...(chosenTotals ? { totals: chosenTotals } : {}),
                } : {
                    ...(filter?.groupBy ? { groupBy: filter.groupBy } : {}),
                    ...(filter?.totals ? { totals: filter.totals } : {}),
                }),
                // Levels are a tree's: a flat list keeps none.
                ...(layouts ? (chosenLayout === 'tree' && chosenLevels ? { levels: chosenLevels } : {})
                    : (filter?.levels ? { levels: filter.levels } : {})),
            }, scope);
        } catch (err) {
            throw new Error(`Save failed: ${err?.message ?? err}`);
        }
    };

    const remove = async () => {
        try {
            await deleteFilter(id);
        } catch (err) {
            throw new Error(`Delete failed: ${err?.message ?? err}`);
        }
    };

    const result = await openFilterDialog({
        model,
        value: filter ? filter.expr : seedExpr,
        title: `${id ? 'Edit' : 'New'} ${what}`,
        head,
        name: { value: label, placeholder: 'e.g. Crashers on me' },
        iconChoice: { value: filter?.icon || FILTER_ICONS[0], options: FILTER_ICONS },
        confirmDiscard: true,
        dismissOnBackdrop: true,
        submitLabel: 'Save',
        onSubmit,
        preview,
        actions: id ? [{
            label: 'Delete',
            value: 'delete',
            danger: true,
            confirm: {
                title: `Delete this ${what}?`,
                message: ({ name }) => (where === 'project'
                    ? `"${name || label}" will be removed from the project views, for everyone on this project once project.json is committed.`
                    : `"${name || label}" will be removed from your personal views. This cannot be undone.`),
                confirmLabel: 'Delete',
                danger: true,
            },
            run: remove,
        }] : [],
    });

    if (fxBox) disposeFormulaEditors(fxBox);
    if (result?.action === 'delete') onDeleted?.(id);
    else if (result?.action === 'submit') {
        if (onPick) onPick({ label: result.name, expr: result.expr });
        else onSaved?.(saved);
    }
}
