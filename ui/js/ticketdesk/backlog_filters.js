/**
 * ticketdesk/backlog_filters.js — the BACKLOG's filter vocabulary.
 *
 * The sibling of ./filters.js over the second store, sharing FlexDesk's filter
 * model (./filter_engine.js) and the saved-filter list (./filter_store.js, scope
 * 'backlog'). The questions you ask of a backlog are not the questions you ask
 * of a bug queue — there is no severity, and there IS a hierarchy — so the
 * field catalogue is entirely its own.
 *
 * Two fields exist only because of the hierarchy, and they are the ones that
 * make the tree navigable by query rather than only by scrolling:
 *
 *   `epic`   the OWNING epic of any item, however deep. `Epic is EPIC-0001`
 *            selects a whole work package — the epic, its stories and their
 *            tasks — which is what "scope the board to this epic" means.
 *   `project` the same one level up, for tracker mode.
 *   `depth`  how far down the tree a row sits, so "only top-level things" is
 *            expressible without naming types.
 *
 * `dueState` is the other derived field, and the one TRACKER mode turns on:
 * "overdue" as a single clause rather than date arithmetic the user rebuilds
 * every week, computed once on load so every surface means the same thing by it.
 *
 * The BUILTIN VIEWS differ by mode — a manager chasing work does not groom a
 * backlog — but the FIELD CATALOGUE does not: a filter someone saved in one
 * mode has to keep resolving in the other.
 *
 * `phase` and `epic` take their options from the LIVE store: both vocabularies
 * are data, not constants, and a filter editor offering last-reload's phases is
 * worse than one offering none. `options` is a getter for exactly that reason.
 */

import { emptyFilter } from '@flexdesk/widgets';
import { createFilterModel } from './filter_engine.js';
import {
    customFields, customFilterFields, detailTypes, isSnoozed, markHiddenFilterFields, offeredTypes, recordTypes, resolutionCatalogue, snoozeConfigured,
    statusOptions, typeInfo,
} from './schema.js';
import {
    copyFilter as storeCopy, deleteFilter as storeDelete, duplicateFilter as storeDuplicate,
    getFilter as storeGet, listFilters as storeList, saveFilter as storeSave,
} from './filter_store.js';
import { ASSIGNEES, HUMAN_AUTHOR, AGENT_AUTHOR } from './data.js';
import {
    DUE_LABEL, ITEMS, PHASES, TRACKER, isClosedItem, typeLabelOf,
} from './backlog_data.js';

export const SCOPE = 'backlog';

/** Every item of one type currently in the store, as `{ value: 'EPIC-0001' }`. */
const refOptionsFor = (type) => ITEMS
    .filter((i) => i.type === type)
    .map((i) => ({ value: i.ref, label: `${i.ref} — ${i.title}` }));
const epicOptions = () => refOptionsFor('epic');

