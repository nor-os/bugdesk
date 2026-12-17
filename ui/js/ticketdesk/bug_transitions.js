/**
 * bug_transitions.js — where a bug can move, and the message a move takes.
 *
 * ONE LIST for every door: the Action buttons on a bug's page and the queue's
 * right-click menu offer exactly these moves, so the two cannot disagree about
 * what a bug in `testing` may become.
 *
 * Every move except "Start investigation" needs a MESSAGE: why it is closed,
 * why it is reopened, what to test, what still fails, why it goes back to open.
 * The message is a comment, written in the same save as the status change and
 * tagged with it (`status: testing -> closed` in the comment header), so the
 * thread reads as a history of decisions. If you commented on the bug within
 * the last five minutes, that comment IS the message: no dialog, and the
 * bridge tags it instead.
 *
 * FOR THE FUTURE: on a platform with a workflow engine, the engine should own
 * this policy (which moves need a message, the window, the tagging), and this
 * module and the bridge should only carry it out. See the note in the bridge's
 * POST /api/bugs/{id}.
 */

import { HUMAN_AUTHOR, fetchBug, humanizeStatus, patchBug } from './data.js';
import { lifecycleMoves } from './lifecycle_moves.js';
import {
    customStatus, customStatuses, isCustomType, isFinished, roleOf, roleStatus, roleTarget, seededStatus, startStatus, statusesOf,
} from './schema.js';
import { movesFor, planMove, resolutionField } from './workflow.js';

/** Moves per status, primary (the usual next step) first: `[label, target]`. */
//
// CLOSE IS ALWAYS OFFERED. A bug that turns out to be a non-issue, a duplicate
// nobody linked or a wontfix should not have to be walked through testing to be
// put down; the close message (required, like every move but starting work)
// says why it ended where it did.
export const BUG_TRANSITIONS = {
    open: [['Start investigation', 'investigation'], ['Close', 'closed']],
    investigation: [['Hand to testing', 'testing'], ['Close', 'closed'], ['Back to open', 'open']],
    testing: [['Back to investigation', 'investigation'], ['Close', 'closed'], ['Back to open', 'open']],
    // Reopening goes to OPEN: a closed bug that is wrong again starts over as
    // something nobody has looked at yet.
    closed: [['Reopen', 'open']],
};

/**
 * The moves of one bug, built-in and custom (Settings › Record types).
 *
 * A custom status is not a rung on the chevron ladder: it is somewhere a bug can
 * be PUT — `blocked`, `wontfix` — so every unfinished bug is offered a move into
 * each one, after its built-in moves. A bug IN a custom status is offered the
 * way back (to the status it was configured to sit after, else the type's work
 * status), Close, and the other custom statuses; one in a finished custom
 * status, the way back and Reopen.
 *
 * Every move goes where the type's ROLES say (STORY-0066). The table above is
 * written in the built-in words, and each target is read as the part it plays
 * out of the box (schema.js's `roleTarget`): Start investigation goes to the
 * type's `work` status, Hand to testing to its `review` one, Close to its
 * `done`, Reopen and Back to open to its `start`. For a built-in bug type — and
 * any project that moved no role — those are the words themselves, so the table
 * reads exactly as it always did. A move that would land where the bug already
 * is, or on a status an earlier move already offers, is left out, so a custom
 * status that holds `done` is offered once, as Close.
 *
 * A built-in type the project EDITED (STORY-0073) reads the same table through
 * its own statuses: a move into a built-in status it no longer walks is left
 * out (a Chore without `testing` is never handed to testing, so its handback
 * stays at work, as the skills say for a type with no review), and a move into
 * one it relabelled is named as it calls it ("Back to New" for an `open`
 * labelled New). A bug that still stands in a removed status is offered its
 * row, so it can always be moved on.
 *
 * A custom status that HOLDS one of those parts is offered the moves of the
 * built-in status that plays it out of the box: a project that gives `work` to
 * its own `triage` (and takes it from investigation with an override) gets, at
 * triage, Hand to testing, Close and Back to open — the claim lands there, so
 * the handback has to leave from there, or the review status could no longer be
 * reached. The other custom statuses follow, as from any unfinished bug.
 *
 * Whether a bug is past its last move is its CATEGORY, not its role: a
 * finished status — built-in or custom, holding `done` or not — offers the way
 * back and Reopen, never a move into another custom status.
 *
 * A bug type of the project's own walks none of this: its statuses are its
 * whole lifecycle, and it moves along them by their order and roles
 * (./lifecycle_moves.js, STORY-0070) — Close into its `done` status, Reopen
 * back to its start.
 *
 * @param {string} status  the bug's raw status
 * @param {string} [type]  the bug's raw type (`bug`, `regression`, `task`, or one of the project's own)
 * @returns {Array<[label, target]>}
 */
