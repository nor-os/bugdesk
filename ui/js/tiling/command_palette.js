/**
 * command_palette.js — the GLOBAL FULLTEXT SEARCH in the top bar. Ctrl+K puts the
 * caret in its field; the results hang from it as a dropdown.
 *
 *   [ (search)  Search <project>...      Ctrl+K ]      <- the top bar's field
 *   +------------------------------------------------------+
 *   | BUG-0042   Importer times out on large files          |
 *   |   comment  ...the timeout only bites over 50MB...     |
 *   | TASK-0031  wire the OIDC client                       |
 *   +------------------------------------------------------+
 *   | 12 matches        Up/Down navigate  Enter  Esc        |
 *   +------------------------------------------------------+
 *
 * WHAT THIS REPLACED. The palette was an entity picker inherited from the
 * application BugDesk was built out of. It searched the LABELS of things the
 * bridge could list, which here meant bug titles and nothing else — no backlog,
 * no descriptions, no comments. So it could not find either of the two things
 * people actually search for: a phrase somebody wrote in a thread, and anything
 * at all in the second store. A search box that cannot find what you remember is
 * worse than no search box, because you try it first.
 *
 * The matching happens on the BRIDGE (`GET /api/search`), not here, because the
 * browser does not have the bodies: the list endpoints return summaries, so a
 * client-side search can only ever match the columns. See Program.cs for the
 * ranking and the snippet extraction.
 *
 * The snippet is the point of a result row. Three bugs about "the importer" look
 * identical in a list of titles; the one you want is the one whose comment
 * mentions the timeout, and the row says so.
 */

import { taxonomy, MERGED_TRACKER } from './kind_taxonomy.js';

const ROOT_ID = 'twm-cmdpal';

/** How long to wait after a keystroke before asking the bridge. Long enough
 *  that typing a word is one request, short enough to feel like none. */
const DEBOUNCE_MS = 140;

