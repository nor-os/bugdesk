/**
 * ticketdesk/workflow.js — what a move offers and does, and the custom actions.
 *
 * A project may configure, in `.bugdesk/project.json`'s `workflow`
 * (server/RecordWorkflow.cs), the MOVES each status offers — a plain table of
 * from status, label and target, per store (bugs) or per type (backlog) — and
 * what each move does on the side, as a FLOW: a graph of steps edited in
 * FlexDesk's outline editor (`@flexdesk/flow`). STORY-0007's custom actions are
 * flows too, offered beside the moves. With nothing configured, every move is
 * exactly the built-in one.
 *
 * FLOWS ARE NAMED, AND SHARED (STORY-0028). They live in `workflow.flows` —
 * `{id, label, store, flow}` — managed in Settings › Flows, and a move or an
 * action names one by its id. A flow stored INSIDE a move or action (before
 * STORY-0028) still runs; the editors lift it out into a named flow, so the next
 * save stores it the new way.
 *
 * THE EDITOR ONLY EDITS. This module supplies what it edits with — the step
 * catalogue — and runs what it made:
 *
 *   require a message · ask for input (text, a choice or a record) · set a
 *   field · clear a field · add a comment · add a link · move to a status ·
 *   convert to another type · run an automation · If … otherwise on a
 *   condition over the record's fields
 *
 * No loops and no parallel blocks: a move is one decision, made in one save.
 *
 * ALL OR NOTHING. A flow runs in the page, where its prompts are, and only
 * COLLECTS what it would change. The move is then one write — the status, the
 * fields and the comment together — so a cancelled prompt or a step that cannot
 * run leaves the record exactly as it was. Nothing is written half-way.
 *
 * Values from earlier prompts reach later steps through the editor's template
 * references: `${input.<step id>}`, and `${record.<field>}` for the record.
 * Nobody types those: the editor's { } button inserts them, and draws each as
 * a chip named after its question (./workflow_editor.js). The message a move
 * asks for is an answer too, under its step's id.
 *
 * LINKS AND RESOLUTIONS (STORY-0050). "Add a link" adds `<verb> <target>` to the
 * record's links in the same save — the target is usually the answer of an "Ask
 * for input" that asks for A RECORD, which opens the record picker — and may
 * leave a comment on the record it points at. Built from it, "Mark as duplicate
 * and close" (bugs) and "… and drop" (backlog) are DEFAULT actions every type
 * has (defaultActions below), which a project edits like any other. And a move
 * into a finished status asks how the record ended — its `resolution` — unless
 * its flow sets that itself; a move out of one clears it.
 *
 * RESOLUTIONS BELONG TO FINISHED STATUSES (STORY-0064). What a move offers is
 * what its TARGET status allows (the record-type table, ./schema.js), with that
 * status's default preselected; a finished status that asks for none (backlog
 * `done`) asks nothing. A flow's "Set a field" step that sets the resolution is
 * checked against the statuses the flow can reach, as the bridge checks it.
 */

import { CONFIG, apiUrl } from './instance.js';
import {
    RESOLUTIONS, customFields, defaultResolutionFor, isCustomType, isFinished, isHidden, offeredTypes, putDownStatus, recordTypes,
    resolutionCatalogue, resolutionLabel, resolutionsFor, roleOf, statusLabelIn, statusesOf as typeStatuses, typeInfo,
} from './schema.js';
import { lifecycleMoves } from './lifecycle_moves.js';
import { enterForm, enterPatch } from './enter_rules.js';
import { bugRef, formatRef, itemRefOf } from './refs.js';
import { automationFailed, configuredAutomations, outputInputs, runAutomationNow } from './automation_runs.js';

/* ── the configuration ──────────────────────────────────────────────── */

/** Is this record finished with — so a move's "from: *" never offers itself on it? */
export const finished = (store, type, status) => isFinished(store, type, status);

let W = (CONFIG.workflow && typeof CONFIG.workflow === 'object') ? CONFIG.workflow : {};

/** The whole stored workflow, as a deep copy for an editor. */
export const workflowConfig = () => JSON.parse(JSON.stringify(W || {}));

/** Replace the live copy — after a save, or in a test. */
export function setWorkflow(next) {
    W = next && typeof next === 'object' ? next : {};
    if (CONFIG && typeof CONFIG === 'object') CONFIG.workflow = W;
}

/**
 * A record type's actions (STORY-0030): `workflow.types.<store>.<type>`, the
 * type's whole list once the project changed it — each `{id, label, when,
 * flow}`, and an action whose flow changes the status IS a move. null while
 * the type keeps what it had before: the built-in moves, or a move table and
 * custom actions stored the older way, read below as they always were.
 *
 * A list saved before a default action existed does not have it, and gets it
 * here; one the project removed on purpose is named in
 * `workflow.removedDefaults.<store>.<type>` and stays away (STORY-0050).
 */
/** Is a type in the workflow at all? One with no lifecycle of its own
 *  (STORY-0083, an Allocation or a Booking) is not: one status, no moves, no
 *  actions, no duplicate, no mass actions, and Settings › Workflow leaves it out. */
export const inWorkflow = (store, type) => typeInfo(store, type)?.lifecycle !== false;

export function typeActions(store, type) {
    if (!inWorkflow(store, type)) return [];
    const list = W.types?.[store]?.[type];
    if (!Array.isArray(list)) return null;
    const missing = missingDefaults(W, store, type, list);
    return missing.length ? [...list, ...missing] : list;
}

/**
 * Can a record of this type be marked a duplicate (STORY-0064)? Only where the
 * status it is put down in allows the resolution `duplicate` — as every
 * built-in type's does, and as the bridge's duplicate acts require. A project
 * that narrowed that status's resolutions is not offered the page's Duplicate
 * button, rather than one the bridge refuses. In a type's own action list the
 * action stays where the project put it: Settings › Workflow marks its
 * "Resolution: duplicate" step, and the bridge refuses it by name.
 */
export const duplicateAllowed = (store, type) => inWorkflow(store, type) &&
    resolutionsFor(store, type, putDownStatus(store, type)).some((r) => r.name === 'duplicate');

/** The default actions a type's own `list` lacks and `wf` did not remove on purpose. */
export function missingDefaults(wf, store, type, list) {
    const removed = wf?.removedDefaults?.[store]?.[type];
    const gone = new Set(Array.isArray(removed) ? removed : []);
    return defaultActions(store, type).filter((a) => !gone.has(a.id) && !list.some((x) => x?.id === a.id));
}

/** The status a flow changes to — its first "Change the status" step — or null. */
export const statusStep = (graph) =>
    (Array.isArray(graph?.nodes) ? graph.nodes : []).find((n) => n?.type === 'set-status')?.config?.status || null;

const offeredIn = (a, status) => !Array.isArray(a.when) || !a.when.length || a.when.includes('*') || a.when.includes(status);

/** The configured move table of a store (bugs) or a backlog type, or null. */
export const configuredMoves = (store, type) => moveTable(W, store, type);

/**
 * The older move table `wf` keeps for a type: the bug store's one table, or a
 * backlog type's own — or null.
 *
 * The bug store's table is one for every bug type, a type of the project's own
 * included (STORY-0070): a copy of Bug, whose statuses are a bug's, moves by it
 * as a bug does. But it was written for the bug's lifecycle, and a type with a
 * lifecycle of its own takes only the rows that fit it (`rowsThatFit`) — from
 * a status it has (or `*`) to a status it has — so it is never offered a move
 * the bridge would refuse. When no row fits, it has no moves in that table at
 * all, and moves along its own lifecycle (./lifecycle_moves.js), as a type with
 * nothing configured does. When only some fit, they could leave it stranded —
 * a lone "* → open" offers nothing at open and never reaches an end — so the
 * statuses the fitting rows lead nowhere from, or never to an end from, keep
 * their lifecycle moves besides (`waysOut`). A built-in bug type takes the
 * table as it is written — the bridge lets a built-in bug hold any word — but
 * for the statuses the project took off it (STORY-0073: a Chore without
 * `testing`): a row INTO one of those is left out, since the bridge refuses
 * it, and a row OUT of one stays, so a record left standing there can leave.
 * A built-in backlog type's own table is read the same way.
 */
export function moveTable(wf, store, type, { keepRemoved = false } = {}) {
    const t = store === 'bugs' ? wf?.bugs : wf?.backlog?.[type];
    const rows = Array.isArray(t?.moves) ? t.moves : null;
    // `keepRemoved`: Settings › Workflow reads the rows as written, so a save
    // there keeps the rows into a status taken off, and they come back when
    // it is used again (docs/record-types.md, Configured moves).
    if (rows && !isCustomType(store, type)) return keepRemoved ? rows : withoutRemoved(store, type, rows);
    if (!rows || store !== 'bugs') return rows;
    const fit = rowsThatFit(store, type, rows);
    return fit.length ? [...fit, ...waysOut(store, type, fit)] : null;
}

/** The statuses a built-in type no longer walks (STORY-0073), or none. */
const removedOf = (store, type) => new Set(typeInfo(store, type)?.removed || []);

/** Rows (or moves) whose target is not a status the type took off — the same
 *  rows, untouched, for a type that removed nothing. */
function withoutRemoved(store, type, rows) {
    const gone = removedOf(store, type);
    return gone.size ? rows.filter((m) => !gone.has(m?.to)) : rows;
}

/** The rows of a move table a type can take: from one of its statuses (or
 *  `*`) to one of its statuses. */
