/**
 * nav_aids.js — back, forward and up, beside the search field.
 *
 *   [ <- ] [ -> ] [ ^ ]   [ search ................. ]
 *
 *   back     what Backspace does (`wm.navigateBack`): the tab's own history,
 *            else the level above.
 *   forward  undoes a back. The WM keeps no forward stack, so this keeps one:
 *            each back records the page it left, and forward goes there again.
 *            It is good only while you are on the page that back landed on —
 *            go anywhere else and the stack is dropped, as a browser's is.
 *   up       the breadcrumb's parent of the page you are on: the same level
 *            the crumb to the left of it names.
 *
 * Every way of going back — Backspace, the mouse's back button, Alt+Left,
 * these buttons — ends in `wm.navigateBack`, so that is where the page left is
 * recorded: the method is wrapped once, rather than each caller learning about
 * forward.
 *
 * They act on the scope Backspace acts on (a window last pressed in, else the
 * focused tile), which is what the WM's own `_backScope` says. That is a
 * private name, used because there is no public way to ask; if a FlexDesk
 * update renames it the buttons go quiet (disabled) rather than throw.
 */

const snap = (tab) => (tab ? JSON.stringify({ k: tab.kind, p: tab.props || {} }) : '');

export function installNavAids({ wm, eventBus, taxonomy } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'bd-nav-aids';
    const btn = (act, glyph, tip) => `
        <button type="button" class="panel-toggle-btn bd-nav-aids__btn has-tooltip" data-act="${act}"
                data-tooltip="${tip}" data-tooltip-placement="bottom" aria-label="${tip.replace(/ \(.*/, '')}">
            <span class="material-symbols-outlined">${glyph}</span></button>`;
    wrap.innerHTML = btn('back', 'arrow_back', 'Back (Backspace)')
        + btn('forward', 'arrow_forward', 'Forward')
        + btn('up', 'arrow_upward', 'Up one level (the breadcrumb’s parent)');
    const els = Object.fromEntries([...wrap.querySelectorAll('[data-act]')].map((b) => [b.dataset.act, b]));

    const here = () => {
        try {
            const scope = wm._backScope?.();
            const tab = scope ? wm._scopeActiveTab?.(scope) : null;
            return scope && tab ? { scope, tab, key: JSON.stringify(scope) } : null;
        } catch { return null; }
    };

    /** key (scope) → [{ page, from }]: `page` to return to, valid while the
     *  scope is on `from` (the page back landed on). */
    const forwards = new Map();

    const parentOf = (tab) => {
        const up = taxonomy.parentOf(tab.kind, tab.props || {});
        const kind = up ? up.kind : taxonomy.parentKindFor(tab.kind);
        return kind ? { kind, props: up ? up.props || {} : {} } : null;
    };

    // Record the page a back leaves. Wrapped once; callers do not know.
    const original = wm.navigateBack?.bind(wm);
    if (original) {
        wm.navigateBack = (...args) => {
            const before = here();
            const out = original(...args);
            const after = here();
            if (before && after && before.key === after.key && snap(before.tab) !== snap(after.tab)) {
                const stack = forwards.get(before.key) || [];
                stack.push({ page: { kind: before.tab.kind, props: before.tab.props || {} }, from: snap(after.tab) });
                forwards.set(before.key, stack);
            }
            sync();
            return out;
        };
    }

    const forwardEntry = () => {
        const h = here();
        const stack = h && forwards.get(h.key);
        const top = stack?.[stack.length - 1];
        if (!top) return null;
        if (top.from !== snap(h.tab)) { forwards.delete(h.key); return null; }   // went elsewhere
        return { h, stack, top };
    };

    function sync() {
        const h = here();
        let canBack = false;
        try { canBack = !!h && wm.canNavigateBack?.() === true; } catch { /* quiet */ }
        els.back.disabled = !canBack;
        els.forward.disabled = !forwardEntry();
        els.up.disabled = !(h && parentOf(h.tab));
    }

    wrap.addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (!act || e.target.closest('[disabled]')) return;
        if (act === 'back') wm.navigateBack();
        else if (act === 'forward') {
            const f = forwardEntry();
            if (!f) return;
            f.stack.pop();
            // A navigation records the page it leaves, so Back returns here.
            wm.navigate(f.top.page.kind, f.top.page.props, { dest: 'origin' });
            // The tab now shows the page that was forwarded to: what is left of
            // the stack is the pages further forward, valid from here.
            const h = here();
            for (const entry of f.stack) entry.from = snap(h?.tab);
        } else if (act === 'up') {
            const h = here();
            const parent = h && parentOf(h.tab);
            if (parent) wm.navigateUp(parent.kind, parent.props, { ctx: h.scope.leafId ? { leafId: h.scope.leafId } : { windowId: h.scope.windowId } });
        }
        sync();
    });

    eventBus?.on?.('wm:changed', sync);
    sync();
    return { el: wrap, sync };
}
