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
 *   - `mountAllocations`: on a record that takes allocations, its plan — each
 *     allocation and booking as a row, unfolding to its period grid — with Add
 *     allocation, Log effort and Export CSV.
 *   - `mountEffortGrid`: on an allocation's or booking's own page, its periods.
 *
 * Periods are written as the record files them (`## Effort`, `- 2027-01: 5`)
 * through POST /api/backlog/{id}/effort, the whole list at once, guarded by the
 * record's `updated` so a grid opened before somebody else's save never saves
 * over it.
 */

import { esc, HUMAN_AUTHOR, assigneeChoices } from './data.js';
import { CONFIG, apiUrl } from './instance.js';
import { typeInfo, formatNumber } from './schema.js';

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

/** The periods a grid shows: from the first row (or `start`) to the last, at
 *  least `min` of them, so there is always room to type into the next one. */
export function gridPeriods(rows, start, min = 6) {
    const have = (rows || []).map((r) => r.period).filter(grainOf).sort();
    let first = have[0] || start;
    if (start && grainOf(start) && start < first) first = start;
    if (!first) return [];
    const last = have[have.length - 1] || first;
    const out = [];
    for (let p = first; out.length < 400 && (p <= last || out.length < min); p = nextPeriod(p)) out.push(p);
    return out;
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

/* ── the period grid ──────────────────────────────────────────────── */

/**
 * The periods of one allocation or booking, as one row of inputs. Typing marks
 * it changed; Save sends the whole list. Returns `{ el, dirty, rows }`.
 */
function periodGrid(rec, { start = '', onDirty = () => {} } = {}) {
    const grain = String(rec.fields?.grain || grainOf(start) || 'month');
    const first = rec.fields?.start || start || currentPeriod(grain);
    let rows = (rec.rows || []).map((r) => ({ period: r.period, amount: r.amount }));
    let periods = gridPeriods(rows, grainOf(first) === grain ? first : '', grain === 'day' ? 10 : 6);
    if (!periods.length) periods = gridPeriods([], currentPeriod(grain), 6);
    const before = JSON.stringify(rows);

    const el = document.createElement('div');
    el.className = 'bd-plan__gridwrap';
    const draw = () => {
        const by = new Map(rows.map((r) => [r.period, r.amount]));
        const total = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
        el.innerHTML = `<div class="bd-plan__periods" style="--cols:${periods.length + 2}">
                <button type="button" class="bd-plan__shift" data-shift="-1" title="An earlier ${grain}">${icon('chevron_left')}</button>
                ${periods.map((p) => `<span class="bd-plan__ph">${esc(periodLabel(p))}</span>`).join('')}
                <button type="button" class="bd-plan__shift" data-shift="1" title="A later ${grain}">${icon('chevron_right')}</button>
                <span></span>
                ${periods.map((p) => `<input type="number" min="0" step="any" class="bd-plan__cell" data-period="${p}"
                    value="${by.has(p) ? esc(String(by.get(p))) : ''}" aria-label="${esc(periodLabel(p))}">`).join('')}
                <span class="bd-plan__total">${esc(effortText(total))}</span>
            </div>`;
    };
    el.addEventListener('input', (e) => {
        const p = e.target.dataset?.period;
        if (!p) return;
        const v = e.target.value.trim();
        rows = rows.filter((r) => r.period !== p);
        if (v !== '' && Number(v) !== 0) rows.push({ period: p, amount: Number(v) });
        rows.sort((a, b) => (a.period < b.period ? -1 : 1));
        const t = el.querySelector('.bd-plan__total');
        if (t) t.textContent = effortText(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0));
        onDirty();
    });
    el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-shift]');
        if (!b) return;
        // One more period on that side; the grid only grows, so nothing typed scrolls away.
        if (b.dataset.shift === '1') periods.push(nextPeriod(periods[periods.length - 1]));
        else periods.unshift(nextPeriod(periods[0], -1));
        draw();
    });
    draw();
    return { el, dirty: () => JSON.stringify(rows) !== before, rows: () => rows };
}

/* ── an allocation's or booking's own page ────────────────────────── */

/**
 * The period grid of a plan record, on its own page, with its own Save.
 * @param {HTMLElement} slot
 * @param {{ item: object, onSaved: (item: object) => void, status?: (msg: string) => void }} o
 */