export function rowsThatFit(store, type, rows, { known = false } = {}) {
    const have = new Set((known ? knownStatusesOf : statusesOf)(store, type));
    return (Array.isArray(rows) ? rows : []).filter((m) => have.has(m?.to) && (m?.from === '*' || have.has(m?.from)));
}

/**
 * What a type of the project's own takes from its lifecycle besides the rows
 * of the bug store's table that fit it: the lifecycle moves of every status
 * those rows offer no move out of, and of every unfinished status from which
 * they never reach a finished one — so each of its records can always be
 * moved, and always be finished. A lifecycle move to a status the rows already
 * go to from there is left out. Rows in the table's shape, the message taken
 * by a bug's built-in rule (every move but starting work).
 */
function waysOut(store, type, rows) {
    const all = statusesOf(store, type);
    const targets = (from) => new Set(rows.filter((m) => (m.from === from || m.from === '*') && m.to !== from).map((m) => m.to));
    // The statuses that reach an end by these rows: the ends, then whatever leads to one.
    const reaches = new Set(all.filter((s) => isFinished(store, type, s)));
    for (let grew = true; grew;) {
        grew = false;
        for (const s of all) {
            if (!reaches.has(s) && [...targets(s)].some((to) => reaches.has(to))) { reaches.add(s); grew = true; }
        }
    }
    const out = [];
    for (const from of all) {
        const there = targets(from);
        if (there.size && reaches.has(from)) continue;
        for (const [label, to] of lifecycleMoves(store, type, from)) {
            if (there.has(to)) continue;
            out.push({ from, label, to, message: !(roleOf(store, type, from) === 'start' && roleOf(store, type, to) === 'work') });
        }
    }
    return out;
}

/** The project's named flows, of one store or of all (STORY-0028). */
export const configuredFlows = (store = null, flows = W.flows) =>
    (Array.isArray(flows) ? flows : []).filter((f) => f && (!store || f.store === store || f.store === ANY_STORE));

/**
 * A flow FOR ANY RECORD — a bug or a backlog item. Which records a flow is for
 * is a setting of the flow, not a kind of flow: "any" offers only what both
 * stores have (assignee, labels, title, a question, a comment …), and is
 * offered to every move and action; one for a store may use that store's own
 * fields too. Either way it is checked again against each row that uses it.
 */
export const ANY_STORE = 'any';
/** Every type of a store, from the record-type table (./schema.js). */
const allTypes = (store) => recordTypes(store).map((t) => t.name);
/** Every type of a store the record-type table has — the tracker-only level
 *  too, in every mode — as the bridge checks a flow that names no types
 *  (RecordWorkflow.Check: `table.Names(store)`). */
export const storeTypeNames = (store) => allTypes(store);

/**
 * A move's or an action's `flow` as a graph: the named flow its id names, or —
 * stored before flows had names — the graph itself. `null` when there is none,
 * or the name is not (or no longer) a flow.
 */
export function flowGraph(ref, flows = W.flows) {
    if (!ref) return null;
    if (typeof ref === 'object') return ref;
    return configuredFlows(null, flows).find((f) => f.id === ref)?.flow || null;
}

