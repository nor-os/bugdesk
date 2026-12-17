/**
 * ticketdesk/backlog_data.js — BugDesk's backlog domain data.
 *
 * The sibling of ./data.js, over the second store:
 *
 *   GET  /api/backlog             -> summaries, already in TREE ORDER
 *   GET  /api/backlog/{id}        -> one item + ancestors + children + comments
 *   POST /api/backlog             -> create (id assigned server-side)
 *   POST /api/backlog/{id}        -> patch frontmatter / description / acceptance
 *   POST /api/backlog/{id}/comments
 *   POST /api/backlog/{id}/duplicate-of -> link + drop + comment on both, one act
 *   GET  /api/backlog/meta        -> counts, and the phase vocabulary
 *
 * ITEMS is exported with `let` and REASSIGNED by loadBacklog(); ES-module live
 * bindings mean every importer sees the populated array as long as it reads it
 * at call time. Same contract as TICKETS in ./data.js, for the same reason.
 *
 * WHY THE SERVER ORDERS THE TREE: an epic's stories and their tasks have to
 * render in one flat, indented list, and the depth of a node is a function of
 * the WHOLE store (walk `parent` to the root), not of the row. Doing that walk
 * in the client means every consumer — the table, the palette, a future export —
 * re-derives the same order and gets to disagree about orphans and cycles. The
 * bridge does it once; the client indents what it is handed.
 */

import { AGENT_AUTHOR, HUMAN_AUTHOR, announceConverted, formatStamp, startRuns } from './data.js';
import { registerRecordHierarchy } from '../tiling/kind_taxonomy.js';
import { apiUrl, CONFIG, KIND } from './instance.js';
import {
    builtinStatusNames, childTypes, containerTypes, customStatus, customStatuses, isCustomType, isFinished, isHidden, ladderOf,
    newTypes, offeredTypes, parentTypes, recordIcon, recordTypes, roleStatus, seedContainers, startStatus, statusLabelIn, statusLook,
    storeStatusNames, storeStatuses, typeInfo, hasLifecycle,
} from './schema.js';
import { lifecycleMoves } from './lifecycle_moves.js';
import { BACKLOG_PREFIXES, padId } from './refs.js';

/* ── mode ────────────────────────────────────────────────────────────
 *
 * BugDesk runs as a bug tracker (default) or as a TRACKER: work handed to other
 * people, who may have no access to this checkout at all. The bridge decides at
 * launch (`--tracker`, or BUGDESK_MODE) and reports it through /api/config,
 * which ui/index.html resolves BEFORE any of these modules are evaluated —
 * exactly as it already does for the two author names.
 *
 * Read once, at module load, like HUMAN_AUTHOR: the mode cannot change without
 * restarting the bridge, so a getter would only invite the belief that it can.
 */
const _cfg = CONFIG;
export const MODE = _cfg.mode === 'tracker' ? 'tracker' : 'bugs';
export const TRACKER = MODE === 'tracker';

/* ── lifecycle ───────────────────────────────────────────────────────
 *
 * draft → refined → in-progress → review → done, plus the off-ladder terminal
 * `dropped`. `stage` is the index in LADDER, or -1 for dropped — the item page
 * checks for < 0 rather than assuming a chevron is lit.
 *
 * REFINED is the pivot the whole backlog skill turns on: an item is refined when
 * somebody has decided what "done" means for it (acceptance criteria), how big it
 * is (points) and where it belongs (a parent). Before that it is a note to self. */

/**
 * Every list below is read from the record-type table (./schema.js — the
 * bridge's server/RecordTypes.cs). They are module constants, computed once when
 * the page loads, because so many modules import them by name; a change to the
 * types reloads the page, as a schema save always has.
 *
 * The status VOCABULARY is shared by every type; the LADDER each type walks is
 * not. An epic is never "in review" — its stories are, and an epic reviewed as
 * a unit is just a status nobody can act on. A task inherits its story's
 * acceptance criteria, so it has nothing of its own to refine and nothing
 * separate to review.
 *
 * Sharing the vocabulary is what keeps ONE status enum in the filter editor,
 * ONE set of pills in the CSS and one thing for the skill to explain; varying
 * the ladder is what stops the UI offering transitions that mean nothing.
 *
 * `dropped` is off every ladder: it is reachable from anywhere and returns to
 * `draft`.
 */
// The built-in vocabulary, then the project's own (Settings › Record types).
export const STATUSES = storeStatusNames('backlog');

/** Each type's ladder. A project is a container, not a unit of work: nothing
 *  about it is refined or reviewed — its epics and stories are, one at a time. */
export const LADDERS = Object.fromEntries(recordTypes('backlog').map((t) => [t.name, [...t.ladder]]));

/** A type's ladder; an unknown type is treated as a story (the full ladder), so
 *  a hand-edited file with a bad `type` still renders every transition rather
 *  than none. */
export const ladderFor = (type) => ladderOf('backlog', type);

/** The union ladder, for anything that needs a canonical ORDER across types —
 *  clamping a status when an item is retyped, and sorting: the built-in
 *  vocabulary without the off-ladder `dropped`. */
