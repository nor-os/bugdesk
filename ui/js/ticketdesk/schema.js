/**
 * ticketdesk/schema.js — the project's record schema, as every page reads it.
 *
 * `.bugdesk/project.json`'s `schema` (see server/RecordSchema.cs) gives each
 * record type its own fields, hides optional built-in fields and adds statuses.
 * The bridge sends it with the config, before any page module is evaluated, so
 * it is read here once at load — the same way the roster is — and a saved
 * change takes effect on the next reload. `setSchema` updates the live copy for
 * the page that saved it.
 *
 * TYPES ARE KEYED BY STORE: the bug store's `task` (shown as Chore) and the
 * backlog's `task` are different records with different fields. Every function
 * here takes the store as well as the type.
 *
 * A custom field's value lives in the record as one more frontmatter line, and
 * the bridge hands it over as `record.fields[name]` — a string, whatever the
 * type. Nothing here rewrites a record: hiding or removing a field changes what
 * is shown, and the values stay in the files.
 *
 * THE RECORD-TYPE TABLE lives here too (EPIC-0063, docs/record-types.md): which
 * types each store holds, what each is called, its prefix, icon and parents, and
 * the statuses it walks — with their categories, roles and resolutions. The
 * bridge builds it (server/RecordTypes.cs) and sends it as `schema.recordTypes`;
 * `recordTypes`, `typeInfo`, `statusesOf`, `roleStatus`, `resolutionsFor`,
 * `defaultResolutionFor` and `resolutionCatalogue` are how every other module
 * reads it. They read it at CALL time, so a module that asks while it renders
 * always sees the table this page loaded. Nothing else in the UI keeps a list
 * of type names: the SEED below is the one copy, used when no bridge sent a
 * table (a test, an old bridge), and it matches RecordTypes.cs's seed exactly —
 * scripts/test-server-types.mjs holds the two together.
 */

import { CONFIG, apiUrl } from './instance.js';
import { EMBEDDED } from '../core/page_config.js';
import { BACKLOG_PREFIXES, BUG_PREFIX } from './refs.js';

const EMPTY = { types: {}, warnings: [], hideable: {}, builtinStatuses: {}, fieldTypes: [], categories: [] };

/** What a field type is called in the UI. */
export const FIELD_TYPE_LABEL = { text: 'Text', number: 'Number', date: 'Date', bool: 'Yes/no', choice: 'Choice', calculated: 'Calculated' };
export const CATEGORY_LABEL = { active: 'Active', waiting: 'Waiting', finished: 'Finished' };

/* ── the seed ──────────────────────────────────────────────────────────
 *
 * The built-in types, exactly as server/RecordTypes.cs seeds them. A status's
 * `resolutions` is left out where it means "the whole catalogue" — and `[]` is
 * a finished status that asks for none, as backlog `done` does. `code` is the
 * bug type filter's value (BUG, REG, CHORE: "task" is the backlog's word, so a
 * Chore never reads as one), and `trackerOnly` marks the level only TRACKER
 * mode files; both are the UI's own and never come from the bridge. */

const status = (name, label, category, role, more = {}) => ({ name, label, category, role, ...more });

const SEED_STATUSES = {
    bugs: [
        status('open', 'Open', 'active', 'start'),
        status('investigation', 'Investigation', 'active', 'work'),
        status('testing', 'Testing', 'active', 'review'),
        status('closed', 'Closed', 'finished', 'done', { resolution: 'fixed' }),
    ],
    backlog: [
        status('draft', 'Draft', 'active', 'start'),
        status('refined', 'Refined', 'active', 'ready'),
        status('in-progress', 'In progress', 'active', 'work'),
        status('review', 'Review', 'active', 'review'),
        status('done', 'Done', 'finished', 'done', { resolutions: [] }),
        status('dropped', 'Dropped', 'finished', 'dropped', { resolution: 'wont-fix' }),
    ],
};

const BUG_LADDER = ['open', 'investigation', 'testing', 'closed'];

/** The built-in types per store, in the order every list shows them. `ladder`
 *  is the statuses each walks; a backlog type also has `dropped`, off every
 *  ladder and always legal. `parents` lists the conventional level first.
 *  `newFields` is what New item asks a new record of the type for (the Parent
 *  row is derived from `parents`, never listed): a bug type a severity and
 *  nothing backlog-shaped, since Bug.cs has no due, points or phase. */
const BUG_FIELDS = ['severity'];
const SEED_TYPES = {
    bugs: [
        { name: 'bug', label: 'Bug', plural: 'Bugs', icon: 'bug_report', code: 'BUG', parents: [], ladder: BUG_LADDER,
          newFields: BUG_FIELDS },
        { name: 'regression', label: 'Regression', plural: 'Regressions', icon: 'history', code: 'REG', parents: [], ladder: BUG_LADDER,
          newFields: BUG_FIELDS },
        { name: 'task', label: 'Chore', plural: 'Chores', icon: 'build', code: 'CHORE', parents: [], ladder: BUG_LADDER,
          newFields: BUG_FIELDS },
    ],
    backlog: [
        // A project is a container, not a unit of work: nothing about it is
        // refined or reviewed — its epics and stories are, one at a time. So it
        // is not estimated, and it is the one type not asked for acceptance
        // criteria: what "done" means for it is that the work inside it is done.
        // A project and an epic carry the milestone label (`phase`) everything
        // below them inherits.
        { name: 'project', label: 'Project', plural: 'Projects', icon: 'folder_special', trackerOnly: true,
          parents: [], ladder: ['draft', 'in-progress', 'done'], newFields: ['phase', 'due'] },
        { name: 'epic', label: 'Epic', plural: 'Epics', icon: 'workspaces',
          parents: ['project'], ladder: ['draft', 'refined', 'in-progress', 'done'],
          newFields: ['phase', 'points', 'due', 'acceptance'] },
        { name: 'story', label: 'Story', plural: 'Stories', icon: 'article',
          parents: ['epic', 'project'], ladder: ['draft', 'refined', 'in-progress', 'review', 'done'],
          newFields: ['points', 'due', 'acceptance'] },
        // A task does NOT inherit its parent's acceptance criteria — it has its
        // own, or none — so it is asked for them like anything else.
        { name: 'task', label: 'Task', plural: 'Tasks', icon: 'check_box_outline_blank',
          parents: ['story', 'epic', 'project'], ladder: ['draft', 'in-progress', 'done'],
          newFields: ['points', 'due', 'acceptance'] },
    ],
};

/** How a finished record ended (STORY-0050), `{name, label}`: the start of each
 *  store's catalogue, the same six words in both. */
const SEED_RESOLUTIONS = [
    { name: 'fixed', label: 'Fixed' }, { name: 'wont-fix', label: 'Won\'t fix' },
    { name: 'cannot-reproduce', label: 'Cannot reproduce' }, { name: 'not-a-bug', label: 'Not a bug' },
    { name: 'works-as-designed', label: 'Works as designed' }, { name: 'duplicate', label: 'Duplicate' },
];

/** The type a type the table does not know is READ as: a story, whose full
 *  ladder offers every move rather than none — or, in the bug store, a bug. */
const FALLBACK = { bugs: 'bug', backlog: 'story' };

/** A store's everyday type — what a new or converted record is unless somebody
 *  says otherwise, and what a type the table does not know is read as. */
export const defaultType = (store) => FALLBACK[store] || FALLBACK.backlog;

/** What a finished status that names no default of its own preselects. */
const storeDefaultResolution = (store) => (store === 'bugs' ? 'fixed' : 'wont-fix');

const STORES = ['bugs', 'backlog'];

