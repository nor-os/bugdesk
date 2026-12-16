/**
 * ticketdesk/automations_page.js — Settings › Automations (STORY-0078).
 *
 * The project's automations — a script to start, or an API to call — listed,
 * added, edited and removed, and saved to `.bugdesk/project.json` with the
 * page's own Save (POST /api/project/automations, checked whole by the bridge:
 * server/Automations.cs). docs/automations.md is the long account.
 *
 * WHAT THIS PAGE IS CAREFUL ABOUT. A script — and an API call that sends one
 * of this machine's secrets — runs on this machine only once somebody here
 * allows it, so each shows what it runs EXACTLY, says in plain words when it
 * is not allowed yet, or was changed since it was allowed, and what allowing
 * covers. Allow sends the hash of what the page showed (the bridge refuses
 * one without it), so a command or script that changed underneath (a pull)
 * is not allowed unseen. Allow,
 * Disallow and Test run act on what is SAVED: with unsaved edits the page
 * says to save first. Behind a host with several people, allowing is the
 * host's, and the page shows the line to add to its projects.toml instead.
 *
 * Test run runs one automation against a record you pick (item_picker.js), or
 * none, with a value for each param it reads; closing either question runs
 * nothing. And
 * Recent runs lists this machine's last runs, redrawn as each one ends (the
 * `automation` event, live.js).
 *
 * TRIGGERS (STORY-0079) run an automation on their own when something happens
 * to a record: it is created, its status or assignee changes, or somebody
 * comments. They are listed under the automations, edited here, and saved
 * with them in the same Save (`triggers` in project.json), so a trigger and
 * the automation it runs can never be saved apart. Each card says what it
 * fires on in a sentence, and the same checks the bridge makes on save
 * (server/Triggers.cs) show on the card as soon as the draft breaks one.
 */

import { CONFIG, IS_TRACKER_COPY, apiUrl, ev } from './instance.js';
import { esc } from './data.js';
import { pageBar, projectFoot } from './page_bar.js';
import { runAutomationNow, setAutomations } from './automation_runs.js';
import { recordTypes } from './schema.js';

const icon = (name) => `<span class="material-symbols-outlined">${name}</span>`;

async function getJson(path) {
    const res = await fetch(apiUrl(path), { headers: { accept: 'application/json' } });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(j?.error || `GET ${path} → ${res.status}`);
    return j;
}

async function postJson(path, body) {
    const res = await fetch(apiUrl(path), {
        method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body ?? {}),
    });
    const j = await res.json().catch(() => null);
    return { ok: res.ok && j?.ok !== false, status: res.status, body: j || {} };
}

/** "3 s", "420 ms" — how long a run took. */
const took = (ms) => (ms == null ? '' : ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10000 ? 0 : 1)} s` : `${ms} ms`);

/** "today 14:02", "12 Dec 09:30" — when a run happened. */
function when(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? `today ${hm}` : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${hm}`;
}

const OUTCOME = {
    ok: ['Worked', 'ok'], failed: ['Failed', 'bad'], timeout: ['Timed out', 'bad'], error: ['Failed', 'bad'],
    'not-allowed': ['Not allowed here', 'warn'], off: ['Automations off', 'warn'], busy: ['Not started: busy', 'warn'],
    skipped: ['Skipped', 'warn'],
};

/* ── triggers (STORY-0079) ───────────────────────────────────────── */

/** The four record events, as a trigger names them and as a person reads them. */
export const TRIGGER_EVENTS = [
    ['created', 'A record is created'],
    ['status-changed', 'Its status changes'],
    ['assignee-changed', 'It is assigned to somebody else'],
    ['commented', 'Somebody comments on it'],
];
const STORE_WORD = { bugs: 'bug store', backlog: 'backlog' };

/** A string or a list, as a list; "any" or nothing is empty (as the bridge reads it). */
const words = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() && v.trim() !== 'any' ? [v] : [])
    .map((x) => String(x).trim()).filter(Boolean);

/**
 * The stores this project really has: a tracker has only its backlog, and a
 * project may have only one of the two (store.hasBugs / hasBacklog, as
 * storeHas in core/app_identity.js reads them). The trigger form offers these
 * and no other, and its checks match the bridge's on save.
 * @param {object} [config]  the page's config (instance.js CONFIG)
 */
export function triggerStores(config = CONFIG) {
    if (IS_TRACKER_COPY || config?.mode === 'tracker') return ['backlog'];
    const store = config?.store;
    return ['bugs', 'backlog'].filter((s) => !store || (s === 'bugs' ? store.hasBugs !== false : store.hasBacklog !== false));
}
const storesHere = () => triggerStores();

/**
 * "a" or "an", by how the word sounds as it starts, not how it is spelled. A
 * "u" followed by one consonant and a vowel is said "you" (use case, user
 * story, unit, unique), so it takes "a", except "un" before a vowel, which is
 * the prefix (unassigned, unanswered). A few common words go against their
 * spelling: a silent "h" (an hour), a "w" sound (a one-off), a "you" sound (a
 * European). Other vowels take "an".
 */
export function article(word) {
    const w = String(word || '').toLowerCase();
    if (/^(hour|honest|honou?r|heir)/.test(w)) return 'an';
    if (/^(one\b|once|eu|uni)/.test(w)) return 'a';
    if (/^un[aeiou]/.test(w)) return 'an';
    if (/^u[^aeiou][aeiou]/.test(w)) return 'a';
    return /^[aeiou]/.test(w) ? 'an' : 'a';
}

