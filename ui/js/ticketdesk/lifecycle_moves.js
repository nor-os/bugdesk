/**
 * ticketdesk/lifecycle_moves.js — the moves of a type of the project's own
 * (STORY-0070), read off its lifecycle.
 *
 * A built-in type moves the way it always has: a bug by the transition table
 * (./bug_transitions.js), a backlog item along its ladder (./backlog_data.js's
 * stageActions). Neither fits a type the project made in Settings › Record
 * types: its statuses are its own, in its own order, and need not include one
 * word either table is written in. Until Settings › Workflow gives it moves of
 * its own, such a type moves the way those tables would have moved it, worked
 * out from the ORDER of its statuses and the ROLES they hold:
 *
 *   - from a status that is not finished: on to the next one that is not
 *     finished, back to the one before, and into each finished status — the one
 *     holding `done` first, the one holding `dropped` last, as Drop;
 *   - from a finished status: Reopen — back to the start for a bug type, to
 *     the last unfinished status in the backlog (a story's done reopens into
 *     review) — or, from the one holding `dropped`, Restore to the start;
 *   - from a status the type does not have (a hand edit, a status since
 *     removed): back onto its lifecycle, at its start.
 *
 * Each move is named by the part its target plays — Start work, Send to
 * review, Mark done, Close, Drop — else "Move to …" with the status's label,
 * so a copy of Story whose statuses kept a story's roles reads much as a story
 * does. What a move takes besides (a bug's message, a resolution) is decided
 * where every move is planned (./workflow.js), by the same roles.
 *
 * Pure: it reads the record-type table (./schema.js) and nothing else.
 */

import { isFinished, roleStatus, startStatus, statusesOf } from './schema.js';

const lower = (s) => String(s || '').toLowerCase();

/** What a move INTO `st` (a status entry) is called, going forward. */
function forwardLabel(store, type, st) {
    const name = lower(st.label);
    switch (st.role) {
        case 'ready': return `Mark ${name}`;
        case 'work': return store === 'bugs' ? `Start ${name}` : 'Start work';
        case 'review': return store === 'bugs' ? `Hand to ${name}` : `Send to ${name}`;
        case 'done': return store === 'bugs' ? 'Close' : `Mark ${name}`;
        case 'dropped': return 'Drop';
        default: break;
    }
    if (isFinished(store, type, st.name)) return store === 'bugs' ? `Close as ${name}` : `Mark ${name}`;
    return `Move to ${st.label}`;
}

/**
 * The moves of a record of `type` in `status`, `[label, target]` pairs, the
 * primary one first — the shape of stageActions and bugMoves, which hand a type
 * of the project's own to this.
 *
 * @param {'bugs'|'backlog'} store
 * @param {string} type
 * @param {string} status
 * @returns {Array<[string, string]>}
 */
export function lifecycleMoves(store, type, status) {
    const all = statusesOf(store, type);
    const open = all.filter((st) => st.category !== 'finished');
    const ends = all.filter((st) => st.category === 'finished');
    const start = startStatus(store, type);
    const startLabel = lower(all.find((st) => st.name === start)?.label || start);
    const dropped = roleStatus(store, type, 'dropped');
    const done = roleStatus(store, type, 'done');
    const drop = ends.filter((st) => st.name === dropped);
    // Into the finished statuses: done first, the others in order, Drop last.
    const finishes = [...ends.filter((st) => st.name === done), ...ends.filter((st) => st.name !== done && st.name !== dropped)];
    // One move per target, the first that names it; none back to where it is.
    const once = (moves) => moves.filter(([, to], i) => to && to !== status && moves.findIndex(([, t]) => t === to) === i);
    const into = (list) => list.map((st) => [forwardLabel(store, type, st), st.name]);

    const here = all.find((st) => st.name === status);
    if (!here) {
        // Not one of its statuses: back onto the lifecycle, or put it down.
        return once([[`Move to ${all.find((st) => st.name === start)?.label || start}`, start], ...into(drop)]);
    }
    if (here.category === 'finished') {
        if (status === dropped) return once([[`Restore to ${startLabel}`, start]]);
        const back = store === 'bugs' ? start : (open.at(-1)?.name || start);
        return once([['Reopen', back]]);
    }
    const i = open.findIndex((st) => st.name === status);
    const out = [];
    if (i + 1 < open.length) out.push([forwardLabel(store, type, open[i + 1]), open[i + 1].name]);
    out.push(...into(finishes));
    if (i > 0) out.push([`Back to ${lower(open[i - 1].label)}`, open[i - 1].name]);
    out.push(...into(drop));
    return once(out);
}