export const LADDER = STATUSES.filter((s) => recordTypes('backlog').some((t) => t.ladder.includes(s)));

export const STATUS_LABEL = Object.fromEntries(builtinStatusNames('backlog')
    .map((s) => [s, statusLabelIn('backlog', s)]));
const STATUS_MACHINE = Object.fromEntries(
    Object.entries(STATUS_LABEL).map(([k, v]) => [v, k]));

const customItemStatus = (s) => storeStatuses('backlog').find((x) => x.name === s);
// A status's label is its TYPE's (STORY-0073: a Story may call `refined`
// "Ready" while an Epic still calls it Refined), so a caller with the item in
// hand passes its type; without one it is the seed's — never another type's.
const ownItemLabel = (s, type) => (type ? typeInfo('backlog', type)?.statuses.find((x) => x.name === s)?.label : null);
export const humanizeItemStatus = (s, type = null) => ownItemLabel(s, type) || STATUS_LABEL[s] || customItemStatus(s)?.label
    || String(s || '').replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
export const machineItemStatus = (label) => STATUS_MACHINE[label]
    || storeStatuses('backlog').find((x) => (x.label || x.name) === label)?.name
    || String(label || '').toLowerCase().replace(/\s+/g, '-');

/**
 * Is this item finished with?
 *
 * ONE definition, because several surfaces now hide these by default — the
 * search dialog, the search page, the rail's project tree and its counts — and
 * a closed item that is hidden in one place and listed in another reads as a
 * bug in whichever place the user notices second.
 *
 * `dropped` counts. It is off every ladder, but "decided against" is finished
 * with in exactly the sense that matters here: nobody is going to do it.
 */
export const isClosedItem = (i) => !!i && isFinished('backlog', i.type, i.status);

/** Index of a status within its OWN type's ladder, or -1 for anything off it
 *  (`dropped`, or a status the type never uses). */
export const stageOf = (item) => {
    const ladder = ladderFor(item?.type);
    const i = ladder.indexOf(item?.status);
    if (i >= 0) return i;
    // A custom status stands on the chevrons where it was configured to sit after.
    const after = customStatus('backlog', item?.type, item?.status)?.after;
    return after ? ladder.indexOf(after) : -1;
};

/* Button text per TARGET status. Deriving the actions from the ladder means a
 * type that skips `review` simply never offers "Send to review" — there is no
 * second table of transitions to keep in step with the first. */
const ADVANCE_LABEL = {
    refined: 'Mark refined',
    'in-progress': 'Start work',
    review: 'Send to review',
    done: 'Mark done',
};
const BACK_LABEL = {
    draft: 'Back to draft',
    refined: 'Back to refined',
    'in-progress': 'Back to in progress',
    review: 'Back to review',
};

/**
 * The lifecycle buttons for one item: advance, step back, and drop.
 *
 * Drop, restore and the way back from a custom status name no status of their
 * own: each asks the type which status plays the part (STORY-0066) — `dropped`
 * to drop into, `start` to restore to, `work` to come back to. For a built-in
 * type those are dropped, draft and in-progress, as they always were.
 *
 * A type of the project's own has no ladder of built-in rungs to walk: it
 * moves along its own lifecycle, by its statuses' order and roles
 * (./lifecycle_moves.js, STORY-0070).
 * @returns {Array<[label, targetStatus]>} first entry is the primary action.
 */
export function stageActions(item) {
    const type = item?.type;
    if (isCustomType('backlog', type)) return lifecycleMoves('backlog', type, item?.status);
    const dropped = roleStatus('backlog', type, 'dropped');
    const drop = dropped ? [['Drop', dropped]] : [];
    if (dropped && item?.status === dropped) {
        const start = startStatus('backlog', type);
        return [[`Restore to ${humanizeItemStatus(start, type).toLowerCase()}`, start]];
    }

    const ladder = ladderFor(type);
    const i = ladder.indexOf(item?.status);
    // The project's own statuses (Settings › Record types) are places an item can
    // be PUT, not rungs: each is offered after the ladder's moves, and an item in
    // one is offered the way back to where it was configured to sit after.
    // A custom status that holds the `dropped` role is offered once, as Drop.
    const custom = customStatuses('backlog', type);
    const into = custom.filter((s) => s.name !== item?.status && s.name !== dropped)
        .map((s) => [`Move to ${s.label || s.name}`, s.name]);
    const mine = customStatus('backlog', type, item?.status);
    if (mine) {
        const work = roleStatus('backlog', type, 'work');
        const back = ladder.includes(mine.after) ? mine.after
            : ladder.includes(work) ? work : ladder[0];
        return [[`Back to ${humanizeItemStatus(back, type)}`, back],
            ...(mine.category === 'finished' ? [] : into), ...drop];
    }
    // A status this type does not use (left behind by a hand edit, or by a
    // retype the server could not clamp) — offer the way back onto the ladder.
    if (i < 0) return [[`Move to ${humanizeItemStatus(ladder[0], type)}`, ladder[0]], ...drop];

    // The fixed button text names the SEED's word for the target, so a status
    // this type calls something else (STORY-0073: a Story's `refined` called
    // "Ready") is named by its own label — "Move to Ready", "Back to Ready".
    const seedWord = (s) => humanizeItemStatus(s, type) === STATUS_LABEL[s];
    const out = [];
    if (i + 1 < ladder.length) {
        const next = ladder[i + 1];
        out.push([(seedWord(next) && ADVANCE_LABEL[next]) || `Move to ${humanizeItemStatus(next, type)}`, next]);
    }
    if (i > 0) {
        const prev = ladder[i - 1];
        // From the terminal state this reads as reopening, not stepping back.
        out.push([i === ladder.length - 1 ? 'Reopen' : ((seedWord(prev) && BACK_LABEL[prev]) || `Back to ${humanizeItemStatus(prev, type)}`), prev]);
    }
    // A finished rung (done) is not dropped, and offers nothing but the way back.
    if (!isFinished('backlog', type, item?.status)) out.push(...into, ...drop);
    return out;
}

