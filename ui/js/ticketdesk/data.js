/**
 * ticketdesk/data.js — BugDesk domain data.
 *
 * The data is fetched live from the BugDesk bridge (same-origin JSON API):
 *
 *   GET  /api/bugs            -> summary list (incl. lastCommentAuthor/Date)
 *   GET  /api/bugs/{id}       -> full bug (description + comments + history)
 *   POST /api/bugs/{id}       -> patch frontmatter
 *   POST /api/bugs/{id}/comments -> append a comment
 *   POST /api/bugs/{id}/duplicate-of -> link + close + comment on both, one act
 *   GET  /api/meta            -> aggregate counts
 *
 * TICKETS / TEAM are exported with `let` and REASSIGNED by loadData();
 * ES-module live bindings mean every importer sees the populated arrays
 * as long as it reads them at call time. loadData() is awaited before the
 * first page renders (install.js does this before registering the pages).
 */

import { getSetting } from '../core/settings.js';
import { apiUrl, CONFIG, copyId } from './instance.js';
import { builtinStatusNames, isFinished, ladderOf, offeredTypes, recordTypes, statusLabelIn, storeStatuses, typeInfo } from './schema.js';

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function now() {
    const d = new Date(); const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/* Lifecycle stage chevrons. Index === bug.stage:
   0 open · 1 investigation · 2 testing · 3 closed — the bug's ladder in the
   record-type table (./schema.js). */
export const STAGES = ladderOf('bugs', 'bug').map((s) => statusLabelIn('bugs', s));

/* The two configured roles — a human (files/triages/tests through this UI)
 * and an agent (investigates, typically via the /bugs skill).
 *
 * Resolution order, highest precedence first:
 *   1. this copy's config (instance.js's CONFIG) — on BugDesk's own page
 *      window.__BUGDESK_CONFIG__, which index.html populates from
 *      GET /api/config before this module (or anything that imports it) is
 *      ever evaluated; embedded in another application, the copy fetches it
 *      from its own API before then (core/page_config.js). Either way it is
 *      resolved by the time we read it here. This is THE PROFILE ON DISK,
 *      and it is the source of truth.
 *   2. the settings store's `bugdesk.humanName` / `bugdesk.agentName` — a
 *      per-browser value set from Settings → General → Authorship
 *      (core/settings.js). A FALLBACK, for a run with no reachable bridge.
 *   3. the hardcoded generic fallback ('reviewer' / 'agent').
 *
 * THE SETTING USED TO WIN, and that was a bug with no floor to it. The setting
 * is browser-local and permanent; the profile is what "Change your name" and
 * the first-run gate write, and what GET /api/config reports to the skills. So
 * once anyone had typed a name into Settings, every later name change wrote the
 * profile, updated the bridge, updated the skills — and the UI went on signing
 * comments with the stale localStorage value, through every reload, with
 * nothing anywhere reporting a problem. Identity has one source of truth, and
 * it is the one on disk that other people's tools can also read.
 *
 * Both are still plain consts evaluated ONCE at module load — same
 * reasoning as the original config-prefetch design (see filters.js's
 * BUILTIN_FILTERS/FILTER_FIELDS, which embed these values into object
 * literals built at that same load time) — so a settings change here only
 * takes effect on the next reload; settings_page.js's `reloadHint` flag on
 * both schema entries says so in the UI. */
const _cfg = CONFIG;
export const HUMAN_AUTHOR = _cfg.humanAuthor || getSetting('bugdesk.humanName') || 'reviewer';
export const AGENT_AUTHOR = _cfg.agentAuthor || getSetting('bugdesk.agentName') || 'agent';

/* ── the shared roster ───────────────────────────────────────────────
 *
 * Who works on this repo, from the committed `bugdesk.json` (see
 * server/ProjectConfig.cs). Assignment is the reason it exists: a picker
 * offering only "me and my agent" cannot express "this is Alice's", which is
 * most of what triage is.
 *
 * COLLABORATORS is `{ name, agent, added }[]`; ASSIGNEES is the flat list of
 * everything assignable — each person and each person's agent. Both fall back
 * to the two configured names, so a project that has never set a roster behaves
 * exactly as BugDesk did before there was one. */

export const COLLABORATORS = Array.isArray(_cfg.collaborators) ? _cfg.collaborators : [];

/**
 * Is `<name>_agent` a thing you can assign work TO here?
 *
 * No in tracker mode: a tracker records work handed to PEOPLE, none of whom has
 * an assistant in this store, so an agent beside every one of them is an entry
 * in every picker that can never legitimately be chosen. The bridge decides (see
 * ProjectConfig.AgentsAssignable) and reports it, so the two halves cannot
 * disagree about who exists.
 */
export const AGENTS_ASSIGNABLE = _cfg.agentsAssignable !== false;

export const ASSIGNEES = (() => {
    const list = Array.isArray(_cfg.assignees) ? _cfg.assignees.filter(Boolean) : [];
    // Whoever I am is always assignable, even before the roster has caught up.
    const seeds = AGENTS_ASSIGNABLE ? [HUMAN_AUTHOR, AGENT_AUTHOR] : [HUMAN_AUTHOR];
    for (const name of seeds) {
        if (name && !list.some((n) => n.toLowerCase() === name.toLowerCase())) list.push(name);
    }
    return list;
})();

/** Assignee options for a <select>, with "unassigned" first.
 *
 *  `include` names are appended when the roster does not already hold them. That
 *  is not a nicety: a native <select> whose value is not among its options falls
 *  back to the FIRST option, so saving a bug assigned to somebody off the roster
 *  — `agent`, `reviewer`, a collaborator who has left — silently reassigned it,
 *  and now would also stamp that reassignment into ## History as a decision
 *  nobody made. */
export const assigneeOptions = (includeBlank = true, ...include) => {
    const out = (includeBlank ? [''] : []).concat(ASSIGNEES);
    for (const n of include) {
        const clean = String(n || '').trim();
        if (clean && !out.some((x) => x.toLowerCase() === clean.toLowerCase())) out.push(clean);
    }
    return out;
};

/** The same list dressed for the choice control: a glyph per entry, so a
 *  person and their assistant are distinguishable at a glance. */
export const assigneeChoices = () => assigneeOptions().map((n) => ({
    value: n,
    label: n || 'Unassigned',
    icon: !n ? '' : (n.endsWith('_agent') ? 'smart_toy' : 'person'),
}));

/**
 * Assigning to somebody not on the roster ADDS them to it.
 *
 * The alternative is an assignee that only exists inside one file: nobody
 * else's picker offers it, no "On <them>" filter matches it, and the Inspector
 * shows a name with no row. Names arrive from outside all the time — a
 * colleague mentioned in standup, an author from `git log` — so the roster has
 * to be able to learn one at the moment it is first used.
 *
 * Fire-and-forget on purpose: the assignment itself is already valid, and a
 * roster write that fails should not block it. It is reported, not swallowed.
 */
export async function rememberAssignee(name) {
    const clean = String(name || '').trim();
    if (!clean) return null;
    if (ASSIGNEES.some((n) => n.toLowerCase() === clean.toLowerCase())) return null;
    try {
        const res = await fetch(apiUrl('/project/collaborator'), {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ name: clean }),
        });
        const j = await res.json().catch(() => null);
        if (!res.ok || !j?.ok) throw new Error(j?.error || `HTTP ${res.status}`);
        // Keep the in-memory list in step so the next picker in this session
        // offers them without a reload.
        for (const n of j.assignees || []) {
            if (!ASSIGNEES.some((x) => x.toLowerCase() === n.toLowerCase())) ASSIGNEES.push(n);
        }
        const el = document.getElementById('sim-status');
        if (el) el.textContent = `Added ${clean} to the collaborators.`;
        return j.collaborator;
    } catch (err) {
        const el = document.getElementById('sim-status');
        if (el) el.textContent = `Could not add ${clean} to the collaborators: ${err?.message || err}`;
        return null;
    }
}

