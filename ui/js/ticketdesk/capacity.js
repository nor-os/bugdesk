/**
 * ticketdesk/capacity.js — who is planned for how much, month by month
 * (STORY-0089).
 *
 * One row per assignee — people, then the roles and teams that stand in for
 * somebody not picked yet — and one column per month. A cell is the effort of
 * every allocation on them in that month, day and year rows spread over the
 * months they fall in, against their capacity (the team field `capacity`, read
 * at that month, as the cost reads a rate). Cells are shaded by how full the
 * month is; over capacity is red. Tentative allocations can be left out.
 *
 * Built for teams of hundreds: the table scrolls inside the page with its
 * header, team total and names kept in view; people can be found by name,
 * grouped by team or role (each group folds and carries its own totals),
 * sorted by how loaded they are over the window, and narrowed to those over
 * capacity, with work, or with room. A click on a cell or a name opens the
 * allocations behind it in a side panel, each opening its record. The page's
 * choices are remembered in this browser.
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
    const KEY = 'bugdesk.capacity.v2';
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { /* none */ }
    const now = new Date();
    const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const st = {
        months: Number(props?.months) || Number(saved.months) || 6,
        first: props?.from || thisMonth,
        tentative: saved.tentative !== false,
        group: ['none', 'team', 'role'].includes(saved.group) ? saved.group : 'team',
        sort: ['name', 'load', 'free'].includes(saved.sort) ? saved.sort : 'name',
        show: 'all',
        q: '',
        folded: new Set(saved.folded || []),
    };
    const remember = () => {
        try { localStorage.setItem(KEY, JSON.stringify({ months: st.months, tentative: st.tentative, group: st.group, sort: st.sort, folded: [...st.folded] })); } catch { /* private mode */ }
    };
    let team = { roles: [], teams: [], people: [] };
    let picked = null;      // { who, month? } whose allocations are listed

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
        && (st.tentative || String(i.fields?.commitment || '').toLowerCase() !== 'tentative'));
    const monthLabel = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' });
    const num = (n) => formatNumber(Math.round(n * 10) / 10);
    const labelOf = (list, name) => list.find((x) => x.name === name)?.label || name;
    const iconOf = (w) => (w.startsWith('role:') ? 'badge' : w.startsWith('team:') ? 'groups' : w ? 'person' : 'person_off');

    /** Everything the table needs, worked out once per draw. */
    const model = () => {
        const cols = [];
        for (let m = st.first; cols.length < st.months; m = nextPeriod(m)) cols.push(m);
        const inWindow = new Set(cols);
        const grid = new Map();      // who → month → { n, items }
        for (const a of allocations()) {
            const who = a.assignee || '';
            for (const [m, n] of byMonth(a.rows)) {
                if (!inWindow.has(m)) continue;
                if (!grid.has(who)) grid.set(who, new Map());
                const row = grid.get(who);
                const cell = row.get(m) || { n: 0, items: [] };
                cell.n += n;
                cell.items.push({ a, n });
                row.set(m, cell);
            }
        }
        const rowOf = (who, person) => {
            const cells = cols.map((m) => {
                const c = grid.get(who)?.get(m);
                const v = Number(teamValueAt(team, who, 'capacity', `${m}-01`));
                return { m, n: c ? toDays(c.n) : 0, cap: Number.isFinite(v) && v > 0 ? v : null, items: c?.items || [] };
            });
            const n = cells.reduce((s, c) => s + c.n, 0);
            const cap = cells.reduce((s, c) => s + (c.cap || 0), 0);
            const over = cells.filter((c) => c.cap != null && c.n > c.cap + 1e-9).length;
            return { who, person, cells, n, cap, over, load: cap ? n / cap : (n ? Infinity : 0) };
        };
        const lower = new Set(team.people.map((p) => p.name.toLowerCase()));
        const people = team.people.map((p) => rowOf(p.name, p));
        const others = [...grid.keys()].filter((w) => w && !lower.has(w.toLowerCase())).sort()
            .map((w) => rowOf(w, w.includes(':') ? null : { name: w, roles: [], teams: [] }));
        const standIns = others.filter((r) => !r.person);
        const unknown = others.filter((r) => r.person);
        if (grid.has('')) standIns.push(rowOf('', null));
        return { cols, rows: [...people, ...unknown], standIns };
    };

    const keep = (r) => {
        const q = st.q.trim().toLowerCase();
        if (q) {
            const hay = [r.who, assigneeText(r.who), ...(r.person?.roles || []).map((x) => labelOf(team.roles, x)), ...(r.person?.teams || []).map((x) => labelOf(team.teams, x))]
                .join(' ').toLowerCase();
            if (!hay.includes(q)) return false;
        }
        if (st.show === 'over') return r.over > 0;
        if (st.show === 'work') return r.n > 0;
        if (st.show === 'free') return r.cap > 0 && r.n < r.cap - 1e-9;
        return true;
    };
    const order = (rows) => {
        const byName = (a, b) => assigneeText(a.who).localeCompare(assigneeText(b.who));
        const free = (r) => (r.cap ? r.cap - r.n : -Infinity);
        if (st.sort === 'load') return rows.sort((a, b) => (b.load - a.load) || (b.n - a.n) || byName(a, b));
        if (st.sort === 'free') return rows.sort((a, b) => (free(b) - free(a)) || byName(a, b));
        return rows.sort(byName);
    };
    const groupsOf = (rows) => {
        if (st.group === 'none') return [{ key: 'all', label: '', rows }];
        const list = st.group === 'team' ? team.teams : team.roles;
        const by = new Map();
        for (const r of rows) {
            const k = (st.group === 'team' ? r.person?.teams : r.person?.roles)?.[0] || '';
            if (!by.has(k)) by.set(k, []);
            by.get(k).push(r);
        }
        const keys = [...list.map((x) => x.name).filter((k) => by.has(k)), ...[...by.keys()].filter((k) => k && !list.some((x) => x.name === k)).sort()];
        if (by.has('')) keys.push('');
        return keys.map((k) => ({ key: `${st.group}:${k}`, label: k ? labelOf(list, k) : (st.group === 'team' ? 'No team' : 'No role'), rows: by.get(k) }));
    };

    /** A month's cell: shaded by how full it is, red when over. */
    const heat = (n, cap) => {
        if (cap == null) return n ? 'is-nocap' : '';
        const r = n / cap;
        if (r > 1 + 1e-9) return 'is-over';
        if (!n) return '';
        return r >= 0.9 ? 'is-l4' : r >= 0.6 ? 'is-l3' : r >= 0.3 ? 'is-l2' : 'is-l1';
    };
    const cellTd = (r, c) => {
        const on = picked && picked.who === r.who && picked.month === c.m;
        const cls = heat(c.n, c.cap);
        const tip = `${assigneeText(r.who) || 'Nobody'} · ${monthLabel(c.m)}: ${num(c.n)} d planned${c.cap != null ? ` of ${num(c.cap)} d` : ', no capacity set'}${cls === 'is-over' ? ` — ${num(c.n - c.cap)} d over` : ''}`;
        return `<td class="bd-cap__c ${cls}${on ? ' is-on' : ''}${c.m === thisMonth ? ' is-now' : ''}"${c.n ? ` data-who="${esc(r.who)}" data-month="${c.m}"` : ''} title="${esc(tip)}">${c.n ? esc(num(c.n)) : ''}</td>`;
    };
    const loadTd = (n, cap) => {
        if (!cap) return `<td class="bd-cap__load">${n ? `<span class="bd-cap__pct">${esc(num(n))} d</span>` : ''}</td>`;
        const r = n / cap;
        return `<td class="bd-cap__load" title="${esc(`${num(n)} of ${num(cap)} d over these months`)}"><span class="bd-cap__meter${r > 1 + 1e-9 ? ' is-over' : ''}" style="--fill:${Math.min(1, r)}"></span><span class="bd-cap__pct">${Math.round(r * 100)}%</span></td>`;
    };
    const sums = (rows, cols) => cols.map((m, i) => ({ m, n: rows.reduce((s, r) => s + r.cells[i].n, 0), cap: rows.reduce((s, r) => s + (r.cells[i].cap || 0), 0) }));
    const sumTds = (rows, cols) => sums(rows, cols).map((c) => {
        const cls = c.cap ? heat(c.n, c.cap) : '';
        return `<td class="bd-cap__c bd-cap__sum ${cls}${c.m === thisMonth ? ' is-now' : ''}" title="${esc(`${num(c.n)} of ${num(c.cap)} d`)}">${c.n || c.cap ? `${esc(num(c.n))}<span class="bd-cap__of">/${esc(num(c.cap))}</span>` : ''}</td>`;
    }).join('');
    const total = (rows) => ({ n: rows.reduce((s, r) => s + r.n, 0), cap: rows.reduce((s, r) => s + r.cap, 0) });

    const personRow = (r) => {
        const sub = r.person ? [...(st.group !== 'role' ? (r.person.roles || []).map((x) => labelOf(team.roles, x)) : []),
            ...(st.group !== 'team' ? (r.person.teams || []).map((x) => labelOf(team.teams, x)) : [])].join(', ') : '';
        const capNow = r.cells.find((c) => c.cap != null)?.cap;
        return `<tr class="${picked?.who === r.who && !picked.month ? 'is-picked' : ''}">
            <th class="bd-cap__who" scope="row"><button type="button" class="bd-cap__name" data-person="${esc(r.who)}" title="${esc(`${assigneeText(r.who) || 'Nobody yet'}${sub ? ` · ${sub}` : ''}`)}">
                ${icon(iconOf(r.who))}<span class="bd-cap__nm">${esc(assigneeText(r.who) || 'Nobody yet')}</span>${sub ? `<span class="bd-cap__sub">${esc(sub)}</span>` : ''}</button>
                ${capNow != null ? `<span class="bd-cap__cap" title="Capacity, days a month">${esc(num(capNow))}</span>` : ''}${r.over ? `<span class="bd-cap__flag" title="Over capacity in ${r.over} month${r.over === 1 ? '' : 's'}">${icon('warning')}</span>` : ''}</th>
            ${loadTd(r.n, r.cap)}
            ${r.cells.map((c) => cellTd(r, c)).join('')}</tr>`;
    };
    const groupBody = (g, cols, placeholder) => {
        const folded = st.folded.has(g.key);
        const t = total(g.rows);
        const over = g.rows.filter((r) => r.over).length;
        const head = g.label ? `<tr class="bd-cap__g${placeholder ? ' is-standin' : ''}">
            <th class="bd-cap__who" scope="rowgroup"><button type="button" class="bd-cap__gbtn" data-fold="${esc(g.key)}" aria-expanded="${!folded}">
                ${icon(folded ? 'chevron_right' : 'expand_more')}<span class="bd-cap__nm">${esc(g.label)}</span><span class="bd-cap__count">${g.rows.length}</span>
                ${over ? `<span class="bd-cap__overn" title="Over capacity in at least one month">${over} over</span>` : ''}</button></th>
            ${placeholder ? loadTd(t.n, 0) : loadTd(t.n, t.cap)}
            ${placeholder ? cols.map((m, i) => { const n = g.rows.reduce((s, r) => s + r.cells[i].n, 0); return `<td class="bd-cap__c bd-cap__sum${n ? ' is-nocap' : ''}${m === thisMonth ? ' is-now' : ''}">${n ? esc(num(n)) : ''}</td>`; }).join('') : sumTds(g.rows, cols)}</tr>` : '';
        return `<tbody class="bd-cap__tb">${head}${folded ? '' : g.rows.map(personRow).join('')}</tbody>`;
    };

    const side = (mo) => {
        if (!picked) return '';
        const r = [...mo.rows, ...mo.standIns].find((x) => x.who === picked.who);
        if (!r) return '';
        const cells = picked.month ? r.cells.filter((c) => c.m === picked.month) : r.cells;
        // The allocations behind it, by record: a line per allocation, with its months.
        const lines = new Map();
        for (const c of cells) for (const { a, n } of c.items) {
            const l = lines.get(a.id) || { a, n: 0, months: [] };
            l.n += toDays(n);
            l.months.push(c.m);
            lines.set(a.id, l);
        }
        const n = cells.reduce((s, c) => s + c.n, 0);
        const cap = cells.reduce((s, c) => s + (c.cap || 0), 0);
        const span = picked.month ? monthLabel(picked.month) : `${monthLabel(mo.cols[0])} – ${monthLabel(mo.cols[mo.cols.length - 1])}`;
        return `<aside class="bd-cap__side" aria-label="Allocations">
            <div class="bd-cap__sh">
                <div><div class="bd-cap__st">${icon(iconOf(r.who))} ${esc(assigneeText(r.who) || 'Nobody yet')}</div>
                    <div class="td-dim">${esc(span)}</div></div>
                <button type="button" class="ea-btn ea-btn--small" data-close="1" title="Close">${icon('close')}</button>
            </div>
            <div class="bd-cap__sfig"><b>${esc(num(n))} d</b>${cap ? ` <span class="td-dim">of ${esc(num(cap))} d</span>` : ''}
                ${cap && n > cap + 1e-9 ? `<span class="bd-cap__overn">${esc(num(n - cap))} d over</span>` : cap ? `<span class="td-dim">· ${esc(num(cap - n))} d free</span>` : ''}</div>
            ${!picked.month ? `<div class="bd-cap__smonths">${r.cells.map((c) => `<button type="button" class="bd-cap__sm ${heat(c.n, c.cap)}" data-who="${esc(r.who)}" data-month="${c.m}" title="${esc(`${monthLabel(c.m)}: ${num(c.n)}${c.cap != null ? ` of ${num(c.cap)}` : ''} d`)}"><span>${esc(monthLabel(c.m))}</span><b>${c.n ? esc(num(c.n)) : '–'}</b></button>`).join('')}</div>`
                : `<button type="button" class="bd-cap__back" data-person="${esc(r.who)}">${icon('arrow_back')} Whole window</button>`}
            ${lines.size ? `<ul class="bd-cap__list">${[...lines.values()].sort((x, y) => y.n - x.n).map(({ a, n: d, months }) => {
                const parent = ITEMS.find((i) => Number(i.id) === Number(a.parent));
                const tent = String(a.fields?.commitment || '').toLowerCase() === 'tentative';
                return `<li><button type="button" class="bd-cap__li" data-open="${a.parent || a.id}">
                    <span class="bd-cap__lt"><span class="td-mono">${esc(parent ? itemRef(parent) : itemRef(a))}</span> ${esc(parent?.title || a.title)}</span>
                    <span class="bd-cap__lm td-dim">${tent ? '<i>tentative</i> · ' : ''}${picked.month ? '' : esc(months.map(monthLabel).join(', '))}</span>
                    <b class="bd-cap__ln">${esc(num(d))} d</b></button></li>`;
            }).join('')}</ul>` : '<div class="td-dim">Nothing planned here.</div>'}
        </aside>`;
    };

    const draw = () => {
        const scroller = page.querySelector('.bd-cap__scroll');
        const keepScroll = scroller ? [scroller.scrollLeft, scroller.scrollTop] : null;
        const focusQ = document.activeElement?.dataset?.k === 'q';
        const mo = model();
        const rows = order(mo.rows.filter(keep));
        const standIns = mo.standIns.filter(keep);
        const everyone = mo.rows;
        const t = total(everyone);
        const overPeople = everyone.filter((r) => r.over).length;
        const freeDays = everyone.reduce((s, r) => s + Math.max(0, r.cap - r.n), 0);
        const groups = groupsOf(rows);
        const shown = rows.length + standIns.length;
        const all = mo.rows.length + mo.standIns.length;
        page.innerHTML = `
            <div class="bd-cap__bar">
                <h2 class="bd-cap__h">${icon('event_available')} Capacity</h2>
                <div class="bd-cap__nav">
                    <button type="button" class="ea-btn ea-btn--small" data-shift="-1" title="A month earlier">${icon('chevron_left')}</button>
                    <input type="month" id="bd-cap-from" data-k="from" value="${esc(st.first)}" aria-label="First month">
                    <button type="button" class="ea-btn ea-btn--small" data-shift="1" title="A month later">${icon('chevron_right')}</button>
                    <select id="bd-cap-months" data-k="months" aria-label="How many months">${[3, 6, 12, 18, 24].map((n) => `<option value="${n}"${n === st.months ? ' selected' : ''}>${n} months</option>`).join('')}</select>
                    ${st.first !== thisMonth ? `<button type="button" class="ea-btn ea-btn--small" data-today="1">This month</button>` : ''}
                </div>
                <span class="td-spacer"></span>
                <label class="bd-cap__tent"><input type="checkbox" id="bd-cap-tent" data-k="tentative"${st.tentative ? ' checked' : ''}> Count tentative</label>
            </div>
            ${!planning().enabled ? '<div class="td-dim">Planning is off for this project: turn it on in Settings › Planning.</div>' : ''}
            <div class="bd-cap__figs">
                <div class="bd-cap__fig"><b>${esc(num(t.n))}</b><span>of ${esc(num(t.cap))} days planned${t.cap ? ` · ${Math.round(t.n / t.cap * 100)}%` : ''}</span></div>
                <button type="button" class="bd-cap__fig${overPeople ? ' is-over' : ''}${st.show === 'over' ? ' is-on' : ''}" data-show="over" title="Show only them"><b>${overPeople}</b><span>${overPeople === 1 ? 'person' : 'people'} over capacity</span></button>
                <button type="button" class="bd-cap__fig${st.show === 'free' ? ' is-on' : ''}" data-show="free" title="Show only people with room"><b>${esc(num(freeDays))}</b><span>days free</span></button>
                <div class="bd-cap__fig"><b>${team.people.length}</b><span>${team.people.length === 1 ? 'person' : 'people'}${mo.standIns.length ? ` · ${mo.standIns.length} not picked yet` : ''}</span></div>
            </div>
            <div class="bd-cap__tools">
                <label class="bd-cap__search">${icon('search')}<input type="search" id="bd-cap-q" data-k="q" value="${esc(st.q)}" placeholder="Find a person, role or team" aria-label="Find a person, role or team"></label>
                <label class="bd-cap__opt"><span class="td-dim">Group</span><select id="bd-cap-group" data-k="group">${[['none', 'None'], ['team', 'Team'], ['role', 'Role']].map(([v, l]) => `<option value="${v}"${v === st.group ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
                <label class="bd-cap__opt"><span class="td-dim">Sort</span><select id="bd-cap-sort" data-k="sort">${[['name', 'Name'], ['load', 'Busiest first'], ['free', 'Most room first']].map(([v, l]) => `<option value="${v}"${v === st.sort ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
                <label class="bd-cap__opt"><span class="td-dim">Show</span><select id="bd-cap-show" data-k="show">${[['all', 'Everyone'], ['over', 'Over capacity'], ['work', 'With work planned'], ['free', 'With room']].map(([v, l]) => `<option value="${v}"${v === st.show ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
                ${st.group !== 'none' ? `<button type="button" class="ea-btn ea-btn--small" data-foldall="1">${icon(st.folded.size ? 'unfold_more' : 'unfold_less')} ${st.folded.size ? 'Open all' : 'Fold all'}</button>` : ''}
                <span class="td-spacer"></span>
                <span class="bd-cap__legend td-dim" aria-hidden="true"><i class="is-l1"></i><i class="is-l2"></i><i class="is-l3"></i><i class="is-l4"></i> full <i class="is-over"></i> over</span>
                ${shown !== all ? `<span class="td-dim">${shown} of ${all}</span>` : ''}
            </div>
            <div class="bd-cap__body${picked ? ' has-side' : ''}">
                <div class="bd-cap__scroll">
                ${all ? `<table class="bd-cap__t" style="--months:${mo.cols.length}">
                    <thead><tr>
                        <th class="bd-cap__who" scope="col">${st.group === 'none' ? 'Person' : st.group === 'team' ? 'Team · person' : 'Role · person'}<span class="bd-cap__caph" title="Capacity, days a month">cap.</span></th>
                        <th class="bd-cap__load" scope="col" title="Planned against capacity over the months shown">Load</th>
                        ${mo.cols.map((m) => `<th class="bd-cap__mh${m === thisMonth ? ' is-now' : ''}" scope="col">${esc(monthLabel(m))}</th>`).join('')}
                    </tr>
                    <tr class="bd-cap__all"><th class="bd-cap__who" scope="row">${icon('functions')}<span class="bd-cap__nm">Everyone</span></th>
                        ${loadTd(t.n, t.cap)}${sumTds(everyone, mo.cols)}</tr></thead>
                    ${groups.map((g) => groupBody(g, mo.cols, false)).join('')}
                    ${standIns.length ? groupBody({ key: 'standins', label: 'Not picked yet', rows: standIns }, mo.cols, true) : ''}
                    ${!shown ? `<tbody><tr><td class="bd-cap__none td-dim" colspan="${mo.cols.length + 2}">Nobody matches. <button type="button" class="ea-btn ea-btn--small" data-reset="1">Show everyone</button></td></tr></tbody>` : ''}
                </table>` : `<div class="bd-cap__empty td-dim">${icon('groups')}<div>No team and no allocations yet. Add people in Settings › Team, then plan who works on what from an epic, story or task.</div></div>`}
                </div>
                ${side(mo)}
            </div>`;
        const sc = page.querySelector('.bd-cap__scroll');
        if (sc && keepScroll) [sc.scrollLeft, sc.scrollTop] = keepScroll;
        if (focusQ) { const q = page.querySelector('[data-k="q"]'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
    };

    page.addEventListener('click', (e) => {
        const b = e.target.closest('button, td[data-month]');
        if (!b) return;
        const d = b.dataset;
        if (d.shift) { st.first = nextPeriod(st.first, Number(d.shift)); draw(); return; }
        if (d.today) { st.first = thisMonth; draw(); return; }
        if (d.show) { st.show = st.show === d.show ? 'all' : d.show; draw(); return; }
        if (d.reset) { st.show = 'all'; st.q = ''; draw(); return; }
        if (d.fold) { st.folded.has(d.fold) ? st.folded.delete(d.fold) : st.folded.add(d.fold); remember(); draw(); return; }
        if (d.foldall) {
            if (st.folded.size) st.folded.clear();
            else for (const g of groupsOf(model().rows)) st.folded.add(g.key);
            remember(); draw(); return;
        }
        if (d.close) { picked = null; draw(); return; }
        if (d.month) {
            const next = { who: d.who, month: d.month };
            picked = picked && picked.who === next.who && picked.month === next.month ? null : next;
            draw();
            return;
        }
        if (d.person != null) {
            picked = picked && picked.who === d.person && !picked.month && !b.classList.contains('bd-cap__back') ? null : { who: d.person };
            draw();
            return;
        }
        if (d.open) ctx.wm?.openInTabFromContext?.(ctx, KIND.item, { id: String(d.open), label: `#${d.open}` });
    });
    page.addEventListener('input', (e) => {
        if (e.target.dataset?.k !== 'q') return;
        st.q = e.target.value;
        draw();
    });
    page.addEventListener('change', (e) => {
        const k = e.target.dataset?.k;
        if (k === 'from' && /^\d{4}-\d{2}$/.test(e.target.value)) st.first = e.target.value;
        else if (k === 'months') st.months = Number(e.target.value) || 6;
        else if (k === 'tentative') st.tentative = e.target.checked;
        else if (k === 'group') { st.group = e.target.value; st.folded.clear(); }
        else if (k === 'sort') st.sort = e.target.value;
        else if (k === 'show') st.show = e.target.value;
        else return;
        if (k !== 'show') remember();
        if (k === 'from' || k === 'months') picked = picked && { who: picked.who };
        draw();
    });
    page.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && picked) { picked = null; draw(); }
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
