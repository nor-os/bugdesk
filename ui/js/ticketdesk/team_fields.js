/**
 * ticketdesk/team_fields.js — Settings › Team: who is on the team and what
 * each of them is (STORY-0032, STORY-0084, STORY-0085).
 *
 * Four tabs, in the order a team is set up:
 *
 *   - TEAM FIELDS: what every person, role and team can have — a day rate, a
 *     capacity, a location — each a text, number, date, yes/no or choice, and
 *     DATED when it changes over time (a rate from one date to another), so a
 *     cost always reads the rate that held on the day.
 *   - ROLES and TEAMS: names that stand in for a person as an assignee
 *     (`role:developer`, `team:platform`) while nobody is picked yet. Each has
 *     values of its own, read where a person has none.
 *   - PEOPLE: the roster as one table — name, agent, roles, teams and a column
 *     per team field — edited in its cells like the allocation table.
 *
 * Roles, Teams and People are SHEETS (`sheet` below): a cell is picked with a
 * click or the arrows and edited by typing, F2, Enter or a double-click; Enter
 * keeps it and moves down, Tab moves right, Esc drops it. A list (choice,
 * yes/no) opens on click; roles and teams are ticked in a small panel, and a
 * dated value with more than one period is edited as its list of periods.
 * Delete clears, Ctrl+V pastes cells from a spreadsheet (a column of names
 * pasted into the open last line adds those people), Ctrl+Z takes back.
 *
 * The fields, roles and teams are saved as `team` (POST /api/project/team);
 * the people, with their values and memberships, as the roster (POST
 * /api/project/collaborators), each entry keeping any key this page does not
 * edit.
 */

import { AGENTS_ASSIGNABLE, HUMAN_AUTHOR, TEAM, applyRoster, esc, initials } from './data.js';
import { CONFIG, apiUrl } from './instance.js';

