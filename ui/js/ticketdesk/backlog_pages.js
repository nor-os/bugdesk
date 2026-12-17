/**
 * ticketdesk/backlog_pages.js — BugDesk's backlog content kinds.
 *
 * Registered kinds:
 *   backlog   the tree/list of epics, stories and tasks (a view at a time)
 *   item      one backlog item: record, children, acceptance criteria, comments
 *
 * plus `mountBacklogRail`, the Backlog half of the left panel (see pages.js's
 * mountTicketNav for the Bugs half and the tab strip that switches them).
 *
 * WHY THIS IS A SEPARATE FILE FROM pages.js. The two stores answer different
 * questions and their pages share almost no logic — a bug queue is something you
 * interrogate (hence the filter AST, the expression editor, the per-column
 * filters), a backlog is something you walk down and refine. What they DO share
 * is the scaffold: `shell()` gives both the same breadcrumb strip, floating
 * action slot and scroll region, and `statusLine()` the same place to report to.
 * Both are imported from pages.js rather than reimplemented.
 *
 * REFINEMENT is the one workflow this page is built around. `refinementGaps()`
 * in ./backlog_data.js is the single definition of "refined enough"; the item
 * page LISTS the unmet rules instead of greying out a button, because "why can't
 * I mark this refined" is the question a disabled control always raises and
 * never answers. skills/backlog/SKILL.md applies the same rules.
 */

import { createTable, fileSlug } from './bd_table.js';
import { showContextMenu } from '@flexdesk/widgets';
import { renderMarkdown } from './markdown.js';
import { attachMarkdownEditor } from './md_editor.js';
import { attachTagInput } from './tag_input.js';
import { namespaceContent } from '../tiling/kind_taxonomy.js';
import { setKindPrefix } from '../core/page_config.js';
import { attachSelect, setRowVisible } from './select_field.js';
import { mountCustomFields } from './custom_fields.js';
import { isPlanRecord, mountAllocations, mountEffortList, placeholderChoices, planning, takesAllocations } from './planning.js';
import { mountCapacity } from './capacity.js';
import { mountBookingAssistant } from './booking_assistant.js';
import {
    authorsPhase as typeAuthorsPhase, customFields, displayValue, hasLifecycle, hiddenForAll, isCustomType, isHidden, offeredTypes, parentTypes, recordTypes, resolutionChoices,
    putDownStatus, roleOf, roleStatus, snoozeNotice, sortValue as schemaSortValue, startStatus, statusKnown, storeFields, typeColorAttrs, typeInfo,
    withCustomStatuses,
} from './schema.js';
import { actionsFor, defaultActions, duplicateAllowed, movesFor, planMove, resolutionField, typeActions, typeWithArticle } from './workflow.js';
import { canConvert, convertRecord, convertedBanner } from './convert.js';
import { landingStatus } from './retype.js';
import { attachAutosave, autosaveMode } from './autosave.js';
import { watchRecord } from './live.js';
import { attachParentPicker, attachRecordTypeahead, childTypesFor, openItemPicker, openRecordPicker } from './item_picker.js';
import { installRecordDragSource, markDragCell, openRecordAs } from './record_dnd.js';
import { confirmDelete } from './delete_item.js';
import { attachCommentEditing, editButtonHTML } from './comment_edit.js';
import { openFilterEditor } from './filter_editor.js';
import { openNewItem } from './new_item.js';
import { itemRecord, massActionBar } from './mass_actions.js';
import { paintRecordCount, publishRecordCount } from './record_count.js';
import { onFiltersChanged } from './filter_store.js';
import * as viewRail from './view_rail.js';
import { shell, statusLine } from './pages.js';
import { esc, formatStamp, initials, HUMAN_AUTHOR, TICKETS, assigneeChoices, loadData, rememberAssignee } from './data.js';
import {
    LINK_TYPES, linkTypeDef, linkTypeOptions, formatLink, linkRows, validateNewLink, withoutLink,
} from './links.js';
import { displayRef, formatRef, itemRefOf, parseKey, parseRef, refKey } from './refs.js';
import { allRows, canonRef, findRow, openRow, storesAvailable } from './records.js';
import { renderHistory } from './history.js';
import {
    BUILTIN_FILTERS, DEFAULT_FILTER, FILTER_FIELDS, MODEL, SCOPE,
    adhocFilter, copyFilter, deleteFilter, describeFilter, detailTypesAsked, duplicateFilter, epicExpr,
    getFilter, listFilters, matcherFor, projectExpr, resolveFilter, saveFilter,
} from './backlog_filters.js';
import {
    ITEMS, NEW_TYPES, PHASES, TRACKER, TYPES,
    DUE_LABEL, collapsibleIds, dueState, duePhrase, fetchItem, humanizeItemStatus,
    dueOf, dueOverrun, isClosedItem, isGated, itemLabel, itemRef, LADDER, ladderFor,
    listed, loadBacklog, parentTypesFor,
    patchItem, postItemComment,
    REFINEMENT_RULES, refinementGaps, flatRows, stageActions, stageOf, statusPillClass, treeRows,
    typeIconOf, typeLabelOf,
} from './backlog_data.js';
import { apiUrl, busEvent, ev, KIND } from './instance.js';

/** Set by createBacklogContent at registration, before any mount runs. */
let _eventBus = null;

const md = renderMarkdown;
const icon = (name) => `<span class="material-symbols-outlined">${name}</span>`;

/** Status pill. `dropped` is deliberately off the ladder and styled as such. A
 *  status the project added is styled by the part it plays: one with the
 *  dropped role is struck through like `dropped`, one with the work role is
 *  coloured like `in-progress`, and one with no role by its category (a
 *  finished one like `done`) — see `statusPillClass` in ./backlog_data.js. The
 *  built-ins keep their own classes. */
const statusPill = (status, type) =>
    `<span class="${esc(statusPillClass(type, status))}">${esc(humanizeItemStatus(status, type))}</span>`;

/** Does `status` put a record of this type down — its `dropped` role? */
const isDropped = (type, status) => !!status && roleOf('backlog', type, status) === 'dropped';

/** Where a target date stands, as a pill. `none` is drawn too: an item nobody
 *  has dated is the gap a tracker exists to surface, not an empty cell. */
const duePill = (item) => {
    const state = dueState(item);
    if (state === 'done') return item.due ? `<span class="bd-due bd-due--done">${esc(item.due)}</span>` : '';
    if (state === 'none') return '<span class="bd-due bd-due--none">no date</span>';
    return `<span class="bd-due bd-due--${state}" title="${esc(DUE_LABEL[state])} — ${esc(item.due)}">${esc(duePhrase(item))}</span>`;
};

/** A type's glyph: its icon from the table, and — for a type with a colour of
 *  its own (STORY-0068) — that colour as an inline variable, since no
 *  stylesheet can know a name the project chose. A built-in type is coloured
 *  by its `bd-type--<name>` class, as it always was. */
const typeGlyph = (type) => {
    const own = typeColorAttrs('backlog', type);
    return `<span class="bd-type bd-type--${esc(type)}${own.className}"${own.style} title="${esc(typeLabelOf(type))}">${
        icon(typeIconOf(type))}</span>`;
};

/** Actions that are NOT a step along the ladder. They sit after the stage
 *  buttons and are offered wherever `when` says they make sense. Duplicate is
 *  the type's DEFAULT action (STORY-0050), a flow like any other: it is drawn
 *  here only while the type has no action list of its own — once it has, the
 *  list says whether (and how) it is offered, among the moves. */
/** A WORKFLOW_ACTIONS label or title: a string, or worded by the type. */
const textOf = (text, type) => (typeof text === 'function' ? text(type) : text);

const WORKFLOW_ACTIONS = [
    // Dropped or closed as the type's roles say (STORY-0073): the label is the
    // default action's own, so the button names where the flow it runs ends —
    // a type with no `dropped` puts a duplicate down in `done`.
    { id: 'duplicate', label: (type) => defaultActions('backlog', type)[0]?.label || 'Mark as duplicate', icon: 'content_copy',
      title: (type) => `Pick the record this duplicates, link it, and ${
          roleOf('backlog', type, putDownStatus('backlog', type)) === 'dropped' ? 'drop' : 'close'} this one`,
      when: (closed, type) => !closed && !typeActions('backlog', type) && duplicateAllowed('backlog', type) },
    // Into any type of either store (STORY-0077): a Question becomes a Decision
    // too — offered where there is a type besides the item's own.
    { id: 'convert', label: 'Convert…', icon: 'swap_horiz',
      title: 'It is something else: make a new record of another type, with its comments and history',
      when: (closed, type, rec) => !closed && !rec?.convertedTo && canConvert('backlog', type) },
];

/** "2/3" with a bar, or an italic "none" — an unrefined item having no
 *  criteria is the normal state, not a gap in the data. */
function criteriaCell(done, total) {
    if (!total) return '<span class="bd-crit bd-crit--none">none</span>';
    const pct = Math.round((done / total) * 100);
    return `<span class="bd-crit"><span class="bd-crit__bar"><span class="bd-crit__fill" style="width:${pct}%"></span></span>${done}/${total}</span>`;
}

/* ── collapse state ──────────────────────────────────────────────────
 *
 * Which subtrees are folded is a per-person preference about a shared store, so
 * it lives in the user's profile (`GET`/`POST /api/user/settings`) rather than
 * localStorage: BugDesk is a tool you run from wherever the repo is checked
 * out, and a fold that does not survive moving machines is a fold you re-do
 * every morning.
 *
 * Reads are served from an in-memory cache so a render never awaits; the write
 * is fire-and-forget for the same reason. A failed write costs a fold, which is
 * not worth blocking a click over — but it is still reported, not swallowed.
 */
const COLLAPSE_KEY = 'backlog.collapsed';
let _collapsed = new Set();
let _collapseLoaded = false;

async function loadCollapsed() {
    if (_collapseLoaded) return _collapsed;
    _collapseLoaded = true;
    try {
        const res = await fetch(apiUrl('/user/settings'), { headers: { accept: 'application/json' } });
        const j = res.ok ? await res.json() : null;
        const ids = j?.settings?.[COLLAPSE_KEY];
        if (Array.isArray(ids)) _collapsed = new Set(ids.map(Number).filter(Boolean));
    } catch (err) {
        console.warn('[bugdesk] could not read collapse state', err);
    }
    return _collapsed;
}

function saveCollapsed() {
    fetch(apiUrl('/user/settings'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ [COLLAPSE_KEY]: Array.from(_collapsed) }),
    }).catch((err) => statusLine(`Could not save the fold state: ${err?.message || err}`));
}

/* ── kind: backlog — the tree ────────────────────────────────────── */

/**
 * The board's columns, as a spec rather than two parallel literals.
 *
 * There used to be a header array, a row-building array and a set of hardcoded
 * column indices in renderCell. That is fine only while the column list is
 * fixed — and it is not: tracker mode adds Due. One conditional column against
 * three hand-kept-in-step lists is how a Status pill ends up painted over an
 * Assignee, so the indices are derived from the spec instead.
 */
/* ── moves ──────────────────────────────────────────────────────────
 * The moves an item is offered — the project's table for its type (Settings ›
 * Workflow) when there is one, else its ladder's — and what one saves. Shared by
 * the item page's Action buttons and the board's right-click menu. */

export const itemMovesFor = (it) => movesFor('backlog', it.type, it.status, stageActions(it));

async function askItem(form) {
    const { openForm } = await import('@flexdesk/widgets');
    return openForm(form);
}

/** One move's patch — status, message, what its flow collected — or null. */
export async function planItemMove(it, move) {
    return planMove({
        store: 'backlog', record: it, move, ask: askItem,
        askMessage: async (prompt, offer = {}, { to = move.to } = {}) => {
            // How it ended (STORY-0050), in the same dialog, when the move ends
            // it — offering what the status it goes to allows (STORY-0064).
            // What the status asks for (Settings › Record types › Status rules) too.
            const r = await askItem({
                title: `${move.label} — ${itemRef(it)}`,
                fields: [...(offer.resolution ? [resolutionField('backlog', it.type, to)] : []),
                    ...(offer.rule?.fields || []),
                    { name: 'message', label: prompt || 'Message', type: 'textarea', rows: 6, required: true }],
                defaults: { ...(offer.rule?.defaults || {}), ...(offer.resolution ? { resolution: offer.resolution } : {}) },
                submitLabel: move.label || 'Move',
            });
            const text = String(r?.message || '').trim();
            if (!text) return null;
            return {
                comment: text,
                ...(offer.resolution && r?.resolution ? { resolution: r.resolution } : {}),
                ...(offer.rule ? { rule: r } : {}),
            };
        },
    });
}

/** Run one of the project's actions on an item: its flow, then ONE save.
 *  Resolves the saved item, or null when nothing was saved. `given` is an
 *  action not in the type's list — the default Duplicate (STORY-0050). */
export async function runItemAction(it, id, given = null) {
    const act = given || actionsFor('backlog', it.type, it.status, it).find((a) => a.id === id);
    if (!act) return null;
    try {
        const patch = await planItemMove(it, { label: act.label, message: false, flow: act.flow || null });
        if (!patch) { statusLine(`${act.label}: cancelled, nothing changed.`); return null; }
        if (!Object.keys(patch).length) { statusLine(`${act.label}: nothing to do.`); return null; }
        const saved = await patchItem(it.id, patch);
        // Its Convert step deleted the item (STORY-0077): the bridge answers
        // with no item. That is a save too, so the caller still refreshes its
        // lists — no live event comes for a deletion the bridge made itself —
        // and followConversions (ref_autolink.js) says where it went.
        if (!saved && patch.convert) return { id: it.id, deleted: true };
        statusLine(`${itemRef(it)}: ${act.label}.`);
        return saved;
    } catch (err) {
        statusLine(`${act.label} failed on ${itemRef(it)}: ${err?.message || err}`);
        return null;
    }
}

/** A cell's value as a number for a total, or null when it is none. */
const toNum = (v) => {
    const s = String(v ?? '').trim();
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
};

const BOARD_COLS = [
    // `filter` names the filter field a right-click "Filter by" uses, and
    // `filterValue` the value it matches, read from the ITEM rather than the
    // cell: a cell shows "In progress" where the store says `in-progress`. A
    // column with no `filter` cannot be filtered by its cell (a whole title as
    // an exact match finds one row, which is what the row already is).
    { key: 'ref', label: 'Item', get: (i) => i.ref, filter: 'ref', filterValue: (i) => i.ref },
    { key: 'title', label: 'Title', get: (i) => i.title },
    { key: 'type', label: 'Type', get: (i) => i.typeLabel, filter: 'type', filterValue: (i) => i.type },
    // Sorted by where a status stands on its type's ladder, custom statuses in
    // their configured place (Settings › Record types) — not alphabetically.
    { key: 'status', label: 'Status', get: (i) => i.statusLabel, filter: 'status', filterValue: (i) => i.status,
      sortKey: (i) => statusRank(i) },
    { key: 'points', label: 'Pts', get: (i) => i.points || '', filter: 'points', filterValue: (i) => i.points,
      num: (i) => toNum(i.points) },
    { key: 'criteria', label: 'Criteria',
      get: (i) => (i.criteriaTotal ? `${i.criteriaDone}/${i.criteriaTotal}` : '') },
    { key: 'assignee', label: 'Assignee', get: (i) => i.assignee,
      filter: 'assignee', filterValue: (i) => i.assignee || 'none' },
    // Tracker mode only. In a plain backlog the column would be empty on every
    // row — the target date is the axis a follow-up tracker turns on and very
    // little else. The CELL still carries the raw `YYYY-MM-DD` so the column
    // sorts chronologically; the pill is painted over it in renderCell.
    ...(TRACKER ? [{ key: 'due', label: 'Due', get: (i) => i.dueLabel || '', filter: 'due', filterValue: (i) => i.due }] : []),
    { key: 'phase', label: 'Phase', get: (i) => i.phaseLabel, filter: 'phase', filterValue: (i) => i.phaseLabel },
    { key: 'updated', label: 'Updated', get: (i) => i.updated, filter: 'updated', filterValue: (i) => i.updated },
    // The project's own fields (Settings › Record types), after the built-ins,
    // hidden until picked from the header's right-click menu.
    ...storeFields('backlog').map((f) => ({
        key: `cf.${f.name}`, label: f.label || f.name, custom: f,
        get: (i) => displayValue(f, i.fields?.[f.name]),
        sortKey: (i) => schemaSortValue(f, i.fields?.[f.name]),
        ...(f.type === 'text' ? {} : { filter: `cf.${f.name}`, filterValue: (i) => String(i.fields?.[f.name] ?? '') }),
        // A number, or a calculated value that is one, adds up in a total.
        ...(['number', 'calculated'].includes(f.type) ? { num: (i) => toNum(i.fields?.[f.name]) } : {}),
    })),
    // The record it sits under. LAST, so the columns before it keep the
    // places a remembered layout knows them by. The tree shows the parent
    // already, so it is hidden there; a flat list shows it (BOARD_HIDDEN).
    { key: 'parent', label: 'Parent', get: (i) => i.parentRef || '',
      filter: 'parent', filterValue: (i) => i.parentRef },
    // Its title, beside the reference: hidden until picked, in either layout.
    { key: 'parentTitle', label: 'Parent title', get: (i) => i.parentTitle || '',
      filter: 'parentTitle', filterValue: (i) => i.parentTitle },
// A built-in the project hides on every type (Settings › Record types) has no
// column: a board column empty on every row by decision is only noise.
].filter((c) => !(['points', 'due', 'phase'].includes(c.key) && hiddenForAll('backlog', c.key)));
/** Indices of the custom-field columns (hidden by default), and a key part so a
 *  remembered hidden set never lands on the wrong columns after a schema change. */
const BOARD_CUSTOM_IDX = BOARD_COLS.map((c, i) => (c.custom ? i : -1)).filter((i) => i >= 0);
/** The columns a layout starts without: the project's fields and the parent's
 *  title, and in the tree the Parent column too. */
