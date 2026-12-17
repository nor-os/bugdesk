/**
 * ticketdesk/planning.js — allocations, effort and cost on a record's page
 * (EPIC-0080).
 *
 * An ALLOCATION says who works on an epic, story or task and how much, period
 * by period: by day, by month or by year, chosen once with the first period. A
 * BOOKING is the same for what was actually spent, written by Log effort so
 * nobody has to open a child record to report a day's work. Both are records
 * with no lifecycle of their own (STORY-0083), under the record they plan; the
 * parent's Effort, Cost, Actual and Remaining are calculated fields
 * (STORY-0081), worked out by the bridge and rolled up the tree.
 *
 * What this module draws:
 *   - `mountAllocations`: on a record that takes allocations, its plan — the
 *     allocation table (./effort_table.js: one grain and first period for the
 *     table, a line per person, edited like a spreadsheet), what was logged,
 *     Log effort and Export CSV.
 *   - `mountEffortList`: on an allocation's or booking's own page, its periods
 *     as a list, like acceptance criteria.
 *
 * Periods are written as the record files them (`## Effort`, `- 2027-01: 5`)
 * through POST /api/backlog/{id}/effort, the whole list at once, guarded by the
 * record's `updated` so a grid opened before somebody else's save never saves
 * over it.
 */

import { esc, HUMAN_AUTHOR, assigneeChoices } from './data.js';
import { CONFIG, apiUrl } from './instance.js';
import { typeInfo, formatNumber } from './schema.js';
import { mountAllocationTable } from './effort_table.js';

const icon = (name) => `<span class="material-symbols-outlined">${name}</span>`;

/* ── the project's planning settings ─────────────────────────────── */

let PLAN = CONFIG?.planning ? { enabled: true, ...CONFIG.planning } : { enabled: false, currency: '', unit: 'day', hoursPerDay: 8 };

/** After Settings › Planning saved. */
export function setPlanning(next) {
    PLAN = { enabled: true, unit: 'day', hoursPerDay: 8, ...next };
    if (CONFIG && typeof CONFIG === 'object') CONFIG.planning = { currency: PLAN.currency, unit: PLAN.unit, hoursPerDay: PLAN.hoursPerDay };
}
export const planning = () => PLAN;

export const ALLOCATION = 'allocation';
export const BOOKING = 'booking';

/** May a record of `type` hold allocations? Only where planning is on and the
 *  Allocation type lists it as a parent. */
export function takesAllocations(type) {
    const a = typeInfo('backlog', ALLOCATION);
    return !!(PLAN.enabled && a && !a.retired && (a.parents || []).includes(type)
        && (typeInfo('backlog', type)?.children == null || typeInfo('backlog', type).children.includes(ALLOCATION)));
}

/** Is `type` one of the plan's own records (an allocation, a booking)? */
export const isPlanRecord = (type) => type === ALLOCATION || type === BOOKING;

/** An amount of effort, with its unit. */
export const effortText = (n) => (n === '' || n == null || !Number.isFinite(Number(n)) ? '' :
    `${formatNumber(Number(n))} ${PLAN.unit === 'hour' ? 'h' : 'd'}`);

/** An amount of money, in the project's currency. */
export function moneyText(n) {
    if (n === '' || n == null || !Number.isFinite(Number(n))) return '';
    try {
        return Number(n).toLocaleString(undefined, { style: 'currency', currency: PLAN.currency || 'EUR', maximumFractionDigits: 0 });
    } catch { return `${formatNumber(Number(n))} ${PLAN.currency}`; }
}

/* ── roles and teams as assignees (STORY-0085) ───────────────────── */

/** `role:` and `team:` assignees, for a picker: they stand in for a person. */
export function placeholderChoices() {
    const t = CONFIG?.team || {};
    return [
        ...(t.roles || []).map((r) => ({ value: `role:${r.name}`, label: `Role: ${r.label || r.name}`, icon: 'badge' })),
        ...(t.teams || []).map((r) => ({ value: `team:${r.name}`, label: `Team: ${r.label || r.name}`, icon: 'groups' })),
    ];
}

/** Every assignee choice: people, then roles and teams. */
export const planAssigneeChoices = () => [...assigneeChoices(), ...placeholderChoices()];

/** An assignee as a page shows it: a role or team by its label. */
export function assigneeText(v) {
    const s = String(v || '');
    const hit = placeholderChoices().find((c) => c.value === s);
    return hit ? hit.label : s;
}

/* ── periods ──────────────────────────────────────────────────────── */

export const GRAINS = [['day', 'Day'], ['month', 'Month'], ['year', 'Year']];

