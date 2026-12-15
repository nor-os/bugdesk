/**
 * search_results.js — the page Enter opens in the top bar's search: every match
 * of the query, as a table.
 *
 * The dropdown under the field shows the best few; this is "all of them". Same
 * search as the dropdown (`GET /api/search`, plus the tracker's on a project
 * page that shows it), asked for up to MAX_ROWS, so a row says what the dropdown
 * row said — where it matched, and the snippet — but it can be sorted, paged,
 * copied and exported like any other list. A row opens its record the way a
 * row of the queue does: Enter or a click in a tab, Ctrl/⌘ for the other ways
 * (bd_table.js).
 *
 * The query is the page's prop, so a saved layout reopens the same search, and
 * the page asks again each time it is built: results are never stale.
 */

import { mountTileBreadcrumb } from '@flexdesk/wm';
import { taxonomy, MERGED_TRACKER } from './kind_taxonomy.js';
import { highlight, hitStatus, hitType, resultTarget, WHERE_LABEL } from './command_palette.js';
import { createTable } from '../ticketdesk/bd_table.js';
import { openRecordAs } from '../ticketdesk/record_dnd.js';

export const SEARCH_KIND = 'search-results';
const MAX_ROWS = 1000;   // the server's cap

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

async function ask(api, q) {
    const res = await fetch(`${api}/search?q=${encodeURIComponent(q)}&limit=${MAX_ROWS}`,
        { headers: { accept: 'application/json' } });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(j?.error || `HTTP ${res.status}`);
    return j;
}

const storeLabel = (r) => (r.tracker ? 'Tracker' : r.store === 'backlog' ? 'Backlog' : 'Bugs');
const keyOf = (r) => `${storeLabel(r)}|${r.ref}`;

/**
 * One hit as the table's row. A type of the project's own (`custom`) and a
 * status of the project's own (`customStatus`) read as the bridge's
 * record-type table calls them (`typeLabel`, `statusLabel`, STORY-0068):
 * "Question" and "Answering". A built-in type and a built-in status keep the
 * raw names they always showed ("task", "in-progress"), so an unconfigured
 * project's results — and their CSV — read exactly as before; a bridge that
 * sends no labels leaves the raw names too. A built-in type or status the
 * project relabelled (STORY-0073) reads by its label, as every list shows it.
 */
export const searchRow = (r) => [r.ref, storeLabel(r), hitType(r), r.title, hitStatus(r),
    r.assignee || '', WHERE_LABEL[r.where] || r.where || '', r.snippet || '', r.updated || ''];

export function createSearchResultsContent({ eventBus } = {}) {
    return {
        [SEARCH_KIND]: (hostEl, props, ctx) => {
            const q = String(props?.q || '').trim();
            hostEl.classList.add('twm-page-shell', 'td-shell');
            hostEl.innerHTML = '';
            const crumbSlot = document.createElement('div');
            crumbSlot.className = 'twm-page-shell__breadcrumb';
            const content = document.createElement('div');
            content.className = 'twm-page-shell__content';
            content.tabIndex = -1;
            hostEl.append(crumbSlot, content);
            let crumb = null;
            try {
                crumb = mountTileBreadcrumb(SEARCH_KIND, props, { taxonomy, ...ctx, eventBus });
                crumbSlot.appendChild(crumb.el);
            } catch (err) { console.warn('[bugdesk] breadcrumb failed', err); }

            content.innerHTML = `<section class="td-group">
                <div class="td-group__title" data-role="title">Searching “${esc(q)}”…</div>
                <div class="td-tablehost"></div></section>`;
            const title = content.querySelector('[data-role="title"]');
            const tableHost = content.querySelector('.td-tablehost');
            let table = null;
            let gone = false;

            (async () => {
                try {
                    const [j, t] = await Promise.all([
                        ask('api', q),
                        MERGED_TRACKER ? ask('/t/api', q).catch(() => null) : null,
                    ]);
                    if (gone) return;
                    const hits = [...(j.results || []), ...(t?.results || []).map((r) => ({ ...r, tracker: true }))];
                    const total = (j.count || 0) + (t?.count || 0);
                    const byKey = new Map(hits.map((r) => [keyOf(r), r]));
                    title.innerHTML = `${total} match${total === 1 ? '' : 'es'} for “${esc(q)}”${
                        total > hits.length ? ` <span class="td-dim">· showing the best ${hits.length}</span>` : ''}`;
                    table = createTable(tableHost, {
                        host: ctx?.host,
                        exportFilename: 'search-results.csv',
                        headers: ['Ref', 'Store', 'Type', 'Title', 'Status', 'Assignee', 'Matched in', 'Match', 'Updated'],
                        rows: hits.map(searchRow),
                        seedColWidths: { 0: 90, 1: 70, 2: 60, 3: 340, 4: 90, 5: 100, 6: 90, 7: 460, 8: 150 },
                        pagination: true, sortable: true, copyable: true, mode: 'compact',
                        emptyMessage: `Nothing matches “${q}”.`,
                        rowKey: (row) => `${row[1]}|${row[0]}`,
                        renderCell: (td, value, col) => {
                            if (col === 0) { td.innerHTML = `<span class="td-mono td-link">${esc(value)}</span>`; return true; }
                            if (col === 1) { td.innerHTML = `<span class="td-chip">${esc(value)}</span>`; return true; }
                            if (col === 7) { td.innerHTML = `<span class="bd-search-snippet">${highlight(value, q)}</span>`; return true; }
                            return false;
                        },
                        onRowOpen: (_i, row, how) => {
                            const r = byKey.get(`${row[1]}|${row[0]}`);
                            if (!r) return;
                            const { kind, props: p } = resultTarget(r);
                            openRecordAs(ctx.wm, ctx, kind, p, how);
                        },
                    });
                    table.render();
                    table.focus?.();
                } catch (err) {
                    if (!gone) title.textContent = `Search failed: ${err?.message || err}`;
                }
            })();

            return {
                title: `Search: ${q}`,
                destroy: () => {
                    gone = true;
                    try { table?.dispose?.(); } catch { /* gone */ }
                    try { crumb?.destroy?.(); } catch { /* gone */ }
                },
            };
        },
    };
}
