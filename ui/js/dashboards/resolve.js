/**
 * resolve.js — a tile's data settings (`config.binding`) into what the FlexDesk
 * tile draws (STORY-0036).
 *
 *   binding = {
 *     source: 'bugs' | 'backlog' | 'tracker',
 *     types?: string[],                 values of the source's `type` field; none = all
 *     filter?: {key} | {expr, label},   a built-in view by key, or an expression
 *                                       (a saved filter is COPIED in: saved filters
 *                                       are per person, a tile may be shared)
 *     plot: 'count' | 'sum' | 'avg' | 'histogram' | 'perWeek' | 'burndown' | 'timeline',
 *                                       (timeline: a Gantt, one bar per record from
 *                                       created to finished, its target date or today)
 *     colorBy?, milestones?, arrows?, phaseBands?, bands?, notes?
 *                                       timeline only: what colours the bars, which
 *                                       target dates are milestones, dependency arrows,
 *                                       phase bands, and the plan's own bands and notes
 *                                       (see timelineTile)
 *     field?: string,                   what to group by (count / sum / avg on a chart)
 *     split?: string,                   count only: one series per value of this field
 *                                       (STORY-0038: due state per assignee)
 *     valueField?: string,              the numeric field (sum / avg / histogram)
 *     from?, to?: 'YYYY-MM-DD',         perWeek's and burndown's range
 *     unit?: 'points' | 'items',        burndown (bugs: always items)
 *     scope?: {kind: <type>, id} | {kind: 'phase', phase} | {kind: 'all'},
 *                                       burndown over the backlog or the tracker
 *                                       (STORY-0037; a PROJ record STORY-0038):
 *                                       one record and everything under it, the
 *                                       kind naming its type — 'epic', 'project',
 *                                       or any type that holds others (STORY-0069)
 *     sort?: 'due' | 'updated' | 'created' | 'ref',   a list tile's order (STORY-0047)
 *     open?: boolean,                   a list tile: open records only (the default)
 *   }
 *
 * A LIST tile (`flexdesk.list`) lists the selected records, a PEOPLE tile
 * (`flexdesk.people`) groups the open ones by assignee (STORY-0047). Both read
 * the same source, types and filter as a chart.
 *
 * THE BOARD'S SCOPE (STORY-0047) is not part of a binding: it is how the whole
 * dashboard is being looked at (Everyone / Assigned by me / Out with others),
 * chosen in its header and handed to every resolve, and to every click-through,
 * so the list a click opens holds the records the tile counted.
 *
 * Everything that can be wrong with a binding — no settings yet, a store this
 * project lacks, a field removed from the schema, a filter that no longer
 * exists — comes back as `{empty: message}`, which the page shows as the tile's
 * empty state. Only a real failure (the history request) rejects.
 *
 * The source is passed in (see sources.js), so this file needs no store and is
 * tested with a plain object.
 */

import {
    aggregate, addDays, andExpr, burndown, drillClause, finishedDay, groupCount, groupCountSplit, keyLabel, kpi,
    numericValues, perWeek, skippedNote, toNumber,
} from './series.js';
import { trackerOffReason } from '../core/app_identity.js';

export const PLOTS = {
    count: 'Count per value',
    sum: 'Sum per value',
    avg: 'Average per value',
    histogram: 'Histogram',
    perWeek: 'Created and finished per week',
    burndown: 'Burndown',
    timeline: 'Timeline (Gantt)',
};
export const KPI_PLOTS = { count: 'Number of records', sum: 'Sum', avg: 'Average' };

/** The board's scopes, in the header's order. The source says what each one
 *  means for its records (sources.js `scopeClause`). */
export const SCOPES = Object.freeze([
    { value: 'all', label: 'Everyone' },
    { value: 'byme', label: 'Assigned by me' },
    { value: 'others', label: 'Out with others' },
]);
export const scopeOf = (v) => (SCOPES.some((s) => s.value === v) ? v : 'all');

/** A scope's hint for its button: whose records it keeps. */
export const scopeHint = (scope, human) => ({
    all: 'every record',
    byme: `records whose reporter is ${human || 'you'}`,
    others: `records assigned to somebody who is not ${human || 'you'}`,
})[scopeOf(scope)];

/** The clause a scope adds for `src`, or null (everyone, or a source that cannot say). */
const scopeClause = (src, scope) => (scope && scope !== 'all' && src?.scopeClause ? src.scopeClause(scope) : null);

