/**
 * ticketdesk/refs.js — what a record REFERENCE is, on both sides of the store line.
 *
 * IMPORTS NOTHING BUT instance.js, deliberately — which itself imports only core/page_config.js:
 * `scripts/test-ui.mjs` can exercise it with no store stubs and no `fetch`, and it can never
 * create a cycle, so every other ticketdesk module is free to reach for it. `DEFAULT_BACKLOG_PREFIXES`
 * is the UI's one copy of the record-type table's seeded prefixes (`server/RecordTypes.cs`'s
 * `BacklogPrefixes`) for that same reason — schema.js's table reads its prefixes from here — and a
 * drift test pins it, and `BACKLOG_PREFIXES` built from it, against the C# literal, so the copy
 * cannot wander.
 *
 * A BARE NUMBER IS STORE-RELATIVE — in a bug's links it is a bug, in an item's links it is an
 * item — which is why the origin store is a parameter, never an assumption. `blocks 47` means two
 * different records depending only on which file it was written in.
 *
 * Identity is `{store, id}`, never the printed prefix. Backlog ids are ONE sequence shared by all
 * four types, so `STORY-7` and `EPIC-7` name the same record; the prefix is display sugar plus a
 * store discriminator, and it goes stale the moment somebody retypes an item. Every write path
 * re-derives it from the record it resolved rather than from what was typed.
 */

import { CONFIG } from './instance.js';

/** @typedef {{store:'bugs'|'backlog', id:number, prefix:string, type:string}} Ref */

/* ── the project's numbering ──────────────────────────────────────────
 * A project may rename its prefixes, pad differently, and start or step its
 * numbers its own way (`numbering` in project.json, server/Numbering.cs). New
 * records take the current prefix; records written before keep theirs, so
 * every prefix the store has used still parses. THIS COPY'S config, through
 * instance.js: it used to be read straight off the page-wide global, which an
 * embedded copy (EPIC-0051) does not have, and which two projects in one page
 * could never share. */
const NUMBERING = CONFIG.numbering || {};

/** The seeded prefixes, before a project renames them (server/RecordTypes.cs). */
export const DEFAULT_BACKLOG_PREFIXES = Object.freeze({ project: 'PROJ', epic: 'EPIC', story: 'STORY', task: 'TASK' });
export const DEFAULT_BUG_PREFIX = 'BUG';
const DEFAULT_BACKLOG = DEFAULT_BACKLOG_PREFIXES;

/** The bug store's shared prefix; the backlog has one per type. A custom bug
 *  type may have one of its own (STORY-0067), and then the numbering's
 *  `bugs.prefix` is a map whose `"*"` is the shared one. */
const BUG_PREFIX_NODE = NUMBERING.bugs?.prefix;
const BUG_TYPE_PREFIXES = BUG_PREFIX_NODE && typeof BUG_PREFIX_NODE === 'object'
    ? Object.fromEntries(Object.entries(BUG_PREFIX_NODE).filter(([t, p]) => t !== '*' && p).map(([t, p]) => [t, String(p).toUpperCase()]))
    : {};
export const BUG_PREFIX = String((BUG_PREFIX_NODE && typeof BUG_PREFIX_NODE === 'object' ? BUG_PREFIX_NODE['*'] : BUG_PREFIX_NODE)
    || DEFAULT_BUG_PREFIX).toUpperCase();
/** `map[key]` only when the map holds the key itself: a type name the project
 *  chose may be `constructor` or `toString`, which a plain object answers
 *  from its prototype — a reference would be written with a function's text. */
const ownKey = (map, key) => (map && typeof map === 'object' && Object.hasOwn(map, key) ? map[key] : undefined);

/** The prefix a bug of type `type` is filed and referred to under: its type's
 *  own, when the project gave it one, else the shared one. */