export function createCommandPalette({ wm } = {}) {
    let field = null;       // the top-bar search field the results hang from
    let input = null;       // the text input in it
    let drop = null;        // the results dropdown, while it is open
    let rows = [];          // what is on screen right now
    let active = 0;
    let moved = false;      // has an arrow key picked a row? Enter means "that one" only then
    let seq = 0;            // request ordinal, so a slow reply cannot win
    let timer = null;

    const isOpen = () => !!drop;

    /** Hang the dropdown from the field: its left edge, below it, wide enough
     *  to read a snippet, never wider than the window. */
    const place = () => {
        if (!drop || !field) return;
        const r = field.getBoundingClientRect();
        const width = Math.min(Math.max(r.width, 560), window.innerWidth - 16);
        drop.style.width = `${width}px`;
        drop.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - width / 2, window.innerWidth - width - 8))}px`;
        drop.style.top = `${r.bottom + 2}px`;
        drop.style.maxHeight = `${Math.max(160, window.innerHeight - r.bottom - 40)}px`;
    };

    const onDocumentDown = (e) => {
        if (drop?.contains(e.target) || field?.contains(e.target)) return;
        close();
    };

    /** Close the results. The text stays where it is typed, so a click away and
     *  back finds it again; Esc, or picking a result, is what clears it. */
    const close = () => {
        if (!drop) return;
        clearTimeout(timer);
        drop.remove();
        drop = null;
        rows = [];
        field?.classList.remove('twm-wspicker-field--open');
        document.removeEventListener('mousedown', onDocumentDown, true);
        window.removeEventListener('resize', place);
    };

    const showDrop = () => {
        if (drop) return;
        drop = document.createElement('div');
        drop.id = ROOT_ID;
        drop.className = 'twm-cmdpal twm-cmdpal--drop';
        drop.innerHTML = _markup();
        drop.addEventListener('click', (e) => {
            const row = e.target.closest('[data-idx]');
            if (row) commit(Number(row.dataset.idx));
        });
        document.body.appendChild(drop);
        field?.classList.add('twm-wspicker-field--open');
        document.addEventListener('mousedown', onDocumentDown, true);
        window.addEventListener('resize', place);
        place();
        const q = input.value.trim();
        if (q) run(q); else setRows([], '');
    };

    /** Ctrl+K and the field's own focus: put the caret in the search box. */
    const open = () => {
        if (!input) return;
        input.focus();
        input.select();
        showDrop();
    };

    // Ctrl+K again, with the caret already there, leaves the search alone: it
    // is a way IN, and a toggle would make a double press a way out.
    const toggle = open;

    /** Esc: close the results, and give the keyboard back to the page. */
    const dismiss = () => {
        close();
        if (input) { input.value = ''; input.blur(); }
    };

    /** The search field in the top bar. */
    const attach = (fieldEl, inputEl) => {
        field = fieldEl;
        input = inputEl;
        input.addEventListener('focus', showDrop);
        input.addEventListener('input', () => { showDrop(); schedule(input.value); });
        input.addEventListener('keydown', onKey);
        // The field is wider than the input; a click anywhere in it is a click in it.
        field.addEventListener('mousedown', (e) => {
            if (e.target !== input) { e.preventDefault(); input.focus(); }
        });
    };

/* ── searching ───────────────────────────────────────────────── */

    const schedule = (q) => {
        clearTimeout(timer);
        const query = q.trim();
        if (!query) { setRows([], ''); return; }
        timer = setTimeout(() => run(query), DEBOUNCE_MS);
    };

    const run = async (query) => {
        // Every reply carries the ordinal of the request that asked for it, so
        // a slow answer to "im" cannot land on top of a fast answer to
        // "importer" and leave the user reading results for a half-typed word.
        const mine = ++seq;
        setStatus('Searching...');
        // The project's stores, and — on a project page that shows the global
        // tracker — the tracker's tickets too, tagged so a STORY-0002 from each
        // can be told apart. The tracker answering badly never hides the
        // project's results.
        const ask = async (api) => {
            const res = await fetch(`${api}/search?q=${encodeURIComponent(query)}&limit=40`,
                { headers: { accept: 'application/json' } });
            const j = await res.json().catch(() => null);
            if (!res.ok || !j?.ok) throw new Error(j?.error || `HTTP ${res.status}`);
            return j;
        };
        try {
            const [j, t] = await Promise.all([
                ask('api'),
                MERGED_TRACKER ? ask('/t/api').catch(() => null) : null,
            ]);
            if (mine !== seq || !drop) return;
            const tickets = (t?.results || []).map((r) => ({ ...r, tracker: true }));
            setRows([...(j.results || []), ...tickets], query, (j.count || 0) + (t?.count || 0));
        } catch (err) {
            if (mine !== seq || !drop) return;
            setRows([], query);
            setStatus(`Search failed: ${err?.message || err}`);
        }
    };

    /* ── rendering ───────────────────────────────────────────────── */

    const setStatus = (text) => {
        const el = drop?.querySelector('[data-role="status"]');
        if (el) el.textContent = text || '';
    };

    const setRows = (next, query, total = null) => {
        rows = next;
        active = 0;
        moved = false;
        const list = drop?.querySelector('[data-role="list"]');
        if (!list) return;

        if (!rows.length) {
            list.innerHTML = query
                ? `<div class="twm-cmdpal__empty">Nothing matches "${_esc(query)}".</div>`
                : '<div class="twm-cmdpal__empty">Type to search titles, descriptions and comments. Start with # for one record: #42 is bug 42, #STORY-7 that story.</div>';
            setStatus('');
            return;
        }
        list.innerHTML = rows.map((r, i) => _row(r, i, query)).join('');
        const n = total ?? rows.length;
        setStatus(query
            ? `${n} match${n === 1 ? '' : 'es'}${n > rows.length ? ` - showing ${rows.length}` : ''}`
            : '');
        paint();
    };

    const paint = () => {
        const els = drop?.querySelectorAll('[data-idx]') || [];
        els.forEach((el, i) => el.classList.toggle('twm-cmdpal__item--active', moved && i === active));
        if (moved) els[active]?.scrollIntoView({ block: 'nearest' });
    };

    const commit = (idx) => {
        const row = rows[idx];
        if (!row) return;
        dismiss();
        if (row.command) {
            try { row.run(); } catch (err) { console.error('[palette] command failed', err); }
            return;
        }
        const { kind, props } = resultTarget(row);
        wm?.navigate?.(kind, props, { dest: 'main', newTab: true });
    };

    /** Enter with nothing picked: every match, as a page. */
    const showAll = () => {
        const q = input?.value.trim();
        if (!q) return;
        dismiss();
        wm?.navigate?.('search-results', { q, label: `Search: ${q}` }, { dest: 'main', newTab: true });
    };

    const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); dismiss(); return; }
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            active = moved ? Math.min(active + 1, rows.length - 1) : 0;
            moved = rows.length > 0;
            paint();
            return;
        }
        if (e.key === 'ArrowUp') {
            e.preventDefault();
            active = Math.max(active - 1, 0);
            moved = rows.length > 0;
            paint();
            return;
        }
        if (e.key === 'Enter') { e.preventDefault(); if (moved) commit(active); else showAll(); }
    };

    // `close` is what FlexDesk's keymap calls on Esc while `isOpen()`.
    return { open, close: dismiss, toggle, isOpen, attach };
}

/* ── markup ──────────────────────────────────────────────────────── */

function _markup() {
    return `
        <div class="twm-cmdpal__list" data-role="list" role="listbox" aria-label="Search results"></div>
        <div class="twm-cmdpal__footer">
            <span data-role="status"></span>
            <span class="twm-cmdpal__keys">
                <span><kbd>Up</kbd><kbd>Down</kbd> pick one</span>
                <span><kbd>Enter</kbd> all results</span>
                <span><kbd>Esc</kbd> close</span>
            </span>
        </div>`;
}

/** The page and props a search hit opens as. A bug is a `ticket`, a backlog
 *  record an `item`, a tracker ticket a `tracker-item`. */
export function resultTarget(r) {
    const kind = r.tracker ? 'tracker-item' : r.store === 'backlog' ? 'item' : 'ticket';
    const props = r.store === 'backlog'
        ? { id: String(r.id), label: `${r.ref} - ${r.title}` }
        : { id: `#${r.id}`, label: `#${r.id} - ${r.title}` };
    return { kind, props };
}