/** A list tile's orders. */
export const LIST_SORTS = Object.freeze({
    due: 'Target date (the most late first, then the soonest)',
    updated: 'Last updated (newest first)',
    created: 'Created (newest first)',
    ref: 'Reference',
});

/** Plots that read a numeric field. */
export const NUMERIC_PLOTS = new Set(['sum', 'avg', 'histogram']);

const nameOf = (key) => String(key || '').replace(/^cf\./, '');
/**
 * A grouped series' x and hover. A field whose labels are "EPIC-0033 — its
 * title" (`refTicks`) puts the ref alone on the axis, where a row of titles
 * would crowd it, and the whole label in the hover.
 */
const ticks = (field, g) => (field.refTicks
    ? { x: g.keys.map((k) => (k === '' ? keyLabel(field, k) : String(k))), hovertext: g.x }
    : { x: g.x });

const removed = (key) => ({ empty: `The field '${nameOf(key)}' is no longer in this project's schema, so this tile has nothing to show. Pick another field in the tile's settings.` });

/** The filter a binding names, as `{expr, label}`, or `{empty}` when it cannot be used. */
export function filterOf(src, binding) {
    const f = binding.filter;
    if (!f) return { expr: null, label: '' };
    if (f.key) {
        const b = src.builtinFilter(f.key);
        return b ? { expr: b.expr, label: b.label } : { empty: `The filter '${f.key}' no longer exists. Pick another one in the tile's settings.` };
    }
    if (f.expr) {
        const unknown = src.model.unknownFields(f.expr);
        return unknown.length ? removed(unknown[0]) : { expr: f.expr, label: f.label || src.model.describeFilter(f.expr) };
    }
    return { expr: null, label: '' };
}

const typesClause = (binding) => (Array.isArray(binding.types) && binding.types.length
    ? { kind: 'clause', field: 'type', op: 'one_of', value: binding.types } : null);

/**
 * Check a binding against the source as it is now.
 * → `{field, valueField, filter}` or `{empty}`.
 */
export function check(src, binding, kind = 'chart') {
    if (!binding || typeof binding !== 'object' || !binding.source) {
        return { empty: 'This tile has no data settings yet. Open its settings to choose what it shows.' };
    }
    if (!src && binding.source === 'tracker') {
        // Switched off is said as such (STORY-0043): the tile is kept, and shows
        // again once the Tracker is back.
        const off = trackerOffReason();
        return { empty: off
            ? `${off} This tile shows tracker records, so it has nothing to show until then.`
            : 'The tracker is not available here (it is switched off, or could not be loaded), so this tile has nothing to show.' };
    }
    if (!src) return { empty: `This project has no ${binding.source} store, so this tile has nothing to show.` };
    const plot = binding.plot || 'count';
    const wantsField = kind === 'chart' && (plot === 'count' || plot === 'sum' || plot === 'avg');
    const wantsValue = NUMERIC_PLOTS.has(plot);
    let field = null, valueField = null, split = null;
    if (wantsField) {
        if (!binding.field) return { empty: 'Choose a field to group by in the tile\'s settings.' };
        field = src.fieldByKey(binding.field);
        if (!field) return removed(binding.field);
        if (plot === 'count' && binding.split) {
            split = src.fieldByKey(binding.split);
            if (!split) return removed(binding.split);
        }
    }
    if (wantsValue) {
        if (!binding.valueField) return { empty: 'Choose a number field in the tile\'s settings.' };
        valueField = src.fieldByKey(binding.valueField);
        if (!valueField) return removed(binding.valueField);
        if (valueField.type !== 'number') return { empty: `'${valueField.label}' is not a number field, so it cannot be summed or averaged.` };
    }
    const filter = filterOf(src, binding);
    if (filter.empty) return filter;
    return { plot, field, valueField, split, filter };
}

/** The rows a binding selects: its types, its filter, and the board's scope. */
export function rowsFor(src, binding, filter, scope = 'all') {
    const match = src.model.matcherFor(andExpr(filter.expr, typesClause(binding), scopeClause(src, scope)));
    return src.rows().filter(match);
}

const todayISO = () => new Date().toISOString().slice(0, 10);

/** A real calendar day as `YYYY-MM-DD` (not "2026-13-45", not "soon"). */
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
    && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/**
 * A tile's data: `{data}` for the tile's `setData`, or `{empty}`.
 * @param {'chart'|'kpi'} kind
 */
