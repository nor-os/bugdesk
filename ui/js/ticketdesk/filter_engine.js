/**
 * ticketdesk/filter_engine.js — BugDesk's words on FlexDesk's filter model.
 *
 * The expression language (matching, describing, validating) is FlexDesk's
 * createFilterModel. A FIELD CATALOGUE goes in, a bound MODEL comes out:
 *
 *   const model = createFilterModel({ fields: [...] });
 *   model.matcherFor(expr)(row);
 *   model.describeFilter(expr);   // "Status is investigation AND Severity one of crash, high"
 *
 * A field is `{ key, label, type, get(row), options? }`, where `get` pulls the
 * COMPARABLE value — not always the displayed one (a bug's `status` compares the
 * raw machine status, never the humanised label). A custom field (`custom: true`)
 * has its own group in the editor, and goes by its name, without its `cf.` prefix,
 * when it has gone from the schema.
 */

import { createFilterModel as bindFilterModel } from '@flexdesk/widgets';

/* ── icon palette ────────────────────────────────────────────────────
 * Curated Material Symbols (outlined) names — the editor's icon dropdown.
 * Deliberately a shortlist: the full set is thousands of names and a filter
 * only ever wants "a small glyph that reads at 14px in the rail". */

export const FILTER_ICONS = [
    'inbox', 'filter_alt', 'bug_report', 'science', 'fiber_new', 'check_circle',
    'mark_chat_unread', 'forum', 'person', 'group', 'smart_toy', 'engineering',
    'flag', 'star', 'bolt', 'priority_high', 'warning', 'error', 'report',
    'schedule', 'timer', 'hourglass_empty', 'event', 'calendar_month', 'history',
    'label', 'sell', 'bookmark', 'push_pin', 'folder', 'storage', 'category',
    'task_alt', 'checklist', 'done_all', 'pending', 'block', 'visibility',
    'trending_up', 'trending_down', 'whatshot', 'ac_unit', 'build', 'construction',
    'terminal', 'code', 'memory', 'rocket_launch', 'favorite', 'help',
    'workspaces', 'article', 'account_tree', 'lan', 'pending_actions',
    'rate_review', 'timeline', 'flag_circle', 'stacks',
];

/* The editor's field select: one caption per type, the project's own below them. */
const TYPE_GROUP = {
    text: 'Text',
    enum: 'Choice',
    set: 'Labels',
    number: 'Numbers',
    date: 'Dates',
};

/** The most values a value box offers at once. */
const SUGGEST_MAX = 50;

/**
 * A text or set field's live search (FlexDesk 0.23.0 `suggestions`): the values
 * the store's records hold for it now, those holding what is typed, the ones
 * that START with it first, then alphabetically.
 */
export function suggestionsFor(field, rows) {
    return (query) => {
        const needle = String(query || '').trim().toLowerCase();
        const seen = new Set();
        for (const r of rows() || []) {
            let v;
            try { v = field.get ? field.get(r) : r[field.key]; } catch { continue; }
            for (const one of Array.isArray(v) ? v : [v]) {
                const text = one === null || one === undefined ? '' : String(one).trim();
                if (text && text.toLowerCase().includes(needle)) seen.add(text);
            }
        }
        const at = (t) => t.toLowerCase().indexOf(needle);
        return [...seen].sort((a, b) => at(a) - at(b) || a.localeCompare(b)).slice(0, SUGGEST_MAX);
    };
}

/**
 * @param {object}  o
 * @param {Array}   o.fields  `{ key, label, type, get(row), options?, custom?, suggest? }[]`.
 *                            Entries are kept, not copied: `options` may be a getter.
 * @param {string}  [o.noun]  what one row is called, for messages ("bug", "item")
 * @param {Function} [o.rows] the store's records now: a text or set field offers
 *                            the values they hold as the reader types in the filter
 *                            editor, unless it says `suggest: false` (a title: every
 *                            one is different) or brings its own `suggestions`
 */
export function createFilterModel({ fields, noun, rows = null }) {
    for (const f of fields) {
        // A field may name its own group (the backlog's "Allocations").
        f.group = f.group || (f.custom ? 'Custom fields' : TYPE_GROUP[f.type]);
        if (rows && !f.suggestions && f.suggest !== false && (f.type === 'text' || f.type === 'set')) {
            f.suggestions = suggestionsFor(f, rows);
        }
    }
    return bindFilterModel({ fields, noun, unknownName: (key) => key.replace(/^cf\./, '') });
}