const icon = (name) => `<span class="material-symbols-outlined">${name}</span>`;
const TYPES = [['number', 'Number'], ['text', 'Text'], ['date', 'Date'], ['bool', 'Yes/no'], ['choice', 'Choice']];
const keyOf = (label) => String(label || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const groupKey = (label) => keyOf(label).replace(/_/g, '-');
const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const TAB_KEY = 'bugdesk.team.tab';

/** The conventional agent name for a person — as the server's `ProjectConfig.AgentNameFor`. */
const agentNameFor = (human) => {
    const slug = String(human || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return slug ? `${slug}_agent` : '';
};

async function getJson(path, init) {
    const res = await fetch(apiUrl(path), { headers: { accept: 'application/json', 'content-type': 'application/json' }, ...init });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(j?.error || `HTTP ${res.status}`);
    return j;
}

/** A value as a cell shows it. */
const shown = (f, v) => {
    if (v == null || v === '') return '';
    if (f.type === 'bool') return v === 'true' ? 'Yes' : v === 'false' ? 'No' : String(v);
    return String(v);
};
/** The value of a dated list on a day. */
const valueOn = (list, day) => (Array.isArray(list)
    ? list.find((e) => (!e.from || e.from <= day) && (!e.to || e.to >= day))?.value ?? null
    : (list === '' ? null : list ?? null));

/* ── a sheet: a table edited in its cells ─────────────────────────── */

/**
 * @param {HTMLElement} host
 * @param {object} o
 * @param {() => object[]} o.rows        the rows shown, in order
 * @param {() => object[]} o.cols        { key, label, kind: text|number|date|choice|bool|multi|dated|ro, options?, title?, ro?(row), placeholder?(row) }
 * @param {(row, col) => string} o.text   what a cell shows (HTML)
 * @param {(row, col) => any} o.value     what a cell edits
 * @param {(row, col, v) => void} o.set
 * @param {(v: string) => object|null} [o.add]   the open last line: a value typed into its first column makes a row
 * @param {(row) => void} [o.remove]
 * @param {(fn: () => void) => void} o.change   snapshot, fn, redraw
 * @param {() => void} o.undo
 * @param {(row) => string} [o.rowClass]
 * @param {string} o.label
 * @param {string} [o.addText]
 */
function sheet(host, o) {
    let cur = { r: 0, c: 0 };
    let editing = null;      // { r, c, el }
    let pop = null;          // an open panel: { el, close }
    let sort = null;         // { key, dir }
    let rowsNow = [];
    let colsNow = [];

    const scrollBox = () => host.querySelector('.bd-grid__scroll');
    const table = () => host.querySelector('.bd-sheet');
    const cellAt = (r, c) => host.querySelector(`.bd-sheet__c[data-r="${r}"][data-c="${c}"]`);
    const rowCount = () => rowsNow.length + (o.add ? 1 : 0);
    const isOpenRow = (r) => r >= rowsNow.length;
    const readOnly = (r, c) => {
        const col = colsNow[c];
        if (!col || col.kind === 'ro') return true;
        if (isOpenRow(r)) return c !== 0;
        return !!col.ro?.(rowsNow[r]);
    };

    const ordered = () => {
        const rows = o.rows();
        if (!sort) return rows;
        const col = o.cols().find((x) => x.key === sort.key);
        if (!col) return rows;
        const key = (row) => { const v = o.value(row, col); return Array.isArray(v) ? (valueOn(v, today()) ?? v.join(', ')) : v ?? ''; };
        const n = (x) => (x === '' || x == null || !Number.isFinite(Number(x)) ? null : Number(x));
        return [...rows].sort((a, b) => {
            const x = key(a); const y = key(b);
            const nx = n(x); const ny = n(y);
            const d = nx != null && ny != null ? nx - ny : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
            return d * sort.dir;
        });
    };

    const draw = () => {
        rowsNow = ordered();
        colsNow = o.cols();
        cur = { r: Math.min(cur.r, Math.max(0, rowCount() - 1)), c: Math.min(cur.c, colsNow.length - 1) };
        const box = scrollBox();
        const keep = box ? [box.scrollLeft, box.scrollTop] : [0, 0];
        const hadFocus = host.contains(document.activeElement);
        const cell = (row, col, r, c) => {
            const ro = readOnly(r, c);
            const k = col.kind;
            return `<td class="bd-sheet__c bd-sheet__c--${k}${ro ? ' is-ro' : ''}${r === cur.r && c === cur.c ? ' is-cur' : ''}" data-r="${r}" data-c="${c}">${row ? o.text(row, col) : ''}</td>`;
        };
        host.innerHTML = `<div class="bd-grid__scroll bd-sheet__scroll">
            <table class="bd-grid bd-sheet" tabindex="0" aria-label="${esc(o.label)}">
                <thead><tr>${colsNow.map((col) => `<th class="bd-sheet__h bd-sheet__h--${col.kind}" scope="col"${col.title ? ` title="${esc(col.title)}"` : ''}>
                    <button type="button" class="bd-sheet__sort" data-sort="${esc(col.key)}">${esc(col.label)}${sort?.key === col.key ? icon(sort.dir > 0 ? 'arrow_upward' : 'arrow_downward') : ''}</button></th>`).join('')}
                    ${o.remove ? '<th class="bd-sheet__x"></th>' : ''}</tr></thead>
                <tbody>${rowsNow.map((row, r) => `<tr class="${o.rowClass?.(row) || ''}">${colsNow.map((col, c) => cell(row, col, r, c)).join('')}
                    ${o.remove ? `<td class="bd-sheet__x"><button type="button" class="bd-schema__rm" data-rm="${r}" title="Remove" aria-label="Remove">${icon('close')}</button></td>` : ''}</tr>`).join('')}
                ${o.add ? `<tr class="bd-sheet__open">${colsNow.map((col, c) => (c === 0
                    ? `<td class="bd-sheet__c bd-sheet__c--text${cur.r === rowsNow.length && cur.c === 0 ? ' is-cur' : ''}" data-r="${rowsNow.length}" data-c="0"><span class="td-dim">${icon('add')} ${esc(o.addText || 'Add…')}</span></td>`
                    : '<td class="bd-sheet__c is-ro"></td>')).join('')}${o.remove ? '<td></td>' : ''}</tr>` : ''}
                </tbody>
            </table></div>`;
        const nb = scrollBox();
        if (nb) [nb.scrollLeft, nb.scrollTop] = keep;
        if (hadFocus) table()?.focus({ preventScroll: true });
    };

    const moveTo = (r, c) => {
        cur = { r: Math.max(0, Math.min(rowCount() - 1, r)), c: Math.max(0, Math.min(colsNow.length - 1, c)) };
        host.querySelectorAll('.bd-sheet__c.is-cur').forEach((x) => x.classList.remove('is-cur'));
        const el = cellAt(cur.r, cur.c);
        el?.classList.add('is-cur');
        el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };

    const closePop = () => { if (pop) { const p = pop; pop = null; p.close(); } };

    /** Put `v` into a cell; the open line makes a row of it. */
    const commit = (r, c, v) => {
        const col = colsNow[c];
        if (isOpenRow(r)) {
            if (String(v ?? '').trim() === '') return true;
            let made = null;
            o.change(() => { made = o.add(String(v).trim()); });
            return !!made;
        }
        const row = rowsNow[r];
        if (col.kind === 'number' && v !== '' && v != null && !Number.isFinite(Number(String(v).replace(',', '.')))) return false;
        const val = col.kind === 'number' && v !== '' && v != null ? String(Number(String(v).replace(',', '.'))) : v;
        o.change(() => o.set(row, col, val));
        return true;
    };

    /** Open the editor of the cursor's cell; `typed` starts it with a key. */
    const edit = (typed = null) => {
        const { r, c } = cur;
        if (readOnly(r, c)) return;
        const col = colsNow[c];
        const row = rowsNow[r];
        const td = cellAt(r, c);
        if (!td) return;
        if (col.kind === 'multi' || (col.kind === 'dated' && typed == null)) { openPanel(td, row, col); return; }
        if (col.kind === 'dated') {
            const list = o.value(row, col) || [];
            if (list.length > 1) { openPanel(td, row, col); return; }
        }
        const kind = col.kind === 'dated' ? col.field.type : col.kind;
        let el;
        const value = isOpenRow(r) ? '' : (col.kind === 'dated' ? String((o.value(row, col) || [])[0]?.value ?? '') : String(o.value(row, col) ?? ''));
        if (kind === 'choice' || kind === 'bool') {
            const opts = kind === 'bool' ? [['true', 'Yes'], ['false', 'No']] : (col.options || col.field?.values || []).map((x) => [x, x]);
            el = document.createElement('select');
            el.innerHTML = `<option value=""></option>${opts.map(([v, l]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('')}`;
        } else {
            el = document.createElement('input');
            el.type = kind === 'date' ? 'date' : 'text';
            if (kind === 'number') el.inputMode = 'decimal';
            el.value = typed != null && kind !== 'date' ? typed : value;
            el.placeholder = isOpenRow(r) ? '' : (col.placeholder?.(row) || '');
        }
        el.className = 'bd-sheet__ed';
        el.setAttribute('aria-label', col.label);
        td.classList.add('is-editing');
        td.append(el);
        editing = { r, c, el };
        el.focus();
        if (el.tagName === 'SELECT') { try { el.showPicker?.(); } catch { /* not offered */ } }
        else if (typed == null && el.select) el.select();
    };

    const finishEdit = (keepIt, move = null) => {
        if (!editing) return;
        const { r, c, el } = editing;
        editing = null;
        const ok = keepIt ? commit(r, c, el.value) : true;
        if (!ok) { el.closest('td')?.classList.add('is-bad'); editing = { r, c, el }; el.focus(); return; }
        draw();
        if (move) moveTo(cur.r + move[0], cur.c + move[1]);
        table()?.focus({ preventScroll: true });
    };

    /** A small panel under a cell: roles or teams ticked, or a dated value's periods. */
    const openPanel = (td, row, col) => {
        closePop();
        const el = document.createElement('div');
        el.className = 'bd-sheet__pop bd-proj';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-label', col.label);
        const draw2 = () => {
            if (col.kind === 'multi') {
                const on = new Set(o.value(row, col) || []);
                el.innerHTML = (col.options || []).length
                    ? `${col.options.map(([v, l]) => `<label class="bd-sheet__chk"><input type="checkbox" data-v="${esc(v)}"${on.has(v) ? ' checked' : ''}> ${esc(l)}</label>`).join('')}`
                    : `<div class="td-dim">None defined yet: add some in the ${esc(col.label)} tab.</div>`;
                el.insertAdjacentHTML('beforeend', '<div class="bd-sheet__pf"><span class="td-spacer"></span><button type="button" class="ea-btn ea-btn--small ea-btn--primary" data-done="1">Done</button></div>');
                return;
            }
            const f = col.field;
            const list = o.value(row, col) || [];
            const inp = (e, i) => {
                const a = `data-i="${i}" data-pk="value" aria-label="${esc(f.label)}"`;
                if (f.type === 'bool') return `<select ${a}><option value=""></option><option value="true"${e.value === 'true' ? ' selected' : ''}>Yes</option><option value="false"${e.value === 'false' ? ' selected' : ''}>No</option></select>`;
                if (f.type === 'choice') return `<select ${a}><option value=""></option>${(f.values || []).map((v) => `<option${v === e.value ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
                return `<input type="${f.type === 'date' ? 'date' : 'text'}" ${a} value="${esc(e.value ?? '')}">`;
            };
            el.innerHTML = `<div class="bd-sheet__ph"><b>${esc(f.label || f.name)}</b><span class="td-dim">over time</span></div>
                ${list.length ? `<div class="bd-sheet__periods"><span class="td-dim">Value</span><span class="td-dim">From</span><span class="td-dim">To</span><span></span>
                ${list.map((e, i) => `${inp(e, i)}
                    <input type="date" data-i="${i}" data-pk="from" value="${esc(e.from || '')}" aria-label="From">
                    <input type="date" data-i="${i}" data-pk="to" value="${esc(e.to || '')}" aria-label="To">
                    <button type="button" class="bd-schema__rm" data-rmp="${i}" title="Remove this period">${icon('close')}</button>`).join('')}</div>`
                    : '<div class="td-dim">No value yet.</div>'}
                <div class="bd-sheet__pf"><button type="button" class="ea-btn ea-btn--small" data-addp="1">${icon('add')} ${list.length ? 'New period' : 'Add a value'}</button>
                    <span class="td-spacer"></span><button type="button" class="ea-btn ea-btn--small ea-btn--primary" data-done="1">Done</button></div>`;
        };
        const update = (fn) => { o.change(fn); draw2(); place(); };
        el.addEventListener('change', (e) => {
            const t = e.target;
            if (col.kind === 'multi') {
                const set = new Set(o.value(row, col) || []);
                if (t.checked) set.add(t.dataset.v); else set.delete(t.dataset.v);
                const order = (col.options || []).map(([v]) => v).filter((v) => set.has(v));
                update(() => o.set(row, col, order));
                return;
            }
            const list = JSON.parse(JSON.stringify(o.value(row, col) || []));
            const p = list[Number(t.dataset.i)];
            if (!p) return;
            if (t.value === '' && t.dataset.pk !== 'value') delete p[t.dataset.pk]; else p[t.dataset.pk] = t.value;
            update(() => o.set(row, col, list));
        });
        el.addEventListener('click', (e) => {
            const b = e.target.closest('button');
            if (!b) return;
            if (b.dataset.done) { closePop(); table()?.focus({ preventScroll: true }); return; }
            const list = JSON.parse(JSON.stringify(o.value(row, col) || []));
            if (b.dataset.addp) {
                // A new period starts the day after the last one, which ends today if it was open.
                const last = list[list.length - 1];
                if (last && !last.to) last.to = today();
                const next = last ? new Date(`${last.to}T00:00:00Z`) : null;
                if (next) next.setUTCDate(next.getUTCDate() + 1);
                list.push({ value: last?.value ?? '', ...(next ? { from: next.toISOString().slice(0, 10) } : {}) });
            } else if (b.dataset.rmp) list.splice(Number(b.dataset.rmp), 1);
            else return;
            update(() => o.set(row, col, list));
        });
        el.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(); table()?.focus({ preventScroll: true }); }
        });
        const place = () => {
            const at = (cellAt(cur.r, cur.c) || td).getBoundingClientRect();
            el.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - el.offsetWidth - 8))}px`;
            const below = at.bottom + 2;
            el.style.top = `${below + el.offsetHeight > window.innerHeight - 8 ? Math.max(8, at.top - el.offsetHeight - 2) : below}px`;
        };
        const outside = (e) => { if (!el.contains(e.target)) closePop(); };
        document.body.append(el);
        draw2();
        place();
        setTimeout(() => document.addEventListener('mousedown', outside, true), 0);
        pop = { el, close: () => { document.removeEventListener('mousedown', outside, true); el.remove(); } };
        el.querySelector('input, select, button')?.focus();
    };

    /* ── the keys and the mouse ── */

    host.addEventListener('mousedown', (e) => {
        const td = e.target.closest('.bd-sheet__c');
        if (!td || e.target.closest('.bd-sheet__ed')) return;
        if (editing) finishEdit(true);
        const r = Number(td.dataset.r); const c = Number(td.dataset.c);
        const again = cur.r === r && cur.c === c;
        moveTo(r, c);
        e.preventDefault();
        table()?.focus({ preventScroll: true });
        const kind = colsNow[c]?.kind;
        // A list opens on the first click; text waits for a second click or a key.
        if (!readOnly(r, c) && (again || kind === 'multi' || kind === 'choice' || kind === 'bool' || (kind === 'dated' && colsNow[c].field.type !== 'number' && colsNow[c].field.type !== 'text') || isOpenRow(r))) edit();
    });
    host.addEventListener('dblclick', (e) => { if (e.target.closest('.bd-sheet__c') && !editing) edit(); });
    host.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.sort) {
            sort = sort?.key === b.dataset.sort ? (sort.dir > 0 ? { key: sort.key, dir: -1 } : null) : { key: b.dataset.sort, dir: 1 };
            draw();
        } else if (b.dataset.rm != null && o.remove) {
            const row = rowsNow[Number(b.dataset.rm)];
            o.change(() => o.remove(row));
        }
    });
    host.addEventListener('keydown', (e) => {
        if (editing) {
            const el = editing.el;
            if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
            else if (e.key === 'Enter') { e.preventDefault(); finishEdit(true, [1, 0]); }
            else if (e.key === 'Tab') { e.preventDefault(); finishEdit(true, [0, e.shiftKey ? -1 : 1]); }
            else if (el.tagName === 'INPUT' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); finishEdit(true, [e.key === 'ArrowUp' ? -1 : 1, 0]); }
            return;
        }
        if (e.target !== table()) return;
        const k = e.key;
        const ctrl = e.ctrlKey || e.metaKey;
        const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
        if (moves[k]) { e.preventDefault(); moveTo(cur.r + moves[k][0], cur.c + moves[k][1]); return; }
        if (k === 'Tab') { e.preventDefault(); moveTo(cur.r, cur.c + (e.shiftKey ? -1 : 1)); return; }
        if (k === 'Home') { e.preventDefault(); moveTo(ctrl ? 0 : cur.r, 0); return; }
        if (k === 'End') { e.preventDefault(); moveTo(ctrl ? rowCount() - 1 : cur.r, colsNow.length - 1); return; }
        if (k === 'Enter' || k === 'F2') { e.preventDefault(); edit(); return; }
        if (ctrl && k.toLowerCase() === 'z') { e.preventDefault(); o.undo(); return; }
        if (ctrl && k.toLowerCase() === 'c') {
            const row = rowsNow[cur.r];
            if (row) navigator.clipboard?.writeText(cellText(row, colsNow[cur.c])).catch(() => {});
            e.preventDefault();
            return;
        }
        if ((k === 'Delete' || k === 'Backspace') && !readOnly(cur.r, cur.c) && !isOpenRow(cur.r)) {
            e.preventDefault();
            const col = colsNow[cur.c];
            if (col.required) return;
            o.change(() => o.set(rowsNow[cur.r], col, col.kind === 'multi' || col.kind === 'dated' ? [] : ''));
            return;
        }
        if (k.length === 1 && !ctrl && !e.altKey && !readOnly(cur.r, cur.c)) {
            const kind = colsNow[cur.c].kind === 'dated' ? colsNow[cur.c].field.type : colsNow[cur.c].kind;
            if (kind === 'text' || kind === 'number') { e.preventDefault(); edit(k); }
            else if (kind !== 'multi') edit();
        }
    });
    /** A cell as plain text, for copying. */
    const cellText = (row, col) => {
        const v = o.value(row, col);
        if (col.kind === 'multi') return (v || []).map((x) => (col.options || []).find(([n]) => n === x)?.[1] || x).join(', ');
        if (col.kind === 'dated') return shown(col.field, valueOn(v, today()) ?? '');
        if (col.kind === 'bool') return shown({ type: 'bool' }, v);
        return String(v ?? '');
    };
    host.addEventListener('paste', (e) => {
        if (editing || e.target !== table()) return;
        const text = e.clipboardData?.getData('text/plain');
        if (!text) return;
        e.preventDefault();
        const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
        const at = { ...cur };
        o.change(() => {
            let made = 0;
            lines.forEach((cells, i) => {
                const r = at.r + i;
                let row = rowsNow[r];
                if (!row) {
                    // Past the last row: a line whose first cell names somebody new.
                    if (at.c !== 0 || !o.add || !String(cells[0] || '').trim()) return;
                    row = o.add(String(cells[0]).trim());
                    if (!row) return;
                    made++;
                }
                cells.forEach((v, j) => {
                    const col = colsNow[at.c + j];
                    if (!col || col.kind === 'ro' || col.ro?.(row) || col.kind === 'multi') return;
                    if (!rowsNow[r] && j === 0) return;    // the name it was made with
                    const t = String(v).trim();
                    if (col.kind === 'number' && t && !Number.isFinite(Number(t.replace(',', '.')))) return;
                    if (col.kind === 'bool') { o.set(row, col, /^(yes|true|1|ja)$/i.test(t) ? 'true' : /^(no|false|0|nein)$/i.test(t) ? 'false' : ''); return; }
                    if (col.kind === 'choice' && t && !(col.options || []).includes(t)) return;
                    if (col.kind === 'dated') {
                        const list = JSON.parse(JSON.stringify(o.value(row, col) || []));
                        if (list.length > 1) return;
                        o.set(row, col, t ? [{ ...(list[0] || {}), value: col.field.type === 'number' ? String(Number(t.replace(',', '.'))) : t }] : []);
                        return;
                    }
                    o.set(row, col, col.kind === 'number' && t ? String(Number(t.replace(',', '.'))) : t);
                });
            });
            return made;
        });
    });
    host.addEventListener('change', (e) => {
        if (editing && e.target === editing.el && editing.el.tagName === 'SELECT') finishEdit(true);
    });
    host.addEventListener('focusout', (e) => {
        if (editing && e.target === editing.el && !host.contains(e.relatedTarget)) finishEdit(true);
    });

    return { draw, close: closePop };
}

/* ── the editor ──────────────────────────────────────────────────── */

/**
 * Settings › Team's editor, unattached. `onChange` after any edit and once loaded.
 * @returns {{ body: HTMLElement, load: () => Promise<void>, save: () => Promise<void>, dirty: () => boolean, refresh: (p?: object) => Promise<void>, destroy: () => void }}
 */
export function teamEditor({ onChange = () => {} } = {}) {
    let fields = [];
    let roles = [];
    let teams = [];
    let people = [];          // { orig, name, agent, fields, roles, teams }
    let planning = null;
    let warnings = [];
    let loaded = '';
    let notice = '';
    let problem = '';
    let q = '';
    let tab = (() => { try { return localStorage.getItem(TAB_KEY) || 'people'; } catch { return 'people'; } })();
    const undoStack = [];

    const body = document.createElement('div');
    body.className = 'bd-tteam';

    const state = () => JSON.stringify({ fields: fields.map(({ name, label, type, dated, values }) => ({ name, label, type, dated, values })),
        roles: roles.map(({ name, label, fields: f }) => ({ name, label, f })), teams: teams.map(({ name, label, fields: f }) => ({ name, label, f })),
        people: people.map(({ name, agent, fields: f, roles: r, teams: t }) => ({ name, agent, f, r, t })) });
    const snapshot = () => JSON.stringify({ fields, roles, teams, people });
    const restore = (s) => { ({ fields, roles, teams, people } = JSON.parse(s)); };

    const change = (fn) => {
        const before = snapshot();
        const out = fn();
        if (snapshot() !== before) { undoStack.push(before); if (undoStack.length > 200) undoStack.shift(); }
        problem = '';
        render();
        onChange();
        return out;
    };
    const undo = () => { const s = undoStack.pop(); if (s) { restore(s); render(); onChange(); } };

    /** A person's value of a field where they have none: their first role's, else their first team's. */
    const inherited = (p, f) => {
        for (const r of p.roles || []) { const v = valueOn(roles.find((x) => x.name === r)?.fields?.[f.name], today()); if (v != null && v !== '') return [v, roles.find((x) => x.name === r).label || r]; }
        for (const t of p.teams || []) { const v = valueOn(teams.find((x) => x.name === t)?.fields?.[f.name], today()); if (v != null && v !== '') return [v, teams.find((x) => x.name === t).label || t]; }
        return null;
    };

    /* ── the columns ── */

    const fieldCols = () => fields.filter((f) => f.name).map((f) => ({
        key: `f:${f.name}`, label: f.label || f.name, field: f,
        kind: f.dated ? 'dated' : f.type, options: f.type === 'choice' ? f.values || [] : undefined,
        title: `${TYPES.find(([t]) => t === f.type)?.[1] || f.type}${f.dated ? ', over time' : ''}`,
    }));
    const fieldText = (m, col, person = false) => {
        const f = col.field;
        const v = m.fields?.[f.name];
        if (f.dated) {
            const list = Array.isArray(v) ? v : [];
            const now = valueOn(list, today());
            const more = list.length > 1 ? `<span class="bd-sheet__more" title="${list.length} periods">${icon('history')}${list.length}</span>` : '';
            if (now != null && now !== '') return `<span>${esc(shown(f, now))}</span>${more}`;
            if (list.length) return `<span class="td-dim" title="No value today">—</span>${more}`;
        } else if (v != null && v !== '') return esc(shown(f, v));
        const inh = person ? inherited(m, f) : null;
        return inh ? `<span class="bd-sheet__inh" title="From ${esc(inh[1])}">${esc(shown(f, inh[0]))}</span>` : '';
    };
    const fieldValue = (m, col) => {
        const v = m.fields?.[col.field.name];
        return col.field.dated ? (Array.isArray(v) ? v : []) : v ?? '';
    };
    const setField = (m, col, v) => {
        m.fields = m.fields || {};
        const empty = Array.isArray(v) ? !v.length : v === '' || v == null;
        if (empty) delete m.fields[col.field.name];
        else if (col.field.dated && !Array.isArray(v)) {
            // Typed into the cell: the one period keeps its dates.
            const was = Array.isArray(m.fields[col.field.name]) ? m.fields[col.field.name][0] : null;
            m.fields[col.field.name] = [{ ...(was || {}), value: v }];
        }
        else m.fields[col.field.name] = v;
    };

    const counts = (kind, name) => people.filter((p) => (p[kind === 'role' ? 'roles' : 'teams'] || []).includes(name)).length;

    /* ── the sheets ── */

    const peopleHost = document.createElement('div');
    const rolesHost = document.createElement('div');
    const teamsHost = document.createElement('div');

    const groupSheet = (host, kind) => sheet(host, {
        label: kind === 'role' ? 'Roles' : 'Teams',
        addText: kind === 'role' ? 'Add a role: type its name' : 'Add a team: type its name',
        rows: () => (kind === 'role' ? roles : teams),
        cols: () => [
            { key: 'label', label: 'Name', kind: 'text', required: true },
            { key: 'name', label: 'Assigned as', kind: 'text', required: true, ro: (g) => g.saved, title: 'What a record holds when it is assigned to it; it stays once saved' },
            { key: 'n', label: 'People', kind: 'ro' },
            ...fieldCols(),
        ],
        text: (g, col) => {
            if (col.key === 'label') return esc(g.label || g.name);
            if (col.key === 'name') return `<span class="td-mono td-dim">${esc(kind)}:</span><span class="td-mono">${esc(g.name)}</span>`;
            if (col.key === 'n') { const n = counts(kind, g.name); return n ? String(n) : '<span class="td-dim">0</span>'; }
            return fieldText(g, col);
        },
        value: (g, col) => (col.key === 'label' ? g.label || '' : col.key === 'name' ? g.name : col.key === 'n' ? counts(kind, g.name) : fieldValue(g, col)),
        set: (g, col, v) => {
            if (col.key === 'label') {
                if (!String(v).trim()) return;
                g.label = String(v).trim();
                if (!g.saved && !g.nameTouched) g.name = uniqueKey(kind, groupKey(g.label), g);
            } else if (col.key === 'name') {
                const k = groupKey(v);
                if (k) { g.name = uniqueKey(kind, k, g); g.nameTouched = true; }
            } else setField(g, col, v);
        },
        add: (label) => {
            const list = kind === 'role' ? roles : teams;
            const g = { label, name: uniqueKey(kind, groupKey(label)), fields: {} };
            if (!g.name) return null;
            list.push(g);
            return g;
        },
        remove: (g) => {
            const list = kind === 'role' ? roles : teams;
            list.splice(list.indexOf(g), 1);
            for (const p of people) p[kind === 'role' ? 'roles' : 'teams'] = (p[kind === 'role' ? 'roles' : 'teams'] || []).filter((x) => x !== g.name);
        },
        change, undo,
    });
    const uniqueKey = (kind, k, self = null) => {
        const list = kind === 'role' ? roles : teams;
        let out = k; let i = 2;
        while (out && list.some((x) => x !== self && x.name === out)) out = `${k}-${i++}`;
        return out;
    };

    const visiblePeople = () => {
        const s = q.trim().toLowerCase();
        if (!s) return people;
        return people.filter((p) => [p.name, p.agent, ...(p.roles || []).map((r) => roles.find((x) => x.name === r)?.label || r),
            ...(p.teams || []).map((t) => teams.find((x) => x.name === t)?.label || t)].join(' ').toLowerCase().includes(s));
    };
    const workOf = (name) => {
        const t = TEAM.find((x) => x.name.toLowerCase() === String(name || '').trim().toLowerCase());
        return t ? `<b>${t.inc}</b> open · ${t.other} closed` : '<span class="td-dim">—</span>';
    };

    const peopleSheet = sheet(peopleHost, {
        label: 'People',
        addText: 'Add someone: type a name, or paste a column of names',
        rows: () => visiblePeople(),
        rowClass: (p) => (p.orig ? '' : 'is-new'),
        cols: () => [
            { key: 'name', label: 'Name', kind: 'text', required: true },
            ...(AGENTS_ASSIGNABLE ? [{ key: 'agent', label: 'Agent', kind: 'text', placeholder: (p) => agentNameFor(p.name), title: 'The name an AI agent working for them is assigned as; empty for the suggested one' }] : []),
            { key: 'roles', label: 'Roles', kind: 'multi', options: roles.filter((r) => r.name).map((r) => [r.name, r.label || r.name]) },
            { key: 'teams', label: 'Teams', kind: 'multi', options: teams.filter((t) => t.name).map((t) => [t.name, t.label || t.name]) },
            ...fieldCols().map((c) => ({ ...c, title: `${c.title}. Shown dimmed where it comes from their first role or team` })),
            ...(TEAM.length ? [{ key: 'work', label: 'Bugs now', kind: 'ro' }] : []),
        ],
        text: (p, col) => {
            if (col.key === 'name') {
                const me = p.name.toLowerCase() === String(HUMAN_AUTHOR).toLowerCase();
                return `<span class="bd-team__av">${esc(initials(p.name) || '?')}</span><span class="bd-sheet__nm">${esc(p.name)}</span>${me ? '<span class="bd-team__you">you</span>' : ''}`;
            }
            if (col.key === 'agent') return p.agent ? `<span class="td-mono">${esc(p.agent)}</span>` : `<span class="td-mono bd-sheet__inh">${esc(agentNameFor(p.name))}</span>`;
            if (col.kind === 'multi') {
                const list = p[col.key] || [];
                return list.map((x) => `<span class="bd-sheet__tag">${esc(col.options.find(([n]) => n === x)?.[1] || x)}</span>`).join('');
            }
            if (col.key === 'work') return `<span class="bd-team__work">${workOf(p.name)}</span>`;
            return fieldText(p, col, true);
        },
        value: (p, col) => (col.key === 'name' ? p.name : col.key === 'agent' ? p.agent || '' : col.kind === 'multi' ? p[col.key] || [] : col.key === 'work' ? '' : fieldValue(p, col)),
        set: (p, col, v) => {
            if (col.key === 'name') {
                const n = String(v || '').trim();
                if (!n || people.some((x) => x !== p && x.name.toLowerCase() === n.toLowerCase())) return;
                // The suggested agent follows the name; one chosen on purpose stays.
                if (AGENTS_ASSIGNABLE && p.agent && p.agent === agentNameFor(p.name)) p.agent = agentNameFor(n);
                p.name = n;
            } else if (col.key === 'agent') p.agent = String(v || '').trim();
            else if (col.kind === 'multi') p[col.key] = v;
            else setField(p, col, v);
        },
        add: (name) => {
            if (people.some((x) => x.name.toLowerCase() === name.toLowerCase())) return null;
            const p = { orig: null, name, agent: AGENTS_ASSIGNABLE ? agentNameFor(name) : '', fields: {}, roles: [], teams: [] };
            people.push(p);
            return p;
        },
        remove: (p) => people.splice(people.indexOf(p), 1),
        change, undo,
    });
    const rolesSheet = groupSheet(rolesHost, 'role');
    const teamsSheet = groupSheet(teamsHost, 'team');

    /* ── drawing ── */

    const fieldsPane = () => `
        <div class="bd-tteam__bar"><button type="button" class="ea-btn" data-act="addfield">${icon('add')} Add field</button>
            <span class="td-dim">What every person, role and team can have: a day rate, a capacity, a location.${planning?.currency ? ` Rates are in ${esc(planning.currency)}.` : ''}</span></div>
        ${fields.length ? `<div class="bd-teamf__fgrid">
            <span class="bd-team__h">Label</span><span class="bd-team__h">Name</span><span class="bd-team__h">Type</span>
            <span class="bd-team__h" title="Its value changes over time: a list of values, each from one date to another">Over time</span><span></span>
            ${fields.map((f, i) => `
                <input type="text" data-f="${i}" data-fk="label" value="${esc(f.label || '')}" placeholder="Day rate" aria-label="Label">
                <input type="text" class="td-mono" data-f="${i}" data-fk="name" value="${esc(f.name)}" ${f.saved ? 'readonly title="A saved field keeps its name: values are filed under it."' : ''} aria-label="Name">
                <select data-f="${i}" data-fk="type" aria-label="Type">${TYPES.map(([v, l]) => `<option value="${v}"${v === f.type ? ' selected' : ''}>${l}</option>`).join('')}</select>
                <span class="bd-teamf__mid"><input type="checkbox" data-f="${i}" data-fk="dated"${f.dated ? ' checked' : ''} aria-label="Changes over time"></span>
                <button type="button" class="bd-schema__rm" data-rmf="${i}" title="Remove this field">${icon('close')}</button>
                ${f.type === 'choice' ? `<span class="bd-teamf__vals"><span class="td-dim">Values</span>
                    <input type="text" data-f="${i}" data-fk="values" value="${esc((f.values || []).join(', '))}" placeholder="junior, senior" aria-label="Choice values"></span>` : ''}`).join('')}
        </div>` : '<div class="td-dim bd-schema__empty">No team fields yet.</div>'}`;

    const TABS = [['fields', 'Team fields', 'tune'], ['roles', 'Roles', 'badge'], ['teams', 'Teams', 'groups'], ['people', 'People', 'person']];
    const countOf = (t) => (t === 'fields' ? fields.length : t === 'roles' ? roles.length : t === 'teams' ? teams.length : people.length);

    let shell = null;
    const render = () => {
        if (!shell) {
            body.innerHTML = `<div class="td-tabs bd-tteam__tabs" role="tablist"></div><div class="bd-tteam__warn"></div><div class="bd-tteam__pane"></div>`;
            shell = { tabs: body.querySelector('.bd-tteam__tabs'), warn: body.querySelector('.bd-tteam__warn'), pane: body.querySelector('.bd-tteam__pane') };
        }
        shell.tabs.innerHTML = TABS.map(([t, label, ic]) => `<button type="button" class="td-tab${t === tab ? ' td-tab--on' : ''}" role="tab" aria-selected="${t === tab}" data-tab="${t}">
            ${icon(ic)} ${label}<span class="bd-tteam__n">${countOf(t) || ''}</span></button>`).join('');
        shell.warn.innerHTML = [...warnings.map((w) => `<div class="bd-schema__warn">${icon('warning')}<div>${esc(w)}</div></div>`),
            problem ? `<div class="bd-schema__warn">${icon('error')}<div>${esc(problem)}</div></div>` : ''].join('');
        const pane = shell.pane;
        const focusQ = document.activeElement?.dataset?.q != null;
        if (tab === 'fields') { pane.innerHTML = fieldsPane(); return; }
        if (tab === 'people') {
            const shownN = visiblePeople().length;
            pane.innerHTML = `<div class="bd-tteam__bar">
                <label class="bd-tteam__search">${icon('search')}<input type="search" id="bd-team-q" data-q="1" value="${esc(q)}" placeholder="Find by name, role or team" aria-label="Find a person"></label>
                <span class="td-dim">${shownN === people.length ? `${people.length} ${people.length === 1 ? 'person' : 'people'}` : `${shownN} of ${people.length}`}</span>
                <span class="td-spacer"></span>
                <button type="button" class="ea-btn" data-act="addperson">${icon('person_add')} Add person</button></div>
                ${notice ? `<div class="bd-team__notice" data-slot="notice" role="status">${esc(notice)}</div>` : '<div class="bd-team__notice" data-slot="notice" role="status" hidden></div>'}`;
            pane.append(peopleHost);
            peopleSheet.draw();
            if (focusQ) { const i = pane.querySelector('[data-q]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
            return;
        }
        const kind = tab === 'roles' ? 'role' : 'team';
        pane.innerHTML = `<div class="bd-tteam__bar"><span class="td-dim">${kind === 'role'
            ? 'A role can be assigned while nobody is picked yet; its values stand in for a person\'s.'
            : 'A team can be assigned while nobody is picked yet; its values stand in where a person and their role have none.'}</span></div>`;
        const host = kind === 'role' ? rolesHost : teamsHost;
        pane.append(host);
        (kind === 'role' ? rolesSheet : teamsSheet).draw();
    };

    /* ── the Team fields tab and the tabs ── */

    body.addEventListener('input', (e) => {
        const t = e.target;
        const d = t.dataset || {};
        if (d.q != null) { q = t.value; render(); return; }
        if (!d.fk || d.fk === 'type' || d.fk === 'dated') return;
        const before = snapshot();
        const f = fields[Number(d.f)];
        if (d.fk === 'values') f.values = t.value.split(',').map((v) => v.trim()).filter(Boolean);
        else if (d.fk === 'name') { f.name = keyOf(t.value); f.nameTouched = true; }
        else {
            f.label = t.value;
            if (!f.saved && !f.nameTouched) {
                f.name = keyOf(t.value);
                const n = body.querySelector(`[data-f="${d.f}"][data-fk="name"]`);
                if (n) n.value = f.name;
            }
        }
        undoStack.push(before);
        onChange();
    });
    body.addEventListener('change', (e) => {
        const t = e.target;
        const d = t.dataset || {};
        if (d.fk === 'type') change(() => { fields[Number(d.f)].type = t.value; });
        else if (d.fk === 'dated') change(() => { fields[Number(d.f)].dated = t.checked; datedChanged(fields[Number(d.f)]); });
    });
    /** A field turned dated or not: each member's value follows, as a list or as the value of today. */
    const datedChanged = (f) => {
        for (const m of [...people, ...roles, ...teams]) {
            const v = m.fields?.[f.name];
            if (v == null) continue;
            if (f.dated && !Array.isArray(v)) m.fields[f.name] = v === '' ? [] : [{ value: v }];
            else if (!f.dated && Array.isArray(v)) { const now = valueOn(v, today()) ?? v[v.length - 1]?.value; if (now == null || now === '') delete m.fields[f.name]; else m.fields[f.name] = now; }
        }
    };
    body.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b || !body.contains(b)) return;
        const d = b.dataset;
        if (d.tab) {
            peopleSheet.close(); rolesSheet.close(); teamsSheet.close();
            tab = d.tab;
            try { localStorage.setItem(TAB_KEY, tab); } catch { /* private mode */ }
            render();
            return;
        }
        if (d.act === 'addfield') { change(() => fields.push({ name: '', label: '', type: 'number', dated: false, values: [] })); body.querySelector(`[data-f="${fields.length - 1}"][data-fk="label"]`)?.focus(); }
        else if (d.rmf !== undefined) change(() => fields.splice(Number(d.rmf), 1));
        else if (d.act === 'addperson') {
            q = '';
            render();
            const open = peopleHost.querySelector('.bd-sheet__open .bd-sheet__c');
            open?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        }
    });

    /* ── loading and saving ── */

    const load = async () => {
        try {
            const j = await getJson('/project/team');
            fields = (j.team?.fields || []).map((f) => ({ ...f, values: [...(f.values || [])], dated: !!f.dated, saved: true }));
            roles = (j.team?.roles || []).map((r) => ({ ...r, fields: JSON.parse(JSON.stringify(r.fields || {})), saved: true }));
            teams = (j.team?.teams || []).map((r) => ({ ...r, fields: JSON.parse(JSON.stringify(r.fields || {})), saved: true }));
            planning = j.planning || null;
            warnings = j.warnings || [];
            // The roster as it is on disk: every key of an entry is kept.
            const p = await getJson('/project');
            const roster = Array.isArray(p.config?.collaborators) ? p.config.collaborators : [];
            people = roster.map((c) => ({ orig: c, name: String(c.name || ''), agent: String(c.agent || ''),
                fields: JSON.parse(JSON.stringify(c.fields || {})), roles: [...(c.roles || [])], teams: [...(c.teams || [])] }));
            undoStack.length = 0;
            notice = '';
            problem = '';
            loaded = state();
            render();
            onChange();
        } catch (err) {
            body.innerHTML = `<div class="td-dim">Could not load the team: ${esc(err?.message || String(err))}</div>`;
            shell = null;
        }
    };

    const dirty = () => loaded !== '' && state() !== loaded;

    /** A member's values without the empty ones, and dated lists without blank rows. */
    const pruned = (vals) => Object.fromEntries(Object.entries(vals || {})
        .filter(([k]) => fields.some((f) => f.name === k))
        .map(([k, v]) => [k, Array.isArray(v) ? v.filter((e) => String(e.value ?? '') !== '') : v])
        .filter(([, v]) => (Array.isArray(v) ? v.length : String(v ?? '') !== '')));
    const clean = (m) => ({ name: m.name, label: String(m.label || '').trim() || m.name, fields: pruned(m.fields) });

    const teamBody = () => JSON.stringify({
        fields: fields.filter((f) => f.name).map((f) => ({ name: f.name, label: String(f.label || '').trim() || f.name, type: f.type,
            values: f.type === 'choice' ? f.values : [], ...(f.dated ? { dated: true } : {}) })),
        roles: roles.filter((r) => r.name).map(clean),
        teams: teams.filter((r) => r.name).map(clean),
    });

    const savePeople = async () => {
        const roleNames = new Set(roles.map((r) => r.name));
        const teamNames = new Set(teams.map((t) => t.name));
        const list = people.filter((p) => p.name.trim()).map((p) => {
            const out = { ...(p.orig || {}), name: p.name.trim(), agent: AGENTS_ASSIGNABLE ? p.agent.trim() : '' };
            const f = pruned(p.fields);
            const r = (p.roles || []).filter((x) => roleNames.has(x));
            const t = (p.teams || []).filter((x) => teamNames.has(x));
            if (Object.keys(f).length) out.fields = f; else delete out.fields;
            if (r.length) out.roles = r; else delete out.roles;
            if (t.length) out.teams = t; else delete out.teams;
            return out;
        });
        const j = await getJson('/project/collaborators', { method: 'POST', body: JSON.stringify({ collaborators: list }) });
        // This window's pickers follow at once; the others hear it as a "team" event (live.js).
        applyRoster({ collaborators: j.collaborators, assignees: j.assignees });
    };

    const save = async () => {
        if (!dirty()) return;
        const teamChanged = JSON.stringify(JSON.parse(state()).fields) !== JSON.stringify(JSON.parse(loaded).fields)
            || JSON.stringify(JSON.parse(state()).roles) !== JSON.stringify(JSON.parse(loaded).roles)
            || JSON.stringify(JSON.parse(state()).teams) !== JSON.stringify(JSON.parse(loaded).teams);
        if (teamChanged) {
            // The fields, roles and teams first: a person's values must suit them.
            // One a person still holds is refused there; then the people go first
            // (their values for it cleared here), and the team after.
            let saved;
            try {
                saved = await getJson('/project/team', { method: 'POST', body: teamBody() });
            } catch (err) {
                if (!/still/.test(err.message)) throw err;
                await savePeople();
                saved = await getJson('/project/team', { method: 'POST', body: teamBody() });
            }
            // The assignee pickers offer the roles and teams this page now has.
            if (CONFIG && typeof CONFIG === 'object') CONFIG.team = saved.team;
        }
        await savePeople();
    };

    /**
     * The roster changed somewhere else: a record was assigned to somebody new,
     * or another window saved. Reload, unless this page holds edits of its own:
     * those are the user's work. A person added because a record was assigned
     * to them joins the unsaved list too, or Save (which sends the whole roster)
     * would take them off again.
     */
    const refresh = (payload = {}) => {
        if (!dirty()) return load();
        const added = String(payload.added || '').trim();
        if (added) {
            const entry = (payload.collaborators || []).find((c) => String(c?.name || '').trim().toLowerCase() === added.toLowerCase());
            if (!people.some((p) => p.name.trim().toLowerCase() === added.toLowerCase())) {
                people.push({ orig: entry || null, name: entry?.name || added, agent: entry?.agent || '', fields: JSON.parse(JSON.stringify(entry?.fields || {})),
                    roles: [...(entry?.roles || [])], teams: [...(entry?.teams || [])] });
            }
            notice = `${added} was just added to the team, because a record was assigned to them. `
                + 'They are in your list below too; your other unsaved changes are still here.';
        } else {
            notice = 'The team was changed somewhere else. Your unsaved changes are still here, '
                + 'so this list was not updated. Saving now replaces the team with your list. To see the new list, discard your changes.';
        }
        render();
        onChange();
        return Promise.resolve();
    };

    return {
        body, load, save, dirty, refresh,
        destroy: () => { peopleSheet.close(); rolesSheet.close(); teamsSheet.close(); },
    };
}