export async function resolveTile(src, binding, { kind = 'chart', today = todayISO(), scope = 'all' } = {}) {
    const c = check(src, binding, kind);
    if (c.empty) return c;
    const { plot, field, valueField, split, filter } = c;
    const rows = rowsFor(src, binding, filter, scope);
    if (kind === 'list') return listTile(src, binding, rows);
    if (kind === 'people') return peopleTile(src, rows, today);
    const readValue = valueField ? (r) => src.read(valueField, r) : null;
    const valueNote = (skipped) => skippedNote(skipped, `${valueField?.label || ''} value`.trim());

    if (kind === 'kpi') {
        const { value, skipped } = kpi(rows, plot, readValue);
        if (value === null) return { empty: `No ${valueField.label} values to ${plot === 'avg' ? 'average' : 'add up'}.` + (skipped ? ` ${valueNote(skipped)}.` : '') };
        const what = plot === 'count' ? (filter.label || `All ${src.label.toLowerCase()}`)
            : `${KPI_PLOTS[plot]} of ${valueField.label}${filter.label ? ` · ${filter.label}` : ''}`;
        return { data: { value, label: what, note: valueNote(skipped) || undefined } };
    }

    if (plot === 'count' && split) {
        const g = groupCountSplit(rows, field, split);
        if (!g.keys.length) return { empty: 'No records match this tile\'s filter.' };
        return { data: { series: g.series.map((s) => ({
            ...ticks(field, g), y: s.y, name: keyLabel(split, s.key), customdata: g.keys.map((k) => [k, s.key]),
        })) } };
    }
    if (plot === 'count') {
        const g = groupCount(rows, field);
        if (!g.keys.length) return { empty: 'No records match this tile\'s filter.' };
        return { data: { series: [{ ...ticks(field, g), y: g.y, name: 'Records', customdata: g.keys }] } };
    }
    if (plot === 'sum' || plot === 'avg') {
        const g = aggregate(rows, field, readValue, plot);
        const note = valueNote(g.skipped);
        if (!g.keys.length) return { empty: `No ${valueField.label} values to show.` + (note ? ` ${note}.` : '') };
        return { data: { series: [{ ...ticks(field, g), y: g.y, name: `${PLOTS[plot].split(' ')[0]} of ${valueField.label}`, customdata: g.keys }], note } };
    }
    if (plot === 'histogram') {
        const { values, skipped } = numericValues(rows, readValue);
        const note = valueNote(skipped);
        if (!values.length) return { empty: `No ${valueField.label} values to show.` + (note ? ` ${note}.` : '') };
        return { data: { series: [{ values, name: valueField.label }], note } };
    }
    if (plot === 'burndown') return burndownTile(src, binding, rows, today);
    if (plot === 'timeline') return timelineTile(src, rows, today, binding);
    if (plot === 'perWeek') {
        const to = binding.to || today;
        const bad = [binding.from, binding.to].find((d) => d && !isDay(d));
        if (bad !== undefined) return { empty: `'${bad}' is not a date (YYYY-MM-DD). Fix the range in the tile's settings.` };
        const from = binding.from || addDays(to, -7 * 12 + 1);
        if (from > to) return { empty: 'The date range ends before it starts.' };
        const hist = await src.history();
        const w = perWeek(rows, {
            created: src.createdOf,
            finished: (r) => (src.isFinishedNow(r)
                ? finishedDay(hist[String(src.idOf(r))], (s) => src.isFinished(r, s), src.updatedOf(r)) : ''),
        }, { from, to });
        return { data: {
            series: [{ x: w.x, y: w.created, name: 'Created' }, { x: w.x, y: w.finished, name: 'Finished' }],
            xKind: 'date',
            note: `Weeks from ${from} to ${to}. Finished: the day History shows it moved to a finished status.`,
        } };
    }
    return { empty: `This tile asks for '${plot}', which this BugDesk cannot draw.` };
}

/* ── the list and people tiles (STORY-0047) ─────────────────────── */

const byRef = (src) => (a, b) => (Number(src.idOf(a)) || 0) - (Number(src.idOf(b)) || 0);

/** `rows` in a list tile's order. Records with no date (or no stamp) go last. */
export function sortRows(src, rows, sort = 'due') {
    const ref = byRef(src);
    const stamp = (get) => (r) => String(get?.(r) || '');
    const desc = (get) => (a, b) => (stamp(get)(b) || '').localeCompare(stamp(get)(a) || '') || ref(a, b);
    const out = [...rows];
    // By target date over a store that has none (bugs): last updated instead.
    if (sort === 'updated' || (sort === 'due' && !src.dueOf)) return out.sort(desc(src.updatedOf));
    if (sort === 'created') return out.sort(desc(src.createdOf));
    if (sort === 'due' && src.dueOf) {
        return out.sort((a, b) => {
            const da = src.dueOf(a) || '', db = src.dueOf(b) || '';
            if (!da !== !db) return da ? -1 : 1;
            return da.localeCompare(db) || ref(a, b);
        });
    }
    return out.sort(ref);
}