/**
 * The glyph a hit wears. Tab kinds stay one per store (`ticket`, `item`), so a
 * hit of a BUILT-IN type wears its kind's icon, as it always has; a hit of a
 * type of the project's own (`custom`, said by the bridge with the type's
 * label and icon from its record-type table, STORY-0068) wears the type's own,
 * so a Question found here looks like a Question in the tree.
 */
export function resultIcon(r) {
    if (r?.custom && r.typeIcon) return r.typeIcon;
    const kind = r?.tracker ? 'tracker-item' : r?.store === 'backlog' ? 'item' : 'ticket';
    return taxonomy.meta(kind)?.icon || 'description';
}

/**
 * A hit's status as the palette and the search page show it: the label the
 * bridge's table gives it (`statusLabel`) for a type of the project's own or a
 * status of the project's own (`customStatus`) — "Answering" — and otherwise
 * the raw name every hit has always shown ("in-progress"), so an unconfigured
 * project reads as before. An older bridge sends no labels: the name. A
 * built-in status the project relabelled (`statusRelabelled`, STORY-0073 — a
 * Chore's `investigation` called "Doing") reads by its label too.
 */
export const hitStatus = (r) => ((r?.custom || r?.customStatus || r?.statusRelabelled) && r.statusLabel) || r?.status || '';

