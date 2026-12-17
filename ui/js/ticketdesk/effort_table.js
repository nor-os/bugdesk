/**
 * ticketdesk/effort_table.js — the allocation table of an epic, story or task
 * (EPIC-0080, STORY-0087).
 *
 * Every allocation under the record is a LINE: who, whether it is tentative or
 * confirmed, and an amount per period. One table is one grain (day, month or
 * year) and one first period, picked once for the table; every line takes
 * both. The periods are columns, so planning several people over a year is
 * typing into a grid, not opening a record per person.
 *
 * The cells edit like a spreadsheet, through ./cell_grid.js (after the grid
 * mode of ../Tables): select, type, fill, paste, take back.
 *
 * The allocation's own fields (any the project added to the type, past the
 * planning ones) are columns between Status and the periods; "+" in the header
 * adds one to the type, with its field type, at once.
 *
 * NOTHING IS WRITTEN UNTIL SAVE. A typed cell, a fill, a paste, a line added or
 * taken off, a new grain: all are staged, and Save sends the whole table in one
 * request (POST /api/backlog/{id}/allocations), which checks every line before
 * it writes any. Discard drops what is staged.
 */

import { esc } from './data.js';
import { CONFIG, apiUrl } from './instance.js';
import { customFields, formatNumber, setSchema } from './schema.js';
import { cellGrid, cellPicker } from './cell_grid.js';
import {
    ALLOCATION, GRAINS, assigneeText, currentPeriod, effortText, grainOf, moneyText, nextPeriod,
    periodInput, periodLabel, planAssigneeChoices, planning,
} from './planning.js';