/** The one transition with a precondition — moving into the type's `ready`
 *  status (refined), and only for the types that have one. A task never passes
 *  through `refined`, so nothing gates a task. Without a type, a story's. */
export const isGated = (target, type = 'story') => !!target && roleStatus('backlog', type, 'ready') === target;

/**
 * Every type the STORE can hold, in hierarchy order. Anything that has to
 * RENDER a record it found on disk reads this — a PROJ- file written by a
 * tracker still has to draw with the right glyph and label when the same store
 * is opened as a plain backlog.
 */
export const ALL_TYPES = recordTypes('backlog').map((t) => t.name);

/**
 * The types this deployment OFFERS. Tracker mode adds `project` as the level
 * above epics; a plain backlog does not, because a Type select carrying a level
 * the store never uses is a menu entry that only ever files the wrong thing.
 *
 * Offering and rendering are deliberately different lists: a store is shared and
 * may have been written in the other mode, so nothing may refuse to draw a type
 * merely because this deployment would not create one.
 */
export const TYPES = offeredTypes('backlog').map((t) => t.name);
/** The types the New buttons offer: not those made elsewhere (`offerNew: false`). */
export const NEW_TYPES = newTypes('backlog').map((t) => t.name);

export const TYPE_LABEL = Object.fromEntries(recordTypes('backlog').map((t) => [t.name, t.label]));
export const TYPE_ICON = Object.fromEntries(recordTypes('backlog').map((t) => [t.name, t.icon]));

/**
 * File prefix per type — the SAME table as RecordTypes.BacklogPrefixes on the
 * bridge, renamed as this project's numbering says.
 *
 * A project is `PROJ`, not `PROJECT`, so nothing may derive a reference by
 * upper-casing the type. This used to do exactly that, which was correct only
 * for as long as every prefix happened to be the type in capitals.
 */
export const TYPE_PREFIX = BACKLOG_PREFIXES;

export const typeLabelOf = (t) => typeInfo('backlog', t)?.label || TYPE_LABEL.task || 'Task';

/**
 * A type's glyph, read from the table when it is asked for (STORY-0068):
 * `TYPE_ICON` above is what the table said when the page loaded, which is the
 * same thing on a page — a type save reloads it — but not to a module that
 * draws a type the table gained since. `fallback` for a type it does not know.
 */
export const typeIconOf = (t, fallback = 'task') => recordIcon('backlog', t, fallback);

/**
 * A status pill's classes: its own `bd-status--<name>`, and the built-in pill
 * it wears besides — by its role, or for a status of the project's own with
 * none, by its category (./schema.js `statusLook`). The board, the item page
 * and the list tiles all draw a pill with this, so a Question's `answering`
 * looks like work in progress wherever it shows.
 */
export const statusPillClass = (type, status) => {
    const look = statusLook('backlog', type, status);
    return `bd-status bd-status--${String(status || '').replace(/[^\w-]/g, '')}${look ? ` bd-status--${look}` : ''}`;
};

/** `EPIC-0007` — how an item is referred to from a bug's `links` and in prose.
 *  The prefix is the table's, read now, so a type of the project's own reads
 *  as its own (`Q-0012`) from the moment the table has it; a type the table
 *  does not know reads as a task, as it always has. */
export const itemRef = (item) =>
    `${typeInfo('backlog', item?.type)?.prefix || TYPE_PREFIX[item?.type] || TYPE_PREFIX.task}-${padId('backlog', item?.id ?? '')}`;

/** Tab / tile label. The bare id says nothing about which item you left open. */
export const itemLabel = (item) =>
    item ? `${itemRef(item)} — ${item.title || ''}`.trim().replace(/—$/, '').trim() : 'Item';

/* ── refinement ──────────────────────────────────────────────────────
 *
 * ONE definition of "refined enough", shared by the UI's Mark refined button and
 * documented verbatim in skills/backlog/SKILL.md. Both surfaces have to agree —
 * an agent that refines an item the UI still shows as unready is worse than no
 * check at all — so the rule lives here and the skill quotes it. */

