/**
 * ticketdesk/automation_runs.js — starting the project's automations from the
 * page (STORY-0078, docs/automations.md).
 *
 * An automation is a script or an API call, defined in project.json and run by
 * the bridge (server/Automations.cs) — never by the page: the page only asks.
 * A flow's "Run an automation" step asks in one of two ways:
 *
 *   WITHOUT WAITING, the run is QUEUED in the action's patch (`automations`)
 *   and started by the patch functions (data.js patchBug, backlog_data.js
 *   patchItem) only once the save has succeeded — so a cancelled or refused
 *   action starts nothing. How it went reaches the page later, as an
 *   `automation` event (live.js), and a failure as an alert (alerts.js).
 *
 *   WAITING, the flow asks while it runs (workflow.js runFlow) and waits for
 *   the answer. A failure stops the action, and nothing is saved; what the run
 *   printed is the step's answer for later steps.
 *
 * This module is small on purpose: workflow.js and the patch functions load it
 * on every page, and Settings › Automations (automations_page.js) is the large
 * part.
 */

import { CONFIG, apiUrl } from './instance.js';

/** The project's automations, as project.json holds them. */
export const configuredAutomations = () => (Array.isArray(CONFIG?.automations) ? CONFIG.automations : []);

/** Replace the live list — after a save in Settings, or in a test. */
export function setAutomations(list) {
    if (CONFIG && typeof CONFIG === 'object') CONFIG.automations = Array.isArray(list) ? list : [];
}

async function postRun(body) {
    const res = await fetch(apiUrl('/automations/run'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => null);
    return j || { ok: false, outcome: 'error', error: `the run could not be started (HTTP ${res.status})` };
}

/**
 * Run an automation now and wait for it. Resolves the bridge's answer —
 * `{ok, outcome, error, output, runId}` — whether the run worked or not.
 * @param {object} o
 * @param {string} o.automation   its id
 * @param {'bugs'|'backlog'} [o.store]  the record's store, when there is a record
 * @param {number} [o.id]          the record's number
 * @param {object} [o.params]      name → value, already filled in
 * @param {string} [o.event]       'flow', or 'test' from Settings
 */
export function runAutomationNow({ automation, store, id, params = {}, event = 'flow' }) {
    return postRun({ automation, ...(store && Number(id) > 0 ? { store, id: Number(id) } : {}), params, event, wait: true });
}

/**
 * Start the runs a saved action queued, one by one, without waiting for any.
 * Called by the patch functions after the save; what happens next is in the
 * log, and a failure is an alert.
 */
export function startAutomationRuns(store, id, runs) {
    for (const r of Array.isArray(runs) ? runs : []) {
        if (!r?.automation) continue;
        postRun({ automation: r.automation, store, id: Number(id), params: r.params || {}, event: 'flow', wait: false })
            .then((j) => {
                if (!j || j.ok !== false) return;
                // Refused before it ran (no such automation or record any more):
                // the bridge logged nothing, so this toast is the only trace.
                console.warn(`[bugdesk] automation ${r.automation}: ${j.error}`);
                globalThis.window?.__bugdesk?.eventBus?.emit?.('toast:show', {
                    type: 'warn', title: 'An automation did not start', message: `${r.automation}: ${j.error || 'refused'}`,
                    persistent: true, namespace: 'automations',
                });
            })
            .catch((err) => console.warn(`[bugdesk] automation ${r.automation} could not be started`, err));
    }
}

/**
 * What a waited run gives later steps: its output, trimmed, as
 * `${input.<step>}`; and when that output is a JSON object, each top-level
 * field as `${input.<step>.<field>}` — text as it is, anything else as JSON.
 */
export function outputInputs(stepId, output) {
    const text = String(output ?? '').trim();
    const out = { [stepId]: text };
    let parsed = null;
    try { parsed = text.startsWith('{') ? JSON.parse(text) : null; } catch { parsed = null; }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
            out[`${stepId}.${k}`] = typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v);
        }
    }
    return out;
}

/**
 * The error a waited run that failed stops its action with. A script that is
 * not allowed on this machine also offers the way to the page where it can be:
 * Settings › Automations.
 */
export function automationFailed(label, answer) {
    const why = answer?.error || answer?.outcome || 'it failed';
    const err = new Error(`“${label}” did not work, so nothing was saved: ${why}`);
    err.automation = answer;
    if (answer?.outcome === 'not-allowed') {
        const bus = globalThis.window?.__bugdesk?.eventBus;
        bus?.emit?.('toast:show', {
            type: 'warn', title: 'Not allowed on this machine', message: why, persistent: true, namespace: 'automations',
            actions: [{ label: 'Open Settings › Automations',
                handler: () => import('./settings_content.js').then((m) => m.openSettings('automations')) }],
        });
    }
    return err;
}