export function mountEffortGrid(slot, { item, onSaved, status = () => {} }) {
    const grid = periodGrid(item, { onDirty: () => sync() });
    slot.innerHTML = `<div class="bd-plan__own">
        <div class="bd-plan__ownhead"><span class="td-dim">${esc(GRAINS.find(([g]) => g === (item.fields?.grain || 'month'))?.[1] || '')} by ${esc(String(item.fields?.grain || 'month'))}${item.assignee ? ` · ${esc(assigneeText(item.assignee))}` : ''}</span>
            <span class="bd-plan__ownact"><button type="button" class="ea-btn ea-btn--small ea-btn--primary" data-plan="save" disabled>${icon('save')} Save effort</button></span></div>
        </div>`;
    slot.querySelector('.bd-plan__own').append(grid.el);
    const btn = slot.querySelector('[data-plan="save"]');
    const sync = () => { btn.disabled = !grid.dirty(); };
    btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
            const saved = await saveEffort(item.id, grid.rows(), item.updated);
            status('Effort saved.');
            onSaved(saved);
        } catch (err) {
            status(err.conflict ? 'Somebody else saved this record meanwhile: reload it and enter the effort again.' : `Not saved: ${err.message}`);
            sync();
        }
    });
}

/* ── the plan on a record that takes allocations ──────────────────── */

/**
 * The Allocations section of an epic, story or task.
 * @param {HTMLElement} slot  the section's body
 * @param {object} o
 * @param {object} o.item          the record, as the bridge sends it (childItems with fields and rows)
 * @param {(item: object|null, unfold?: number) => void} o.onChanged  after any write: the record as saved,
 *        or null to re-read it; and the plan record to keep unfolded
 * @param {(msg: string) => void} [o.status]
 * @param {(id: number) => void} [o.open]  open a plan record's own page
 * @param {number} [o.unfold]  the plan record whose grid starts unfolded
 */