export const REFINEMENT_RULES = [
    { key: 'title', label: 'Has a title that names the outcome',
      test: (i) => String(i.title || '').trim().length >= 8 },
    { key: 'description', label: 'Has a description',
      test: (i) => String(i.description || '').replace(/_\(.*?\)_/g, '').trim().length > 0 },
    { key: 'criteria', label: 'Has at least one acceptance criterion',
      test: (i) => (i.criteria || []).length > 0 },
    // Off for a type that hides its estimate (Settings › Record types): a rule
    // nobody can satisfy from the page is a button that never enables.
    { key: 'points', label: 'Has an estimate',
      test: (i) => isHidden('backlog', i.type, 'points') || String(i.points || '').trim().length > 0 },
    // Top level is what the type says: a project, an epic (whose project is the
    // tracker's level), and any type of the project's own that lists no parents.
    { key: 'parent', label: 'Sits under a parent (top-level items are exempt)',
      test: (i) => i.type === 'epic' || i.type === 'project' || (isCustomType('backlog', i.type) && parentTypes('backlog', i.type).length === 0)
          || Number(i.parent) > 0 },
];

/** Every unmet rule, so the UI can list what is still missing rather than
 *  just disabling a button with no explanation. */
export const refinementGaps = (item) =>
    REFINEMENT_RULES.filter((r) => { try { return !r.test(item); } catch { return true; } });

/* ── target dates ────────────────────────────────────────────────────
 *
 * A target date is the axis TRACKER mode turns on: the question a follow-up
 * tracker exists to answer is "what is late", and everything else on the
 * dashboard is a way of grouping that answer.
 *
 * Derived HERE rather than on the bridge, once, so the dashboard, the filter
 * catalogue and the board's Due column cannot disagree about what "overdue"
 * means. The bridge stores the plain `YYYY-MM-DD` string and nothing else — a
 * server that computed "overdue" would be answering with ITS today, which is
 * the wrong one the moment a browser is left open past midnight or sits in
 * another timezone.
 */

