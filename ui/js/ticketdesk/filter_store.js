/**
 * ticketdesk/filter_store.js — the saved views, for both stores: each person's
 * own (PERSONAL views) and the ones everyone on the repo shares (PROJECT views).
 * The builtin views are not kept here; each store's filters module has them.
 *
 * Every view is tagged by SCOPE ('bugs' | 'backlog') and by PLACE ('personal' |
 * 'project'), and the two places are two lists:
 *
 * PERSONAL — ONE list for both scopes. Not two stores: the bridge endpoint is a
 * full-list replace (`POST /api/filters` with everything), so two independent
 * stores would each POST their own half and the second write would delete the
 * first one's filters. One list, two views over it.
 * Persistence: `GET`/`POST /api/filters`, per-user since the profile landed
 * (server/UserConfig.cs — two people on a repo have different questions to ask
 * of the same records), with `localStorage['bugdesk.filters']` as an OFFLINE
 * MIRROR. Every successful load/save writes the mirror, and a failed bridge call
 * falls back to it so a stale bridge still leaves the UI usable. The failure is
 * logged, never silently swallowed.
 *
 * PROJECT — `views` in the committed `.bugdesk/project.json`, through
 * `/api/project/views`, saved one view at a time like the project dashboards
 * (server/ProjectConfig.cs): a change shows in the Changes pane and is committed
 * with the rest. No offline mirror: a project view that could not be written is
 * an error the person must see, not a local copy that drifts from the repo.
 * `projectBroken()` says why the list cannot be read, and nothing is saved to it
 * then.
 *
 * A view is `{ id, scope, place, label, icon, expr, layout?, builtin: false }`.
 * `layout: 'flat'` lists the matches alone, without the tree around them (a
 * backlog view); no `layout` is the tree, which is what every view was before.
 * `levels` (a tree) is how many levels it opens with, 1 the top level alone;
 * none is every level. `columns` lists the column keys the view shows, in order (`ref`, `title`,
 * `parent`, `cf.booking_id`…); none is the table's defaults. Keys, not
 * positions, so a field added to the schema never shifts what a view shows.
 * `formulas` are the view's own columns, worked out from each record:
 * `[{ id, label, formula }]`, shown as the column `fx.<id>`. `groupBy` (a flat
 * list) is the column key its rows are grouped by; `totals` ('sum', 'avg',
 * 'min' or 'max') adds a total of every number column, per group and last. Ids differ
 * by place (`f…` personal, `v…` project), so one id names one view. A view can
 * be copied to the other place (`copyFilter`): the copy gets a new id.
 *
 * Filters saved before scopes existed have none; they are read as 'bugs', which
 * is what they were — the backlog did not exist when they were written.
 */

import { apiUrl, CONFIG } from './instance.js';

// Per STORE: every project and the tracker are served from one origin, so one
// key would hand one project's filters to the next when the bridge is down.
const STORAGE_KEY = `bugdesk.filters${CONFIG.store?.base ? `:${CONFIG.store.base}` : ''}`;
export const SCOPES = ['bugs', 'backlog'];
export const PLACES = ['project', 'personal'];
const DEFAULT_SCOPE = 'bugs';

let _filters = [];               // personal
let _project = [];               // project
let _projectBroken = null;
const _subs = new Set();

function notify() {
    for (const cb of Array.from(_subs)) {
        try { cb(_filters); } catch (err) { console.warn('[bugdesk] filters subscriber failed', err); }
    }
}

/** A tree view's levels: a whole number from 1, else null (every level). */
function levelCount(n) {
    const v = Number(n);
    return Number.isInteger(v) && v >= 1 ? v : null;
}

/** A view's column keys: strings, each once, at least one — else null. */
function columnList(list) {
    if (!Array.isArray(list)) return null;
    const out = [...new Set(list.filter((k) => typeof k === 'string' && k.trim()).map((k) => k.trim()))];
    return out.length ? out : null;
}

/** A view's formula columns: `{ id, label, formula }`, each id once and
 *  usable in a column key, a label and a formula — else left out; null
 *  when none is left. At most 32, as the bridge works out. */
export function formulaList(list) {
    if (!Array.isArray(list)) return null;
    const seen = new Set();
    const out = [];
    for (const x of list) {
        const id = String(x?.id || '').trim();
        const label = String(x?.label || '').trim();
        const formula = String(x?.formula || '').trim();
        if (!/^[a-z][a-z0-9_]{0,39}$/.test(id) || !label || !formula || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, label, formula });
        if (out.length === 32) break;
    }
    return out.length ? out : null;
}

/** A column key to group by, or null. */
const groupKey = (k) => (typeof k === 'string' && /^[a-z][\w.-]{0,80}$/i.test(k.trim()) ? k.trim() : null);
/** How totals add up, or null for none. */
const totalsHow = (t) => (['sum', 'avg', 'min', 'max'].includes(t) ? t : null);