const icon = (name) => `<span class="material-symbols-outlined">${name}</span>`;
const RANK = { day: 0, month: 1, year: 2 };
/** How many periods a table shows at least, so there is room to type ahead. */
const MIN_COLS = { day: 14, month: 12, year: 5 };
/** The allocation's planning fields: the table has its own place for each. */
export const PLAN_FIELDS = new Set(['commitment', 'grain', 'start', 'effort', 'rate', 'cost']);
/** The fields that are columns: the type's own, past the planning ones. */
export const fieldColumns = () => customFields('backlog', ALLOCATION).filter((f) => !PLAN_FIELDS.has(f.name));
/** The field types a column can be added with, as Settings › Record types names them. */
export const COLUMN_TYPES = [['text', 'Text'], ['number', 'Number'], ['date', 'Date'], ['bool', 'Yes / no'], ['choice', 'Choice']];
/** A field value as the table keeps it: always a string. */
const fieldText = (v) => (v == null ? '' : Array.isArray(v) ? v.join(', ') : String(v));
/** A name for a field from its label: `Travel days` → `travel_days`. */
export function fieldName(label) {
    const n = String(label || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return /^[a-z]/.test(n) ? n : n ? `f_${n}` : '';
}

/** `p` in a coarser `grain`: 2027-01-05 → 2027-01 → 2027. */
export function coarsen(p, grain) {
    const g = grainOf(p);
    if (!g || RANK[grain] < RANK[g]) return null;
    return grain === 'year' ? p.slice(0, 4) : grain === 'month' ? p.slice(0, 7) : p;
}

/**
 * The table as the page first shows it, from the record's allocations. The
 * table's grain is the first allocation's; a line entered finer than that is
 * added up into it, and a line entered coarser cannot be split, so it is shown
 * but locked.
 */
export function tableOf(allocations, now = new Date()) {
    const list = allocations || [];
    const grainOfLine = (a) => (RANK[a.fields?.grain] != null ? a.fields.grain : grainOf(a.rows?.[0]?.period) || 'month');
    const grain = list.length ? grainOfLine(list[0]) : 'month';
    let start = '';
    const lines = list.map((a) => {
        const g = grainOfLine(a);
        const locked = RANK[g] > RANK[grain];
        const cells = {};
        if (!locked) {
            for (const r of a.rows || []) {
                const p = coarsen(r.period, grain);
                if (p) cells[p] = (cells[p] || 0) + (Number(r.amount) || 0);
            }
            const s = coarsen(String(a.fields?.start || ''), grain);
            for (const p of [s, ...Object.keys(cells)]) if (p && (!start || p < start)) start = p;
        }
        const values = Object.fromEntries(Object.entries(a.fields || {}).filter(([k]) => !PLAN_FIELDS.has(k)).map(([k, v]) => [k, fieldText(v)]));
        return {
            values, orig: { ...values },
            id: Number(a.id), assignee: String(a.assignee || ''), commitment: String(a.fields?.commitment || 'tentative'),
            updated: a.updated || '', cells, locked, lockedGrain: locked ? g : '', rows: a.rows || [],
            cost: a.fields?.cost, rate: a.fields?.rate,
        };
    });
    return { grain, start: start || currentPeriod(grain, now), lines };
}

/** The periods the table shows: from its first to the last that holds effort,
 *  at least the grain's minimum, and `extra` more. */
export function tablePeriods(t, extra = 0) {
    let last = t.start;
    for (const l of t.lines) for (const p of Object.keys(l.cells)) if (p > last) last = p;
    const out = [];
    for (let p = t.start; out.length < 800 && (p <= last || out.length < MIN_COLS[t.grain] + extra); p = nextPeriod(p)) out.push(p);
    return out;
}

/** Change a table's grain: coarser adds the cells up; finer cannot split them. */
/** The first period of `grain` inside `p`: 2027 → 2027-01 → 2027-01-01. */
export function firstWithin(p, grain) {
    const g = grainOf(p);
    if (!g) return null;
    if (RANK[grain] >= RANK[g]) return coarsen(p, grain);
    return grain === 'month' ? `${p.slice(0, 4)}-01` : `${p.length === 4 ? `${p}-01` : p}-01`;
}

/** The periods of a finer `grain` that `p` is made of. Days are the working
 *  days (Monday to Friday): nobody plans a Saturday by splitting a month. */
export function splitPeriod(p, grain) {
    const out = [];
    const g = grainOf(p);
    if (!g || RANK[grain] >= RANK[g]) return [p];
    if (grain === 'month') { for (let m = 1; m <= 12; m++) out.push(`${p}-${String(m).padStart(2, '0')}`); return out; }
    for (let d = firstWithin(p, 'day'); coarsen(d, g) === p; d = nextPeriod(d)) {
        const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
        if (wd !== 0 && wd !== 6) out.push(d);
    }
    return out;
}

/** `amount` over `n` parts, to the hundredth, the leftover hundredths one each
 *  on the first parts: they add up to the amount exactly, and differ by 0.01 at most. */
export function spread(amount, n) {
    if (n <= 0) return [];
    const cents = Math.round(amount * 100);
    const base = Math.floor(cents / n);
    const rest = cents - base * n;
    return Array.from({ length: n }, (_, i) => (base + (i < rest ? 1 : 0)) / 100);
}

/**
 * Change a table's grain. Coarser adds the cells up (months into their year);
 * finer spreads each cell evenly over its parts (a year over its twelve months,
 * a month over its working days), so the total stays what it was.
 */
export function regrain(t, grain) {
    if (grain === t.grain) return { ok: true, table: t, spread: false };
    const finer = RANK[grain] < RANK[t.grain];
    let spreadAny = false;
    const lines = t.lines.map((l) => {
        // A locked line (entered coarser) opens once the table is as coarse as it.
        const from = l.locked ? Object.fromEntries((l.rows || []).map((x) => [x.period, Number(x.amount) || 0])) : l.cells;
        if (l.locked && RANK[l.lockedGrain] > RANK[grain]) return l;
        const cells = {};
        const add = (q, v) => { cells[q] = Math.round(((cells[q] || 0) + v) * 100) / 100; };
        for (const [p, v] of Object.entries(from)) {
            if (RANK[grain] >= RANK[grainOf(p)]) { add(coarsen(p, grain), v); continue; }
            const parts = splitPeriod(p, grain);
            spread(v, parts.length).forEach((x, i) => { if (x) add(parts[i], x); });
            spreadAny = true;
        }
        return { ...l, cells, locked: false, lockedGrain: '' };
    });
    const start = (finer ? firstWithin(t.start, grain) : coarsen(t.start, grain)) || currentPeriod(grain);
    return { ok: true, table: { ...t, grain, start, lines }, spread: spreadAny };
}

/** What Save sends. */
export function savePayload(t, removed) {
    return {
        grain: t.grain, start: t.start,
        lines: t.lines.filter((l) => !l.locked).map((l) => ({
            ...(l.id ? { id: l.id, expectUpdated: l.updated } : {}),
            assignee: l.assignee, commitment: l.commitment,
            // Only the field values this table changed; a new line's that are set.
            ...(() => {
                const changed = Object.entries(l.values || {}).filter(([k, v]) => (l.id ? (l.orig?.[k] ?? '') !== v : v !== ''));
                return changed.length ? { fields: Object.fromEntries(changed) } : {};
            })(),
            rows: Object.entries(l.cells).filter(([, v]) => v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([period, amount]) => ({ period, amount })),
        })),
        remove: [...removed],
    };
}

/**
 * The allocation table, mounted into `slot`.
 * @param {HTMLElement} slot
 * @param {{ item: object, onSaved: (item: object) => void, status?: (m: string) => void, open?: (id: number) => void }} o
 * @returns {{ dirty: () => boolean, el: HTMLElement }}
 */
export function mountAllocationTable(slot, { item, onSaved, status = () => {}, open = () => {} }) {
    const allocations = (item.childItems || []).filter((c) => c.type === ALLOCATION);
    let t = tableOf(allocations);
    let removed = [];
    let extra = 0;
    const original = JSON.stringify(savePayload(t, removed));
    const undo = [];

    const el = document.createElement('div');
    el.className = 'bd-alloc';
    slot.append(el);

    const periods = () => tablePeriods(t, extra);
    const dirty = () => JSON.stringify(savePayload(t, removed)) !== original;
    const total = (l) => Object.values(l.cells).reduce((s, v) => s + (Number(v) || 0), 0);
    const unchanged = (l) => {
        const was = allocations.find((a) => Number(a.id) === l.id);
        if (!was) return false;
        const w = tableOf([was]);
        return String(was.assignee || '') === l.assignee && w.grain === t.grain && JSON.stringify(w.lines[0].cells) === JSON.stringify(l.cells);
    };

    const change = (fn, msg = '') => {
        undo.push(JSON.stringify({ t, removed, extra }));
        if (undo.length > 100) undo.shift();
        fn();
        draw();
        grid.focus();
        if (msg) status(msg);
    };
    const takeBack = () => {
        const last = undo.pop();
        if (!last) return;
        ({ t, removed, extra } = JSON.parse(last));
        draw();
        grid.focus();
    };
    /** A line as a new one starts. */
    const blank = (assignee = '') => ({ id: 0, assignee, commitment: 'tentative', updated: '', cells: {}, locked: false, rows: [], values: {}, orig: {} });
    // The table always ends in an open line: typing into it (a name, or an
    // amount) makes it a line, and another open line appears under it.
    const grid = cellGrid(el, {
        size: () => ({ rows: t.lines.length + 1, cols: periods().length }),
        get: (r, c) => t.lines[r]?.cells[periods()[c]],
        set: (r, c, v) => {
            const p = periods()[c];
            if (!p) return;
            if (r === t.lines.length) { if (v == null) return; t.lines.push(blank()); }
            const l = t.lines[r];
            if (!l) return;
            if (v == null) delete l.cells[p]; else l.cells[p] = v;
        },
        editable: (r) => r === t.lines.length || (!!t.lines[r] && !t.lines[r].locked),
        change, undo: takeBack, redraw: () => draw(), grow: () => { extra++; }, status,
    });

    const draw = () => {
        const ps = periods();
        const lines = t.lines;
        const colTotal = (p) => lines.reduce((s, l) => s + (Number(l.cells[p]) || 0), 0);
        const grand = lines.reduce((s, l) => s + total(l), 0);
        const confirmed = lines.filter((l) => l.commitment === 'confirmed').length;
        const plan = planning();
        const fcols = fieldColumns();
        const fieldCell = (l, r, f) => {
            const v = l ? (l.values?.[f.name] ?? '') : '';
            const shown = f.type === 'bool' ? (v === 'true' ? 'Yes' : v === 'false' ? 'No' : '') : f.type === 'number' && v !== '' ? formatNumber(Number(v)) : v;
            if (f.type === 'calculated' || l?.locked) {
                return `<td class="bd-alloc__fv td-dim" title="${f.type === 'calculated' ? 'Worked out from its formula' : ''}">${l?.id ? esc(shown) : ''}</td>`;
            }
            return `<td class="bd-alloc__fv bd-alloc__pick${f.type === 'number' ? ' bd-alloc__num' : ''}" data-fv="${r}" data-f="${esc(f.name)}" tabindex="0" title="${esc(f.label)}: click to change">${esc(shown)}</td>`;
        };
        const fieldCells = (l, r) => fcols.map((f) => fieldCell(l, r, f)).join('') + '<td class="bd-alloc__addf"></td>';
        el.innerHTML = `
        <div class="bd-alloc__bar">
            <label class="bd-alloc__opt"><span class="td-dim">By</span>
                <select data-t="grain" title="One table, one grain: every line is entered by this">${GRAINS.map(([g, label]) =>
                    `<option value="${g}"${g === t.grain ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
            <label class="bd-alloc__opt"><span class="td-dim">from</span>${periodInput(t.grain, t.start, 'data-t="start" title="The table\'s first period"')}</label>
            <span class="bd-alloc__sep"></span>
            <button type="button" class="ea-btn ea-btn--small" data-t="confirmall"${lines.length && confirmed < lines.length ? '' : ' disabled'} title="Mark every line confirmed">${icon('done_all')} Confirm all</button>
            <button type="button" class="ea-btn ea-btn--small" data-t="tentativeall"${confirmed ? '' : ' disabled'} title="Mark every line tentative">${icon('help')} All tentative</button>
            <span class="bd-alloc__sep"></span>
            <button type="button" class="ea-btn ea-btn--small" data-t="clear"${lines.length ? '' : ' disabled'} title="Empty the selected cells (Delete)">${icon('backspace')} Clear</button>
            <button type="button" class="ea-btn ea-btn--small" data-t="undo"${undo.length ? '' : ' disabled'} title="Take back the last change (Ctrl+Z)">${icon('undo')}</button>
            <span class="td-spacer"></span>
            <span class="td-dim bd-alloc__state">${dirty() ? 'Not saved' : ''}</span>
            <button type="button" class="ea-btn ea-btn--small" data-t="discard"${dirty() ? '' : ' disabled'}>Discard</button>
            <button type="button" class="ea-btn ea-btn--small ea-btn--primary" data-t="save"${dirty() ? '' : ' disabled'}>${icon('save')} Save</button>
        </div>
        <div class="bd-alloc__wrap">
        <table class="bd-grid bd-alloc__grid" tabindex="0" aria-label="Allocations by ${esc(t.grain)}">
            <thead><tr>
                <th class="bd-alloc__who">Who</th><th class="bd-alloc__firm">Status</th>
                ${fcols.map((f) => `<th class="bd-alloc__fh" title="${esc(f.label)} (${esc(f.type)})">${esc(f.label)}</th>`).join('')}
                <th class="bd-alloc__addf"><button type="button" class="bd-plan__shift" data-t="addfield" title="Add a column: a field on every allocation">${icon('add')}</button></th>
                ${ps.map((p) => `<th class="bd-alloc__ph">${esc(periodLabel(p))}</th>`).join('')}
                <th class="bd-alloc__more"><button type="button" class="bd-plan__shift" data-t="more" title="One more ${esc(t.grain)}">${icon('chevron_right')}</button></th>
                <th class="bd-alloc__num">Total</th><th class="bd-alloc__num">Cost</th><th></th>
            </tr></thead>
            <tbody>${lines.map((l, r) => `<tr class="${l.locked ? 'is-locked' : ''}${l.commitment === 'confirmed' ? ' is-confirmed' : ''}">
                <td class="bd-alloc__who${l.locked ? '' : ' bd-alloc__pick'}" data-who="${r}"${l.locked ? '' : ' tabindex="0" title="Click and type to pick a person, role or team"'}>${l.assignee
                    ? esc(assigneeText(l.assignee)) : '<span class="td-dim">— who? —</span>'}</td>
                <td class="bd-alloc__firm${l.locked ? '' : ' bd-alloc__pick'}" data-firm="${r}"${l.locked ? '' : ' tabindex="0" title="Click to change"'}>${l.commitment === 'confirmed' ? 'confirmed' : 'tentative'}</td>
                ${fieldCells(l, r)}
                ${l.locked
                    ? `<td class="bd-alloc__lockmsg td-dim" colspan="${ps.length + 1}">Entered by ${esc(l.lockedGrain)}: open it to change, or pick ${esc(l.lockedGrain)} for the table.</td>`
                    : ps.map((p, c) => { const v = l.cells[p]; return `<td class="${grid.cellClass(r, c)}" data-r="${r}" data-c="${c}">${v ? esc(formatNumber(v)) : ''}</td>`; }).join('') + '<td></td>'}
                <td class="bd-alloc__num"><b>${esc(effortText(l.locked ? l.rows.reduce((s, x) => s + (Number(x.amount) || 0), 0) : total(l)))}</b></td>
                <td class="bd-alloc__num" title="${l.id && unchanged(l) ? '' : 'Worked out when saved'}">${l.id && unchanged(l) ? esc(moneyText(l.cost)) : '<span class="td-dim">…</span>'}</td>
                <td class="bd-alloc__acts">${l.id ? `<button type="button" class="bd-schema__rm" data-open="${l.id}" title="Open it">${icon('open_in_new')}</button>` : ''}
                    <button type="button" class="bd-schema__rm" data-rm="${r}" title="Take this line off (on Save)">${icon('close')}</button></td>
            </tr>`).join('')}
            <tr class="bd-alloc__open">
                <td class="bd-alloc__who bd-alloc__pick" data-who="${lines.length}" tabindex="0" title="Type a name, a role or a team"><span class="td-dim">${icon('person_add')} ${lines.length ? 'Add someone…' : 'Who works on this?'}</span></td>
                <td class="bd-alloc__firm"></td>
                ${fieldCells(null, lines.length)}
                ${ps.map((p, c) => `<td class="${grid.cellClass(lines.length, c)}" data-r="${lines.length}" data-c="${c}"></td>`).join('')}<td></td>
                <td></td><td></td><td></td>
            </tr></tbody>
            <tfoot><tr>
                <td class="bd-alloc__who td-dim">All</td><td class="bd-alloc__firm td-dim">${confirmed}/${lines.length} confirmed</td>
                ${fcols.map(() => '<td></td>').join('')}<td></td>
                ${ps.map((p) => { const s = colTotal(p); return `<td class="bd-alloc__ct">${s ? esc(formatNumber(s)) : ''}</td>`; }).join('')}
                <td></td><td class="bd-alloc__num"><b>${esc(effortText(grand))}</b></td><td></td><td></td>
            </tr></tfoot>
        </table></div>
        <div class="td-dim bd-alloc__hint">Click a cell and type; Enter, Tab and the arrows move. Shift selects a range; drag its corner square to fill in any direction (a step like 2, 4 continues). Delete clears, Ctrl+V pastes from a spreadsheet. The last line is always open: type a name or an amount into it. ${plan.unit === 'hour' ? 'Hours' : 'Days'} per ${esc(t.grain)}.</div>`;
        grid.drawn();
    };

    el.addEventListener('change', (e) => {
        const k = e.target.dataset;
        if (k.t === 'grain') {
            const res = regrain(t, e.target.value);
            if (!res.ok) { status(res.why); e.target.value = t.grain; return; }
            change(() => { t = res.table; extra = 0; }, res.spread
                ? `Entered by ${e.target.value} now: each amount is spread evenly over its ${e.target.value === 'day' ? 'working days' : 'months'}. Ctrl+Z takes it back.`
                : `Entered by ${e.target.value} now.`);
            return;
        }
        if (k.t === 'start') {
            let v = String(e.target.value || '').trim();
            if (t.grain === 'year') v = v.slice(0, 4);
            if (grainOf(v) !== t.grain) { status(`Pick the first ${t.grain}.`); return; }
            const first = t.lines.flatMap((l) => Object.keys(l.cells)).sort()[0];
            if (first && v > first) { status(`There is effort in ${periodLabel(first)}, before ${periodLabel(v)}: clear it first.`); e.target.value = t.start; return; }
            change(() => { t.start = v; extra = 0; });
        }
    });

    /** Who and Status are picked inside their cell: Who by typing, Status from a list. */
    let picker = null;
    const pickWho = (r) => {
        const td = el.querySelector(`[data-who="${r}"]`);
        if (!td || t.lines[r]?.locked) return;
        picker = cellPicker(td, {
            options: planAssigneeChoices().filter((c) => c.value), value: t.lines[r]?.assignee || '', typeahead: true, free: true,
            // The open line becomes a line once somebody is picked for it.
            onPick: (v) => change(() => { if (r === t.lines.length) t.lines.push(blank(v)); else t.lines[r].assignee = v; }),
            onClose: () => { picker = null; },
        });
    };
    const pickFirm = (r) => {
        const td = el.querySelector(`[data-firm="${r}"]`);
        if (!td || t.lines[r]?.locked) return;
        picker = cellPicker(td, {
            options: [{ value: 'tentative', label: 'tentative' }, { value: 'confirmed', label: 'confirmed' }], value: t.lines[r].commitment,
            onPick: (v) => change(() => { t.lines[r].commitment = v; }),
            onClose: () => { picker = null; },
        });
    };
    /** A field's value, picked in its cell: a choice or yes/no from a list, the
     *  rest typed (with the column's values so far offered as you type). */
    const pickField = (r, name) => {
        const td = el.querySelector(`[data-fv="${r}"][data-f="${name}"]`);
        const f = fieldColumns().find((x) => x.name === name);
        if (!td || !f || t.lines[r]?.locked) return;
        const now = t.lines[r]?.values?.[name] ?? '';
        const used = [...new Set(t.lines.map((l) => l.values?.[name]).filter(Boolean))];
        const options = f.type === 'choice' ? ['', ...f.values].map((v) => ({ value: v, label: v || '—' }))
            : f.type === 'bool' ? [{ value: '', label: '—' }, { value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]
            : used.map((v) => ({ value: v, label: v }));
        const typed = f.type !== 'choice' && f.type !== 'bool';
        picker = cellPicker(td, {
            options, value: now, typeahead: typed, free: typed,
            onPick: (v) => {
                let val = String(v ?? '').trim();
                if (f.type === 'number' && val !== '') {
                    const n = Number(val.replace(',', '.'));
                    if (!Number.isFinite(n)) { status(`${f.label} takes a number.`); return; }
                    val = String(n);
                }
                if (f.type === 'date' && val !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(val)) { status(`${f.label} takes a date as 2027-03-01.`); return; }
                change(() => {
                    if (r === t.lines.length) { if (!val) return; t.lines.push(blank()); }
                    t.lines[r].values = { ...t.lines[r].values, [name]: val };
                });
            },
            onClose: () => { picker = null; },
        });
    };
    /** "+": a new field on the Allocation type, named and typed here, saved at once. */
    const addField = (btn) => {
        document.querySelectorAll('.bd-alloc__newf').forEach((x) => x.remove());
        const box = document.createElement('form');
        box.className = 'bd-alloc__newf';
        const at = btn.getBoundingClientRect();
        box.style.left = `${Math.round(at.left)}px`;
        box.style.top = `${Math.round(at.bottom + 4)}px`;
        box.innerHTML = `
            <div class="bd-alloc__newf-title">New column</div>
            <label>Name <input name="label" required placeholder="e.g. Location" autocomplete="off"></label>
            <label>Type <select name="type">${COLUMN_TYPES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
            <label class="bd-alloc__newf-values" hidden>Values <input name="values" placeholder="comma-separated: onsite, remote"></label>
            <div class="td-dim bd-alloc__newf-note">A field on every allocation, as in Settings › Record types.</div>
            <div class="bd-alloc__newf-acts"><button type="button" class="ea-btn ea-btn--small" data-x="cancel">Cancel</button>
                <button type="submit" class="ea-btn ea-btn--small ea-btn--primary">Add column</button></div>`;
        document.body.append(box);
        const close = () => { box.remove(); document.removeEventListener('mousedown', outside, true); };
        const outside = (e) => { if (!box.contains(e.target)) close(); };
        document.addEventListener('mousedown', outside, true);
        box.querySelector('[name="type"]').addEventListener('change', (e) => { box.querySelector('.bd-alloc__newf-values').hidden = e.target.value !== 'choice'; });
        box.querySelector('[data-x="cancel"]').addEventListener('click', close);
        box.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
        box.addEventListener('submit', async (e) => {
            e.preventDefault();
            const label = box.querySelector('[name="label"]').value.trim();
            const type = box.querySelector('[name="type"]').value;
            const name = fieldName(label);
            if (!name) { status('Give the column a name.'); return; }
            const values = type === 'choice' ? box.querySelector('[name="values"]').value.split(',').map((x) => x.trim()).filter(Boolean) : [];
            if (type === 'choice' && !values.length) { status('A choice column needs its values.'); return; }
            const res = await fetch(apiUrl('/project/schema/field'), {
                method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify({ store: 'backlog', type: ALLOCATION, field: { name, label, type, ...(values.length ? { values } : {}) } }),
            });
            const j = await res.json().catch(() => null);
            if (!res.ok || !j?.ok) { status(`Not added: ${j?.error || `HTTP ${res.status}`}`); return; }
            if (j.numbering && CONFIG && typeof CONFIG === 'object') CONFIG.numbering = j.numbering;
            setSchema(j.schema);
            close();
            draw();
            status(`Column ${label} added: a field on every allocation.`);
        });
        box.querySelector('[name="label"]').focus();
    };
    el.addEventListener('keydown', (e) => {
        const td = e.target.closest?.('.bd-alloc__pick');
        if (!td || picker || !(e.key === 'Enter' || e.key === ' ' || e.key === 'F2' || ((td.dataset.who != null || td.dataset.fv != null) && e.key.length === 1 && !e.ctrlKey && !e.metaKey))) return;
        e.preventDefault();
        if (td.dataset.fv != null) {
            pickField(Number(td.dataset.fv), td.dataset.f);
            if (e.key.length === 1 && e.key !== ' ') { const i = td.querySelector('input'); if (i) { i.value = e.key; i.dispatchEvent(new Event('input')); } }
        } else if (td.dataset.who != null) {
            pickWho(Number(td.dataset.who));
            // A letter typed on the cell starts the search with it.
            if (e.key.length === 1 && e.key !== ' ') { const i = td.querySelector('input'); if (i) { i.value = e.key; i.dispatchEvent(new Event('input')); } }
        } else pickFirm(Number(td.dataset.firm));
    });

    el.addEventListener('click', async (e) => {
        const cell = e.target.closest('.bd-alloc__pick');
        if (cell && !picker && !e.target.closest('input')) {
            if (cell.dataset.fv != null) pickField(Number(cell.dataset.fv), cell.dataset.f);
            else if (cell.dataset.who != null) pickWho(Number(cell.dataset.who)); else pickFirm(Number(cell.dataset.firm));
            return;
        }
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.rm != null) {
            const r = Number(b.dataset.rm);
            change(() => { const [l] = t.lines.splice(r, 1); if (l?.id) removed.push(l.id); }, 'Line taken off: Save to remove its allocation.');
            return;
        }
        if (b.dataset.open) { open(Number(b.dataset.open)); return; }
        const act = b.dataset.t;
        if (act === 'confirmall') { change(() => t.lines.forEach((l) => { if (!l.locked) l.commitment = 'confirmed'; }), 'Every line confirmed.'); return; }
        if (act === 'tentativeall') { change(() => t.lines.forEach((l) => { if (!l.locked) l.commitment = 'tentative'; }), 'Every line tentative.'); return; }
        if (act === 'clear') { grid.clear(); return; }
        if (act === 'undo') { takeBack(); return; }
        if (act === 'more') { change(() => { extra++; }); return; }
        if (act === 'addfield') { addField(b); return; }
        if (act === 'discard') {
            t = tableOf(allocations); removed = []; extra = 0; undo.length = 0;
            draw();
            status('Discarded.');
            return;
        }
        if (act === 'save') {
            if (!grid.commit()) return;
            const nobody = t.lines.findIndex((l) => !l.locked && !l.assignee);
            if (nobody >= 0) { status(`Line ${nobody + 1} has nobody on it: pick a person, a role or a team.`); return; }
            b.disabled = true;
            try {
                const res = await fetch(apiUrl(`/backlog/${item.id}/allocations`), {
                    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
                    body: JSON.stringify(savePayload(t, removed)),
                });
                const j = await res.json().catch(() => null);
                if (!res.ok || !j?.ok) {
                    status(j?.conflict ? `Not saved: ${j.error}. Discard and enter it again.` : `Not saved: ${j?.error || `HTTP ${res.status}`}`);
                    el.querySelector('[data-t="save"]').disabled = false;
                    return;
                }
                try { window.dispatchEvent(new CustomEvent('bugdesk:saved', { detail: { store: 'backlog' } })); } catch { /* no window */ }
                status('Allocations saved.');
                grid.destroy();
                onSaved(j.item);
            } catch (err) {
                status(`Not saved: ${err?.message || err}`);
                el.querySelector('[data-t="save"]').disabled = false;
            }
        }
    });

    draw();
    return { el, dirty };
}