const BOARD_HIDDEN = (flat) => [...BOARD_CUSTOM_IDX, BOARD_COLS.findIndex((c) => c.key === 'parentTitle'),
    ...(flat ? [] : [BOARD_COLS.findIndex((c) => c.key === 'parent')])];
/** The column keys a layout shows when the view names none, in order: a
 *  view's formula columns (after the built-in ones) are shown too. */
export const boardDefaultColumns = (flat, cols = BOARD_COLS) => cols
    .filter((_c, i) => !BOARD_HIDDEN(flat).includes(i)).map((c) => c.key);
/** Every column a view can show, for the view editor's picker. Its own
 *  formula columns the editor adds as they are written. */
export const boardColumnChoices = (cols = BOARD_COLS) => cols.map((c) => ({ key: c.key, label: c.label }));

/**
 * A view's columns: every board column, then its formula columns (`fx.<id>`),
 * LAST so the others keep their places. A formula column's value is the
 * bridge's (POST /api/backlog/formulas), held in `fx` by the board.
 */
export function boardColsFor(view, fx = { values: {}, kinds: {} }) {
    const own = Array.isArray(view?.formulas) ? view.formulas : [];
    if (!own.length) return BOARD_COLS;
    return [...BOARD_COLS, ...own.map((f) => {
        const read = (i) => fx.values?.[String(i.id)]?.[f.id] ?? '';
        return {
            key: `fx.${f.id}`, label: f.label, formula: f,
            get: read,
            // Numbers sort as numbers once the bridge says the column is one.
            sortKey: (i) => { const v = read(i); return fx.kinds?.[f.id] === 'number' && v !== '' ? Number(v) : v; },
            num: (i) => (fx.kinds?.[f.id] === 'number' ? toNum(read(i)) : null),
            filter: null,
        };
    })];
}

/**
 * The table's columns for a view: `hiddenColumns` and `columnOrder` for the
 * view's own `columns` (keys, in order), or the layout's defaults when it has
 * none. A key the schema no longer has is skipped. The tree always shows its
 * Title: the folding is drawn in it.
 */
function boardColumnSetup(columns, flat, cols = BOARD_COLS) {
    const shown = (columns || []).map((k) => cols.findIndex((c) => c.key === k)).filter((i) => i >= 0);
    if (!shown.length) return { hiddenColumns: BOARD_HIDDEN(flat), columnOrder: null };
    if (!flat && !shown.includes(COL.title)) shown.splice(Math.min(1, shown.length), 0, COL.title);
    const rest = cols.map((_c, i) => i).filter((i) => !shown.includes(i));
    return { hiddenColumns: rest, columnOrder: [...shown, ...rest] };
}

/* ── groups and totals ───────────────────────────────────────────── */

/** The columns a view can be grouped by: not the record's own name, title,
 *  criteria or last change, which are one value per record. */
const UNGROUPABLE = new Set(['ref', 'title', 'criteria', 'updated']);
export const boardGroupChoices = (cols = BOARD_COLS) => cols
    .filter((c) => !UNGROUPABLE.has(c.key)).map((c) => ({ key: c.key, label: c.label }));

/** How a total adds the numbers of a column up. */
export const TOTALS = [['sum', 'Sum'], ['avg', 'Average'], ['min', 'Minimum'], ['max', 'Maximum']];
const AGG = {
    sum: (xs) => xs.reduce((a, b) => a + b, 0),
    avg: (xs) => xs.reduce((a, b) => a + b, 0) / xs.length,
    min: (xs) => Math.min(...xs),
    max: (xs) => Math.max(...xs),
};
const showNum = (x) => String(Math.round(x * 100) / 100);

/** A group's or the view's totals: per number column (`num`), over the
 *  records that have a number there. Empty when no total is asked for. */
function totalsOf(models, cols, how) {
    const out = {};
    if (!AGG[how]) return out;
    for (const c of cols) {
        if (!c.num) continue;
        const xs = models.map((m) => c.num(m)).filter((x) => x != null);
        if (xs.length) out[c.key] = showNum(AGG[how](xs));
    }
    return out;
}

/** A synthetic row's reference: a character no record reference has. */
const SYNTH = '\u2063';
export const isSynthRef = (ref) => String(ref || '').startsWith(SYNTH);

/**
 * The rows of a board with its groups and totals: a header row before each
 * group (`synthetic: 'group'`, its label, how many records and their totals;
 * folded, its records left out), and a Total row last (`synthetic: 'total'`)
 * over `all` (every record the view matches, folded or not). Groups are in
 * the column's own order (a status by its place on the ladder), blanks last.
 */
export function groupedRows(list, cols, { groupBy = null, totals = '', folded = new Set(), all = null } = {}) {
    const col = groupBy ? cols.find((c) => c.key === groupBy) : null;
    let out = list;
    if (col) {
        const groups = new Map();
        for (const m of list) {
            const label = String(col.get(m) ?? '').trim();
            const key = String((col.filterValue ? col.filterValue(m) : label) ?? '');
            const k = label ? key : '';
            if (!groups.has(k)) groups.set(k, { key: k, label: label || 'None', blank: !label, rows: [] });
            groups.get(k).rows.push(m);
        }
        const rank = (g) => (col.sortKey ? col.sortKey(g.rows[0]) : g.label);
        const ordered = [...groups.values()].sort((a, b) => {
            if (a.blank !== b.blank) return a.blank ? 1 : -1;
            const ra = rank(a), rb = rank(b);
            return typeof ra === 'number' && typeof rb === 'number' ? ra - rb
                : String(ra ?? '').localeCompare(String(rb ?? ''), undefined, { numeric: true, sensitivity: 'base' });
        });
        out = [];
        for (const g of ordered) {
            const isFolded = folded.has(g.key);
            out.push({ synthetic: 'group', ref: `${SYNTH}g:${g.key}`, key: g.key, label: g.label, blank: g.blank,
                count: g.rows.filter((m) => !m.context).length, folded: isFolded, values: totalsOf(g.rows, cols, totals) });
            if (!isFolded) out.push(...g.rows);
        }
    }
    if (AGG[totals]) {
        const over = (all || list).filter((m) => !m.context && !m.synthetic);
        out = [...out, { synthetic: 'total', ref: `${SYNTH}total`, label: 'Total', count: over.length, values: totalsOf(over, cols, totals) }];
    }
    return out;
}

/** The view editor's column picker, for an editor opened from the rail. */
const RAIL_EDITOR_COLUMNS = {
    columnChoices: boardColumnChoices(), defaultColumns: (layout) => boardDefaultColumns(layout === 'flat'),
    groupChoices: boardGroupChoices(),
};

/** A short, stable tag of a column list, for a remembered-layout key. */
const columnsTag = (columns) => {
    if (!columns?.length) return '';
    let h = 0;
    for (const ch of columns.join(',')) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
    return `:c${(h >>> 0).toString(36)}`;
};
/* Every column's key, so a remembered layout (hidden columns, order, widths —
   by POSITION) is set aside when a column is added, removed or moved in the
   spec, the project's fields included, rather than landing on the wrong ones. */
const BOARD_COLS_SIG = columnsTag(BOARD_COLS.map((c) => c.key)).replace(':c', ':k');

/** The page bar's Levels choices, `n` selected (0: all). */
const levelOptions = (n) => [0, 1, 2, 3, 4, 5, 6]
    .map((v) => `<option value="${v}"${(n || 0) === v ? ' selected' : ''}>${v ? v : 'All'}</option>`).join('');

/** A status's place in the canonical order, custom statuses included. */
function statusRank(item) {
    const order = withCustomStatuses('backlog', item.type, [...LADDER, 'dropped']);
    const i = order.indexOf(item.status);
    return i < 0 ? order.length : i;
}
/** key → column index, so nothing reads a magic number. */
const COL = Object.fromEntries(BOARD_COLS.map((c, i) => [c.key, i]));
/* The column every "act on this row" command reads back. Reference, not id:
   it is the only cell that survives a sort as a stable key into the store. */
const REF_COL = COL.ref;


/**
 * The tree drawing for one row's Title cell: guide lines for every ancestor
 * level, then this row's own connector, then a caret if it has children.
 *
 * Guides are spans rather than box-drawing characters so they line up at any
 * font — `└─` in a proportional fallback font is ragged, and this column is
 * where the hierarchy is supposed to be legible at a glance.
 */
function treeGuides(row) {
    if (!row.depth) return '';
    const parts = [];
    // One rail per ancestor level. `ancestorsLast[k]` true means that ancestor
    // was the last of its siblings, so its vertical line has already ended.
    for (let k = 0; k < row.depth - 1; k++) {
        parts.push(`<span class="bd-guide ${row.ancestorsLast[k + 1] ? '' : 'bd-guide--line'}"></span>`);
    }
    parts.push(`<span class="bd-guide bd-guide--${row.isLast ? 'end' : 'tee'}"></span>`);
    return parts.join('');
}

/** A comment's status tag — the header note `status: draft -> in-progress`,
 *  shown as "Draft → In progress". Any other note is shown as written. The bug
 *  queue has the same helper over its own status names (pages.js). */
function statusTag(note, type = null) {
    const text = String(note || '').trim();
    if (!text) return '';
    const m = /^status:\s*(\S+)\s*->\s*(\S+)$/i.exec(text);
    const label = m ? `${humanizeItemStatus(m[1], type)} → ${humanizeItemStatus(m[2], type)}` : text;
    return `<span class="td-chip td-chip--status" title="${esc(text)}">${esc(label)}</span>`;
}