/** An id for a new flow named `label`, unique among `flows`. */
export function newFlowId(label, flows = []) {
    const base = String(label || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'flow';
    const taken = new Set(configuredFlows(null, flows).map((f) => f.id));
    if (!taken.has(base)) return base;
    let n = 2;
    while (taken.has(`${base}-${n}`)) n++;
    return `${base}-${n}`;
}

/**
 * Every place in a workflow that has a flow: the move tables' rows and the
 * actions, as `{ref, store, types, actions, owner, where, holder}` — `holder` is
 * the row itself, so a caller can rewrite its `flow`.
 */
export function flowSlots(wf) {
    const out = [];
    const typeLabel = (store, t) => typeInfo(store, t)?.label || t.charAt(0).toUpperCase() + t.slice(1);
    for (const [i, m] of (wf?.bugs?.moves || []).entries()) {
        // The bug store's older move table is one for every bug type.
        out.push({ holder: m, store: 'bugs', types: allTypes('bugs'), actions: false,
            owner: `Bugs › ${m.label || 'move'}`, where: `workflow.bugs.moves[${i}]` });
    }
    for (const [t, spec] of Object.entries(wf?.backlog || {})) {
        for (const [i, m] of (spec?.moves || []).entries()) {
            out.push({ holder: m, store: 'backlog', types: [t], actions: false,
                owner: `${typeLabel('backlog', t)} › ${m.label || 'move'}`, where: `workflow.backlog.${t}.moves[${i}]` });
        }
    }
    for (const [store, byType] of Object.entries(wf?.actions || {})) {
        for (const [t, list] of Object.entries(byType || {})) {
            for (const [i, a] of (list || []).entries()) {
                out.push({ holder: a, store, types: [t], actions: true,
                    owner: `${typeLabel(store, t)} › ${a.label || 'action'} (action)`, where: `workflow.actions.${store}.${t}[${i}]` });
            }
        }
    }
    // STORY-0030: a type's actions, the moves among them.
    for (const [store, byType] of Object.entries(wf?.types || {})) {
        for (const [t, list] of Object.entries(byType || {})) {
            for (const [i, a] of (Array.isArray(list) ? list : []).entries()) {
                out.push({ holder: a, store, types: [t], actions: true, type: t, index: i,
                    owner: `${typeLabel(store, t)} › ${a.label || 'action'}`, where: `workflow.types.${store}.${t}[${i}]` });
            }
        }
    }
    return out.map((x) => ({ ...x, ref: x.holder.flow || null }));
}

/** What uses the named flow `id`: the slots that name it. */
export const flowUses = (wf, id) => flowSlots(wf).filter((x) => x.ref === id);

/**
 * The moves of an older move table (`bugs.moves`, `backlog.<type>.moves`) that
 * run the named flow `id`, as `{store, types, to}` — what `checkFlow`'s `moves`
 * takes. Pass the workflow as it is SAVED (workflow_model's
 * withoutTypeActions): a type the page left as it was keeps its older table,
 * and the bridge checks each of those moves' flows with the move's target.
 */
export const moveTargets = (wf, id) => flowUses(wf, id).filter((u) => !u.actions && u.holder?.to)
    .map((u) => ({ store: u.store, types: u.types, to: u.holder.to }));

/**
 * Lift every flow stored inside a move or action out into a named flow, in
 * place — an editor's draft, so a cancel changes nothing. Named after the row.
 * Returns how many were lifted.
 */
export function liftInlineFlows(wf) {
    let n = 0;
    for (const slot of flowSlots(wf)) {
        if (!slot.ref || typeof slot.ref !== 'object') continue;
        wf.flows = Array.isArray(wf.flows) ? wf.flows : [];
        // The same steps on several rows — one action on three bug types, say —
        // are ONE flow they share, not three copies to keep in step.
        const same = JSON.stringify(slot.ref);
        const twin = wf.flows.find((f) => f.store === slot.store && JSON.stringify(f.flow) === same);
        if (twin) { slot.holder.flow = twin.id; n++; continue; }
        const label = String(slot.holder.label || '').trim() || 'Flow';
        const id = newFlowId(label, wf.flows);
        wf.flows.push({ id, label, store: slot.store, flow: slot.ref });
        slot.holder.flow = id;
        n++;
    }
    return n;
}

/**
 * A transition's flow as the built-in move makes it: ask for the message, when
 * the move needs one (with the move's own question), then change the status.
 */
export function transitionFlow({ to, message = false, prompt = '', toLabel = to }) {
    const P = { x: 0, y: 0 };
    const nodes = [{ id: 'start', type: 'start', label: 'Start', config: {}, position: P }];
    if (message) nodes.push({ id: 'message', type: 'require-message', label: 'Ask for the comment', config: prompt ? { prompt } : {}, position: P });
    nodes.push({ id: 'status', type: 'set-status', label: `Change status to ${toLabel}`, config: { status: to }, position: P });
    return { nodes, connections: nodes.slice(1).map((n, i) => ({ source: nodes[i].id, sourcePort: 'out', target: n.id, targetPort: 'in' })) };
}

/**
 * "Mark as duplicate and close" (bugs) or "… and drop" (backlog) as a flow
 * (STORY-0050): pick the master, link `duplicates <master>` with a comment on
 * the master, set the resolution, say so on the record, and end it — one save,
 * as POST …/duplicate-of always made it.
 *
 * It ends where the type PUTS A RECORD DOWN (STORY-0066): its `dropped` status,
 * or its `done` one when it has none — `closed` for a bug, `dropped` for an
 * item, exactly as the bridge's duplicate-of acts end it.
 */
export function duplicateFlow(store, type = store === 'bugs' ? 'bug' : 'story') {
    const P = { x: 0, y: 0 };
    const ended = putDownStatus(store, type);
    const closes = roleOf(store, type, ended) !== 'dropped';
    const nodes = [
        { id: 'start', type: 'start', label: 'Start', config: {}, position: P },
        { id: 'master', type: 'prompt', label: 'Pick the master', position: P,
          config: { question: 'What is this a duplicate of?', kind: 'record', required: true } },
        { id: 'link', type: 'add-link', label: 'Link it as a duplicate', position: P,
          config: { verb: 'duplicates', target: '${input.master}', note: `\${record.ref} was ${ended} as a duplicate of this.` } },
        { id: 'resolution', type: 'set-field', label: 'Resolution: duplicate', position: P,
          config: { field: 'resolution', value: 'duplicate' } },
        { id: 'say', type: 'add-comment', label: 'Say what it was folded into', position: P,
          config: { body: `${closes ? 'Closed' : 'Dropped'} as a duplicate of \${input.master} — \${input.master.title}.` } },
        { id: 'status', type: 'set-status', label: `Change status to ${ended}`, position: P, config: { status: ended } },
    ];
    return { nodes, connections: nodes.slice(1).map((n, i) => ({ source: nodes[i].id, sourcePort: 'out', target: n.id, targetPort: 'in' })) };
}

/**
 * The actions every type has besides its moves, until the project changes
 * them (Settings › Workflow): today, marking it a duplicate. `{id, label, when,
 * flow}` with the flow as a graph; offered in every status that is not finished.
 */
export function defaultActions(store, type) {
    if (!inWorkflow(store, type)) return [];
    // Closed or dropped, as the type's roles say where a duplicate ends.
    const drops = roleOf(store, type, putDownStatus(store, type)) === 'dropped';
    const label = drops ? 'Mark as duplicate and drop' : 'Mark as duplicate and close';
    const when = statusesOf(store, type).filter((st) => !finished(store, type, st));
    return [{ id: 'duplicate', label, when, flow: duplicateFlow(store, type) }];
}

/** The custom actions of a store and type (STORY-0007). */
export const configuredActions = (store, type) => {
    const list = W.actions?.[store]?.[type];
    return Array.isArray(list) ? list : [];
};

/**
 * Every status a record of this store and type may hold, in order — the type's
 * statuses in the record-type table (./schema.js): its ladder, `dropped` in the
 * backlog, and the ones the project added, where it said. With no type, a bug
 * may hold any bug type's: the first type's in order, then the others' own.
 */
export function statusesOf(store, type) {
    if (store === 'bugs' && !type) {
        const out = [];
        for (const t of allTypes('bugs')) for (const st of typeStatuses('bugs', t)) if (!out.includes(st.name)) out.push(st.name);
        return out;
    }
    return typeStatuses(store, type).map((st) => st.name);
}

/**
 * The statuses a workflow may NAME for a type: the ones it walks
 * (`statusesOf`), then the built-in ones it took off in Settings › Record
 * types (STORY-0073). The contract keeps the rows that name a removed status
 * as written — a move into it, an action offered in it, a flow step that
 * sets it — and only hides them (`moveTable`, `movesFor`) until it is used
 * again, so the checks read this, not `statusesOf`, and a workflow saved
 * before the removal still saves after it (RecordWorkflow.Statuses does the
 * same). The pickers keep offering what the type walks alone.
 */
export function knownStatusesOf(store, type) {
    const own = statusesOf(store, type);
    const types = store === 'bugs' && !type ? allTypes('bugs') : [type];
    const gone = types.flatMap((t) => [...removedOf(store, t)]).filter((x) => !own.includes(x));
    return [...own, ...new Set(gone)];
}

/** A status's label in a type — what a page shows for it — or the name itself
 *  for a status the type does not have. */
export const statusLabelOf = (store, type, status) =>
    typeStatuses(store, type).find((x) => x.name === status)?.label || status;

/**
 * The moves on offer for one record, as `{label, to, message, flow, configured}`.
 * `builtin` is the store's own list (`[label, target]` pairs), used when the
 * project configured nothing — so an unconfigured project moves exactly as
 * before, custom statuses included.
 */
export function movesFor(store, type, status, builtin = []) {
    if (!inWorkflow(store, type)) return [];
    const acts = typeActions(store, type);
    if (acts) {
        // An action that moves into a status the type took off (STORY-0073) is
        // one the bridge refuses: it stays in the list Settings shows, and is
        // simply not offered while the status is gone.
        const gone = removedOf(store, type);
        return acts.filter((a) => offeredIn(a, status))
            .map((a) => ({ a, to: statusStep(flowGraph(a.flow)) }))
            .filter(({ to }) => to && to !== status && !gone.has(to))
            .map(({ a, to }) => ({ id: a.id, label: a.label, to, message: false, flow: a.flow || null, configured: true }));
    }
    const table = configuredMoves(store, type);
    if (!table) {
        return builtin.map(([label, to]) => ({
            label, to, configured: false,
            // A bug's built-in rule: every move but starting work (from the
            // type's start status to its work status) takes a message.
            message: store === 'bugs' ? !(roleOf(store, type, status) === 'start' && roleOf(store, type, to) === 'work') : false,
            flow: null,
        }));
    }
    return table
        .filter((m) => m.from === status || (m.from === '*' && m.to !== status))
        .map((m) => ({ label: m.label, to: m.to, message: !!m.message, flow: m.flow || null, configured: true }));
}

/** Does this flow convert its record? A mass action never offers one that does:
 *  each record would become a new one, to be looked at one by one. */
export const convertsIn = (graph) => (Array.isArray(graph?.nodes) ? graph.nodes : []).some((n) => n?.type === 'convert');

/** The custom actions offered in a status (STORY-0007); given the record, none
 *  whose flow converts once it has been converted. */
export const actionsFor = (store, type, status, record = null) => {
    if (!inWorkflow(store, type)) return [];
    const acts = typeActions(store, type);
    // Of a type's own list, the ones that do not move it: the rest are its moves.
    const list = acts ? acts.filter((a) => offeredIn(a, status) && !statusStep(flowGraph(a.flow)))
        : configuredActions(store, type).filter((a) => offeredIn(a, status));
    // A record converted already (`convertedTo`, STORY-0077) is converted no
    // more: the bridge refuses it, so an action whose flow converts is not offered.
    return record?.convertedTo ? list.filter((a) => !convertsIn(flowGraph(a.flow))) : list;
};

/* ── the step catalogue ────────────────────────────────────────────── */

const F = (name, direction, extra = {}) => ({ name, direction, port_type: 'FLOW', label: name, ...extra });
const IN = F('in', 'input', { multiple: true });
const OUT = F('out', 'output');

/** Built-in fields a step may set or clear (mirrors RecordWorkflow.SettableBuiltins). */
export const SETTABLE = {
    bugs: [['assignee', 'Assignee'], ['severity', 'Severity'], ['subsystem', 'Subsystem'], ['labels', 'Labels'], ['title', 'Title'],
           ['resolution', 'Resolution']],
    backlog: [['assignee', 'Assignee'], ['phase', 'Phase'], ['due', 'Target date'], ['points', 'Estimate'],
              ['subsystem', 'Subsystem'], ['labels', 'Labels'], ['title', 'Title'], ['resolution', 'Resolution']],
};

export { RESOLUTIONS, resolutionLabel };

/** The verbs a link may have (./links.js), `[value, label]`. */
export const LINK_VERBS = [
    ['duplicates', 'duplicates'], ['blocks', 'blocks'], ['blocked-by', 'is blocked by'], ['requires', 'requires'],
    ['caused-by', 'is caused by'], ['relates-to', 'relates to'], ['implements', 'implements'],
];
const READABLE = [['status', 'Status'], ['type', 'Type'], ['reporter', 'Reporter']];

/** The fields of a store's types, `[name, label]`, built-ins first. A flow
 *  for any record gets the fields both stores have.
 *
 *  A built-in field every one of these types HIDES is not offered: hidden
 *  means not on the type's form, so the pickers leave it out. It is still a
 *  field of the record, which a flow could always set and read — the default
 *  "Mark as duplicate" sets `resolution` on a type that hides it (STORY-0050)
 *  — so with `known` it counts, and the checks read that (as RecordWorkflow
 *  does, and as `knownStatusesOf` keeps a removed status): a workflow saved
 *  before a field was hidden still saves after it. */
export function fieldChoices(store, types, { readable = false, known = false } = {}) {
    if (store === ANY_STORE) {
        const backlog = new Set(fieldChoices('backlog', allTypes('backlog'), { readable, known }).map(([n]) => n));
        return fieldChoices('bugs', allTypes('bugs'), { readable, known }).filter(([n]) => backlog.has(n));
    }
    const list = [...(types || [])];
    const gone = (name) => !known && list.length > 0 && list.every((t) => isHidden(store, t, name));
    const out = SETTABLE[store].filter(([n]) => !gone(n));
    if (readable) for (const r of READABLE) if (!gone(r[0]) && !out.some(([n]) => n === r[0])) out.push(r);
    for (const t of types) {
        for (const f of customFields(store, t)) if (!out.some(([n]) => n === f.name)) out.push([f.name, f.label || f.name]);
    }
    return out;
}

/**
 * A status as the "Change the status" step lists it: its label in the record-type
 * table — a type of the project's own names its statuses in its own words —
 * with the name beside it when the label says something else, since the name
 * is what the step stores and what a hand-edited file holds.
 */
function statusName(store, types, status) {
    const own = store === ANY_STORE ? null
        : (types || []).map((t) => typeStatuses(store, t).find((x) => x.name === status)).find(Boolean);
    const label = own?.label || (store === ANY_STORE ? statusLabelIn('bugs', status) || statusLabelIn('backlog', status) : statusLabelIn(store, status));
    return label && label.toLowerCase() !== status.toLowerCase().replace(/-/g, ' ') ? `${label} (${status})` : (label || status);
}

/** Every status the records may hold — for any record, the ones both stores
 *  have. With `known`, a built-in status a type took off counts too
 *  (`knownStatusesOf`): what a check accepts, not what a picker offers. */
function statusesFor(store, types, { known = false } = {}) {
    if (store === ANY_STORE) {
        const backlog = new Set(statusesFor('backlog', allTypes('backlog'), { known }));
        return statusesFor('bugs', allTypes('bugs'), { known }).filter((x) => backlog.has(x));
    }
    const of = known ? knownStatusesOf : statusesOf;
    return [...new Set(types.flatMap((t) => of(store, t)))];
}

const enumOf = (pairs, title, extra = {}) => ({
    type: 'string', title, enum: pairs.map(([v]) => v),
    'x-ui-enum-labels': Object.fromEntries(pairs.map(([v, l]) => [v, l])), ...extra,
});

export const CATEGORIES = [
    { id: 'control', label: 'Flow', tone: 'violet' },
    { id: 'ask', label: 'Ask', tone: 'amber' },
    { id: 'record', label: 'Record', tone: 'teal' },
];

/* ── converting (STORY-0077) ───────────────────────────────────────── */

/** The stores a record can become a record of here: both, or a tracker's one. */
export function convertStores() {
    const s = CONFIG?.store || {};
    const tracker = CONFIG?.mode === 'tracker';
    return [...(!tracker && s.hasBugs !== false ? ['bugs'] : []), ...(s.hasBacklog !== false ? ['backlog'] : [])];
}

/** A store as a person reads it in front of a type: "Backlog › Decision". */
export const storeWord = (store) => (store === 'bugs' ? 'Bugs' : CONFIG?.mode === 'tracker' ? 'Tickets' : 'Backlog');

/** Every type a record can be converted into, `[value, label]` — `backlog:decision`,
 *  "Backlog › Decision" — the types each store still makes, its own included. */
export const convertTargets = () =>
    convertStores().flatMap((s) => offeredTypes(s).map((t) => [`${s}:${t.name}`, `${storeWord(s)} › ${t.label}`]));

/** `backlog:decision` as `{store, type}`, or null. */
export function parseInto(into) {
    const m = /^(bugs|backlog):(.+)$/.exec(String(into || '').trim());
    return m ? { store: m[1], type: m[2] } : null;
}

/** Does this flow run an automation and wait for it? A mass action never
 *  offers one that does: the automation would run for each record before
 *  anything is saved, and keep what it did if a later record's question is
 *  cancelled or a save fails part way. */
export const waitsForAutomation = (graph) => (Array.isArray(graph?.nodes) ? graph.nodes : [])
    .some((n) => n?.type === 'run-automation' && !!n?.config?.wait);

/** The status a convert step's "The original" moves it to — `move:<status>` —
 *  or null for "delete" and "keep". "down" (and unset, from before it was a
 *  choice) is the record type's own put-down status, which only the record
 *  knows: `undefined`. */
const convertMoves = (c) => {
    const how = String(c?.original || '');
    if (!how || how === 'down') return undefined;
    return how.startsWith('move:') ? how.slice(5) : null;
};

/** A convert step's "The original" as it takes effect. FlexDesk stores no value
 *  until one is picked, so unset is the default the editor showed: in a flow
 *  that changes the status (`changesStatus`: a "Change the status" step, or a
 *  move runs it) "Leave it as it is" (convertSchema); elsewhere it stays unset,
 *  which convertMoves reads as put down. The bridge reads it the same way
 *  (RecordWorkflow.CheckConvert). */
export const convertOriginal = (c, changesStatus = false) => {
    const how = String(c?.original || '');
    return how || (changesStatus ? 'keep' : '');
};

/** Does moving a record of one of `types` into `status` ask how it ended? */
const asksResolution = (store, types, status) => (store === ANY_STORE
    ? ['bugs', 'backlog'].some((s) => asksResolution(s, allTypes(s), status))
    : (types || []).some((t) => resolutionsFor(store, t, status).length > 0));

/** The default "The original" of a convert step on these types: keep it and put it
 *  down — the status they share for that — or none when they do not share one. */
function convertDefault(store, types) {
    if (store === ANY_STORE || !types?.length) return undefined;
    const downs = [...new Set(types.map((t) => putDownStatus(store, t)))];
    return downs.length === 1 && downs[0] ? `move:${downs[0]}` : undefined;
}

/** The convert step's settings for a flow over `store` and `types`. Where the
 *  types share no put-down status (a flow for any record, or for a question
 *  and a decision whose ones differ), "Keep it, and put it down" is a choice of
 *  its own — each record goes to its type's — and the default, so the link
 *  and the rest show before anything is picked.
 *
 *  In a flow that changes the status itself (`changesStatus`: one with a
 *  "Change the status" step, or `moveFlow`, a flow a move runs), the flow
 *  decides where the original goes, and a step that moved it too is refused
 *  (`status_twice`). There the step opens on "Leave it as it is"; a move's
 *  flow, which always changes the status, offers only that and Delete. A
 *  "Change the status" step can still be taken out, so that flow keeps the
 *  other choices. */
function convertSchema(store, types, statuses, { changesStatus = false, moveFlow = false } = {}) {
    const moves = statuses.map((s) => [`move:${s}`, `Keep it, and move it to ${statusName(store, types, s)}`]);
    const shared = convertDefault(store, types);
    const original = changesStatus || moveFlow ? 'keep' : shared || 'down';
    const asking = statuses.filter((s) => asksResolution(store, types, s)).map((s) => `move:${s}`);
    const firstType = store === ANY_STORE ? null : types?.[0];
    const defaultRes = shared && firstType ? convertEnding(store, firstType, shared.slice(5)) : '';
    const keeps = moveFlow ? [] : [...(shared ? [] : [['down', 'Keep it, and put it down']]), ...moves];
    return {
        type: 'object', required: ['into'], properties: {
            into: enumOf(convertTargets(), 'Into'),
            title: { type: 'string', title: 'Title', 'x-ui-widget': 'template',
                     'x-ui-placeholder': 'The record\'s own title, or a template' },
            original: enumOf([...keeps,
                ['delete', 'Delete it (it goes to the trash)'], ['keep', 'Leave it as it is']],
                'The original', { default: original }),
            resolution: enumOf(catalogueNames(store).map((r) => [r, resolutionLabel(r)]), 'How it ended', {
                ...(defaultRes ? { default: defaultRes } : {}), 'x-ui-when': { field: 'original', in: asking } }),
            link: enumOf([['', 'No link'], ...LINK_VERBS.map(([v, l]) => [v, `The new record ${l} the original`])], 'Link the two', {
                default: '', 'x-ui-when': { field: 'original', in: ['down', ...moves.map(([v]) => v), 'keep'] } }),
        },
    };
}

/* ── running an automation (STORY-0078) ───────────────────────────── */

/** The project's automations as the step's picker lists them, `[id, label]`. */
export const automationChoices = () => configuredAutomations()
    .filter((a) => a && a.id)
    .map((a) => [a.id, `${a.label || a.id} (${a.kind === 'http' ? 'API call' : 'script'})`]);

const PARAM_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** Why a step's param value is not a well-formed template, or null: the
 *  bridge's Automations.TemplateProblem, over what a step may insert. */
function paramTemplateProblem(text) {
    let i = 0;
    while ((i = text.indexOf('${', i)) >= 0) {
        const end = text.indexOf('}', i + 2);
        if (end < 0) return 'has a ${ that is not closed with }.';
        const inner = text.slice(i + 2, end).trim();
        const [scope, ...rest] = inner.split('.');
        if (!['record', 'input'].includes(scope) || !rest.join('.')) return `inserts \${${inner}}, which is not a field or an answer.`;
        i = end + 1;
    }
    return null;
}

/**
 * The step types for a flow over one store and its types. "Change the status"
 * is one of them for a move's flow and an action's alike: a transition's flow
 * SHOWS its status change as a step (STORY-0028). (`actions` is kept for the
 * callers that pass it; nothing differs by it any more.) `changesStatus` and
 * `moveFlow` say the flow already moves the record — a "Change the status"
 * step in it, or a move that runs it — for the Convert step's choices
 * (convertSchema).
 */
export function stepTypes(store, types, { actions: _actions = false, changesStatus = false, moveFlow = false } = {}) {
    const fields = fieldChoices(store, types);
    const readable = fieldChoices(store, types, { readable: true });
    const statuses = statusesFor(store, types);
    return [
        { type_id: 'start', label: 'Start', category: 'control', role: 'start', icon: 'play_arrow', ports: [OUT] },
        { type_id: 'end', label: 'End', category: 'control', role: 'end', icon: 'flag', ports: [IN],
          description: 'Stops here; everything collected so far is saved.',
          config_schema: { type: 'object', properties: {} } },
        { type_id: 'condition', label: 'If … otherwise', category: 'control', role: 'branch', icon: 'call_split',
          description: 'Runs the steps under Then when the record matches, the steps under Otherwise when it does not.',
          ports: [IN, F('true', 'output', { label: 'Then' }), F('false', 'output', { label: 'Otherwise' })],
          config_schema: { type: 'object', required: ['field', 'op'], properties: {
              field: enumOf(readable, 'Field'),
              op: enumOf([['is', 'is'], ['is_not', 'is not'], ['contains', 'contains'],
                          ['is_empty', 'is empty'], ['is_not_empty', 'is not empty']], 'Test', { default: 'is' }),
              value: { type: 'string', title: 'Value', 'x-ui-widget': 'template',
                       'x-ui-when': { field: 'op', in: ['is', 'is_not', 'contains'] } } } } },
        { type_id: 'require-message', label: 'Ask for the comment', category: 'ask', icon: 'chat',
          description: 'Asks for a comment, saved on the record with the move. A comment you wrote in the last five minutes counts. Later steps can insert what was written with the { } button.',
          ports: [IN, OUT],
          config_schema: { type: 'object', properties: {
              prompt: { type: 'string', title: 'Question', 'x-ui-placeholder': 'Why is it moving?' } } } },
        { type_id: 'prompt', label: 'Ask for input', category: 'ask', icon: 'help',
          description: 'Asks a question. Later steps insert the answer with the { } button beside their text. A record is picked from both stores; its answer is the record\'s reference.',
          ports: [IN, OUT],
          config_schema: { type: 'object', required: ['question'], properties: {
              question: { type: 'string', minLength: 1, title: 'Question' },
              kind: enumOf([['text', 'Text'], ['choice', 'A choice'], ['record', 'A record']], 'Answer', { default: 'text' }),
              choices: { type: 'array', title: 'Choices', 'x-ui-widget': 'string-list', items: { type: 'string' },
                         'x-ui-when': { field: 'kind', in: ['choice'] } },
              required: { type: 'boolean', title: 'An answer is required', default: true } } } },
        { type_id: 'set-field', label: 'Set a field', category: 'record', icon: 'edit',
          ports: [IN, OUT],
          config_schema: { type: 'object', required: ['field'], properties: {
              field: enumOf(fields, 'Field'),
              value: { type: 'string', title: 'Value', 'x-ui-widget': 'template',
                       'x-ui-placeholder': 'A value, or insert one' } } } },
        { type_id: 'clear-field', label: 'Clear a field', category: 'record', icon: 'backspace',
          ports: [IN, OUT],
          config_schema: { type: 'object', required: ['field'], properties: { field: enumOf(fields, 'Field') } } },
        { type_id: 'add-comment', label: 'Add a comment', category: 'record', icon: 'add_comment',
          ports: [IN, OUT],
          config_schema: { type: 'object', required: ['body'], properties: {
              body: { type: 'string', minLength: 1, title: 'Comment', 'x-ui-widget': 'template', 'x-ui-multiline': true },
              tag: { type: 'string', title: 'Tag', 'x-ui-placeholder': 'e.g. blocked — shown on the comment' } } } },
        { type_id: 'add-link', label: 'Add a link', category: 'record', icon: 'link',
          description: 'Links the record to another one, in the same save — usually the record an earlier question asked for. Can leave a comment on that record too.',
          ports: [IN, OUT],
          config_schema: { type: 'object', required: ['verb', 'target'], properties: {
              verb: enumOf(LINK_VERBS, 'Link', { default: 'relates-to' }),
              target: { type: 'string', minLength: 1, title: 'To', 'x-ui-widget': 'template',
                        'x-ui-placeholder': 'A reference, or insert the record a question asked for' },
              note: { type: 'string', title: 'Comment on that record', 'x-ui-widget': 'template', 'x-ui-multiline': true,
                      'x-ui-placeholder': 'Optional — e.g. ${record.ref} was closed as a duplicate of this.' } } } },
        { type_id: 'set-status', label: 'Change the status', category: 'record', icon: 'swap_horiz',
          description: 'Moves the record to this status when the flow is done. In a move\'s flow it is the move itself: the status the move goes to.',
          ports: [IN, OUT],
          config_schema: { type: 'object', required: ['status'], properties: { status: enumOf(statuses.map((s) => [s, statusName(store, types, s)]), 'To') } } },
        { type_id: 'convert', label: 'Convert to another type', category: 'record', icon: 'swap_horizontal_circle',
          description: 'Makes a new record of another type — a Question becomes a Decision — with the title, description, comments and history. The original is kept and moved to a status, deleted, or left as it is. Saved with the rest of the action, and the new record opens.',
          ports: [IN, OUT],
          config_schema: convertSchema(store, types, statuses, { changesStatus, moveFlow }) },
        { type_id: 'run-automation', label: 'Run an automation', category: 'record', icon: 'bolt',
          description: 'Runs one of the project\'s automations (Settings › Automations): a script or an API call. Without waiting, it starts once the action has saved. Waiting, it runs here, before the save: if it fails the action stops and nothing is saved, and later steps can insert what it returned. What it did is not undone when a later question is cancelled or the save is refused, and a mass action does not offer a flow that waits.',
          ports: [IN, OUT],
          config_schema: { type: 'object', required: ['automation'], properties: {
              automation: enumOf(automationChoices(), 'Automation'),
              params: { type: 'object', title: 'Params', 'x-ui-widget': 'key-value-map', 'x-ui-add-label': 'Add a param' },
              wait: { type: 'boolean', title: 'Wait for it', default: false } } } },
    ];
}

/** The block mapping the outline editor draws with: an If and an End, no loops. */
export const BLOCKS = {
    start: { role: 'start', label: 'When the action runs' },
    end: { role: 'end', entry: { label: 'Stop here', sub: 'End', description: 'Save what was collected, and do nothing more.' } },
    step: { input: 'in', continue: 'out' },
    branch: { role: 'branch', arms: { true: 'Then', false: 'Otherwise' }, unconnected: 'stop',
              entry: { label: 'If … otherwise', sub: 'Condition', description: 'Check a field of the record.' },
              note: 'Either arm may be empty; the flow carries on after the block.' },
    arms: {},
};

/** A new flow: just its start. */
export const emptyFlow = () => ({ nodes: [{ id: 'start', type: 'start', label: 'Start', config: {}, position: { x: 0, y: 0 } }], connections: [] });

/* ── checking a flow ───────────────────────────────────────────────── */

/** A type in a sentence, by its label in the record-type table, with its
 *  article: "a question", "an incident", "a chore" for a bug's task. */
export function typeWithArticle(store, type) {
    const word = (typeInfo(store, type)?.label || type || '').toLowerCase();
    return `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`;
}

/** What a check names the records of `types` by: one type by its label, several
 *  (or a flow for any record) as "these records". */
const recordsWord = (store, types) =>
    (store !== ANY_STORE && Array.isArray(types) && types.length === 1 ? typeWithArticle(store, types[0]) : 'these records');

const REF = /\$\{\s*([^}]+?)\s*\}/g;