/**
 * Take a roster the bridge just sent — a "team" event (live.js), or a fresh
 * GET /api/project — into the lists every picker reads.
 *
 * In place, never reassigned: COLLABORATORS and ASSIGNEES are consts other
 * modules hold on to (a picker's `optionsFor`, the filter fields), and a new
 * array would leave each of them with the old one. Whoever I am stays
 * assignable, as at load. A name only an open record still carries is not lost
 * either: assigneeOptions() adds the record's own value.
 *
 * @returns {string[]} names that were not assignable before
 */
export function applyRoster({ collaborators, assignees } = {}) {
    if (Array.isArray(collaborators)) COLLABORATORS.splice(0, COLLABORATORS.length, ...collaborators);
    if (!Array.isArray(assignees)) return [];
    const before = new Set(ASSIGNEES.map((n) => n.toLowerCase()));
    const next = assignees.filter(Boolean);
    const seeds = AGENTS_ASSIGNABLE ? [HUMAN_AUTHOR, AGENT_AUTHOR] : [HUMAN_AUTHOR];
    for (const name of seeds) {
        if (name && !next.some((n) => n.toLowerCase() === name.toLowerCase())) next.push(name);
    }
    ASSIGNEES.splice(0, ASSIGNEES.length, ...next);
    // TEAM is a list of rows, not a list other modules hold, so it is rebuilt.
    buildTeam();
    return next.filter((n) => !before.has(n.toLowerCase()));
}