function normalise(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const out = {
        types: s.types && typeof s.types === 'object' ? s.types : {},
        warnings: Array.isArray(s.warnings) ? s.warnings : [],
        hideable: s.hideable || { bugs: ['severity', 'subsystem', 'labels', 'links', 'resolution'],
            backlog: ['phase', 'due', 'points', 'subsystem', 'labels', 'links', 'resolution'] },
        builtinStatuses: s.builtinStatuses || {},
        fieldTypes: s.fieldTypes?.length ? s.fieldTypes : ['text', 'number', 'date', 'bool', 'choice'],
        categories: s.categories?.length ? s.categories : ['active', 'waiting', 'finished'],
        // The built-in fields a status rule may ask for (RecordSchema.RuleBuiltins).
        ruleBuiltins: s.ruleBuiltins || { bugs: ['assignee', 'reporter', 'severity', 'subsystem', 'labels'],
            backlog: ['assignee', 'reporter', 'due', 'points', 'phase', 'subsystem', 'labels'] },
    };
    // The catalogue first: a seeded table checks each status's resolutions against it.
    out.resolutions = Object.fromEntries(STORES.map((st) => [st,
        Array.isArray(s.resolutions?.[st]) && s.resolutions[st].length
            ? s.resolutions[st].filter((r) => r?.name).map((r) => ({ name: r.name, label: r.label || r.name, builtin: r.builtin !== false && SEED_RESOLUTIONS.some((b) => b.name === r.name) }))
            : SEED_RESOLUTIONS.map((r) => ({ ...r, builtin: true }))]));
    out.recordTypes = buildTable(s.recordTypes, out.types, out.resolutions);
    return out;
}

/* ── building the table ───────────────────────────────────────────── */

/** The parts a status can play in its type's lifecycle (STORY-0066). */
export const ROLES = ['start', 'ready', 'work', 'review', 'done', 'dropped'];

/**
 * The role rules, applied the way the bridge applies them (RecordTypes.CheckRoles)
 * to the seeded table: a role on the wrong kind of status (done and dropped are
 * finished, the others are not), or held by a second status, is taken off it —
 * the type's own statuses first, so a custom status never takes the part a
 * built-in one plays. Only for a page with no table from a bridge; the bridge's
 * table arrives already checked, and a save that breaks a rule is refused there.
 */
function checkRoles(statuses) {
    const held = new Set();
    const order = statuses.map((x, i) => i).sort((a, b) => (statuses[a].custom ? 1 : 0) - (statuses[b].custom ? 1 : 0) || a - b);
    for (const i of order) {
        const x = statuses[i];
        if (!x.role) continue;
        const ends = x.role === 'done' || x.role === 'dropped';
        if (!ROLES.includes(x.role) || ends !== (x.category === 'finished') || held.has(x.role)) statuses[i] = { ...x, role: '' };
        else held.add(x.role);
    }
    return statuses;
}

/**
 * `"resolutions": "*"` on an override (RecordSchema.AnyResolutions): any
 * resolution in the catalogue. An override with no list keeps the SEED's, so a
 * status seeded with one of its own (backlog `done` asks for none) says "any"
 * with this, and follows the catalogue as it grows.
 */
export const ANY_RESOLUTION = '*';

/**
 * A finished status's resolutions as the bridge settles them (RecordTypes.Settle),
 * for a page with no table from a bridge: `{resolutions?, resolution?}`, the
 * list left out for the whole catalogue. Names the catalogue lacks are left out
 * (and a list of nothing else is the whole catalogue); a default the status does
 * not allow falls back to `fallback` (a built-in's seeded one), else the store's,
 * else the first the status lists.
 */
function settle(store, list, given, fallback, catalogue) {
    const names = new Set((catalogue || SEED_RESOLUTIONS).map((r) => r.name));
    let allowed = Array.isArray(list) ? list.filter((r) => names.has(r)) : null;
    if (allowed && !allowed.length && list.length) allowed = null;
    const ok = (r) => (allowed ? allowed.includes(r) : names.has(r));
    const resolution = (given && ok(given) && given) || (fallback && ok(fallback) && fallback)
        || (allowed ? allowed[0] || '' : storeDefaultResolution(store));
    return { ...(allowed ? { resolutions: allowed } : {}), ...(resolution ? { resolution } : {}) };
}

/**
 * Add a built-in type's custom statuses to its lifecycle the way the bridge does
 * (RecordTypes.Place): each after the status its `after` names; otherwise a
 * finished one at the end and any other before the first finished one. A
 * custom status is a place a record can be put, never a rung of the ladder.
 */
function placeCustom(store, statuses, custom, catalogue) {
    for (const c of custom || []) {
        if (!c?.name || statuses.some((x) => x.name === c.name)) continue;
        const finished = c.category === 'finished';
        const entry = { name: c.name, label: c.label || c.name, category: c.category || 'active', role: c.role || '',
            ...(finished ? settle(store, c.resolutions, c.resolution, '', catalogue) : {}), custom: true, after: c.after || '' };
        const at = c.after ? statuses.findIndex((x) => x.name === c.after) : -1;
        if (at >= 0) statuses.splice(at + 1, 0, entry);
        else if (finished) statuses.push(entry);
        else {
            const first = statuses.findIndex((x) => x.category === 'finished');
            statuses.splice(first < 0 ? statuses.length : first, 0, entry);
        }
    }
    return statuses;
}

/** `map[key]` when the map holds the key itself, else undefined: a type name the
 *  project chose may be `constructor` or `toString`, which a plain object
 *  answers from its prototype. */
const ownKey = (map, key) => (map && typeof map === 'object' && Object.hasOwn(map, key) ? map[key] : undefined);

/** The prefix a new record of the type is filed under, from this copy's numbering. */
const seedPrefix = (store, name) => (store === 'bugs' ? BUG_PREFIX : ownKey(BACKLOG_PREFIXES, name) || BACKLOG_PREFIXES.task);

/** A custom type's default prefix (Numbering.DefaultPrefixOf): its name in
 *  capitals, letters only, at most twelve — `question` files as QUESTION-0012. */
export const defaultPrefixOf = (name) => String(name || '').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 12);

/**
 * A type of the project's own (STORY-0067) as the bridge would send it, from its
 * schema entry: everything it is comes from the entry, and its statuses are its
 * whole lifecycle, settled as the bridge settles them. Only for a page with no
 * table from a bridge.
 */
function customEntry(store, name, spec, order, catalogue) {
    const statuses = (Array.isArray(spec.statuses) ? spec.statuses : []).filter((x) => x?.name).map((c) => ({
        name: c.name, label: c.label || c.name, category: c.category || 'active', role: c.role || '',
        ...(c.category === 'finished' ? settle(store, c.resolutions, c.resolution, '', catalogue) : {}),
    }));
    checkRoles(statuses);
    const label = spec.label || name;
    return {
        name, label, plural: spec.plural || `${label}s`, icon: spec.icon || 'label', color: spec.color || '',
        prefix: customPrefix(store, name), parents: Array.isArray(spec.parents) ? [...spec.parents] : [],
        custom: true, retired: !!spec.retired, from: spec.from || '', order,
        statuses, ladder: statuses.filter((x) => x.role !== 'dropped').map((x) => x.name),
        lifecycle: spec.lifecycle !== false,
        offerNew: spec.offerNew !== false,
        ...(Array.isArray(spec.children) ? { children: [...spec.children] } : {}),
    };
}

/** The prefix a custom type files under in this copy's numbering: its own, else
 *  (backlog) its name in capitals or (bugs) the store's shared one. */
function customPrefix(store, name) {
    if (store === 'bugs') {
        const map = CONFIG.numbering?.bugs?.prefix;
        return String(ownKey(map, name) || BUG_PREFIX).toUpperCase();
    }
    return String(ownKey(CONFIG.numbering?.backlog?.prefix, name) || ownKey(BACKLOG_PREFIXES, name) || defaultPrefixOf(name)).toUpperCase();
}

