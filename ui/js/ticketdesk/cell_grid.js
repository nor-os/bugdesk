/**
 * ticketdesk/cell_grid.js — a grid of number cells edited like a spreadsheet,
 * after the grid mode of ../Tables (`editable_data_table.js`), cut down to what
 * a plan needs. The allocation table (./effort_table.js) and the booking
 * assistant (./booking_assistant.js) both edit through it, so the two behave
 * the same under the same keys.
 *
 *   click, Shift+click, drag     select a cell or a range
 *   arrows, Tab, Enter           move the cursor; Shift+arrows grow the range
 *   type a number, F2, Enter,    edit the cell under the cursor; Enter keeps it
 *   double-click                 and moves down, Esc drops it
 *   Ctrl+Enter                   while editing: that value into every selected cell
 *   Delete, Backspace            clear the range
 *   drag the corner square       fill in any direction (past the last column the grid
 *                                grows, where it can): one cell copies, two or more
 *                                continue their step (5, 6 → 7, 8), anything else
 *                                repeats; Ctrl while dragging always copies
 *   Ctrl+R, Ctrl+D               fill right / fill down from the range's first column / row
 *   Ctrl+C, Ctrl+V               copy and paste tab-separated cells (Excel, Sheets)
 *   Ctrl+A                       select every cell
 *   Ctrl+Z                       take back the last change (the owner keeps the history)
 *
 * The OWNER draws the table and keeps the values; this module keeps the cursor,
 * the range and the open editor. A cell is any element with `data-r` and
 * `data-c` and the class `bd-grid__cell`, inside an element with the class
 * `bd-grid` that can take focus. Every change goes through `change(fn)`, which
 * the owner implements as "remember the state, run fn, redraw", so each gesture
 * is one step to take back.
 */

/** A number as a person typed it: "1,5" and "1.5" both; blank is null, junk NaN. */
export function parseAmount(s) {
    const t = String(s ?? '').trim().replace(/\s/g, '');
    if (!t) return null;
    const n = Number(/^-?\d+,\d+$/.test(t) ? t.replace(',', '.') : t);
    return Number.isFinite(n) ? n : NaN;
}

/**
 * What a fill handle puts into `n` cells next to `src` (the values along the
 * fill, nearest the new cells last when going forward, first when going
 * back): as Excel and the grid of ../Tables do it — one value is copied, a
 * constant step is continued, anything else repeats. `copy` (Ctrl) always
 * repeats. A step that would go below nothing leaves the cell empty.
 */
export function fillValues(src, n, { copy = false, backward = false } = {}) {
    const vals = src.map((v) => (v == null || v === '' ? 0 : Number(v)));
    const len = vals.length;
    if (!len) return [];
    const step = len > 1 ? vals[1] - vals[0] : 0;
    const series = !copy && len > 1 && step !== 0
        && vals.every((v, i) => i === 0 || Math.abs((v - vals[i - 1]) - step) < 1e-9);
    const out = [];
    for (let k = 0; k < n; k++) {
        let v;
        if (series) v = backward ? vals[0] - step * (k + 1) : vals[len - 1] + step * (k + 1);
        else v = backward ? vals[len - 1 - (k % len)] : vals[k % len];
        v = Math.round(v * 100) / 100;
        out.push(v > 0 ? v : null);
    }
    return out;
}

/** Tab-separated cells, as Excel and Sheets put them on the clipboard. */
export function parseTsv(text) {
    return String(text || '').replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
}

/**
 * @param {HTMLElement} el  the element the owner draws into (listeners go here)
 * @param {object} o
 * @param {() => {rows: number, cols: number}} o.size
 * @param {(r: number, c: number) => number|undefined} o.get
 * @param {(r: number, c: number, v: number|null) => void} o.set   null empties the cell
 * @param {(fn: () => void, msg?: string) => void} o.change         stage a change: snapshot, fn, redraw
 * @param {() => void} o.undo
 * @param {() => void} o.redraw      draw again, with nothing changed
 * @param {() => void} [o.grow]       add a column past the last (typing ahead); no redraw
 * @param {(r: number, c: number) => boolean} [o.editable]
 * @param {(m: string) => void} [o.status]
 */