/** A hit's type as it is shown: the table's label for a type of the project's
 *  own or a built-in one the project relabelled (`typeRelabelled`, STORY-0073:
 *  Chore called Maintenance), otherwise the raw name it always showed. */
export const hitType = (r) => ((r?.custom || r?.typeRelabelled) && r.typeLabel) || r?.type || '';

/** Where a hit matched, as a word. It is WHY the row is in the list, and
 *  without it two results with similar titles are indistinguishable. */
export const WHERE_LABEL = {
    reference: 'reference',
    title: 'title',
    description: 'description',
    comment: 'comment',
    field: 'details',
};

function _row(r, i, query) {
    if (r.command) {
        return `<div class="twm-cmdpal__item" data-idx="${i}" role="option">
            <span class="material-symbols-outlined twm-cmdpal__icon">${_esc(r.icon)}</span>
            <span class="twm-cmdpal__main">
                <span class="twm-cmdpal__title">${_esc(r.label)}</span>
                <span class="twm-cmdpal__snippet">${_esc(r.hint || '')}</span>
            </span>
        </div>`;
    }
    return `<div class="twm-cmdpal__item" data-idx="${i}" role="option">
        <span class="material-symbols-outlined twm-cmdpal__icon"${(r.custom || r.typeRelabelled) && r.typeLabel ? ` title="${_esc(r.typeLabel)}"` : ''}>${_esc(resultIcon(r))}</span>
        <span class="twm-cmdpal__main">
            <span class="twm-cmdpal__title">
                <span class="twm-cmdpal__ref">${_esc(r.ref)}</span>${_esc(r.title)}
            </span>
            <span class="twm-cmdpal__snippet">
                <span class="twm-cmdpal__where">${_esc(WHERE_LABEL[r.where] || r.where)}</span>
                ${highlight(r.snippet || '', query)}
            </span>
        </span>
        <span class="twm-cmdpal__meta">${r.tracker ? '<span class="twm-cmdpal__tracker">Tracker</span> ' : ''}${_esc(hitStatus(r))}${
            r.assignee ? ` - ${_esc(r.assignee)}` : ''}</span>
    </div>`;
}

/**
 * Mark the search terms inside a snippet.
 *
 * ESCAPE FIRST, then mark. The other order runs an escape over markup we just
 * wrote and turns the `<mark>` into visible text — and a snippet is somebody's
 * comment, so it can contain anything at all. Terms are escaped too, so a query
 * containing `&` or `<` still finds the escaped form in the escaped snippet.
 *
 * The text is carried as SEGMENTS rather than as a string with the tags already
 * in it, because a later term would otherwise match inside an earlier term's
 * mark: searching "port importer" produced
 * `<mark>im<mark>port</mark>er</mark>`. A segment that is already marked is
 * skipped, so no term can be found inside another term's match, and the tags go
 * on once at the end.
 */
export function highlight(text, query) {
    const terms = String(query || '')
        .split(/\s+/)
        .filter(Boolean)
        .map(_esc)
        // Longest first, so "importer" claims the word before "port" can.
        .sort((a, b) => b.length - a.length);

    let segments = [{ text: _esc(text), marked: false }];
    for (const term of terms) {
        const re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
        const next = [];
        for (const seg of segments) {
            if (seg.marked) { next.push(seg); continue; }
            let last = 0;
            let m;
            re.lastIndex = 0;
            while ((m = re.exec(seg.text)) !== null) {
                if (m.index > last) next.push({ text: seg.text.slice(last, m.index), marked: false });
                next.push({ text: m[0], marked: true });
                last = m.index + m[0].length;
                if (m[0].length === 0) re.lastIndex++;   // a term that matches nothing
            }
            if (last < seg.text.length) next.push({ text: seg.text.slice(last), marked: false });
        }
        segments = next;
    }
    return segments.map((s) => (s.marked ? `<mark>${s.text}</mark>` : s.text)).join('');
}

function _esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
}