export function mountAllocations(slot, { item, onChanged, status = () => {}, open = () => {}, unfold = 0 }) {
    let openRow = Number(unfold) || 0;   // the plan record whose grid is unfolded
    let grid = null;
    let adding = false;
    let logging = false;
    const kids = () => (item.childItems || []).filter((c) => isPlanRecord(c.type));

    const totals = () => {
        const f = item.fields || {};
        const cell = (label, v, money = false) => (v === undefined || v === '' ? '' :
            `<span class="bd-plan__tot"><span class="td-dim">${esc(label)}</span> <b>${esc(money ? moneyText(v) : effortText(v))}</b></span>`);
        return [cell('Effort', f.effort), cell('Cost', f.cost, true), cell('Actual', f.actual), cell('Actual cost', f.actual_cost, true),
            cell('Remaining', f.remaining)].join('');
    };

    const row = (c) => {
        const booking = c.type === BOOKING;
        const sum = (c.rows || []).reduce((s, r) => s + (Number(r.amount) || 0), 0);
        const cost = booking ? c.fields?.actual_cost : c.fields?.cost;
        const firm = c.fields?.commitment;
        return `<div class="bd-plan__row${booking ? ' bd-plan__row--booking' : ''}${openRow === Number(c.id) ? ' is-open' : ''}" data-planrow="${c.id}">
            <button type="button" class="bd-plan__fold" data-fold="${c.id}" aria-expanded="${openRow === Number(c.id)}">${icon(openRow === Number(c.id) ? 'expand_more' : 'chevron_right')}</button>
            <span class="bd-plan__kind" title="${booking ? 'Actual: logged effort' : 'Planned'}">${icon(booking ? 'history' : 'event_available')}</span>
            <span class="bd-plan__who">${esc(assigneeText(c.assignee) || 'Nobody yet')}</span>
            <span class="td-dim">${booking ? 'actual' : esc(firm || '')}</span>
            <span class="td-dim">${esc(c.fields?.grain ? `by ${c.fields.grain}` : '')}</span>
            <span class="bd-plan__num">${esc(effortText(sum))}</span>
            <span class="bd-plan__num td-dim">${esc(c.fields?.rate ? `${moneyText(c.fields.rate)}/d` : '')}</span>
            <span class="bd-plan__num">${esc(moneyText(cost))}</span>
            <button type="button" class="bd-schema__rm" data-goto-plan="${c.id}" title="Open it">${icon('open_in_new')}</button>
        </div>${openRow === Number(c.id) ? '<div class="bd-plan__unfold" data-unfold></div>' : ''}`;
    };

    const addForm = () => `<div class="bd-plan__form" data-form="add">
        <label><span>Who</span><select data-k="assignee">${planAssigneeChoices().map((c) =>
            `<option value="${esc(c.value)}">${esc(c.label)}</option>`).join('')}</select></label>
        <label><span>Entered by</span><select data-k="grain">${GRAINS.map(([g, l]) => `<option value="${g}"${g === 'month' ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        <label><span>First period</span><span data-slot="first">${periodInput('month', currentPeriod('month'), 'data-k="start"')}</span></label>
        <label><span>Commitment</span><select data-k="commitment"><option value="tentative">tentative</option><option value="confirmed">confirmed</option></select></label>
        <span class="bd-plan__formact"><button type="button" class="ea-btn ea-btn--primary" data-plan="create">${icon('add')} Add</button>
            <button type="button" class="ea-btn" data-plan="cancel">Cancel</button></span>
        <span class="td-dim bd-plan__formhint">Chosen once: every period of this allocation is a day, a month or a year, from the first one on.</span>
    </div>`;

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
        const list = kids();
        slot.innerHTML = `
            <div class="bd-plan__tots">${totals() || '<span class="td-dim">No effort planned yet.</span>'}</div>
            ${list.length ? `<div class="bd-plan__rows">${list.map(row).join('')}</div>` : ''}
            ${adding ? addForm() : ''}${logging ? logForm() : ''}
            <div class="bd-plan__acts">
                <button type="button" class="ea-btn ea-btn--small" data-plan="add"${adding ? ' disabled' : ''}>${icon('add')} Add allocation</button>
                <button type="button" class="ea-btn ea-btn--small" data-plan="logopen"${logging ? ' disabled' : ''}>${icon('history')} Log effort</button>
                <a class="ea-btn ea-btn--small" href="${esc(effortCsvUrl(item.id))}" download title="Every period of every allocation and booking under this, as CSV">${icon('download')} CSV</a>
            </div>`;
        if (openRow) {
            const rec = list.find((c) => Number(c.id) === openRow);
            const host = slot.querySelector('[data-unfold]');
            if (rec && host) {
                grid = periodGrid(rec, { onDirty: () => { const b = host.querySelector('[data-plan="saverows"]'); if (b) b.disabled = !grid.dirty(); } });
                host.append(grid.el);
                host.insertAdjacentHTML('beforeend', `<div class="bd-plan__unfoldact">
                    <button type="button" class="ea-btn ea-btn--small ea-btn--primary" data-plan="saverows" disabled>${icon('save')} Save</button></div>`);
            }
        }
    };

    const val = (form, k) => slot.querySelector(`[data-form="${form}"] [data-k="${k}"]`)?.value?.trim() ?? '';

    slot.addEventListener('change', (e) => {
        // The first period's calendar follows the grain picked.
        if (e.target.dataset?.k !== 'grain') return;
        const form = e.target.closest('[data-form]');
        const g = e.target.value;
        const k = form.dataset.form === 'add' ? 'start' : 'period';
        form.querySelector('[data-slot="first"]').innerHTML = periodInput(g, currentPeriod(g), `data-k="${k}"`);
    });

    slot.addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.fold) {
            if (grid?.dirty() && !confirm('Leave this grid? What you typed in it is not saved.')) return;
            openRow = openRow === Number(b.dataset.fold) ? 0 : Number(b.dataset.fold);
            draw();
            return;
        }
        if (b.dataset.gotoPlan) { open(Number(b.dataset.gotoPlan)); return; }
        const act = b.dataset.plan;
        if (act === 'add') { adding = true; logging = false; draw(); return; }
        if (act === 'logopen') { logging = true; adding = false; draw(); return; }
        if (act === 'cancel') { adding = false; logging = false; draw(); return; }
        try {
            if (act === 'create') {
                const grain = val('add', 'grain');
                let start = val('add', 'start');
                if (grain === 'year') start = String(start).slice(0, 4);
                if (!grainOf(start) || grainOf(start) !== grain) { status(`Pick the first ${grain}.`); return; }
                const who = val('add', 'assignee');
                b.disabled = true;
                const { createItem } = await import('./backlog_data.js');
                const made = await createItem({
                    type: ALLOCATION, parent: item.id, title: `${assigneeText(who) || 'Someone'} on ${item.title}`,
                    assignee: who, fields: { grain, start, commitment: val('add', 'commitment') },
                });
                adding = false;
                status('Allocation added: enter its effort period by period.');
                onChanged(null, Number(made.id));
                return;
            }
            if (act === 'log') {
                const grain = val('log', 'grain');
                let period = val('log', 'period');
                if (grain === 'year') period = String(period).slice(0, 4);
                const amount = Number(val('log', 'amount'));
                if (!grainOf(period)) { status('Pick when.'); return; }
                if (!(amount > 0)) { status('Log more than nothing.'); return; }
                b.disabled = true;
                const saved = await logEffort(item.id, { assignee: val('log', 'assignee'), period, amount });
                logging = false;
                status(`Logged ${effortText(amount)} for ${periodLabel(period)}.`);
                onChanged(saved);
                return;
            }
            if (act === 'saverows' && grid) {
                const rec = kids().find((c) => Number(c.id) === openRow);
                b.disabled = true;
                await saveEffort(openRow, grid.rows(), rec?.updated || '');
                status('Effort saved.');
                grid = null;
                onChanged(null, openRow);
            }
        } catch (err) {
            status(err.conflict ? 'That record was saved somewhere else meanwhile: unfold it again for the new values.' : `Not saved: ${err.message}`);
            b.disabled = false;
        }
    });

    draw();
    return {
        dirty: () => !!grid?.dirty(),
    };
}