export const FILTER_FIELDS = [
    { key: 'ref', label: 'Reference', type: 'text', get: (i) => i.ref || '' },
    {
        // Every type that may be filed here, and every RETIRED one too
        // (STORY-0067): a retired type makes no new records, but the ones it
        // has are still open work that someone has to be able to list — and a
        // view or a tile saved on it before it was retired still loads.
        // Read from the table when asked, not at load (STORY-0068), as the
        // status and resolution enums below are.
        key: 'type', label: 'Type', type: 'enum',
        get options() {
            // An allocation or booking is never offered under New, but a view
            // may list them (`Type is Allocation`: see detailTypesAsked).
            const offered = [...offeredTypes('backlog').map((t) => t.name), ...detailTypes('backlog')];
            return recordTypes('backlog').filter((t) => offered.includes(t.name) || t.retired)
                .map((t) => ({ value: t.name, label: t.retired ? `${typeLabelOf(t.name)} (retired)` : typeLabelOf(t.name) }));
        },
        get: (i) => i.type || '',
    },
    {
        // The built-in vocabulary, then the project's own, a type of the
        // project's own's statuses among them, each with its label.
        key: 'status', label: 'Status', type: 'enum',
        get options() { return statusOptions('backlog'); },
        get: (i) => i.status || '',
    },
    {
        // Done or dropped, AND everything under it too — see markFinished in
        // ./backlog_data.js. What the open views and "Closed" are built on, so
        // an epic closed early stays visible while its stories are not.
        key: 'finished', label: 'Finished', type: 'enum',
        options: [{ value: 'no', label: 'no — it or something under it is open' },
                  { value: 'yes', label: 'yes — it and everything under it is done' }],
        get: (i) => i.finished || 'no',
    },
    {
        // Its OWN status is finished — done, dropped, or a finished custom
        // status. `finished` above also asks about everything under it.
        key: 'ownFinished', label: 'Finished (itself)', type: 'enum',
        options: [{ value: 'no', label: 'no' }, { value: 'yes', label: 'yes' }],
        get: (i) => (isClosedItem(i) ? 'yes' : 'no'),
    },
    {
        // "Snooze until" still ahead (TASK-0004); 'no' where the type has no such field.
        key: 'snoozed', label: 'Snoozed', type: 'enum',
        options: [{ value: 'no', label: 'no' }, { value: 'yes', label: 'yes' }],
        get: (i) => (isSnoozed('backlog', i.type, i.fields) ? 'yes' : 'no'),
    },
    { key: 'title', label: 'Title', type: 'text', suggest: false, get: (i) => i.title || '' },
    {
        key: 'phase', label: 'Phase', type: 'enum',
        get options() { return PHASES; },
        get: (i) => i.phaseLabel || '',
    },
    {
        // The whole work package, at any depth — an epic answers for itself.
        // On a chart axis the ref alone (`refTicks`); its title is in the hover.
        key: 'epic', label: 'Epic', type: 'enum', refTicks: true,
        get options() { return epicOptions(); },
        get: (i) => i.epicRef || '',
    },
    {
        // The whole project, at any depth — the tracker's equivalent of `epic`
        // one level up, and what "everything I am tracking for this client"
        // resolves to as a single clause.
        key: 'project', label: 'Project', type: 'enum', refTicks: true,
        get options() { return refOptionsFor('project'); },
        get: (i) => i.projectRef || '',
    },
    { key: 'parent', label: 'Parent', type: 'text', get: (i) => i.parentRef || '' },
    { key: 'parentTitle', label: 'Parent title', type: 'text', get: (i) => i.parentTitle || '' },
    { key: 'depth', label: 'Depth', type: 'number', get: (i) => i.depth || 0 },
    {
        key: 'assignee', label: 'Assignee', type: 'enum',
        // Read when used: the roster grows while the page is open (STORY-0076).
        get options() { return [...ASSIGNEES, 'none']; },
        get: (i) => i.assignee || 'none',
    },
    {
        // Who is following it up, as opposed to who is doing it. The pair is
        // what makes "what did I hand out" a question with an answer.
        key: 'reporter', label: 'Reporter', type: 'enum',
        // Read when used: the roster grows while the page is open (STORY-0076).
        get options() { return [...ASSIGNEES, 'none']; },
        get: (i) => i.reporter || 'none',
    },
    { key: 'due', label: 'Target date', type: 'date', get: (i) => i.due || '' },
    {
        // The DERIVED standing of that date, so "overdue" is one clause rather
        // than a date arithmetic expression the user has to rebuild each week —
        // and so every surface means the same thing by it. Recomputed on load
        // (see mapItem), not at query time: an item's state must not change
        // under a filter halfway through a session.
        key: 'dueState', label: 'Due', type: 'enum',
        options: Object.entries(DUE_LABEL).map(([value, label]) => ({ value, label })),
        get: (i) => i.dueState || 'none',
    },
    { key: 'points', label: 'Estimate', type: 'number', get: (i) => i.points },
    {
        // How it ended (STORY-0050): '' — "none" — while it has not.
        key: 'resolution', label: 'Resolution', type: 'enum',
        // The store's whole catalogue (the record-type table's resolutions).
        get options() { return [...resolutionCatalogue('backlog').map((r) => ({ value: r.name, label: r.label })), { value: 'none', label: 'none' }]; },
        get: (r) => r.resolution || 'none',
    },
    { key: 'subsystem', label: 'Subsystem', type: 'text', get: (i) => i.subsystem || '' },
    { key: 'labels', label: 'Labels', type: 'set', get: (i) => Array.isArray(i.labels) ? i.labels : [] },
    { key: 'children', label: 'Children', type: 'number', get: (i) => i.children || 0 },
    { key: 'criteriaTotal', label: 'Criteria', type: 'number', get: (i) => i.criteriaTotal || 0 },
    { key: 'criteriaDone', label: 'Criteria met', type: 'number', get: (i) => i.criteriaDone || 0 },
    { key: 'created', label: 'Created', type: 'date', get: (i) => i.created || '' },
    { key: 'updated', label: 'Updated', type: 'date', get: (i) => i.updated || '' },
    { key: 'comments', label: 'Comments', type: 'number', get: (i) => i.comments || 0 },
    {
        key: 'lastCommentAuthor', label: 'Last comment by', type: 'enum',
        // Read when used: the roster grows while the page is open (STORY-0076).
        get options() { return [...ASSIGNEES, 'none']; },
        get: (i) => i.lastCommentAuthor || 'none',
    },
    // The project's own fields — see ./schema.js.
    ...customFilterFields('backlog'),
    // The same fields read off the allocations and bookings under a record.
    ...detailFilterFields(),
];
markHiddenFilterFields('backlog', FILTER_FIELDS);