/**
 * What a type is called in a sentence: its label where that says more than its
 * name (QA task), else its name. Looked up in the trigger's own store only:
 * both stores may have a type of the same name with different labels (the
 * bug store's "task" is a Chore, the backlog's a Task). Inside a sentence a
 * label starts in lower case ("a chore"), unless it starts with an
 * abbreviation ("a QA task").
 */
function typeWord(name, typesOf, store) {
    const stores = store === 'bugs' || store === 'backlog' ? [store] : ['bugs', 'backlog'];
    for (const s of stores) {
        let list = [];
        try { list = typesOf(s) || []; } catch { list = []; }
        const ty = list.find((x) => x?.name === name);
        if (ty?.label && ty.label.toLowerCase() !== name.toLowerCase()) {
            return /^[A-Z][A-Z]/.test(ty.label) ? ty.label : ty.label.charAt(0).toLowerCase() + ty.label.slice(1);
        }
        if (ty) break;
    }
    return name;
}

/**
 * What a trigger fires on, in one sentence: "When a bug's status changes from
 * open to testing", "When an epic is created". `automations` names the
 * automation it runs.
 */
export function describeTrigger(t, automations = [], typesOf = recordTypes) {
    const types = words(t?.types).map((n) => typeWord(n, typesOf, t?.store));
    const what = types.length ? `${article(types[0])} ${types.join(' or ')}` : t?.store ? `a record in the ${STORE_WORD[t.store] || t.store}` : 'a record';
    const from = words(t?.from), to = words(t?.to);
    const change = t?.event === 'created' ? `${what} is created`
        : t?.event === 'status-changed' ? `${what}'s status changes${from.length ? ` from ${from.join(' or ')}` : ''}${to.length ? ` to ${to.join(' or ')}` : ''}`
            : t?.event === 'assignee-changed' ? `${what} is assigned to somebody else`
                : t?.event === 'commented' ? `somebody comments on ${what}` : `${what} … (unknown event '${t?.event || ''}')`;
    const a = automations.find((x) => x?.id === t?.automation);
    return `When ${change}, run ${a ? a.label || a.id : `'${t?.automation || '?'}'`}`;
}

/**
 * Why a trigger cannot be saved, as the bridge would say it (server/Triggers.cs
 * Check): the event is known, the store and the types are this project's, the
 * statuses belong to the types, the automation exists, the params are
 * well-formed templates over the record and the event.
 * @param {object} t
 * @param {object} o
 * @param {object[]} o.automations   the draft's
 * @param {(store: string) => {name: string, statuses: {name: string}[]}[]} [o.typesOf]
 * @param {string[]} [o.stores]
 * @param {object[]} [o.triggers]    every trigger in the draft, for the id's uniqueness
 */
export function triggerProblems(t, { automations = [], typesOf = recordTypes, stores = storesHere(), triggers = [] } = {}) {
    const out = [];
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(String(t?.id || ''))) out.push(`the id '${t?.id || ''}' must start with a letter or digit and use only a-z, 0-9 and -.`);
    else if (triggers.filter((x) => x?.id === t.id).length > 1) out.push(`two triggers have the id '${t.id}'.`);
    if (!TRIGGER_EVENTS.some(([e]) => e === t?.event)) out.push(`the event is one of ${TRIGGER_EVENTS.map(([e]) => e).join(', ')}, not '${t?.event || ''}'.`);
    const store = t?.store && t.store !== 'any' ? t.store : '';
    if (store && !stores.includes(store)) out.push(`this project has no ${STORE_WORD[store] || store}.`);
    const inStores = store ? [store] : stores;
    const known = inStores.flatMap((s) => typesOf(s) || []);
    const types = words(t?.types);
    for (const ty of types) if (!known.some((k) => k.name === ty)) out.push(`there is no type '${ty}' in ${store ? `the ${store}` : 'this project'}.`);
    const chosen = types.length ? known.filter((k) => types.includes(k.name)) : known;
    for (const side of ['from', 'to']) {
        const sts = words(t?.[side]);
        if (!sts.length) continue;
        if (t?.event !== 'status-changed') { out.push(`'${side}' is only for a status change.`); continue; }
        for (const st of sts) {
            if (!chosen.some((k) => (k.statuses || []).some((s) => s.name === st))) {
                out.push(`no ${types.length ? types.join(' or ') : 'record here'} has the status '${st}'.`);
            }
        }
    }
    if (!t?.automation) out.push('say which automation it runs.');
    else if (!automations.some((a) => a?.id === t.automation)) out.push(`it runs the automation '${t.automation}', which this project does not have.`);
    for (const [k, v] of Object.entries(t?.params || {})) {
        if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(k)) { out.push(`the param name '${k}' must start with a letter and use only letters, digits, _ and -.`); continue; }
        for (const m of String(v).matchAll(/\$\{([^}]*)(\}?)/g)) {
            const inner = m[1].trim();
            const [scope, ...rest] = inner.split('.');
            if (!m[2]) out.push(`the param ${k}: '\${${inner}' is not closed with }.`);
            else if (!['record', 'event'].includes(scope) || !rest.join('.')) out.push(`the param ${k}: \${${inner}} is not something to insert here; use \${record.…} or \${event.…}.`);
            else if (scope === 'event' && !['name', 'from', 'to', 'trigger'].includes(rest.join('.'))) out.push(`the param ${k}: \${${inner}}: an event has \${event.name}, \${event.from}, \${event.to}, \${event.trigger}.`);
        }
    }
    return out;
}