export const bugPrefixOf = (type) => ownKey(BUG_TYPE_PREFIXES, type) || BUG_PREFIX;
/** Each backlog type's current prefix: the record-type table's, when this
 *  copy's bridge sent one (its types, with the prefixes its numbering gives
 *  them), otherwise the seed renamed by the numbering. */
const SENT_TYPES = Array.isArray(CONFIG.schema?.recordTypes?.backlog) ? CONFIG.schema.recordTypes.backlog : null;
export const BACKLOG_PREFIXES = SENT_TYPES
    ? Object.fromEntries(SENT_TYPES.filter((t) => t?.name && t.prefix).map((t) => [t.name, String(t.prefix).toUpperCase()]))
    : Object.fromEntries(Object.entries(DEFAULT_BACKLOG)
        .map(([t, p]) => [t, String(ownKey(NUMBERING.backlog?.prefix, t) || p).toUpperCase()]));

const padOf = (store) => {
    const n = Number(store === 'bugs' ? NUMBERING.bugs?.pad : NUMBERING.backlog?.pad);
    return Number.isInteger(n) && n >= 0 && n <= 8 ? n : 4;
};

/** Every prefix that still names a record — current, replaced, default — with
 *  the store and type it names. What a typed reference is checked against. */
const KNOWN = (() => {
    const out = new Map([[BUG_PREFIX, { store: 'bugs', type: '' }]]);
    for (const [t, p] of Object.entries(BUG_TYPE_PREFIXES)) if (!out.has(p)) out.set(p, { store: 'bugs', type: t });
    for (const p of NUMBERING.bugs?.previous || []) out.set(String(p).toUpperCase(), { store: 'bugs', type: '' });
    if (!out.has(DEFAULT_BUG_PREFIX)) out.set(DEFAULT_BUG_PREFIX, { store: 'bugs', type: '' });
    for (const [t, p] of Object.entries(BACKLOG_PREFIXES)) if (!out.has(p)) out.set(p, { store: 'backlog', type: t });
    for (const [t, list] of Object.entries(NUMBERING.backlog?.previous || {})) {
        for (const p of list || []) if (!out.has(String(p).toUpperCase())) out.set(String(p).toUpperCase(), { store: 'backlog', type: t });
    }
    for (const [t, p] of Object.entries(DEFAULT_BACKLOG)) if (!out.has(p)) out.set(p, { store: 'backlog', type: t });
    // A custom backlog type's default prefix — its name in capitals — is always
    // read, as a built-in default is (Numbering.cs).
    for (const t of SENT_TYPES || []) {
        const p = t?.custom && String(t.name || '').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 12);
        if (p && !out.has(p)) out.set(p, { store: 'backlog', type: t.name });
    }
    return out;
})();

/** Every prefix a reference may be written with, for the autolinkers. */
export const ALL_PREFIXES = [...KNOWN.keys()];

/** An id padded as the project pads that store's references. */
export const padId = (store, id) => {
    const pad = padOf(store);
    return pad > 0 ? String(id).padStart(pad, '0') : String(Number(id));
};

/* `0*` is load-bearing: the corpus carries both `STORY-0007`, which is what the server writes, and
 * `STORY-7`, which is what a hand types and what BacklogItem.cs's own doc comment prints. Both are
 * the same record and neither is rewritten in place. */