/**
 * Who the Assignees list is allowed to name, in display order.
 *
 * THE ROSTER IS THE SPINE. Everyone assignable gets a row — including the
 * people carrying nothing at the moment — so the Inspector and the assignee
 * picker can never disagree about who works here. Beyond the roster, only
 * somebody actually carrying OPEN work earns a row.
 *
 * That last rule is the one that was missing. A name reached the panel by
 * having ever appeared in an `assignee:` field, so a person who left, or a
 * spelling used once two years ago, sat in the team list forever — a row with
 * no open work, no roster entry, and no way to act on it. Nothing pointed at
 * them and nothing could remove them.
 *
 * Matching is case-insensitive and the ROSTER'S spelling wins, for the same
 * reason the server matches collaborators that way (ProjectConfig.Upsert):
 * "Alice" and "alice" are one person, and two rows for them split the counts.
 *
 * @param {Map<string, {name: string, open: number}>} seen  lowercased name →
 *        how the store spells it and how much of their work is still in flight
 * @returns {string[]} display names
 */
export function teamNames(seen) {
    const out = new Map();
    for (const n of ASSIGNEES) {
        const clean = String(n || '').trim();
        if (clean) out.set(clean.toLowerCase(), clean);
    }
    for (const [key, entry] of seen) {
        if (!out.has(key) && entry.open > 0) out.set(key, entry.name);
    }
    return [...out.values()].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

/** The agent a person's comments are signed by, when it is not me. */
export const agentFor = (name) =>
    COLLABORATORS.find((c) => c.name?.toLowerCase() === String(name || '').toLowerCase())?.agent
    || `${String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}_agent`;

/* ── status / type humanisation ─────────────────────────────────── */

const STATUS_LABEL = Object.fromEntries(builtinStatusNames('bugs').map((s) => [s, statusLabelIn('bugs', s)]));
const STATUS_MACHINE = Object.fromEntries(
    Object.entries(STATUS_LABEL).map(([k, v]) => [v, k]));

// A custom status (Settings › Record types) shows its configured label.
const customStatusByName = (s) => storeStatuses('bugs').find((x) => x.name === s);
const customStatusByLabel = (l) => storeStatuses('bugs').find((x) => (x.label || x.name) === l);
// A status's label is its TYPE's (STORY-0073: a Chore may call `investigation`
// "Doing" while a Bug calls it Investigation), so a caller with the bug in hand
// passes its type; without one it is the store's — the first type's label.
const ownLabel = (s, type) => (type ? typeInfo('bugs', type)?.statuses.find((x) => x.name === s)?.label : null);
export const humanizeStatus = (s, type = null) => ownLabel(s, type) || STATUS_LABEL[s] || customStatusByName(s)?.label
    || String(s || '').replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
export const machineStatus = (label) => STATUS_MACHINE[label] || customStatusByLabel(label)?.name
    || recordTypes('bugs').flatMap((t) => t.statuses).find((x) => x.label === label)?.name
    || String(label || '').toLowerCase().replace(/\s+/g, '-');

/* A bug's type. The stored value `task` DISPLAYS as "Chore".
 *
 * The word "task" now belongs to the backlog store (epic → story → task), and
 * one word meaning two different things across two stores is a genuine source
 * of confusion — "is this a bug of type task, or a backlog task?". Renaming the
 * DISPLAY costs nothing; renaming the stored value would rewrite every existing
 * BUG-*.md and break anything that had already learned the format, for a
 * cosmetic gain. So `task` stays on disk and "Chore" is what anyone sees.
 *
 * machineType maps the label back, which is what keeps a round-trip through
 * the mask lossless — without the table's entry, machineType('Chore') would
 * fall through to the lower-case default and write `chore` to the file.
 *
 * The codes, labels and names all come from the record-type table (./schema.js),
 * where `task` is labelled Chore and coded CHORE. A type the table does not know
 * reads as a Chore, as it always has. A type of the project's own (STORY-0067)
 * goes round as itself: its code is its own (the table keeps codes and labels
 * unique within the store), and the Type select offers its label even when it
 * is retired (`bugTypeLabels`) — a select that cannot show the record's value
 * would save its first option, or the Chore, over it. */
const CHORE = () => typeInfo('bugs', 'task') || recordTypes('bugs').at(-1);
export const typeCode = (t) => typeInfo('bugs', t)?.code || CHORE()?.code || 'CHORE';
export const typeLabelOf = (code) => recordTypes('bugs').find((x) => x.code === code)?.label || CHORE()?.label || 'Chore';
export const machineType = (label) => recordTypes('bugs').find((x) => x.label === label)?.name
    || String(label || '').toLowerCase();

/** A bug's raw type when the table does not know it — a hand edit, or a type
 *  whose definition this clone has not pulled yet — else ''. Lists still read
 *  it as a Chore (`typeCode`), but the bug MASK shows it by its own name and
 *  sends it back unchanged (machineType of a label the table does not have is
 *  the word itself): an ordinary save must never rewrite it to `task`. */
export const unknownBugType = (raw) => (raw && !typeInfo('bugs', raw) ? String(raw) : '');

/** The labels the bug mask's Type select offers for a record coded `code`:
 *  every type that may be filed, and the record's own type when it is not one
 *  of them (it was retired), so an ordinary save never changes it. `raw`, the
 *  record's raw type, is listed by its own name when the table does not know
 *  it (`unknownBugType`), for the same reason. */
export function bugTypeLabels(code, raw = '') {
    const offered = offeredTypes('bugs').map((x) => x.label);
    const unknown = unknownBugType(raw);
    if (unknown) return offered.includes(unknown) ? offered : [...offered, unknown];
    const own = recordTypes('bugs').find((x) => x.code === code);
    return own && !offered.includes(own.label) ? [...offered, own.label] : offered;
}

/* A bug is "closed" only in the closed state. */
/** Finished with: `closed`, or a custom status whose category is finished. */
export const isClosed = (t) => isFinished('bugs', t.rawType || 'bug', t.rawStatus);

export function initials(name) {
    const s = String(name || '').trim();
    if (!s) return '?';
    const parts = s.split(/[\s,]+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return s.slice(0, 2).toUpperCase();
}

/* ── bridge client (same-origin) ────────────────────────────────── */

async function apiGet(path) {
    const res = await fetch(apiUrl(path), { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`GET ${path} → ${res.status}`);
    return res.json();
}
async function apiPost(path, body) {
    const res = await fetch(apiUrl(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => null);
    // A refused edit names its problem ("Environment is required.") — surface
    // that rather than a bare status code, as backlog_data.js's apiPost does.
    if (!res.ok) {
        const err = new Error(j?.error || `POST ${path} → ${res.status}`);
        // An auto-save refused because the file moved on under it (autosave.js).
        err.conflict = !!j?.conflict;
        err.status = res.status;
        throw err;
    }
    // A record was written by this page: the bridge does not echo our own
    // writes back as a store event, so whatever watches the stores (alerts.js)
    // hears it here.
    try { window.dispatchEvent(new CustomEvent('bugdesk:saved', { detail: { store: 'bugs', path } })); } catch { /* no window */ }
    return j;
}

/** Full bug (description markdown + comments thread). */
export async function fetchBug(id) {
    const j = await apiGet(`/bugs/${id}`);
    if (!j.ok) throw new Error(j.error || 'not found');
    return j.bug;
}
/** Start the automations a saved action queued (./automation_runs.js), without waiting. */
export const startRuns = (store, id, runs) =>
    import('./automation_runs.js').then((m) => m.startAutomationRuns(store, id, runs))
        .catch((err) => console.warn('[bugdesk] automations could not be started', err));

/** Patch frontmatter (status/severity/subsystem/type/title/assignee/reporter/labels/links).
 *  `actor` is who is making the change — the bridge writes it into ## History,
 *  never into frontmatter. */
export async function patchBug(id, patch, actor = HUMAN_AUTHOR) {
    // Automations an action queued (STORY-0078) start once the save worked,
    // and are not part of what is saved. An action that does nothing else
    // saves nothing, and starts them all the same.
    const { automations: runs, ...rest } = patch || {};
    if (runs?.length && !Object.keys(rest).length) {
        const bug = await fetchBug(id);
        startRuns('bugs', id, runs);
        return bug;
    }
    const j = await apiPost(`/bugs/${id}`, { ...rest, actor });
    if (!j.ok) throw new Error(j.error || 'update failed');
    announceConverted('bugs', id, j);
    if (runs?.length) startRuns('bugs', id, runs);
    return j.bug;
}

/**
 * A save whose flow converted the record (STORY-0077) made a new one, and may
 * have deleted this one. Every page that saves an action calls the patch
 * functions here, so they say so once, as a `bugdesk:converted` event on the
 * window, and the app opens the new record (ref_autolink.js followConversions).
 * The copy that saved is named, so a tracker copy's save is followed by its own.
 */
export function announceConverted(store, id, j) {
    const win = globalThis.window || globalThis;
    if (!j?.converted || typeof win.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
    win.dispatchEvent(new CustomEvent('bugdesk:converted', {
        detail: { from: { store, id: Number(id) }, created: j.converted, deleted: !!j.deleted, copy: copyId() },
    }));
}
/** Close this bug as a duplicate of another record: links it, closes it, records
 *  the transition and comments on both — one request, because it is one act.
 *  `target` is a stored ref ("52" or "STORY-0007").
 *  @returns {Promise<{bug, target:{store,id,ref,title}, targetNoted:boolean}>} */
export async function duplicateBug(id, { target, actor = HUMAN_AUTHOR, comment = '' } = {}) {
    const j = await apiPost(`/bugs/${id}/duplicate-of`, { target, actor, comment });
    if (!j.ok) throw new Error(j.error || 'could not close as duplicate');
    return j;
}
/** Create a new bug. The ID is assigned automatically by the bridge — never sent. */
export async function createBug(fields) {
    const j = await apiPost('/bugs', fields);
    if (!j.ok) throw new Error(j.error || 'create failed');
    return j.bug;
}
/** Append a comment. author defaults to HUMAN_AUTHOR — this UI is the human's. */
export async function postComment(id, body, author = HUMAN_AUTHOR) {
    const j = await apiPost(`/bugs/${id}/comments`, { author, body });
    if (!j.ok) throw new Error(j.error || 'comment failed');
    return j.bug;
}

/**
 * Replace the text of one comment in either store. `index` is the comment's
 * position in the thread, oldest first; `date` and `author` are what the page
 * showed there, and the bridge refuses the edit if the file no longer has them.
 * `path` is `/bugs/<id>` or `/backlog/<id>`. Resolves to the bridge's answer.
 */
export async function editRecordComment(path, index, { date, author }, body) {
    const res = await fetch(apiUrl(`${path}/comments/${index}`), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ date, author, body }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(j?.error || `edit failed (${res.status})`);
    return j;
}

/** Move a bug to the store's trash. */
export async function deleteBug(id) {
    const res = await fetch(apiUrl(`/bugs/${id}`), { method: 'DELETE', headers: { accept: 'application/json' } });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(j?.error || `delete failed (${res.status})`);
    return j;
}

/**
 * A record's `updated` value, as the reader's local time to the minute.
 *
 * The bridge writes `updated` in UTC (`2026-09-13T14:05Z`) so records written in
 * different time zones sort by the real clock. On screen that reads as the
 * reader's own time, `2026-09-13 16:05`, which still sorts as text and still
 * starts with the date the date filters read. A stamp with no zone is taken as
 * UTC, the store's convention. A date-only value from before timestamps, or
 * anything unrecognised, is shown exactly as written.
 */
export function formatStamp(raw) {
    const s = String(raw ?? '').trim();
    const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(s);
    if (!m) return s;
    const zone = !m[4] || m[4].toUpperCase() === 'Z' ? 'Z'
        : m[4].includes(':') ? m[4] : `${m[4].slice(0, 3)}:${m[4].slice(3)}`;
    const d = new Date(`${m[1]}T${m[2]}:${m[3]}:00${zone}`);
    if (Number.isNaN(d.getTime())) return s;
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ── live store (populated by loadData) ─────────────────────────── */

export let TICKETS = [];
export let TEAM = [];

/** Map a bridge bug-summary onto the ticket shape the pages expect.
 *  There is NO SLA in BugDesk, so the "SLA" column carries `updated`. */
function mapBug(b) {
    return {
        id: `#${b.id}`,          // display id (routing key)
        bugId: b.id,             // numeric id (for /api/bugs/{id} calls)
        pri: b.pri,              // 1..4 from severity (crash/high/medium/low)
        type: typeCode(b.type),  // BUG | REG | TASK
        summary: b.title,
        status: humanizeStatus(b.status, b.type || 'bug'),
        rawStatus: b.status,
        rawType: b.type || 'bug',
        assignee: b.assignee || HUMAN_AUTHOR,
        reporter: b.reporter || '',   // '' = unrecorded; read it as HUMAN_AUTHOR, never as nobody
        history: b.history || 0,      // a COUNT in the summary; the full record carries the array
        stage: b.stage,          // 0..3 → STAGES chevrons
        subsystem: b.subsystem || 'unsorted',
        severity: b.severity,
        resolution: b.resolution || '',   // how it ended (STORY-0050); '' while open
        labels: Array.isArray(b.labels) ? b.labels : [],
        // Relationships to other bugs ("blocks 47"). Only this bug's own side —
        // see links.js for why the inverse is derived rather than stored.
        links: Array.isArray(b.links) ? b.links : [],
        // Custom fields (schema.js): name -> value, as strings.
        fields: b.fields && typeof b.fields === 'object' ? b.fields : {},
        // Why a calculated field shows blank, by field name (the full record only).
        calcErrors: b.calcErrors && typeof b.calcErrors === 'object' ? b.calcErrors : {},
        // Converted already (STORY-0077): its menus offer no converting action.
        convertedTo: b.convertedTo || '',
        created: b.created || '',
        sla: formatStamp(b.updated),    // no SLA concept — show `updated`, in local time
        comments: b.comments || 0,
        // Fields that power the left filter rail's "needs my reply".
        lastCommentAuthor: b.lastCommentAuthor || null,
        lastCommentDate: b.lastCommentDate || null,
    };
}

/** The counts the last loadData took, kept so a roster change can redraw TEAM
 *  without fetching every bug again. */
let _counts = { seen: new Map(), openByAssignee: new Map(), closedByAssignee: new Map() };

/** Fetch /api/bugs + /api/meta and (re)populate the live store. */
export async function loadData() {
    const [bugsRes, metaRes] = await Promise.all([apiGet('/bugs'), apiGet('/meta')]);
    const bugs = Array.isArray(bugsRes.bugs) ? bugsRes.bugs : [];
    TICKETS = bugs.map(mapBug);

    const byAssignee = metaRes.byAssignee || {};

    // TEAM: one row per assignee. `inc` = open bugs,
    // `other` = closed, `load` = open relative to the busiest assignee.
    //
    // Counted case-insensitively, and WHICH names get a row is teamNames()'s
    // decision — the roster plus whoever is actually carrying something. The
    // aggregate from /api/meta contributes names, not counts: it knows every
    // assignee the store has ever had, which is exactly the set that needs
    // filtering rather than listing.
    const openByAssignee = new Map(), closedByAssignee = new Map(), seen = new Map();
    const note = (name) => {
        const clean = String(name || '').trim();
        if (!clean) return null;
        const key = clean.toLowerCase();
        if (!seen.has(key)) seen.set(key, { name: clean, open: 0 });
        return key;
    };
    for (const name of Object.keys(byAssignee)) note(name);
    for (const t of TICKETS) {
        const key = note(t.assignee || HUMAN_AUTHOR);
        if (!key) continue;
        const bucket = isClosed(t) ? closedByAssignee : openByAssignee;
        bucket.set(key, (bucket.get(key) || 0) + 1);
    }
    for (const [key, entry] of seen) entry.open = openByAssignee.get(key) || 0;

    _counts = { seen, openByAssignee, closedByAssignee };
    buildTeam();
    return { count: bugs.length };
}

/** TEAM from the last counts and the roster as it is NOW — run by loadData, and
 *  by applyRoster when somebody joins the team while the page is open. */
function buildTeam() {
    const { seen, openByAssignee, closedByAssignee } = _counts;
    const names = teamNames(seen);
    const maxOpen = Math.max(1, ...names.map((n) => openByAssignee.get(n.toLowerCase()) || 0));
    TEAM = names.map((name) => {
        const key = name.toLowerCase();
        const inc = openByAssignee.get(key) || 0;
        const other = closedByAssignee.get(key) || 0;
        const presence = inc > 0 ? 'online' : 'away';
        return {
            name,
            initials: initials(name),
            presence,
            inc,
            other,
            load: Math.round((inc / maxOpen) * 100) / 100,
            me: name.toLowerCase() === HUMAN_AUTHOR.toLowerCase(),
        };
    });
}