export function cellGrid(el, { size, get, set, change, undo, redraw, grow = null, editable = () => true, status = () => {} }) {
    /* The owner redraws its table from scratch: its scroll box would jump back
     * to the start each time. The grid remembers where it is scrolled to (a
     * scroll seen while capturing) and gives it back in drawn(). */
    const scroller = () => el.querySelector('.bd-alloc__wrap, .bd-grid__scroll');
    const kept = { x: 0, y: 0 };
    el.addEventListener('scroll', (e) => {
        if (e.target === scroller()) { kept.x = e.target.scrollLeft; kept.y = e.target.scrollTop; }
    }, true);
    const restore = () => { const w = scroller(); if (w) { w.scrollLeft = kept.x; w.scrollTop = kept.y; } };
    let cur = { r: 0, c: 0 };
    let anchor = null;
    let editing = null;          // { r, c, input }
    let dragging = false;
    let filling = null;          // { g: the range filled from, to: {r, c} }

    const range = () => {
        const a = anchor || cur;
        return { r1: Math.min(a.r, cur.r), r2: Math.max(a.r, cur.r), c1: Math.min(a.c, cur.c), c2: Math.max(a.c, cur.c) };
    };
    const inRange = (r, c) => { const g = range(); return r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2; };
    const each = (fn) => { const g = range(); for (let i = g.r1; i <= g.r2; i++) for (let j = g.c1; j <= g.c2; j++) if (editable(i, j)) fn(i, j, g); };
    const put = (r, c, v) => { if (editable(r, c)) set(r, c, v === 0 ? null : v); };

    const table = () => el.querySelector('.bd-grid');
    const focus = () => { try { table()?.focus({ preventScroll: true }); } catch { /* gone */ } };
    const cellAt = (r, c) => el.querySelector(`.bd-grid__cell[data-r="${r}"][data-c="${c}"]`);
    /** The cells a fill drag would fill: next to the range, along the axis the
     *  pointer went furthest, `{ axis, back, cells: [[r, c]], n }` or null. */
    const fillArea = () => {
        if (!filling) return null;
        const { g, to } = filling;
        const dr = to.r > g.r2 ? to.r - g.r2 : to.r < g.r1 ? to.r - g.r1 : 0;
        const dc = to.c > g.c2 ? to.c - g.c2 : to.c < g.c1 ? to.c - g.c1 : 0;
        if (!dr && !dc) return null;
        const rows = Math.abs(dr) >= Math.abs(dc);
        const cells = [];
        if (rows) {
            const [a, b] = dr > 0 ? [g.r2 + 1, to.r] : [to.r, g.r1 - 1];
            for (let i = a; i <= b; i++) for (let j = g.c1; j <= g.c2; j++) cells.push([i, j]);
            return { axis: 'r', back: dr < 0, cells, n: Math.abs(dr) };
        }
        const [a, b] = dc > 0 ? [g.c2 + 1, to.c] : [to.c, g.c1 - 1];
        for (let i = g.r1; i <= g.r2; i++) for (let j = a; j <= b; j++) cells.push([i, j]);
        return { axis: 'c', back: dc < 0, cells, n: Math.abs(dc) };
    };
    const paint = () => {
        const area = fillArea();
        const fill = new Set((area?.cells || []).map(([r, c]) => `${r}|${c}`));
        el.querySelectorAll('.bd-grid__cell').forEach((td) => {
            const r = Number(td.dataset.r), c = Number(td.dataset.c);
            td.classList.toggle('is-sel', inRange(r, c));
            td.classList.toggle('is-cur', cur.r === r && cur.c === c);
            td.classList.toggle('is-fill', fill.has(`${r}|${c}`));
        });
        // The fill handle: a square on the range's bottom-right corner.
        el.querySelectorAll('.bd-grid__fill').forEach((h) => h.remove());
        const g = range();
        const corner = cellAt(g.r2, g.c2);
        if (corner && !editing && editable(g.r2, g.c2)) {
            const h = doc().createElement('span');
            h.className = 'bd-grid__fill';
            h.title = 'Drag to fill: one value is copied, a step is continued (Ctrl: copy)';
            corner.append(h);
        }
    };
    const doc = () => el.ownerDocument || document;
    /** Fill what the drag covered, along its axis, line by line. */
    const applyFill = (copyOnly) => {
        const area = fillArea();
        const g = filling.g;
        filling = null;
        if (!area) { paint(); return; }
        change(() => {
            if (area.axis === 'r') {
                for (let j = g.c1; j <= g.c2; j++) {
                    const src = []; for (let i = g.r1; i <= g.r2; i++) src.push(get(i, j));
                    const vals = fillValues(src, area.n, { copy: copyOnly, backward: area.back });
                    vals.forEach((v, k) => put(area.back ? g.r1 - 1 - k : g.r2 + 1 + k, j, v));
                }
            } else {
                for (let i = g.r1; i <= g.r2; i++) {
                    const src = []; for (let j = g.c1; j <= g.c2; j++) src.push(get(i, j));
                    const vals = fillValues(src, area.n, { copy: copyOnly, backward: area.back });
                    vals.forEach((v, k) => put(i, area.back ? g.c1 - 1 - k : g.c2 + 1 + k, v));
                }
            }
            // The range grows over what was filled, as in a spreadsheet.
            const ends = area.cells;
            const rs = [g.r1, g.r2, ...ends.map(([r]) => r)], cs = [g.c1, g.c2, ...ends.map(([, c]) => c)];
            anchor = { r: Math.min(...rs), c: Math.min(...cs) };
            cur = { r: Math.max(...rs), c: Math.max(...cs) };
        }, 'Filled.');
    };
    /** Keep the cursor inside the grid after the owner redrew a smaller one. */
    const clamp = () => {
        const { rows, cols } = size();
        cur = { r: Math.max(0, Math.min(cur.r, rows - 1)), c: Math.max(0, Math.min(cur.c, cols - 1)) };
        if (anchor) anchor = { r: Math.max(0, Math.min(anchor.r, rows - 1)), c: Math.max(0, Math.min(anchor.c, cols - 1)) };
    };

    function startEdit(r, c, initial = null) {
        if (!editable(r, c)) return;
        const td = cellAt(r, c);
        if (!td) { editing = null; return; }
        const input = document.createElement('input');
        input.className = 'bd-grid__edit';
        input.inputMode = 'decimal';
        const v = get(r, c);
        input.value = initial != null ? initial : (v ? String(v) : '');
        // Over the cell, not in place of its text: the column keeps its width
        // however much is typed.
        td.append(input);
        editing = { r, c, input };
        input.focus();
        if (initial != null) input.setSelectionRange(input.value.length, input.value.length);
        else input.select();
    }
    /** Keep what is typed (into the range with `all`); false when it is no number. */
    const commit = (all = false) => {
        if (!editing) return true;
        const n = parseAmount(editing.input.value);
        if (Number.isNaN(n)) { status(`"${editing.input.value}" is not a number.`); editing.input.focus(); return false; }
        const { r, c } = editing;
        editing = null;
        change(() => { if (all) each((i, j) => put(i, j, n)); else put(r, c, n); });
        return true;
    };
    const cancel = () => { editing = null; redraw(); focus(); };

    const move = (dr, dc, extend = false) => {
        const { rows, cols } = size();
        if (!rows) return;
        if (extend) { if (!anchor) anchor = { ...cur }; } else anchor = null;
        cur = { r: Math.max(0, Math.min(rows - 1, cur.r + dr)), c: Math.max(0, cur.c + dc) };
        // Past the last column the grid grows one: typing ahead never runs out of room.
        if (cur.c >= cols) { if (grow) { grow(); redraw(); } else cur.c = cols - 1; }
        paint();
        cellAt(cur.r, cur.c)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    };

    const fill = (dir) => change(() => each((i, j, g) => put(i, j, dir === 'right' ? get(i, g.c1) ?? null : get(g.r1, j) ?? null)),
        dir === 'right' ? 'Filled right.' : 'Filled down.');
    const clear = () => change(() => each((i, j) => put(i, j, null)));
    const selectAll = () => { const { rows, cols } = size(); anchor = { r: 0, c: 0 }; cur = { r: rows - 1, c: cols - 1 }; paint(); };

    const copyText = () => {
        const g = range();
        const out = [];
        for (let i = g.r1; i <= g.r2; i++) {
            const row = [];
            for (let j = g.c1; j <= g.c2; j++) { const v = get(i, j); row.push(v ? String(v) : ''); }
            out.push(row.join('\t'));
        }
        return out.join('\n');
    };
    const paste = (text) => {
        const cells = parseTsv(text);
        if (!cells.length || !size().rows) return;
        const bad = cells.flat().find((s) => Number.isNaN(parseAmount(s)));
        if (bad !== undefined) { status(`Not pasted: "${bad}" is not a number.`); return; }
        const g = range();
        // One value into a range fills it; a block lands from the cursor's corner.
        if (cells.length === 1 && cells[0].length === 1 && (g.r1 !== g.r2 || g.c1 !== g.c2)) {
            const n = parseAmount(cells[0][0]);
            change(() => each((i, j) => put(i, j, n)));
            return;
        }
        let skipped = 0;
        change(() => {
            const wide = g.c1 + Math.max(...cells.map((r) => r.length));
            while (grow && size().cols < wide) grow();
            cells.forEach((row, i) => {
                if (g.r1 + i >= size().rows) { skipped++; return; }
                row.forEach((s, j) => { if (g.c1 + j < size().cols) put(g.r1 + i, g.c1 + j, parseAmount(s)); });
            });
        });
        if (skipped) status(`${skipped} pasted line${skipped === 1 ? '' : 's'} had no line to go into.`);
    };

    /* ── events ── */

    const onDown = (e) => {
        if (e.target.closest('.bd-grid__fill') && e.button === 0) {
            e.preventDefault();
            e.stopPropagation();
            filling = { g: range(), to: { ...cur } };
            return;
        }
        const td = e.target.closest('.bd-grid__cell');
        if (!td || e.button !== 0) return;
        if (editing && !commit()) return;
        e.preventDefault();
        const at = { r: Number(td.dataset.r), c: Number(td.dataset.c) };
        if (e.shiftKey) { if (!anchor) anchor = { ...cur }; cur = at; } else { cur = at; anchor = { ...at }; }
        dragging = true;
        paint();
        focus();
    };
    const onOver = (e) => {
        if (filling) {
            const td = e.target.closest('.bd-grid__cell');
            if (td) { filling.to = { r: Number(td.dataset.r), c: Number(td.dataset.c) }; paint(); }
            return;
        }
        if (!dragging) return;
        const td = e.target.closest('.bd-grid__cell');
        if (!td) return;
        cur = { r: Number(td.dataset.r), c: Number(td.dataset.c) };
        paint();
    };
    /* A fill dragged past the last column grows the grid, one column at a time,
     * as long as the pointer stays right of it — the timeline gets the slots
     * the fill needs. A grid that cannot grow (a fixed window) stops at its edge. */
    let growing = false;
    const onMove = (e) => {
        if (!filling || !grow || growing) return;
        const cols = size().cols;
        const last = el.querySelector(`.bd-grid__cell[data-c="${cols - 1}"]`);
        if (!last || e.clientX <= last.getBoundingClientRect().right) return;
        growing = true;
        grow();
        redraw();
        filling.to = { r: filling.to.r, c: cols };
        paint();
        el.querySelector(`.bd-grid__cell[data-c="${cols}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        // One column per frame: the new one is laid out before the next is asked for.
        requestAnimationFrame(() => { growing = false; });
    };
    const onUp = (e) => {
        dragging = false;
        if (filling) applyFill(!!(e?.ctrlKey || e?.metaKey));
    };
    const onDbl = (e) => { const td = e.target.closest('.bd-grid__cell'); if (td) startEdit(Number(td.dataset.r), Number(td.dataset.c)); };
    const onKey = (e) => {
        const ctrl = e.ctrlKey || e.metaKey;
        if (editing) {
            if (e.key === 'Escape') { e.preventDefault(); cancel(); return; }
            if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                const all = ctrl && e.key === 'Enter';
                if (!commit(all)) return;
                if (!all) {
                    if (e.key === 'Tab') move(0, e.shiftKey ? -1 : 1);
                    else move(e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1, 0);
                }
                focus();
            }
            return;
        }
        if (!e.target.closest('.bd-grid') || !size().rows) return;
        const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
        if (arrows[e.key]) { e.preventDefault(); move(...arrows[e.key], e.shiftKey); return; }
        if (e.key === 'Tab') { e.preventDefault(); move(0, e.shiftKey ? -1 : 1); return; }
        if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); startEdit(cur.r, cur.c); return; }
        if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); clear(); return; }
        const k = e.key.toLowerCase();
        if (ctrl && k === 'r') { e.preventDefault(); fill('right'); return; }
        if (ctrl && k === 'd') { e.preventDefault(); fill('down'); return; }
        if (ctrl && k === 'z') { e.preventDefault(); undo(); return; }
        if (ctrl && k === 'a') { e.preventDefault(); selectAll(); return; }
        if (!ctrl && !e.altKey && /^[0-9.,-]$/.test(e.key)) { e.preventDefault(); startEdit(cur.r, cur.c, e.key); }
    };
    const onCopy = (e) => {
        if (editing || !e.target.closest('.bd-grid')) return;
        e.preventDefault();
        e.clipboardData?.setData('text/plain', copyText());
        status('Copied.');
    };
    const onPaste = (e) => {
        if (editing || !e.target.closest('.bd-grid')) return;
        e.preventDefault();
        paste(e.clipboardData?.getData('text/plain') || '');
    };

    el.addEventListener('mousedown', onDown);
    el.addEventListener('mouseover', onOver);
    el.addEventListener('dblclick', onDbl);
    el.addEventListener('keydown', onKey);
    el.addEventListener('copy', onCopy);
    el.addEventListener('paste', onPaste);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('mousemove', onMove);

    return {
        /** The classes a cell takes as the owner draws it. */
        cellClass: (r, c) => `bd-grid__cell${inRange(r, c) ? ' is-sel' : ''}${cur.r === r && cur.c === c ? ' is-cur' : ''}`,
        /** After the owner redrew: keep the cursor in bounds and the focus in the grid. */
        drawn: () => { restore(); clamp(); paint(); },
        focus,
        commit,
        editing: () => !!editing,
        fill, clear, selectAll, paste, copyText,
        at: () => ({ ...cur }),
        select: (r, c) => { cur = { r, c }; anchor = null; paint(); },
        range,
        destroy: () => { window.removeEventListener('mouseup', onUp); window.removeEventListener('mousemove', onMove); },
    };
}

/**
 * A choice made inside a cell: the list opens under the cell, the cell keeps
 * its size. With `typeahead` an input lies over the cell and filters the list
 * as it is typed (and `free` lets a name that is not listed be used, as an
 * assignee can be); without, it is a plain dropdown. Arrows move, Enter or a
 * click picks, Esc or a click elsewhere leaves it as it was.
 * @param {HTMLElement} td
 * @param {{ options: {value: string, label: string}[], value?: string, typeahead?: boolean,
 *           free?: boolean, onPick: (v: string) => void, onClose?: () => void }} o
 * @returns {{ close: () => void }}
 */
export function cellPicker(td, { options, value = '', typeahead = false, free = false, onPick, onClose = () => {} }) {
    const doc = td.ownerDocument;
    const rect = td.getBoundingClientRect();
    td.classList.add('is-picking');
    let query = '';
    let hi = 0;
    let shown = [];
    let done = false;

    const list = doc.createElement('div');
    list.className = 'bd-cellpick';
    list.setAttribute('role', 'listbox');
    list.tabIndex = -1;
    list.style.left = `${Math.round(rect.left)}px`;
    list.style.top = `${Math.round(rect.bottom)}px`;
    list.style.minWidth = `${Math.round(rect.width)}px`;
    doc.body.append(list);

    let input = null;
    if (typeahead) {
        input = doc.createElement('input');
        input.className = 'bd-grid__edit bd-grid__edit--pick';
        input.setAttribute('aria-label', 'Type to find');
        input.placeholder = options.find((o) => o.value === value)?.label || '';
        td.append(input);
    }

    const filter = () => {
        const q = query.trim().toLowerCase();
        const starts = options.filter((o) => o.label.toLowerCase().startsWith(q) || o.value.toLowerCase().startsWith(q));
        const within = options.filter((o) => !starts.includes(o) && (o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q)));
        shown = q ? [...starts, ...within] : [...options];
        if (free && q && !options.some((o) => o.value.toLowerCase() === q || o.label.toLowerCase() === q)) {
            shown.push({ value: query.trim(), label: `Use “${query.trim()}”`, free: true });
        }
    };
    const paint = () => {
        hi = Math.max(0, Math.min(hi, shown.length - 1));
        list.innerHTML = shown.length
            ? shown.map((o, i) => `<div class="bd-cellpick__opt${i === hi ? ' is-hi' : ''}${o.value === value ? ' is-on' : ''}" role="option" data-i="${i}"
                aria-selected="${i === hi}">${o.label.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])}</div>`).join('')
            : '<div class="bd-cellpick__none">Nothing matches</div>';
        list.querySelector('.is-hi')?.scrollIntoView?.({ block: 'nearest' });
    };

    const close = () => {
        if (done) return;
        done = true;
        list.remove();
        input?.remove();
        td.classList.remove('is-picking');
        doc.removeEventListener('mousedown', outside, true);
        onClose();
    };
    const pick = (i) => { const o = shown[i]; close(); if (o) onPick(o.value); };
    const outside = (e) => { if (!list.contains(e.target) && e.target !== input) close(); };
    const key = (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); hi++; paint(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); hi--; paint(); }
        else if (e.key === 'Enter' || (e.key === 'Tab' && query)) { e.preventDefault(); pick(hi); }
        else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); td.focus?.(); }
        else if (!typeahead && e.key.length === 1) {
            // A plain list jumps to the first entry that starts with the letter.
            const at = shown.findIndex((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase()));
            if (at >= 0) { hi = at; paint(); }
        }
        e.stopPropagation();
    };

    list.addEventListener('mousedown', (e) => {
        const opt = e.target.closest('[data-i]');
        e.preventDefault();
        if (opt) pick(Number(opt.dataset.i));
    });
    (input || list).addEventListener('keydown', key);
    input?.addEventListener('input', () => { query = input.value; hi = 0; filter(); paint(); });
    doc.addEventListener('mousedown', outside, true);

    filter();
    hi = Math.max(0, shown.findIndex((o) => o.value === value));
    paint();
    (input || list).focus();
    return { close };
}