/** A list tile's data: its records as rows, open ones only unless it says otherwise. */
function listTile(src, binding, rows) {
    const shown = binding.open === false ? rows : rows.filter((r) => !src.isFinishedNow(r));
    if (!src.listRow) return { empty: `${src.label} records cannot be listed in a tile.` };
    return { data: {
        rows: sortRows(src, shown, binding.sort).map((r) => src.listRow(r)),
        action: { label: 'Open as a list', icon: 'list' },
    } };
}

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/**
 * Who has open work, worst first: by the number overdue, then by how late the
 * worst one is, then by how much is open. Not alphabetically — the list is
 * read top-down and stopped at, so the order has to BE the priority. Work on
 * nobody is a row of its own, "Nobody": a real and urgent bucket.
 */
export function peopleOf(src, rows, today = todayISO()) {
    const by = new Map();
    for (const r of rows) {
        if (src.isFinishedNow(r)) continue;
        const who = src.assigneeOf ? src.assigneeOf(r) : '';
        if (!by.has(who)) by.set(who, { who, open: 0, overdue: 0, undated: 0, worst: 0, next: '' });
        const p = by.get(who);
        p.open++;
        const state = src.dueStateOf ? src.dueStateOf(r) : 'none';
        const due = src.dueOf ? src.dueOf(r) : '';
        if (state === 'overdue') {
            p.overdue++;
            if (isDay(due)) p.worst = Math.max(p.worst, -daysBetween(today, due));
        } else if (state === 'none') p.undated++;
        else if (due && (!p.next || due < p.next)) p.next = due;
    }
    return [...by.values()].sort((a, b) => b.overdue - a.overdue || b.worst - a.worst || b.open - a.open
        || String(a.who).localeCompare(String(b.who)));
}

function peopleTile(src, rows, today) {
    const dated = !!src.dueOf;
    return { data: { people: peopleOf(src, rows, today).map((p) => ({
        key: p.who,
        name: p.who || 'Nobody',
        muted: !p.who,
        icon: p.who ? (p.who.endsWith('_agent') ? 'smart_toy' : 'person') : 'person_off',
        count: p.open,
        title: `Show everything open on ${p.who || 'nobody'}`,
        pills: dated ? [
            p.overdue ? { text: `${p.overdue} overdue`, tone: 'danger' } : null,
            p.undated ? { text: `${p.undated} undated`, tone: 'muted' } : null,
            p.next ? { text: `next ${p.next}` } : null,
        ].filter(Boolean) : [],
    })) } };
}

/** The records a list tile lists, for its "Open as a list": `{expr, label}` or null. */
export function listDrill(src, binding, title = '', scope = 'all') {
    const c = check(src, binding, 'list');
    if (c.empty) return null;
    const expr = andExpr(c.filter.expr, typesClause(binding), binding.open === false ? null : src.openClause?.(), scopeClause(src, scope));
    return { expr, label: title || c.filter.label || `${src.label}` };
}

/** One person's open records, as a people tile's row opens them: `{expr, label}` or null. */
export function personDrill(src, binding, who, scope = 'all') {
    const c = check(src, binding, 'people');
    if (c.empty || !src.assigneeClause) return null;
    const expr = andExpr(c.filter.expr, typesClause(binding), src.openClause?.(), scopeClause(src, scope), src.assigneeClause(who));
    return { expr, label: who ? `On ${who}` : 'Nobody on it' };
}