const REF_RE = /^\s*(?:#?(\d+)|([A-Za-z]+)-0*(\d+))\s*$/;

/** The type whose prefix is `p` — current, replaced or default — or '' when
 *  no backlog type claims it. */
const backlogTypeFor = (p) => (KNOWN.get(p)?.store === 'backlog' ? KNOWN.get(p).type : '');

/**
 * Parse one reference token. `null` when it is not a reference — an unknown prefix is never
 * guessed at, because guessing `WIDGET-1` into some store invents a record nobody wrote.
 *
 * @param {string|number|null|undefined} token  `52`, `#52`, `BUG-0052`, `story-7`
 * @param {string} [selfStore]  the store the token was written IN — what a bare number means
 * @returns {Ref|null}
 */
export function parseRef(token, selfStore = 'bugs') {
    const m = REF_RE.exec(String(token ?? ''));
    if (!m) return null;
    if (m[1]) {
        const id = Number(m[1]);
        if (!(id > 0)) return null;
        const store = selfStore === 'backlog' ? 'backlog' : 'bugs';
        return { store, id, prefix: store === 'bugs' ? BUG_PREFIX : '', type: '' };
    }
    const id = Number(m[3]);
    if (!(id > 0)) return null;
    const prefix = m[2].toUpperCase();
    if (KNOWN.get(prefix)?.store === 'bugs') return bugRef(id, KNOWN.get(prefix).type);
    const type = backlogTypeFor(prefix);
    return type ? { store: 'backlog', id, prefix, type } : null;
}

/**
 * The canonical STORED form: bare when the target sits in the same store as the file holding the
 * link, prefixed and zero-padded when it crosses. It never re-resolves, so a caller that is about
 * to write a token passes `canonRef(ref)` (records.js) first to get the type right.
 *
 * @param {Ref|null} ref
 * @param {string} [selfStore]  the store of the file being written
 * @returns {string} '' when the ref names nothing
 */
export function formatRef(ref, selfStore = 'bugs') {
    if (!(Number(ref?.id) > 0)) return '';
    if (ref.store === selfStore) return String(Number(ref.id));
    // Always the CURRENT prefix: a reference written today uses today's name,
    // whatever the record's file was called when it was made.
    // A bug type of the project's own may have a prefix of its own (STORY-0067);
    // every other bug type shares the store's.
    const prefix = ref.store === 'bugs' ? bugPrefixOf(ref.type)
        : (ownKey(BACKLOG_PREFIXES, ref.type) || BACKLOG_PREFIXES.task);
    return `${prefix}-${padId(ref.store, Number(ref.id))}`;
}

/**
 * What a ref looks like on screen when nothing resolved it. A bug reads as `#42` in a link row —
 * that is how a bug is named everywhere else in this UI — which is exactly why the C# `Refs.Display`
 * differs and always prefixes: `#42` inside a prose sentence that crosses stores reads as a
 * fragment. A row that DOES resolve uses `Row.label`, which carries the record's real prefix.
 *
 * @param {Ref|null} ref
 */
export function displayRef(ref) {
    if (!(Number(ref?.id) > 0)) return '';
    if (ref.store === 'bugs') return `#${Number(ref.id)}`;
    return `${ownKey(BACKLOG_PREFIXES, ref.type) || ref.prefix || BACKLOG_PREFIXES.task}-${padId('backlog', Number(ref.id))}`;
}

/** Store AND id. Without the store half, bug #7 claims every `implements STORY-7` in the backlog. */
export function sameRef(a, b) {
    return !!a && !!b && a.store === b.store && Number(a.id) === Number(b.id);
}

/** `'bugs:52'` — the identity as a string, for Sets, Maps and `[data-*]` attributes. */
export function refKey(ref) {
    return ref ? `${ref.store}:${Number(ref.id)}` : '';
}

/** `'backlog:7'` → Ref. `null` for anything else, including an unknown store. */
export function parseKey(key) {
    const m = /^(bugs|backlog):(\d+)$/.exec(String(key ?? '').trim());
    return m ? parseRef(m[2], m[1]) : null;
}

/** @param {number|string} id
 *  @param {string} [type]  the bug's type, when known — it picks a custom type's own prefix
 *  @returns {Ref} */
export function bugRef(id, type = '') {
    return { store: 'bugs', id: Number(id), prefix: bugPrefixOf(type), type: type || '' };
}

/** @returns {Ref} the reference an ITEMS row names itself by. */
export function itemRefOf(item) {
    const type = item?.type || '';
    return {
        store: 'backlog',
        id: Number(item?.id),
        prefix: ownKey(BACKLOG_PREFIXES, type) || BACKLOG_PREFIXES.task,
        type,
    };
}