/** A new trigger's id, from what it fires on, unique among `list`. */
export function newTriggerId(t, list = []) {
    const base = [t?.event === 'status-changed' && words(t?.to)[0] ? `to-${words(t.to)[0]}` : t?.event || 'trigger', t?.automation]
        .filter(Boolean).join('-').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'trigger';
    const taken = new Set(list.map((x) => x?.id));
    if (!taken.has(base)) return base;
    let n = 2;
    while (taken.has(`${base}-${n}`)) n++;
    return `${base}-${n}`;
}

/**
 * Ask for one trigger's settings. Resolves the trigger, or null when cancelled.
 * The types offered follow the store, and the statuses the types.
 */
async function editTrigger(t, automations, list) {
    const { openForm } = await import('@flexdesk/widgets');
    const stores = storesHere();
    const typeOptions = (store) => {
        const seen = new Map();
        for (const s of store ? [store] : stores) for (const ty of recordTypes(s)) if (!seen.has(ty.name)) seen.set(ty.name, { value: ty.name, label: ty.label || ty.name });
        return [...seen.values()];
    };
    const statusOptions = (store, types) => {
        const seen = new Map();
        for (const s of store ? [store] : stores) {
            for (const ty of recordTypes(s)) {
                if (types.length && !types.includes(ty.name)) continue;
                for (const st of ty.statuses || []) if (!seen.has(st.name)) seen.set(st.name, { value: st.name, label: st.label || st.name });
            }
        }
        return [...seen.values()];
    };
    const store0 = t?.store && t.store !== 'any' ? t.store : '';
    const types0 = words(t?.types);
    const paramLines = Object.entries(t?.params || {}).map(([k, v]) => `${k}: ${v}`).join('\n');
    const r = await openForm({
        title: t ? `Edit trigger ${t.id}` : 'New trigger',
        fields: [
            { name: 'event', label: 'When', type: 'select', required: true, options: TRIGGER_EVENTS.map(([value, label]) => ({ value, label })) },
            { name: 'store', label: 'In', type: 'select', options: [{ value: '', label: 'Any store' },
                ...stores.map((s) => ({ value: s, label: s === 'bugs' ? 'The bug store' : 'The backlog' }))] },
            { name: 'types', label: 'Types', type: 'checklist', options: typeOptions(store0), hint: 'None picked: any type.' },
            { name: 'from', label: 'From status', type: 'checklist', options: statusOptions(store0, types0), hint: 'None picked: any status.' },
            { name: 'to', label: 'To status', type: 'checklist', options: statusOptions(store0, types0), hint: 'None picked: any status.' },
            { name: 'automation', label: 'Run', type: 'select', required: true,
              options: automations.map((a) => ({ value: a.id, label: a.label || a.id })) },
            { name: 'params', label: 'Params, one per line', type: 'textarea', rows: 3, placeholder: 'why: ${event.from} to ${event.to}',
              hint: 'name: value. A value may insert ${record.title}, ${record.ref} (or any other field of the record), ${event.name}, ${event.from}, ${event.to} and ${event.trigger}.' },
            { name: 'external', label: 'Also when the file changes outside BugDesk (an agent editing it, a git pull)', type: 'checkbox' },
            { name: 'enabled', label: 'On', type: 'checkbox' },
        ],
        defaults: {
            event: t?.event || 'status-changed', store: store0, types: types0, from: words(t?.from), to: words(t?.to),
            automation: t?.automation || automations[0]?.id || '', params: paramLines,
            external: !!t?.external, enabled: t ? t.enabled !== false : true,
        },
        onFieldChange: (name, _value, f) => {
            if (name == null || name === 'event') {
                const status = f.get('event') === 'status-changed';
                f.setVisible('from', status);
                f.setVisible('to', status);
            }
            if (name === 'store') f.setOptions('types', typeOptions(f.get('store')));
            if (name === 'store' || name === 'types') {
                const opts = statusOptions(f.get('store'), f.get('types') || []);
                f.setOptions('from', opts);
                f.setOptions('to', opts);
            }
        },
        submitLabel: t ? 'Done' : 'Add',
    });
    if (!r) return null;
    const out = { id: t?.id || '', event: r.event, automation: r.automation };
    if (r.store) out.store = r.store;
    const types = words(r.types);
    if (types.length) out.types = types;
    if (r.event === 'status-changed') {
        const from = words(r.from), to = words(r.to);
        if (from.length) out.from = from.length === 1 ? from[0] : from;
        if (to.length) out.to = to.length === 1 ? to[0] : to;
    }
    const params = parseHeaders(r.params);
    if (Object.keys(params).length) out.params = params;
    if (r.external) out.external = true;
    out.enabled = !!r.enabled;
    if (!out.id) out.id = newTriggerId(out, list);
    return out;
}

/** A script's allowance on this machine, in words. */
const STATE = {
    allowed: ['Allowed on this machine', 'ok', 'check_circle'],
    'not-allowed': ['Not allowed on this machine. It will not run here until you allow it.', 'warn', 'block'],
    changed: ['Changed since it was allowed. It will not run here until you allow it again.', 'warn', 'published_with_changes'],
};

