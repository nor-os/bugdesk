/**
 * ticketdesk/retype.js — where a record lands when it changes type (STORY-0071).
 *
 * A record that becomes another type keeps its status when the new type has it.
 * When it does not, the status goes where it MEANS the same: the status that
 * plays the same part in the new type (its role — a Question `answering`, which
 * is `work`, becomes an `in-progress` story), else down the built-in order (a
 * story in review becomes an in-progress task, as a retype always did), else a
 * finished or waiting status to the new type's first of the same category.
 * The bridge does exactly that on its own (`RecordTypes.MapStatus`), and
 * schema.js `mapStatus` says beforehand what it will do.
 *
 * ONLY WHEN NOTHING MATCHES DOES THE PAGE ASK. An active status with no role —
 * a Question's `pondering` — has nowhere obvious to go in a story, and the
 * bridge would send it to the start. That is a guess, so the user is asked
 * where it goes, the guess preselected, and the answer travels with the save as
 * `statusMap: { pondering: 'refined' }`. An unconfigured project never gets the
 * question: every built-in status finds its place by role or by order. The same
 * question is asked by a retype on either record page and by a convert into the
 * other store, which maps the status the same way when a type of the project's
 * own is on either side of it.
 *
 * Nothing here drops a field value. A retype writes the fields the new type has
 * and leaves every other value in the file, where the record page shows it as
 * "not in the schema" and a retype back finds it again.
 */

import { mapStatus, statusesOf, statusNeedsChoice, typeInfo } from './schema.js';

const labelOf = (store, type) => typeInfo(store, type)?.label || type || 'record';
const statusLabel = (store, type, status) =>
    statusesOf(store, type).find((x) => x.name === status)?.label || status;
const article = (word) => (/^[aeiou]/i.test(word) ? 'an' : 'a');

/**
 * The question, as an `openForm` description — kept apart so a test reads what
 * the user would be asked without a dialog.
 */
export function statusChoiceForm({ fromStore, fromType, status, toStore = fromStore, toType, what = '' }) {
    const from = labelOf(fromStore, fromType);
    const to = labelOf(toStore, toType);
    const guess = mapStatus(fromStore, fromType, status, toStore, toType).status;
    return {
        title: `${what || 'It'} as ${article(to)} ${to}: which status?`,
        fields: [
            { section: `As ${article(from)} ${from} it is “${statusLabel(fromStore, fromType, status)}”, and nothing in ${
                article(to)} ${to} plays that part. Choose the status it takes.` },
            { name: 'status', label: 'Status', type: 'select', required: true,
              options: statusesOf(toStore, toType).map((x) => ({ value: x.name, label: x.label || x.name })) },
        ],
        defaults: { status: guess },
        submitLabel: 'Continue',
    };
}

/**
 * Where the record goes, asking only when the rule has nothing to go on.
 * Resolves `{ status, statusMap }` — `statusMap` is what to send with the save,
 * `{}` when nothing was asked (the bridge maps the status itself) — or null when
 * the user cancelled, which cancels the save.
 *
 * @param {object} o
 * @param {'bugs'|'backlog'} o.fromStore
 * @param {string} o.fromType   the type the record has now
 * @param {string} o.status     the status it stands in
 * @param {'bugs'|'backlog'} [o.toStore]  the store it will be in (its own, for a retype)
 * @param {string} o.toType     the type it is becoming
 * @param {string} [o.what]     how the dialog names the record (`Q-0002`)
 * @param {Function} [o.ask]    the dialog; `openForm` by default (a test passes its own)
 */
export async function landingStatus({ fromStore, fromType, status, toStore = fromStore, toType, what = '', ask = null }) {
    if (!statusNeedsChoice(fromStore, fromType, status, toStore, toType)) {
        return { status: mapStatus(fromStore, fromType, status, toStore, toType).status, statusMap: {} };
    }
    const open = ask || (await import('@flexdesk/widgets')).openForm;
    const answer = await open(statusChoiceForm({ fromStore, fromType, status, toStore, toType, what }));
    if (!answer?.status) return null;
    return { status: answer.status, statusMap: { [status]: answer.status } };
}