export function bugMoves(status, type = 'bug') {
    if (isCustomType('bugs', type)) return lifecycleMoves('bugs', type, status);
    const custom = customStatuses('bugs', type);
    const into = (except) => custom
        .filter((s) => s.name !== except)
        .map((s) => [`Move to ${s.label || s.name}`, s.name]);
    // The statuses this type walks: a built-in one the project took off it
    // (STORY-0073) is somewhere no move goes, so a Chore without `testing` is
    // never handed to testing and its row simply lacks the move.
    const walks = new Set(statusesOf('bugs', type).map((x) => x.name));
    const done = roleStatus('bugs', type, 'done') || 'closed';
    const start = startStatus('bugs', type) || 'open';
    const work = roleStatus('bugs', type, 'work') || (walks.has('investigation') ? 'investigation' : start);
    const finished = isFinished('bugs', type, status);
    // One move per target, the first that names it; none back to where it is,
    // and none to a status the type does not walk.
    const once = (moves) => moves.filter(([, to], i) => to !== status && walks.has(to) && moves.findIndex(([, t]) => t === to) === i);
    // The table's row for a built-in word, each target read through the roles —
    // and named as the type calls it, where the project relabelled it.
    const row = (word) => BUG_TRANSITIONS[word].map(([label, to]) => {
        const target = roleTarget('bugs', type, to);
        const name = humanizeStatus(target, type);
        if (target === to && name === seededStatus('bugs', to)?.label) return [label, to];
        return [label.startsWith('Back to ') ? `Back to ${name}`
            : label.startsWith('Hand to ') ? `Hand to ${name.toLowerCase()}`
            : label.startsWith('Start ') ? `Start ${name.toLowerCase()}` : label, target];
    });
    const me = customStatus('bugs', type, status);
    if (BUG_TRANSITIONS[status] && !me) {
        const table = row(status);
        return once(finished ? table : [...table, ...into(status)]);
    }
    // A custom status that plays a built-in part (start, work, review): that
    // part's row. A finished one keeps the way back and Reopen below.
    const plays = me && !finished && roleOf('bugs', type, status)
        ? Object.keys(BUG_TRANSITIONS).find((word) => roleTarget('bugs', type, word) === status) : null;
    if (plays) return once([...row(plays), ...into(status)]);
    const back = me?.after && BUG_TRANSITIONS[me.after] && me.after !== done && walks.has(me.after) ? me.after : work;
    if (me && finished) {
        return once([[`Back to ${humanizeStatus(back, type)}`, back], ['Reopen', start]]);
    }
    // In a custom status, or one the schema no longer knows: the way back first.
    return once([[`Back to ${humanizeStatus(back, type)}`, back], ['Close', done], ...into(status)]);
}

/** How long before a move a comment of yours still counts as its message. */
export const MESSAGE_WINDOW_MS = 5 * 60 * 1000;

/** Whether moving `from` → `to` needs a message. Only starting work does not:
 *  the move from the type's `start` status to its `work` one (open →
 *  investigation, for a built-in bug type). */
export function needsMessage(from, to, type = 'bug') {
    return !(roleOf('bugs', type, from) === 'start' && roleOf('bugs', type, to) === 'work');
}

/** What the message box asks for, per move — by the part the statuses play in
 *  the type (its roles), so a custom bug type asks the same questions. */
export function messagePrompt(from, to, type = 'bug') {
    const role = (s) => roleOf('bugs', type, s);
    if (role(to) === 'done') return 'Close message: what fixed it, or why it is closed';
    if (role(from) === 'done') return 'Reopen message: what is wrong again';
    if (role(to) === 'review') return 'What changed, and what to test';
    if (role(to) === 'work') return 'What still fails';
    if (role(to) === 'start') return `Why it goes back to ${humanizeStatus(to, type).toLowerCase()}`;
    return 'Message';
}

/**
 * The comment that already is this move's message: the thread's last comment,
 * written by `author`, within the window, and not already some move's message.
 * A date-only header (from before comments carried a time) never counts.
 *
 * @param {{date:string, author:string, note?:string}[]} comments  oldest first
 * @returns {object|null}
 */
export function recentMessage(comments, author, now = Date.now()) {
    const last = Array.isArray(comments) ? comments[comments.length - 1] : null;
    if (!last || last.note) return null;
    if (String(last.author || '').trim().toLowerCase() !== String(author || '').trim().toLowerCase()) return null;
    if (!/T\d{2}:\d{2}/.test(String(last.date || ''))) return null;
    const at = Date.parse(last.date);
    if (Number.isNaN(at)) return null;
    const age = now - at;
    return age >= -60 * 1000 && age <= MESSAGE_WINDOW_MS ? last : null;
}

