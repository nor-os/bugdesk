/**
 * Status rules (Settings › Record types › Status rules): what a move into a
 * status asks for. Each status of a type may name fields — the type's own, or
 * built-in ones a person fills in (assignee, severity, due…) — that the move's
 * dialog shows, filled with what the record has; a required one must not be
 * left empty. The bridge refuses a move that leaves one empty
 * (`RecordSchema.EnterProblem`), so a page, a flow and an agent's save all meet
 * the same rule; these helpers only ask for it first.
 */

import { assigneeOptions } from './data.js';
import { customFields, enterRule } from './schema.js';

/** The built-in fields a rule may name: their labels and how they are asked. */
const BUILTIN = {
    assignee: { label: 'Assignee', kind: 'person' },
    reporter: { label: 'Reporter', kind: 'person' },
    severity: { label: 'Severity', kind: 'select', options: ['crash', 'high', 'medium', 'low'] },
    subsystem: { label: 'Subsystem', kind: 'text' },
    labels: { label: 'Labels', kind: 'list' },
    due: { label: 'Target date', kind: 'date' },
    points: { label: 'Points', kind: 'number' },
    phase: { label: 'Phase', kind: 'text' },
};

/** What a field is called and how it is asked: a built-in's, or the type's own. */
export function ruleFieldInfo(store, type, name) {
    if (BUILTIN[name]) return { name, builtin: true, ...BUILTIN[name] };
    const f = customFields(store, type).find((x) => x.name === name);
    if (!f) return null;
    const kind = f.type === 'choice' ? 'select' : f.type === 'bool' ? 'bool' : f.type;
    return { name, builtin: false, label: f.label || f.name, kind, options: f.values || [] };
}

/** The record's value for a rule field, as the dialog shows it. */
function valueOf(record, info) {
    const raw = info.builtin ? record?.[info.name] : record?.fields?.[info.name];
    if (info.kind === 'list') return Array.isArray(raw) ? raw.join(', ') : String(raw ?? '');
    if (info.kind === 'bool') return String(raw) === 'true';
    if (info.name === 'subsystem' && raw === 'unsorted') return '';
    return raw == null ? '' : String(raw);
}

/**
 * The dialog fields and their defaults for a move of `record` into `to`, or
 * null when that status asks for nothing. Field names are prefixed (`rule__`),
 * so they never meet the message or the resolution in one form.
 */
export function enterForm(store, type, to, record) {
    const rule = enterRule(store, type, to);
    const fields = [];
    const defaults = {};
    for (const { field, required } of rule) {
        const info = ruleFieldInfo(store, type, field);
        if (!info) continue;
        const name = `rule__${field}`;
        const base = { name, label: info.label, required: required && info.kind !== 'bool' };
        // A select always starts from what the record has: an empty one shows
        // empty (Choose… where required), never the first choice filled in.
        const empty = { value: '', label: required ? 'Choose…' : '(none)' };
        if (info.kind === 'person') {
            fields.push({ ...base, type: 'select', options: [empty, ...assigneeOptions(false, record?.[field]).filter(Boolean).map((v) => ({ value: v, label: v }))] });
        } else if (info.kind === 'select') {
            fields.push({ ...base, type: 'select', options: [empty, ...info.options.map((v) => ({ value: v, label: v }))] });
        } else if (info.kind === 'bool') {
            fields.push({ ...base, type: 'checkbox' });
        } else if (info.kind === 'number') {
            fields.push({ ...base, type: 'number' });
        } else {
            fields.push({ ...base, type: 'text',
                ...(info.kind === 'date' ? { placeholder: 'YYYY-MM-DD' } : info.kind === 'list' ? { placeholder: 'comma, separated' } : {}) });
        }
        defaults[name] = valueOf(record, info);
    }
    return fields.length ? { fields, defaults } : null;
}

/**
 * What the answers to `enterForm` save: built-in fields as the patch's own keys
 * (labels as a list), the type's fields under `fields`. Only what changed.
 */
export function enterPatch(store, type, record, answers) {
    const out = {};
    for (const [key, value] of Object.entries(answers || {})) {
        if (!key.startsWith('rule__')) continue;
        const name = key.slice(6);
        const info = ruleFieldInfo(store, type, name);
        if (!info) continue;
        const now = valueOf(record, info);
        if (info.kind === 'bool') {
            if (!!value === now) continue;
            (out.fields ||= {})[name] = value ? 'true' : 'false';
            continue;
        }
        const text = String(value ?? '').trim();
        if (text === String(now).trim()) continue;
        if (!info.builtin) (out.fields ||= {})[name] = text;
        else if (info.kind === 'list') out[name] = text.split(',').map((s) => s.trim()).filter(Boolean);
        else out[name] = text;
    }
    return out;
}