/** A non-blank string from a schema entry, or null for the seed's own. */
const given = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * One seeded type as the bridge would send it, with `spec` the schema's entry
 * for it: the statuses it adds, and what its `overrides` change about its
 * built-in ones — roles and resolutions, and since STORY-0073 a label, or
 * `removed` (the type no longer walks it: off its statuses and its ladder,
 * listed in `removed`) — and what the entry says about the type itself, its
 * label, plural, icon, colour, parents and `retired` (STORY-0073). None of it
 * for the fallback an unknown type is read as.
 */
function seedEntry(store, seed, name, order, spec, catalogue) {
    const byName = Object.fromEntries(SEED_STATUSES[store].map((x) => [x.name, x]));
    const overrides = spec?.overrides && typeof spec.overrides === 'object' ? spec.overrides : {};
    const walks = [...seed.ladder, ...(store === 'backlog' ? ['dropped'] : [])];
    const removed = walks.filter((n) => overrides[n]?.removed === true);
    const statuses = walks.filter((n) => !removed.includes(n)).map((n) => {
        const { resolutions: _list, resolution: _def, ...base } = byName[n];
        const o = overrides[n] || {};
        // An override's list replaces the seeded one; "*" is the whole catalogue.
        const list = o.resolutions === ANY_RESOLUTION ? null : Array.isArray(o.resolutions) ? o.resolutions : byName[n].resolutions;
        return {
            ...base, ...(given(o.label) ? { label: given(o.label) } : {}), ...(typeof o.role === 'string' ? { role: o.role } : {}),
            ...(base.category === 'finished' ? settle(store, list,
                o.resolution, byName[n].resolution || '', catalogue) : {}),
        };
    });
    const label = given(spec?.label) || seed.label;
    const color = given(spec?.color) || '';
    return {
        name, label, plural: given(spec?.plural) || (given(spec?.label) ? `${label}s` : seed.plural),
        icon: given(spec?.icon) || seed.icon, color, prefix: seedPrefix(store, name),
        parents: Array.isArray(spec?.parents) ? [...spec.parents] : [...seed.parents],
        custom: false, retired: spec?.retired === true, from: '', order,
        statuses: checkRoles(placeCustom(store, statuses, spec?.statuses, catalogue)),
        ladder: seed.ladder.filter((n) => !removed.includes(n)), removed,
        lifecycle: spec?.lifecycle !== false,
        offerNew: spec?.offerNew !== false,
        ...(Array.isArray(spec?.children) ? { children: [...spec.children] } : {}),
    };
}

/** A built-in type as seeded — `{name, label, plural, icon, parents, ladder}` —
 *  or null: what Settings › Record types shows beside a built-in type's own
 *  label, plural and icon (STORY-0073), and writes only where they differ. */
export const seededType = (store, name) => {
    const hit = (SEED_TYPES[store] || []).find((x) => x.name === name);
    return hit ? JSON.parse(JSON.stringify({ name: hit.name, label: hit.label, plural: hit.plural, icon: hit.icon,
        parents: hit.parents, ladder: hit.ladder })) : null;
};

/**
 * The table: the bridge's, when it sent one, otherwise the seed with the
 * schema's custom statuses placed into it. Each entry is completed with what
 * the UI adds of its own — its store, the bug filter `code` and `trackerOnly`,
 * taken from the seed for a built-in type.
 */
function buildTable(sent, types, catalogues) {
    const out = {};
    for (const store of STORES) {
        let list = Array.isArray(sent?.[store]) ? sent[store] : null;
        if (!list) {
            list = SEED_TYPES[store].map((seed, i) => seedEntry(store, seed, seed.name, i, types?.[store]?.[seed.name], catalogues?.[store]));
            // The project's own types follow, in the order the schema lists them.
            for (const [name, spec] of Object.entries(types?.[store] || {})) {
                if (spec?.custom === true && !SEED_TYPES[store].some((x) => x.name === name)) {
                    list.push(customEntry(store, name, spec, list.length, catalogues?.[store]));
                }
            }
        }
        out[store] = authorPhaseOnContainers(store, uniqueCodes(list.filter((t) => t?.name).map((t, i, all) => finishEntry(store, t, i, all))), types);
    }
    return out;
}

/**
 * A backlog type of the project's own that other types hang under (STORY-0069)
 * rolls up like an epic, so it carries the phase its children inherit: New
 * item asks for one, and the item page lets it be written. Only a type some
 * type lists in `parents` counts here — the table, never what the records
 * happen to hold, because a row that comes and goes as records are filed is a
 * row nobody can learn. A built-in type keeps exactly what it always had (a
 * story is a container, and still inherits its epic's phase), and a type that
 * hides `phase` is left alone: New item would only drop the row again.
 */
function authorPhaseOnContainers(store, list, types) {
    if (store !== 'backlog') return list;
    const held = new Set(list.flatMap((t) => t.parents));
    for (const t of list) {
        if (!t.custom || !held.has(t.name) || t.newFields.includes('phase')) continue;
        if ((types?.[store]?.[t.name]?.hidden || []).includes('phase')) continue;
        t.newFields = ['phase', ...t.newFields];
    }
    return list;
}

/**
 * The bug mask names a type by its filter code and turns its LABEL back into the
 * name it writes (data.js), so two types sharing a code would send a record of
 * one to the other — a custom type coded REG would be saved as a regression.
 * A code taken by an earlier type falls back to the type's name in capitals,
 * and then to `TYPE:<name>`, which no prefix can be.
 */
function uniqueCodes(list) {
    const taken = new Set();
    for (const t of list) {
        if (t.code === undefined) continue;
        for (const c of [t.code, t.name.toUpperCase(), `TYPE:${t.name}`]) {
            if (taken.has(c)) continue;
            t.code = c;
            break;
        }
        taken.add(t.code);
    }
    return list;
}

/** The built-in statuses a built-in type's seed walks that `statuses` lacks:
 *  what the project took off it (STORY-0073). None for any other type. */
function removedOf(store, name, statuses) {
    const seed = SEED_TYPES[store]?.find((x) => x.name === name);
    if (!seed) return [];
    return [...seed.ladder, ...(store === 'backlog' ? ['dropped'] : [])].filter((n) => !statuses.some((x) => x.name === n));
}

/**
 * What New item asks a new record of the type for: a built-in's own; a type the
 * seed does not hold gets those of the type it was copied `from` — followed
 * through the table, so a copy of a copy of an epic still asks for a phase —
 * else its store's everyday type's (a story's, or a bug's).
 */
function newFieldsOf(store, t, list) {
    const seen = new Set();
    for (let cur = t; cur?.name && !seen.has(cur.name);) {
        seen.add(cur.name);
        const seed = SEED_TYPES[store].find((x) => x.name === cur.name);
        if (seed) return seed.newFields;
        if (!cur.from) break;
        cur = (list || []).find((x) => x?.name === cur.from) || { name: cur.from };
    }
    return SEED_TYPES[store].find((x) => x.name === FALLBACK[store]).newFields;
}

function finishEntry(store, t, i, list = null) {
    const seed = SEED_TYPES[store].find((x) => x.name === t.name);
    const label = t.label || seed?.label || t.name;
    const statuses = (Array.isArray(t.statuses) ? t.statuses : []).filter((x) => x?.name)
        .map((x) => ({ ...x, label: x.label || x.name, category: x.category || 'active', role: x.role || '' }));
    const prefix = String(t.prefix || seedPrefix(store, t.name)).toUpperCase();
    return {
        ...t, store, label,
        plural: t.plural || `${label}s`,
        icon: t.icon || seed?.icon || 'label',
        parents: Array.isArray(t.parents) ? t.parents : [],
        // STORY-0082: the children it takes (absent: any); STORY-0083: whether
        // it walks a lifecycle of its own.
        children: Array.isArray(t.children) ? t.children : null,
        lifecycle: t.lifecycle !== false,
        offerNew: t.offerNew !== false,
        order: Number.isInteger(t.order) ? t.order : i,
        statuses,
        ladder: Array.isArray(t.ladder) ? t.ladder : statuses.filter((x) => x.role !== 'dropped' && !x.custom).map((x) => x.name),
        // The built-in statuses the type no longer walks (STORY-0073): the
        // bridge sends what it walks, so they are what its seed has and it lacks.
        removed: Array.isArray(t.removed) ? t.removed : removedOf(store, t.name, statuses),
        trackerOnly: !!seed?.trackerOnly,
        // What New item asks a new record of it for (newFieldsOf).
        newFields: [...newFieldsOf(store, t, list)],
        // A bug type's filter code: the built-in's own; a type with a prefix of
        // its own goes by it, any other by its name in capitals.
        ...(store === 'bugs' ? { code: seed?.code || (prefix !== BUG_PREFIX ? prefix : t.name.toUpperCase()) } : {}),
    };
}