/**
 * A record's allocations and bookings, by their own fields (STORY-0083): for
 * every field the project gave the Allocation type (or Booking, or any type
 * with no lifecycle), "Allocation › Booking ID" on the record they sit
 * DIRECTLY under — the values its allocations hold there, as a set. So
 * `Allocation › Booking ID has a value` is every story with at least one
 * allocation carrying one, and `contains 4711` the one that carries 4711.
 * The planning fields (commitment, grain, start…) are left out only where the
 * project removed them; they are fields like the others.
 */
function detailFilterFields() {
    const out = [];
    for (const type of detailTypes('backlog')) {
        const info = typeInfo('backlog', type);
        const label = info?.label || type;
        for (const f of customFields('backlog', type)) {
            out.push({
                key: `detail.${type}.${f.name}`,
                label: `${label} › ${f.label || f.name}`,
                type: 'set',
                group: info?.plural || `${label}s`,
                get: (i) => (i.details || [])
                    .filter((d) => d.type === type)
                    .map((d) => String(d.fields?.[f.name] ?? '').trim())
                    .filter(Boolean),
            });
        }
    }
    return out;
}

/**
 * The types with no lifecycle (allocations, bookings) a view asks for BY NAME:
 * a `Type is` or `Type is one of` condition naming one, outside a negated
 * group. Those are the views that list such records; every other view leaves
 * them out, as before (see `listed` in ./backlog_data.js).
 */
export function detailTypesAsked(expr) {
    const details = new Set(detailTypes('backlog'));
    const out = new Set();
    const walk = (n) => {
        if (!n || typeof n !== 'object') return;
        if (n.kind === 'group') { if (!n.negate) (n.children || []).forEach(walk); return; }
        if (n.kind !== 'clause' || n.field !== 'type' || !['is', 'one_of'].includes(n.op)) return;
        for (const v of Array.isArray(n.value) ? n.value : [n.value]) if (details.has(v)) out.add(v);
    };
    walk(expr);
    return out;
}

// The value box of a text or labels condition offers what the items hold (live search).
export const MODEL = createFilterModel({ fields: FILTER_FIELDS, noun: 'item', rows: () => ITEMS });

export const {
    matcherFor, describeFilter, validateFilter, evaluateFilter,
} = MODEL;

const clause = (field, op, value) => ({ kind: 'clause', field, op, value });
const and = (...children) => ({ kind: 'group', op: 'AND', children });

/* ── builtin views ───────────────────────────────────────────────────
 *
 * Rail order IS this order. These were hand-written predicates ("BACKLOG_VIEWS")
 * until the backlog got the same expression editor the bug queue has; expressing
 * them as ASTs is what makes "duplicate this and tweak it" a data operation
 * rather than a feature request. */

// Its own status is not finished — `done`, `dropped`, or a project's own
// finished status (Settings › Record types), which a status list would miss.
const OPEN = clause('ownFinished', 'is', 'no');
/** Not FINISHED: open itself, or holding anything still open. What the views
 *  that list "the work" use — a project, epic or story stays in them until it
 *  and everything under it is done. OPEN (its own status) is for the views
 *  about one record's own work: on me, nobody on it, no date. */
