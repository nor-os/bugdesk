/**
 * ticketdesk/convert.js — a bug becomes a backlog item, or an item a bug.
 *
 * A bug that turns out to be feature work, or a story that turns out to be a
 * defect, moves to the store it belongs in. The bridge does it as one act
 * (POST /api/convert): the new record is written first with the title,
 * description, reporter, comments and history, and a comment listing every
 * value the other store has no field for; only then is the original closed (a
 * bug) or dropped (an item), linked `duplicates <new>` and marked with where it
 * went. Cancelling the dialog creates nothing.
 *
 * The types offered are every type the other store offers — a Question, an
 * Incident, whatever the project made (STORY-0071) — and the new record starts
 * where its type starts, as it always did. When a type of the project's own is
 * on either side, its status is mapped instead, the way a retype maps it
 * (./retype.js): a Question being answered becomes a bug under investigation.
 * Where that finds no match, the user is asked, as a retype asks. Every value
 * the new record has no field for is listed in its conversion comment, and the
 * original keeps all of its own, so nothing is lost from either file.
 *
 * Both record pages show where a converted record went, and where a new one came
 * from (`convertedTo` / `convertedFrom`), as a banner with a link.
 */

import { IS_TRACKER_COPY, apiUrl } from './instance.js';
import { esc } from './data.js';
import { defaultType, isCustomType, offeredTypes } from './schema.js';
import { landingStatus } from './retype.js';

const icon = (name) => `<span class="material-symbols-outlined">${name}</span>`;
/** A record link the app's one delegated handler opens (ref_autolink.js). */
const refLink = (ref) => `<a href="#" class="td-reflink td-mono" data-ref="${esc(ref)}"${
    IS_TRACKER_COPY ? ' data-copy="tracker"' : ''}>${esc(ref)}</a>`;

/**
 * The types a converted record may take in the OTHER store: the ones the
 * record-type table offers there (./schema.js) — never the tracker-only
 * `project`, which a page with a bug store does not file — with the default
 * first, so the select opens on it.
 */
export const typesFor = (store) => {
    const list = offeredTypes(store).map((t) => ({ value: t.name, label: t.label }));
    const first = list.filter((t) => t.value === defaultType(store));
    return [...first, ...list.filter((t) => t.value !== defaultType(store))];
};

/**
 * Ask, then convert. Resolves `{store, id, ref, type, title}` of the new record,
 * or null when cancelled.
 *
 * @param {object} o
 * @param {string} o.from      the original's reference (`BUG-0042`, `STORY-0007`)
 * @param {'bugs'|'backlog'} o.store   the ORIGINAL's store
 * @param {string} [o.title]
 * @param {string} [o.actor]
 * @param {string} [o.fromType]   the original's type, and
 * @param {string} [o.status]     its status: what a type of the project's own maps
 * @param {Function} [o.ask]      the dialogs; `openForm` by default (a test passes its own)
 */
export async function convertRecord({ from, store, title = '', actor = '', fromType = '', status = '', ask = null }) {
    const openForm = ask || (await import('@flexdesk/widgets')).openForm;
    const toBacklog = store === 'bugs';
    const toStore = toBacklog ? 'backlog' : 'bugs';
    const answer = await openForm({
        title: `${toBacklog ? 'Convert to a backlog item' : 'Convert to a bug'} — ${from}${title ? ` ${title}` : ''}`,
        fields: [
            { name: 'type', label: toBacklog ? 'Item type' : 'Bug type', type: 'select', required: true,
              options: typesFor(toBacklog ? 'backlog' : 'bugs') },
            ...(toBacklog ? [] : [{ name: 'severity', label: 'Severity', type: 'select', required: true,
                options: ['crash', 'high', 'medium', 'low'] }]),
        ],
        defaults: { type: defaultType(toBacklog ? 'backlog' : 'bugs'), severity: 'medium' },
        submitLabel: 'Convert',
    });
    if (!answer) return null;
    // Built-in to built-in, the new record starts at its type's start, as it
    // always has; with a type of the project's own on either side, the bridge
    // maps the status, and asks nothing unless nothing matches.
    let statusMap = {};
    if (fromType && status && (isCustomType(store, fromType) || isCustomType(toStore, answer.type))) {
        const landing = await landingStatus({ fromStore: store, fromType, status, toStore, toType: answer.type, what: from, ask });
        if (!landing) return null;
        statusMap = landing.statusMap;
    }
    const res = await fetch(apiUrl('/convert'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ from, type: answer.type, severity: answer.severity || '', actor,
            ...(Object.keys(statusMap).length ? { statusMap } : {}) }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(j?.error || `conversion failed (${res.status})`);
    return j.created;
}

/** The banner a converted record shows — where it went, or where it came from. */
export function convertedBanner(record) {
    const to = String(record?.convertedTo || '').trim();
    const from = String(record?.convertedFrom || '').trim();
    if (to) {
        return `<div class="td-banner td-banner--converted">${icon('swap_horiz')}
            <b>Converted to ${refLink(to)}</b>
            — carry on there. This record stays for its links.</div>`;
    }
    if (from) {
        return `<div class="td-banner td-banner--converted td-banner--quiet">${icon('swap_horiz')}
            Converted from ${refLink(from)}.</div>`;
    }
    return '';
}