/* Evaluated here, below every helper it calls: the page's schema and table. */
let S = normalise(CONFIG.schema);

/* ── reading the table ────────────────────────────────────────────── */

/**
 * A built-in type's lifecycle as `spec` — an entry as Settings › Record types
 * holds it, not yet saved — would make it, placed and settled the way the
 * table is (`seedEntry`): its overrides' labels, roles, resolutions and
 * removals, and the statuses it adds. What the editor shows and copies while
 * a change is unsaved; `catalogue` is the resolutions it may name. Null for
 * a type the seed does not hold.
 */
export function draftStatuses(store, name, spec, catalogue = null) {
    const seed = (SEED_TYPES[store] || []).find((x) => x.name === name);
    if (!seed) return null;
    return seedEntry(store, seed, name, 0, spec || null, catalogue || S.resolutions?.[store] || SEED_RESOLUTIONS).statuses;
}

/** The types of a store, in order, retired ones included (each says `retired`). */
export const recordTypes = (store) => S.recordTypes[store] || [];

/** One type's entry — label, plural, icon, prefix, parents, statuses, ladder —
 *  or null for a type the table does not know. */
export const typeInfo = (store, type) => recordTypes(store).find((t) => t.name === type) || null;

/** The entry, or what an unknown type is read as: the fallback's seed, under
 *  the unknown name, with none of the project's own statuses. */
function typeOrFallback(store, type) {
    const hit = typeInfo(store, type);
    if (hit) return hit;
    const seed = SEED_TYPES[store]?.find((x) => x.name === FALLBACK[store]) || SEED_TYPES.backlog[2];
    return finishEntry(store, seedEntry(SEED_TYPES[store] ? store : 'backlog', seed, String(type || ''),
        Math.max(0, recordTypes(store).length - 1), null, S.resolutions?.[store]), 0);
}

/**
 * The types this page OFFERS to file: every type that is not retired, without
 * the tracker-only level outside TRACKER mode. Rendering is a different list —
 * everything in `recordTypes`: a store is shared and may have been written in
 * the other mode, so nothing may refuse to draw a type merely because this page
 * would not create one.
 */
export const offeredTypes = (store) =>
    recordTypes(store).filter((t) => !t.retired && (!t.trackerOnly || CONFIG.mode === 'tracker'));

/** The types New offers: the offered ones, less those made elsewhere
 *  (`offerNew: false`, like an Allocation, made from its parent's table). */
export const newTypes = (store) => offeredTypes(store).filter((t) => t.offerNew !== false);

/** A type's statuses in order, as entries `{name, label, category, role, …}`:
 *  its ladder, `dropped` in the backlog, and the ones the project added. */
export const statusesOf = (store, type) => typeOrFallback(store, type).statuses;

/** A type's ladder — its statuses in order, without `dropped` and without the
 *  ones a project added. An unknown backlog type walks the story's. */
export const ladderOf = (store, type) => typeOrFallback(store, type).ladder;

/** The status of this type that plays `role` (start, ready, work, review, done,
 *  dropped), or null when none does. */
export const roleStatus = (store, type, role) => statusesOf(store, type).find((x) => x.role === role)?.name || null;

/** The role `status` plays in this type, or '' — for a status with none, or one
 *  the type does not have. A built-in status the type took off (STORY-0073)
 *  answers as it was seeded, as the bridge's `RoleOf` does (`knownStatus`). */
export const roleOf = (store, type, status) => knownStatus(store, type, status)?.role || '';

/**
 * Where a new record of this type begins: its `start` status (draft, open). A
 * type whose start role was taken away by hand begins at its first status that
 * is not finished, as the bridge's `TypeEntry.Start` does.
 */
export const startStatus = (store, type) => roleStatus(store, type, 'start')
    || statusesOf(store, type).find((x) => x.category !== 'finished')?.name || statusesOf(store, type)[0]?.name || '';

/**
 * Where a record of this type is PUT DOWN without being finished — a duplicate,
 * a converted record: its `dropped` status, else its `done` one (a bug type has
 * no dropped: a duplicate bug is closed), as the bridge's `TypeEntry.PutDown`.
 */
export const putDownStatus = (store, type) => roleStatus(store, type, 'dropped') || roleStatus(store, type, 'done')
    || statusesOf(store, type).find((x) => x.category === 'finished')?.name || startStatus(store, type);

/**
 * The status of this type that plays the part built-in `status` plays out of
 * the box — `closed` → the type's `done` status, `open` → its `start` — or
 * `status` itself when nothing else holds that role (it was taken away and
 * given to nobody) or `status` is not a built-in one. A table of moves written
 * in the built-in words (bug_transitions.js) asks this, so a project that moved
 * a role with an override sends Close and Reopen where the bridge would put the
 * record; an unconfigured project gets every word back unchanged.
 */
export function roleTarget(store, type, status) {
    const seed = (SEED_STATUSES[store] || []).find((x) => x.name === status)?.role;
    return (seed && roleStatus(store, type, seed)) || status;
}

/**
 * Where a record standing in `status` of `fromType` lands when it becomes a
 * `toType` (STORY-0071) — a retype within the store, or a convert into the
 * other one — as `{ status, how }`. The bridge's `RecordTypes.MapStatus`, step
 * for step, so the page can tell beforehand what the save will do:
 *
 *  - `same`: the new type has the status, and it is kept;
 *  - `role`: the status it plays the same part in (a Question `answering`,
 *    which is `work`, becomes an `in-progress` story);
 *  - `order`: a retype within the backlog clamps a built-in status DOWN the
 *    built-in order to the nearest rung the new ladder has (a story in review
 *    becomes an in-progress task) — only when one of its rungs is in that order,
 *    which every built-in ladder is, so the built-in types land where they
 *    always did;
 *  - `category`: a finished or waiting status to the new type's first of the
 *    same category (an active one says nothing about how far it got);
 *  - `start`: nothing matched, and it goes to the new type's start. That is a
 *    guess, and the one case the page asks about (`statusNeedsChoice`).
 */
/**
 * A status as a record that HOLDS it is read (RecordTypes.TypeEntry.Known): the
 * type's own entry, else — for a built-in status the type took off (STORY-0073)
 * — the seed's, with its fixed category and its seeded role unless another
 * status of the type plays that role now. Never for moving; only for what a
 * record left standing there counts as, and where a retype maps it.
 */
function knownStatus(store, type, status) {
    const own = statusesOf(store, type);
    const hit = own.find((x) => x.name === status);
    if (hit) return hit;
    if (!typeInfo(store, type)?.removed?.includes(status)) return null;
    const seed = (SEED_STATUSES[store] || []).find((x) => x.name === status);
    if (!seed) return null;
    const role = own.some((x) => x.role === seed.role) ? '' : seed.role;
    return { name: seed.name, label: seed.label, category: seed.category, role };
}