function mountBacklogBoard(host, props, ctx) {
    // props.expr (ad-hoc, e.g. a rail epic click) beats props.filter (a stored
    // key or saved id) — same precedence as the bug queue.
    let view = props?.expr
        ? adhocFilter(props.expr, props.label)
        : resolveFilter(props?.filter);

    // A plain list of what matched, with no hierarchy around it: what a
    // person's name opens (the Inspector, the tracker dashboard). The tree is
    // the right shape for a backlog and the wrong one for "everything on
    // Alice" — see flatRows() in ./backlog_data.js. The fold controls go with
    // it: there is nothing folded to expand.
    // A saved view can ask for it too (its `layout`, set in the view editor).
    const flat = props?.flat === true || view.layout === 'flat';

    // The view's own formula columns, worked out by the bridge: the values
    // arrive after the first paint and again after every change to the backlog.
    const fx = { values: {}, kinds: {}, errors: {}, problems: {} };
    const cols = boardColsFor(view, fx);
    const fxIdx = cols.map((c, i) => (c.formula ? i : -1)).filter((i) => i >= 0);
    // A synthetic row (a group's header, the Total) shows its label in the
    // title, its totals in the number columns, and nothing else.
    const boardRow = (i) => (i.synthetic
        ? cols.map((c) => (c.key === 'ref' ? i.ref : c.key === 'title' ? i.label : (i.values?.[c.key] ?? '')))
        : cols.map((c) => c.get(i)));
    // Grouped (a flat list) and totals: the view's, until the page bar changes them.
    let groupBy = flat && view.groupBy && cols.some((c) => c.key === view.groupBy) ? view.groupBy : null;
    let totals = view.totals || '';
    const groupFolded = new Set();
    let fxAsked = 0;
    const loadFormulas = async () => {
        if (!fxIdx.length) return;
        const ask = ++fxAsked;
        try {
            const res = await fetch(apiUrl('/backlog/formulas'), {
                method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ formulas: view.formulas.map(({ id, formula }) => ({ id, formula })) }),
            });
            const j = await res.json();
            if (ask !== fxAsked || !host.isConnected || !j?.ok) return;
            Object.assign(fx, { values: j.values || {}, kinds: j.kinds || {}, errors: j.errors || {}, problems: j.problems || {} });
            const bad = Object.entries(fx.problems);
            if (bad.length) {
                const f = view.formulas.find((x) => x.id === bad[0][0]);
                statusLine(`The column “${f?.label || bad[0][0]}” cannot be worked out: ${bad[0][1].error} Edit the view to fix it.`);
            }
            refresh();
        } catch { /* offline: the columns stay blank */ }
    };

    host.innerHTML = `
    <div class="td-page">
        <div class="td-page__bar">
            <span class="td-page__title" data-slot="title">${icon(esc(view.icon))} ${esc(view.label)}</span>
            <span class="td-dim" data-slot="count"></span>
            <span class="td-spacer"></span>
 ${flat ? `<label class="bd-levels" title="Group the rows by a column (the view's own setting: Edit view › Group by)">
                Group <select data-slot="group"></select></label>` : ''}
            <label class="bd-levels" title="A total of each number column, per group and for the view (Edit view › Totals)">
                Totals <select data-slot="totals"></select></label>
            ${flat ? '' : `
            <label class="bd-levels" title="How many levels of the tree are open (the view's own setting: Edit view › Levels open). A folded row opens with a click.">
                Levels <select data-slot="levels">${levelOptions(view.levels)}</select></label>
            <button class="ea-btn" data-a="expand" title="Expand every item">${icon('unfold_more')}</button>
            <button class="ea-btn" data-a="collapse" title="Collapse every item">${icon('unfold_less')}</button>`}
            <button class="ea-btn" data-a="select" aria-pressed="false" hidden></button>
            <button class="ea-btn" data-a="savefilter" title="Save this filter as one of your personal views">${icon('filter_alt')} Save as view</button>
            ${view.builtin || view.adhoc ? '' : `<button class="ea-btn" data-a="keepcols"
                title="Save the columns shown now, in this order, with the view: it opens with them, for everyone who has it">${icon('view_column')} Keep these columns</button>`}
            <span class="bd-newgroup">
                <span class="td-dim">New</span>
                ${NEW_TYPES.map((t) => `<button class="ea-btn" data-a="new-${t}"
                        title="New ${esc(typeLabelOf(t).toLowerCase())}">${icon(typeIconOf(t))} ${esc(typeLabelOf(t))}</button>`).join('')}
            </span>
        </div>
        <div class="td-tablehost"></div>
    </div>`;

    const openBoard = (p) => {
        if (ctx.wm?.navigate) ctx.wm.navigate(KIND.list, p, { ctx, dest: 'origin' });
        else ctx.wm?.openInPrimary?.(KIND.list, p);
    };
    const openItem = (id, opts) => {
        const model = ITEMS.find((x) => Number(x.id) === Number(id));
        const p = { id: String(id), label: itemLabel(model) || `#${id}`, filter: view.key || DEFAULT_FILTER };
        if (ctx.wm?.navigate) ctx.wm.navigate(KIND.item, p, { ctx, ...opts });
        else ctx.wm?.openInTabFromContext?.(ctx, KIND.item, p);
    };
    const openSavedFilter = (f) => openBoard({ filter: f.id, label: f.label });

    /** Row models keyed by their reference, so a SORTED table can still find
     *  the item behind a row — the row index after a sort is not the store
     *  index. Rebuilt on every rows() call. */
    let byRef = new Map();
    let byId = new Map();

    /** The chosen column sort as a comparator over ITEMS, for the tree — which
     *  sorts siblings under their parent rather than letting the table sort
     *  the rows flat and tear projects, epics and stories apart. Values are
     *  the cells the column shows; blanks always last, numbers as numbers,
     *  text naturally ("TASK-9" before "TASK-10"). */
    const siblingOrder = () => {
        const sort = table?.getSort?.();
        const col = sort?.column == null ? null : cols[sort.column];
        if (!col) return null;
        const dir = sort.ascending ? 1 : -1;
        return (a, b) => {
            const key = col.sortKey || col.get;
            const va = key(a), vb = key(b);
            const ea = va == null || va === '', eb = vb == null || vb === '';
            if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
            const na = Number(va), nb = Number(vb);
            const cmp = Number.isFinite(na) && Number.isFinite(nb)
                ? na - nb
                : String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
            return cmp * dir;
        };
    };

    /* How deep the tree is open: the view's levels, until the page bar's
       picker changes them for this page; rows opened past them by hand. */
    let levels = view.levels || 0;
    const opened = new Set();

    const synth = new Map();
    const rows = () => {
        const order = siblingOrder();
        const list = flat ? flatRows(view.match, view.asked)
            : treeRows(view.match, _collapsed, order, view.asked, { max: levels, opened });
        // A flat list sorts itself too (the table keeps the arrow): its
        // groups' headers and the Total stay where they belong.
        if (flat && order) list.sort(order);
        byRef = new Map(list.map((i) => [i.ref, i]));
        byId = new Map(list.map((i) => [Number(i.id), i]));
        const shown = groupBy || totals
            ? groupedRows(list, cols, { groupBy, totals, folded: groupFolded, all: flat ? null : flatRows(view.match, view.asked) })
            : list;
        synth.clear();
        for (const m of shown) if (m.synthetic) synth.set(m.ref, m);
        const matched = list.filter((i) => !i.context).length;
        const context = list.length - matched;
        const countEl = host.querySelector('[data-slot="count"]');
        if (countEl) {
            countEl.textContent = context
                ? `${matched} item${matched === 1 ? '' : 's'} · ${context} shown for context`
                : `${matched} item${matched === 1 ? '' : 's'}`;
        }
        return shown.map(boardRow);
    };
    const groupSelect = () => {
        const sel = host.querySelector('[data-slot="group"]');
        if (sel) {
            sel.innerHTML = `<option value="">None</option>${boardGroupChoices(cols)
                .map((c) => `<option value="${esc(c.key)}"${c.key === groupBy ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}`;
        }
        const tot = host.querySelector('[data-slot="totals"]');
        if (tot) {
            tot.innerHTML = `<option value="">None</option>${TOTALS
                .map(([k, l]) => `<option value="${k}"${k === totals ? ' selected' : ''}>${l}</option>`).join('')}`;
        }
    };
    groupSelect();
    host.querySelector('[data-slot="group"]')?.addEventListener('change', (e) => {
        groupBy = e.target.value || null; groupFolded.clear(); refresh();
    });
    host.querySelector('[data-slot="totals"]')?.addEventListener('change', (e) => { totals = e.target.value || ''; refresh(); });
    const toggleGroup = (key) => {
        if (groupFolded.has(key)) groupFolded.delete(key); else groupFolded.add(key);
        refresh();
    };

    const refresh = () => table.setData({ rows: rows() });

    // A row folded by the view's levels opens for this page only; one you
    // fold yourself stays folded, remembered with your other folds.
    const toggleFold = (id) => {
        const row = byId.get(id);
        if (row ? row.isCollapsed : _collapsed.has(id)) { _collapsed.delete(id); opened.add(id); }
        else { _collapsed.add(id); opened.delete(id); }
        saveCollapsed();
        refresh();
    };
    const setLevels = (n) => {
        levels = n;
        opened.clear();
        const sel = host.querySelector('[data-slot="levels"]');
        if (sel) sel.innerHTML = levelOptions(levels);
        refresh();
    };
    host.querySelector('[data-slot="levels"]')?.addEventListener('change', (e) => setLevels(Number(e.target.value) || 0));

    /** The right-clicked CELL as a filter clause on the item behind its row, or
     *  null for a column with no filter field or an empty value. */
    const cellClause = (cm) => {
        const col = cm.colIdx == null ? null : cols[cm.colIdx];
        const model = cm.row ? byRef.get(cm.row[REF_COL]) : null;
        if (!col?.filter || !model) return null;
        const value = col.filterValue(model);
        if (value === '' || value == null) return null;
        const label = FILTER_FIELDS.find((f) => f.key === col.filter)?.label || col.label;
        return {
            label,
            shown: String(cm.value ?? value) || String(value),
            clause: { kind: 'clause', field: col.filter, op: 'is', value },
        };
    };
    const andGroup = (children) => ({ kind: 'group', op: 'AND', children });

    const menuRefs = (cm) => (cm.selectedRows?.length ? cm.selectedRows : (cm.row ? [cm.row] : []))
        .map((r) => r?.[REF_COL]).filter((ref) => ref && !isSynthRef(ref));

    // Remembered per view, as on the bug queue — and per LAYOUT: the flat list
    // and the tree are the same columns laid out for different reading, and a
    // sort chosen for one should not rearrange the other.
    //
    // And per COLUMN SET of the view: a view whose columns were changed (in
    // its editor, or "Keep these columns") starts everyone from the new ones,
    // rather than each person's memory of the old ones hiding them.
    const persistKey = `backlog:board:${view.key || 'adhoc'}${flat ? ':flat' : ''}${BOARD_COLS_SIG}${columnsTag(view.columns)}`
        + (fxIdx.length ? columnsTag(cols.slice(BOARD_COLS.length).map((c) => c.key)).replace(':c', ':f') : '');
    const columnSetup = boardColumnSetup(view.columns, flat, cols);
    if (view.key === 'snoozed') {
        const notice = snoozeNotice('backlog', _eventBus);
        if (notice) host.querySelector('.td-tablehost').before(notice);
    }
    // STORY-0029. The select-mode toggle in the table's header, and the bar of
    // mass actions over the ticked items. See ./mass_actions.js.
    const mass = massActionBar(host.querySelector('.td-tablehost'), {
        noun: TRACKER ? 'tickets' : 'items',
        toggle: host.querySelector('[data-a="select"]'),
        recordsOf: (indices, t) => indices.map((i) => byRef.get(t.config.rows[i]?.[REF_COL])).filter(Boolean)
            .map((m) => ITEMS.find((x) => Number(x.id) === Number(m.id)) || m).map(itemRecord),
        report: statusLine,
        afterChange: async () => { await loadBacklog(); _eventBus?.emit?.(ev('backlog:changed'), {}); },
    });
    const table = createTable(host.querySelector('.td-tablehost'), {
        ...mass.tableOptions,
        // Status sorts by position, custom statuses in their configured place;
        // custom fields by their type (dates as dates, numbers as numbers).
        sortValue: {
            [COL.status]: (_v, _c, row) => { const m = byRef.get(row[REF_COL]); return m ? statusRank(m) : 999; },
            ...Object.fromEntries([...BOARD_CUSTOM_IDX, ...fxIdx].map((i) => [i, (_v, _c, row) => {
                const m = byRef.get(row[REF_COL]);
                return m ? (cols[i].sortKey(m) ?? undefined) : undefined;
            }])),
        },
        // The view's columns (or the defaults); the header's right-click menu
        // shows, hides and moves them, remembered for you per view.
        hiddenColumns: columnSetup.hiddenColumns, columnChooser: true, reorderable: true,
        ...(columnSetup.columnOrder ? { columnOrder: columnSetup.columnOrder } : {}),
        ...(ctx?.tableStore ? { stateStore: ctx.tableStore, persistKey } : {}),
        // The CSV button: the native Save dialog in the desktop app (STORY-0026).
        host: ctx?.host,
        exportFilename: () => `${fileSlug(view.label, 'backlog')}.csv`,
        // Ad-hoc views share one slot; see the bug queue.
        persistPage: !!view.key,
        headers: cols.map((c) => c.label),
        rows: [],
        // A board can outgrow one page; the strip appears only when it does.
        pagination: true,
        onRender: paintRecordCount,
        selectable: true,
        copyable: true,
        // Every column sorts. The flat list lets the table sort its rows; the
        // TREE sorts itself (siblingOrder above) — sorted flat, a tree sorted
        // by Updated scattered epics away from their projects and stories away
        // from their epics. The table then only keeps the choice and the arrow.
        sortable: true,
        // A flat list sorts itself as well (rows() above), so a group's
        // records stay under its header and the Total stays last.
        onSort: () => refresh(),
        filterable: true,
        mode: 'compact',
        emptyMessage: 'Nothing in this view',
        services: { eventBus: _eventBus },
        contextMenuItems: (cm) => {
            const refs = menuRefs(cm);
            const model = cm.row ? byRef.get(cm.row[REF_COL]) : null;
            const cc = cellClause(cm);
            // The item's moves — the same list as its page's Action buttons —
            // when one row is under the pointer.
            const moves = model && refs.length <= 1 ? itemMovesFor(model).map((m) => ({
                label: m.label, icon: isDropped(model.type, m.to) ? 'block' : 'swap_horiz',
                action: `move:${m.to}:${m.label}`,
                disabled: isGated(m.to, model?.type) && refinementGaps(model).length > 0,
            })) : [];
            const acts = model && refs.length <= 1 ? actionsFor('backlog', model.type, model.status, model)
                .map((a) => ({ label: a.label, icon: 'bolt', action: `act:${a.id}` })) : [];
            // Several items selected: what they can ALL do (STORY-0029).
            const many = refs.length > 1 ? mass.menuItems() : [];
            return [
                ...many,
                ...(moves.length || acts.length ? [...moves, ...acts, { separator: true }] : []),
                { label: refs.length > 1 ? `Open ${refs.length} items in tabs` : 'Open',
                  icon: 'open_in_new', action: 'open', disabled: !refs.length },
                { label: 'Open in new window', icon: 'web_asset', action: 'open-window', disabled: !model },
                { label: 'Open in split right', icon: 'splitscreen_vertical_add', action: 'open-split-h', disabled: !model },
                { separator: true },
                { label: model?.isCollapsed ? 'Expand' : 'Collapse', icon: 'account_tree',
                  action: 'fold', disabled: !model?.hasChildren },
                { label: 'Show only this work package', icon: 'filter_center_focus',
                  action: 'focus-epic', disabled: !model?.epicRef },
                { separator: true },
                // A task cannot hold children, so the entry is greyed rather
                // than hidden — the menu keeps one shape whichever row you hit.
                { label: 'Add child…', icon: 'add', action: 'add-child',
                  disabled: !model || childTypesFor(model.type).length === 0 },
                { separator: true },
                { label: 'Delete…', icon: 'delete', action: 'delete',
                  disabled: !model, danger: true },
                { separator: true },
                { label: refs.length > 1 ? `Copy ${refs.length} references` : 'Copy reference',
                  icon: 'content_copy', action: 'copy-ref', disabled: !refs.length },
                { separator: true },
                // The same two entries as the bug queue's, greyed rather than
                // hidden so the menu keeps its shape whichever cell was hit.
                { label: cc ? `Filter by ${cc.label} “${cc.shown}”` : 'Filter by this cell',
                  icon: 'filter_alt', action: 'filter-cell', disabled: !cc },
                { label: 'Save as filter…', icon: 'bookmark_add', action: 'filter-cell-save', disabled: !cc },
            ];
        },
        onContextMenuAction: async (action, cm) => {
            if (mass.runMenu(action)) return;
            const refs = menuRefs(cm);
            const model = cm.row ? byRef.get(cm.row[REF_COL]) : null;
            const cc = cellClause(cm);
            if (model && String(action).startsWith('act:')) {
                const full = await fetchItem(model.id).catch(() => null);
                if (full && await runItemAction(full, String(action).slice(4))) {
                    await loadBacklog();
                    _eventBus?.emit?.(ev('backlog:changed'), { id: model.id });
                }
                return;
            }
            if (model && String(action).startsWith('move:')) {
                const [, to, ...rest] = String(action).split(':');
                const label = rest.join(':');
                const move = itemMovesFor(model).find((m) => m.to === to && m.label === label);
                if (!move) return;
                try {
                    // A fresh copy: the flow reads the record, not the row.
                    const full = await fetchItem(model.id);
                    const patch = await planItemMove(full, move);
                    if (!patch) { statusLine('Status unchanged.'); return; }
                    await patchItem(model.id, patch);
                    await loadBacklog();
                    _eventBus?.emit?.(ev('backlog:changed'), { id: model.id });
                    statusLine(`${model.ref} → ${humanizeItemStatus(patch.status || model.status, patch.type || model.type)}.`);
                } catch (err) { statusLine(`Could not move ${model.ref}: ${err?.message || err}`); }
                return;
            }
            switch (action) {
                case 'filter-cell':
                    if (cc) {
                        const expr = andGroup([cc.clause]);
                        openBoard({ expr, label: describeFilter(expr) });
                    }
                    break;
                case 'filter-cell-save':
                    if (cc) {
                        openFilterEditor({
                            model: MODEL, scope: SCOPE, seedExpr: andGroup([cc.clause]),
                            items: ITEMS, onSaved: openSavedFilter, layouts: true, layout: flat ? 'flat' : 'tree',
                            ...editorColumns, columns: chosenColumns(),
                        });
                    }
                    break;
                case 'open': refs.forEach((r) => { const m = byRef.get(r); if (m) openItem(m.id, { dest: 'origin', newTab: true }); }); break;
                case 'open-window': if (model) openItem(model.id, { dest: 'window' }); break;
                case 'open-split-h': if (model) openItem(model.id, { dest: 'split-h' }); break;
                case 'fold': if (model?.hasChildren) toggleFold(Number(model.id)); break;
                case 'focus-epic':
                    if (model?.epicRef) openBoard({ expr: epicExpr(model.epicRef), label: model.epicRef });
                    break;
                case 'add-child': {
                    // No fallback type: a child type that is retired (STORY-0073)
                    // or not offered would open New item on some other kind.
                    const kind = model ? childTypesFor(model.type)[0] : null;
                    if (!kind) break;
                    // A new child under a folded parent would land invisible.
                    _collapsed.delete(Number(model.id));
                    opened.add(Number(model.id));
                    openNewItem(ctx.wm, { kind, parent: model.id, ctx });
                    break;
                }
                case 'delete':
                    if (model) {
                        const done = await confirmDelete(model, { onStatus: statusLine });
                        if (done) {
                            _eventBus?.emit?.(ev('backlog:changed'), {});
                            refresh();
                        }
                    }
                    break;
                case 'copy-ref':
                    if (refs.length) {
                        try {
                            await navigator.clipboard.writeText(refs.join('\n'));
                            statusLine(`Copied ${refs.length} reference${refs.length === 1 ? '' : 's'}.`);
                        } catch (err) {
                            statusLine(`Copy failed: ${err?.message || err}`);
                        }
                    }
                    break;
            }
        },
        renderCell: (td, value, colIdx, rowIdx, row) => {
            const sm = synth.get(row[REF_COL]);
            if (sm) {
                td.classList.add(sm.synthetic === 'total' ? 'bd-grp--total' : 'bd-grp');
                if (colIdx === REF_COL) {
                    td.innerHTML = sm.synthetic === 'group'
                        ? `<button type="button" class="bd-caret" data-gfold="${esc(sm.key)}" aria-expanded="${!sm.folded}"
                               aria-label="${sm.folded ? 'Open' : 'Fold'} ${esc(sm.label)}">${icon(sm.folded ? 'chevron_right' : 'expand_more')}</button>`
                        : '';
                } else if (colIdx === COL.title) {
                    td.innerHTML = `<span class="bd-grp__label${sm.blank ? ' td-dim' : ''}">${esc(sm.label)}</span>
                        <span class="bd-grp__count">${sm.count}</span>`;
                } else {
                    td.innerHTML = value ? `<span class="bd-fx--num">${esc(value)}</span>` : '';
                }
                return true;
            }
            const model = byRef.get(row[REF_COL]);
            // Every cell is a drag handle, carrying the row's reference. Marked
            // on the CELL because DataTable renders it detached — see
            // markDragCell in ./record_dnd.js for why that matters.
            markDragCell(td, row[REF_COL]);
            if (colIdx === REF_COL) {
                td.innerHTML = `<span class="bd-item__ref">${esc(value)}</span>`;
                return true;
            }
            if (colIdx === COL.title) {
                // The hierarchy IS this cell: guides, a fold caret, the type
                // glyph, the title. The bridge hands rows back in tree order and
                // treeRows() works out the shape; this only draws it.
                const caret = model?.hasChildren
                    ? `<button type="button" class="bd-caret" data-fold="${model.id}"
                               aria-label="${model.isCollapsed ? 'Expand' : 'Collapse'} ${esc(model.ref)}"
                               aria-expanded="${model.isCollapsed ? 'false' : 'true'}">${icon(model.isCollapsed ? 'chevron_right' : 'expand_more')}</button>`
                    : '<span class="bd-caret bd-caret--none"></span>';
                td.innerHTML = `<span class="bd-item${model?.context ? ' bd-item--context' : ''}">
                    ${treeGuides(model || {})}${caret}${typeGlyph(model?.type || 'task')}<span class="bd-item__title">${esc(value)}</span>
                    ${model?.hidden ? `<span class="bd-item__hidden">+${model.hidden}</span>` : ''}</span>`;
                return true;
            }
            if (colIdx === COL.status) { td.innerHTML = statusPill(model?.status || startStatus('backlog', model?.type), model?.type); return true; }
            if (colIdx === COL.criteria) {
                td.innerHTML = criteriaCell(model?.criteriaDone || 0, model?.criteriaTotal || 0);
                return true;
            }
            if (cols[colIdx]?.formula && model) {
                // A formula column: its value, or why the record has none.
                const why = fx.errors?.[cols[colIdx].formula.id]?.[String(model.id)];
                td.innerHTML = why
                    ? `<span class="bd-fx bd-fx--error" title="${esc(why)}">${icon('error')}</span>`
                    : `<span class="bd-fx${fx.kinds?.[cols[colIdx].formula.id] === 'number' ? ' bd-fx--num' : ''}">${esc(value)}</span>`;
                return true;
            }
            if (COL.due !== undefined && colIdx === COL.due) {
                const over = model ? dueOverrun(model) : null;
                td.innerHTML = (model ? duePill(model) : '')
                    + (over ? `<span class="bd-duewarn bd-duewarn--dot"
                               title="Due after ${esc(itemRef(over))} (${esc(dueOf(over))})">${icon('warning')}</span>` : '');
                return true;
            }
            return false;
        },
        // The item reference is the row's identity; see the bug queue.
        rowKey: (row) => String(row[REF_COL]),
        onRowOpen: (rowIdx, row, how) => {
            // A group's header opens and folds the group; the Total opens nothing.
            const sm = synth.get(row[REF_COL]);
            if (sm) { if (sm.synthetic === 'group') toggleGroup(sm.key); return; }
            const model = byRef.get(row[REF_COL]);
            if (!model) return;
            openRecordAs(ctx.wm, ctx, KIND.item, {
                id: String(model.id), label: itemLabel(model), filter: view.key || DEFAULT_FILTER,
            }, how);
        },
    });

    // Drag a row onto any tile to display it there. See ./record_dnd.js.
    const drag = installRecordDragSource(host, (el) => {
        const ref = el?.closest?.('[data-drag-key]')?.dataset.dragKey;
        const model = ref ? byRef.get(ref) : null;
        return model
            ? { kind: KIND.item, props: { id: String(model.id), label: itemLabel(model) }, label: model.ref }
            : null;
    });

    // The caret lives INSIDE a row, so its click would also open the item.
    // Caught in the capture phase, before DataTable's own row handler sees it.
    const onCaret = (e) => {
        const g = e.target.closest?.('[data-gfold]');
        if (g) { e.stopPropagation(); e.preventDefault(); toggleGroup(g.dataset.gfold); return; }
        const btn = e.target.closest?.('[data-fold]');
        if (!btn) return;
        e.stopPropagation();
        e.preventDefault();
        toggleFold(Number(btn.dataset.fold));
    };
    host.addEventListener('click', onCaret, true);

    // Collapse state may not have arrived yet on the very first mount; render
    // what we have, then repaint once it does.
    table.setData({ rows: rows() });
    // "12 of 40 open items shown" in the bottom bar while this board is in front.
    // A row shown only as context for a match is still a record on screen.
    publishRecordCount(host.querySelector('.td-tablehost'), () => {
        const itemByRef = new Map(ITEMS.map((i) => [i.ref, i]));
        const shown = table.getDisplayedRows()
            .filter((r) => { const i = itemByRef.get(r[REF_COL]); return i && !isClosedItem(i); }).length;
        return { shown, total: ITEMS.filter((i) => !isClosedItem(i)).length, noun: TRACKER ? 'tickets' : 'items' };
    });
    table.render();
    mass.attach(table);
    loadCollapsed().then(() => { if (host.isConnected) refresh(); });
    loadFormulas();
    requestAnimationFrame(() => { if (host.isConnected) table.focus(); });

    /** The column keys the table shows now, in the order drawn. */
    const shownColumns = () => {
        const hidden = new Set(table.getHiddenColumns());
        return table.getColumnOrder().filter((i) => !hidden.has(i)).map((i) => cols[i].key);
    };
    /** The same, or null when it is just the layout's defaults. */
    const chosenColumns = () => {
        const now = shownColumns();
        return now.join() === boardDefaultColumns(flat, cols).join() ? null : now;
    };
    const editorColumns = {
        columnChoices: boardColumnChoices(), defaultColumns: (layout) => boardDefaultColumns(layout === 'flat'),
        groupChoices: boardGroupChoices(),
    };

    const actions = {
        expand: () => { _collapsed.clear(); saveCollapsed(); setLevels(0); },
        keepcols: async () => {
            const f = view.key ? getFilter(view.key) : null;
            if (!f || f.builtin) return;
            const columns = chosenColumns();
            try {
                await saveFilter({ ...f, columns });
                statusLine(columns
                    ? `“${f.label}” opens with ${columns.length} column${columns.length === 1 ? '' : 's'} now.`
                    : `“${f.label}” opens with the default columns now.`);
            } catch (err) { statusLine(`Could not keep the columns: ${err?.message || err}`); }
        },
        collapse: () => {
            for (const id of collapsibleIds()) _collapsed.add(id);
            saveCollapsed();
            refresh();
        },
        savefilter: () => openFilterEditor({
            model: MODEL, scope: SCOPE,
            seedExpr: view.expr, items: ITEMS, layouts: true, layout: flat ? 'flat' : 'tree', levels,
            // What you see is what the new view keeps.
            ...editorColumns, columns: chosenColumns(),
            // …and its formula columns, groups and totals.
            formulas: view.formulas, groupBy, totals,
            rowLabel: (i) => ({ id: i.ref, title: i.title, status: i.statusLabel, dot: i.type }),
            onSaved: openSavedFilter,
        }),
        ...Object.fromEntries(NEW_TYPES.map((t) =>
            [`new-${t}`, () => openNewItem(ctx.wm, { kind: t, ctx })])),
    };
    host.querySelector('.td-page__bar').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-a]');
        if (btn && actions[btn.dataset.a]) actions[btn.dataset.a]();
    });

    // A save/delete in the editor changes what this view means (or deletes it
    // outright — resolveFilter then lands on the default). Ad-hoc views own
    // their expression, so nothing in the store can move them.
    const unsub = onFiltersChanged(() => {
        if (view.adhoc) return;
        const before = view;
        view = resolveFilter(view.key);
        // Its layout or its formula columns changed: the page is drawn for
        // them, so open it again.
        const formulasOf = (v) => JSON.stringify(v.formulas || []);
        if (view.key === before.key && props?.flat !== true
                && ((view.layout === 'flat') !== flat || formulasOf(view) !== formulasOf(before))) {
            openBoard({ filter: view.key, label: view.label });
            return;
        }
        // Its levels changed: open the tree to them.
        if ((view.levels || 0) !== (before.levels || 0)) { levels = view.levels || 0; opened.clear(); }
        const sel = host.querySelector('[data-slot="levels"]');
        if (sel) sel.innerHTML = levelOptions(levels);
        // Its groups or totals changed: show them.
        if ((view.groupBy || null) !== (before.groupBy || null) || (view.totals || '') !== (before.totals || '')) {
            groupBy = flat && view.groupBy && cols.some((c) => c.key === view.groupBy) ? view.groupBy : null;
            totals = view.totals || '';
            groupFolded.clear();
            groupSelect();
        }
        // Its columns changed: show the new ones.
        if (String(view.columns || '') !== String(before.columns || '')) {
            const next = boardColumnSetup(view.columns, flat, cols);
            table.setData({ hiddenColumns: next.hiddenColumns, columnOrder: next.columnOrder });
        }
        const titleEl = host.querySelector('[data-slot="title"]');
        if (titleEl) titleEl.innerHTML = `${icon(esc(view.icon))} ${esc(view.label)}`;
        refresh();
    });

    // An edit made on an item page changes what this table shows. The bus event
    // is emitted by the item page after every successful write.
    //
    // NOTE the handle: EventBus.on() returns { id, dispose } and off() takes
    // THAT, not (name, handler) — a call shaped like removeEventListener finds
    // no listener id, returns false and leaves the subscription in place.
    const sub = _eventBus?.on?.(ev('backlog:changed'), () => {
        if (!view.adhoc) view = resolveFilter(view.key);
        refresh();
        // A change anywhere can move a formula's value (a roll-up, a parent's).
        loadFormulas();
    });

    return {
        title: view.label,
        destroy: () => {
            unsub();
            sub?.dispose?.();
            drag.destroy();
            host.removeEventListener('click', onCaret, true);
            mass.destroy();
            table.dispose();
        },
    };
}

/* ── kind: item — one backlog record ─────────────────────────────── */

function mountItem(host, props, ctx) {
    const id = Number(String(props?.id ?? '').replace(/^#/, ''));
    if (!id) {
        host.innerHTML = `<div class="tile-placeholder"><div class="tile-placeholder__title">No item</div>
            <div class="tile-placeholder__hint">no backlog item matched ${esc(String(props?.id ?? ''))}</div></div>`;
        return { title: 'Item' };
    }

    let item = null;                     // the authoritative record, refreshed on every write
    let dirty = false;
    // Has the user EDITED the target date on this render? An inherited date is
    // shown in the field, so saving the page would otherwise write it back as
    // this record's own and quietly stop it tracking its parent.
    let dueTouched = false;

    host.innerHTML = `
    <div class="td-page td-ticket">
        <div class="bd-ancestors" data-slot="ancestors"></div>
        <div data-slot="converted"></div>
        <div class="td-stagebar">
            <ol class="td-stages" data-slot="stages"></ol>
        </div>
        <div class="td-stageactions">
            <span class="td-stageactions__title">${icon('bolt')} Actions</span>
            <span data-slot="stageactions"></span>
        </div>
        <div class="td-mask">
            <section class="td-group">
                <div class="td-group__title">${TRACKER ? 'Ticket' : 'Backlog Item'}
                    <span class="td-group__actions">
                        <button class="ea-btn ea-btn--small ea-btn--danger" data-a="delete"
                                title="Delete this record">${icon('delete')} Delete</button>
                    </span>
                </div>
                <div class="td-group__body td-grid2" data-slot="record"></div>
            </section>
            <section class="td-group" data-slot="customfields" hidden></section>
            <section class="td-group" data-sec="refinement">
                <div class="td-group__title">Refinement</div>
                <div class="td-group__body" data-slot="refinement"></div>
            </section>
            <section class="td-group bd-acceptance" data-sec="acceptance">
                <div class="td-group__title">Acceptance criteria</div>
                <div class="td-group__body" data-slot="acceptance"></div>
            </section>
            <section class="td-group bd-plan" data-slot="planbox" hidden>
                <div class="td-group__title" data-slot="plantitle">Allocations</div>
                <div class="td-group__body" data-slot="plan"></div>
            </section>
            <section class="td-group" data-slot="childrenbox" hidden>
                <div class="td-group__title">Children
                    <span class="td-group__actions">
                        <button class="ea-btn ea-btn--small" data-a="attachchild"
                                title="Attach an existing item">${icon('search')} Add existing</button>
                        <button class="ea-btn ea-btn--small" data-a="addchild"
                                title="File a new one under this">${icon('add')} New</button>
                    </span>
                </div>
                <div class="td-group__body bd-children" data-slot="children"></div>
            </section>
            <section class="td-group" data-row="links">
                <div class="td-group__title">Links</div>
                <div class="td-group__body">
                    <div data-slot="links"><span class="td-dim">Loading…</span></div>
                    <div class="td-linkadd">
                        <select class="ea-tin td-linkadd__type" data-f="linktype">${linkTypeOptions()}</select>
                        <!-- Store-relative, and the placeholder has to say so: a bare number here
                             is read as a BACKLOG id, not a bug. Copying the ticket page's "#42"
                             invited a user to type a bug number and silently get item 42. -->
                        <input class="ea-tin td-mono td-linkadd__target" data-f="linktarget"
                               placeholder="7, STORY-7, BUG-42, or search…">
                        <button class="ea-btn" data-a="picklink" title="Find a record">${icon('search')}</button>
                        <button class="ea-btn" data-a="addlink">${icon('add_link')} Link</button>
                    </div>
                </div>
            </section>
            <section class="td-group" data-sec="desc">
                <div class="td-group__title">Description
                    <span class="td-group__actions" data-slot="descactions"></span>
                </div>
                <div class="td-group__body" data-slot="desc"><span class="td-dim">Loading…</span></div>
            </section>
            <section class="td-group">
                <div class="td-group__title td-group__title--tabs">
                    <span class="td-tabs" role="tablist">
                        <button type="button" class="td-tab td-tab--on" role="tab" aria-selected="true"
                                data-tab="comments">Comments</button>
                        <button type="button" class="td-tab" role="tab" aria-selected="false"
                                data-tab="history">History</button>
                    </span>
                    <span class="td-dim" data-slot="tabnote">— posted as ${esc(HUMAN_AUTHOR)}</span>
                </div>
                <div class="td-group__body" data-slot="comments" role="tabpanel"></div>
                <div class="td-group__body td-group__body--flush" data-slot="history" role="tabpanel" hidden></div>
            </section>
        </div>
    </div>`;

    const actionsEl = ctx?.pageActions || null;
    if (actionsEl) {
        actionsEl.innerHTML = `
            <div class="td-floatactions">
                <span class="td-savestate" data-slot="savestate" aria-live="polite"></span>
                <button class="ea-btn" data-a="cancel" disabled>${icon('undo')} Cancel</button>
                <button class="ea-btn ea-btn--primary" data-a="save" disabled>${icon('save')} ${autosaveMode().mode === 'off' ? 'Save' : 'Save now'}</button>
            </div>`;
    }

    const $ = (s) => host.querySelector(s) || actionsEl?.querySelector(s) || null;
    const fval = (k) => host.querySelector(`[data-f="${k}"]`)?.value?.trim() ?? '';
    // Auto-save (Settings › Behaviour), attached once `save` exists.
    let autosave = null;
    let edits = 0;
    const setDirty = (on) => {
        dirty = on;
        const save = $('[data-a="save"]'), cancel = $('[data-a="cancel"]');
        if (save) save.disabled = !on;
        if (cancel) cancel.disabled = !on;
        if (on && !applying) { edits++; autosave?.edited(); }
        if (!on) autosave?.clean();
    };
    // True while the page itself fills the form from a record (see apply).
    let applying = false;

    let tagInput = null;
    let composer = null;
    let commentEditing = null;    // the pencils on the thread (comment_edit.js)
    let acceptanceEditor = null;
    let descEditor = null;
    const fieldSelects = [];      // custom dropdowns replacing the bare <select>s
    let parentPicker = null;      // the shared search control (item_picker.js)
    /* The Parent row: drawn when the type lists any parent, AND whenever the
     * record already has one. `parents` is a guide, never enforced (STORY-0069),
     * so a parent written by hand — a top-level Decision filed under an epic, a
     * Question under a task — still reads, and stays where it is on a save,
     * instead of hiding the one field that would explain the breadcrumb. */
    const showsParent = (type = item.type) => parentTypesFor(type).length > 0 || Number(item.parent) > 0;
    let customFieldsCtl = null;   // the type's own fields (custom_fields.js)
    // Where a retype lands the record when its status has no match in the new
    // type (STORY-0071): asked when the Type select changes, sent with the save.
    let landing = null;           // { type, statusMap }
    let typeSelect = null;        // the Type select, put back when that question is cancelled
    // True while that question is open. An auto-save waits for the answer: a
    // save made meanwhile would carry the new type with no `statusMap`, the
    // bridge would send the status to the start, and the answer — or a Cancel —
    // would come too late to matter (see onTypeChange).
    let asking = false;
    // The type and status the file has, as the last save left them; a second
    // retype is asked about from where the record really is.
    let onDisk = { type: '', status: '' };
    // The type the FORM was drawn for. An auto-save does not redraw the form,
    // so after a retype it still has the old type's rows: what a save sends is
    // read by this type, never the record's new one, or a row the form never
    // drew (a parent, a subsystem) would be sent empty. `item` follows the
    // record — its moves, chevrons and refinement are the new type's.
    let formType = '';
    const destroyWidgets = () => {
        for (const w of [tagInput, composer, commentEditing, acceptanceEditor, descEditor, parentPicker, customFieldsCtl, ...fieldSelects]) {
            try { w?.destroy(); } catch { /* already gone */ }
        }
        fieldSelects.length = 0;
        parentPicker = null;
        tagInput = composer = commentEditing = acceptanceEditor = descEditor = customFieldsCtl = null;
    };

    /* ── record ─────────────────────────────────────────────────── */

    const renderRecord = () => {
        const field = (label, ctrl, span) =>
            `<div class="td-field${span ? ' td-span2' : ''}"><label>${label}</label>${ctrl}</div>`;
        const sel = (k, opts, cur) => `<select class="ea-tin" data-f="${k}">
            ${opts.map((o) => {
                const v = typeof o === 'object' ? o.value : o;
                const l = typeof o === 'object' ? o.label : o;
                return `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`;
            }).join('')}</select>`;
        const tin = (k, v) => `<input class="ea-tin" data-f="${k}" value="${esc(v ?? '')}">`;

        // Which rows this type actually has. `authorsPhase` and `hasParent` are
        // DERIVED — from where the milestone label is written, and from the
        // hierarchy rules in ./backlog_data.js — rather than being a second
        // per-type table here that could disagree with the New item form's.
        /**
         * The date field.
         *
         * An inherited date is shown IN THE INPUT, not beside it. The field is
         * meant to answer "when is this due", and the answer is the same whether
         * this record set the date or the thing it belongs to did — putting the
         * inherited one on a second line made the input look empty, which reads
         * as "no date" when there is one.
         *
         * It is read/write either way: type over it and it becomes this record's
         * own; clear it and it goes back to inheriting. A badge says which state
         * you are in, because those are the same date with different futures —
         * an inherited one moves when the parent does.
         *
         * WHAT MAKES IT AN OVERRIDE IS EDITING IT, not saving the page. Nothing
         * converts an inherited date to an owned one just because you changed
         * the title and hit Save — a silent conversion would quietly stop the
         * item tracking its parent, and nothing on screen would have said so.
         * See `dueTouched` below.
         */
        const dueField = () => {
            const inherited = String(item.effectiveDue || '').trim();
            const own = String(item.due || '').trim();
            const from = !own && inherited ? dueSource() : null;
            const over = dueOverrun(item);
            return `<div class="bd-duefield">
                <input class="ea-tin${!own && inherited ? ' bd-duefield__in--inherited' : ''}"
                       type="date" data-f="due" value="${esc(own || inherited)}"
                       ${from ? `title="From ${esc(itemRef(from))} — type a date to give this one its own"` : ''}>
                ${!own && inherited
                    ? `<span class="bd-duebadge" data-slot="duebadge"
                             title="${from ? `From ${esc(itemRef(from))}. ` : ''}Editing this gives this record its own date.">inherited</span>`
                    : ''}
                ${over
                    ? `<span class="bd-duewarn bd-duewarn--pill" data-slot="duewarn"
                             title="This is due after ${esc(itemRef(over))}, which is due ${esc(dueOf(over))} — that date is now wrong, or this one is.">
                           ${icon('warning')}after ${esc(itemRef(over))}
                       </span>`
                    : ''}
            </div>`;
        };

        /** The ancestor an inherited date actually came from, for the label. */
        const dueSource = () => {
            const byId = new Map(ITEMS.map((i) => [Number(i.id), i]));
            let cur = byId.get(Number(item.parent));
            const seen = new Set([Number(item.id)]);
            while (cur && !seen.has(Number(cur.id))) {
                seen.add(Number(cur.id));
                if (String(cur.due || '').trim()) return cur;
                cur = byId.get(Number(cur.parent));
            }
            return null;
        };

        /**
         * The read-only Phase field's tooltip: the ancestor the phase actually
         * comes from. Any record can pass its phase down (STORY-0069) — a
         * Decision, a Question, a story — so "the owning project or epic" is
         * no longer always true; the nearest ancestor with a phase is what the
         * bridge's EffectivePhase reads.
         */
        const phaseTitle = () => {
            if (String(item.phase || '').trim()) return 'Written in this record\'s file. A record of this type takes its phase from the one it sits under.';
            const byId = new Map(ITEMS.map((i) => [Number(i.id), i]));
            let cur = byId.get(Number(item.parent));
            const seen = new Set([Number(item.id)]);
            while (cur && !seen.has(Number(cur.id))) {
                seen.add(Number(cur.id));
                if (String(cur.phase || '').trim()) return `Inherited from ${itemRef(cur)}`;
                cur = byId.get(Number(cur.parent));
            }
            return 'Inherited from the record it sits under; none of them has a phase';
        };

        // A built-in this project hides on this type (Settings › Record types) is
        // not drawn, and `save` does not send it — its value stays in the file.
        formType = item.type;
        const shows = (f) => !isHidden('backlog', item.type, f);
        // A project, an epic, and a type of the project's own that holds others
        // write their phase; everything else inherits it (STORY-0069).
        const authorsPhase = typeAuthorsPhase('backlog', item.type);
        const hasParent = showsParent();
        const hasPoints = item.type !== 'project' && shows('points');

        $('[data-slot="record"]').innerHTML = `
            ${field('Reference', `<input class="ea-tin td-mono" value="${esc(itemRef(item))}" readonly>`)}
            ${field('Status', statusKnown('backlog', item.type, item.status)
                ? `<input class="ea-tin td-mono" data-f="status" value="${esc(humanizeItemStatus(item.status, item.type))}" readonly>`
                // Kept as it is and marked — see the bug page's markStatus.
                : `<input class="ea-tin td-mono td-unknown" data-f="status" value="${esc(item.status)}" readonly
                          title="'${esc(item.status)}' is not a status this project knows for a ${esc(item.type)}. It is kept as it is; move the item to fix it.">`)}
            <div class="td-field td-span2"><label class="td-req">Title</label>${tin('title', item.title)}</div>
            ${field('Type', sel('type', TYPES.map((t) => ({ value: t, label: typeLabelOf(t) })), item.type))}
            ${hasPoints ? field('Estimate', tin('points', item.points)) : ''}
            ${hasParent ? field('Parent', tin('parent', item.parent || '')) : ''}
            ${!shows('phase') ? '' : authorsPhase
                ? field('Phase', tin('phase', item.phase))
                : field('Phase', `<input class="ea-tin" value="${esc(item.effectivePhase || '—')}" readonly title="${esc(phaseTitle())}">`)}
            ${field('Assignee', '<select class="ea-tin" data-f="assignee"></select>')}
            ${shows('due') ? field('Target date', dueField()) : ''}
            ${shows('subsystem') ? field('Subsystem', tin('subsystem', item.subsystem)) : ''}
            ${shows('resolution') ? field('Resolution', sel('resolution', [{ value: '', label: '—' },
                // What the item's status allows (STORY-0064) — nothing while it
                // is open, or done. A value outside that list (typed by hand,
                // or allowed before the list was narrowed) is kept as its own
                // option, as on the bug page: without it the select reads "—"
                // and a save removes it.
                ...resolutionChoices('backlog', item.type, item.status, item.resolution || '')], item.resolution || '')) : ''}
            ${field('Reporter', '<select class="ea-tin" data-f="reporter"></select>')}
            ${shows('labels') ? `<div class="td-field td-span2"><label>Labels</label>${tin('labels', (item.labels || []).join(', '))}</div>` : ''}
            ${field('Created', `<input class="ea-tin td-mono" value="${esc(item.created || '—')}" readonly>`)}
            ${field('Updated', `<input class="ea-tin td-mono" value="${esc(formatStamp(item.updated) || '—')}" readonly>`)}`;

        setRowVisible(host.querySelector('[data-row="links"]'), shows('links'));
        // The type's own fields, redrawn with the record: what it now holds is
        // the baseline a save compares against.
        const cfSlot = host.querySelector('[data-slot="customfields"]');
        if (!customFieldsCtl && cfSlot) {
            customFieldsCtl = mountCustomFields(cfSlot, {
                store: 'backlog', type: item.type, values: item.fields || {}, errors: item.calcErrors || {},
                onChange: () => setDirty(true),
            });
        } else {
            customFieldsCtl?.setType(item.type);
            customFieldsCtl?.set(item.fields || {}, item.calcErrors || {});
        }

        try { tagInput?.destroy(); } catch { /* first render */ }
        const labelsEl = host.querySelector('[data-f="labels"]');
        tagInput = labelsEl
            ? attachTagInput(labelsEl, {
                suggestions: Array.from(new Set(ITEMS.flatMap((i) => i.labels || []))).sort(),
            })
            : null;

        // Custom controls, replacing the browser's own. Phase ALLOWS A NEW
        // VALUE: the phase vocabulary is not a fixed list, it is extended by
        // naming one, and a dropdown that cannot express "foundation-2" forces
        // the user out to a text file to say it.
        for (const s of fieldSelects) { try { s.destroy(); } catch { /* gone */ } }
        fieldSelects.length = 0;
        const attach = (name, spec) => {
            const el = host.querySelector(`[data-f="${name}"]`);
            if (!el || el.tagName !== 'SELECT') return null;
            const ctl = attachSelect(el, spec);
            fieldSelects.push(ctl);
            return ctl;
        };
        // The offered list, plus this item's OWN type if the deployment does not
        // offer it — a PROJ record opened in a plain backlog must still show
        // "Project" in its Type control rather than silently reading as the
        // first entry in a list it is not in. The same holds for a type the
        // project RETIRED (STORY-0067, STORY-0068): its records still open, from
        // a saved tab as from a list, and an ordinary save must not retype them
        // to whatever the list offers first — so it is listed, marked. Read from
        // the table now, not at load, as everything that lists types is; and a
        // type the table does not know at all (a hand edit) keeps its own name.
        const offered = offeredTypes('backlog').map((t) => t.name);
        const typeChoices = recordTypes('backlog').map((t) => t.name).filter((t) => offered.includes(t) || t === item.type);
        if (item.type && !typeChoices.includes(item.type)) typeChoices.push(item.type);
        landing = null;
        onDisk = { type: item.type, status: item.status };
        typeSelect = attach('type', {
            options: typeChoices.map((t) => ({
                value: t, icon: typeIconOf(t),
                label: !typeInfo('backlog', t) ? t : offered.includes(t) ? typeLabelOf(t) : typeInfo('backlog', t).retired
                    ? `${typeLabelOf(t)} (retired)` : typeLabelOf(t),
            })),
            value: item.type,
        });
        attach('assignee', {
            // Roles and teams stand in for a person (STORY-0085).
            optionsFor: () => [...assigneeChoices(), ...placeholderChoices()],
            value: item.assignee || '', emptyLabel: 'Unassigned', allowNew: true,
            // Naming somebody not on the roster adds them to it when the item
            // is saved: the bridge does it for every route a record is assigned
            // by (server/TeamGrowth.cs), so picking a name and backing out adds
            // nobody.
        });
        // Who is FOLLOWING THIS UP, as opposed to who is doing it. Editable
        // rather than stamped at creation: handing a follow-up to a colleague is
        // a normal thing to do, and a reporter you cannot correct makes the
        // dashboard's "assigned by me" scope wrong for good.
        attach('reporter', {
            optionsFor: assigneeChoices,
            value: item.reporter || '', emptyLabel: 'Nobody', allowNew: true,
            onChange: (v) => { rememberAssignee(v); },
        });
        // The SAME control the New item page uses — changing an item's parent is
        // the same act whether the item exists yet or not, and a second copy
        // would be a second set of rules about which types may hold which.
        try { parentPicker?.destroy(); } catch { /* first render */ }
        parentPicker = null;
        const parentEl = host.querySelector('[data-f="parent"]');
        if (parentEl) {
            parentPicker = attachParentPicker(parentEl, {
                typeOf: () => item.type,
                value: Number(item.parent) || 0,
                excludeId: () => Number(item.id) || 0,
            });
        }
        const phaseEl = host.querySelector('[data-f="phase"]');
        if (phaseEl && phaseEl.tagName === 'INPUT') {
            const holder = document.createElement('select');
            for (const attr of phaseEl.attributes) holder.setAttribute(attr.name, attr.value);
            phaseEl.replaceWith(holder);
            fieldSelects.push(attachSelect(holder, {
                optionsFor: () => PHASES, value: item.phase || '', allowNew: true,
                emptyLabel: 'No phase',
            }));
        }
    };

    const renderAncestors = () => {
        const chain = Array.isArray(item.ancestors) ? item.ancestors : [];
        const el = $('[data-slot="ancestors"]');
        el.innerHTML = chain.length
            ? chain.map((a) =>
                `<button type="button" class="bd-item__ref" data-goto="${a.id}">${esc(itemRef(a))}</button>
                 <span>${esc(a.title)}</span><span class="bd-ancestors__sep">›</span>`).join('')
              + `<span>${esc(item.title)}</span>`
            : `<span class="td-dim">${item.type === 'epic' ? 'Top-level epic'
                : isCustomType('backlog', item.type) && !parentTypes('backlog', item.type).length
                    ? `Top-level ${esc(String(typeInfo('backlog', item.type)?.label || item.type).toLowerCase())}`
                    : 'Not placed under a parent yet'}</span>`;
    };

    /* ── lifecycle ──────────────────────────────────────────────── */

    // The chevrons and the buttons are BOTH derived from this item's own ladder
    // (an epic has no `review`, a task no `refined`), so a type change repaints
    // a different lifecycle rather than offering transitions the server rejects.
    const renderStages = () => {
        const ladder = item.ladder?.length ? item.ladder : ladderFor(item.type);
        const stage = stageOf(item);
        // Off the ladder, drawn as one more chevron: the type's `dropped` status.
        const dropped = isDropped(item.type, item.status);

        $('[data-slot="stages"]').innerHTML = ladder.map((s, i) =>
            `<li class="td-stage ${!dropped && i < stage ? 'td-stage--done' : ''} ${i === stage ? 'td-stage--active' : ''}"
                 data-stage="${i}"><span class="td-stage__num">${i + 1}</span><span class="td-stage__label">${esc(humanizeItemStatus(s, item.type))}</span></li>`).join('')
            + (dropped ? `<li class="td-stage td-stage--active bd-stage--dropped"><span class="td-stage__label">${esc(humanizeItemStatus(item.status, item.type))}</span></li>` : '');

        const gaps = refinementGaps(item);
        // `isClosedItem` (done OR dropped), not a stage index: `stageOf` reports -1 for a
        // dropped record, so a stage test would offer the action on something terminal.
        // The workflow buttons go into this SAME innerHTML — the strip is repainted on
        // every transition, so anything appended afterwards survives until the first time
        // the user moves the item and then silently disappears.
        const closed = isClosedItem(item);
        $('[data-slot="stageactions"]').innerHTML = itemMovesFor(item).map(({ label, to: target }, i) => {
            const blocked = isGated(target, item.type) && gaps.length > 0;
            return `<button class="ea-btn td-stageaction ${i === 0 && !blocked ? 'ea-btn--primary td-stageaction--primary' : ''}"
                        data-wf="${esc(target)}" data-wflabel="${esc(label)}" ${blocked ? 'disabled' : ''}
                        title="${blocked ? esc(`${gaps.length} thing${gaps.length === 1 ? '' : 's'} still missing — see Refinement`) : ''}">${esc(label)}</button>`;
        }).join('')
            // The project's own actions (Settings › Workflow), after the moves.
            + actionsFor('backlog', item.type, item.status, item).map((a) =>
                `<button class="ea-btn td-stageaction td-stageaction--custom" data-wact="${esc(a.id)}">${icon('bolt')} ${esc(a.label)}</button>`).join('')
            + WORKFLOW_ACTIONS.filter((a) => a.when(closed, item.type, item)).map((a) =>
                `<button class="ea-btn td-stageaction td-stageaction--alt" data-wfa="${esc(a.id)}"
                         title="${esc(textOf(a.title, item.type))}">${icon(a.icon)} ${esc(textOf(a.label, item.type))}</button>`).join('');
    };

    /* ── refinement checklist ───────────────────────────────────── */

    const renderRefinement = () => {
        // A project never passes through `refined` either, and for the same
        // reason a task does not: it has no acceptance criteria of its own. What
        // it does have is a subtree, so the panel answers the question you
        // actually opened a project to ask — how much of it is late.
        if (item.type === 'project') {
            const ref = itemRef(item);
            const inside = ITEMS.filter((x) => x.projectRef === ref && Number(x.id) !== Number(item.id));
            const open = inside.filter((x) => !isClosedItem(x));
            const late = open.filter((x) => x.dueState === 'overdue');
            const undated = open.filter((x) => x.dueState === 'none');
            $('[data-slot="refinement"]').innerHTML = inside.length
                ? `<ul class="bd-gaps${late.length ? '' : ' bd-gaps--met'}">
                     <li>${inside.length} item${inside.length === 1 ? '' : 's'} under this project,
                         ${open.length} still open</li>
                     ${late.length ? `<li>${late.length} overdue</li>` : ''}
                     ${undated.length ? `<li>${undated.length} with no target date</li>` : ''}
                   </ul>`
                : '<div class="td-dim">Nothing under this project yet.</div>';
            return;
        }

        // A task never passes through `refined` — it goes draft → in-progress —
        // so the five-check panel would be a checklist it can never satisfy.
        // What it DOES have is acceptance criteria of its own: a task does NOT
        // inherit its parent's. It used to say it did, which was a claim about
        // data that was never true — nothing anywhere copied or resolved them —
        // and it left tasks looking covered by criteria that described something
        // else.
        // So does any type that has no `ready` status — a type of the project's
        // own that is never refined, or a story whose `refined` was taken off
        // (STORY-0073): the gate is its `ready` status, so with none there is
        // nothing for the five checks to unlock. A type the table does not know
        // reads as a story, as its ladder does.
        if (item.type === 'task' || (typeInfo('backlog', item.type) && !roleStatus('backlog', item.type, 'ready'))) {
            const met = (item.criteria || []).filter((c) => c.done).length;
            const total = (item.criteria || []).length;
            $('[data-slot="refinement"]').innerHTML = total
                ? `<ul class="bd-gaps${met === total ? ' bd-gaps--met' : ''}">
                       <li>${met} of ${total} acceptance criteria met</li>
                   </ul>`
                : item.type === 'task'
                    ? `<div class="td-dim">A task goes straight from draft to in progress.
                   Give it acceptance criteria below if what "done" means is worth
                   writing down.</div>`
                    : `<div class="td-dim">${esc(typeWithArticle('backlog', item.type).replace(/^a/, 'A'))} is never refined.
                   Give it acceptance criteria below if what "done" means is worth
                   writing down.</div>`;
            return;
        }

        // Read the rules rather than restating them: the skill and this panel
        // must agree on what "refined" means, and a second copy of the list is
        // how they stop agreeing.
        const gapKeys = new Set(refinementGaps(item).map((g) => g.key));
        const met = [], missing = [];
        for (const rule of REFINEMENT_RULES) {
            (gapKeys.has(rule.key) ? missing : met).push(rule.label);
        }

        $('[data-slot="refinement"]').innerHTML = missing.length
            ? `<div class="td-dim" style="margin-bottom:6px">Not refined yet — ${missing.length} of ${missing.length + met.length} checks outstanding.</div>
               <ul class="bd-gaps">${missing.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
               ${met.length ? `<ul class="bd-gaps bd-gaps--met">${met.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}`
            : `<ul class="bd-gaps bd-gaps--met">${met.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`;
    };

    /* ── acceptance criteria ────────────────────────────────────── */

    /**
     * Acceptance criteria as a REAL checklist, not markdown you have to hand-edit.
     *
     * Each row is a checkbox you tick, and each edit is one addressed operation
     * on one line (`POST /api/backlog/{id}/criteria`) rather than a rewrite of
     * the whole section. That matters because the section is hand-authored
     * markdown that may carry a sentence of context or a nested sub-bullet —
     * regenerating it from the parsed rows would delete all of that the first
     * time anyone ticked a box.
     *
     * The markdown view is still one click away, for bulk edits and for anything
     * a checklist cannot express.
     */
    let acceptanceRaw = false;      // showing the markdown editor instead

    const criterion = (c, i) => `
        <li class="bd-crit-row${c.done ? ' bd-crit-row--done' : ''}">
            <input type="checkbox" class="bd-crit-row__box" data-crit-toggle="${i}"
                   ${c.done ? 'checked' : ''}
                   aria-label="${esc(c.text)}">
            <button type="button" class="bd-crit-row__text" data-crit-edit="${i}"
                    title="Click to edit">${esc(c.text)}</button>
            <button type="button" class="bd-crit-row__rm" data-crit-remove="${i}"
                    title="Remove" aria-label="Remove criterion">${icon('close')}</button>
        </li>`;

    const renderAcceptance = () => {
        const el = $('[data-slot="acceptance"]');
        try { acceptanceEditor?.destroy(); } catch { /* first render */ }
        acceptanceEditor = null;

        const list = item.criteria || [];
        const done = list.filter((c) => c.done).length;

        if (acceptanceRaw) {
            el.innerHTML = `
                <textarea class="ea-tin td-area" data-f="acceptance"
                    placeholder="- [ ] one checkable outcome per line"></textarea>
                <div class="bd-acceptance__foot">
                    <button class="ea-btn" data-a="save-acceptance">${icon('save')} Save</button>
                    <button class="ea-btn" data-a="acceptance-list">${icon('checklist')} Back to checklist</button>
                </div>`;
            const ta = el.querySelector('textarea');
            // A placeholder body means "nothing authored yet" — showing the
            // literal "_(not refined yet)_" invites saving it back as content.
            ta.value = /^_\(.*\)_$/.test((item.acceptance || '').trim()) ? '' : (item.acceptance || '');
            acceptanceEditor = attachMarkdownEditor(ta, { onStatus: statusLine, minHeight: 130 });
            return;
        }

        el.innerHTML = `
            ${list.length
                ? `<ul class="bd-crit-list">${list.map(criterion).join('')}</ul>`
                : '<div class="td-dim bd-crit-empty">No acceptance criteria yet.</div>'}
            <div class="bd-crit-add">
                ${icon('add')}
                <input class="ea-tin bd-crit-add__input" data-crit-new
                       placeholder="Add a criterion — one checkable outcome">
            </div>
            <div class="bd-acceptance__foot">
                <span class="td-dim">${criteriaCell(done, list.length)}</span>
                <span class="td-spacer"></span>
                <button class="ea-btn ea-btn--small" data-a="acceptance-raw">${icon('edit_note')} Edit as markdown</button>
            </div>`;
    };

    /** One addressed edit, then repaint from what the bridge says it now is. */
    const criteriaOp = async (op, index, value) => {
        try {
            const res = await fetch(apiUrl(`/backlog/${item.id}/criteria`), {
                method: 'POST',
                headers: { 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify({ op, index, value }),
            });
            const j = await res.json().catch(() => null);
            if (!res.ok || !j?.ok) throw new Error(j?.error || `HTTP ${res.status}`);
            apply(j.item);
            await broadcast();
        } catch (err) {
            statusLine(`Criteria update failed: ${err?.message || err}`);
            renderAcceptance();   // put the checkbox back where the file says it is
        }
    };

    /* ── children ───────────────────────────────────────────────── */

    /* ── the plan: allocations, bookings, effort (EPIC-0080) ─────── */

    let planCtl = null;
    const renderPlan = (unfold = 0) => {
        const box = $('[data-slot="planbox"]');
        const slot = $('[data-slot="plan"]');
        const title = $('[data-slot="plantitle"]');
        // An allocation's or booking's own page: its periods.
        if (isPlanRecord(item.type)) {
            box.hidden = false;
            title.textContent = 'Effort';
            planCtl = null;
            mountEffortList(slot, { item, status: statusLine, onSaved: async (saved) => { applyFresh(saved); await broadcast(); } });
            return;
        }
        const planned = (item.childItems || []).some((c) => isPlanRecord(c.type));
        box.hidden = !takesAllocations(item.type) && !planned;
        if (box.hidden) { planCtl = null; return; }
        title.textContent = 'Allocations';
        if (planCtl?.dirty()) return;
        planCtl = mountAllocations(slot, {
            item, status: statusLine, unfold,
            open: (cid) => ctx.wm?.openInTabFromContext?.(ctx, KIND.item, { id: String(cid), label: `#${cid}` }),
            // A child changed: re-read this record for its new totals, keeping
            // whatever is being edited above.
            onChanged: async (saved, keep = 0) => {
                try {
                    const fresh = saved || await fetchItem(item.id);
                    item.childItems = fresh.childItems;
                    item.fields = { ...item.fields, ...calculatedOf(fresh) };
                    item.calcErrors = fresh.calcErrors;
                    customFieldsCtl?.rebase({ ...(item.fields || {}) }, item.calcErrors || {});
                    planCtl = null;
                    renderPlan(keep);
                    renderChildren();
                    await broadcast();
                } catch (err) { statusLine(`Reload failed: ${err?.message || err}`); }
            },
        });
    };
    /** Only a record's calculated values: what a child's change moves. */
    const calculatedOf = (fresh) => Object.fromEntries(customFields('backlog', fresh.type)
        .filter((f) => f.type === 'calculated').map((f) => [f.name, fresh.fields?.[f.name] ?? '']));

    const renderChildren = () => {
        const box = $('[data-slot="childrenbox"]');
        // A record with no lifecycle of its own (an allocation, STORY-0083) is
        // not work to list here: the Allocations section shows it.
        const kids = (Array.isArray(item.childItems) ? item.childItems : []).filter((c) => hasLifecycle('backlog', c.type));
        const canFile = childTypesFor(item.type).length > 0;
        box.hidden = !canFile && kids.length === 0;
        // Children it already has stay listed; New files none when no type may
        // go under this one any more (a retired child type, STORY-0073).
        const newChild = box.querySelector('[data-a="addchild"]');
        if (newChild) newChild.disabled = !canFile;
        $('[data-slot="children"]').innerHTML = kids.length
            ? kids.map((c) => `
                <div class="bd-childrow" data-child="${c.id}">
                    ${typeGlyph(c.type)}
                    <button type="button" class="bd-item__ref" data-goto="${c.id}">${esc(itemRef(c))}</button>
                    <span class="bd-childrow__title">${esc(c.title)}</span>
                    <span class="td-dim bd-childrow__who">${esc(c.assignee || '')}</span>
                    ${TRACKER ? (duePill(c) || '<span></span>') : `<span class="td-dim bd-childrow__points">${esc(c.points || '')}</span>`}
                    ${statusPill(c.status, c.type)}
                </div>`).join('')
            : '<div class="td-dim bd-children__empty">No children yet.</div>';
    };

    /** Re-read only the children: a full apply() would throw away unsaved edits
     *  to THIS record for a change made to one of its children. */
    const refreshChildren = async () => {
        try {
            const fresh = await fetchItem(item.id);
            item.childItems = fresh.childItems;
            renderChildren();
        } catch (err) { statusLine(`Reload failed: ${err?.message || err}`); }
    };

    /* The board's row menu, for one child: its moves and actions, the ways to
       open it, and the record operations that make sense away from the board. */
    const onChildMenu = (e) => {
        const row = e.target.closest('[data-child]');
        if (!row) return;
        const cid = Number(row.dataset.child);
        const model = ITEMS.find((x) => Number(x.id) === cid)
            || (item.childItems || []).find((x) => Number(x.id) === cid);
        if (!model) return;
        e.preventDefault();
        const ref = itemRef(model);
        const props = { id: String(model.id), label: itemLabel(model) || ref };
        const moves = itemMovesFor(model);
        const acts = actionsFor('backlog', model.type, model.status, model);
        showContextMenu(e.clientX, e.clientY, [
            ...moves.map((m) => ({
                label: m.label, icon: isDropped(model.type, m.to) ? 'block' : 'swap_horiz',
                action: `move:${m.to}:${m.label}`,
                disabled: isGated(m.to, model?.type) && refinementGaps(model).length > 0,
            })),
            ...acts.map((a) => ({ label: a.label, icon: 'bolt', action: `act:${a.id}` })),
            ...(moves.length || acts.length ? [{ separator: true }] : []),
            { label: 'Open', icon: 'open_in_new', action: 'open' },
            { label: 'Open in new window', icon: 'web_asset', action: 'open-window' },
            { label: 'Open in split right', icon: 'splitscreen_vertical_add', action: 'open-split-h' },
            { separator: true },
            { label: 'Add child…', icon: 'add', action: 'add-child',
              disabled: childTypesFor(model.type).length === 0 },
            { separator: true },
            { label: 'Delete…', icon: 'delete', action: 'delete', danger: true },
            { separator: true },
            { label: 'Copy reference', icon: 'content_copy', action: 'copy-ref' },
        ], async (action) => {
            const a = String(action);
            if (a.startsWith('act:')) {
                const full = await fetchItem(model.id).catch(() => null);
                if (full && await runItemAction(full, a.slice(4))) { await broadcast(); await refreshChildren(); }
                return;
            }
            if (a.startsWith('move:')) {
                const [, to, ...rest] = a.split(':');
                const move = moves.find((m) => m.to === to && m.label === rest.join(':'));
                if (!move) return;
                try {
                    // A fresh copy: the flow reads the record, not the row.
                    const full = await fetchItem(model.id);
                    const patch = await planItemMove(full, move);
                    if (!patch) { statusLine('Status unchanged.'); return; }
                    await patchItem(model.id, patch);
                    await broadcast();
                    await refreshChildren();
                    statusLine(`${ref} → ${humanizeItemStatus(patch.status || model.status, patch.type || model.type)}.`);
                } catch (err) { statusLine(`Could not move ${ref}: ${err?.message || err}`); }
                return;
            }
            switch (a) {
                case 'open': ctx.wm?.openInTabFromContext?.(ctx, KIND.item, props); break;
                case 'open-window': ctx.wm?.navigate?.(KIND.item, props, { ctx, dest: 'window' }); break;
                case 'open-split-h': ctx.wm?.navigate?.(KIND.item, props, { ctx, dest: 'split-h' }); break;
                case 'add-child': {
                    const kind = childTypesFor(model.type)[0];
                    if (kind) openNewItem(ctx.wm, { kind, parent: model.id, ctx });
                    break;
                }
                case 'delete':
                    if (await confirmDelete(model, { onStatus: statusLine })) { await broadcast(); await refreshChildren(); }
                    break;
                case 'copy-ref':
                    navigator.clipboard.writeText(ref)
                        .then(() => statusLine(`Copied ${ref}.`))
                        .catch((err) => statusLine(`Copy failed: ${err?.message || err}`));
                    break;
            }
        });
    };
    host.addEventListener('contextmenu', onChildMenu);

    /* ── links ─────────────────────────────────────────────────────────────
       Outgoing links are this item's own and removable here; incoming ones are
       stored on the OTHER record (see links.js: only the authored direction is
       ever written) so they show read-only with a note saying where they live.

       A target may be in EITHER store, so everything here is addressed by Ref
       rather than by a bare id — a bare number is store-relative, and bug 7 and
       STORY-0007 are two different records. This is the same code the bug mask
       runs, with 'backlog' as the origin store: a link written from one end and
       read from the other has to mean the same thing on both pages. */

    const linkRow = (rel, ref, ownToken) => {
        const row = findRow(ref);
        const shown = row?.label || displayRef(ref);
        return `<div class="td-linkrow">
            <span class="td-linkrow__rel">${esc(rel)}</span>
            <button type="button" class="td-mono td-link" data-open="${esc(refKey(ref))}">${esc(shown)}</button>
            <span class="td-linkrow__title ${row?.closed ? 'td-dim' : ''}">${esc(row?.title
                || (ref.store === 'backlog' ? '(no such item)' : '(no such bug)'))}</span>
            ${ownToken
                ? `<button type="button" class="ea-btn ea-btn--small" data-unlink="${esc(ownToken)}"
                       title="Remove this link">${icon('link_off')}</button>`
                : `<span class="td-dim" title="Stored on ${esc(shown)} — remove it there">from ${esc(shown)}</span>`}
        </div>`;
    };

    const renderLinks = () => {
        const el = $('[data-slot="links"]');
        if (!el) return;
        const { outgoing, incoming } = linkRows(item, itemRefOf(item), 'backlog', allRows());
        el.innerHTML = (outgoing.length || incoming.length)
            // `l.raw` is the token EXACTLY as stored, which is what [data-unlink] has to
            // match: a legacy token does not round-trip through formatLink (`related 5`
            // normalises to `relates-to 5`), so re-formatting it here would make Remove
            // a silent no-op on precisely the records worth rescuing.
            ? outgoing.map((l) => linkRow(linkTypeDef(l.type)?.label || l.type, l.target, l.raw)).join('')
                + incoming.map((l) => linkRow(l.label, l.target, null)).join('')
            : '<div class="td-dim">No links.</div>';
    };

    const commitLinks = async (next) => {
        try {
            const fresh = await patchItem(item.id, { links: next });
            // Repaint the links pane ONLY, the way the ticket page does. A full
            // apply() would rebuild the record form from the server copy, close an
            // open description or acceptance editor and clear the dirty flag — so
            // adding a link while a title edit or a half-written paragraph was
            // unsaved threw that work away with nothing but "Links updated." to
            // show for it. The patch carried only `links`, so only `links` moved.
            item.links = Array.isArray(fresh.links) ? fresh.links : next;
            renderLinks();
            await broadcast();
            statusLine('Links updated.');
        } catch (err) {
            statusLine('Link update failed: ' + (err?.message || err));
        }
    };

    /** The cross-store picker as a way INTO the target field — the field stays typable,
     *  so there are two ways in and still only one parser reading what comes out. */
    const pickLink = async () => {
        const picked = await openRecordPicker({
            title: 'Link to…',
            stores: storesAvailable(),
            exclude: itemRefOf(item),
        });
        if (!picked?.target || !host.isConnected) return;
        const f = $('[data-f="linktarget"]');
        if (f) f.value = formatRef(picked.target, 'backlog');
    };

    const addLink = async () => {
        const type = $('[data-f="linktype"]')?.value;
        const target = parseRef(($('[data-f="linktarget"]')?.value || '').trim(), 'backlog');
        const problem = validateNewLink(item, itemRefOf(item), type, target, 'backlog');
        if (problem) { statusLine(problem); return; }
        if (!findRow(target)) { statusLine(`${displayRef(target)} is not in the store.`); return; }
        // canonRef re-derives the prefix from the record actually found, so typing
        // STORY-7 at an epic stores EPIC-0007 rather than a prefix already stale.
        await commitLinks([...(item.links || []), formatLink(type, canonRef(target), 'backlog')]);
        const field = $('[data-f="linktarget"]');
        if (field) field.value = '';
    };

    // The link adder's own controls (BUG-0011), made once: they live outside the
    // record slot that `fieldSelects` is rebuilt in. See the bug page.
    const linkWidgets = [];
    {
        const typeEl = host.querySelector('[data-f="linktype"]');
        if (typeEl) linkWidgets.push(attachSelect(typeEl, { options: LINK_TYPES.map((d) => ({ value: d.type, label: d.label })) }));
        linkWidgets.push(attachRecordTypeahead(host.querySelector('[data-f="linktarget"]'), {
            stores: storesAvailable(), selfStore: 'backlog',
            exclude: () => (item ? itemRefOf(item) : null),
            onEnter: () => addLink(),
        }));
    }

    /* ── description + comments ─────────────────────────────────── */

    /* ── description ─────────────────────────────────────────────────
     *
     * Editable, which it was not: the mask let you file a description and then
     * never change it, so the one field with room to say WHY was write-once. It
     * is the same shape the acceptance criteria already use — read it as
     * rendered markdown, edit it in the composer one click away, with the same
     * paste-a-screenshot support the create mask has.
     *
     * The placeholder the bridge writes for an empty description
     * (`_(no description provided)_`) is never loaded into the editor: saving it
     * back would turn a placeholder into content. */
    let descRaw = false;

    const renderDesc = () => {
        const el = $('[data-slot="desc"]');
        const actions = $('[data-slot="descactions"]');
        try { descEditor?.destroy(); } catch { /* first render */ }
        descEditor = null;

        if (!descRaw) {
            el.className = 'td-group__body td-md';
            el.innerHTML = md(item.description) || '<span class="td-dim">No description.</span>';
            if (actions) {
                actions.innerHTML = `<button class="ea-btn ea-btn--small" data-a="desc-edit"
                    title="Edit the description">${icon('edit_note')} Edit</button>`;
            }
            return;
        }

        el.className = 'td-group__body';
        el.innerHTML = `<textarea class="ea-tin td-area" data-f="description"
            placeholder="Why this matters, and for whom. Paste a screenshot to attach it."></textarea>`;
        if (actions) {
            actions.innerHTML = `
                <button class="ea-btn ea-btn--small ea-btn--primary" data-a="desc-save">${icon('save')} Save</button>
                <button class="ea-btn ea-btn--small" data-a="desc-cancel">Cancel</button>`;
        }
        const ta = el.querySelector('textarea');
        ta.value = /^_\(.*\)_$/.test((item.description || '').trim()) ? '' : (item.description || '');
        descEditor = attachMarkdownEditor(ta, { onStatus: statusLine, minHeight: 160 });
        requestAnimationFrame(() => ta.focus());
    };

    const saveDescription = async () => {
        try {
            apply(await patchItem(item.id, {
                description: host.querySelector('[data-f="description"]')?.value || '',
            }));
            await broadcast();
            statusLine('Description saved.');
        } catch (err) { statusLine(`Save failed: ${err?.message || err}`); }
    };

    // `idx` is the comment's position in the file — see comment_edit.js.
    const commentHTML = (c, idx) => `
        <div class="td-wentry td-wentry--${c.author === HUMAN_AUTHOR ? 'human' : 'agent'}${c.note ? ' td-wentry--move' : ''}" data-cidx="${idx}">
            <span class="td-avatar">${esc(initials(c.author))}</span>
            <div>
                <div class="td-wentry__head">
                    <b>${esc(c.author)}</b>
                    <span class="td-dim td-mono">${esc(formatStamp(c.date))}</span>
                    ${statusTag(c.note, item.type)}
                    ${editButtonHTML()}
                </div>
                <div class="td-wentry__text td-md">${md(c.body)}</div>
            </div>
        </div>`;

    // The active tab lives OUT here, not inside the slot renderComments wipes on every
    // post, save, cancel, live reload and initial load. The lookup is host-scoped, so
    // two open item tiles cannot cross-toggle each other's tabs.
    let recordTab = 'comments';
    /** An allocation or booking is a line of a plan, not a piece of work: no
     *  refinement, criteria, description or comments — its effort and history. */
    const planLayout = () => {
        const plan = isPlanRecord(item?.type);
        for (const k of ['refinement', 'acceptance', 'desc']) {
            const sec = host.querySelector(`[data-sec="${k}"]`);
            if (sec) sec.hidden = plan;
        }
        const tab = host.querySelector('[data-tab="comments"]');
        if (tab) tab.hidden = plan;
        if (plan) recordTab = 'history';
    };
    const showTab = (name) => {
        recordTab = name === 'history' ? 'history' : 'comments';
        host.querySelectorAll('.td-tab').forEach((b) => {
            const on = b.dataset.tab === recordTab;
            b.classList.toggle('td-tab--on', on);
            b.setAttribute('aria-selected', String(on));
        });
        const c = $('[data-slot="comments"]'), h = $('[data-slot="history"]'), n = $('[data-slot="tabnote"]');
        if (c) c.hidden = recordTab !== 'comments';
        if (h) h.hidden = recordTab !== 'history';
        if (n) n.textContent = recordTab === 'comments' ? `— posted as ${HUMAN_AUTHOR}` : '— newest first';
    };
    // A delegated listener on `host` needs no removal — `host` is the shell's content
    // slot, discarded wholesale on the next mount.
    host.addEventListener('click', (e) => {
        const b = e.target.closest('[data-tab]');
        if (b) showTab(b.dataset.tab);
    });
    // History rides on the item object from fetchItem / patchItem / postItemComment /
    // duplicateItem, so painting this pane costs no request.
    const renderHistoryPane = (record) => {
        const el = $('[data-slot="history"]');
        if (el) renderHistory(el, record);
    };

    const renderComments = () => {
        const el = $('[data-slot="comments"]');
        try { composer?.destroy(); } catch { /* previous mount already gone */ }
        composer = null;
        try { commentEditing?.destroy(); } catch { /* previous mount already gone */ }
        commentEditing = null;
        // Newest first, composer at the top — the reply you just wrote appears
        // where you are looking. Same reasoning as the bug mask.
        const thread = item.comments || [];
        const comments = thread.map((c, idx) => [c, idx]).reverse();
        el.innerHTML = `
            <div class="td-composer">
                <span class="td-avatar">${esc(initials(HUMAN_AUTHOR))}</span>
                <div class="td-composer__box">
                    <textarea class="ea-tin td-area" rows="2"
                        placeholder="Add a comment as ${esc(HUMAN_AUTHOR)}… (Enter posts, Alt+Enter for a new line)"></textarea>
                </div>
            </div>
            <div class="td-wstream">${comments.length ? comments.map(([c, idx]) => commentHTML(c, idx)).join('') : '<div class="td-dim">No comments yet.</div>'}</div>`;
        commentEditing = attachCommentEditing(el.querySelector('.td-wstream'), {
            comments: thread, path: `/backlog/${item.id}`, onStatus: statusLine,
            onSaved: (answer) => apply(answer.item),
        });

        composer = attachMarkdownEditor(el.querySelector('textarea'), {
            submitLabel: 'Comment',
            onStatus: statusLine,
            onSubmit: async (text) => {
                if (!text) { statusLine('Nothing to post.'); return; }
                try {
                    apply(await postItemComment(item.id, text, HUMAN_AUTHOR));
                    statusLine('Comment added.');
                } catch (err) { statusLine(`Comment failed: ${err?.message || err}`); }
            },
        });
    };

    /* ── attaching an existing child ─────────────────────────────────
     *
     * The same picker the Parent field uses, from the other end: re-parenting
     * X under Y is one operation, and "add a child" and "set my parent" are two
     * views of it. Descendants are excluded because a cycle is the one thing
     * the tree cannot render — the bridge rejects it too, but offering a choice
     * that will be refused is worse than not offering it. */

    const descendantIds = (rootId) => {
        const out = new Set();
        const walk = (pid) => {
            for (const child of ITEMS.filter((i) => Number(i.parent) === Number(pid))) {
                if (out.has(child.id)) continue;
                out.add(child.id);
                walk(child.id);
            }
        };
        walk(rootId);
        return [...out];
    };

    const attachChild = async () => {
        const picked = await openItemPicker({
            title: `Add an existing item under ${itemRef(item)}`,
            types: childTypesFor(item.type),
            excludeIds: [Number(item.id), ...descendantIds(item.id)],
        });
        if (!picked || !picked.id) return;
        try {
            await patchItem(picked.id, { parent: item.id });
            apply(await fetchItem(item.id));
            await broadcast();
            statusLine(`${picked.ref} moved under ${itemRef(item)}.`);
        } catch (err) {
            statusLine(`Could not attach ${picked.ref}: ${err?.message || err}`);
        }
    };

    /* ── the write path ─────────────────────────────────────────── */

    /** One place where a fresh record becomes the rendered page, so no caller
     *  has to remember which sections a write invalidates. */
    const apply = (fresh) => {
        applying = true;
        try { applyFresh(fresh); } finally { applying = false; }
    };
    const applyFresh = (fresh) => {
        item = fresh;
        dueTouched = false;
        // A repaint means the record moved on; an open editor holding the
        // previous text would silently save it back over the new one.
        descRaw = false;
        renderAncestors();
        const conv = host.querySelector('[data-slot="converted"]');
        if (conv) conv.innerHTML = convertedBanner(item);
        renderRecord();
        renderStages();
        renderRefinement();
        renderAcceptance();
        renderPlan();
        renderChildren();
        renderLinks();
        renderDesc();
        renderComments();
        renderHistoryPane(item);
        planLayout();
        // Last, so the History tab stays open across a comment post or a save.
        showTab(recordTab);
        setDirty(false);
    };

    /** Re-read the whole backlog so the tree, the rail counts and the parent
     *  pickers agree with what was just written, then tell the other pages. */
    const broadcast = async () => {
        try { await loadBacklog(); } catch (err) { console.warn('[bugdesk] backlog reload failed', err); }
        _eventBus?.emit?.(ev('backlog:changed'), { id: item?.id });
    };

    const save = async ({ auto = false } = {}) => {
        // A retype is waiting for where its status goes; the answer goes with the save.
        if (asking) { statusLine('Choose the status for the new type first.'); return; }
        const fieldError = customFieldsCtl?.validate();
        if (fieldError) {
            statusLine(`Not saved: ${fieldError}`);
            if (auto) throw new Error(fieldError);
            return;
        }
        const editsAtStart = edits;
        try {
            const drawn = formType || item.type;
            const shows = (f) => !isHidden('backlog', drawn, f);
            const patch = {
                title: fval('title'),
                type: fval('type'),
                assignee: fval('assignee'),
            };
            // A hidden built-in is not on the form, so it is not sent: its value
            // stays in the file exactly as it was (Settings › Record types).
            // Untouched means "leave it as it was" — which for an inherited
            // date means keep inheriting, not adopt the value on screen.
            if (shows('due')) patch.due = dueTouched ? fval('due') : (item.due || '');
            if (shows('subsystem')) patch.subsystem = fval('subsystem') || 'unsorted';
            if (shows('labels')) patch.labels = fval('labels') ? fval('labels').split(',').map((s) => s.trim()).filter(Boolean) : [];
            const fields = customFieldsCtl?.collect() || {};
            if (Object.keys(fields).length) patch.fields = fields;
            // Where a retype lands a status the new type has no match for, as
            // the user chose it when the type changed (STORY-0071).
            if (landing && landing.type === patch.type && Object.keys(landing.statusMap).length) patch.statusMap = landing.statusMap;
            // Sent only when it CHANGED, as on the ticket page. An ordinary save of a
            // record written before the field existed must not insert a `reporter:`
            // line nobody typed.
            if (fval('reporter') !== (item.reporter || '')) patch.reporter = fval('reporter');
            // How it ended (STORY-0050): set by a drop or a duplicate, changeable here.
            if (shows('resolution') && fval('resolution') !== (item.resolution || '')) patch.resolution = fval('resolution');
            // Only send what the rendered form actually had: a row that was not
            // drawn must not reach the record, or retyping a story to a project
            // would post the parent the form never showed.
            if (typeAuthorsPhase('backlog', drawn) && shows('phase')) patch.phase = fval('phase');
            if (showsParent(drawn)) patch.parent = parentPicker ? parentPicker.value() : 0;
            if (drawn !== 'project' && shows('points')) patch.points = fval('points');
            // An auto-save says which version it started from and does not
            // redraw the page under somebody typing (see the bug page's save).
            if (auto) { patch.autosave = true; if (item.updatedRaw || item.updated) patch.expectUpdated = item.updatedRaw || item.updated; }
            const saved = await patchItem(item.id, patch);
            // An action's Convert step deleted the item (STORY-0077): there is
            // nothing to show; onConverted below has left the page.
            if (!saved) { dirty = false; return; }
            if (auto) {
                item = { ...item, updated: saved.updated, updatedRaw: saved.updated, fields: saved.fields };
                onDisk = { type: saved.type || onDisk.type, status: saved.status || onDisk.status };
                // A retype (and the status the bridge mapped it to) is where the
                // record IS now: its moves, chevrons, refinement and Convert
                // follow it — the old type's would be refused. The form is not
                // redrawn under somebody typing; only the read-only Status is.
                if (onDisk.type !== item.type || onDisk.status !== item.status) {
                    const retyped = onDisk.type !== item.type;
                    item = { ...item, type: onDisk.type, status: onDisk.status, ...(retyped ? { ladder: saved.ladder } : {}) };
                    const st = host.querySelector('[data-f="status"]');
                    if (st) {
                        const known = statusKnown('backlog', item.type, item.status);
                        st.value = known ? humanizeItemStatus(item.status, item.type) : item.status;
                        st.classList.toggle('td-unknown', !known);
                        if (known) st.removeAttribute('title');
                    }
                    renderStages();
                    renderRefinement();
                }
                if (landing?.type === patch.type) landing = null;      // done: the record is that type now
                customFieldsCtl?.rebase(saved.fields || {}, saved.calcErrors || {});
                if (edits === editsAtStart) {
                    dirty = false;
                    const sv = $('[data-a="save"]'), cc = $('[data-a="cancel"]');
                    if (sv) sv.disabled = true;
                    if (cc) cc.disabled = true;
                }
                live.clear();
                return;
            }
            apply(saved);
            await broadcast();
            live.clear();
            autosave?.saved();
            statusLine(`${itemRef(item)} saved.`);
        } catch (err) {
            if (auto) throw err;
            statusLine(`Save failed: ${err?.message || err}`);
        }
    };
    autosave = attachAutosave({
        statusEl: $('[data-slot="savestate"]'),
        // Not while the retype question is open: its answer is part of the save.
        isDirty: () => dirty && !asking,
        save,
        ref: () => itemRef(item || { id, type: 'task' }),
    });

    /** Delete, then leave — the page is about a record that no longer exists,
     *  and a live-update banner announcing our own deletion on top of it is
     *  worse than a tile that has moved on. */
    const removeThis = async () => {
        const done = await confirmDelete(item, { onStatus: statusLine });
        if (!done) return;
        live.dispose();
        await broadcast();
        const p = { filter: DEFAULT_FILTER };
        if (ctx.wm?.navigate) ctx.wm.navigate(KIND.list, p, { ctx, dest: 'origin' });
        else ctx.wm?.openInPrimary?.(KIND.list, p);
    };

    const cancel = async () => {
        try { apply(await fetchItem(id)); statusLine('Reverted unsaved changes.'); }
        catch (err) { statusLine(`Revert failed: ${err?.message || err}`); }
    };

    const saveAcceptance = async () => {
        try {
            apply(await patchItem(item.id, { acceptance: host.querySelector('[data-f="acceptance"]')?.value || '' }));
            await broadcast();
            statusLine('Acceptance criteria saved.');
        } catch (err) { statusLine(`Save failed: ${err?.message || err}`); }
    };

    const moveTo = async (status, label = '') => {
        try {
            // The configured move (Settings › Workflow), or the built-in one: its
            // message and its flow run first, and the move is then ONE save.
            const moves = itemMovesFor(item);
            const move = moves.find((m) => m.to === status && (!label || m.label === label))
                || { to: status, label, message: false, flow: null };
            const patch = await planItemMove(item, move);
            if (!patch) { statusLine('Status unchanged.'); return; }
            const saved = await patchItem(item.id, patch);
            // The move's Convert step deleted the item (STORY-0077): there is
            // nothing to draw, and onConverted below has left the page. The
            // other views still hear that the backlog changed.
            if (!saved) { dirty = false; await broadcast(); return; }
            apply(saved);
            await broadcast();
            statusLine(`${itemRef(item)} → ${humanizeItemStatus(item.status, item.type)}.`);
        } catch (err) { statusLine(`Transition failed: ${err?.message || err}`); }
    };

    /* Marking a duplicate is ONE act with four consequences — a link, a dropped status,
     * a history line, and a comment on each side — so it is one save: the type's
     * default Duplicate action (STORY-0050), whose flow picks the master, adds the
     * link and the courtesy comment on it, sets the resolution and drops. An item
     * DROPS rather than closes: `done` would claim the work was finished. No
     * confirmation dialog: the picker IS the confirmation, and a status is one click back. */
    const markDuplicate = async () => {
        const saved = await runItemAction(item, 'duplicate', defaultActions('backlog', item.type)[0]);
        if (!saved || saved.deleted || !host.isConnected) return;
        apply(saved);
        await broadcast();
        live.clear();
    };

    /* ── wiring ─────────────────────────────────────────────────── */

    // The link adder's two controls are [data-f] because that is how this mount finds
    // its fields, but typing a link target is not an unsaved edit to the record — and
    // the picker writing into the field must not arm Save either.
    const DIRTY_SKIP = 'linktype,linktarget'.split(',');

    const onFieldEdit = (e) => {
        if (!e.target.matches('[data-f]:not([readonly])')) return;
        if (DIRTY_SKIP.includes(e.target.dataset.f)) return;
        setDirty(true);
        if (e.target.matches('[data-f="due"]')) {
            dueTouched = true;
            // It is this record's own date from the moment it is edited, so the
            // badge stops being true right then rather than after a save.
            e.target.classList.remove('bd-duefield__in--inherited');
            host.querySelector('[data-slot="duebadge"]')?.remove();
        }
    };
    host.addEventListener('input', onFieldEdit);
    host.addEventListener('change', onFieldEdit);

    // A change of type (STORY-0071). The type's own fields follow at once, as on
    // the bug page: the new type's are asked for, and a value only the old type
    // has stays in the file, shown as "not in the schema" — a save sends only
    // the fields the new type has, so nothing is lost and nothing refused. And
    // where the status has no match in the new type, the user says where it
    // goes now, not at the save — an auto-save cannot ask; cancelling puts the
    // type back.
    // The same change event has already marked the page edited, which with
    // auto-save on schedules a save. While the question is open that save
    // waits (`asking`, read by the auto-save's isDirty): run, it would post the
    // new type with no answer, the bridge would send the status to the start,
    // and neither the answer nor a Cancel could undo it. Once answered, the
    // save is scheduled again, now with `landing` to send.
    const onTypeChange = async (e) => {
        if (!e.target.matches('[data-f="type"]') || !item) return;
        const next = e.target.value;
        const was = onDisk.type || item.type;
        customFieldsCtl?.setType(next || was);
        landing = null;
        if (!next || next === was) return;
        asking = true;
        let asked;
        try {
            asked = await landingStatus({ fromStore: 'backlog', fromType: was, status: onDisk.status || item.status,
                toType: next, what: itemRef(item) });
        } finally { asking = false; }
        if (e.target.value !== next) return;      // changed again while it asked
        if (!asked) {
            typeSelect?.set(was);
            customFieldsCtl?.setType(was);
            statusLine(`${itemRef(item)} keeps its type.`);
        } else {
            landing = { type: next, statusMap: asked.statusMap };
        }
        // The save held back while it asked (other edits may be waiting too).
        if (dirty) autosave?.edited();
    };
    host.addEventListener('change', onTypeChange);

    // Checklist interaction. Delegated, because renderAcceptance replaces the
    // whole list on every change.
    const onCriteriaChange = (e) => {
        const box = e.target.closest('[data-crit-toggle]');
        if (!box) return;
        criteriaOp('toggle', Number(box.dataset.critToggle), box.checked ? '1' : '0');
    };
    host.addEventListener('change', onCriteriaChange);

    /** Turn a criterion into an input in place. Enter or blur commits; Escape
     *  restores. Editing text is rare next to ticking, so it stays out of the
     *  way until asked for rather than living as a permanent input. */
    const editCriterion = (btn, index) => {
        const input = document.createElement('input');
        input.className = 'ea-tin bd-crit-row__edit';
        input.value = btn.textContent.trim();
        let settled = false;
        const commit = (save) => {
            if (settled) return;
            settled = true;
            const text = input.value.trim();
            if (save && text && text !== btn.textContent.trim()) criteriaOp('edit', index, text);
            else renderAcceptance();
        };
        input.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); commit(true); }
            else if (ev.key === 'Escape') { ev.preventDefault(); commit(false); }
        });
        input.addEventListener('blur', () => commit(true));
        btn.replaceWith(input);
        input.focus();
        input.select();
    };

    const onCriteriaKey = (e) => {
        const add = e.target.closest('[data-crit-new]');
        if (!add || e.key !== 'Enter') return;
        e.preventDefault();
        const text = add.value.trim();
        if (!text) return;
        add.value = '';
        criteriaOp('add', -1, text);
    };
    host.addEventListener('keydown', onCriteriaKey);

    const onClick = async (e) => {
        const critEdit = e.target.closest('[data-crit-edit]');
        if (critEdit) { editCriterion(critEdit, Number(critEdit.dataset.critEdit)); return; }
        const critRm = e.target.closest('[data-crit-remove]');
        if (critRm) { await criteriaOp('remove', Number(critRm.dataset.critRemove), ''); return; }

        // [data-open] carries a refKey ('bugs:42'), [data-goto] a bare backlog id, and
        // they are two attributes on purpose: a bare number is store-relative, so one
        // name meaning both is a silent wrong-store navigation waiting to happen.
        const open = e.target.closest('[data-open]');
        if (open) {
            const ref = parseKey(open.dataset.open);
            if (!ref || !openRow(ctx.wm, ctx, ref, { ev: e }))
                statusLine(`${ref ? displayRef(ref) : open.dataset.open} is not in the store.`);
            return;
        }
        const rm = e.target.closest('[data-unlink]');
        if (rm) {
            await commitLinks(withoutLink(item.links, rm.dataset.unlink, 'backlog'));
            return;
        }

        const goto = e.target.closest('[data-goto]');
        if (goto) {
            const target = ITEMS.find((x) => Number(x.id) === Number(goto.dataset.goto));
            ctx.wm?.openInTabFromContext?.(ctx, KIND.item,
                { id: goto.dataset.goto, label: itemLabel(target) || `#${goto.dataset.goto}` });
            return;
        }
        const wf = e.target.closest('[data-wf]');
        if (wf && !wf.disabled) { await moveTo(wf.dataset.wf, wf.dataset.wflabel || ''); return; }
        const wact = e.target.closest('[data-wact]');
        if (wact) {
            const r = await runItemAction(item, wact.dataset.wact);
            // Deleted by its Convert step: onConverted below has left the page.
            if (r?.deleted) { dirty = false; await broadcast(); return; }
            if (r) { apply(r); await broadcast(); }
            return;
        }

        const act = e.target.closest('[data-a]')?.dataset.a;
        if (act === 'delete') { await removeThis(); return; }
        if (act === 'save') await save();
        else if (act === 'cancel') await cancel();
        else if (act === 'save-acceptance') { await saveAcceptance(); acceptanceRaw = false; renderAcceptance(); }
        else if (act === 'acceptance-raw') { acceptanceRaw = true; renderAcceptance(); }
        else if (act === 'acceptance-list') { acceptanceRaw = false; renderAcceptance(); }
        else if (act === 'desc-edit') { descRaw = true; renderDesc(); }
        else if (act === 'desc-cancel') { descRaw = false; renderDesc(); }
        else if (act === 'desc-save') { await saveDescription(); descRaw = false; renderDesc(); }
        else if (act === 'addchild') {
            // The button is disabled when no type may be filed under this one
            // (every child type retired, STORY-0073); nothing to fall back to.
            const kind = childTypesFor(item.type)[0];
            if (kind) openNewItem(ctx.wm, { kind, parent: item.id, ctx });
        }
        else if (act === 'attachchild') await attachChild();
        else if (act === 'picklink') await pickLink();
        else if (act === 'addlink') await addLink();
    };
    host.addEventListener('click', onClick);
    actionsEl?.addEventListener('click', onClick);

    // [data-wfa], not [data-wf]: a `data-wf` value is a target STATUS, and these are not
    // statuses, so they get their own attribute rather than a lookalike one.
    // An item that is something else — a defect, a decision — becomes a new
    // record of that type (STORY-0077), and this page follows.
    const convertThis = async () => {
        if (dirty) { statusLine('Save or cancel your edits first — the conversion copies what is on disk.'); return; }
        try {
            const made = await convertRecord({ from: itemRef(item), store: 'backlog', title: item.title || '',
                fromType: item.type, status: item.status });
            if (!made) { statusLine('Not converted.'); return; }
            if (made.store === 'bugs') {
                const { loadData } = await import('./data.js');
                await loadData();
                _eventBus?.emit?.(busEvent('bugs:changed'), { store: 'bugs', id: made.id });
            }
            await broadcast();
            live.clear();
            statusLine(`${itemRef(item)} converted to ${made.ref}${made.deleted ? '; the original went to the trash' : ''}.`);
            openRow(ctx.wm, ctx, { store: made.store, id: made.id });
        } catch (err) { statusLine(`Could not convert: ${err?.message || err}`); }
    };
    const WF_ACTIONS = { duplicate: markDuplicate, convert: convertThis };
    host.addEventListener('click', (e) => {
        const a = e.target.closest('[data-wfa]');
        if (a) { WF_ACTIONS[a.dataset.wfa]?.(); }
    });
    // An action's Convert step that deleted this item (STORY-0077): the page
    // leaves for the list, as Delete leaves it, and the new record opens
    // (ref_autolink.js followConversions). Left open, its next save would go
    // to a file that is in the trash.
    const onConverted = (e) => {
        const d = e?.detail;
        if (!d?.deleted || d.from?.store !== 'backlog' || Number(d.from?.id) !== Number(item?.id || id) || !host.isConnected) return;
        dirty = false;
        // Set up just below, before any conversion can be announced.
        // eslint-disable-next-line no-use-before-define
        live.dispose();
        const p = { filter: DEFAULT_FILTER };
        if (ctx.wm?.navigate) ctx.wm.navigate(KIND.list, p, { ctx, dest: 'origin' });
        else ctx.wm?.openInPrimary?.(KIND.list, p);
    };
    const convWin = globalThis.window || globalThis;
    convWin.addEventListener?.('bugdesk:converted', onConverted);

    // Same contract as the bug page: silent when clean, a choice when dirty.
    const live = watchRecord({
        host,
        store: 'backlog',
        id: () => item?.id || id,
        // An OPEN COMPOSER is unsaved work too. `dirty` only tracks the
        // frontmatter fields, so a description or a criteria block being typed
        // into would have been silently replaced by an incoming change — the
        // exact loss this banner exists to prevent, in the one place with room
        // for a paragraph of it.
        isDirty: () => dirty || descRaw || acceptanceRaw,
        onStatus: statusLine,
        eventBus: _eventBus,
        onReload: async () => {
            try { apply(await fetchItem(item?.id || id)); }
            catch (err) { statusLine(`Reload failed: ${err?.message || err}`); }
        },
    });

    (async () => {
        try {
            // Inbound cross-store rows cannot be predicted from the record in hand — that
            // is the whole point of deriving them — so the bug store is loaded once, up
            // front, never "only if my own links happen to mention it".
            /* MUTATION removed */
            apply(await fetchItem(id));
        } catch (err) {
            host.querySelector('.td-mask').innerHTML =
                `<div class="td-dim">Failed to load item ${esc(String(id))}: ${esc(err?.message || String(err))}</div>`;
        }
    })();

    return {
        title: itemLabel(ITEMS.find((x) => Number(x.id) === id)) || `Item ${id}`,
        destroy: () => {
            live.dispose();
            convWin.removeEventListener?.('bugdesk:converted', onConverted);
            host.removeEventListener('contextmenu', onChildMenu);
            host.removeEventListener('change', onCriteriaChange);
            host.removeEventListener('change', onTypeChange);
            host.removeEventListener('keydown', onCriteriaKey);
            destroyWidgets();
            for (const w of linkWidgets) { try { w.destroy(); } catch { /* already gone */ } }
            try { autosave?.destroy(); } catch { /* already gone */ }
        },
    };
}