function normalize(f, i, place = 'personal') {
    const scope = SCOPES.includes(f?.scope) ? f.scope : DEFAULT_SCOPE;
    return {
        id: String(f?.id || `${place === 'project' ? 'v' : 'f'}${Date.now().toString(36)}${i}`),
        scope,
        place,
        label: String(f?.label || 'Untitled view'),
        icon: String(f?.icon || 'filter_alt'),
        expr: f?.expr && typeof f.expr === 'object' ? f.expr : { kind: 'group', op: 'AND', children: [] },
        ...(f?.layout === 'flat' ? { layout: 'flat' } : {}),
        ...(columnList(f?.columns) ? { columns: columnList(f.columns) } : {}),
        ...(levelCount(f?.levels) ? { levels: levelCount(f.levels) } : {}),
        ...(formulaList(f?.formulas) ? { formulas: formulaList(f.formulas) } : {}),
        ...(groupKey(f?.groupBy) ? { groupBy: groupKey(f.groupBy) } : {}),
        ...(totalsHow(f?.totals) ? { totals: f.totals } : {}),
        builtin: false,
    };
}
const normalizeAll = (list, place = 'personal') =>
    (Array.isArray(list) ? list.filter((f) => f && typeof f === 'object').map((f, i) => normalize(f, i, place)) : []);

/** What is written: no `place` (the file says where it is) and no `builtin`. */
const stored = ({ id, scope, label, icon, expr, layout, columns, levels, formulas, groupBy, totals }) =>
    ({ id, scope, label, icon, expr, ...(layout === 'flat' ? { layout } : {}), ...(columns ? { columns } : {}),
        ...(levelCount(levels) ? { levels: levelCount(levels) } : {}),
        ...(formulaList(formulas) ? { formulas: formulaList(formulas) } : {}),
        ...(groupKey(groupBy) ? { groupBy: groupKey(groupBy) } : {}),
        ...(totalsHow(totals) ? { totals } : {}) });

function readMirror() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    try {
        return normalizeAll(JSON.parse(raw));
    } catch (err) {
        // Corrupt mirror: report it and start clean rather than wedging the UI.
        console.warn('[bugdesk] discarding unreadable filter mirror', err);
        localStorage.removeItem(STORAGE_KEY);
        return [];
    }
}
const writeMirror = (list) => localStorage.setItem(STORAGE_KEY, JSON.stringify(list.map(stored)));

