/**
 * find_in_item.js — Ctrl+F: find text in the item that is open.
 *
 *   +-----------------------------------------------+
 *   | find in this item...        3 / 12  ^  v  x   |
 *   +-----------------------------------------------+
 *
 * "The item that is open" is the focused tile: its body, whatever it shows — a
 * bug, a backlog item, a list, a dashboard. The global search (Ctrl+K, the top
 * bar) is the other question: *which* record. This one is *where in this
 * record*, which on a long thread of comments is the difference between
 * reading it and scrolling it.
 *
 * Matches are marked in place with <mark> elements (the page's own elements and
 * their handlers are left alone: only text nodes are split) and the current one
 * is scrolled into view. Case-insensitive, plain text. The marks come off again
 * on close, so nothing of the search outlives it.
 *
 * Only what is READ is searched: text on screen, not what is typed into a field.
 */

const BAR_CLASS = 'bd-find';
const HIT = 'bd-find-hit';
const CURRENT = 'bd-find-hit--current';

/** The tile body to search: the focused tile's, else the one the caret or the
 *  last click is in, else the first page shell. */
function targetBody(wm) {
    const leaf = wm?.focusedLeafEl?.()
        ?? document.activeElement?.closest?.('.twm-leaf')
        ?? null;
    return leaf?.querySelector?.('.twm-leaf__body')
        ?? document.querySelector('.twm-page-shell')
        ?? document.querySelector('.twm-leaf__body');
}

/** Text nodes under `root` that are on screen and are not the find bar. */
function textNodes(root) {
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(n) {
            if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
            const el = n.parentElement;
            if (!el || el.closest(`.${BAR_CLASS}, script, style, textarea, noscript`)) return NodeFilter.FILTER_REJECT;
            if (el.checkVisibility && !el.checkVisibility()) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
        },
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n);
    return out;
}

export function installFindInItem({ wm } = {}) {
    let bar = null;
    let input = null;
    let countEl = null;
    let body = null;
    let hits = [];
    let at = -1;

    const clearMarks = () => {
        const parents = new Set();
        for (const m of document.querySelectorAll(`mark.${HIT}`)) {
            const parent = m.parentNode;
            if (!parent) continue;
            parent.replaceChild(document.createTextNode(m.textContent), m);
            parents.add(parent);
        }
        for (const p of parents) p.normalize();
        hits = [];
        at = -1;
    };

    const paintCurrent = () => {
        hits.forEach((m, i) => m.classList.toggle(CURRENT, i === at));
        hits[at]?.scrollIntoView({ block: 'center', inline: 'nearest' });
        countEl.textContent = hits.length ? `${at + 1} / ${hits.length}` : (input.value ? 'no matches' : '');
        bar.classList.toggle(`${BAR_CLASS}--none`, !hits.length && !!input.value);
    };

    const search = () => {
        clearMarks();
        const q = input.value;
        if (!q || !body?.isConnected) { paintCurrent(); return; }
        const needle = q.toLowerCase();
        for (const node of textNodes(body)) {
            const text = node.nodeValue;
            const lower = text.toLowerCase();
            let i = lower.indexOf(needle);
            if (i < 0) continue;
            // Split the node around each match, back to front so offsets hold.
            const spots = [];
            for (; i >= 0; i = lower.indexOf(needle, i + needle.length)) spots.push(i);
            let tail = node;
            for (const start of spots.reverse()) {
                const mid = tail.splitText(start);
                mid.splitText(needle.length);
                const mark = document.createElement('mark');
                mark.className = HIT;
                mid.parentNode.replaceChild(mark, mid);
                mark.appendChild(mid);
            }
        }
        hits = [...body.querySelectorAll(`mark.${HIT}`)];
        at = hits.length ? 0 : -1;
        paintCurrent();
    };

    const step = (dir) => {
        if (!hits.length) return;
        at = (at + dir + hits.length) % hits.length;
        paintCurrent();
    };

    const close = () => {
        if (!bar) return;
        clearMarks();
        bar.remove();
        bar = input = countEl = body = null;
    };

    const open = () => {
        // Already open: Ctrl+F again goes back into the box, selecting what is there.
        if (bar) { input.focus(); input.select(); return; }
        body = targetBody(wm);
        if (!body) return;
        const selected = String(window.getSelection?.() || '').trim();

        bar = document.createElement('div');
        bar.className = BAR_CLASS;
        bar.setAttribute('role', 'search');
        bar.innerHTML = `
            <span class="material-symbols-outlined bd-find__glyph">find_in_page</span>
            <input type="text" class="bd-find__input" autocomplete="off" spellcheck="false"
                   placeholder="Find in this item" aria-label="Find in this item" />
            <span class="bd-find__count" aria-live="polite"></span>
            <button type="button" class="bd-find__btn" data-act="prev" aria-label="Previous match" title="Previous (Shift+Enter)">
                <span class="material-symbols-outlined">keyboard_arrow_up</span></button>
            <button type="button" class="bd-find__btn" data-act="next" aria-label="Next match" title="Next (Enter)">
                <span class="material-symbols-outlined">keyboard_arrow_down</span></button>
            <button type="button" class="bd-find__btn" data-act="close" aria-label="Close" title="Close (Esc)">
                <span class="material-symbols-outlined">close</span></button>`;
        // On the tile, top right, so it covers the least: the tile's own chrome
        // stays reachable and it moves with the tile.
        const host = body.closest('.twm-leaf') ?? body;
        if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
        host.appendChild(bar);
        input = bar.querySelector('.bd-find__input');
        countEl = bar.querySelector('.bd-find__count');

        input.addEventListener('input', search);
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
            if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
        });
        bar.addEventListener('click', (e) => {
            const act = e.target.closest('[data-act]')?.dataset.act;
            if (act === 'prev') step(-1);
            else if (act === 'next') step(1);
            else if (act === 'close') close();
        });
        if (selected && !selected.includes('\n')) input.value = selected;
        input.focus();
        input.select();
        search();
    };

    // Capture phase, like the project switcher's Ctrl+P: the browser's own find
    // would otherwise open (or, in the desktop app, nothing would), and FlexDesk's
    // keymap has no slot for an app binding.
    window.addEventListener('keydown', (e) => {
        if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== 'f') return;
        e.preventDefault();
        e.stopPropagation();
        open();
    }, true);

    return { open, close, isOpen: () => !!bar };
}