export function mapStatus(fromStore, fromType, status, toStore, toType) {
    const to = statusesOf(toStore, toType);
    if (to.some((x) => x.name === status)) return { status, how: 'same' };
    const from = knownStatus(fromStore, fromType, status);
    const byRole = from?.role ? to.find((x) => x.role === from.role) : null;
    if (byRole) return { status: byRole.name, how: 'role' };
    // The order step is for an active status only: a finished or waiting one
    // is matched by category, so a done record is never reopened to an active
    // rung of a type that lacks its status (RecordTypes.MapStatus).
    const held = from?.category === 'finished' || from?.category === 'waiting';
    if (fromStore === 'backlog' && toStore === 'backlog' && !held) {
        const order = SEED_STATUSES.backlog.filter((x) => x.role !== 'dropped').map((x) => x.name);
        const rank = order.indexOf(status);
        const below = rank < 0 ? [] : ladderOf(toStore, toType).filter((s) => order.includes(s) && order.indexOf(s) <= rank);
        if (below.length) return { status: below[below.length - 1], how: 'order' };
    }
    if (from?.category === 'finished' || from?.category === 'waiting') {
        const like = to.find((x) => x.category === from.category);
        if (like) return { status: like.name, how: 'category' };
    }
    return { status: startStatus(toStore, toType), how: 'start' };
}

/**
 * Must the user say where the record goes? Only when the rule above had nothing
 * to go on but the start, for a status the old type HAS: a status nobody
 * configured (a hand edit) goes to the start unasked, as a retype always sent
 * it. An unconfigured project never asks — every built-in status finds its
 * place by role or along the built-in order.
 */
export const statusNeedsChoice = (fromStore, fromType, status, toStore, toType) =>
    mapStatus(fromStore, fromType, status, toStore, toType).how === 'start'
    && statusesOf(fromStore, fromType).some((x) => x.name === status);

/** A built-in status as seeded, `{name, label, category, role, resolutions?,
 *  resolution?}`, or null — what Settings › Record types compares an override
 *  with, so it writes one only where the project differs. */
export const seededStatus = (store, name) => {
    const hit = (SEED_STATUSES[store] || []).find((x) => x.name === name);
    return hit ? JSON.parse(JSON.stringify(hit)) : null;
};

/** A store's built-in status vocabulary, in order, `dropped` included. */
export const builtinStatusNames = (store) =>
    (S.builtinStatuses?.[store]?.length ? S.builtinStatuses[store] : SEED_STATUSES[store] || []).map((x) => x.name);

/** The types that may hold a `type` — its `parents`, the conventional one first. */
export const parentTypes = (store, type) => [...(typeInfo(store, type)?.parents || [])];

/**
 * The types that may hang UNDER `type` — what a picker preselects when a child
 * is added. A type whose CONVENTIONAL parent (the first it lists) is `type`; and,
 * for a top-level type, every type that may sit straight under it: a story and a
 * task can be added to a project with no epic between, which is the arrangement
 * a follow-up tracker is mostly made of.
 */
export function childTypes(store, type) {
    const top = typeInfo(store, type) && parentTypes(store, type).length === 0;
    // A retired type makes no new records (STORY-0067), so it is never the
    // child Add child offers, nor the first one it picks. A type with no
    // lifecycle of its own (STORY-0083) is added from its own section of the
    // parent's page (an allocation from Allocations), never as a child to work.
    // A type that names the children it takes (STORY-0082) offers only those.
    const rule = typeInfo(store, type)?.children;
    return recordTypes(store).filter((t) => !t.retired && t.lifecycle !== false && t.offerNew !== false
        && (Array.isArray(rule) ? rule.includes(t.name) : (t.parents[0] === type || (top && t.parents.includes(type)))))
        .map((t) => t.name);
}

/** May a record of `child` sit under one of `parent` (STORY-0082)? A type that
 *  names no children takes any, as every type always did. */
export function takesChild(store, parent, child) {
    const rule = typeInfo(store, parent)?.children;
    return !Array.isArray(rule) || rule.includes(child);
}

/** Does `type` walk a lifecycle of its own (STORY-0083)? An Allocation does
 *  not: one status, no moves, and it follows the record it sits under. */
export const hasLifecycle = (store, type) => typeInfo(store, type)?.lifecycle !== false;

/** The types with no lifecycle of their own, by name. */
export const detailTypes = (store) => recordTypes(store).filter((t) => t.lifecycle === false).map((t) => t.name);

/**
 * The containers a store has always had, whatever its table says: in the
 * backlog an epic and a project. They are the burndown's scopes from before
 * EPIC-0063 (STORY-0037, STORY-0038), in the order its Scope select has always
 * listed them, so an unconfigured project's select reads as it did; a built-in
 * type that only became a container by the table (a story, which a task lists)
 * is not one of them and is not offered (backlog_data.js `scopeTypes`).
 */
const SEED_CONTAINERS = { backlog: ['epic', 'project'] };
export const seedContainers = (store) => SEED_CONTAINERS[store] || [];

/**
 * The CONTAINER types of a store (STORY-0069): every type some type lists in
 * its `parents`, and in the backlog always a project and an epic — the levels
 * the tree was built around, even in a project that lists them nowhere. In the
 * table's order, retired ones included: a retired container still holds what
 * was filed under it. A container rolls up like an epic: it is finished only
 * when everything under it is (backlog_data.js `markFinished`), its children
 * inherit its phase and target date (the bridge's EffectivePhase and
 * EffectiveDue, which ask no type), and a burndown can be scoped to one —
 * an epic, a project, or a type of the project's own (a built-in story keeps
 * what it had: backlog_data.js `scopeTypes`).
 */
export function containerTypes(store) {
    const held = new Set([...recordTypes(store).flatMap((t) => t.parents), ...seedContainers(store)]);
    return recordTypes(store).filter((t) => held.has(t.name)).map((t) => t.name);
}

/** A store's resolution catalogue, `{name, label, builtin}`: the six built-in
 *  words, then the project's own. */
export const resolutionCatalogue = (store) => S.resolutions?.[store] || SEED_RESOLUTIONS;

/**
 * The resolutions moving a record of this type INTO `status` offers, as
 * catalogue entries: none for a status that is not finished, or one that asks
 * for none (backlog `done`); the whole catalogue where the status names no
 * list; otherwise the ones it names.
 */
export function resolutionsFor(store, type, status) {
    const st = statusesOf(store, type).find((x) => x.name === status);
    if (!st || st.category !== 'finished') return [];
    const all = resolutionCatalogue(store);
    // In the status's own order — the order the project listed them in.
    return Array.isArray(st.resolutions) ? st.resolutions.map((n) => all.find((r) => r.name === n)).filter(Boolean) : all;
}

/**
 * The resolution a move into `status` preselects: the status's own default, or
 * — for a table that names none — the store's (fixed, wont-fix) where the status
 * allows the whole catalogue, else the first it allows. '' for a status that
 * asks for none, or is not finished.
 */
export function defaultResolutionFor(store, type, status) {
    const st = statusesOf(store, type).find((x) => x.name === status);
    if (st?.category !== 'finished') return '';
    const allowed = resolutionsFor(store, type, status).map((r) => r.name);
    if (st.resolution && allowed.includes(st.resolution)) return st.resolution;
    return allowed.includes(storeDefaultResolution(store)) && !Array.isArray(st.resolutions)
        ? storeDefaultResolution(store) : allowed[0] || '';
}

/**
 * What a record's Resolution dropdown offers while it is in `status` (the edit
 * masks, STORY-0064), as `{value, label}`: what that status allows — nothing
 * for a status that is not finished, or that asks for none — and `current`, the
 * record's own value, when it is outside that list. A value the status no
 * longer allows (set by hand, or before the list was narrowed) is shown as it
 * is rather than dropped: a select that cannot show its value reads "—", and the
 * next ordinary save would quietly remove it. The "—" for no resolution is the
 * caller's to add.
 */
export function resolutionChoices(store, type, status, current = '') {
    const out = resolutionsFor(store, type, status).map((r) => ({ value: r.name, label: r.label }));
    if (current && !out.some((o) => o.value === current)) {
        out.push({ value: current, label: resolutionCatalogue(store).find((r) => r.name === current)?.label || current });
    }
    return out;
}

