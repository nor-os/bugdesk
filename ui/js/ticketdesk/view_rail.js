/**
 * ticketdesk/view_rail.js — the views part of the Bugs and the Backlog rail:
 * three sections over one row template each rail draws itself.
 *
 *   "Views"           the builtins, in store order (that IS the rail order).
 *                     Not editable, not deletable: a builtin is duplicated into
 *                     a view of your own, or copied into the project's.
 *   "Project views"   `views` in the committed project.json, seen by everyone on
 *                     the repo (./filter_store.js).
 *   "Personal views"  your own, kept with your profile and never committed.
 *
 * The same three places the dashboards have (builtin home, project, personal),
 * and the same move between the last two: a view is COPIED to the other place,
 * never moved, so a project view somebody relies on is never taken from them by
 * one person keeping a copy.
 *
 * Each rail keeps its own row (its badges differ) and its own event wiring; the
 * headings, the empty and "New" rows, the commands and the context menu are
 * here, so the two rails cannot drift apart.
 */

import { openConfirm } from '@flexdesk/widgets';
import { projectBroken } from './filter_store.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const icon = (name) => `<span class="material-symbols-outlined">${esc(name)}</span>`;

export const PLACE = {
    project: {
        heading: 'Project views', noun: 'project view', newLabel: 'New project view', copyTo: 'personal',
        copyLabel: 'Copy to personal views', copyIcon: 'person_add',
        tip: 'Shared: in project.json, committed, seen by everyone on the repo',
        empty: 'No project views yet', emptyTip: 'Shared with everyone on the repo once committed.',
    },
    personal: {
        heading: 'Personal views', noun: 'personal view', newLabel: 'New personal view', copyTo: 'project',
        copyLabel: 'Copy to project views', copyIcon: 'group_add',
        tip: 'Personal: only you see it; kept with your profile and never committed',
        empty: 'No personal views yet', emptyTip: 'Only you see these; they are never committed.',
    },
};

/** Where a saved view is kept; a builtin has no place. */
export const placeOf = (f) => (f?.builtin ? null : (f?.place === 'project' ? 'project' : 'personal'));

/** The `data-*` a row carries, so a command knows what it is acting on. */
export const rowData = (f) => {
    const place = placeOf(f);
    return `data-filter="${esc(place ? f.id : f.key)}" data-custom="${place ? '1' : ''}" data-place="${place || ''}"`;
};

/** A row's tooltip: what it selects, and where it is kept. */
export const rowTip = (f, describe) => {
    const place = placeOf(f);
    return `${describe}${place ? `\n${PLACE[place].tip}` : ''}`;
};

/** A row's hover buttons. `navAction(act, glyph, label, danger)` is the rail's. */
export function rowActions(f, navAction) {
    const place = placeOf(f);
    if (!place) {
        return navAction('duplicate', 'content_copy', `Duplicate ${f.label} as a personal view`)
            + navAction('copydef', 'notes', `Copy the definition of ${f.label}`);
    }
    const p = PLACE[place];
    const writable = place !== 'project' || !projectBroken();
    return (writable ? navAction('edit', 'edit', `Edit ${p.noun} ${f.label}`) : '')
        + navAction('duplicate', 'content_copy', `Duplicate ${f.label}`)
        + navAction(`copy-${p.copyTo}`, p.copyIcon, `${p.copyLabel}: ${f.label}`)
        + navAction('copydef', 'notes', `Copy the definition of ${f.label}`)
        + (writable ? navAction('delete', 'delete', `Delete ${p.noun} ${f.label}`, true) : '');
}

/** The right-click menu of a row. */
export function menuItems(f) {
    const place = placeOf(f);
    if (!place) {
        return [
            { label: 'Open', icon: 'open_in_new', action: 'open' },
            { label: 'Duplicate as a personal view', icon: 'content_copy', action: 'duplicate' },
            { label: 'Copy to project views', icon: 'group_add', action: 'copy-project', disabled: !!projectBroken() },
            { label: 'Copy definition', icon: 'notes', action: 'copydef' },
        ];
    }
    const p = PLACE[place];
    const writable = place !== 'project' || !projectBroken();
    return [
        { label: 'Open', icon: 'open_in_new', action: 'open' },
        ...(writable ? [{ label: 'Edit view…', icon: 'edit', action: 'edit' }] : []),
        { label: 'Duplicate', icon: 'content_copy', action: 'duplicate' },
        { label: p.copyLabel, icon: p.copyIcon, action: `copy-${p.copyTo}`, disabled: p.copyTo === 'project' && !!projectBroken() },
        { label: 'Copy definition', icon: 'notes', action: 'copydef' },
        ...(writable ? [{ separator: true }, { label: 'Delete view', icon: 'delete', action: 'delete', danger: true }] : []),
    ];
}

/**
 * The three sections. `builtins` and `saved(place)` are the views; `row(f)` is
 * the rail's own row for one of them.
 */
export function sectionsHtml({ builtins, saved, row }) {
    const broken = projectBroken();
    const group = (place) => {
        const p = PLACE[place];
        const list = saved(place);
        const banner = place === 'project' && broken
            ? `<div class="td-nav__item bd-dash-nav__banner">${icon('warning')}<span>Project views cannot be read: ${esc(broken)}. Nothing is saved to them until project.json is fixed.</span></div>`
            : '';
        const empty = banner ? '' : `<div class="td-nav__item" title="${esc(p.emptyTip)}"><span class="td-dim">${esc(p.empty)}</span></div>`;
        const add = place === 'project' && broken ? '' : `
            <div class="td-nav__item" data-new="${place}" role="button" tabindex="0" title="${esc(p.tip)}">
                ${icon('add')}<span class="td-dim">${esc(p.newLabel)}</span>
            </div>`;
        return `
            <div class="td-nav__section">${esc(p.heading)}</div>
            ${banner}
            ${list.length ? list.map(row).join('') : empty}
            ${add}`;
    };
    return `
            <div class="td-nav__section">Views</div>
            ${builtins.map(row).join('')}
            ${group('project')}
            ${group('personal')}`;
}

/** Ask before deleting `f`; a project view is gone for everyone once committed. */
export function confirmDelete(f) {
    const project = placeOf(f) === 'project';
    return openConfirm({
        title: 'Delete view',
        message: project
            ? `Delete the project view "${f.label}" for everyone on this project?\n\nThe change is in project.json until you commit it.`
            : `Delete your personal view "${f.label}"?`,
        confirmLabel: 'Delete', danger: true, icon: 'delete',
    });
}

/** Copy `f` to `place` with the rail's `copyFilter`, and say how it went. */
export async function copyTo(f, place, { copyFilter, statusLine }) {
    try {
        const saved = await copyFilter(f.key || f.id, place);
        if (saved) statusLine(`Copied "${f.label}" to the ${PLACE[place].heading.toLowerCase()} as "${saved.label}"${place === 'project' ? ' — commit project.json to share it' : ''}.`);
        return saved;
    } catch (err) {
        statusLine(`Not copied: ${err?.message || err}`);
        return undefined;
    }
}
