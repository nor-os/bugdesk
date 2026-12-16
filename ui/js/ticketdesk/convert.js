/**
 * ticketdesk/convert.js — a record becomes a new record of another type.
 *
 * A bug that turns out to be feature work becomes a story, a story that turns
 * out to be a defect a bug, a Question that was settled a Decision (STORY-0077):
 * any type the project offers, in either store. The bridge does it as one act
 * (POST /api/convert): the new record is written first with the title,
 * description, reporter, comments and history, and a comment listing every
 * value it has no field for; only then is the original dealt with, as the
 * dialog says — kept and moved to a status (the type's dropped one, or done
 * where it has none: a bug is closed, an item dropped, as a convert always
 * did), deleted (to the trash), or left as it is — and, when asked, the new
 * record is linked to it. Cancelling the dialog creates nothing.
 *
 * A flow's "Convert to another type" step (./workflow.js) offers the same
 * choices, and is saved with the rest of its action instead.
 *
 * When a type of the project's own is on either side, the new record's status
 * is mapped the way a retype maps it (./retype.js): a Question being answered
 * becomes a bug under investigation. Where that finds no match, the user is
 * asked, as a retype asks. Between the built-in types it starts where its type
 * starts. Every value the new record has no field for is listed in its
 * conversion comment, and a kept original keeps all of its own, so nothing is
 * lost from either file.
 *
 * Both record pages show where a converted record went, and where a new one came
 * from (`convertedTo` / `convertedFrom`), as a banner with a link.
 */

import { IS_TRACKER_COPY, apiUrl } from './instance.js';
import { esc } from './data.js';
import { defaultType, isCustomType, offeredTypes, putDownStatus, resolutionsFor, statusesOf } from './schema.js';
import { landingStatus } from './retype.js';
import { LINK_VERBS, convertResolution, convertStores, convertTargets, parseInto } from './workflow.js';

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

/** Is there a type to convert a record of `type` into? Not where the only
 *  store's only type is its own (a tracker, or a one-store deployment): the
 *  page does not offer Convert… to open on an empty choice. */
export const canConvert = (store, type) => {
    const own = `${store}:${type || defaultType(store)}`;
    return convertTargets().some(([v]) => v !== own);
};

/** The other store, where a convert went before it could go anywhere. */
const otherStore = (store) => (store === 'bugs' ? 'backlog' : 'bugs');

/**
 * The Convert dialog, as an `openForm` description — kept apart so a test reads
 * what the user is asked without a dialog. It opens on the other store's
 * default type (when this deployment has the other store), the original kept
 * and put down — closed or dropped as a duplicate where the status allows it,
 * as a convert always did — and linked: the new record "relates to" it. A
 * convert used to write `duplicates <new>` on the original; the link now goes
 * from the new record, as the flow's step writes it, so an original put down
 * as a duplicate is never left with nothing linking the two.
 */