async function call(path, init = {}) {
    const res = await fetch(apiUrl(path), {
        ...init,
        headers: { 'content-type': 'application/json', accept: 'application/json' },
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(j?.error || `the server answered ${res.status}`);
    return j;
}

/** Take the server's whole project list. */
function takeProject(j) {
    _project = normalizeAll(j.views, 'project');
    _projectBroken = j.broken || null;
}

async function loadPersonal() {
    try {
        const res = await fetch(apiUrl('/filters'), { headers: { accept: 'application/json' } });
        if (!res.ok) throw new Error(`GET /api/filters → ${res.status}`);
        const j = await res.json();
        if (!Array.isArray(j.filters)) throw new Error('bridge returned no filters array');
        _filters = normalizeAll(j.filters);
        writeMirror(_filters);
    } catch (err) {
        console.warn('[bugdesk] filter bridge unavailable, using local mirror:', err.message);
        _filters = readMirror();
    }
}

/** Read the project views again (a pull may have changed project.json). Ends
 *  with a notify(). A project view that cannot be read leaves the list empty and
 *  says why in `projectBroken()`. */
export async function loadProjectViews() {
    try { takeProject(await call('/project/views')); }
    catch (err) {
        _project = [];
        _projectBroken = `they could not be loaded (${err.message})`;
    }
    notify();
    return _project;
}

/** Fetch both places' views and populate the live store. Safe to call
 *  repeatedly — it always ends with a notify(). */
export async function loadFilters() {
    await Promise.all([
        loadPersonal(),
        call('/project/views').then(takeProject, (err) => {
            _project = [];
            _projectBroken = `they could not be loaded (${err.message})`;
        }),
    ]);
    notify();
    return _filters;
}

/** Why the project views cannot be read or written, or null. */
export const projectBroken = () => _projectBroken;

/** The saved views of one scope: the project's, then your own. `place` keeps
 *  one of the two. A fresh array — callers must not mutate the backing lists. */
export const listFilters = (scope = DEFAULT_SCOPE, place = null) => [
    ...(place === 'personal' ? [] : _project.filter((f) => f.scope === scope)),
    ...(place === 'project' ? [] : _filters.filter((f) => f.scope === scope)),
];

/** Resolve a saved view id, or a builtin key from the supplied list. */
export function getFilter(id, builtins = []) {
    if (!id) return undefined;
    return builtins.find((b) => b.key === id) || _project.find((f) => f.id === id) || _filters.find((f) => f.id === id);
}

const newId = (place = 'personal') =>
    `${place === 'project' ? 'v' : 'f'}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Push the WHOLE personal list — every scope — to the bridge; the mirror is
 *  written first so an offline save still survives a reload. */
async function persist() {
    writeMirror(_filters);
    try {
        const res = await fetch(apiUrl('/filters'), {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ filters: _filters.map(stored) }),
        });
        if (!res.ok) throw new Error(`POST /api/filters → ${res.status}`);
        const j = await res.json();
        if (!Array.isArray(j.filters)) throw new Error('bridge returned no filters array');
        _filters = normalizeAll(j.filters);
        writeMirror(_filters);
    } catch (err) {
        console.warn('[bugdesk] filters not persisted to the bridge (local mirror kept):', err.message);
    }
}

/**
 * Create (falsy id) or update a saved view; returns the stored record. It is
 * kept where `filter.place` says, else where the view with its id already is,
 * else with your own. A project view that cannot be written throws.
 */
export async function saveFilter(filter, scope = DEFAULT_SCOPE) {
    const existing = filter?.id ? getFilter(filter.id) : undefined;
    const place = PLACES.includes(filter?.place) ? filter.place : (existing?.place || 'personal');
    const id = filter?.id || newId(place);
    const rec = normalize({ ...filter, id, scope: filter?.scope || scope }, 0, place);
    if (place === 'project') {
        if (_projectBroken) throw new Error(`project views ${_projectBroken}; nothing is saved to them until project.json is fixed`);
        takeProject(await call('/project/views', { method: 'POST', body: JSON.stringify({ view: stored(rec) }) }));
        notify();
        return _project.find((f) => f.id === id) || rec;
    }
    const at = _filters.findIndex((f) => f.id === id);
    if (at >= 0) _filters[at] = rec; else _filters.push(rec);
    await persist();
    notify();
    return _filters.find((f) => f.id === id) || rec;
}

/** Remove a saved view (builtin keys are not deletable and are ignored). */
export async function deleteFilter(id) {
    if (_project.some((f) => f.id === id)) {
        takeProject(await call(`/project/views/${encodeURIComponent(id)}`, { method: 'DELETE' }));
        notify();
        return;
    }
    const at = _filters.findIndex((f) => f.id === id);
    if (at < 0) return;
    _filters.splice(at, 1);
    await persist();
    notify();
}

/** `label`, or `label (copy)`, `label (copy 2)`… — the first no view of `list` has. */
export function freeLabel(label, list) {
    const taken = new Set(list.map((f) => f.label.trim().toLowerCase()));
    const base = String(label || 'Untitled view').trim();
    if (!taken.has(base.toLowerCase())) return base;
    for (let n = 1; ; n++) {
        const next = `${base} (copy${n === 1 ? '' : ` ${n}`})`;
        if (!taken.has(next.toLowerCase())) return next;
    }
}

/**
 * Copy a saved view (or a builtin from `builtins`) to `place`: a project view
 * into your own, one of yours into the project's. The source stays as it is; the
 * copy gets a new id and a label no view of its scope there has. Returns it.
 */
export async function copyFilter(keyOrId, place, builtins = []) {
    const src = getFilter(keyOrId, builtins);
    if (!src || !PLACES.includes(place)) return undefined;
    const scope = src.scope || DEFAULT_SCOPE;
    return saveFilter({
        id: '', scope, place, icon: src.icon || 'filter_alt',
        label: freeLabel(src.label, listFilters(scope, place)),
        expr: JSON.parse(JSON.stringify(src.expr || { kind: 'group', op: 'AND', children: [] })),
        layout: src.layout,
        columns: src.columns,
        levels: src.levels,
        formulas: src.formulas ? JSON.parse(JSON.stringify(src.formulas)) : undefined,
        groupBy: src.groupBy,
        totals: src.totals,
    }, scope);
}

/** In-memory draft copy of a builtin OR a saved view: deep-cloned expr,
 *  " (copy)" label, NO id — nothing is persisted until saveFilter() is called.
 *  It goes where the source is (a builtin's: your own). This is the "copy a
 *  builtin into one of my own" path. */
export function duplicateFilter(keyOrId, builtins = [], scope = DEFAULT_SCOPE) {
    const src = getFilter(keyOrId, builtins);
    if (!src) return undefined;
    return {
        id: '',
        scope: src.scope || scope,
        place: src.builtin ? 'personal' : (src.place || 'personal'),
        label: `${src.label} (copy)`,
        icon: src.icon || 'filter_alt',
        expr: JSON.parse(JSON.stringify(src.expr || { kind: 'group', op: 'AND', children: [] })),
        layout: src.layout,
        columns: src.columns,
        levels: src.levels,
        formulas: src.formulas ? JSON.parse(JSON.stringify(src.formulas)) : undefined,
        groupBy: src.groupBy,
        totals: src.totals,
        builtin: false,
    };
}

/** Subscribe to store changes; returns the unsubscribe function. */
export function onFiltersChanged(cb) {
    _subs.add(cb);
    return () => _subs.delete(cb);
}