const ACTIVE = clause('finished', 'is', 'no');
const FINISHED = clause('finished', 'is', 'yes');
/** The open views leave a snoozed item out until its day (TASK-0004) — only
 *  where the project carries the field, so nothing changes elsewhere. */
const AWAKE = snoozeConfigured('backlog') ? [clause('snoozed', 'is', 'no')] : [];
const SNOOZED_VIEW = {
    key: 'snoozed', label: 'Snoozed', icon: 'snooze', builtin: true,
    expr: { kind: 'group', op: 'AND', children: [clause('snoozed', 'is', 'yes')] },
};

/**
 * TRACKER views. A different job asks different questions: a manager following
 * up work handed to other people does not groom a backlog, so "Needs
 * refinement" and "Ready to start" are not on this rail — and the two questions
 * a plain backlog cannot ask at all, "what is late" and "what has nobody
 * committed to a date for", lead it.
 *
 * `Unassigned` and `No target date` are deliberately near the top. They are the
 * holes in the tracker itself, and a tool that only reports the work it knows
 * about is most confident exactly where it is least complete.
 */
const TRACKER_FILTERS = [
    {
        key: 'overdue', label: 'Overdue', icon: 'running_with_errors', builtin: true,
        expr: and(clause('dueState', 'is', 'overdue')),
    },
    {
        key: 'duesoon', label: 'Due this week', icon: 'event_upcoming', builtin: true,
        expr: and(clause('dueState', 'one_of', ['today', 'soon'])),
    },
    {
        key: 'active', label: 'In progress', icon: 'bolt', builtin: true,
        expr: and(clause('status', 'is', 'in-progress')),
    },
    {
        key: 'unassigned', label: 'Nobody on it', icon: 'person_off', builtin: true,
        expr: and(OPEN, clause('assignee', 'is', 'none')),
    },
    {
        key: 'undated', label: 'No target date', icon: 'event_busy', builtin: true,
        expr: and(OPEN, clause('dueState', 'is', 'none')),
    },
    {
        key: 'byme', label: 'Assigned by me', icon: 'outbound', builtin: true,
        // Reporter, not assignee: "what I handed out", which is the whole
        // premise of the mode. Items written before `reporter` existed carry
        // none, which is why this is a view rather than a global scope.
        expr: and(OPEN, clause('reporter', 'is', HUMAN_AUTHOR)),
    },
    {
        key: 'mine', label: 'On me', icon: 'person', builtin: true,
        expr: and(OPEN, clause('assignee', 'is', HUMAN_AUTHOR)),
    },
    {
        key: 'projects', label: 'Projects', icon: 'folder_special', builtin: true,
        expr: and(clause('type', 'is', 'project')),
    },
    {
        key: 'board', label: 'Everything open', icon: 'list', builtin: true,
        expr: and(ACTIVE, ...AWAKE),
    },
    SNOOZED_VIEW,
    { key: 'all', label: 'Everything', icon: 'list_alt', builtin: true, expr: emptyFilter() },
    {
        key: 'done', label: 'Closed', icon: 'check_circle', builtin: true,
        expr: and(FINISHED),
    },
];

const BACKLOG_FILTERS = [
    {
        key: 'board', label: 'Backlog', icon: 'workspaces', builtin: true,
        expr: and(ACTIVE, ...AWAKE),
    },
    SNOOZED_VIEW,
    { key: 'all', label: 'Everything', icon: 'list', builtin: true, expr: emptyFilter() },
    {
        key: 'unrefined', label: 'Needs refinement', icon: 'pending_actions', builtin: true,
        // Tasks never pass through `refined` (see LADDERS in ./backlog_data.js),
        // so a draft task is not waiting on refinement and does not belong in
        // the queue of things to groom.
        expr: and(clause('status', 'is', 'draft'), clause('type', 'none_of', ['task'])),
    },
    {
        key: 'ready', label: 'Ready to start', icon: 'task_alt', builtin: true,
        expr: and(clause('status', 'one_of', ['refined', 'draft']), clause('type', 'none_of', ['epic'])),
    },
    {
        key: 'active', label: 'In progress', icon: 'bolt', builtin: true,
        expr: and(clause('status', 'is', 'in-progress')),
    },
    {
        key: 'review', label: 'In review', icon: 'rate_review', builtin: true,
        expr: and(clause('status', 'is', 'review')),
    },
    {
        key: 'epics', label: 'Epics', icon: 'workspaces', builtin: true,
        expr: and(clause('type', 'is', 'epic')),
    },
    {
        key: 'mine', label: 'On me', icon: 'person', builtin: true,
        expr: and(clause('assignee', 'is', HUMAN_AUTHOR)),
    },
    {
        key: 'agent', label: `On ${AGENT_AUTHOR}`, icon: 'smart_toy', builtin: true,
        expr: and(clause('assignee', 'is', AGENT_AUTHOR)),
    },
    {
        key: 'done', label: 'Done', icon: 'check_circle', builtin: true,
        expr: and(FINISHED),
    },
];