/* ── the Backlog half of the left rail ───────────────────────────────
 *
 * Four sections:
 *   "Views"           BUILTIN_FILTERS, in store order (that IS the rail order)
 *   "Project views"   the backlog views shared through project.json, and
 *   "Personal views"  your own, with the same Open/Edit/Duplicate/Copy/Delete
 *                     set the bug rail has (./view_rail.js)
 *   "Work packages"  phases → their epics, as a navigable tree
 *                    (TRACKER mode: "Projects" instead — see trackerSection)
 *
 * The bottom section lists only OPEN work packages, and counts only open items
 * inside them. The rail is a place you navigate FROM, and a finished project is
 * not somewhere you are going; a count that includes everything ever closed
 * under it grows without bound and stops meaning anything actionable. Finished
 * work is reachable through the Done view and through search.
 *
 * The third one is the point. A flat list of views tells you what STATE things
 * are in; the backlog's actual shape is phase → epic → story → task, and the
 * rail is where you navigate that shape rather than scroll it. Clicking an epic
 * opens the board scoped to that whole work package — an ad-hoc `epic is
 * EPIC-0001` expression, which is the same thing "Show only this work package"
 * does from the tree's context menu.
 *
 * Exported for pages.js's `mountTicketNav`, which owns the panel and the
 * Bugs/Backlog tab strip — a panel kind can only be registered once, so the two
 * rails are one mount with two bodies rather than two kinds fighting over
 * `panel:left`.
 */