/** The rows of a backlog burndown's scope, and its own due date. → `{rows, due}` or `{empty}`. */
function scopeRows(src, scope, rows) {
    if (!src.parentOf || !scope || scope.kind === 'all' || !scope.kind) return { rows, due: '' };
    if (scope.kind === 'phase') {
        if (!scope.phase) return { empty: 'Choose a phase in the tile\'s settings.' };
        return { rows: rows.filter((r) => src.phaseOf(r) === scope.phase), due: '' };
    }
    // One record and everything under it. The kind names the record's type,
    // which is what the settings offered it under — an epic and a project as
    // the saved bindings always said, and since STORY-0069 any type that holds
    // others — but the scope is the RECORD: it is found by its id, whatever
    // its type is now (a record retyped since, a type retired), as an epic
    // binding always was. The type only words the message.
    if (scope.kind === 'epic' || scope.kind === 'project' || (scope.id !== undefined && scope.id !== null && scope.id !== '')) {
        const all = src.rows();
        const epic = all.find((r) => String(src.idOf(r)) === String(scope.id));
        const noun = String(src.typeLabel?.(scope.kind) || scope.kind).toLowerCase();
        if (!epic) return { empty: `The ${noun} #${scope.id} no longer exists. Pick another one in the tile's settings.` };
        const byId = new Map(all.map((r) => [String(src.idOf(r)), r]));
        const under = (r) => {          // any ancestor is the epic (cycles stop)
            const seen = new Set();
            for (let p = src.parentOf(r); p && !seen.has(p); p = src.parentOf(byId.get(p))) {
                if (p === String(scope.id)) return true;
                seen.add(p);
            }
            return false;
        };
        return { rows: rows.filter(under), due: src.dueOf(epic) };
    }
    return { empty: `This tile's scope '${scope.kind}' is not one BugDesk knows.` };
}

/** A burndown tile's data (STORY-0037). */
async function burndownTile(src, binding, filtered, today) {
    const bad = [binding.from, binding.to].find((d) => d && !isDay(d));
    if (bad !== undefined) return { empty: `'${bad}' is not a date (YYYY-MM-DD). Fix the range in the tile's settings.` };
    const sc = scopeRows(src, binding.scope, filtered);
    if (sc.empty) return sc;
    const { rows } = sc;
    if (!rows.length) return { empty: 'No records are in this burndown\'s scope.' };
    const points = binding.unit === 'points' && !!src.pointsOf;
    // Only real days: a hand-written `due: soon` must not become the end (the day loop would never stop).
    const dues = (sc.due ? [sc.due] : binding.scope?.kind === 'phase' ? rows.map((r) => src.dueOf(r)) : []).filter(isDay);
    const from = binding.from || rows.map((r) => String(src.createdOf(r) || '').slice(0, 10)).filter(isDay).sort()[0] || today;
    const to = binding.to || dues.sort().at(-1) || today;
    if (from > to) return { empty: `The date range ends (${to}) before it starts (${from}).` };
    const hist = await src.history();
    const b = burndown(rows, {
        created: src.createdOf,
        updated: src.updatedOf,
        status: src.statusOf,
        history: (r) => hist[String(src.idOf(r))],
        finished: src.isFinished,
        dropped: src.isDropped,
        weight: points ? (r) => {
            const raw = src.pointsOf(r);
            if (raw === null || raw === undefined || String(raw).trim() === '') return 0;
            return toNumber(raw);
        } : () => 1,
    }, { from, to, today });
    const what = points ? 'points' : src.id === 'bugs' ? 'open bugs' : 'items';
    const notes = [];
    if (points) notes.push('Points are current estimates: History does not record re-estimates, so a re-estimate changes the past of this chart.');
    if (b.skipped) notes.push(`${skippedNote(b.skipped, 'estimate')}.`);
    notes.push('Scope falls when an item is dropped; Remaining falls when one is finished.');
    return { data: {
        series: [
            { x: b.x, y: b.remaining, name: `Remaining ${what}`, interpolation: 'step' },
            { x: b.x, y: b.scope, name: 'Scope', interpolation: 'step', lineStyle: 'dotted' },
            { x: b.ideal.x, y: b.ideal.y, name: 'Ideal', lineStyle: 'dashed' },
        ],
        markers: b.today ? [{ x: b.today, label: 'Today' }] : [],
        xKind: 'date',
        note: notes.join(' '),
    } };
}

/** The most bars a timeline draws: past this a Gantt is a smear, not a plan. */
export const TIMELINE_MAX = 60;

const clip = (text, n = 48) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

/** A timeline's milestone choices (`binding.milestones`). */
export const TIMELINE_MILESTONES = Object.freeze({
    missed: 'Missed target dates',
    targets: 'Every target date',
    none: 'None',
});

/** The colours a timeline coloured by a field gives its values, in turn. */
const VALUE_COLORS = ['#58a6ff', '#3fb950', '#d29922', '#bc8cff', '#f778ba', '#39c5cf', '#ff7b72', '#8b949e', '#a5d6ff', '#7ee787'];

/** A band's fill: its colour see-through, so the bars stay readable over it. */
function tint(hex, alpha = 0.14) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''));
    return m ? `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${alpha})` : undefined;
}