/**
 * Problems in a flow, as the outline editor's findings: `{code, message,
 * severity, node_id, field?}`. The bridge checks the same things on save; this
 * is what lets the editor point at the step before anything is sent.
 */
export function checkFlow(graph, store, types, { actions = false, to = null, moves = [] } = {}) {
    const out = [];
    // A flow an older move table runs is checked by the bridge once per move,
    // with that move's target among the statuses it reaches
    // (RecordWorkflow.CheckMoves). `moves` is those moves (`moveTargets`), so a
    // resolution step the target forbids is pointed at here, at the step, and
    // not only in the bridge's answer to the save. Only the findings a move's
    // target brings are taken from each — that resolution, and a Convert step
    // that moves the original too (`status_twice`, which the bridge refuses
    // for every move that runs the flow): the rest is the same flow, checked
    // the same way, below.
    for (const m of moves) {
        for (const f of checkFlow(graph, m.store, m.types, { actions, to: m.to })) {
            if (['resolution_not_allowed', 'status_twice'].includes(f.code)
                && !out.some((x) => x.node_id === f.node_id && x.message === f.message)) out.push(f);
        }
    }
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    // Where the flow can leave the record: its "Change the status" steps, and
    // the move's own target when it is a move's flow.
    const reach = [...new Set([...nodes.filter((n) => n?.type === 'set-status').map((n) => n.config?.status), to].filter(Boolean))];
    const known = new Set(stepTypes(store, types, { actions }).map((t) => t.type_id));
    const settable = new Set(fieldChoices(store, types, { known: true }).map(([n]) => n));
    const readable = new Set(fieldChoices(store, types, { readable: true, known: true }).map(([n]) => n));
    const statuses = new Set(statusesFor(store, types, { known: true }));
    const ids = new Set(nodes.map((n) => n.id));
    // A flow checked for one type names it by its label, as the bridge does
    // (RecordWorkflow.Records): "a question", "an incident".
    const these = recordsWord(store, types);
    for (const n of nodes) {
        const c = n.config || {};
        const err = (code, message, field) => out.push({ code, message, severity: 'error', node_id: n.id, ...(field ? { field } : {}) });
        if (!known.has(n.type)) { err('unknown_step', `“${n.label || n.id}” is a ${n.type} step, which BugDesk cannot run here.`); continue; }
        if ((n.type === 'set-field' || n.type === 'clear-field') && !settable.has(c.field)) {
            err('unknown_field', c.field ? `“${c.field}” is not a field a flow can set on ${these}.` : 'Choose the field.', 'field');
        }
        if (n.type === 'condition' && !readable.has(c.field)) {
            err('unknown_field', c.field ? `“${c.field}” is not a field of ${these}.` : 'Choose the field to check.', 'field');
        }
        if (n.type === 'set-status' && !statuses.has(c.status)) {
            err('unknown_status', c.status ? `“${c.status}” is not a status of ${these}.` : 'Choose the status.', 'status');
        }
        if (n.type === 'prompt' && c.kind === 'choice' && !(Array.isArray(c.choices) && c.choices.length)) {
            err('no_choices', 'A choice needs something to choose from.', 'choices');
        }
        if (n.type === 'add-link') {
            if (!LINK_VERBS.some(([v]) => v === c.verb)) err('unknown_link', c.verb ? `“${c.verb}” is not a link.` : 'Choose the link.', 'verb');
            if (!String(c.target || '').trim()) err('no_target', 'Say which record to link to.', 'target');
        }
        if (n.type === 'convert') {
            const changes = reach.length > 0;
            for (const p of convertProblems({ ...c, original: convertOriginal(c, changes) }, store, types, statuses, these, changes)) {
                err(p.code, p.message, p.field);
            }
        }
        if (n.type === 'set-field' && c.field === 'resolution' && !/\$\{/.test(String(c.value || ''))) {
            const problem = resolutionProblem(store, types, reach, String(c.value || '').trim());
            if (problem) err(problem.code, problem.message, 'value');
        }
        const params = n.type === 'run-automation' && c.params && typeof c.params === 'object' ? c.params : {};
        if (n.type === 'run-automation') {
            if (!c.automation) err('no_automation', 'Choose the automation.', 'automation');
            else if (!configuredAutomations().some((a) => a?.id === c.automation)) {
                err('unknown_automation', `“${c.automation}” is not one of this project's automations.`, 'automation');
            }
            // A run that does not wait starts after the save, on the record the
            // flow ran on: a Convert step that deletes it leaves nothing to run
            // on (RecordWorkflow.CheckFlow refuses it too).
            if (!c.wait && nodes.some((x) => x?.type === 'convert' && x.config?.original === 'delete')) {
                err('runs_on_deleted', 'This runs after the save, but a Convert step deletes the record. Let it wait, or keep the original.', 'wait');
            }
            for (const [name, value] of Object.entries(params)) {
                if (!PARAM_NAME.test(name)) err('bad_param', `The param name “${name}” must start with a letter and use only letters, digits, _ and -.`, 'params');
                const problem = typeof value === 'string' ? paramTemplateProblem(value) : 'is not text.';
                if (problem) err('bad_template', `The param ${name} ${problem}`, 'params');
            }
        }
        // A reference to a step that is not in the flow, or to a field the records lack.
        // An automation's params are templates too, all under `params`.
        for (const [key, val] of [...Object.entries(c), ...Object.values(params).map((v) => ['params', v])]) {
            if (typeof val !== 'string') continue;
            for (const m of val.matchAll(REF)) {
                const [scope, name] = m[1].split('.');
                if (scope === 'input' && !ids.has(name)) err('unknown_reference', `\${${m[1]}} names a step that is not in this flow.`, key);
                if (scope === 'record' && !readable.has(name) && name !== 'id' && name !== 'ref') {
                    err('unknown_reference', `\${${m[1]}} names a field ${these === 'these records' ? 'these records do' : `${these} does`} not have.`, key);
                }
            }
        }
    }
    return out;
}

/**
 * What is wrong with a "Convert to another type" step (STORY-0077), as the
 * bridge's RecordWorkflow.CheckConvert finds it: a type to convert into that
 * the project has and still makes, and not the very type the flow is for; a
 * status of these records for the original, with how it ended when that status
 * asks; a real link, unless the original is deleted, which is not linked to.
 */
function convertProblems(c, store, types, statuses, these, moves = false) {
    const out = [];
    const into = parseInto(c.into);
    const target = into && (into.store === 'bugs' || into.store === 'backlog') ? typeInfo(into.store, into.type) : null;
    if (!c.into) out.push({ code: 'no_target_type', message: 'Choose the type to convert into.', field: 'into' });
    else if (!target) out.push({ code: 'unknown_type', message: `“${c.into}” is not a type here.`, field: 'into' });
    else if (target.retired) out.push({ code: 'retired_type', message: `${target.label} is retired: it makes no new records.`, field: 'into' });
    else if (store === into.store && (types || []).includes(into.type)
             && (types.length === 1 || types.length < allTypes(store).length)) {
        // A flow for some of the store's types, the target among them, would be
        // refused on those records when it runs. One for every type (the bug
        // store's moves, a flow for any record) is left to that refusal.
        const word = typeWithArticle(store, into.type);
        out.push({ code: 'same_type', message: types.length === 1
            ? `This converts ${these} into ${these}. Choose another type.`
            : `This flow is also for ${word}, which it cannot convert into ${word}. Choose another type.`, field: 'into' });
    }
    // The flow changes the status itself: the original is where it puts it,
    // so this step only leaves it there or deletes it (RecordWorkflow.CheckConvert).
    if (moves && !['delete', 'keep'].includes(c.original)) {
        out.push({ code: 'status_twice', field: 'original',
            message: 'This flow changes the status already. Choose “Leave it as it is” to keep the original where the flow moves it, or delete it.' });
    }
    const status = convertMoves(c);
    if (status === null && !['delete', 'keep'].includes(c.original)) {
        out.push({ code: 'unknown_original', message: 'Choose what happens to the original.', field: 'original' });
    } else if (status) {
        if (!statuses.has(status)) {
            out.push({ code: 'unknown_status', message: `“${status}” is not a status of ${these}.`, field: 'original' });
        } else if (asksResolution(store, types, status)) {
            // None chosen is the one the step shows, and that is always allowed (convertResolution).
            const value = String(c.resolution || '').trim();
            if (value && !/\$\{/.test(value)) {
                const problem = resolutionProblem(store, types, [status], value);
                if (problem) out.push({ ...problem, field: 'resolution' });
            }
        }
    }
    // A link picked before "Delete it" stays in the step, hidden (the editor
    // keeps hidden values). A deleted original is not linked to when it runs
    // (runFlow), so that leftover is ignored, not refused.
    if (c.link && c.original !== 'delete' && !LINK_VERBS.some(([v]) => v === c.link)) {
        out.push({ code: 'unknown_link', message: `“${c.link}” is not a link.`, field: 'link' });
    }
    return out;
}

/** A store's catalogue names — for a flow for any record, the ones both have. */
function catalogueNames(store) {
    if (store === ANY_STORE) {
        const backlog = new Set(catalogueNames('backlog'));
        return catalogueNames('bugs').filter((x) => backlog.has(x));
    }
    return resolutionCatalogue(store).map((r) => r.name);
}

/**
 * Why a "Set a field" step may not set the resolution to `value` — the bridge's
 * RecordWorkflow.CheckResolution, so the editor points at the step before a save
 * is refused — or null. The word must be in the store's catalogue; and for each
 * type, when the flow can reach any of its finished statuses, one of those must
 * allow it. A flow that reaches no finished status is held to the catalogue.
 */
function resolutionProblem(store, types, reach, value) {
    const catalogue = catalogueNames(store);
    if (!catalogue.includes(value)) {
        return { code: 'unknown_resolution', message: `A resolution is one of: ${catalogue.join(', ')}.` };
    }
    // A flow for any record is checked by the bridge once per store, every
    // type of each (RecordWorkflow.Check): so here.
    if (store === ANY_STORE) {
        for (const s2 of ['bugs', 'backlog']) {
            const problem = resolutionProblem(s2, recordTypes(s2).map((x) => x.name), reach, value);
            if (problem) return problem;
        }
        return null;
    }
    for (const t of types) {
        const ends = typeStatuses(store, t).filter((st) => reach.includes(st.name) && st.category === 'finished');
        if (!ends.length) continue;
        const allowed = [...new Set(ends.flatMap((st) => resolutionsFor(store, t, st.name).map((r) => r.name)))];
        if (allowed.includes(value)) continue;
        const names = ends.map((st) => st.label).join(' or ');
        const word = typeWithArticle(store, t);
        return { code: 'resolution_not_allowed', message: allowed.length
            ? `${names} does not allow “${value}” for ${word}: it allows ${allowed.join(', ')}.`
            : `${names} asks for no resolution for ${word}, so nothing should set one.` };
    }
    return null;
}

/* ── running a flow ────────────────────────────────────────────────── */

/** A record's own reference as a sentence names it — always prefixed. */
export function selfRef(store, record) {
    if (!(Number(record?.id) > 0)) return '';
    return store === 'bugs' ? formatRef(bugRef(record.id, record.rawType || record.type), 'backlog') : formatRef(itemRefOf(record), 'bugs');
}

/** A record's value for a field, built-in or custom, as text. */
function valueOf(record, name) {
    if (!record) return '';
    if (name === 'ref') return String(record.ref || '');
    if (Object.prototype.hasOwnProperty.call(record.fields || {}, name)) return String(record.fields[name] ?? '');
    const v = record[name];
    return Array.isArray(v) ? v.join(', ') : String(v ?? '');
}

/** `${input.x}` and `${record.y}` in a text, filled from what was collected. */
export function renderTemplate(text, { record, inputs }) {
    return String(text ?? '').replace(REF, (_, path) => {
        const [scope, ...rest] = String(path).split('.');
        const name = rest.join('.');
        if (scope === 'input') return String(inputs?.[name] ?? '');
        if (scope === 'record') return valueOf(record, name);
        return '';
    });
}

function test(record, { field, op, value }, ctx) {
    const have = valueOf(record, field).trim();
    const want = renderTemplate(value, ctx).trim();
    switch (op) {
        case 'is_empty': return have === '';
        case 'is_not_empty': return have !== '';
        case 'is_not': return have.toLowerCase() !== want.toLowerCase();
        case 'contains': return have.toLowerCase().includes(want.toLowerCase());
        default: return have.toLowerCase() === want.toLowerCase();
    }
}

/**
 * Run one flow over a record. Resolves what it would change —
 * `{ status, set: {field: value}, fields: {name: value}, comments: [text],
 *    tag, message }` — or `null` when a prompt was cancelled. Writes nothing
 * itself — but a "Run an automation" step that waits runs its automation NOW,
 * before any save, and what it did is not taken back if a later prompt is
 * cancelled or the save is refused (docs/automations.md says so).
 *
 * @param {object} graph   the outline graph
 * @param {object} o
 * @param {'bugs'|'backlog'} o.store
 * @param {object} o.record   the record as the bridge sends it (`fields` included)
 * @param {Function} o.ask    `(form) => Promise<object|null>` — openForm's shape
 * @param {Function} [o.message]  `(prompt) => Promise<string|null>` for "Ask for the comment"
 * @param {string} [o.said]  the comment the move asked for before the flow ran
 * @param {Function} [o.pick]  `(question) => Promise<{ref, title}|null>` for a
 *                              record question; the record picker by default
 * @param {Function} [o.runAutomation]  `({automation, store, id, params}) =>
 *                              Promise<{ok, output, error}>` for a "Run an
 *                              automation" step that waits; the bridge by default
 * @param {boolean} [o.moveFlow]  a move runs this flow, so it changes the
 *                              status: a Convert step left unset leaves the
 *                              original where the move puts it (convertOriginal)
 *
 * A "Run an automation" step that does not wait is only COLLECTED, in
 * `automations`: the patch functions start it once the save has worked.
 */
export async function runFlow(graph, { store, record, ask, message, said = '', pick = null, runAutomation = null, moveFlow = false }) {
    const nodes = new Map((graph?.nodes || []).map((n) => [n.id, n]));
    // Does the flow change the status itself? As checkFlow and the bridge read it.
    const changesStatus = moveFlow || [...nodes.values()].some((n) => n?.type === 'set-status' && n?.config?.status);
    const next = (id, port = 'out') => (graph?.connections || [])
        .find((c) => c.source === id && (c.sourcePort || 'out') === port)?.target;
    const out = { status: null, set: {}, fields: {}, comments: [], tag: '', message: null, links: [], convert: null, automations: [] };
    const twice = () => new Error('This flow changes the status and also moves the original it converts. '
        + 'Set its Convert step to “Leave it as it is” in Settings › Workflow.');
    const inputs = {};
    const custom = (name) => !SETTABLE[store].some(([n]) => n === name);
    // The record as the flow has changed it so far, so a later condition sees an
    // earlier step's work.
    const view = () => ({ ...record, ref: selfRef(store, record), ...out.set, fields: { ...(record?.fields || {}), ...out.fields },
                          status: out.status || record?.status });
    let at = [...nodes.values()].find((n) => n.type === 'start')?.id;
    const seen = new Set();
    while (at && nodes.has(at)) {
        if (seen.has(at)) throw new Error('This flow loops back on itself, which a move cannot run.');
        seen.add(at);
        const n = nodes.get(at);
        const c = n.config || {};
        const ctx = { record: view(), inputs };
        let port = 'out';
        switch (n.type) {
            case 'end': return out;
            case 'condition': port = test(view(), c, ctx) ? 'true' : 'false'; break;
            case 'require-message': {
                // The move already asked (its table row says it needs a message):
                // one message per move, not two. Either way later steps may use it.
                if (!message) { inputs[n.id] = said; break; }
                const text = await message(c.prompt || '');
                if (text == null) return null;
                out.message = text;
                inputs[n.id] = text;
                break;
            }
            case 'prompt': {
                if (c.kind === 'record') {
                    // The answer is the picked record's reference; `${input.<id>.title}` its title.
                    const got = await (pick || pickRecord)(c.question || n.label || 'Which record?', { store, record });
                    if (!got?.ref) return null;
                    inputs[n.id] = got.ref;
                    inputs[`${n.id}.title`] = String(got.title || '');
                    break;
                }
                const choice = c.kind === 'choice';
                const result = await ask({
                    title: n.label || c.question,
                    fields: [{
                        name: 'answer', label: c.question || 'Answer',
                        type: choice ? 'select' : 'textarea', rows: 4,
                        options: choice ? (c.choices || []) : undefined,
                        required: c.required !== false,
                    }],
                    submitLabel: 'Continue',
                });
                if (!result) return null;
                inputs[n.id] = String(result.answer ?? '').trim();
                break;
            }
            case 'set-field': {
                const value = renderTemplate(c.value, ctx);
                if (custom(c.field)) out.fields[c.field] = value; else out.set[c.field] = value;
                break;
            }
            case 'clear-field':
                if (custom(c.field)) out.fields[c.field] = ''; else out.set[c.field] = '';
                break;
            case 'add-comment': {
                const body = renderTemplate(c.body, ctx).trim();
                if (body) out.comments.push(body);
                if (c.tag) out.tag = String(c.tag).trim();
                break;
            }
            case 'add-link': {
                const target = renderTemplate(c.target, ctx).trim();
                if (!target) throw new Error(`“${n.label || 'Add a link'}” has no record to link to.`);
                const note = renderTemplate(c.note, ctx).trim();
                out.links.push({ verb: c.verb, target, ...(note ? { note } : {}) });
                break;
            }
            case 'set-status':
                // A convert step that moved the original already: two steps
                // would fight over its status, the resolution worked out for the
                // other one (checkFlow refuses the pair; this is a flow saved before).
                if (out.convert?.original === 'status') throw twice();
                out.status = c.status;
                break;
            case 'convert': {
                // Collected like the rest: the save writes the new record first,
                // then the original with everything else the flow changed (STORY-0077).
                const into = parseInto(c.into);
                if (!into) throw new Error(`“${n.label || 'Convert to another type'}” has no type to convert into.`);
                if (out.convert) throw new Error('This flow converts the record twice. A record is converted once.');
                const type = record?.type || (store === 'bugs' ? 'bug' : 'story');
                // One line: a title with a break in it would split the record's frontmatter.
                const title = renderTemplate(c.title || '${record.title}', ctx).replace(/[\r\n]+/g, ' ').trim();
                const part = { store: into.store, type: into.type, title: title || String(record?.title || '') };
                const original = convertOriginal(c, changesStatus);
                const moves = convertMoves({ original });
                if (moves === null) part.original = original;       // delete, or keep
                else if (out.status) throw twice();
                else {
                    // Kept, and put down — the type's own put-down status unless the step names one.
                    const status = moves || putDownStatus(store, type);
                    part.original = 'status';
                    // Named, always: a record already in that status gets no
                    // `status` in the patch, and the bridge must not read that
                    // as "left to it" and put the record down instead.
                    part.status = status;
                    out.status = status;
                    // "Put it down" shows no resolution: each type's own default.
                    const how = convertResolution(store, type, status, moves ? c.resolution : '');
                    if (how) out.set.resolution = how;
                }
                if (c.link && part.original !== 'delete') part.link = c.link;
                out.convert = part;
                break;
            }
            case 'run-automation': {
                const params = {};
                for (const [k, v] of Object.entries(c.params && typeof c.params === 'object' ? c.params : {})) {
                    params[k] = renderTemplate(v, ctx);
                }
                if (!c.wait) { out.automations.push({ automation: c.automation, params }); break; }
                // Waiting: it runs now, through the bridge. A failure stops the
                // action before anything is saved (ALL OR NOTHING, above).
                const label = configuredAutomations().find((a) => a?.id === c.automation)?.label || c.automation || n.label;
                const got = await (runAutomation || runAutomationNow)({ automation: c.automation, store, id: Number(record?.id) || 0, params });
                if (!got?.ok) throw automationFailed(label, got);
                Object.assign(inputs, outputInputs(n.id, got.output));
                break;
            }
            default: break;
        }
        at = next(at, port);
    }
    return out;
}

/**
 * How a converted original ended, when the status it is kept in asks: the one
 * chosen, else the one the step's settings show (`convertEnding` of the type's
 * put-down status) where this status allows it, else this status's own. ''
 * when the status asks for none.
 */
export function convertResolution(store, type, status, chosen = '') {
    const allowed = resolutionsFor(store, type, status).map((r) => r.name);
    if (!allowed.length) return '';
    const word = String(chosen || '').trim();
    if (word) return word;
    const shown = convertEnding(store, type, putDownStatus(store, type));
    return allowed.includes(shown) ? shown : convertEnding(store, type, status);
}

/** The resolution a conversion proposes for an original kept in `status`: it
 *  lives on in the new record, so `duplicate` where the status allows it, as a
 *  convert has always linked the two; else the status's own default. */
export function convertEnding(store, type, status) {
    const allowed = resolutionsFor(store, type, status).map((r) => r.name);
    return allowed.includes('duplicate') ? 'duplicate' : defaultResolutionFor(store, type, status);
}

/** The record picker, over every store this deployment has, minus the record itself. */
async function pickRecord(question, { store, record }) {
    const [{ openRecordPicker }, { storesAvailable }] = await Promise.all([import('./item_picker.js'), import('./records.js')]);
    const self = Number(record?.id) > 0 ? (store === 'bugs' ? bugRef(record.id) : itemRefOf(record)) : 0;
    const picked = await openRecordPicker({ title: question, stores: storesAvailable(), exclude: self });
    if (!picked?.target) return null;
    // Always prefixed, so the reference means the same record in either store.
    return { ref: formatRef(picked.target, picked.target.store === 'bugs' ? 'backlog' : 'bugs'), title: picked.title || '' };
}

/**
 * Does moving a record into `to` end it — so the move asks how? A finished
 * status does, but one that asks for no resolution (`resolutions: []` in the
 * table) — a backlog item's `done`: done already says how it ended.
 */
export function endsRecord(store, type, from, to) {
    if (!to || to === from) return false;
    const st = typeStatuses(store, type).find((x) => x.name === to);
    if (Array.isArray(st?.resolutions) && st.resolutions.length === 0) return false;
    return finished(store, type, to) && !finished(store, type, from);
}

/** The resolution a move into `to` offers first: the status's own default in
 *  the table (fixed for a bug's closed, won't-fix for dropped), else the first
 *  it allows; for a status the table does not know, the store's — fixed for
 *  bugs, won't-fix for the backlog. */
export const defaultResolution = (store, to, type = store === 'bugs' ? 'bug' : 'story') =>
    defaultResolutionFor(store, type, to)
    || (typeStatuses(store, type).some((st) => st.name === to) ? '' : (store === 'bugs' ? 'fixed' : 'wont-fix'));

/**
 * The form field that asks how a record ended — for a move's message dialog:
 * what moving a record of `type` into `to` allows (STORY-0064). `only`, when
 * given, narrows it further — a mass move asks once for records of several
 * types, so it offers what every one of them allows. With no status, the
 * store's whole catalogue (the six built-in words with no store).
 */
export function resolutionField(store = null, type = null, to = null, only = null) {
    const list = store && to ? resolutionsFor(store, type, to)
        : store ? resolutionCatalogue(store) : RESOLUTIONS.map(([name, label]) => ({ name, label }));
    return {
        name: 'resolution', label: 'Resolution', type: 'select', required: true,
        options: list.filter((r) => !only || only.includes(r.name)).map((r) => ({ value: r.name, label: r.label })),
    };
}

// A convert step that keeps and moves the original says how it ended itself
// (STORY-0077) — but only when it RAN: planMove checks that after the flow, so
// a branch that ends the record without converting still asks.
const touchesResolution = (graph) => (Array.isArray(graph?.nodes) ? graph.nodes : [])
    .some((n) => (n?.type === 'set-field' || n?.type === 'clear-field') && n?.config?.field === 'resolution');

/**
 * The patch a move (or an action) saves: the status, what its flow collected
 * and its message, as ONE write. `null` when anything was cancelled.
 *
 * @param {object} o
 * @param {'bugs'|'backlog'} o.store
 * @param {object} o.record     the full record (fetched fresh by the caller)
 * @param {object} o.move       `{to?, message, flow}` — an action has no `to`;
 *                              `flow` is a named flow's id, or a graph
 * @param {Function} o.ask      openForm
 * @param {Function} o.askMessage  `(prompt, {resolution}) => Promise<{comment, resolution?}|{tagRecentComment}|null>`;
 *                  given `resolution` (the value to offer first), the dialog asks for it too
 * @param {Function} [o.pick]   the record picker, for a flow's record question (tests)
 * @param {Function} [o.runAutomation]  runs a waiting automation step (tests); the bridge by default
 */
export async function planMove({ store, record, move, ask, askMessage, pick = null, runAutomation = null }) {
    let msg = null;              // {comment} | {tagRecentComment: true}
    // A named flow (STORY-0028), or one stored inside the move the old way.
    const graph = flowGraph(move.flow);
    const type = record?.type || (store === 'bugs' ? 'bug' : 'story');
    // How it ended (STORY-0050): asked with the message when the move ends the
    // record and its flow does not say; otherwise after the flow, if it did.
    // Nobody is asked on a type that hides the field (Settings › Record types).
    const decides = !touchesResolution(graph) && !isHidden(store, type, 'resolution');
    const planned = move.to || statusStep(graph);
    let resolution = null;
    // What the status it goes to asks for (Settings › Record types › Status
    // rules), asked in the message's dialog when there is one: `ruleFor` is
    // the status those answers were given for.
    let ruleAnswers = null;
    let ruleFor = null;
    const message = async (prompt) => {
        const offer = decides && resolution == null && endsRecord(store, type, record?.status, planned)
            ? { resolution: defaultResolution(store, planned, type) } : {};
        const rule = planned && planned !== record?.status ? enterForm(store, type, planned, record) : null;
        if (rule) offer.rule = rule;
        // The third argument says where the move goes, so the dialog offers
        // what that status allows (resolutionField(store, type, to)).
        const r = await askMessage(prompt, offer, { store, type, to: planned });
        if (!r) return null;
        msg = r;
        if (r.resolution) resolution = r.resolution;
        if (rule && r.rule) { ruleAnswers = r.rule; ruleFor = planned; }
        return r.comment || '';
    };
    if (move.message) {
        if ((await message('')) == null) return null;
    }
    const run = graph ? await runFlow(graph, { store, record, ask, message: msg ? null : message, said: msg?.comment || '', pick, runAutomation, moveFlow: !!move.to }) : null;
    if (graph && !run) return null;
    // A convert step that moved the original (STORY-0077) owns its status and
    // its resolution. A move's own target would fight it, as a "Change the
    // status" step does (runFlow refuses that pair; checkFlow points at it).
    const converted = run?.convert?.original === 'status';
    if (converted && move.to && move.to !== run.status) {
        throw new Error('This move\'s flow also moves the original it converts. '
            + 'Set its Convert step to “Leave it as it is” in Settings › Workflow.');
    }
    const patch = {};
    const status = run?.status || move.to;
    if (status && status !== record.status) patch.status = status;
    if (decides && !converted && endsRecord(store, type, record?.status, status)) {
        // The word was asked for where the move was PLANNED to go; a branch of
        // its flow may have ended it somewhere else, whose list (STORY-0064)
        // does not hold that word — the bridge would refuse it, so ask again.
        if (resolution != null && status !== planned) {
            const allowed = resolutionsFor(store, type, status).map((r) => r.name);
            if (allowed.length && !allowed.includes(resolution)) resolution = null;
        }
        if (resolution == null) {
            const r = await ask({
                title: `${move.label || 'Close'} — how did it end?`,
                fields: [resolutionField(store, type, status)], defaults: { resolution: defaultResolution(store, status, type) },
                submitLabel: move.label || 'Close',
            });
            if (!r?.resolution) return null;
            resolution = r.resolution;
        }
        patch.resolution = resolution;
    } else if (decides && status && finished(store, type, record?.status) && !finished(store, type, status) && record?.resolution) {
        patch.resolution = '';     // reopened: it has not ended any more
    }
    for (const [k, v] of Object.entries(run?.set || {})) {
        patch[k] = k === 'labels' ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : v;
    }
    if (run && Object.keys(run.fields).length) patch.fields = run.fields;
    // The status's rule: asked now when the message's dialog did not ask it
    // for where the record ends up (no message, a mass move, or a flow that
    // sent it elsewhere). Its answers win over what a flow set.
    if (patch.status && !converted) {
        const form = enterForm(store, type, patch.status, record);
        if (form && ruleFor !== patch.status) {
            const r = await ask({
                title: `${move.label || 'Move'} — ${statusLabelOf(store, type, patch.status)}`,
                fields: form.fields, defaults: form.defaults, submitLabel: move.label || 'Move',
            });
            if (!r) return null;
            ruleAnswers = r;
        }
        if (form && ruleAnswers) {
            const { fields: ruleFields, ...builtins } = enterPatch(store, type, record, ruleAnswers);
            Object.assign(patch, builtins);
            if (ruleFields) patch.fields = { ...(patch.fields || {}), ...ruleFields };
        }
    }
    const parts = [msg?.comment, ...(run?.comments || [])].filter((s) => String(s || '').trim());
    if (parts.length) patch.comment = parts.join('\n\n');
    else if (msg?.tagRecentComment) patch.tagRecentComment = true;
    if (run?.tag) patch.commentNote = run.tag;
    if (run?.links.length) patch.addLinks = run.links;
    // The new record (STORY-0077): the bridge writes it first, in this same save.
    if (run?.convert) patch.convert = run.convert;
    // Automations that do not wait (STORY-0078): started once this patch has
    // saved, by the patch functions, and never sent to the bridge with it.
    if (run?.automations.length) patch.automations = run.automations;
    return patch;
}

/* ── saving ───────────────────────────────────────────────────────── */

/** Save the whole workflow. Rejects with `err.problems` (`{where, message, node_id}`). */
export async function saveWorkflow(next) {
    const res = await fetch(apiUrl('/project/workflow'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ workflow: next }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) {
        const err = new Error(j?.error || `saving the workflow failed (${res.status})`);
        err.problems = j?.problems || [];
        throw err;
    }
    setWorkflow(j.workflow);
    return j.workflow;
}

/* ── mass actions (STORY-0029) ─────────────────────────────────────── */

/** What every type offers on a multi-row selection when nothing is configured. */
export const DEFAULT_MASS_ACTIONS = ['assignee', 'status'];

/**
 * The mass actions a store's type offers: `workflow.massActions.<store>.<type>`,
 * a list of `"assignee"`, `"status"` and `"action:<custom action id>"`, else
 * the defaults. See ./mass_actions.js.
 */
export function massActionsOf(store, type) {
    if (!inWorkflow(store, type)) return [];
    const list = W.massActions?.[store]?.[type];
    return Array.isArray(list) ? list.map(String) : [...DEFAULT_MASS_ACTIONS];
}