/** One action button, shared by the click handler and the context menu. */
const navAction = (act, glyph, label, danger = false) =>
    `<button type="button" class="td-nav__action${danger ? ' td-nav__action--danger' : ''}"
             data-act="${act}" title="${esc(label)}" aria-label="${esc(label)}">${icon(glyph)}</button>`;

/**
 * @returns {{ render: () => void, destroy: () => void }}
 */
export function mountBacklogRail(host, ctx) {
    const open = (p) => ctx.wm?.openInPrimary?.(KIND.list, p);
    const openFilter = (f) => open({ filter: f.key || f.id, label: f.label });
    // What a view lists: an allocation or booking is not work of its own
    // (STORY-0083), unless the view asks for its type by name.
    const countFor = (expr) => {
        const m = matcherFor(expr);
        const asked = detailTypesAsked(expr);
        return ITEMS.filter((i) => listed(i, asked) && m(i)).length;
    };

    /**
     * TRACKER: projects, each with what sits under it.
     *
     * The rail's bottom section is where you navigate the store's actual SHAPE
     * rather than its states, and the shape differs by mode: a backlog is
     * phase → epic, a tracker is project → the work inside it. One section
     * either way — two similar trees, one of them mostly empty, would just make
     * the reader pick.
     *
     * The "No project" bucket is not a tidy-up prompt: a story you were asked
     * for in a corridor legitimately belongs to no project, and it still has to
     * be reachable.
     */
    const projects = () => {
        const list = ITEMS.filter((i) => i.type === 'project' && !isClosedItem(i));
        const loose = ITEMS.filter((i) => !i.projectRef && i.type !== 'project' && !isClosedItem(i));
        return { list, loose };
    };

    /** Epics grouped by their phase, plus a bucket for the unassigned ones.
     *  Phases come from the store's live vocabulary, so a phase whose epics are
     *  all done still lists — you navigate to finished work too. */
    const workPackages = () => {
        const epics = ITEMS.filter((i) => i.type === 'epic' && !isClosedItem(i));
        const groups = new Map(PHASES.map((p) => [p, []]));
        const loose = [];
        for (const e of epics) {
            const phase = e.phaseLabel || '';
            if (!phase) { loose.push(e); continue; }
            if (!groups.has(phase)) groups.set(phase, []);
            groups.get(phase).push(e);
        }
        const out = Array.from(groups.entries()).map(([phase, list]) => ({ phase, epics: list }));
        if (loose.length) out.push({ phase: '', epics: loose });
        return out;
    };

    /**
     * Items in an epic's whole subtree — the number the epic row shows, since
     * "5" next to a work package means five things in it, not five children.
     *
     * OPEN items only, and the tree itself lists only unfinished work packages.
     * The rail is a place you navigate FROM: a finished epic is not somewhere
     * you are going, and a count that includes everything ever closed under it
     * grows without bound and stops meaning anything you can act on. Closed
     * work is reachable through the Done view and through search.
     */
    const subtreeCount = (ref) =>
        ITEMS.filter((i) => i.epicRef === ref && !isClosedItem(i)).length;

    /** The same for a project, and how many of those are late — which is the
     *  number a manager is actually scanning the rail for. */
    const projectCounts = (ref) => {
        const inside = ITEMS.filter((i) => i.projectRef === ref && !isClosedItem(i));
        return { total: inside.length, late: inside.filter((i) => i.dueState === 'overdue').length };
    };

    const filterRow = (f) => {
        const place = viewRail.placeOf(f);
        return `
        <div class="td-nav__item${place ? ` td-nav__item--custom td-nav__item--${place}` : ''}" ${viewRail.rowData(f)}
             role="button" tabindex="0"
             title="${esc(viewRail.rowTip(f, describeFilter(f.expr)))}">
            ${icon(esc(f.icon || 'filter_alt'))}
            <span>${esc(f.label)}</span>
            ${MODEL.unknownFields(f.expr).length
                ? `<span class="td-nav__warn" title="Names a field this project no longer has: ${esc(MODEL.unknownFields(f.expr).join(', '))}">${icon('warning')}</span>`
                : ''}
            <span class="td-nav__actions">${viewRail.rowActions(f, navAction)}</span>
            <span class="td-nav__badge">${countFor(f.expr)}</span>
        </div>`;
    };

    const trackerSection = () => {
        const { list, loose } = projects();
        return `
            <div class="td-nav__section">Projects</div>
            ${list.length
                ? list.map((pr) => {
                    const { total, late } = projectCounts(pr.ref);
                    return `
                    <div class="td-nav__item td-nav__item--epic" data-project="${esc(pr.ref)}"
                         role="button" tabindex="0" title="${esc(pr.title)}">
                        ${typeGlyph('project')}
                        <span>${esc(pr.title)}</span>
                        ${late ? `<span class="td-nav__badge td-nav__badge--late"
                                        title="${late} overdue">${late}</span>` : ''}
                        <span class="td-nav__badge">${total}</span>
                    </div>`;
                }).join('')
                : '<div class="td-nav__item"><span class="td-dim">No open projects</span></div>'}
            ${loose.length
                ? `<div class="td-nav__item td-nav__item--phase" data-loose="1" role="button" tabindex="0"
                        title="Work that belongs to no project">
                       ${icon('inbox')}<span>Not in a project</span>
                       <span class="td-nav__badge">${loose.length}</span>
                   </div>`
                : ''}`;
    };
    const render = () => {
        const packages = workPackages();
        host.innerHTML = `
        <div class="td-nav">
            ${viewRail.sectionsHtml({ builtins: BUILTIN_FILTERS, saved: listFilters, row: filterRow })}

            ${TRACKER ? trackerSection() : `
            ${planning().enabled && KIND.capacity ? `<div class="td-nav__section">Planning</div>
            <div class="td-nav__item" data-capacity="1" role="button" tabindex="0" title="Who is planned for how much, month by month">
                ${icon('event_available')}<span>Capacity</span></div>` : ''}
            <div class="td-nav__section">Work packages</div>
            ${packages.length
                ? packages.map((g) => `
                    <div class="td-nav__item td-nav__item--phase" data-phase="${esc(g.phase)}"
                         role="button" tabindex="0"
                         title="${g.phase ? `Everything in phase ${esc(g.phase)}` : 'Epics with no phase set'}">
                        ${icon(g.phase ? 'flag' : 'flag_circle')}
                        <span>${esc(g.phase || 'No phase')}</span>
                        <span class="td-nav__badge">${g.epics.length}</span>
                    </div>
                    ${g.epics.map((e) => `
                        <div class="td-nav__item td-nav__item--epic" data-epic="${esc(e.ref)}"
                             role="button" tabindex="0" title="${esc(e.title)}">
                            ${typeGlyph('epic')}
                            <span>${esc(e.title)}</span>
                            <span class="td-nav__badge">${subtreeCount(e.ref)}</span>
                        </div>`).join('')}`).join('')
                : '<div class="td-nav__item"><span class="td-dim">No open work packages</span></div>'}`}
        </div>`;
    };

    render();

    const newFilter = (place) => openFilterEditor({
        model: MODEL, scope: SCOPE, place, items: ITEMS, layouts: true, ...RAIL_EDITOR_COLUMNS,
        rowLabel: (i) => ({ id: i.ref, title: i.title, status: i.statusLabel, dot: i.type }),
        onSaved: openFilter,
    });

    /** The one command table behind both the buttons and the context menu. */
    const runAction = async (act, key, custom) => {
        const f = getFilter(key);
        if (!f) { statusLine(`View "${key}" no longer exists.`); return; }
        switch (act) {
            case 'open': openFilter(f); break;
            case 'edit':
                // Builtins have no editor path — they are duplicated instead.
                if (custom) openFilterEditor({
                    model: MODEL, scope: SCOPE, filter: f, items: ITEMS, layouts: true, ...RAIL_EDITOR_COLUMNS,
                    rowLabel: (i) => ({ id: i.ref, title: i.title, status: i.statusLabel, dot: i.type }),
                    onSaved: openFilter,
                });
                break;
            case 'duplicate': {
                const draft = duplicateFilter(key);  // id-less draft → editor opens as "New filter"
                if (draft) openFilterEditor({
                    model: MODEL, scope: SCOPE, filter: draft, items: ITEMS, layouts: true, ...RAIL_EDITOR_COLUMNS,
                    rowLabel: (i) => ({ id: i.ref, title: i.title, status: i.statusLabel, dot: i.type }),
                    onSaved: openFilter,
                });
                break;
            }
            case 'copydef': {
                const text = describeFilter(f.expr);
                navigator.clipboard.writeText(text)
                    .then(() => statusLine(`Copied filter definition: ${text}`))
                    .catch((err) => statusLine(`Copy failed: ${err?.message || err}`));
                break;
            }
            case 'copy-project':
            case 'copy-personal':
                viewRail.copyTo(f, act.slice(5), { copyFilter, statusLine });
                break;
            case 'delete':
                if (custom && await viewRail.confirmDelete(f)) {
                    try { await deleteFilter(f.id); }
                    catch (err) { statusLine(`Not deleted: ${err?.message || err}`); }
                }
                break;
        }
    };

    const activate = (el, target) => {
        if (el.dataset.capacity) { ctx.wm?.openInPrimary?.(KIND.capacity, { label: 'Capacity' }); return; }
        if (el.dataset.epic) { open({ expr: epicExpr(el.dataset.epic), label: el.dataset.epic }); return; }
        if (el.dataset.project) { open({ expr: projectExpr(el.dataset.project), label: `${el.dataset.project} · open` }); return; }
        if (el.dataset.loose) {
            open({ expr: { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'project', op: 'is_empty' }] },
                   label: 'Not in a project' });
            return;
        }
        if (el.dataset.phase !== undefined && el.classList.contains('td-nav__item--phase')) {
            const phase = el.dataset.phase;
            open(phase
                ? { expr: { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'phase', op: 'is', value: phase }] }, label: phase }
                : { expr: { kind: 'group', op: 'AND', children: [{ kind: 'clause', field: 'phase', op: 'is_empty' }] }, label: 'No phase' });
            return;
        }
        if (el.dataset.new) { newFilter(el.dataset.new); return; }
        if (el.dataset.filter) {
            const btn = target?.closest?.('.td-nav__action');
            runAction(btn ? btn.dataset.act : 'open', el.dataset.filter, !!el.dataset.custom);
        }
    };

    const onClick = (e) => {
        const row = e.target.closest('[data-filter],[data-epic],[data-project],[data-loose],[data-phase],[data-new],[data-capacity]');
        if (row) activate(row, e.target);
    };
    const onKey = (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        if (e.target.closest('.td-nav__action')) return;   // native button, already handled
        const row = e.target.closest('[data-filter],[data-epic],[data-project],[data-loose],[data-phase],[data-new],[data-capacity]');
        if (!row) return;
        e.preventDefault();
        activate(row, null);
    };
    const onContextMenu = (e) => {
        const row = e.target.closest('[data-filter]');
        if (!row) return;
        e.preventDefault();
        const custom = !!row.dataset.custom;
        const f = getFilter(row.dataset.filter);
        if (!f) return;
        showContextMenu(e.clientX, e.clientY, viewRail.menuItems(f),
            (action) => runAction(action, row.dataset.filter, custom));
    };

    host.addEventListener('click', onClick);
    host.addEventListener('keydown', onKey);
    host.addEventListener('contextmenu', onContextMenu);

    const unsub = onFiltersChanged(render);
    const sub = _eventBus?.on?.(ev('backlog:changed'), () => render());

    return {
        render,
        destroy: () => {
            unsub();
            sub?.dispose?.();
            host.removeEventListener('click', onClick);
            host.removeEventListener('keydown', onKey);
            host.removeEventListener('contextmenu', onContextMenu);
        },
    };
}

/* ── content map ─────────────────────────────────────────────────── */

/**
 * Build the backlog's `{ kind: factory }` map. Merged by install.js alongside
 * ticketdesk's — the two own disjoint kinds, so order between them does not
 * matter (unlike the page stubs, which these deliberately shadow).
 */
/** The backlog's kinds: the board / list and the item page. `kindPrefix` as
 *  for pages.js's createTicketDeskContent — embedded only. */
export function createBacklogContent({ eventBus, kindPrefix } = {}) {
    if (kindPrefix !== undefined) setKindPrefix(kindPrefix);
    _eventBus = eventBus || null;
    return namespaceContent({
        [KIND.list]: shell(KIND.list, mountBacklogBoard),
        [KIND.item]: shell(KIND.item, mountItem),
        // The tracker's copy has no capacity page of its own.
        ...(KIND.capacity ? { [KIND.capacity]: shell(KIND.capacity, (h, p, c) => mountCapacity(h, p, c)) } : {}),
        ...(KIND.bookings ? { [KIND.bookings]: shell(KIND.bookings, (h, p, c) => mountBookingAssistant(h, p, c)) } : {}),
    });
}