/**
 * A timeline's shaded date bands, as written in its settings: one per line,
 * `2026-12-01 .. 2026-12-14 Sprint 12` (the `..` may be `–`, `→`, `to` or
 * plain space; the label and a `#rrggbb` colour are optional).
 * → `{bands: [{start, end, label?, color?}], errors: string[]}`.
 */
export function parseBands(text) {
    const bands = [], errors = [];
    for (const [i, raw] of String(text || '').split(/\r?\n/).entries()) {
        const line = raw.trim();
        if (!line) continue;
        const m = /^(\d{4}-\d{2}-\d{2})\s*(?:\.\.|–|—|-|→|to)?\s*(\d{4}-\d{2}-\d{2})\s*(.*)$/i.exec(line);
        if (!m || !isDay(m[1]) || !isDay(m[2])) { errors.push(`Line ${i + 1}: a band is "YYYY-MM-DD .. YYYY-MM-DD label".`); continue; }
        let rest = m[3].trim();
        const c = /(?:^|\s)(#[0-9a-f]{6})$/i.exec(rest);
        if (c) rest = rest.slice(0, c.index).trim();
        const [start, end] = m[1] <= m[2] ? [m[1], m[2]] : [m[2], m[1]];
        bands.push({ start, end, ...(rest ? { label: rest } : {}), ...(c ? { color: c[1] } : {}) });
    }
    return { bands, errors };
}

/**
 * A timeline's notes, as written in its settings: one per line,
 * `2026-12-20 Release freeze` on the plan, or `2026-12-20 STORY-0007 Waits
 * for the API` pinned to that record's row (a reference as the records print
 * it, `#47` or a bare number also do).
 * → `{notes: [{at, text, ref?}], errors: string[]}`.
 */
export function parseNotes(text) {
    const notes = [], errors = [];
    for (const [i, raw] of String(text || '').split(/\r?\n/).entries()) {
        const line = raw.trim();
        if (!line) continue;
        const m = /^(\d{4}-\d{2}-\d{2})\s+(?:((?:#|[A-Za-z]+-)?\d+)\s+)?(.+)$/.exec(line);
        if (!m || !isDay(m[1])) { errors.push(`Line ${i + 1}: a note is "YYYY-MM-DD text", or "YYYY-MM-DD REF text" to pin it to a record.`); continue; }
        notes.push({ at: m[1], text: m[3].trim(), ...(m[2] ? { ref: m[2] } : {}) });
    }
    return { notes, errors };
}

/** Bands and notes back as the lines their settings box shows. */
export const bandsText = (bands) => (Array.isArray(bands) ? bands : [])
    .map((b) => [`${b.start} .. ${b.end}`, b.label, b.color].filter(Boolean).join(' ')).join('\n');
export const notesText = (notes) => (Array.isArray(notes) ? notes : [])
    .map((n) => [n.at, n.ref, n.text].filter(Boolean).join(' ')).join('\n');

/** Does `ref` as written in a note name record `r`? `STORY-0007`, `#47`, `47`. */
function refNames(src, r, ref) {
    const want = String(ref).trim().toUpperCase().replace(/^#/, '');
    const own = String(src.refOf?.(r) ?? '').toUpperCase().replace(/^#/, '');
    if (own && own === want) return true;
    const num = /^(?:[A-Z]+-)?0*(\d+)$/.exec(want);
    if (!num) return false;
    const ownPrefix = /^([A-Z]+)-/.exec(own)?.[1];
    const wantPrefix = /^([A-Z]+)-/.exec(want)?.[1];
    return Number(src.idOf(r)) === Number(num[1]) && (!wantPrefix || !ownPrefix || wantPrefix === ownPrefix);
}

/**
 * A timeline tile's data: a Gantt, one bar per record from the day it was
 * created to the day it was finished (History), or, while it is open, to its
 * target date — and to today when it has none or is past it.
 *
 * By default the bars are coloured by where the record stands: Finished, On
 * track, Late, No target date. `binding.colorBy` names a field to colour by
 * instead, one colour per value. A bar's inner progress bar is its acceptance
 * criteria met, and a record waiting on someone is drawn as an outline.
 *
 * Also, from the records: MILESTONES (`binding.milestones`: a ◆ at each missed
 * target, the default; ◆ at every open record's target; or none), DEPENDENCY
 * ARROWS from `blocks` / `blocked-by` links between records on the plan (on
 * unless `arrows: false`), and with `phaseBands` a shaded band per phase over
 * the records in it. From the settings: `bands` (`[{start, end, label?,
 * color?}]`) and `notes` (`[{at, text, ref?}]`, pinned to the record `ref`
 * names when it is on the plan). A click on a bar or a milestone opens the
 * record (its customdata is the record's id).
 */
async function timelineTile(src, rows, today, binding = {}) {
    if (!rows.length) return { empty: 'No records match this tile\'s filter.' };
    const colorField = binding.colorBy ? src.fieldByKey?.(binding.colorBy) : null;
    if (binding.colorBy && !colorField) return removed(binding.colorBy);
    const milestones = src.dueOf ? (TIMELINE_MILESTONES[binding.milestones] ? binding.milestones : 'missed') : 'none';
    const hist = await src.history();
    const groups = { finished: [], track: [], late: [], undated: [], missed: [], targets: [] };
    const byValue = new Map();
    let undatedStart = 0;
    const sorted = [...rows].sort((a, b) => String(src.createdOf(a) || '').localeCompare(String(src.createdOf(b) || ''))
        || (Number(src.idOf(a)) || 0) - (Number(src.idOf(b)) || 0));
    const shown = sorted.slice(-TIMELINE_MAX);
    const placed = [];   // [record, task] of every bar, for the arrows, phases and notes
    for (const r of shown) {
        const start = String(src.createdOf(r) || '').slice(0, 10);
        if (!isDay(start)) { undatedStart++; continue; }
        const id = String(src.idOf(r));
        const label = clip(String(src.itemPropsOf?.(r)?.label || src.refOf?.(r) || src.idOf(r)));
        const due = src.dueOf ? String(src.dueOf(r) || '') : '';
        const total = Number(r.criteriaTotal) || 0;
        const task = (end, why) => ({
            id, label, start, end, customdata: id,
            hover: `${label}<br>${start} → ${end}${why ? ` (${why})` : ''}${total ? `<br>${Number(r.criteriaDone) || 0} of ${total} criteria met` : ''}`,
            // Acceptance criteria met, as the bar's progress; waiting on someone, an outline.
            ...(total ? { progress: (Number(r.criteriaDone) || 0) / total } : {}),
            ...(src.categoryOf?.(r) === 'waiting' ? { style: 'outline' } : {}),
        });
        let t, state;
        if (src.isFinishedNow(r)) {
            const done = finishedDay(hist[id], (s) => src.isFinished(r, s), src.updatedOf(r));
            t = task(isDay(done) ? done : today, 'finished'); state = 'finished';
        } else if (isDay(due) && due >= today) { t = task(due, 'target date'); state = 'track'; }
        else if (isDay(due)) { t = task(today, `target date was ${due}`); state = 'late'; }
        else { t = task(today, 'open, no target date'); state = 'undated'; }
        if (colorField) {
            const v = src.read(colorField, r);
            const key = Array.isArray(v) ? v.join(', ') : v ?? '';
            if (!byValue.has(key)) byValue.set(key, []);
            byValue.get(key).push(t);
        } else groups[state].push(t);
        placed.push([r, t]);
        // The target it missed, on its own row: how far it has slipped. With
        // every target date, an open record's coming one too.
        if (state === 'late' && milestones !== 'none') {
            groups.missed.push({ label: `${label} target`, row: id, milestone: true, start: due,
                customdata: id, hover: `${label}<br>target date ${due}, missed` });
        } else if (state === 'track' && milestones === 'targets') {
            groups.targets.push({ label: `${label} target`, row: id, milestone: true, start: due,
                customdata: id, hover: `${label}<br>target date ${due}` });
        }
    }
    if (!placed.length) return { empty: 'None of these records has a creation date to start a bar from.' };

    // Dependencies: `A blocks B` (or `B blocked-by A`) between two records on the plan is A → B.
    let arrows = 0;
    if (binding.arrows !== false && src.linksOf) {
        const onPlan = new Map(placed.map(([r, t]) => [src.keyOf(r), t]));
        const seen = new Set();
        for (const [r, t] of placed) {
            for (const l of src.linksOf(r)) {
                const other = onPlan.get(l.key);
                if (!other || other === t) continue;
                const [from, to] = l.type === 'blocks' ? [t, other] : l.type === 'blocked-by' ? [other, t] : [];
                if (!from || seen.has(`${from.id}>${to.id}`)) continue;
                seen.add(`${from.id}>${to.id}`);
                to.after = [...(to.after || []), from.id];
                arrows++;
            }
        }
    }

    const series = colorField
        ? [...byValue.entries()].sort(([a], [b]) => String(a).localeCompare(String(b)))
            .map(([key, tasks], i) => ({ name: key === '' ? `No ${colorField.label.toLowerCase()}` : keyLabel(colorField, key), color: VALUE_COLORS[i % VALUE_COLORS.length], tasks }))
        : [
            { name: 'Finished', color: '#6e7681', tasks: groups.finished },
            { name: 'On track', color: '#3fb950', tasks: groups.track },
            { name: 'Late', color: '#f85149', tasks: groups.late },
            { name: src.dueOf ? 'No target date' : 'Open', color: '#58a6ff', tasks: groups.undated },
        ];
    series.push(
        { name: 'Missed target', color: '#f85149', symbol: 'diamond', tasks: groups.missed },
        { name: 'Target date', color: '#3fb950', symbol: 'diamond', tasks: groups.targets },
    );

    // Bands: each phase over its records, then the ones the settings give.
    const bands = [];
    if (binding.phaseBands && src.phaseOf) {
        const span = new Map();
        for (const [r, t] of placed) {
            const p = src.phaseOf(r);
            if (!p) continue;
            const s = span.get(p) || { start: t.start, end: t.end };
            span.set(p, { start: t.start < s.start ? t.start : s.start, end: t.end > s.end ? t.end : s.end });
        }
        [...span.entries()].sort(([, a], [, b]) => a.start.localeCompare(b.start))
            .forEach(([label, s], i) => bands.push({ ...s, label, color: tint(VALUE_COLORS[i % VALUE_COLORS.length], 0.08) }));
    }
    for (const b of Array.isArray(binding.bands) ? binding.bands : []) {
        if (!isDay(b?.start) || !isDay(b?.end)) continue;
        const color = tint(b.color);
        bands.push({ start: b.start, end: b.end, ...(b.label ? { label: b.label } : {}), ...(color ? { color } : {}) });
    }

    // Notes: pinned to a record's row when it is on the plan, else on the plan.
    const annotations = [];
    for (const n of Array.isArray(binding.notes) ? binding.notes : []) {
        if (!isDay(n?.at) || !n.text) continue;
        const hit = n.ref ? placed.find(([r]) => refNames(src, r, n.ref)) : null;
        annotations.push(hit ? { at: n.at, text: n.text, row: hit[1].id }
            : { at: n.at, text: n.ref ? `${n.ref}: ${n.text}` : n.text });
    }

    const notes = [];
    if (sorted.length > shown.length) notes.push(`The ${shown.length} most recently created of ${sorted.length} records.`);
    if (undatedStart) notes.push(`${undatedStart} without a creation date ${undatedStart === 1 ? 'is' : 'are'} not shown.`);
    notes.push(src.dueOf
        ? `A bar runs from created to finished, else to the target date, else to today; ${milestones === 'none' ? '' : '◆ a target date, '}the inner bar the criteria met, an outline a record waiting on someone${arrows ? ', an arrow one record blocking another' : ''}.`
        : `A bar runs from created to finished, else to today${arrows ? '; an arrow is one record blocking another' : ''}.`);
    return { data: {
        series: series.filter((s) => s.tasks.length),
        markers: [{ x: today, label: 'Today' }],
        ...(bands.length ? { bands } : {}),
        ...(annotations.length ? { annotations } : {}),
        note: notes.join(' '),
    } };
}

/**
 * The records behind one bar or slice, for the list view: the tile's filter and
 * types AND the clicked group. → `{expr, label}` or null.
 */
export function drillExpr(src, binding, key, title = '', scope = 'all') {
    const c = check(src, binding, 'chart');
    if (c.empty || !c.field) return null;
    // A split chart's point is `[group, split]`.
    const [k, sk] = c.split && Array.isArray(key) ? key : [key, undefined];
    const clauseFor = (field, value) => {
        if (field.drill) return field.drill(value);
        if (field.virtual) {
            // Status category is not a field the list views know: name the statuses
            // the matching records are in instead.
            const statuses = [...new Set(rowsFor(src, binding, c.filter, scope)
                .filter((r) => field.get(r) === value).map((r) => src.statusOf(r)))];
            return { kind: 'clause', field: 'status', op: 'one_of', value: statuses };
        }
        return drillClause(field, value);
    };
    const clause = clauseFor(c.field, k);
    const splitClause = c.split && sk !== undefined ? clauseFor(c.split, sk) : null;
    if (!clause || (sk !== undefined && c.split && !splitClause)) return null;
    const expr = andExpr(c.filter.expr, typesClause(binding), scopeClause(src, scope), clause, splitClause);
    const label = `${title || c.field.label}: ${keyLabel(c.field, k)}${splitClause ? ` · ${keyLabel(c.split, sk)}` : ''}`;
    return { expr, label };
}
