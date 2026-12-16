/**
 * ticketdesk/filters.js — the BUG queue's filter vocabulary.
 *
 * The expression language is FlexDesk's filter model, bound to BugDesk's words in
 * ./filter_engine.js, and saved filters are kept by ./filter_store.js: the backlog
 * needs both over a completely different set of fields (see ./backlog_filters.js).
 * What is here is the part that is genuinely about BUGS: which fields you can ask
 * about, and the builtin filters the rail offers.
 *
 * The exports are bound to the bug model and the 'bugs' store scope, so a page
 * of the bug UI names neither.
 */

import {
    builtinStatusNames, customFilterFields, isFinished, isSnoozed, markHiddenFilterFields, recordTypes, resolutionCatalogue,
    snoozeConfigured, statusOptions, storeStatuses,
} from './schema.js';
import { emptyFilter } from '@flexdesk/widgets';
import { createFilterModel } from './filter_engine.js';
import {
    copyFilter as storeCopy, deleteFilter as storeDelete, duplicateFilter as storeDuplicate,
    getFilter as storeGet, listFilters as storeList,
    loadFilters, onFiltersChanged, saveFilter as storeSave,
} from './filter_store.js';
import { ASSIGNEES, HUMAN_AUTHOR, AGENT_AUTHOR, TICKETS } from './data.js';

export { loadFilters, onFiltersChanged };

export const SCOPE = 'bugs';

/* ── field catalogue ─────────────────────────────────────────────────
 *
 * One entry per comparable field of a mapped ticket. `get(t)` pulls the
 * COMPARABLE value, which is not always the display value: `status` reads the
 * raw machine status (open/investigation/testing/closed) rather than the
 * humanised label, `updated` reads t.sla (BugDesk has no SLA — that column
 * carries `updated`), and lastCommentAuthor collapses null to the sentinel
 * 'none' so "nobody has commented" is a selectable enum option.
 *
 * The enums over the record-type table — type, status, resolution — are
 * GETTERS: they read the table each time they are asked (STORY-0068), as
 * everything that lists types does, rather than what it said at load. */