/** The rail's views for this deployment. Rail order IS this order. */
export const BUILTIN_FILTERS = TRACKER ? TRACKER_FILTERS : BACKLOG_FILTERS;

/* `board` is the key both sets share, so a saved tile layout or a restored tab
 * pointing at it resolves in either mode — to "Backlog" or to "Everything
 * open", which are the same question asked of two different stores. */
export const DEFAULT_FILTER = 'board';

/* ── scope-bound store access ────────────────────────────────────── */

/** The saved views: the project's, then your own; `place` keeps one of them. */
export const listFilters = (place = null) => storeList(SCOPE, place);
export const getFilter = (id) => storeGet(id, BUILTIN_FILTERS);
export const saveFilter = (filter) => storeSave(filter, SCOPE);
export const deleteFilter = (id) => storeDelete(id);
export const duplicateFilter = (keyOrId) => storeDuplicate(keyOrId, BUILTIN_FILTERS, SCOPE);
/** Copy a view (a builtin too) into the project's views or your own. */
export const copyFilter = (keyOrId, place) => storeCopy(keyOrId, place, BUILTIN_FILTERS);

/** Builtin key OR saved id → a renderable view model. An unknown id (deleted
 *  filter, stale restored tab) degrades to the default rather than throwing — a
 *  layout restore must never be able to break the page. */
export function resolveFilter(key) {
    const f = getFilter(key) || getFilter(DEFAULT_FILTER);
    return {
        key: f.key || f.id,
        label: f.label,
        icon: f.icon || 'filter_alt',
        expr: f.expr,
        // 'flat' lists the matches alone; anything else is the tree.
        layout: f.layout === 'flat' ? 'flat' : 'tree',
        // The column keys it shows, in order, or null for the defaults.
        columns: Array.isArray(f.columns) && f.columns.length ? f.columns : null,
        // How many levels a tree opens with; 0 is every level.
        levels: Number.isInteger(f.levels) && f.levels >= 1 ? f.levels : 0,
        // Its own columns, each a formula worked out from the record.
        formulas: Array.isArray(f.formulas) ? f.formulas : [],
        // Grouped by a column (a flat list), and totals ('' for none).
        groupBy: f.groupBy || null,
        totals: f.totals || '',
        builtin: !!f.builtin,
        adhoc: false,
        match: matcherFor(f.expr),
        asked: detailTypesAsked(f.expr),
    };
}

/** An unsaved expression (a rail epic click, a context-menu "filter by this
 *  cell") dressed up as a view model. No key, so nothing looks it up. */
export function adhocFilter(expr, label) {
    return {
        key: null,
        label: label || describeFilter(expr) || 'Ad-hoc filter',
        icon: 'filter_alt',
        expr, layout: 'tree', columns: null, levels: 0, formulas: [], groupBy: null, totals: '', builtin: false, adhoc: true, match: matcherFor(expr),
        asked: detailTypesAsked(expr),
    };
}

/** The expression that selects one whole work package. */
export const epicExpr = (ref) => and(clause('epic', 'is', ref));

/** The same, one level up: everything under one project, at any depth — minus
 *  what is FINISHED, like "Everything open": a project is opened to see what is
 *  still to do. The clause is an ordinary one in the filter editor, so removing
 *  it brings the finished work back. */
export const projectExpr = (ref) => and(ACTIVE, clause('project', 'is', ref));

/** Everything on one person's plate, open. What a dashboard row navigates to. */
export const assigneeExpr = (name) => and(OPEN, clause('assignee', 'is', name || 'none'));

/** One due standing, e.g. everything overdue. */
export const dueStateExpr = (state) => and(clause('dueState', 'is', state));