export const schemaWarnings = () => S.warnings;
export const hideableFields = (store) => S.hideable[store] || [];
export const fieldTypes = () => S.fieldTypes;
export const statusCategories = () => S.categories;

/** Is this one of the project's own types (STORY-0067), rather than a built-in one? */
export const isCustomType = (store, type) => !!typeInfo(store, type)?.custom;


/**
 * Does a record of this type WRITE its own phase, rather than inherit one?
 * A project and an epic, as always; and a type of the project's own that New
 * item asks for a phase — one copied from either, or a container
 * (`authorPhaseOnContainers`). Whether the field shows at all is still the
 * type's `hidden` list's to say.
 */
export const authorsPhase = (store, type) => store === 'backlog'
    && (type === 'project' || type === 'epic' || (isCustomType(store, type) && !!typeInfo(store, type)?.newFields?.includes('phase')));

/** The built-in type names of a store, in order — the seed's. */
export const builtinTypeNames = (store) => (SEED_TYPES[store] || []).map((t) => t.name);

/** Words no custom type may be called (RecordSchema.TypeNameProblem): every
 *  frontmatter key a record uses for itself, the API's words for a record's
 *  parts, and the stores. The bridge has the last word; this is for saying so
 *  while the name is typed. */
const RESERVED_TYPE_NAMES = new Set([
    'id', 'title', 'status', 'severity', 'type', 'subsystem', 'assignee', 'reporter', 'labels', 'links',
    'resolution', 'created', 'updated', 'converted_to', 'converted_from', 'parent', 'phase', 'due', 'points',
    'description', 'acceptance', 'comments', 'history', 'fields', 'stage', 'pri', 'ladder', 'children', 'criteria',
    'effectivephase', 'effectivedue', 'typeorder', 'comment', 'actor', 'bugs', 'backlog', 'any', 'all',
    // Every plain object has it, so a lookup by type name would find it (the bridge's ReservedTypeWords).
    'constructor',
]);

/**
 * Why `name` cannot be a new type's name in `store`, or '' when it can: the
 * status-name rule, not a built-in type of EITHER store, not a reserved word,
 * not a type the store already has (`taken`, the names the editor holds), and
 * not a type the OTHER store has (`elsewhere`) — a type name means one type in
 * the whole project, as RecordSchema's CheckCustomTypes says: New item and the
 * flows name a type without its store.
 */
export function typeNameProblem(store, name, taken = [], elsewhere = []) {
    if (!/^[a-z][a-z0-9_-]{0,39}$/.test(name || '')) return `The name '${name}' must start with a letter and use only a-z, 0-9, - and _.`;
    if (STORES.some((s) => builtinTypeNames(s).includes(name))) return `'${name}' is a built-in type; a type of your own needs a name of its own.`;
    if (RESERVED_TYPE_NAMES.has(name)) return `'${name}' is a reserved word; pick another name.`;
    if (taken.includes(name)) return `${store === 'bugs' ? 'Bugs' : 'The backlog'} already has a type called '${name}'.`;
    if (elsewhere.includes(name)) return `${store === 'bugs' ? 'The backlog' : 'Bugs'} already has a type called '${name}'; a type name means one type in the whole project.`;
    return '';
}

/** The whole `types` object, for the editor to start from. A deep copy. */
export const schemaTypes = () => JSON.parse(JSON.stringify(S.types || {}));

/** One type's spec, always with all three lists and its `overrides` (the roles
 *  it moves on its built-in statuses, STORY-0066). */
export function typeSpec(store, type) {
    const t = S.types?.[store]?.[type] || {};
    return {
        fields: Array.isArray(t.fields) ? t.fields : [],
        hidden: Array.isArray(t.hidden) ? t.hidden : [],
        statuses: Array.isArray(t.statuses) ? t.statuses : [],
        overrides: t.overrides && typeof t.overrides === 'object' && !Array.isArray(t.overrides) ? t.overrides : {},
    };
}

/** How a finished record ended (STORY-0050; the built-in words of
 *  RecordTypes.BuiltinResolutions), `[value, label]` — the `resolution` line a
 *  close, a drop or a duplicate writes. The start of every store's catalogue. */
export const RESOLUTIONS = SEED_RESOLUTIONS.map((r) => [r.name, r.label]);
export const resolutionLabel = (v) =>
    [...resolutionCatalogue('bugs'), ...resolutionCatalogue('backlog')].find((r) => r.name === v)?.label || String(v || '');

/**
 * What a move into `status` asks for (Settings › Record types › Status rules):
 * `[{field, required}]`, in order, or [] for a status with no rule.
 */
export function enterRule(store, type, status) {
    const list = S.types?.[store]?.[type]?.enter?.[status];
    return Array.isArray(list) ? list.filter((e) => e?.field).map((e) => ({ field: e.field, required: e.required === true })) : [];
}

/** The built-in fields a status rule may name in a store. */
export const ruleBuiltins = (store) => S.ruleBuiltins?.[store] || [];

/** A type's custom fields, in their configured order. */
export const customFields = (store, type) => typeSpec(store, type).fields;

/**
 * The custom fields of every type in `types` (all of the store's when omitted),
 * one entry per field NAME, with the types that carry it. What a list showing
 * several types at once offers as columns and filter conditions.
 */
export function storeFields(store, types = null) {
    const wanted = types || recordTypes(store).map((t) => t.name);
    const byName = new Map();
    for (const t of wanted) {
        for (const f of customFields(store, t)) {
            const have = byName.get(f.name);
            if (have) { have.types.push(t); continue; }
            byName.set(f.name, { ...f, types: [t] });
        }
    }
    return [...byName.values()];
}

/** Is this built-in field hidden for this type? */
export const isHidden = (store, type, field) => typeSpec(store, type).hidden.includes(field);

/**
 * Hidden for EVERY type in view — the rule for a list, a column chooser or a
 * filter that shows several types at once: a field hidden on bugs but used on
 * regressions is still a column worth offering.
 */
export function hiddenForAll(store, field, types = null) {
    const wanted = types || recordTypes(store).map((t) => t.name);
    return wanted.length > 0 && wanted.every((t) => isHidden(store, t, field));
}

/* ── statuses ──────────────────────────────────────────────────────── */

/* A built-in status's category: the store's own first, then the OTHER store's
 * seed, as the old store-agnostic map did — a bug hand-edited to `done`, or a
 * converted bug whose history carries `review -> done`, still counts as
 * finished, so it stays out of the open queues and its finished day counts. */
const builtinCategory = (store, status) =>
    (S.builtinStatuses?.[store] || []).find((s) => s.name === status)?.category
    ?? (SEED_STATUSES[store] || []).find((s) => s.name === status)?.category
    ?? Object.values(SEED_STATUSES).flat().find((s) => s.name === status)?.category
    ?? (status ? 'active' : null);

/** A type's custom statuses, in their configured order. */
export const customStatuses = (store, type) => typeSpec(store, type).statuses;

/** The custom status entry, or null for a built-in or unknown one. */
export const customStatus = (store, type, status) =>
    customStatuses(store, type).find((s) => s.name === status) || null;

/** Every custom status of the store, across types, one per name. A type of the
 *  project's own lists its whole lifecycle, so this holds the built-in words it
 *  reuses (`open`, `done`) too: a caller after only the statuses a project
 *  ADDED leaves out `builtinStatusNames(store)`. */
export function storeStatuses(store) {
    const seen = new Map();
    for (const { name: t } of recordTypes(store)) {
        for (const s of customStatuses(store, t)) if (!seen.has(s.name)) seen.set(s.name, s);
    }
    return [...seen.values()];
}

/** Is `status` known for this type — built in, or configured? A record can hold
 *  one that is neither (a status removed from the schema, a hand edit), or a
 *  built-in one its type no longer walks (STORY-0073); it opens normally and
 *  the page marks the value. A type of the project's own knows only its own
 *  lifecycle, as the bridge holds it to it: a Question holding `in-progress`
 *  is marked, though a story's `in-progress` is a built-in word. */
