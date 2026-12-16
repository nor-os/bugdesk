/**
 * ticketdesk/capacity.js — who is planned for how much, month by month
 * (STORY-0089).
 *
 * One row per assignee — people, then the roles and teams that stand in for
 * somebody not picked yet — and one column per month. A cell is the effort of
 * every allocation on them in that month, day and year rows spread over the
 * months they fall in, against their capacity (the team field `capacity`, read
 * at that month, as the cost reads a rate). Over capacity is marked; tentative
 * allocations can be left out, to see only what is confirmed. A click on a cell
 * lists the allocations behind it, each opening its record.
 *
 * Everything is read from the list the backlog already loaded (the summaries
 * carry each allocation's rows and fields): nothing is asked of the bridge but
 * the team's values, for capacities.
 */

import { esc } from './data.js';
import { ITEMS, itemRef, loadBacklog } from './backlog_data.js';
import { apiUrl, KIND } from './instance.js';
import { formatNumber } from './schema.js';
import { ALLOCATION, assigneeText, grainOf, nextPeriod, planning } from './planning.js';

const icon = (name) => `<span class="material-symbols-outlined">${name}</span>`;

/** The number of days of a month, `YYYY-MM`. */
const daysIn = (month) => {
    const [y, m] = month.split('-').map(Number);
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/**
 * An allocation's effort by month: a month row as itself, a day row in its
 * month, a year row spread evenly over its twelve months.
 * @returns {Map<string, number>}
 */
export function byMonth(rows) {
    const out = new Map();
    const add = (m, n) => out.set(m, (out.get(m) || 0) + n);
    for (const r of rows || []) {
        const n = Number(r.amount) || 0;
        const g = grainOf(r.period);
        if (g === 'month') add(r.period, n);
        else if (g === 'day') add(r.period.slice(0, 7), n);
        else if (g === 'year') for (let i = 1; i <= 12; i++) add(`${r.period}-${String(i).padStart(2, '0')}`, n / 12);
    }
    return out;
}

/** A member's value of a team field at a date: their own, else their first
 *  role's, else their first team's — as the bridge reads it (TeamDirectory). */
export function teamValueAt(team, assignee, field, date) {
    const pick = (vals) => {
        const v = vals?.[field];
        if (v == null || v === '') return null;
        if (!Array.isArray(v)) return v;
        const hit = v.find((e) => (!e.from || e.from <= date) && (!e.to || e.to >= date));
        return hit ? hit.value : null;
    };
    const [kind, ...rest] = String(assignee || '').split(':');
    const name = rest.join(':');
    if (kind === 'role' || kind === 'team') {
        const g = (kind === 'role' ? team.roles : team.teams).find((x) => x.name === name);
        return g ? pick(g.fields) : null;
    }
    const p = team.people.find((x) => x.name.toLowerCase() === String(assignee).toLowerCase());
    if (!p) return null;
    const own = pick(p.fields);
    if (own != null) return own;
    for (const r of p.roles || []) { const v = pick(team.roles.find((x) => x.name === r)?.fields); if (v != null) return v; }
    for (const t of p.teams || []) { const v = pick(team.teams.find((x) => x.name === t)?.fields); if (v != null) return v; }
    return null;
}

/** Capacity is in days a month; effort in hours is turned into days for it. */
const toDays = (n) => (planning().unit === 'hour' ? n / (Number(planning().hoursPerDay) || 8) : n);

export function mountCapacity(host, props, ctx) {
    let months = Number(props?.months) || 6;
    let first = props?.from || new Date().toISOString().slice(0, 7);
    let tentative = true;
    let team = { roles: [], teams: [], people: [] };
    let picked = null;      // { who, month } whose allocations are listed

    host.innerHTML = '<div class="td-page bd-cap"><div class="td-dim">Loading…</div></div>';
    const page = host.firstElementChild;

    const loadTeam = async () => {
        try {
            const res = await fetch(apiUrl('/project/team'), { headers: { accept: 'application/json' } });
            const j = await res.json();
            team = { roles: j.team?.roles || [], teams: j.team?.teams || [], people: j.collaborators || [] };
        } catch { /* capacities unknown: the grid still shows the effort */ }
    };

    const allocations = () => ITEMS.filter((i) => i.type === ALLOCATION
        && (tentative || String(i.fields?.commitment || '').toLowerCase() !== 'tentative'));

    const draw = () => {
        const cols = [];
        for (let m = first; cols.length < months; m = nextPeriod(m)) cols.push(m);
        // effort[who][month] and the allocations behind it.
        const grid = new Map();
        for (const a of allocations()) {
            const who = a.assignee || '';
            if (!grid.has(who)) grid.set(who, new Map());
            const row = grid.get(who);
            for (const [m, n] of byMonth(a.rows)) {
                if (!cols.includes(m)) continue;
                const cell = row.get(m) || { n: 0, items: [] };
                cell.n += n;
                cell.items.push({ a, n });
                row.set(m, cell);
            }
        }
        const people = team.people.map((p) => p.name);
        const others = [...grid.keys()].filter((w) => w && !people.some((p) => p.toLowerCase() === w.toLowerCase()));
        const whos = [...people, ...others.sort(), ...(grid.has('') ? [''] : [])];
        const cap = (who, m) => {
            const v = Number(teamValueAt(team, who, 'capacity', `${m}-01`));
            return Number.isFinite(v) && v > 0 ? v : null;
        };
        const cellHtml = (who, m) => {
            const c = grid.get(who)?.get(m);
            const n = c ? toDays(c.n) : 0;
            const limit = cap(who, m);
            const over = limit != null && n > limit + 1e-9;
            const share = limit ? Math.min(1, n / limit) : 0;
            const on = picked && picked.who === who && picked.month === m;
            return `<button type="button" class="bd-cap__cell${over ? ' is-over' : ''}${on ? ' is-on' : ''}${n ? '' : ' is-empty'}"
                        data-who="${esc(who)}" data-month="${m}" style="--fill:${share}"
                        title="${esc(`${assigneeText(who) || 'Nobody'} · ${m}: ${formatNumber(n)} d${limit != null ? ` of ${formatNumber(limit)} d` : ''}${over ? ' — over capacity' : ''}`)}">
                    ${n ? `<b>${esc(formatNumber(n))}</b>` : ''}${limit != null ? `<span class="td-dim">/${esc(formatNumber(limit))}</span>` : ''}
                </button>`;
        };
        const monthLabel = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' });
        const detail = () => {
            if (!picked) return '';
            const c = grid.get(picked.who)?.get(picked.month);
            if (!c) return '';
            return `<div class="bd-cap__detail"><div class="td-group__title">${esc(assigneeText(picked.who) || 'Nobody')} · ${esc(monthLabel(picked.month))}</div>
                ${c.items.map(({ a, n }) => {
                    const parent = ITEMS.find((i) => Number(i.id) === Number(a.parent));
                    return `<div class="bd-cap__drow">
                        <button type="button" class="bd-item__ref" data-open="${a.parent || a.id}">${esc(parent ? itemRef(parent) : itemRef(a))}</button>
                        <span>${esc(parent?.title || a.title)}</span>
                        <span class="td-dim">${esc(a.fields?.commitment || '')}</span>
                        <span class="bd-plan__num">${esc(formatNumber(toDays(n)))} d</span>
                    </div>`;
                }).join('')}</div>`;
        };
        page.innerHTML = `
            <div class="bd-cap__bar">
                <h2 class="bd-cap__h">${icon('event_available')} Capacity</h2>
                <button type="button" class="ea-btn ea-btn--small" data-shift="-1" title="Earlier">${icon('chevron_left')}</button>
                <input type="month" data-k="from" value="${esc(first)}" aria-label="First month">
                <button type="button" class="ea-btn ea-btn--small" data-shift="1" title="Later">${icon('chevron_right')}</button>
                <select data-k="months" aria-label="How many months">${[3, 6, 12, 18, 24].map((n) => `<option value="${n}"${n === months ? ' selected' : ''}>${n} months</option>`).join('')}</select>
                <label class="bd-cap__tent"><input type="checkbox" data-k="tentative"${tentative ? ' checked' : ''}> Count tentative allocations</label>
            </div>
            ${!planning().enabled ? '<div class="td-dim">Planning is off for this project: turn it on in Settings › Planning.</div>' : ''}
            <p class="td-dim bd-cap__hint">Planned effort in days per month, against each person's capacity (the team field <i>Capacity</i>, set in Settings › Team). Red is over capacity. Click a cell for the allocations behind it.</p>
            <div class="bd-cap__grid" style="--months:${cols.length}">
                <span class="bd-cap__corner"></span>
                ${cols.map((m) => `<span class="bd-cap__mh">${esc(monthLabel(m))}</span>`).join('')}
                ${whos.length ? whos.map((w) => `<span class="bd-cap__who">${icon(w.startsWith('role:') ? 'badge' : w.startsWith('team:') ? 'groups' : w ? 'person' : 'person_off')} ${esc(assigneeText(w) || 'Nobody yet')}</span>
                    ${cols.map((m) => cellHtml(w, m)).join('')}`).join('')
                    : `<span class="td-dim bd-cap__none">No allocations yet.</span>`}
            </div>
            ${detail()}`;
    };

    page.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.shift) { first = nextPeriod(first, Number(b.dataset.shift)); draw(); return; }
        if (b.dataset.month) {
            const next = { who: b.dataset.who, month: b.dataset.month };
            picked = picked && picked.who === next.who && picked.month === next.month ? null : next;
            draw();
            return;
        }
        if (b.dataset.open) ctx.wm?.openInTabFromContext?.(ctx, KIND.item, { id: String(b.dataset.open), label: `#${b.dataset.open}` });
    });
    page.addEventListener('change', (e) => {
        const k = e.target.dataset?.k;
        if (k === 'from' && /^\d{4}-\d{2}$/.test(e.target.value)) first = e.target.value;
        else if (k === 'months') months = Number(e.target.value) || 6;
        else if (k === 'tentative') tentative = e.target.checked;
        else return;
        picked = null;
        draw();
    });

    const reload = async () => { await Promise.all([loadBacklog().catch(() => null), loadTeam()]); draw(); };
    const onSaved = () => reload();
    window.addEventListener('bugdesk:saved', onSaved);
    reload();
    return {
        title: 'Capacity',
        destroy() { window.removeEventListener('bugdesk:saved', onSaved); },
    };
}