export const FILTER_FIELDS = [
    { key: 'id', label: 'Bug', type: 'text', get: (t) => t.id || '' },
    { key: 'pri', label: 'Priority', type: 'number', get: (t) => t.pri },
    {
        key: 'severity', label: 'Severity', type: 'enum',
        options: ['crash', 'high', 'medium', 'low'],
        get: (t) => t.severity || '',
    },
    {
        key: 'status', label: 'Status', type: 'enum',
        // The record-type table's: the four built-in, then the project's own
        // (Settings › Record types) — the statuses a bug type of the project's
        // own walks among them (STORY-0068). Read when asked, not at load.
        get options() { return statusOptions('bugs'); },
        get: (t) => t.rawStatus || '',
    },
    {
        // CHORE, not TASK: the word "task" belongs to the backlog store now
        // (epic → story → task), and one vocabulary meaning two things across
        // two stores is exactly the confusion this rename removes. The value on
        // disk is still `task`, so no existing bug file had to be rewritten —
        // see typeCode/typeLabelOf in ./data.js. The codes are the record-type
        // table's, one per bug type: BUG, REG and CHORE for the built-ins, and
        // a type of the project's own its own (STORY-0068). A built-in type is
        // its bare code, as it always was, so an unconfigured project's chart
        // by type still reads BUG / REG / CHORE (a tile's Type boxes name them
        // through typeLabelOf, as before); a type of the project's own carries
        // its label, so the editor, the boxes and a chart say "Incident". A
        // RETIRED type stays, marked: it files nothing new, but its bugs are
        // still there to be found, and a view saved on it still loads and
        // still shows what it asks for.
        key: 'type', label: 'Type', type: 'enum',
        get options() {
            return recordTypes('bugs').map((x) => {
                if (!x.custom) return x.code;   // a built-in type is never retired
                return { value: x.code, label: x.retired ? `${x.label} (retired)` : x.label };
            });
        },
        get: (t) => t.type || '',
    },
    {
        // Closed, or in a custom status whose category is finished (Settings ›
        // Record types). What the open views are built on, so a project's own
        // `wontfix` leaves them the way `closed` does.
        key: 'finished', label: 'Finished', type: 'enum',
        options: [{ value: 'no', label: 'no' }, { value: 'yes', label: 'yes' }],
        get: (t) => (isFinished('bugs', t.rawType || 'bug', t.rawStatus) ? 'yes' : 'no'),
    },
    {
        // "Snooze until" still ahead (TASK-0004). Always 'no' for a type that
        // does not carry the field, so it narrows nothing there.
        key: 'snoozed', label: 'Snoozed', type: 'enum',
        options: [{ value: 'no', label: 'no' }, { value: 'yes', label: 'yes' }],
        get: (t) => (isSnoozed('bugs', t.rawType || 'bug', t.fields) ? 'yes' : 'no'),
    },
    {
        // How it ended (STORY-0050): '' — "none" — while it has not.
        key: 'resolution', label: 'Resolution', type: 'enum',
        // The store's whole catalogue (the record-type table's resolutions).
        get options() { return [...resolutionCatalogue('bugs').map((r) => ({ value: r.name, label: r.label })), { value: 'none', label: 'none' }]; },
        get: (r) => r.resolution || 'none',
    },
    { key: 'summary', label: 'Summary', type: 'text', suggest: false, get: (t) => t.summary || '' },
    { key: 'subsystem', label: 'Subsystem', type: 'text', get: (t) => t.subsystem || '' },
    {
        key: 'assignee', label: 'Assignee', type: 'enum',
        options: ASSIGNEES,
        get: (t) => t.assignee || '',
    },
    {
        // Who filed it. An unrecorded reporter reads as you (see mapBug), so a
        // dashboard's "Assigned by me" scope (STORY-0047) keeps the bugs you
        // filed before the field existed.
        key: 'reporter', label: 'Reporter', type: 'enum',
        options: ASSIGNEES,
        get: (t) => t.reporter || HUMAN_AUTHOR,
    },
    { key: 'labels', label: 'Labels', type: 'set', get: (t) => Array.isArray(t.labels) ? t.labels : [] },
    { key: 'created', label: 'Created', type: 'date', get: (t) => t.created || '' },
    { key: 'updated', label: 'Updated', type: 'date', get: (t) => t.sla || '' },
    { key: 'comments', label: 'Comments', type: 'number', get: (t) => t.comments || 0 },
    {
        key: 'lastCommentAuthor', label: 'Last comment by', type: 'enum',
        // Read when used: the roster grows while the page is open (STORY-0076).
        get options() { return [...ASSIGNEES, 'none']; },
        get: (t) => t.lastCommentAuthor || 'none',
    },
    { key: 'lastCommentDate', label: 'Last comment', type: 'date', get: (t) => t.lastCommentDate || '' },
    // The project's own fields — see ./schema.js.
    ...customFilterFields('bugs'),
];
markHiddenFilterFields('bugs', FILTER_FIELDS);

// The value box of a text or labels condition offers what the bugs hold (live search).
export const MODEL = createFilterModel({ fields: FILTER_FIELDS, noun: 'bug', rows: () => TICKETS });

export const {
    matcherFor, describeFilter, validateFilter, evaluateFilter,
} = MODEL;

/* ── builtin filters ─────────────────────────────────────────────────
 *
 * The rail order IS this order. `key` is what routing props carry
 * (props.filter), and getFilter() resolves builtin keys as well as saved ids. */