export const statusKnown = (store, type, status) => (isCustomType(store, type)
    ? statusesOf(store, type).some((x) => x.name === status)
    : (builtinStatusNames(store).includes(status) && !typeInfo(store, type)?.removed?.includes(status))
        || !!customStatus(store, type, status));

/** Every status name of a store, for an enum that spans its types: the built-in
 *  vocabulary in order, then the project's own. */
export const storeStatusNames = (store) => [...new Set([...builtinStatusNames(store),
    ...storeStatuses(store).map((s) => s.name),
    // And whatever else the table's types walk — a type of the project's own
    // the bridge sent with its statuses, which the schema copy may not spell
    // out (STORY-0068). An unconfigured store has nothing to add here.
    ...recordTypes(store).flatMap((t) => t.statuses.map((s) => s.name))])];

/**
 * A status's label in a store, when no TYPE is in hand: the seed's for a
 * built-in status, otherwise the first type in the table that walks it.
 *
 * A built-in status's label is its type's since STORY-0073 — a Chore may call
 * `open` "New" while a Bug still calls it Open — so no one type speaks for the
 * store, and taking the first type's would put a Project's "Idea" on every
 * story in draft. A caller that knows the record's type asks `typeInfo` (or
 * data.js `humanizeStatus(status, type)`, backlog_data.js
 * `humanizeItemStatus(status, type)`); this is what is left when it does not.
 */
export const statusLabelIn = (store, status) => {
    const seeded = (SEED_STATUSES[store] || []).find((x) => x.name === status)?.label;
    if (seeded) return seeded;
    for (const t of recordTypes(store)) {
        const hit = t.statuses.find((x) => x.name === status);
        if (hit) return hit.label;
    }
    return (SEED_STATUSES[store] || []).find((x) => x.name === status)?.label || null;
};

/**
 * What a status counts as: `active`, `waiting` or `finished`. The type's own
 * entry in the table says first; then a custom status says so itself, and a
 * built-in one by its fixed category. An unknown status — a value in a file the
 * schema no longer names — counts as active, so the record stays in the open
 * queues where somebody will see it and fix it. The CATEGORY, never the name or
 * the role, is what decides whether a record is in the open views.
 */
export function statusCategory(store, type, status) {
    if (!status) return 'active';
    const own = typeInfo(store, type)?.statuses.find((x) => x.name === status);
    if (own) return own.category;
    const c = customStatus(store, type, status);
    if (c) return c.category;
    return builtinCategory(store, status) || 'active';
}

export const isFinished = (store, type, status) => statusCategory(store, type, status) === 'finished';

/** A custom status's label, or null for any other. */
export const customStatusLabel = (store, type, status) => customStatus(store, type, status)?.label || null;

/**
 * A store's statuses as a filter enum's options: every name its types walk —
 * the built-in vocabulary, then the project's own, the statuses of a type of
 * the project's own included (STORY-0068). The value is always the name, as a
 * saved filter holds it.
 *
 * A BUILT-IN status stays its bare name, as these enums have always listed it,
 * so an unconfigured project's filter editor, its chart axes and its chips read
 * exactly as before ("in-progress", "open") — unless some type calls it
 * something other than its seeded label, and then it is that label. Any other
 * status is `{value, label}` with the label the table gives it, so a chart by
 * status reads "Answering" rather than "answering".
 *
 * A status name belongs to a TYPE, and two types may call one name two things
 * (a Question's `open` is "Open", a Decision's "Proposed"). The option has one
 * label for every record that holds the name, so it says each of them, in the
 * table's order — "Open / Proposed" — rather than only the first type's.
 */
export function statusOptions(store) {
    const builtin = builtinStatusNames(store);
    const types = recordTypes(store);
    return storeStatusNames(store).map((name) => {
        const seeded = (SEED_STATUSES[store] || []).find((x) => x.name === name)?.label || '';
        const says = new Set();
        for (const t of types) {
            const label = t.statuses.find((x) => x.name === name)?.label || customStatus(store, t.name, name)?.label || '';
            if (!label) continue;
            says.add(builtin.includes(name) && label === seeded ? name : label);
        }
        // Once a type calls a built-in status something else, the option is
        // labels only: the seed's beside it, "Open / New", never "open / New".
        if (says.has(name) && says.size > 1 && seeded) {
            const labels = [...says].map((x) => (x === name ? seeded : x));
            says.clear();
            for (const x of labels) says.add(x);
        }
        if (!says.size && !builtin.includes(name)) says.add(statusLabelIn(store, name) || name);
        const label = [...says].join(' / ');
        return !label || label === name ? name : { value: name, label };
    });
}

/* ── how a type and a status LOOK (STORY-0068) ─────────────────────────
 *
 * A type of the project's own is drawn wherever a built-in one is — in the
 * tree, a picker, a list tile, the search dropdown — so it needs a glyph and
 * a colour, and a status of its own needs a pill. Both come from the table,
 * never from a stylesheet: the CSS cannot know a name the project chose. The
 * built-in types keep exactly what they always wore (backlog.css colours them
 * by class; a bug is `bug_report` in every list, whatever its type). */

/**
 * The glyph a record of this type wears in a list, a picker or a dropdown:
 * the table's icon — except that a bug-store record of a BUILT-IN type wears
 * `bug_report` as it always has (a Regression's `history` is the Type select's,
 * not the queue's), and a type the table does not know wears `fallback`.
 */
export function recordIcon(store, type, fallback = '') {
    const t = typeInfo(store, type);
    // A built-in bug type the project gave an icon of its own (STORY-0073)
    // wears it; one still wearing its seed's wears the bug, as always.
    const own = t && (t.custom || t.icon !== SEED_TYPES.bugs.find((x) => x.name === t.name)?.icon);
    if (store === 'bugs') return (own && t.icon) || 'bug_report';
    return t?.icon || fallback;
}

/** A type's own colour, `#rrggbb`, or '' — the built-in types have none in the
 *  table, and are coloured by backlog.css's `bd-type--<name>` instead. */
export function typeColor(store, type) {
    const c = String(typeInfo(store, type)?.color || '');
    return /^#[0-9a-f]{6}$/i.test(c) ? c : '';
}

/**
 * The attributes a `.bd-type` glyph adds for a type with a colour of its own:
 * the class `bd-type--own` and the colour as an inline CSS variable, which
 * backlog.css paints the icon with. '' for a type with none, so a built-in
 * type's markup is exactly what it was.
 */
export function typeColorAttrs(store, type) {
    const c = typeColor(store, type);
    return c ? { className: ' bd-type--own', style: ` style="--bd-type-color:${c}"` } : { className: '', style: '' };
}

/** The built-in status whose pill a status of each ROLE wears (STORY-0066). */
const ROLE_PILL = { start: 'draft', ready: 'refined', work: 'in-progress', review: 'review', done: 'done', dropped: 'dropped' };

/**
 * The pill a status of this type wears besides its own `bd-status--<name>`
 * class, or '' when that class says it all. A status that plays a role wears
 * that role's built-in pill (a custom `answering` that holds `work` is coloured
 * like `in-progress`, a `scrapped` that holds `dropped` is struck through). A
 * status of the project's own with no role is styled by its CATEGORY: a
 * finished one like `done`, a waiting one with the `waiting` pill. A built-in
 * status keeps its own class alone, as it always has.
 */
export function statusLook(store, type, status) {
    if (!status) return '';
    const st = statusesOf(store, type).find((x) => x.name === status) || customStatus(store, type, status);
    const look = ROLE_PILL[st?.role || ''] || '';
    if (look) return look === status ? '' : look;
    if (!st || builtinStatusNames(store).includes(status)) return '';
    return st.category === 'finished' ? 'done' : st.category === 'waiting' ? 'waiting' : '';
}

