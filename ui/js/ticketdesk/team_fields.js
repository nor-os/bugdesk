/**
 * ticketdesk/team_fields.js — what a team member IS, edited (STORY-0084,
 * STORY-0085).
 *
 * Settings › Team has had one list, the roster. This adds what planning needs
 * of it, kept as flexible as a record type's fields:
 *
 *   - TEAM FIELDS: the attributes every person, role and team can have — a day
 *     rate, a capacity, a location — each a text, number, date, yes/no or
 *     choice, and DATED when it changes over time (a rate from one date to
 *     another), so a cost always reads the rate that held on the day.
 *   - ROLES and TEAMS: names that stand in for a person as an assignee
 *     (`role:developer`, `team:platform`) while nobody is picked yet. Each has
 *     values of its own, read where a person has none.
 *   - EACH PERSON'S values and memberships.
 *
 * The fields, roles and teams are saved as `team` (POST /api/project/team); a
 * person's values ride with the roster (POST /api/project/collaborators), sent
 * as the roster is on disk with only those three keys replaced, so this editor
 * never undoes a name or an agent the roster editor above it saved.
 */

import { esc } from './data.js';
import { CONFIG, apiUrl } from './instance.js';

const icon = (name) => `<span class="material-symbols-outlined">${name}</span>`;
const TYPES = [['number', 'Number'], ['text', 'Text'], ['date', 'Date'], ['bool', 'Yes/no'], ['choice', 'Choice']];
const keyOf = (label) => String(label || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

async function getJson(path, init) {
    const res = await fetch(apiUrl(path), { headers: { accept: 'application/json', 'content-type': 'application/json' }, ...init });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(j?.error || `HTTP ${res.status}`);
    return j;
}

/**
 * The editor, unattached. `onChange` after any edit and once loaded.
 * @returns {{ body: HTMLElement, load: () => Promise<void>, save: () => Promise<void>, dirty: () => boolean }}
 */
export function teamFieldsEditor({ onChange = () => {} } = {}) {
    let fields = [];
    let roles = [];
    let teams = [];
    let people = [];
    let planning = null;
    let warnings = [];
    let loaded = '';
    let open = '';          // the member whose values are unfolded: 'person:Ada', 'role:dev'

    const body = document.createElement('div');
    body.className = 'bd-team__roster bd-teamf';

    const state = () => JSON.stringify({ fields, roles, teams, people: people.map((p) => ({ name: p.name, fields: p.fields, roles: p.roles, teams: p.teams })) });

    /* ── drawing ── */

    const fieldRows = () => (fields.length ? `
        <div class="bd-teamf__fgrid">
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
        </div>` : '<div class="td-dim bd-schema__empty">No team fields yet.</div>');

    /** One value of one field, as a control. */
    const valueInput = (f, value, attrs) => {
        if (f.type === 'bool') {
            return `<select ${attrs} aria-label="${esc(f.label)}"><option value=""></option>
                <option value="true"${value === 'true' ? ' selected' : ''}>Yes</option><option value="false"${value === 'false' ? ' selected' : ''}>No</option></select>`;
        }
        if (f.type === 'choice') {
            return `<select ${attrs} aria-label="${esc(f.label)}"><option value=""></option>${(f.values || []).map((v) =>
                `<option${v === value ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
        }
        const type = f.type === 'number' ? 'number" step="any' : f.type === 'date' ? 'date' : 'text';
        return `<input type="${type}" ${attrs} value="${esc(value ?? '')}" aria-label="${esc(f.label)}">`;
    };

    /** A member's values, one block per field: a dated one is its list of periods. */
    const valuesOf = (who, m) => fields.filter((f) => f.name).map((f) => {
        const v = m.fields?.[f.name];
        if (!f.dated) {
            return `<label class="bd-teamf__val"><span>${esc(f.label || f.name)}</span>
                ${valueInput(f, typeof v === 'string' ? v : v == null ? '' : String(v), `data-who="${esc(who)}" data-v="${esc(f.name)}"`)}</label>`;
        }
        const list = Array.isArray(v) ? v : [];
        return `<div class="bd-teamf__val bd-teamf__val--dated"><span>${esc(f.label || f.name)}</span>
            <div>${list.map((e, i) => `<div class="bd-teamf__period">
                    ${valueInput(f, String(e.value ?? ''), `data-who="${esc(who)}" data-v="${esc(f.name)}" data-i="${i}" data-pk="value"`)}
                    <span class="td-dim">from</span><input type="date" data-who="${esc(who)}" data-v="${esc(f.name)}" data-i="${i}" data-pk="from" value="${esc(e.from || '')}" aria-label="From">
                    <span class="td-dim">to</span><input type="date" data-who="${esc(who)}" data-v="${esc(f.name)}" data-i="${i}" data-pk="to" value="${esc(e.to || '')}" aria-label="To">
                    <button type="button" class="bd-schema__rm" data-rmp="${esc(who)}|${esc(f.name)}|${i}" title="Remove this period">${icon('close')}</button>
                </div>`).join('')}
                <button type="button" class="ea-btn bd-teamf__addp" data-addp="${esc(who)}|${esc(f.name)}">${icon('add')} ${list.length ? 'Another period' : 'Add a value'}</button>
                ${list.length ? '' : '<span class="td-dim"> Empty from/to: since always / until further notice.</span>'}
            </div></div>`;
    }).join('');

    /** What a member's folded row says: its values in a line. */
    const summaryOf = (m) => fields.filter((f) => f.name).map((f) => {
        const v = m.fields?.[f.name];
        const now = Array.isArray(v) ? (v.find((e) => (!e.from || e.from <= today()) && (!e.to || e.to >= today()))?.value ?? '') : v;
        return now !== undefined && now !== '' ? `${esc(f.label || f.name)} ${esc(String(now))}` : '';
    }).filter(Boolean).join(' · ') || '<span class="td-dim">no values</span>';

    const memberRow = (who, label, m, extra = '') => {
        const on = open === who;
        return `<div class="bd-teamf__m${on ? ' bd-teamf__m--open' : ''}">
            <button type="button" class="bd-teamf__mhead" data-open="${esc(who)}" aria-expanded="${on}">
                ${icon(on ? 'expand_more' : 'chevron_right')}<b>${esc(label)}</b><span class="bd-teamf__sum">${summaryOf(m)}</span></button>
            ${on ? `<div class="bd-teamf__mbody">${extra}${fields.length ? valuesOf(who, m) : '<div class="td-dim">Add a team field above to give it values.</div>'}</div>` : ''}
        </div>`;
    };

    const groupRows = (kind, list) => `${list.map((g, i) => `
        <div class="bd-teamf__g">
            <input type="text" data-g="${kind}:${i}" data-gk="label" value="${esc(g.label || '')}" placeholder="${kind === 'role' ? 'Developer' : 'Platform'}" aria-label="Label">
            <input type="text" class="td-mono" data-g="${kind}:${i}" data-gk="name" value="${esc(g.name)}" ${g.saved ? 'readonly title="A saved name stays: assignees hold it."' : ''} aria-label="Name">
            <span class="td-dim td-mono">${esc(kind)}:${esc(g.name || '…')}</span>
            <button type="button" class="bd-schema__rm" data-rmg="${kind}:${i}" title="Remove">${icon('close')}</button>
        </div>`).join('') || `<div class="td-dim bd-schema__empty">No ${kind}s yet.</div>`}
        ${list.filter((g) => g.name).map((g) => memberRow(`${kind}:${g.name}`, g.label || g.name, g)).join('')}`;

    const memberships = (p, who) => (roles.length || teams.length ? `<div class="bd-teamf__memb">
        ${roles.length ? `<span class="td-dim">Roles</span><span>${roles.filter((r) => r.name).map((r) => `<label><input type="checkbox" data-memb="${esc(who)}|roles|${esc(r.name)}"${(p.roles || []).includes(r.name) ? ' checked' : ''}> ${esc(r.label || r.name)}</label>`).join(' ')}</span>` : ''}
        ${teams.length ? `<span class="td-dim">Teams</span><span>${teams.filter((t) => t.name).map((t) => `<label><input type="checkbox" data-memb="${esc(who)}|teams|${esc(t.name)}"${(p.teams || []).includes(t.name) ? ' checked' : ''}> ${esc(t.label || t.name)}</label>`).join(' ')}</span>` : ''}
        <span class="td-dim bd-teamf__note">A value the person has not got is read from their first role, then their first team.</span>
    </div>` : '');

    const render = () => {
        body.innerHTML = `
            ${warnings.length ? `<div class="bd-schema__warn">${icon('warning')}<div>${warnings.map(esc).join('<br>')}</div></div>` : ''}
            <div class="bd-schema__shead"><h4>Team fields</h4><span class="bd-schema__cnt">${fields.length || ''}</span>
                <button type="button" class="ea-btn" data-act="addfield">${icon('add')} Add field</button></div>
            <p class="td-dim bd-team__hint">What every person, role and team can have: a day rate, a capacity, a location. An allocation reads them from its assignee — change the assignee and its cost follows.${planning ? ` Rates are in ${esc(planning.currency)}.` : ''}</p>
            ${fieldRows()}
            <div class="bd-schema__shead"><h4>Roles</h4><span class="bd-schema__cnt">${roles.length || ''}</span>
                <button type="button" class="ea-btn" data-act="addrole">${icon('add')} Add role</button></div>
            <p class="td-dim bd-team__hint">A role can be assigned while nobody is picked yet (<code>role:developer</code>); its values stand in for the person's.</p>
            ${groupRows('role', roles)}
            <div class="bd-schema__shead"><h4>Teams</h4><span class="bd-schema__cnt">${teams.length || ''}</span>
                <button type="button" class="ea-btn" data-act="addteam">${icon('add')} Add team</button></div>
            ${groupRows('team', teams)}
            <div class="bd-schema__shead"><h4>People's values</h4></div>
            ${people.length ? people.map((p) => memberRow(`person:${p.name}`, p.name, p, memberships(p, `person:${p.name}`))).join('')
                : '<div class="td-dim bd-schema__empty">Nobody on the team yet.</div>'}`;
    };

    const today = () => new Date().toISOString().slice(0, 10);

    /** The member a `who` names: `person:Ada`, `role:dev`, `team:web`. */
    const memberOf = (who) => {
        const [kind, ...rest] = who.split(':');
        const name = rest.join(':');
        const list = kind === 'person' ? people : kind === 'role' ? roles : teams;
        return list.find((m) => m.name === name) || null;
    };

    /* ── editing ── */

    body.addEventListener('input', (e) => {
        const t = e.target;
        const d = t.dataset || {};
        if (d.fk && d.fk !== 'type' && d.fk !== 'dated') {
            const f = fields[Number(d.f)];
            if (d.fk === 'values') f.values = t.value.split(',').map((v) => v.trim()).filter(Boolean);
            else if (d.fk === 'name') f.name = keyOf(t.value);
            else {
                f.label = t.value;
                if (!f.saved && !f.nameTouched) {
                    f.name = keyOf(t.value);
                    const n = body.querySelector(`[data-f="${d.f}"][data-fk="name"]`);
                    if (n) n.value = f.name;
                }
            }
            if (d.fk === 'name') f.nameTouched = true;
            onChange();
            return;
        }
        if (d.gk) {
            const [kind, i] = d.g.split(':');
            const g = (kind === 'role' ? roles : teams)[Number(i)];
            if (d.gk === 'name') { g.name = keyOf(t.value).replace(/_/g, '-'); g.nameTouched = true; }
            else {
                g.label = t.value;
                if (!g.saved && !g.nameTouched) {
                    g.name = keyOf(t.value).replace(/_/g, '-');
                    const n = body.querySelector(`[data-g="${d.g}"][data-gk="name"]`);
                    if (n) n.value = g.name;
                }
            }
            onChange();
            return;
        }
        if (d.who && t.tagName !== 'SELECT') { setValue(t); onChange(); }
    });

    const setValue = (t) => {
        const d = t.dataset;
        const m = memberOf(d.who);
        if (!m) return;
        m.fields = m.fields || {};
        if (d.i === undefined) {
            if (t.value === '') delete m.fields[d.v]; else m.fields[d.v] = t.value;
            return;
        }
        const list = Array.isArray(m.fields[d.v]) ? m.fields[d.v] : (m.fields[d.v] = []);
        const row = list[Number(d.i)];
        if (!row) return;
        if (t.value === '' && d.pk !== 'value') delete row[d.pk]; else row[d.pk] = t.value;
    };

    body.addEventListener('change', (e) => {
        const t = e.target;
        const d = t.dataset || {};
        if (d.fk === 'type') { fields[Number(d.f)].type = t.value; render(); onChange(); return; }
        if (d.fk === 'dated') { fields[Number(d.f)].dated = t.checked; render(); onChange(); return; }
        if (d.memb) {
            const [who, key, name] = d.memb.split('|');
            const m = memberOf(who);
            m[key] = (m[key] || []).filter((x) => x !== name);
            if (t.checked) m[key].push(name);
            onChange();
            return;
        }
        if (d.who && t.tagName === 'SELECT') { setValue(t); onChange(); }
    });

    body.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        const d = b.dataset;
        if (d.act === 'addfield') fields.push({ name: '', label: '', type: 'number', dated: false, values: [] });
        else if (d.act === 'addrole') roles.push({ name: '', label: '', fields: {} });
        else if (d.act === 'addteam') teams.push({ name: '', label: '', fields: {} });
        else if (d.rmf !== undefined) fields.splice(Number(d.rmf), 1);
        else if (d.rmg) { const [kind, i] = d.rmg.split(':'); (kind === 'role' ? roles : teams).splice(Number(i), 1); }
        else if (d.open) open = open === d.open ? '' : d.open;
        else if (d.addp) {
            const [who, name] = d.addp.split('|');
            const m = memberOf(who);
            m.fields = m.fields || {};
            const list = Array.isArray(m.fields[name]) ? m.fields[name] : (m.fields[name] = []);
            // A new period starts where the last one left open ends: the day after today.
            const last = list[list.length - 1];
            if (last && !last.to) last.to = today();
            list.push({ value: last?.value ?? '', ...(last ? { from: nextDay(last.to) } : {}) });
        } else if (d.rmp) {
            const [who, name, i] = d.rmp.split('|');
            const m = memberOf(who);
            m.fields[name].splice(Number(i), 1);
            if (!m.fields[name].length) delete m.fields[name];
        } else return;
        render();
        if (!d.open) onChange();
    });

    const nextDay = (iso) => {
        const t = new Date(`${iso}T00:00:00Z`);
        t.setUTCDate(t.getUTCDate() + 1);
        return t.toISOString().slice(0, 10);
    };

    /* ── loading and saving ── */

    const load = async () => {
        try {
            const j = await getJson('/project/team');
            fields = (j.team?.fields || []).map((f) => ({ ...f, values: [...(f.values || [])], dated: !!f.dated, saved: true }));
            roles = (j.team?.roles || []).map((r) => ({ ...r, fields: JSON.parse(JSON.stringify(r.fields || {})), saved: true }));
            teams = (j.team?.teams || []).map((r) => ({ ...r, fields: JSON.parse(JSON.stringify(r.fields || {})), saved: true }));
            people = (j.collaborators || []).map((p) => ({ name: p.name, fields: JSON.parse(JSON.stringify(p.fields || {})),
                roles: [...(p.roles || [])], teams: [...(p.teams || [])] }));
            planning = j.planning || null;
            warnings = j.warnings || [];
            loaded = state();
            render();
            onChange();
        } catch (err) {
            body.innerHTML = `<div class="td-dim">Could not load the team's fields: ${esc(err?.message || String(err))}</div>`;
        }
    };

    const clean = (m) => ({ name: m.name, label: String(m.label || '').trim() || m.name, fields: pruned(m.fields) });
    /** A member's values without the empty ones, and dated lists without blank rows. */
    const pruned = (vals) => Object.fromEntries(Object.entries(vals || {})
        .filter(([k]) => fields.some((f) => f.name === k))
        .map(([k, v]) => [k, Array.isArray(v) ? v.filter((e) => String(e.value ?? '') !== '') : v])
        .filter(([, v]) => (Array.isArray(v) ? v.length : String(v ?? '') !== '')));

    const teamBody = () => JSON.stringify({
        fields: fields.filter((f) => f.name).map((f) => ({ name: f.name, label: String(f.label || '').trim() || f.name, type: f.type,
            values: f.type === 'choice' ? f.values : [], ...(f.dated ? { dated: true } : {}) })),
        roles: roles.filter((r) => r.name).map(clean),
        teams: teams.filter((r) => r.name).map(clean),
    });

    const save = async () => {
        if (state() === loaded) return;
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
        await savePeople();
    };

    /** The roster as it is on disk, each person's values and memberships replaced. */
    const savePeople = async () => {
        const j = await getJson('/project');
        const roster = Array.isArray(j.config?.collaborators) ? j.config.collaborators : [];
        const roleNames = new Set(roles.map((r) => r.name));
        const teamNames = new Set(teams.map((t) => t.name));
        const out = roster.map((c) => {
            const mine = people.find((p) => p.name.toLowerCase() === String(c.name || '').toLowerCase());
            if (!mine) return c;
            return { ...c, fields: pruned(mine.fields), roles: (mine.roles || []).filter((r) => roleNames.has(r)),
                teams: (mine.teams || []).filter((t) => teamNames.has(t)) };
        });
        await getJson('/project/collaborators', { method: 'POST', body: JSON.stringify({ collaborators: out }) });
    };

    render();
    return { body, load, save, dirty: () => loaded !== '' && state() !== loaded };
}