export const BUILTIN_FILTERS = [
    {
        key: 'needs-reply', label: 'Needs my reply', icon: 'mark_chat_unread', builtin: true,
        expr: {
            kind: 'group', op: 'AND', children: [
                { kind: 'clause', field: 'lastCommentAuthor', op: 'is', value: AGENT_AUTHOR },
                { kind: 'clause', field: 'finished', op: 'is', value: 'no' },
            ],
        },
    },
    // The DEFAULT view (see DEFAULT_FILTER in pages.js). A closed bug is done
    // with — it should not be in the way of the queue you actually work from.
    // "All Bugs" below still means all, closed included.
    {
        key: 'active', label: 'Active', icon: 'pending', builtin: true,
        expr: { kind: 'group', op: 'AND', children: [
            { kind: 'clause', field: 'finished', op: 'is', value: 'no' },
            // A snoozed bug stays out until its day — only where the project
            // has the field, so a project without it sees the same view as ever.
            ...(snoozeConfigured('bugs') ? [{ kind: 'clause', field: 'snoozed', op: 'is', value: 'no' }] : []),
        ] },
    },
    { key: 'all', label: 'All Bugs', icon: 'inbox', builtin: true, expr: emptyFilter() },
    {
        key: 'open', label: 'Open', icon: 'fiber_new', builtin: true,
        expr: { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'status', op: 'is', value: 'open' }] },
    },
    {
        key: 'investigation', label: 'Investigation', icon: 'science', builtin: true,
        expr: { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'status', op: 'is', value: 'investigation' }] },
    },
    {
        key: 'testing', label: 'Testing', icon: 'bug_report', builtin: true,
        expr: { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'status', op: 'is', value: 'testing' }] },
    },
    // One view per custom status (Settings › Record types), beside the built-in
    // ones. A type of the project's own lists its whole lifecycle, built-in
    // words it reuses included: those have their view already.
    ...storeStatuses('bugs').filter((st) => !builtinStatusNames('bugs').includes(st.name)).map((st) => ({
        key: `status-${st.name}`, label: st.label || st.name, builtin: true,
        icon: { waiting: 'hourglass_top', finished: 'do_not_disturb_on' }[st.category] || 'radio_button_checked',
        expr: { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'status', op: 'is', value: st.name }] },
    })),
    {
        key: 'snoozed', label: 'Snoozed', icon: 'snooze', builtin: true,
        expr: { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'snoozed', op: 'is', value: 'yes' }] },
    },
    {
        key: 'closed', label: 'Closed', icon: 'check_circle', builtin: true,
        expr: { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'status', op: 'is', value: 'closed' }] },
    },
    {
        key: 'on-me', label: 'On me', icon: 'person', builtin: true,
        expr: { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'assignee', op: 'is', value: HUMAN_AUTHOR }] },
    },
    {
        key: 'on-agent', label: `On ${AGENT_AUTHOR}`, icon: 'smart_toy', builtin: true,
        expr: { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'assignee', op: 'is', value: AGENT_AUTHOR }] },
    },
    // Yours to move, by hand or by your agent: what the Bugs home's "On me or
    // my agent" lists (STORY-0048). A view rather than names in the tile, so a
    // home shared through project.json shows each person their own.
    {
        key: 'on-us', label: `On me or ${AGENT_AUTHOR}`, icon: 'group', builtin: true,
        expr: { kind: 'group', op: 'AND', children: [
            { kind: 'clause', field: 'assignee', op: 'one_of', value: [HUMAN_AUTHOR, AGENT_AUTHOR] },
            { kind: 'clause', field: 'finished', op: 'is', value: 'no' },
        ] },
    },
];

/* ── scope-bound store access ────────────────────────────────────────
 * Thin bindings so nothing in the bug UI has to pass 'bugs' around, or know
 * that the backlog's filters share the same list underneath. */

/** Everything still open on one person. What the Inspector's rows navigate to:
 *  a name is only useful if clicking it shows you the work behind the number. */
export const assigneeExpr = (name) => ({
    kind: 'group', op: 'AND', children: [
        { kind: 'clause', field: 'finished', op: 'is', value: 'no' },
        { kind: 'clause', field: 'assignee', op: 'is', value: name || '' },
    ],
});

/** The saved views: the project's, then your own; `place` keeps one of them. */
export const listFilters = (place = null) => storeList(SCOPE, place);
export const getFilter = (id) => storeGet(id, BUILTIN_FILTERS);
export const saveFilter = (filter) => storeSave(filter, SCOPE);
export const deleteFilter = (id) => storeDelete(id);
export const duplicateFilter = (keyOrId) => storeDuplicate(keyOrId, BUILTIN_FILTERS, SCOPE);
/** Copy a view (a builtin too) into the project's views or your own. */
export const copyFilter = (keyOrId, place) => storeCopy(keyOrId, place, BUILTIN_FILTERS);