export function convertForm({ from, store, fromType = '', title = '', severity = '' }) {
    const own = fromType || defaultType(store);
    const into = convertTargets().filter(([v]) => v !== `${store}:${own}`).map(([value, label]) => ({ value, label }));
    const other = otherStore(store);
    const first = convertStores().includes(other) && into.some((o) => o.value === `${other}:${defaultType(other)}`)
        ? `${other}:${defaultType(other)}` : into[0]?.value || '';
    const down = putDownStatus(store, own);
    const moves = statusesOf(store, own).map((s) => ({ value: `move:${s.name}`, label: `Keep it, and move it to ${s.label || s.name}` }));
    const resolutionOptions = (how) => (String(how).startsWith('move:')
        ? resolutionsFor(store, own, how.slice(5)).map((r) => ({ value: r.name, label: r.label })) : []);
    return {
        title: `Convert ${from}${title ? ` ${title}` : ''}`,
        fields: [
            { name: 'type', label: 'Into', type: 'select', required: true, options: into },
            { name: 'severity', label: 'Severity', type: 'select', required: true, options: ['crash', 'high', 'medium', 'low'] },
            { name: 'original', label: 'The original', type: 'select', required: true,
              options: [...moves, { value: 'delete', label: 'Delete it (it goes to the trash)' }, { value: 'keep', label: 'Leave it as it is' }] },
            { name: 'resolution', label: 'How it ended', type: 'select', required: true, options: resolutionOptions(`move:${down}`) },
            { name: 'link', label: 'Link the two', type: 'select',
              options: [{ value: '', label: 'No link' }, ...LINK_VERBS.map(([value, label]) => ({ value, label: `The new record ${label} the original` }))] },
        ],
        defaults: { type: first, severity: ['crash', 'high', 'medium', 'low'].includes(severity) ? severity : 'medium',
                    original: `move:${down}`, resolution: convertResolution(store, own, down), link: 'relates-to' },
        // Severity only for a bug; how it ended only where the status asks; no
        // link to an original that is deleted.
        onFieldChange: (name, _value, f) => {
            if (name == null || name === 'type') f.setVisible('severity', String(f.get('type')).startsWith('bugs:'));
            if (name == null || name === 'original') {
                const how = String(f.get('original') || '');
                const options = resolutionOptions(how);
                if (name === 'original') {
                    f.setOptions('resolution', options);
                    if (options.length) f.set('resolution', convertResolution(store, own, how.slice(5)));
                }
                f.setVisible('resolution', options.length > 0);
                f.setVisible('link', how !== 'delete');
            }
        },
        submitLabel: 'Convert',
    };
}

/**
 * Ask, then convert. Resolves `{store, id, ref, type, title, deleted}` of the
 * new record (`deleted` when the original went to the trash), or null when
 * cancelled.
 *
 * @param {object} o
 * @param {string} o.from      the original's reference (`BUG-0042`, `STORY-0007`)
 * @param {'bugs'|'backlog'} o.store   the ORIGINAL's store
 * @param {string} [o.title]
 * @param {string} [o.actor]
 * @param {string} [o.fromType]   the original's type, and
 * @param {string} [o.status]     its status: what a type of the project's own maps
 * @param {string} [o.severity]   a bug's severity, which another bug keeps
 * @param {Function} [o.ask]      the dialogs; `openForm` by default (a test passes its own)
 */
export async function convertRecord({ from, store, title = '', actor = '', fromType = '', status = '', severity = '', ask = null }) {
    const openForm = ask || (await import('@flexdesk/widgets')).openForm;
    const answer = await openForm(convertForm({ from, store, fromType, title, severity }));
    if (!answer) return null;
    // `store:type`; a bare type is the other store's, as it always was.
    const into = parseInto(answer.type) || { store: otherStore(store), type: String(answer.type || '') };
    const own = fromType || defaultType(store);
    // Built-in to built-in, the new record starts at its type's start, as it
    // always has; with a type of the project's own on either side, the bridge
    // maps the status, and asks nothing unless nothing matches.
    let statusMap = {};
    if (fromType && status && (isCustomType(store, fromType) || isCustomType(into.store, into.type))) {
        const landing = await landingStatus({ fromStore: store, fromType, status, toStore: into.store, toType: into.type, what: from, ask });
        if (!landing) return null;
        statusMap = landing.statusMap;
    }
    // What happens to the original: unanswered, what a convert always did — put down.
    const how = String(answer.original || `move:${putDownStatus(store, own)}`);
    const original = how.startsWith('move:') ? { original: 'status', status: how.slice(5),
        resolution: convertResolution(store, own, how.slice(5), answer.resolution) } : { original: how };
    if (!original.resolution) delete original.resolution;
    const link = original.original !== 'delete' && answer.link ? { link: answer.link } : {};
    const res = await fetch(apiUrl('/convert'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ from, store: into.store, type: into.type, severity: into.store === 'bugs' ? answer.severity || '' : '', actor,
            ...original, ...link, ...(Object.keys(statusMap).length ? { statusMap } : {}) }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(j?.error || `conversion failed (${res.status})`);
    return { ...j.created, deleted: !!j.deleted };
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