/** The grain a period is written in, or null. */
export function grainOf(p) {
    const s = String(p || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return 'day';
    if (/^\d{4}-\d{2}$/.test(s)) return 'month';
    if (/^\d{4}$/.test(s)) return 'year';
    return null;
}

/** The period `n` steps after `p`, in its own grain. Days skip nothing: a
 *  weekend is a period like any other, and stays empty. */
export function nextPeriod(p, n = 1) {
    const g = grainOf(p);
    if (g === 'year') return String(Number(p) + n);
    if (g === 'month') {
        const [y, m] = p.split('-').map(Number);
        const t = y * 12 + (m - 1) + n;
        return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
    }
    if (g === 'day') {
        const d = new Date(`${p}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + n);
        return d.toISOString().slice(0, 10);
    }
    return p;
}

/** The period of `grain` that holds today. */
export function currentPeriod(grain, now = new Date()) {
    const iso = now.toISOString().slice(0, 10);
    return grain === 'year' ? iso.slice(0, 4) : grain === 'month' ? iso.slice(0, 7) : iso;
}

/** A period as a column heading: "Jan 2027", "Mon 5 Jan", "2027". */
export function periodLabel(p) {
    const g = grainOf(p);
    if (g === 'month') return new Date(`${p}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
    if (g === 'day') return new Date(`${p}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    return String(p || '');
}

/** The calendar control that picks a first period of `grain`. */
export function periodInput(grain, value, attrs = '') {
    if (grain === 'month') return `<input type="month" ${attrs} value="${esc(value || '')}">`;
    if (grain === 'year') return `<input type="number" min="1900" max="2999" step="1" ${attrs} value="${esc(value || '')}">`;
    return `<input type="date" ${attrs} value="${esc(value || '')}">`;
}

/* ── talking to the bridge ────────────────────────────────────────── */

async function post(path, body) {
    const res = await fetch(apiUrl(path), {
        method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) {
        const err = new Error(j?.error || `HTTP ${res.status}`);
        err.conflict = !!j?.conflict;
        throw err;
    }
    try { window.dispatchEvent(new CustomEvent('bugdesk:saved', { detail: { store: 'backlog' } })); } catch { /* no window */ }
    return j;
}

/** Replace a record's periods. Resolves to the record as saved. */
export const saveEffort = async (id, rows, expectUpdated = '') =>
    (await post(`/backlog/${id}/effort`, { rows, ...(expectUpdated ? { expectUpdated } : {}) })).item;

/** Log effort on a record (STORY-0088). Resolves to the record logged ON. */
export const logEffort = async (id, { assignee, period, amount }) =>
    (await post(`/backlog/${id}/log-effort`, { assignee, period, amount })).item;

/** The CSV of a record's subtree, or of the whole backlog (STORY-0090). */
export const effortCsvUrl = (root = 0) => apiUrl(`/backlog/effort.csv${root ? `?root=${root}` : ''}`);

/* ── an allocation's or booking's own page: its effort as a list ─── */

/**
 * The effort of one allocation or booking, as a list like acceptance criteria:
 * a line per period, its amount typed in place, × takes it off, and a line at
 * the foot adds one. Every change is saved at once, guarded by `updated`.
 * The grain is the record's: for an allocation the table on its parent picks it.
 * @param {HTMLElement} slot
 * @param {{ item: object, onSaved: (item: object) => void, status?: (m: string) => void }} o
 */
export function mountEffortList(slot, { item, onSaved, status = () => {} }) {
    const rows = [...(item.rows || [])].sort((a, b) => (a.period < b.period ? -1 : 1));
    const grain = String(item.fields?.grain || grainOf(rows[0]?.period) || 'month');
    const next = rows.length ? nextPeriod(rows[rows.length - 1].period) : (grainOf(item.fields?.start) === grain ? item.fields.start : currentPeriod(grain));
    const total = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const booking = item.type === BOOKING;
    slot.innerHTML = `
        <div class="td-dim bd-effort__head">By ${esc(grain)}${item.assignee ? ` · ${esc(assigneeText(item.assignee))}` : ''}${booking ? ' · logged' : (item.fields?.commitment ? ` · ${esc(item.fields.commitment)}` : '')}
            ${booking ? '' : `<span class="bd-effort__note">The grain and the first ${esc(grain)} are the table's, on the record above.</span>`}</div>
        ${rows.length ? `<ul class="bd-crit-list bd-effort">${rows.map((r, i) => `<li class="bd-crit-row bd-effort__row">
            <span class="bd-effort__period">${esc(periodLabel(r.period))}</span>
            <input type="text" inputmode="decimal" class="ea-tin bd-effort__amount" data-eff-amount="${i}" value="${esc(formatNumber(Number(r.amount)))}" aria-label="${esc(periodLabel(r.period))}">
            <span class="td-dim">${PLAN.unit === 'hour' ? 'h' : 'd'}</span>
            <button type="button" class="bd-crit-row__rm" data-eff-remove="${i}" title="Take this period off">${icon('close')}</button>
        </li>`).join('')}</ul>` : '<div class="td-dim bd-crit-empty">No effort entered yet.</div>'}
        <div class="bd-crit-add bd-effort__add">
            ${icon('add')}
            ${periodInput(grain, next, 'class="ea-tin" data-eff-period')}
            <input type="text" inputmode="decimal" class="ea-tin bd-effort__amount" data-eff-new placeholder="${PLAN.unit === 'hour' ? 'hours' : 'days'}">
            <button type="button" class="ea-btn ea-btn--small" data-eff-add>Add</button>
        </div>
        <div class="bd-acceptance__foot"><span class="td-dim">Total <b>${esc(effortText(total))}</b></span></div>`;

    const amount = (s) => {
        const t = String(s ?? '').trim().replace(/\s/g, '');
        const n = Number(/^-?\d+,\d+$/.test(t) ? t.replace(',', '.') : t);
        return t === '' ? 0 : n;
    };
    const write = async (next, msg) => {
        try {
            const saved = await saveEffort(item.id, next, item.updated);
            status(msg);
            onSaved(saved);
        } catch (err) {
            status(err.conflict ? 'Somebody else saved this record meanwhile: reload it and enter the effort again.' : `Not saved: ${err.message}`);
        }
    };
    const add = () => {
        let period = String(slot.querySelector('[data-eff-period]')?.value || '').trim();
        if (grain === 'year') period = period.slice(0, 4);
        const n = amount(slot.querySelector('[data-eff-new]')?.value);
        if (grainOf(period) !== grain) { status(`Pick the ${grain}.`); return; }
        if (!Number.isFinite(n) || n <= 0) { status('Enter how much, more than nothing.'); return; }
        const have = rows.find((r) => r.period === period);
        const next = have ? rows.map((r) => (r.period === period ? { period, amount: Number(r.amount) + n } : r)) : [...rows, { period, amount: n }];
        write(next, have ? `Added to ${periodLabel(period)}.` : `${periodLabel(period)} added.`);
    };
    slot.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.effRemove != null) { const i = Number(b.dataset.effRemove); write(rows.filter((_, k) => k !== i), `${periodLabel(rows[i].period)} taken off.`); }
        if (b.dataset.effAdd != null) add();
    };
    slot.onchange = (e) => {
        const i = e.target.dataset?.effAmount;
        if (i == null) return;
        const n = amount(e.target.value);
        if (!Number.isFinite(n) || n < 0) { status(`"${e.target.value}" is not an amount.`); return; }
        write(rows.map((r, k) => (k === Number(i) ? { period: r.period, amount: n } : r)).filter((r) => r.amount), 'Effort saved.');
    };
    slot.onkeydown = (e) => {
        if (e.key === 'Enter' && e.target.matches('[data-eff-new], [data-eff-period]')) { e.preventDefault(); add(); }
        if (e.key === 'Enter' && e.target.dataset?.effAmount != null) { e.preventDefault(); e.target.blur(); }
    };
}

/* ── the plan on a record that takes allocations ──────────────────── */

/**
 * The Allocations section of an epic, story or task: the totals, the
 * allocation table (./effort_table.js), what was logged, Log effort and CSV.
 * @param {HTMLElement} slot  the section's body
 * @param {object} o
 * @param {object} o.item          the record, as the bridge sends it (childItems with fields and rows)
 * @param {(item: object|null) => void} o.onChanged  after any write: the record as saved, or null to re-read it
 * @param {(msg: string) => void} [o.status]
 * @param {(id: number) => void} [o.open]  open a plan record's own page
 */
export function mountAllocations(slot, { item, onChanged, status = () => {}, open = () => {} }) {
    let logging = false;
    let table = null;
    const bookings = () => (item.childItems || []).filter((c) => c.type === BOOKING);

    const totals = () => {
        const f = item.fields || {};
        const cell = (label, v, money = false) => (v === undefined || v === '' ? '' :
            `<span class="bd-plan__tot"><span class="td-dim">${esc(label)}</span> <b>${esc(money ? moneyText(v) : effortText(v))}</b></span>`);
        return [cell('Effort', f.effort), cell('Cost', f.cost, true), cell('Actual', f.actual), cell('Actual cost', f.actual_cost, true),
            cell('Remaining', f.remaining)].join('');
    };

    const bookingRow = (c) => {
        const sum = (c.rows || []).reduce((s, r) => s + (Number(r.amount) || 0), 0);
        return `<div class="bd-plan__row bd-plan__row--booking">
            <span class="bd-plan__kind" title="Actual: logged effort">${icon('history')}</span>
            <span class="bd-plan__who">${esc(assigneeText(c.assignee) || 'Nobody')}</span>
            <span class="td-dim">${esc(c.fields?.grain ? `by ${c.fields.grain}` : '')}</span>
            <span class="bd-plan__num">${esc(effortText(sum))}</span>
            <span class="bd-plan__num">${esc(moneyText(c.fields?.actual_cost))}</span>
            <button type="button" class="bd-schema__rm" data-goto-plan="${c.id}" title="Open it">${icon('open_in_new')}</button>
        </div>`;
    };

    const logForm = () => `<div class="bd-plan__form" data-form="log">
        <label><span>Who</span><select data-k="assignee">${assigneeChoices().filter((c) => c.value).map((c) =>
            `<option value="${esc(c.value)}"${c.value === HUMAN_AUTHOR ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label>
        <label><span>Booked by</span><select data-k="grain">${GRAINS.map(([g, l]) => `<option value="${g}"${g === 'day' ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        <label><span>When</span><span data-slot="first">${periodInput('day', currentPeriod('day'), 'data-k="period"')}</span></label>
        <label><span>How much (${PLAN.unit === 'hour' ? 'hours' : 'days'})</span><input type="number" min="0" step="any" data-k="amount" value="1"></label>
        <span class="bd-plan__formact"><button type="button" class="ea-btn ea-btn--primary" data-plan="log">${icon('history')} Log</button>
            <button type="button" class="ea-btn" data-plan="cancel">Cancel</button></span>
        <span class="td-dim bd-plan__formhint">Added to that person's booking under this ${esc((typeInfo('backlog', item.type)?.label || 'record').toLowerCase())}; one is filed the first time.</span>
    </div>`;

    const draw = () => {
        const books = bookings();
        slot.innerHTML = `
            <div class="bd-plan__tots">${totals() || '<span class="td-dim">No effort planned yet.</span>'}</div>
            <div data-slot="alloctable"></div>
            ${books.length ? `<div class="bd-plan__sub td-dim">Logged</div><div class="bd-plan__rows">${books.map(bookingRow).join('')}</div>` : ''}
            ${logging ? logForm() : ''}
            <div class="bd-plan__acts">
                <button type="button" class="ea-btn ea-btn--small" data-plan="logopen"${logging ? ' disabled' : ''}>${icon('history')} Log effort</button>
                <a class="ea-btn ea-btn--small" href="${esc(effortCsvUrl(item.id))}" download title="Every period of every allocation and booking under this, as CSV">${icon('download')} CSV</a>
            </div>`;
        table = mountAllocationTable(slot.querySelector('[data-slot="alloctable"]'), { item, status, open, onSaved: (saved) => onChanged(saved) });
    };

    const val = (k) => slot.querySelector(`[data-form="log"] [data-k="${k}"]`)?.value?.trim() ?? '';

    slot.addEventListener('change', (e) => {
        // When's calendar follows the grain picked.
        if (e.target.dataset?.k !== 'grain' || !e.target.closest('[data-form="log"]')) return;
        const g = e.target.value;
        e.target.closest('[data-form]').querySelector('[data-slot="first"]').innerHTML = periodInput(g, currentPeriod(g), 'data-k="period"');
    });

    slot.addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (!b || b.closest('.bd-alloc')) return;
        if (b.dataset.gotoPlan) { open(Number(b.dataset.gotoPlan)); return; }
        const act = b.dataset.plan;
        if (act === 'logopen' || act === 'cancel') {
            if (table?.dirty() && !confirm('The allocation table has changes that are not saved. Drop them?')) return;
            logging = act === 'logopen';
            draw();
            return;
        }
        if (act !== 'log') return;
        try {
            const grain = val('grain');
            let period = val('period');
            if (grain === 'year') period = String(period).slice(0, 4);
            const amount = Number(val('amount'));
            if (!grainOf(period)) { status('Pick when.'); return; }
            if (!(amount > 0)) { status('Log more than nothing.'); return; }
            b.disabled = true;
            const saved = await logEffort(item.id, { assignee: val('assignee'), period, amount });
            logging = false;
            status(`Logged ${effortText(amount)} for ${periodLabel(period)}.`);
            onChanged(saved);
        } catch (err) {
            status(`Not logged: ${err.message}`);
            b.disabled = false;
        }
    });

    draw();
    return { dirty: () => !!table?.dirty() };
}