/** Today as `YYYY-MM-DD`, in the reader's own timezone. */
export function todayISO(now = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** Whole days from `a` to `b`, both `YYYY-MM-DD`. Negative means `b` is past. */
export function daysBetween(a, b) {
    const [ay, am, ad] = String(a).split('-').map(Number);
    const [by, bm, bd] = String(b).split('-').map(Number);
    if (!ay || !by) return null;
    // UTC on both sides: local midnights differ in length across a DST change,
    // so "3 days" would come out 2.958 twice a year and floor to 2.
    return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

/** What "due soon" means, in days. One week: the horizon of the weekly
 *  check-in the dashboard is read in. */
export const DUE_SOON_DAYS = 7;

/**
 * Where a target date stands, as one word the UI can style and filter on.
 *
 * `none` and `done` are separate from the schedule on purpose. An item nobody
 * has dated is not "on time" — it is unanswerable, and a tracker that reports
 * it as fine is hiding exactly the thing it exists to surface. A finished item
 * has no schedule left to be late for, so a date that passed after the work was
 * delivered must not go on burning red forever.
 *
 * @returns {'done'|'none'|'overdue'|'today'|'soon'|'later'}
 */
/** The date in force: the item's own, or the one it inherits. Everything that
 *  asks "when is this due" reads THIS — an undated task under a story due on
 *  the 14th is due on the 14th, and treating it as undated would put it in the
 *  dashboard's "needs a date" pile when somebody has in fact said when. */
export const dueOf = (item) =>
    String(item?.due || '').trim() || String(item?.effectiveDue || '').trim();

export function dueState(item, today = todayISO()) {
    if (isClosedItem(item)) return 'done';
    // A type that hides its target date (Settings › Record types) has no
    // standing against one: no overdue highlighting, no "due soon".
    if (item && isHidden('backlog', item.type, 'due')) return 'none';
    const due = dueOf(item);
    if (!due) return 'none';
    const days = daysBetween(today, due);
    if (days === null) return 'none';
    if (days < 0) return 'overdue';
    if (days === 0) return 'today';
    return days <= DUE_SOON_DAYS ? 'soon' : 'later';
}

export const DUE_LABEL = {
    overdue: 'Overdue', today: 'Due today', soon: 'Due soon',
    later: 'Scheduled', none: 'No date', done: 'Closed',
};

/** "3 days late" / "in 5 days" — the phrase, not the date, because the number
 *  of days is the part you act on. */
export function duePhrase(item, today = todayISO()) {
    const state = dueState(item, today);
    if (state === 'none') return 'no target date';
    if (state === 'done') return dueOf(item) ? `target was ${dueOf(item)}` : 'no target date';
    const days = daysBetween(today, dueOf(item));
    if (days === 0) return 'due today';
    if (days < 0) return `${-days} day${days === -1 ? '' : 's'} late`;
    return `in ${days} day${days === 1 ? '' : 's'}`;
}

/* ── bridge client ───────────────────────────────────────────────── */

async function apiGet(path) {
    const res = await fetch(apiUrl(path), { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`GET ${path} → ${res.status}`);
    return res.json();
}
async function apiPost(path, body) {
    const res = await fetch(apiUrl(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => null);
    // The bridge answers a rejected edit with { ok:false, error } and a 4xx —
    // surface ITS message, which names the actual problem ("#3 is already below
    // #1"), instead of a bare status code.
    if (!res.ok || !j || j.ok === false) {
        const err = new Error(j?.error || `POST ${path} → ${res.status}`);
        err.conflict = !!j?.conflict;
        err.status = res.status;
        throw err;
    }
    try { window.dispatchEvent(new CustomEvent('bugdesk:saved', { detail: { store: 'backlog', path } })); } catch { /* no window */ }
    return j;
}

export async function fetchItem(id) {
    const j = await apiGet(`/backlog/${id}`);
    if (!j.ok) throw new Error(j.error || 'not found');
    return j.item;
}
/** `actor` is who is making the change — the bridge writes it into ## History,
 *  never into frontmatter. */
export async function patchItem(id, patch, actor = HUMAN_AUTHOR) {
    // Automations an action queued (STORY-0078) start once the save worked,
    // and are not part of what is saved. An action that does nothing else
    // saves nothing, and starts them all the same.
    const { automations: runs, ...rest } = patch || {};
    if (runs?.length && !Object.keys(rest).length) {
        const item = await fetchItem(id);
        startRuns('backlog', id, runs);
        return item;
    }
    const j = await apiPost(`/backlog/${id}`, { ...rest, actor });
    // A flow's convert step made a new record (STORY-0077): the app opens it.
    announceConverted('backlog', id, j);
    if (runs?.length) startRuns('backlog', id, runs);
    return j.item;
}
/** Drop this item as a duplicate of another record: links it, drops it, records
 *  the transition and comments on both — one request, because it is one act.
 *  `target` is a stored ref ("52" or "BUG-0042").
 *  @returns {Promise<{item, target:{store,id,ref,title}, targetNoted:boolean}>} */
export async function duplicateItem(id, { target, actor = HUMAN_AUTHOR, comment = '' } = {}) {
    return await apiPost(`/backlog/${id}/duplicate-of`, { target, actor, comment });
}
export async function createItem(fields) {
    return (await apiPost('/backlog', fields)).item;
}
export async function postItemComment(id, body, author = HUMAN_AUTHOR) {
    return (await apiPost(`/backlog/${id}/comments`, { author, body })).item;
}

/* ── live store ──────────────────────────────────────────────────── */

export let ITEMS = [];
export let PHASES = [];

/** Depth in the tree, resolved against the loaded store. The bridge orders the
 *  list; the client only has to know how far to indent each row. */
function depthOf(item, byId) {
    let depth = 0;
    let cur = item;
    const seen = new Set([cur.id]);
    while (cur && Number(cur.parent) > 0) {
        const next = byId.get(Number(cur.parent));
        if (!next || seen.has(next.id)) break;   // orphan or a cycle in a hand-edited file
        seen.add(next.id);
        cur = next;
        depth++;
    }
    return depth;
}

/** The owning epic's reference — the item's own when it IS an epic, else the
 *  nearest ancestor epic's. This is what makes "show me this whole work
 *  package" one clause instead of a recursive walk in every consumer. */
function epicRefOf(item, byId) {
    let cur = item;
    const seen = new Set([cur.id]);
    while (cur) {
        if (cur.type === 'epic') return itemRef(cur);
        const next = byId.get(Number(cur.parent));
        if (!next || seen.has(next.id)) return '';
        seen.add(next.id);
        cur = next;
    }
    return '';
}

/**
 * The owning PROJECT's reference — the item's own when it IS a project, else the
 * nearest ancestor project's. The exact mirror of epicRefOf one level up, and
 * what makes "everything I am tracking under PROJ-0003" a single filter clause
 * however deep the row sits.
 */
function projectRefOf(item, byId) {
    let cur = item;
    const seen = new Set([cur.id]);
    while (cur) {
        if (cur.type === 'project') return itemRef(cur);
        const next = byId.get(Number(cur.parent));
        if (!next || seen.has(next.id)) return '';
        seen.add(next.id);
        cur = next;
    }
    return '';
}

function mapItem(raw, byId) {
    const criteria = Array.isArray(raw.criteria) ? raw.criteria : [];
    const parent = byId.get(Number(raw.parent));
    return {
        ...raw,
        ref: itemRef(raw),
        parentRef: parent ? itemRef(parent) : '',
        parentTitle: parent?.title || '',
        epicRef: epicRefOf(raw, byId),
        projectRef: projectRefOf(raw, byId),
        depth: depthOf(raw, byId),
        ladder: ladderFor(raw.type),
        statusLabel: humanizeItemStatus(raw.status, raw.type),
        typeLabel: typeLabelOf(raw.type),
        criteria,
        criteriaDone: criteria.filter((c) => c.done).length,
        criteriaTotal: criteria.length,
        // The phase actually in force, own or inherited — what the rail filters on.
        phaseLabel: raw.effectivePhase || '',
        assignee: raw.assignee || '',
        reporter: raw.reporter || '',
        // `due` is what this record AUTHORED (the edit field binds to it, and
        // empty is a real answer). `dueLabel` is the one in force, own or
        // inherited, which is what every read should use.
        due: raw.due || '',
        effectiveDue: raw.effectiveDue || '',
        dueLabel: dueOf(raw),
        inheritsDue: !String(raw.due || '').trim() && !!String(raw.effectiveDue || '').trim(),
        dueState: dueState(raw),
        duePhrase: duePhrase(raw),
        // Local time to the minute; see formatStamp.
        updated: formatStamp(raw.updated),
    };
}

/** Fetch /api/backlog + /api/backlog/meta and (re)populate the live store. */
export async function loadBacklog() {
    const [listRes, metaRes] = await Promise.all([apiGet('/backlog'), apiGet('/backlog/meta')]);
    const raw = Array.isArray(listRes.items) ? listRes.items : [];
    const byId = new Map(raw.map((i) => [Number(i.id), i]));
    ITEMS = attachDetails(markFinished(raw.map((i) => mapItem(i, byId))));
    PHASES = Array.isArray(metaRes.phases) ? metaRes.phases : [];
    return { count: ITEMS.length };
}

/**
 * `details` — the records with no lifecycle of their own (allocations,
 * bookings: STORY-0083) filed DIRECTLY under each item, so a filter can ask
 * about them from the record they plan ("has an allocation with a Booking
 * ID") — see detailFilterFields in ./backlog_filters.js. Every item gets the
 * list, empty where nothing hangs under it.
 */
function attachDetails(items) {
    const byParent = new Map();
    for (const i of items) {
        const p = Number(i.parent);
        if (p > 0 && !isWork(i)) { if (!byParent.has(p)) byParent.set(p, []); byParent.get(p).push(i); }
    }
    for (const i of items) i.details = byParent.get(Number(i.id)) || [];
    return items;
}

/**
 * `finished` — 'yes' when an item AND everything under it is done or dropped.
 *
 * A project, epic or story is not finished because its own status says done:
 * the story closed while two of its tasks are still open is still work in
 * flight, and the open views keep it (see ACTIVE in ./backlog_filters.js). Only
 * a whole finished subtree leaves them — and is then what "Closed" / "Done"
 * show. Derived on load, like dueState, so a filter's answer cannot change
 * under it mid-session.
 *
 * It asks no type (STORY-0069): whatever hangs under a record holds it open,
 * a type of the project's own included — a story done while a Question filed
 * under it is still open is not finished, and neither is a Decision whose
 * tasks are not, whether or not the table lists it as their parent. What is
 * finished is each record's own status CATEGORY, as everywhere else.
 */
export function markFinished(items) {
    const kids = new Map();
    for (const i of items) {
        const p = Number(i.parent);
        if (p > 0) { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(i); }
    }
    const memo = new Map();
    const finished = (item, seen = new Set()) => {
        const id = Number(item.id);
        if (memo.has(id)) return memo.get(id);
        if (seen.has(id)) return isClosedItem(item);     // a cycle: judge it alone
        seen.add(id);
        const done = isClosedItem(item) && (kids.get(id) || []).every((k) => finished(k, seen));
        memo.set(id, done);
        return done;
    };
    return items.map((i) => ({ ...i, finished: finished(i) ? 'yes' : 'no' }));
}

/* ── the tree ────────────────────────────────────────────────────────
 *
 * A filtered backlog still has to READ as a hierarchy: a story that matches is
 * meaningless floating at the root with nothing saying which epic it belongs
 * to. So every view keeps the ANCESTORS of every match, flagged `context` —
 * they are shown so the matches have something to hang from, not because they
 * matched.
 *
 * This replaced a `tree: true/false` flag per view. A flat mode existed for the
 * "show me the loose ends" views, but hierarchy is the thing that makes a
 * backlog a backlog: an unparented story reads as a problem precisely BECAUSE
 * every other row sits under something. */

/**
 * The same rows WITHOUT the hierarchy: every match, and nothing else.
 *
 * For the questions that are about a person rather than about a work package —
 * "everything on Alice" — where the tree is not the answer but the thing in the
 * way of it. Two things go wrong when that list is drawn as a tree: epics and
 * stories nobody assigned to Alice appear in it (as `context`, but they are
 * still rows in her list), and any of her items sitting under a FOLDED parent
 * is not drawn at all — so a row that says "7 in flight" opens a table with
 * four items in it, three of them not hers.
 *
 * Row shape is treeRows()'s, so the table's cell renderer draws these without
 * knowing which one it got: depth 0, no guides, no caret, nothing for context.
 */
export function flatRows(match, asked = NO_DETAILS) {
    return ITEMS.filter((i) => listed(i, asked) && match(i)).map((item) => ({
        ...item,
        depth: 0,
        ancestorsLast: [],
        isLast: true,
        hasChildren: false,
        isCollapsed: false,
        hidden: 0,
        context: false,
    }));
}

/**
 * Is a record work to list (STORY-0083)? One with no lifecycle of its own — an
 * allocation, a booking — is a detail of the record it sits under: its page
 * shows it, and no list or board does, whatever filter matches it.
 */
export const isWork = (item) => hasLifecycle('backlog', item?.type);

const NO_DETAILS = new Set();
/**
 * Does a view list this record? Work always; an allocation or booking only
 * where the view ASKS for its type by name (`Type is Allocation`, see
 * detailTypesAsked in ./backlog_filters.js) — "every allocation with a
 * Booking ID" is a list of allocations, and the rule above would empty it.
 */
export const listed = (item, asked = NO_DETAILS) => isWork(item) || asked.has(item?.type);

/** Ancestor ids of one item, nearest first. Guards a cycle from a hand edit. */
function ancestorIds(item, byId) {
    const out = [];
    let cur = item;
    const seen = new Set([cur.id]);
    while (cur && Number(cur.parent) > 0) {
        const next = byId.get(Number(cur.parent));
        if (!next || seen.has(next.id)) break;
        seen.add(next.id);
        out.push(next.id);
        cur = next;
    }
    return out;
}

/**
 * Rows to render, in display order, with everything the tree drawing needs.
 *
 * @param {(item) => boolean} match      the compiled filter predicate
 * @param {Set<number>}       collapsed  ids whose children are folded away
 * @param {Function}         [compare]  orders siblings (a column sort)
 * @param {Set<string>}       [asked]    detail types the view asks for by name (see listed)
 * @param {object}            [levels]   how deep the tree is drawn open: `max` levels
 *                   (1 = the top level alone; none or 0 = every level), and
 *                   `opened`, ids opened past that depth by hand. A row at the
 *                   last level with children is folded like a collapsed one.
 * @returns {Array} rows carrying:
 *    depth          how far to indent
 *    ancestorsLast  per ancestor level, whether it was the last of its siblings
 *                   (false there means a vertical guide line continues)
 *    isLast         last of its own siblings — picks └ over ├
 *    hasChildren    within THIS view, so a caret never promises an empty fold
 *    isCollapsed    folded right now
 *    hidden         descendants folded away, for the "(3 hidden)" hint
 *    context        kept as an ancestor, did not match
 */
export function treeRows(match, collapsed = new Set(), compare = null, asked = NO_DETAILS,
    { max = 0, opened = new Set() } = {}) {
    const byId = new Map(ITEMS.map((i) => [Number(i.id), i]));
    const matched = ITEMS.filter((i) => listed(i, asked) && match(i));

    const keep = new Set(matched.map((i) => i.id));
    for (const item of matched) {
        for (const id of ancestorIds(item, byId)) keep.add(id);
    }

    // ITEMS arrives in tree order from the bridge, so grouping preserves it.
    const kept = ITEMS.filter((i) => keep.has(i.id));
    const byParent = new Map();
    const roots = [];
    for (const item of kept) {
        const parent = Number(item.parent);
        if (parent > 0 && keep.has(parent)) {
            if (!byParent.has(parent)) byParent.set(parent, []);
            byParent.get(parent).push(item);
        } else {
            // Either a genuine root, or an orphan whose parent is filtered out /
            // deleted. Both render at the top level; neither may vanish.
            roots.push(item);
        }
    }

    // A column sort orders SIBLINGS, never the whole list: an epic stays under
    // its project and a task under its story, and within each parent the
    // children follow the chosen column. Array#sort is stable, so equal keys
    // keep the store's tree order.
    if (compare) {
        roots.sort(compare);
        for (const kids of byParent.values()) kids.sort(compare);
    }

    const descendantCount = (id) => {
        let n = 0;
        for (const kid of byParent.get(id) || []) n += 1 + descendantCount(kid.id);
        return n;
    };

    const rows = [];
    const walk = (list, ancestorsLast) => {
        list.forEach((item, idx) => {
            const isLast = idx === list.length - 1;
            const kids = byParent.get(item.id) || [];
            const depth = ancestorsLast.length;
            const levelFolded = max > 0 && depth >= max - 1 && !opened.has(item.id);
            const isCollapsed = (collapsed.has(item.id) || levelFolded) && kids.length > 0;
            rows.push({
                ...item,
                depth,
                ancestorsLast: [...ancestorsLast],
                isLast,
                hasChildren: kids.length > 0,
                isCollapsed,
                hidden: isCollapsed ? descendantCount(item.id) : 0,
                context: !match(item),
            });
            if (kids.length && !isCollapsed) walk(kids, [...ancestorsLast, isLast]);
        });
    };
    walk(roots, []);
    return rows;
}

/**
 * Which types may legally HOLD an item of `childType`, conventional level first.
 *
 * ONE definition, here rather than in the picker, because three surfaces read it
 * — the picker's type chips, the New item form deciding whether to show a Parent
 * row at all, and the item page's Parent control — and three copies would be
 * three chances to disagree about whether a task may hang off an epic.
 *
 * A flat `parentOptions(type)` list used to live here as well, for the dropdowns
 * these controls replaced. It is gone rather than kept: a second answer to
 * "what may hold this" is the duplication this function exists to prevent, and
 * an unused one drifts silently.
 *
 * A level may always be SKIPPED: a story directly under a project, a task
 * directly under an epic. The intermediate record is often ceremony, and the
 * bridge does not enforce type pairs either (it enforces existence and
 * acyclicity, the two failures that actually break the tree).
 */
export const parentTypesFor = (childType) => parentTypes('backlog', childType);

/**
 * The mirror: types that may hang UNDER `parentType`, which is what the picker
 * preselects when attaching an existing item as a child.
 *
 * A project offers all three — "a story and a task can be added straight to a
 * project" is the arrangement a follow-up tracker is mostly made of, where an
 * epic in between would be an empty ceremony record.
 */
export const childTypesFor = (parentType) => childTypes('backlog', parentType);

/** A type's label for a burndown scope's words — the table's, else its name
 *  (a type the table no longer knows, which a saved tile may still name). */
export const scopeLabelOf = (name) => typeInfo('backlog', name)?.label || String(name || '');

/**
 * The types a burndown can be scoped to one record of (STORY-0037, STORY-0038,
 * STORY-0069), as `{name, label, seed}`: first the two it has always offered,
 * an epic and a project, in the order its Scope select has always listed them
 * (./schema.js `seedContainers`); then, in the table's order, every type of
 * the project's OWN that is a container (./schema.js `containerTypes`: some
 * type lists it as a parent) or a record of which holds children in the store
 * as loaded. `parents` is a guide for pickers, never enforced, so a Decision
 * may hold tasks that never listed it: its burndown is offered all the same,
 * because what it measures is the records under it, not what the table
 * expected there. Read at call time, so a store that gains a child offers its
 * parent's type on the next look.
 *
 * A built-in type keeps what it had. A story is a container by the table (a
 * task lists it) and holds tasks in most stores, and a task may hold a record
 * filed under it by hand, but neither was ever a scope: offering them would
 * change the select of a project that configures nothing, which the contract's
 * first rule forbids (docs/record-types.md). A type the table does not know at
 * all is not offered either; a tile already bound to one keeps its binding
 * (dashboards/tile_editor.js adds the saved kind back).
 */
export function scopeTypes() {
    const holders = new Set(ITEMS.map((i) => Number(i.parent)).filter((p) => p > 0));
    const holding = new Set(ITEMS.filter((i) => holders.has(Number(i.id))).map((i) => i.type));
    const containers = new Set(containerTypes('backlog'));
    const seeds = seedContainers('backlog');
    const own = recordTypes('backlog').map((t) => t.name)
        .filter((n) => isCustomType('backlog', n) && (containers.has(n) || holding.has(n)));
    return [...seeds.map((name) => ({ name, label: scopeLabelOf(name), seed: true })),
        ...own.map((name) => ({ name, label: scopeLabelOf(name), seed: false }))];
}

/**
 * The ancestor this item is due AFTER, if any.
 *
 * A sub-item due later than the thing it belongs to is not an error — plans slip
 * one piece at a time, and forbidding it would just make people lie about the
 * date. But it is always worth SAYING, because it means the parent's date is
 * already wrong and nobody has moved it yet: whoever is watching the parent
 * thinks it lands on the 14th, and one of its stories says the 20th.
 *
 * Only an item's OWN date can overrun — an inherited one is by definition the
 * ancestor's, and warning about a date equal to itself would fire on most of
 * the store. Closed work is exempt: a finished item's date is history.
 *
 * @returns {object|null} the nearest ancestor it overruns.
 */
export function dueOverrun(item, byId = new Map(ITEMS.map((i) => [Number(i.id), i]))) {
    const own = String(item?.due || '').trim();
    if (!own || isClosedItem(item)) return null;
    let cur = byId.get(Number(item.parent));
    const seen = new Set([Number(item?.id)]);
    while (cur && !seen.has(Number(cur.id))) {
        seen.add(Number(cur.id));
        const theirs = dueOf(cur);
        if (theirs && own > theirs) return cur;      // ISO dates compare as text
        cur = byId.get(Number(cur.parent));
    }
    return null;
}

/** Every id in the current store that could be collapsed — what "collapse all"
 *  needs, without the caller walking the tree itself. */
export const collapsibleIds = () => {
    const parents = new Set(ITEMS.map((i) => Number(i.parent)).filter((p) => p > 0));
    return ITEMS.filter((i) => parents.has(Number(i.id))).map((i) => Number(i.id));
};

/* A backlog item's breadcrumb IS its hierarchy: "Backlog › EPIC-0002 › STORY-0007
 * › TASK-0031", read from the live store so a re-parent shows without reopening
 * the tab. FlexDesk's breadcrumb asks the taxonomy; this is the answer. */
registerRecordHierarchy(KIND.item, {
    ancestors: (props) => {
        const byId = new Map(ITEMS.map((i) => [Number(i.id), i]));
        let cur = byId.get(Number(String(props?.id ?? '').replace(/^#/, '')));
        const chain = [];
        const seen = new Set(cur ? [cur.id] : []);
        while (cur && Number(cur.parent) > 0) {
            const next = byId.get(Number(cur.parent));
            if (!next || seen.has(next.id)) break;   // a cycle from a hand edit
            seen.add(next.id);
            chain.unshift({ kind: KIND.item, id: String(next.id), label: itemRef(next) });
            cur = next;
        }
        return chain;
    },
    labelOf: (props) => {
        const self = ITEMS.find((i) => Number(i.id) === Number(String(props?.id ?? '').replace(/^#/, '')));
        return self ? itemRef(self) : null;
    },
});