/**
 * Find out how a move gets its message. Resolves to `null` when the user
 * cancelled, else to the extra fields the status patch carries: `{ comment }`
 * from the dialog, `{ tagRecentComment: true }` when a recent comment is the
 * message, or `{}` when the move needs none. Given `resolution` (the value to
 * offer first), the dialog also asks how the bug ended (STORY-0050), and the
 * answer comes back as `resolution` beside the comment.
 *
 * @param {{bugId:number, from:string, to:string, label:string, title?:string,
 *          author?:string, ask?:Function}} o  `ask` stands in for the dialog in tests
 */
export async function resolveMoveMessage({ bugId, from, to, label, title = '', author = HUMAN_AUTHOR, ask = null, type = 'bug',
                                          required = null, prompt: question = '', comments = null, resolution = null,
                                          resolutionTo = null, rule = null }) {
    // `required` is the configured move's rule (Settings › Workflow); without one,
    // the built-in rule: every move but starting work.
    if (!(required ?? needsMessage(from, to, type))) return {};
    try {
        const thread = comments ?? (await fetchBug(bugId))?.comments;
        if (recentMessage(thread, author)) return { tagRecentComment: true };
    } catch { /* no fresh copy: ask, rather than guess */ }
    const prompt = question || messagePrompt(from, to, type);
    const open = ask || (async (opts) => {
        const { openForm } = await import('@flexdesk/widgets');
        return openForm(opts);
    });
    const result = await open({
        title: `${label} — #${bugId}${title ? ` ${title}` : ''}`,
        // What the status it goes to allows (STORY-0064): `resolutionTo` when
        // a flow, not the move's row, says where that is.
        // What the status asks for (Settings › Record types › Status rules), then the message.
        fields: [...(resolution ? [resolutionField('bugs', type, resolutionTo || to)] : []),
            ...(rule?.fields || []),
            { name: 'message', label: prompt, type: 'textarea', rows: 6, required: true }],
        defaults: { ...(rule?.defaults || {}), ...(resolution ? { resolution } : {}) },
        submitLabel: label,
    });
    const message = String(result?.message || '').trim();
    if (!message) return null;
    return {
        comment: message,
        ...(resolution && result?.resolution ? { resolution: result.resolution } : {}),
        ...(rule ? { rule: result } : {}),
    };
}

/**
 * Move a bug from wherever it is, with its message: the right-click menu's
 * path. Returns the saved bug, or null when the user cancelled. A move whose
 * flow converted the bug and deleted it (STORY-0077) saved all the same, but
 * there is no bug left to return: `{id, deleted: true}` says so.
 */
export async function moveBug({ bugId, from, to, label, title = '', author = HUMAN_AUTHOR, ask = null }) {
    const bug = await fetchBug(bugId).catch(() => null);
    const type = bug?.type || 'bug';
    const move = bugMovesFor(from, type).find((m) => m.to === to && m.label === label)
        || bugMovesFor(from, type).find((m) => m.to === to)
        || { to, label, message: needsMessage(from, to, type), flow: null };
    const patch = await planBugMove({ bugId, bug: bug || { id: bugId, status: from, comments: [] }, move, from, title, author, ask });
    if (!patch) return null;
    const saved = await patchBug(bugId, patch, author);
    return saved || (patch.convert ? { id: bugId, deleted: true } : saved);
}

/**
 * The moves a bug is offered: the project's table (Settings › Workflow) when it
 * has one, else the built-in moves, custom statuses included. One list for the
 * Action buttons and the right-click menu.
 */
export const bugMovesFor = (status, type = 'bug') => movesFor('bugs', type, status, bugMoves(status, type));

/**
 * What a move saves: its status, its message and what its flow collected — one
 * patch, or null when anything was cancelled (workflow.js's planMove).
 */
export async function planBugMove({ bugId, bug, move, from, title = '', author = HUMAN_AUTHOR, ask = null }) {
    const open = ask || (async (opts) => {
        const { openForm } = await import('@flexdesk/widgets');
        return openForm(opts);
    });
    return planMove({
        store: 'bugs', record: bug, move, ask: open,
        askMessage: (prompt, offer = {}, { to = null } = {}) => resolveMoveMessage({
            bugId, from, to: move.to || from, label: move.label, title, author, ask: open, type: bug?.type || 'bug',
            required: true, prompt, comments: bug?.comments || null, resolution: offer.resolution || null, resolutionTo: to,
            rule: offer.rule || null,
        }),
    });
}
