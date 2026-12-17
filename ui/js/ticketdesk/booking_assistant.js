/**
 * ticketdesk/booking_assistant.js — Book effort (EPIC-0080, STORY-0088): one
 * person's bookings on every record at once, opened from the application menu.
 *
 * A line per record they can book on (the open ones assigned to them that take
 * a booking, and any that already hold one of theirs in the window), a column
 * per period: the days of a week, the months of a year, or five years. The
 * cells edit like a spreadsheet (./cell_grid.js, the grid of the allocation
 * table), and Save writes every changed cell in one request
 * (POST /api/backlog/bookings): each amount is SET in that person's booking
 * under the record, one is filed where there is none.
 *
 * Shorthands: Same as before copies the previous window into this one (last
 * week's bookings into this week); the corner square fills, Clear empties the
 * range; Add record books on one that is not on the list.
 */

import { esc, HUMAN_AUTHOR, assigneeChoices } from './data.js';
import { ITEMS, itemRef } from './backlog_data.js';
import { apiUrl, KIND } from './instance.js';
import { formatNumber } from './schema.js';
import { cellGrid } from './cell_grid.js';
import { assigneeText, currentPeriod, effortText, grainOf, nextPeriod, periodLabel, planning } from './planning.js';

const icon = (name) => `<span class="material-symbols-outlined">${name}</span>`;
const WIDTH = { day: 7, month: 12, year: 5 };

/** The window holding `p`: the week (Monday on) of a day, the year of a month,
 *  the five years from a year. Its first and every period, in order. */
export function windowOf(grain, p) {
    let first = p;
    if (grain === 'day') {
        const d = new Date(`${p}T00:00:00Z`);
        first = nextPeriod(p, -((d.getUTCDay() + 6) % 7));
    } else if (grain === 'month') first = `${p.slice(0, 4)}-01`;
    const out = [];
    for (let q = first; out.length < WIDTH[grain]; q = nextPeriod(q)) out.push(q);
    return out;
}