/**
 * The secrets an API call inserts, and where: [{ name, where }], where is "the
 * address", "the header X" or "the body". The card shows them, so whoever
 * allows a call sees which of this machine's secrets it sends, and where to —
 * a commit that adds one to an allowed call shows up as more than "changed".
 */
export function secretsSent(a) {
    const out = [];
    const look = (text, where) => {
        for (const m of String(text || '').matchAll(/\$\{\s*env\.([^}\s]*)\s*\}/g)) {
            if (!out.some((x) => x.name === m[1] && x.where === where)) out.push({ name: m[1], where });
        }
    };
    if (a?.kind !== 'http') return out;
    look(a.url, 'the address');
    for (const [k, v] of Object.entries(a.headers || {})) look(v, `the header ${k}`);
    look(a.body, 'the body');
    return out;
}

/** "Name: value" lines, as the headers box shows them. */
const headerLines = (h) => Object.entries(h && typeof h === 'object' ? h : {}).map(([k, v]) => `${k}: ${v}`).join('\n');
function parseHeaders(text) {
    const out = {};
    for (const line of String(text || '').split('\n')) {
        const at = line.indexOf(':');
        if (at <= 0) continue;
        out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
    return out;
}

/** A new automation's id from its name, unique among `list`. */
export function newAutomationId(label, list = []) {
    const base = String(label || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'automation';
    const taken = new Set(list.map((a) => a?.id));
    if (!taken.has(base)) return base;
    let n = 2;
    while (taken.has(`${base}-${n}`)) n++;
    return `${base}-${n}`;
}

/**
 * Ask for one automation's settings. Resolves the automation, or null when
 * cancelled. `kind` is 'script' or 'http'.
 */
async function editAutomation(a, kind, list) {
    const { openForm } = await import('@flexdesk/widgets');
    const isNew = !a;
    const common = [
        { name: 'label', label: 'Name', type: 'text', required: true, placeholder: kind === 'script' ? 'Tell the build box' : 'Post to chat' },
        { name: 'timeout', label: 'Timeout (seconds)', type: 'number', min: 1, max: 300, hint: 'It is stopped after this long. 30 if left empty, at most 300.' },
    ];
    const fields = kind === 'script' ? [
        common[0],
        { name: 'command', label: 'Program', type: 'text', required: true, placeholder: 'node',
          hint: 'Started directly, never through a shell. A bare name is found on PATH; a path is from the project\'s root.' },
        { name: 'args', label: 'Arguments, one per line', type: 'textarea', rows: 5, placeholder: 'scripts/notify.mjs\n${record.ref}\n${param.why}',
          hint: 'Each line is one argument, passed as it is. ${record.title}, ${record.ref}, ${param.name} are filled in per run.' },
        common[1],
    ] : [
        common[0],
        { name: 'method', label: 'Method', type: 'select', options: ['POST', 'PUT', 'PATCH', 'GET', 'DELETE'].map((m) => ({ value: m, label: m })) },
        { name: 'url', label: 'Address', type: 'text', required: true, placeholder: 'https://example.com/hook?ref=${record.ref}',
          hint: 'http or https. A value put in the address is escaped; ${env.BUGDESK_SECRET_…} inserts a secret from this machine.' },
        { name: 'headers', label: 'Headers, one per line', type: 'textarea', rows: 3, placeholder: 'Authorization: Bearer ${env.BUGDESK_SECRET_TOKEN}' },
        { name: 'body', label: 'Body', type: 'textarea', rows: 5, placeholder: '{"text": "${record.ref} is ${record.status}"}',
          hint: 'Left empty, it sends the record and the params as JSON. In a JSON body, put each ${…} inside quotes.' },
        common[1],
    ];
    const r = await openForm({
        title: isNew ? (kind === 'script' ? 'New script' : 'New API call') : `Edit ${a.label || a.id}`,
        fields,
        defaults: {
            label: a?.label || '', timeout: a?.timeout ?? '', command: a?.command || '', args: (a?.args || []).join('\n'),
            method: a?.method || 'POST', url: a?.url || '', headers: headerLines(a?.headers), body: a?.body || '',
        },
        submitLabel: isNew ? 'Add' : 'Done',
    });
    if (!r) return null;
    const out = { ...(a || {}), id: a?.id || newAutomationId(r.label, list), label: String(r.label || '').trim(), kind };
    const t = Number(r.timeout);
    if (r.timeout !== '' && r.timeout != null && Number.isFinite(t)) out.timeout = t; else delete out.timeout;
    if (kind === 'script') {
        out.command = String(r.command || '').trim();
        out.args = String(r.args || '').split('\n').map((s) => s.replace(/\r$/, '')).filter((s) => s.length > 0);
    } else {
        out.method = r.method || 'POST';
        out.url = String(r.url || '').trim();
        const headers = parseHeaders(r.headers);
        if (Object.keys(headers).length) out.headers = headers; else delete out.headers;
        if (String(r.body || '').trim()) out.body = r.body; else delete out.body;
    }
    return out;
}

/** Pick the record a test run is about, from every store here. Null: closed. */
async function pickRecord() {
    const [{ openRecordPicker }, { storesAvailable }] = await Promise.all([import('./item_picker.js'), import('./records.js')]);
    const picked = await openRecordPicker({ title: 'Test against which record?', stores: storesAvailable() });
    return picked?.target ? { store: picked.target.store, id: picked.target.id, title: picked.title || '' } : null;
}

/** The `${param.<name>}` an automation reads, in the order it names them. */
export function paramNames(a) {
    const texts = [...(a?.args || []), a?.url || '', a?.body || '', ...Object.values(a?.headers || {})];
    const out = [];
    for (const t of texts) {
        for (const m of String(t).matchAll(/\$\{\s*param\.([A-Za-z][A-Za-z0-9_-]*)/g)) if (!out.includes(m[1])) out.push(m[1]);
    }
    return out;
}

/**
 * Ask what a test run is about: a record or none, and a value for each param
 * the automation reads. Null when cancelled — closing the record picker too:
 * an allowed script does real work, so closing must not run it.
 */
async function askTestRun(a) {
    const { openForm } = await import('@flexdesk/widgets');
    const names = paramNames(a);
    const r = await openForm({
        title: `Test run: ${a.label || a.id}`,
        fields: [
            { name: 'record', label: 'Record', type: 'select', options: [
                { value: 'pick', label: 'A record I pick next' }, { value: 'none', label: 'No record' }],
              hint: 'It really runs: a script does what it does, an API call is really sent.' },
            ...names.map((n) => ({ name: `param_${n}`, label: `Param ${n}`, type: 'text', hint: `What \${param.${n}} is in this run.` })),
        ],
        defaults: { record: 'pick' },
        submitLabel: 'Run',
    });
    if (!r) return null;
    const params = Object.fromEntries(names.map((n) => [n, String(r[`param_${n}`] ?? '')]));
    if (r.record === 'none') return { rec: null, params };
    const rec = await pickRecord();
    return rec ? { rec, params } : null;
}

/**
 * Settings › Automations, on the page, with its own Save.
 * @param {HTMLElement} el
 * @param {object} [o]
 * @param {object} [o.eventBus]
 * @param {HTMLElement} [o.actions]  the page header's slot for the Save bar
 * @returns {Promise<() => void>} cleanup
 */
export async function mountAutomationsPage(el, { eventBus = null, actions = null } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'bd-proj bd-auto';
    const body = document.createElement('div');
    body.className = 'bd-auto__body bd-surface';
    let info = null;          // GET /api/automations: states, command lines, off, hostManaged
    let list = [];            // the draft, as project.json holds it
    let triggers = [];        // the draft's triggers (STORY-0079), saved with it
    let base = '{"a":[],"t":[]}';
    let runs = [];
    let problems = [];
    let busy = false;
    let note = '';
    let lastTest = null;      // {id, answer}

    const snapshot = () => JSON.stringify({ a: list, t: triggers });
    const dirty = () => snapshot() !== base;
    const bar = pageBar(actions, wrap, async (act) => {
        if (act === 'discard') { ({ a: list, t: triggers } = JSON.parse(base)); problems = []; render(); return; }
        await save();
    });
    const sync = () => bar.sync({ dirty: dirty(), busy });

    async function load() {
        info = await getJson('/automations');
        list = Array.isArray(info.config) ? info.config : [];
        triggers = Array.isArray(info.triggers) ? info.triggers : [];
        base = snapshot();
        setAutomations(list);
        await loadRuns();
    }
    async function loadRuns() {
        try { runs = (await getJson('/automations/runs')).runs || []; } catch { runs = []; }
    }

    async function save() {
        busy = true; sync();
        const r = await postJson('/project/automations', { automations: list, triggers });
        busy = false;
        if (!r.ok) {
            problems = r.body.problems || [r.body.error || `saving failed (${r.status})`];
            render();
            return false;
        }
        problems = [];
        info = r.body;
        list = Array.isArray(info.config) ? info.config : list;
        triggers = Array.isArray(info.triggers) ? info.triggers : triggers;
        base = snapshot();
        // The flow editor's step picker offers what was just saved.
        setAutomations(list);
        eventBus?.emit?.('toast:show', { type: 'info', message: 'Automations saved.' });
        render();
        return true;
    }

    const savedState = (id) => info?.automations?.find((x) => x.id === id) || null;

    /**
     * Whether it must be allowed here: a script, an API call that sends a
     * secret, or one to this machine or the local network. Only the bridge
     * can tell the last (it looks the name up), so an API call that is not
     * saved as shown goes to allowState, which says to save first.
     */
    const needsAllowing = (a) => a.kind !== 'http' || dirty() || !savedState(a.id) || savedState(a.id).needsAllowance;

    function allowState(a) {
        const s = savedState(a.id);
        if (!s || dirty()) return `<div class="bd-auto__state bd-auto__state--muted">${icon('save')} Save first: whether it may run here is decided on what is saved.</div>`;
        const [words, tone, sym] = STATE[s.state] || STATE['not-allowed'];
        const host = info?.hostManaged;
        const buttons = host ? '' : s.state === 'allowed'
            ? `<button type="button" class="ea-btn" data-disallow="${esc(a.id)}">${icon('block')} Disallow</button>`
            : `<button type="button" class="ea-btn ea-btn--primary" data-allow="${esc(a.id)}">${icon('verified_user')} Allow on this machine</button>`;
        const hostLine = host && s.state !== 'allowed'
            ? `<div class="bd-auto__hostline">Several people use BugDesk through this host, so it is allowed on the host itself: add this line under <code>${esc(info.table)}</code> in <code>${esc(info.projectsFile)}</code> there.<pre>${esc(s.line || '')}</pre></div>` : '';
        // What the allowance covers, said plainly: the files it names are
        // pinned, but not what those files load in turn.
        const covers = a.kind === 'http'
            ? (secretsSent(a).length
                ? 'Allowing covers its address, headers and body: change any of them and it must be allowed again, so a commit cannot send this machine\'s secrets somewhere else.'
                : 'It calls this machine or the local network, which only this machine can reach. Allowing covers its address, headers and body: change any of them and it must be allowed again, so a commit cannot read what is there and send it on.')
            : s.files?.length
                ? `Allowing covers this command and the contents of ${s.files.map((f) => `<code>${esc(f)}</code>`).join(', ')}: change either and it must be allowed again. Files those load in turn are not covered: a pull can change them without asking.`
                : 'Allowing covers this command line only: the program it starts, and a project file it reads what to run from (package.json scripts for npm run, a Makefile for make), are not checked, and can change without asking.';
        return `<div class="bd-auto__state bd-auto__state--${tone}">${icon(sym)} <span>${esc(words)}</span>${buttons}</div>
            <div class="bd-auto__covers td-dim">${covers}</div>${hostLine}`;
    }

    /**
     * What the card shows: once saved, the automation as the server read it,
     * not project.json as written. A hand edit can write what the server reads
     * differently, and the Allow button must sit next to what will really run.
     */
    function shownAs(a) {
        const s = savedState(a.id);
        if (dirty() || !s) return a;
        return {
            ...a, kind: s.kind, method: s.method, url: s.url,
            headers: Object.fromEntries(s.headers || []), body: s.body ?? undefined, timeout: s.timeout,
        };
    }

    function card(raw, i) {
        const a = shownAs(raw);
        const kind = a.kind === 'http' ? 'http' : 'script';
        const s = savedState(a.id);
        const what = kind === 'script'
            ? `<div class="bd-auto__what"><span class="bd-auto__k">Runs</span><code class="bd-auto__cmd">${esc(!dirty() && s?.commandLine
                ? s.commandLine : [a.command, ...(a.args || [])].map((x) => (/[\s"']/.test(x) || !x ? JSON.stringify(x) : x)).join(' '))}</code></div>
               <div class="bd-auto__what"><span class="bd-auto__k">In</span><span>the project's root folder, with no shell</span></div>`
            // All of it, as written: allowing covers the headers and the body
            // too, so the person allowing must be able to read them here.
            : `<div class="bd-auto__what"><span class="bd-auto__k">Calls</span><code class="bd-auto__cmd">${esc(a.method || 'POST')} ${esc(a.url || '')}</code></div>
               ${a.headers && Object.keys(a.headers).length ? `<div class="bd-auto__what"><span class="bd-auto__k">Headers</span><pre class="bd-auto__cmd bd-auto__headers">${esc(headerLines(a.headers))}</pre></div>` : ''}
               <div class="bd-auto__what"><span class="bd-auto__k">Sends</span>${a.body ? `<pre class="bd-auto__cmd bd-auto__body">${esc(a.body)}</pre>` : '<span>the record and the params, as JSON</span>'}</div>
               ${secretsSent(a).length ? `<div class="bd-auto__what bd-auto__secrets"><span class="bd-auto__k">Secrets</span><span>${secretsSent(a)
                .map((x) => `<code>${esc(x.name)}</code> in ${esc(x.where)}`).join(', ')}, from this machine</span></div>` : ''}`;
        const test = lastTest?.id === a.id ? testResult(lastTest.answer) : '';
        return `
            <div class="bd-auto__card" data-i="${i}">
                <div class="bd-auto__head">
                    ${icon(kind === 'script' ? 'terminal' : 'cloud_upload')}
                    <b>${esc(a.label || a.id)}</b>
                    <span class="bd-auto__id">${esc(a.id || '')}</span>
                    <span class="bd-auto__kind">${kind === 'script' ? 'Script' : 'API call'}</span>
                    <span class="bd-auto__grow"></span>
                    <button type="button" class="ea-btn" data-test="${i}" ${dirty() || !s ? 'disabled title="Save first"' : ''}>${icon('play_arrow')} Test run</button>
                    <button type="button" class="ea-btn" data-edit="${i}">${icon('edit')} Edit</button>
                    <button type="button" class="bd-schema__rm" data-rm="${i}" title="Remove this automation" aria-label="Remove this automation">${icon('close')}</button>
                </div>
                ${what}
                <div class="bd-auto__what"><span class="bd-auto__k">Timeout</span><span>${esc(String(a.timeout || 30))} s</span></div>
                ${needsAllowing(a) ? allowState(a) : '<div class="bd-auto__state bd-auto__state--muted">' + icon('info') + ' It sends no secret and calls an address on the internet, so it needs no allowing. One that inserts a BUGDESK_SECRET_… variable, or calls this machine or the local network, must be allowed on each machine.</div>'}
                ${test}
            </div>`;
    }

    function triggerCard(t, i) {
        const off = t.enabled === false;
        const wrong = triggerProblems(t, { automations: list, triggers });
        const params = Object.entries(t.params || {});
        return `
            <div class="bd-auto__card bd-auto__trigger${off ? ' bd-auto__trigger--off' : ''}" data-ti="${i}">
                <div class="bd-auto__head">
                    ${icon('bolt')}
                    <b>${esc(describeTrigger(t, list))}</b>
                    <span class="bd-auto__id">${esc(t.id || '')}</span>
                    ${off ? '<span class="bd-auto__kind">Off</span>' : ''}
                    ${t.external ? '<span class="bd-auto__kind" title="Also when the file changes outside BugDesk">Outside changes too</span>' : ''}
                    <span class="bd-auto__grow"></span>
                    <button type="button" class="ea-btn" data-tonoff="${i}">${icon(off ? 'toggle_off' : 'toggle_on')} ${off ? 'Switch on' : 'Switch off'}</button>
                    <button type="button" class="ea-btn" data-tedit="${i}">${icon('edit')} Edit</button>
                    <button type="button" class="bd-schema__rm" data-trm="${i}" title="Remove this trigger" aria-label="Remove this trigger">${icon('close')}</button>
                </div>
                ${params.length ? `<div class="bd-auto__what"><span class="bd-auto__k">Params</span><pre class="bd-auto__cmd">${esc(params.map(([k, v]) => `${k}: ${v}`).join('\n'))}</pre></div>` : ''}
                ${wrong.length ? `<div class="bd-auto__state bd-auto__state--warn">${icon('error')} <span>${wrong.map(esc).join(' ')}</span></div>` : ''}
            </div>`;
    }

    function testResult(answer) {
        const [words, tone] = OUTCOME[answer?.outcome] || OUTCOME.error;
        const out = String(answer?.output || answer?.errors || '').trim();
        return `<div class="bd-auto__test bd-auto__test--${tone}">
            <div><b>${esc(words)}</b>${answer?.error ? ` — ${esc(answer.error)}` : ''}${answer?.run?.ms != null ? ` · ${esc(took(answer.run.ms))}` : ''}</div>
            ${out ? `<pre>${esc(out.slice(0, 4000))}${out.length > 4000 || answer?.truncated ? '\n…' : ''}</pre>` : ''}
        </div>`;
    }

    function runsTable() {
        if (!runs.length) return '<div class="td-dim bd-schema__empty">No runs on this machine yet.</div>';
        return `<table class="bd-auto__runs">
            <thead><tr><th>When</th><th>Automation</th><th>Record</th><th>Outcome</th><th>Took</th><th>Output</th></tr></thead>
            <tbody>${runs.slice(0, 50).map((r) => {
                const [words, tone] = OUTCOME[r.outcome] || OUTCOME.error;
                // Not kept: the answer to a call that sends a secret, or, behind
                // a host, what somebody else's run said.
                const said = r.outputHidden ? '(not kept)' : r.output || r.errors || '';
                const out = String(r.error ? `${r.error}${r.outputHidden ? '' : r.output ? ` · ${r.output}` : ''}` : said).replace(/\s+/g, ' ').trim();
                return `<tr>
                    <td title="${esc(r.at)}">${esc(when(r.at))}</td>
                    <td>${esc(r.label || r.automation)}${r.event === 'test' ? ' <span class="td-dim">(test)</span>' : ''}${r.trigger ? ` <span class="td-dim" title="${esc(r.event || '')}">(trigger ${esc(r.trigger)})</span>` : ''}</td>
                    <td>${esc(r.ref || '')}</td>
                    <td><span class="bd-auto__pill bd-auto__pill--${tone}">${esc(words)}</span></td>
                    <td>${esc(took(r.ms))}</td>
                    <td class="bd-auto__out" title="${esc(out.slice(0, 400))}">${esc(out.slice(0, 120))}</td>
                </tr>`;
            }).join('')}</tbody>
        </table>${runs.length > 50 ? `<div class="td-dim">The latest 50 of ${runs.length}. This machine keeps the last 200.</div>` : ''}`;
    }

    function render() {
        body.innerHTML = `
            ${info?.off ? `<div class="bd-auto__banner">${icon('power_settings_new')} Automations are off on this machine (<code>BUGDESK_AUTOMATIONS=off</code>): nothing runs here, and a flow that waits for one stops.</div>` : ''}
            ${problems.length ? `<div class="bd-schema__problems" role="alert">${icon('error')}<ul>${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
            ${note ? `<div class="bd-auto__note" role="status">${esc(note)}</div>` : ''}
            <div class="bd-schema__shead"><h4>Automations</h4><span class="bd-schema__cnt">${list.length || ''}</span>
                <button type="button" class="ea-btn" data-add="script">${icon('terminal')} Add a script</button>
                <button type="button" class="ea-btn" data-add="http">${icon('cloud_upload')} Add an API call</button></div>
            ${list.length ? list.map(card).join('') : '<div class="td-dim bd-schema__empty">No automations yet. Add a script to start a program, or an API call to tell another system. A flow\'s Run an automation step (Settings › Workflow) runs them.</div>'}
            <div class="bd-alerts-edit__how">
                <div><b>Allowed per machine</b>The list is shared through git; whether this machine may start a script, send a secret or call this machine or the local network is kept here, in projects.toml. Change its command, or a script file of the project it names, and it must be allowed again. Files that script loads in turn are not checked.</div>
                <div><b>No shell</b>A script is started directly and each argument is passed on its own, so a record's text stays text. An inserted value is refused where it could become a command: with a .cmd or .bat file, cmd, a program that starts another one (env, wsl, ssh, npm …), PowerShell before <code>-File</code>, and an interpreter (node, python, bash …) before its script file, as in <code>-c</code>, <code>-e</code> or <code>-p</code> code. A run whose inserted value starts with <code>-</code> is not started, as the program could read it as an option, unless an argument <code>--</code> comes before it. A shell or an interpreter with no script file is refused: it would read its code from its input, which holds the record. On Windows a <code>bash</code> in the Windows folder or in WindowsApps is WSL's and counts as <code>wsl</code>: give the full path to Git's bash instead. A batch file run with <code>cmd /c</code> must not expand <code>%BUGDESK_…%</code> variables that hold record text (params, event, status, type): cmd runs what they say. This check knows the common programs only, so look at the command before you allow it.</div>
                <div><b>Secrets stay here</b>An API call can insert <code>\${env.BUGDESK_SECRET_…}</code> from this machine's environment, and nothing else from it. Neither the secret nor the call's answer is written to the run log. No inserted value can choose the host an API call goes to. API calls go straight to their address, never through a proxy.</div>
            </div>
            <div class="bd-schema__shead"><h4>Triggers</h4><span class="bd-schema__cnt">${triggers.length || ''}</span>
                <button type="button" class="ea-btn" data-tadd="1" ${list.length ? '' : 'disabled title="Add an automation first"'}>${icon('bolt')} Add a trigger</button></div>
            ${triggers.length ? triggers.map(triggerCard).join('') : '<div class="td-dim bd-schema__empty">No triggers yet. A trigger runs an automation by itself when a record is created, its status or assignee changes, or somebody comments.</div>'}
            <div class="bd-alerts-edit__how">
                <div><b>When they fire</b>After a change made through BugDesk has been saved: the page, an agent using the API, a flow, a mass action, a convert. A change to a record file made outside BugDesk (an agent editing it, a git pull) fires only the triggers marked for it. Opening the project fires nothing.</div>
                <div><b>No loops</b>A change an automation's own run makes through the API (with its secret <code>BUGDESK_RUN_TOKEN</code> in <code>X-BugDesk-Automation-Run</code>) fires no triggers. At most ${esc(String(info?.triggersPerMinute || 30))} trigger runs a minute start in this project; the rest are logged as skipped.</div>
            </div>
            <div class="bd-schema__shead"><h4>Recent runs</h4><span class="bd-schema__cnt">${runs.length || ''}</span>
                <button type="button" class="ea-btn" data-act="refresh">${icon('refresh')} Refresh</button></div>
            ${runsTable()}`;
        sync();
    }

    wrap.addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (!b || b.disabled || !wrap.contains(b)) return;
        note = '';
        if (b.dataset.add) {
            const made = await editAutomation(null, b.dataset.add, list);
            if (made) { list = [...list, made]; render(); }
            return;
        }
        if (b.dataset.edit) {
            const i = Number(b.dataset.edit);
            const made = await editAutomation(list[i], list[i].kind === 'http' ? 'http' : 'script', list);
            if (made) { list = list.map((x, k) => (k === i ? made : x)); render(); }
            return;
        }
        if (b.dataset.rm) { list = list.filter((_, k) => k !== Number(b.dataset.rm)); render(); return; }
        if (b.dataset.tadd || b.dataset.tedit) {
            const i = b.dataset.tedit ? Number(b.dataset.tedit) : -1;
            const made = await editTrigger(i >= 0 ? triggers[i] : null, list, triggers);
            if (made) { triggers = i >= 0 ? triggers.map((x, k) => (k === i ? made : x)) : [...triggers, made]; render(); }
            return;
        }
        if (b.dataset.tonoff) {
            const i = Number(b.dataset.tonoff);
            triggers = triggers.map((x, k) => (k === i ? { ...x, enabled: x.enabled === false } : x));
            render();
            return;
        }
        if (b.dataset.trm) { triggers = triggers.filter((_, k) => k !== Number(b.dataset.trm)); render(); return; }
        if (b.dataset.allow || b.dataset.disallow) {
            const id = b.dataset.allow || b.dataset.disallow;
            const s = savedState(id);
            const r = await postJson(`/automations/${encodeURIComponent(id)}/${b.dataset.allow ? 'allow' : 'disallow'}`,
                b.dataset.allow ? { hash: s?.hash } : {});
            if (!r.ok) { problems = [r.body.error || `HTTP ${r.status}`]; if (r.status === 409) await load().catch(() => {}); render(); return; }
            problems = [];
            info = r.body;
            note = b.dataset.allow ? `${s?.label || id} may now run on this machine.` : `${s?.label || id} will no longer run on this machine.`;
            render();
            return;
        }
        if (b.dataset.test) {
            const a = list[Number(b.dataset.test)];
            const asked = await askTestRun(a);
            if (!asked) return;
            const { rec, params } = asked;
            b.disabled = true;
            const answer = await runAutomationNow({ automation: a.id, store: rec?.store, id: rec?.id, params, event: 'test' })
                .catch((err) => ({ ok: false, outcome: 'error', error: err.message }));
            lastTest = { id: a.id, answer };
            await loadRuns();
            render();
            return;
        }
        if (b.dataset.act === 'refresh') { await loadRuns(); render(); }
    });

    // A run ended somewhere — this page's test, a flow, another window.
    const onRan = () => { loadRuns().then(render); };
    const sub = eventBus?.on?.(ev('automations:ran'), onRan);

    try { await load(); }
    catch (err) { problems = [err.message]; }
    wrap.append(body);
    render();
    wrap.insertAdjacentHTML('beforeend', projectFoot('This machine\'s allowances are kept in projects.toml, which is not shared.'));
    el.replaceChildren(wrap);
    return () => {
        if (typeof sub === 'function') sub(); else sub?.dispose?.();
        bar.remove();
    };
}