/**
 * A type's statuses in order: `base` (the built-in ladder) with each custom
 * status placed after the one it names in `after`, or at the end of the active
 * ones when it names none. That order is what chevrons, status menus and a sort
 * by status use.
 */
export function withCustomStatuses(store, type, base) {
    const out = [...base];
    const finishedAt = () => {
        const i = out.findIndex((s) => isFinished(store, type, s));
        return i < 0 ? out.length : i;
    };
    for (const s of customStatuses(store, type)) {
        if (out.includes(s.name)) continue;
        const at = s.after ? out.indexOf(s.after) : -1;
        if (at >= 0) out.splice(at + 1, 0, s.name);
        else if (s.category === 'finished') out.push(s.name);
        else out.splice(finishedAt(), 0, s.name);
    }
    return out;
}

/* ── values ───────────────────────────────────────────────────────── */

/** A field's value as text for a cell or a read-only view. */
export function displayValue(field, raw) {
    const v = raw == null ? '' : String(raw);
    if (!v) return '';
    if (field?.type === 'calculated' && /^-?\d+(\.\d+)?$/.test(v)) return formatNumber(Number(v));
    if (field?.type === 'bool') return /^(true|yes|1)$/i.test(v) ? 'Yes' : 'No';
    return v;
}

/** A value as the thing it sorts by: dates and numbers as themselves. */
export function sortValue(field, raw) {
    const v = raw == null ? '' : String(raw).trim();
    if (!v) return null;
    if (field?.type === 'number') { const n = Number(v); return Number.isFinite(n) ? n : null; }
    if (field?.type === 'calculated') { const n = Number(v); return Number.isFinite(n) ? n : v.toLowerCase(); }
    if (field?.type === 'bool') return /^(true|yes|1)$/i.test(v) ? 1 : 0;
    return v.toLowerCase();
}

/** A number as a page shows it: grouped, at most two decimals. */
export function formatNumber(n) {
    if (!Number.isFinite(n)) return '';
    return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

/* ── saving ───────────────────────────────────────────────────────── */

/**
 * Save the schema — and, when given, each store's own resolutions
 * (`{bugs: [{name, label}], backlog: [...]}`, never the six built-in words), in
 * the same write (STORY-0064). Resolves to the saved schema, which also becomes
 * this page's live copy; rejects with the bridge's message (every problem, one
 * per line).
 */
export async function saveSchema(types, resolutions = null, numbering = null) {
    const res = await fetch(apiUrl('/project/schema'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        // `numbering`: the prefixes of the project's own types, `{bugs: {type:
        // prefix}, backlog: {…}}`, written in the same write (STORY-0067).
        body: JSON.stringify({ schema: types, ...(resolutions ? { resolutions } : {}), ...(numbering ? { numbering } : {}) }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) {
        const err = new Error(j?.error || `saving the schema failed (${res.status})`);
        err.problems = j?.problems || [];
        throw err;
    }
    // The numbering first: a table built here reads a custom type's prefix from it.
    if (j.numbering && CONFIG && typeof CONFIG === 'object') CONFIG.numbering = j.numbering;
    setSchema(j.schema);
    return S;
}

/** Replace the live copy — after a save, or in a test. */
export function setSchema(raw) {
    // No schema at all still has the seeded table: types exist whatever the
    // schema says about their fields.
    S = raw ? normalise(raw) : { ...normalise({}), ...EMPTY };
    if (CONFIG && typeof CONFIG === 'object') CONFIG.schema = raw;
}

/* ── filters ──────────────────────────────────────────────────────── */

/** Where a custom field lives in a filter clause: `cf.<name>`, so it can never
 *  collide with a built-in key, today's or a future one. */
export const CF_PREFIX = 'cf.';

const YES_NO = [{ value: 'true', label: 'yes' }, { value: 'false', label: 'no' }];

/**
 * The store's custom fields as filter-catalogue entries (filter_engine.js's
 * `{ key, label, type, get, options }`), with the operators that suit each type:
 * contains for text, comparisons for number and date, one-of for choice, is /
 * is not for yes/no. `get` reads `row.fields[name]`, which both stores' rows
 * carry.
 */
export function customFilterFields(store) {
    return storeFields(store).map((f) => {
        const raw = (row) => row?.fields?.[f.name];
        const base = { key: CF_PREFIX + f.name, label: f.label || f.name, custom: true };
        switch (f.type) {
            case 'number':
            case 'calculated':
                return { ...base, type: 'number', get: (r) => { const n = Number(raw(r)); return raw(r) === undefined || raw(r) === '' || !Number.isFinite(n) ? null : n; } };
            case 'date':
                return { ...base, type: 'date', get: (r) => String(raw(r) ?? '') };
            case 'choice':
                return { ...base, type: 'enum', options: f.values, get: (r) => String(raw(r) ?? '') };
            case 'bool':
                return { ...base, type: 'enum', options: YES_NO,
                    get: (r) => { const v = String(raw(r) ?? ''); return v ? (/^(true|yes|1)$/i.test(v) ? 'true' : 'false') : ''; } };
            default:
                return { ...base, type: 'text', get: (r) => String(raw(r) ?? '') };
        }
    });
}

/**
 * Mark the built-in catalogue entries a project hides on every type of the
 * store (Settings › Record types). A hidden entry stays in the catalogue — a
 * saved filter on it keeps working — but the editor no longer offers it.
 */
export function markHiddenFilterFields(store, fields) {
    for (const f of fields) {
        if (hideableFields(store).includes(f.key) && hiddenForAll(store, f.key)) f.hidden = true;
    }
    return fields;
}

/* ── "Snooze until" — the default example field (TASK-0004) ────────────
 * A date before which a record is left out of the open views: "don't show me
 * this until the 3rd". Not built in — it is a custom field like any other, which
 * every type has until the project configures its store (server/RecordSchema.cs)
 * — and the rail's "Snoozed" view is built on it. A store whose types no longer
 * carry it behaves as if snoozing did not exist. */

export const SNOOZE_FIELD = Object.freeze({ name: 'not_before', label: 'Snooze until', type: 'date', required: false, values: [] });

/** Does any type of this store carry the snooze field? */
export const snoozeConfigured = (store) => storeFields(store).some((f) => f.name === SNOOZE_FIELD.name && f.type === 'date');

const todayISO = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Is this record snoozed — its type carries the field, and the date is still ahead? */
export function isSnoozed(store, type, fields) {
    if (!customFields(store, type).some((f) => f.name === SNOOZE_FIELD.name)) return false;
    const v = String(fields?.[SNOOZE_FIELD.name] ?? '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(v) && v > todayISO();
}

/**
 * The notice the "Snoozed" view shows where no type carries the field (it was
 * removed in Settings), with the button that opens Record types to add it back —
 * rather than an empty list that says nothing.
 * Returns the element, or null when the field is there.
 */
export function snoozeNotice(store, eventBus = null) {
    if (snoozeConfigured(store) || typeof document === 'undefined') return null;
    const el = document.createElement('div');
    el.className = 'td-snooze-notice';
    el.innerHTML = `<span class="material-symbols-outlined">snooze</span>
        <span>Snoozing a record needs a <b>Snooze until</b> date field (named <code>not_before</code>) on its type. No type here has one.</span>
        <button type="button" class="ea-btn ea-btn--primary"><span class="material-symbols-outlined">tune</span> Record types</button>`;
    // Settings is BugDesk's page chrome (it reads the page's own bus and
    // tracker config): an embedded copy names the place instead of opening it.
    if (EMBEDDED) {
        el.querySelector('button').replaceWith(Object.assign(document.createElement('span'), {
            textContent: 'Add it in BugDesk: Settings › Record types.',
        }));
        return el;
    }
    el.querySelector('button').addEventListener('click', async () => {
        const { openSettings } = await import('./settings_content.js');
        openSettings('recordTypes', { store });
    });
    return el;
}