/** A window as a heading: "14 – 20 Dec 2026", "2027", "2027 – 2031". */
export function windowLabel(grain, periods) {
    const a = periods[0], b = periods[periods.length - 1];
    if (grain === 'month') return a.slice(0, 4);
    if (grain === 'year') return `${a} – ${b}`;
    const fmt = (p, o) => new Date(`${p}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', ...o });
    return `${fmt(a, { day: 'numeric', month: 'short' })} – ${fmt(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

/**
 * @param {HTMLElement} host
 * @param {{ assignee?: string, grain?: string, at?: string }} props
 * @param {object} ctx  the window manager's context, to open a record
 */
export function mountBookingAssistant(host, props = {}, ctx = null) {
    let who = props.assignee || HUMAN_AUTHOR;
    let grain = ['day', 'month', 'year'].includes(props.grain) ? props.grain : 'day';
    let periods = windowOf(grain, props.at && grainOf(props.at) === grain ? props.at : currentPeriod(grain));
    let lines = [];              // [{ id, type, title, status, assigned, finished }]
    let cells = {};              // `${id}|${period}` → amount, as staged
    let saved = {};              // the same, as loaded
    let undo = [];
    let loading = true;
    let error = '';
    const status = (m) => { const s = page.querySelector('[data-slot="state"]'); if (s) s.textContent = m; };

    host.innerHTML = '<div class="td-page bd-book"></div>';
    const page = host.firstElementChild;

    const key = (id, p) => `${id}|${p}`;
    const changed = () => {
        const out = [];
        for (const k of new Set([...Object.keys(cells), ...Object.keys(saved)])) {
            if ((cells[k] || 0) !== (saved[k] || 0)) { const [id, period] = k.split('|'); out.push({ id: Number(id), period, amount: cells[k] || 0 }); }
        }
        return out;
    };
    const dirty = () => changed().length > 0;

    const change = (fn, msg = '') => {
        undo.push(JSON.stringify(cells));
        if (undo.length > 100) undo.shift();
        fn();
        draw();
        grid.focus();
        if (msg) status(msg);
    };
    const takeBack = () => { const last = undo.pop(); if (last) { cells = JSON.parse(last); draw(); grid.focus(); } };
    const grid = cellGrid(page, {
        size: () => ({ rows: lines.length, cols: periods.length }),
        get: (r, c) => cells[key(lines[r]?.id, periods[c])],
        set: (r, c, v) => { const k = key(lines[r].id, periods[c]); if (v == null) delete cells[k]; else cells[k] = v; },
        change, undo: takeBack, redraw: () => draw(), status,
    });

    const load = async () => {
        loading = true; error = '';
        draw();
        try {
            const q = new URLSearchParams({ assignee: who, grain, from: periods[0], to: periods[periods.length - 1] });
            const res = await fetch(apiUrl(`/backlog/bookings?${q}`), { headers: { accept: 'application/json' } });
            const j = await res.json();
            if (!res.ok || !j.ok) throw new Error(j?.error || `HTTP ${res.status}`);
            // Records added by hand stay on the list while they are looked at.
            const extra = lines.filter((l) => l.added && !j.items.some((i) => i.id === l.id));
            lines = [...j.items, ...extra];
            saved = Object.fromEntries(j.cells.map((c) => [key(c.id, c.period), c.amount]));
            cells = { ...saved };
            undo = [];
        } catch (err) { error = err?.message || String(err); }
        loading = false;
        draw();
    };

    /** Leave a window with unsaved cells only when the user says so. */
    const leave = () => !dirty() || confirm('Some bookings here are not saved. Drop them?');

    const draw = () => {
        const plan = planning();
        const people = assigneeChoices().filter((c) => c.value);
        const today = currentPeriod(grain);
        const lineTotal = (l) => periods.reduce((s, p) => s + (Number(cells[key(l.id, p)]) || 0), 0);
        const colTotal = (p) => lines.reduce((s, l) => s + (Number(cells[key(l.id, p)]) || 0), 0);
        // More than a day's worth in a day is worth a second look.
        const full = grain === 'day' ? (plan.unit === 'hour' ? Number(plan.hoursPerDay) || 8 : 1) : Infinity;
        const n = changed().length;
        page.innerHTML = `
        <div class="td-page__bar bd-book__bar">
            <span class="td-page__title">${icon('more_time')} Book effort</span>
            <label class="bd-alloc__opt"><span class="td-dim">for</span><select data-b="who">${people.map((c) =>
                `<option value="${esc(c.value)}"${c.value === who ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label>
            <label class="bd-alloc__opt"><span class="td-dim">by</span><select data-b="grain">
                ${[['day', 'Day (a week)'], ['month', 'Month (a year)'], ['year', 'Year (five)']].map(([g, l]) =>
                    `<option value="${g}"${g === grain ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
            <span class="bd-book__nav">
                <button type="button" class="ea-btn ea-btn--small" data-b="prev" title="The ${grain === 'day' ? 'week' : 'period'} before">${icon('chevron_left')}</button>
                <b>${esc(windowLabel(grain, periods))}</b>
                <button type="button" class="ea-btn ea-btn--small" data-b="next" title="The ${grain === 'day' ? 'week' : 'period'} after">${icon('chevron_right')}</button>
                <button type="button" class="ea-btn ea-btn--small" data-b="today"${periods.includes(today) ? ' disabled' : ''}>Today</button>
            </span>
        </div>
        <div class="bd-alloc__bar">
            <button type="button" class="ea-btn ea-btn--small" data-b="same" title="Copy what was booked in the ${grain === 'day' ? 'week' : 'window'} before into this one, where a cell is empty">${icon('content_copy')} Same as before</button>
            <button type="button" class="ea-btn ea-btn--small" data-b="clear"${lines.length ? '' : ' disabled'} title="Delete">${icon('backspace')} Clear</button>
            <button type="button" class="ea-btn ea-btn--small" data-b="undo"${undo.length ? '' : ' disabled'} title="Ctrl+Z">${icon('undo')}</button>
            <span class="bd-alloc__sep"></span>
            <input class="ea-tin bd-book__add" data-b="addref" placeholder="Book on another: 12 or STORY-12">
            <button type="button" class="ea-btn ea-btn--small" data-b="add">${icon('add')} Add</button>
            <span class="td-spacer"></span>
            <span class="td-dim" data-slot="state">${n ? `${n} cell${n === 1 ? '' : 's'} not saved` : ''}</span>
            <button type="button" class="ea-btn ea-btn--small" data-b="discard"${n ? '' : ' disabled'}>Discard</button>
            <button type="button" class="ea-btn ea-btn--small ea-btn--primary" data-b="save"${n ? '' : ' disabled'}>${icon('save')} Save</button>
        </div>
        ${error ? `<div class="td-error">${esc(error)}</div>` : ''}
        ${loading ? '<div class="td-dim">Loading…</div>' : lines.length ? `<div class="bd-alloc__wrap">
        <table class="bd-grid bd-alloc__grid bd-book__grid" tabindex="0" aria-label="Bookings of ${esc(assigneeText(who))}">
            <thead><tr><th class="bd-book__rec">Record</th>
                ${periods.map((p) => `<th class="bd-alloc__ph${p === today ? ' is-today' : ''}">${esc(periodLabel(p))}</th>`).join('')}
                <th class="bd-alloc__num">Total</th></tr></thead>
            <tbody>${lines.map((l, r) => `<tr class="${l.finished ? 'is-done' : ''}">
                <td class="bd-book__rec"><button type="button" class="bd-book__open" data-open="${l.id}" title="${esc(l.title)}">
                    <span class="td-mono">${esc(itemRef(l))}</span> ${esc(l.title)}</button>
                    ${l.assigned ? '' : `<span class="td-dim" title="Not assigned to ${esc(assigneeText(who))}">${l.added ? '(added)' : '(booked)'}</span>`}</td>
                ${periods.map((p, c) => { const v = cells[key(l.id, p)]; const was = (saved[key(l.id, p)] || 0) !== (v || 0);
                    return `<td class="${grid.cellClass(r, c)}${was ? ' is-changed' : ''}${p === today ? ' is-today' : ''}" data-r="${r}" data-c="${c}">${v ? esc(formatNumber(v)) : ''}</td>`; }).join('')}
                <td class="bd-alloc__num"><b>${lineTotal(l) ? esc(effortText(lineTotal(l))) : ''}</b></td></tr>`).join('')}</tbody>
            <tfoot><tr><td class="td-dim">All</td>
                ${periods.map((p) => { const s = colTotal(p); return `<td class="bd-alloc__ct${s > full ? ' is-over' : ''}"${s > full ? ' title="More than a day\'s worth"' : ''}>${s ? esc(formatNumber(s)) : ''}</td>`; }).join('')}
                <td class="bd-alloc__num"><b>${esc(effortText(lines.reduce((s, l) => s + lineTotal(l), 0)))}</b></td></tr></tfoot>
        </table></div>
        <div class="td-dim bd-alloc__hint">Click a cell and type; Enter, Tab and the arrows move. Shift selects a range; drag its corner square to fill in any direction (a step like 2, 4 continues). Delete clears, Ctrl+V pastes from a spreadsheet. ${plan.unit === 'hour' ? 'Hours' : 'Days'} per ${esc(grain)}.</div>`
        : `<div class="td-dim bd-alloc__empty">Nothing assigned to ${esc(assigneeText(who))} takes a booking, and nothing is booked in this window. Add a record by its number to book on it.</div>`}`;
        grid.drawn();
    };

    const shift = (dir) => {
        if (!leave()) return;
        const step = dir * periods.length;
        periods = windowOf(grain, nextPeriod(periods[0], step));
        load();
    };

    page.addEventListener('change', (e) => {
        const b = e.target.dataset?.b;
        if (b === 'who') {
            if (!leave()) { e.target.value = who; return; }
            who = e.target.value; lines = []; load();
        }
        if (b === 'grain') {
            if (!leave()) { e.target.value = grain; return; }
            grain = e.target.value;
            periods = windowOf(grain, currentPeriod(grain));
            load();
        }
    });
    page.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target.dataset?.b === 'addref') { e.preventDefault(); addRecord(); }
    });

    const addRecord = () => {
        const input = page.querySelector('[data-b="addref"]');
        const raw = String(input?.value || '').trim();
        const m = raw.match(/(\d+)\s*$/);
        const rec = m ? ITEMS.find((i) => Number(i.id) === Number(m[1])) : null;
        if (!rec) { status(`No record ${raw || 'given'}.`); return; }
        if (lines.some((l) => l.id === Number(rec.id))) { status(`${itemRef(rec)} is on the list already.`); return; }
        lines.push({ id: Number(rec.id), type: rec.type, title: rec.title, status: rec.status, assigned: false, finished: false, added: true });
        draw();
        grid.select(lines.length - 1, 0);
        grid.focus();
    };

    page.addEventListener('click', async (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        if (btn.dataset.open) {
            ctx?.wm?.openInTabFromContext?.(ctx, KIND.item, { id: btn.dataset.open, label: `#${btn.dataset.open}` });
            return;
        }
        const b = btn.dataset.b;
        if (b === 'prev') shift(-1);
        else if (b === 'next') shift(1);
        else if (b === 'today') { if (leave()) { periods = windowOf(grain, currentPeriod(grain)); load(); } }
        else if (b === 'clear') grid.clear();
        else if (b === 'undo') takeBack();
        else if (b === 'add') addRecord();
        else if (b === 'discard') { cells = { ...saved }; undo = []; draw(); status('Discarded.'); }
        else if (b === 'same') {
            try {
                const before = windowOf(grain, nextPeriod(periods[0], -periods.length));
                const q = new URLSearchParams({ assignee: who, grain, from: before[0], to: before[before.length - 1] });
                const j = await (await fetch(apiUrl(`/backlog/bookings?${q}`), { headers: { accept: 'application/json' } })).json();
                if (!j.ok) throw new Error(j.error);
                let n = 0;
                change(() => {
                    for (const c of j.cells) {
                        const p = periods[before.indexOf(c.period)];
                        if (!p) continue;
                        if (!lines.some((l) => l.id === c.id)) {
                            const it = j.items.find((i) => i.id === c.id);
                            if (!it) continue;
                            lines.push({ ...it, added: true });
                        }
                        if (cells[key(c.id, p)]) continue;
                        cells[key(c.id, p)] = c.amount;
                        n++;
                    }
                });
                status(n ? `${n} cell${n === 1 ? '' : 's'} copied from before; Save to book them.` : 'Nothing booked before to copy, or every cell here has a value.');
            } catch (err) { status(`Could not read the window before: ${err?.message || err}`); }
        } else if (b === 'save') {
            if (!grid.commit()) return;
            const list = changed();
            if (!list.length) return;
            btn.disabled = true;
            try {
                const res = await fetch(apiUrl('/backlog/bookings'), {
                    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
                    body: JSON.stringify({ assignee: who, grain, cells: list }),
                });
                const j = await res.json().catch(() => null);
                if (!res.ok || !j?.ok) throw new Error(j?.error || `HTTP ${res.status}`);
                try { window.dispatchEvent(new CustomEvent('bugdesk:saved', { detail: { store: 'backlog', from: 'bookings' } })); } catch { /* no window */ }
                await load();
                status(`Booked: ${list.length} cell${list.length === 1 ? '' : 's'} saved.`);
            } catch (err) {
                status(`Not saved: ${err?.message || err}`);
                btn.disabled = false;
            }
        }
    });

    // Somebody else's booking (Log effort on a record) shows here too, unless
    // this page has cells of its own waiting.
    const onSaved = (e) => { if (e?.detail?.from !== 'bookings' && !dirty()) load(); };
    window.addEventListener('bugdesk:saved', onSaved);
    load();
    return {
        title: 'Book effort',
        destroy() { window.removeEventListener('bugdesk:saved', onSaved); grid.destroy(); },
    };
}
