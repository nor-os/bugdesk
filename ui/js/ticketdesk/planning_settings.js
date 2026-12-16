/**
 * ticketdesk/planning_settings.js — Settings › Planning (STORY-0086).
 *
 * The project's currency and the unit effort is counted in, and the one button
 * that sets the project up for allocations: the Allocation and Booking types,
 * Effort / Cost / Actual / Remaining on the types that hold work, a dated day
 * rate and capacity on the team. Setting up only ADDS what is not there yet —
 * a project that already has an `effort` field keeps its own — and everything
 * it adds is the project's to change after, in Record types and Team.
 */

import { esc } from './data.js';
import { appName } from '../core/app_identity.js';
import { apiUrl } from './instance.js';
import { pageBar, projectFoot } from './page_bar.js';
import { setSchema } from './schema.js';
import { setPlanning } from './planning.js';

const icon = (name) => `<span class="material-symbols-outlined">${name}</span>`;

async function call(path, init) {
    const res = await fetch(apiUrl(path), { headers: { accept: 'application/json', 'content-type': 'application/json' }, ...init });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(j?.error || `HTTP ${res.status}`);
    return j;
}

/**
 * @param {HTMLElement} el
 * @param {{ eventBus?: object, actions?: HTMLElement }} [o]
 * @returns {() => void} cleanup
 */
export function mountPlanning(el, { eventBus = null, actions = null, reload = null } = {}) {
    let enabled = false;
    let cur = { currency: 'EUR', unit: 'day', hoursPerDay: 8 };
    let loaded = '';
    let busy = false;
    let note = '';

    const wrap = document.createElement('div');
    wrap.className = 'bd-proj bd-plan';
    const body = document.createElement('div');
    body.className = 'bd-team__roster bd-surface';
    wrap.append(body);
    wrap.insertAdjacentHTML('beforeend', projectFoot());

    const dirty = () => enabled && JSON.stringify(cur) !== loaded;

    const render = () => {
        body.innerHTML = `
            <div class="bd-schema__shead"><h4>Planning</h4></div>
            ${enabled ? '' : `<p class="bd-team__hint" style="margin-top:0">Planning is off: nothing in this project counts effort or cost. Turning it on changes no record. It adds:</p>
                <ul class="bd-plan__adds">
                    <li>${icon('event_available')} <b>Allocation</b>: who works on an epic, story or task, and how much, by day, month or year. It has no lifecycle of its own.</li>
                    <li>${icon('history')} <b>Booking</b>: the effort actually spent, entered with <i>Log effort</i> on the record.</li>
                    <li>${icon('function')} <b>Effort</b>, <b>Cost</b>, <b>Actual</b>, <b>Actual cost</b> and <b>Remaining</b>: calculated fields on projects, epics, stories and tasks. They roll up from children to parents.</li>
                    <li>${icon('group')} <b>Day rate</b> and <b>Capacity</b> on the team, each valid from one date to another.</li>
                </ul>
                <p class="td-dim bd-team__hint">What is already there is kept. Change or remove any of it afterwards in Record types and Team.</p>`}
            <div class="bd-plan__grid">
                <label for="bd-plan-cur">Currency</label>
                <input id="bd-plan-cur" type="text" class="td-mono" data-k="currency" value="${esc(cur.currency)}" maxlength="3" placeholder="EUR">
                <span class="td-dim">Three letters (ISO 4217): EUR, USD, CHF, GBP. Every rate and cost is in it.</span>
                <label for="bd-plan-unit">Effort is counted in</label>
                <select id="bd-plan-unit" data-k="unit">
                    <option value="day"${cur.unit === 'day' ? ' selected' : ''}>Days</option>
                    <option value="hour"${cur.unit === 'hour' ? ' selected' : ''}>Hours</option></select>
                <span class="td-dim">What a number in an allocation's effort means. A day rate is per day either way.</span>
                <label for="bd-plan-hpd">Hours in a day</label>
                <input id="bd-plan-hpd" type="number" min="1" max="24" step="0.5" data-k="hoursPerDay" value="${esc(String(cur.hoursPerDay))}">
                <span class="td-dim">How effort in hours becomes days, for the cost.</span>
            </div>
            ${enabled ? `<p class="td-dim bd-team__hint">Planning is on. ${esc(note)}</p>`
                : `<div class="bd-plan__go"><button type="button" class="ea-btn ea-btn--primary" data-act="enable"${busy ? ' disabled' : ''}>${icon('event_available')} Turn planning on</button>
                    ${note ? `<span class="bd-plan__err" role="alert">${esc(note)}</span>` : ''}</div>`}`;
    };

    const read = () => {
        const v = (k) => body.querySelector(`[data-k="${k}"]`)?.value ?? '';
        cur = { currency: v('currency').trim().toUpperCase(), unit: v('unit'), hoursPerDay: Number(v('hoursPerDay')) || 8 };
    };

    const load = async () => {
        try {
            const j = await call('/project/planning');
            enabled = !!j.enabled;
            if (j.planning) cur = { ...cur, ...j.planning };
            loaded = JSON.stringify(cur);
            note = '';
            render();
            sync();
        } catch (err) {
            body.innerHTML = `<div class="td-dim">Could not load the planning settings: ${esc(err?.message || String(err))}</div>`;
        }
    };

    /** Save, and with `install` set the project up first. */
    const save = async (install) => {
        read();
        busy = true; note = ''; sync();
        try {
            const j = await call('/project/planning', { method: 'POST', body: JSON.stringify({ planning: cur, ...(install ? { install: true } : {}) }) });
            setPlanning({ enabled: true, ...j.planning });
            if (install) {
                // New types and fields: every list, picker and page that read
                // the table when it loaded must read it again, as after a save
                // in Record types that adds a type.
                const s = await call('/project/schema');
                setSchema(s.schema);
                eventBus?.emit?.('toast:show', { type: 'info', message: `Planning is on: Allocation and Booking are ready under epics, stories and tasks. ${appName()} reloads to use them.` });
                busy = false;
                (reload || (() => window.location.reload()))();
                return;
            } else {
                eventBus?.emit?.('toast:show', { type: 'info', message: 'Planning saved.' });
            }
            await load();
        } catch (err) {
            note = `Not saved: ${err?.message || err}`;
            render();
        }
        busy = false;
        sync();
    };

    const bar = pageBar(actions, wrap, (act) => (act === 'discard' ? load() : save(false)));
    const sync = () => bar.sync({ dirty: dirty(), busy, note: enabled ? note : '' });

    body.addEventListener('input', () => { if (!enabled) return; read(); sync(); });
    body.addEventListener('change', () => { if (!enabled) return; read(); sync(); });
    body.addEventListener('click', (e) => { if (e.target.closest('[data-act="enable"]')) save(true); });

    render();
    sync();
    load();
    el.replaceChildren(wrap);
    return () => bar.remove();
}
