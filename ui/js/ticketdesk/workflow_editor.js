/**
 * ticketdesk/workflow_editor.js — what Settings › Workflow (./workflow_page.js)
 * is built from: the record types it lists, and FlexDesk's outline editor
 * (`@flexdesk/flow`) over one flow, mounted in the page.
 *
 * The outline editor only edits: the steps, the checks and the runner are
 * ./workflow.js's. A flow is checked as it is edited, and its problems are
 * drawn on the step in the editor's findings strip with Go to it; the bridge
 * checks again on save and refuses the whole workflow on any problem.
 */

import {
    createOutlineEditor, createReferenceSyntax, createStepCatalogue, createWidgetRegistry, TEMPLATE_REFERENCES,
} from '@flexdesk/flow';

import { CONFIG } from './instance.js';
import { configuredAutomations } from './automation_runs.js';
import { recordTypes, typeColor } from './schema.js';
import { BLOCKS, CATEGORIES, checkFlow, convertOriginal, convertTargets, emptyFlow, fieldChoices, stepTypes } from './workflow.js';

/** Does this step answer — a question, the comment, or an automation the
 *  flow waits for, whose output is its answer (STORY-0078)? */
const answers = (n) => ['prompt', 'require-message'].includes(n.type) || (n.type === 'run-automation' && !!n.config?.wait);

/** An automation by its name in Settings › Automations. */
const automationLabel = (id) => configuredAutomations().find((a) => a?.id === id)?.label || id || 'the automation';

export const stepCount = (flow) => (flow?.nodes || []).filter((n) => n.type !== 'start').length;
export const stepsWord = (flow) => { const n = stepCount(flow); return `${n} step${n === 1 ? '' : 's'}`; };

/**
 * The record types this instance has, `{store, type, label, plural, storeLabel,
 * icon, color}`, in the order the page lists them: the bug types, then the
 * backlog's (a tracker's, with its projects, as Tickets) — the types the
 * record-type table has here (./schema.js), the tracker-only level in tracker
 * mode only.
 *
 * A RETIRED type is listed too, marked (STORY-0067): it makes no new records,
 * but the ones it has still move, so its moves and actions stay editable.
 *
 * `icon` and `color` are the type's own in the table (STORY-0074), so the
 * page's tree wears what Settings › Record types gave it: the icon the table
 * names (a Regression's clock, a Chore's spanner — not the one bug glyph the
 * record lists draw for every built-in bug type, since here the point is to
 * tell the types apart), and the colour only when it is a valid `#rrggbb`
 * (typeColor), '' otherwise. They are read from THIS copy's table, so the
 * tracker's types wear the tracker's.
 */
export function typesHere() {
    const store = CONFIG.store || {};
    const out = [];
    const tracker = CONFIG.mode === 'tracker';
    // A type with no lifecycle of its own (an Allocation) has no workflow to edit.
    const here = (s) => recordTypes(s).filter((t) => (!t.trackerOnly || tracker) && t.lifecycle !== false);
    const labelOf = (t) => (t.retired ? `${t.label} (retired)` : t.label);
    const looks = (s, t) => ({ icon: t.icon || '', color: typeColor(s, t.name) });
    if (store.hasBugs !== false && !tracker) {
        for (const t of here('bugs')) {
            out.push({ store: 'bugs', type: t.name, label: labelOf(t), plural: t.plural, storeLabel: 'Bugs', ...looks('bugs', t) });
        }
    }
    if (store.hasBacklog !== false) {
        for (const t of here('backlog')) {
            out.push({ store: 'backlog', type: t.name, label: labelOf(t), plural: t.plural, storeLabel: tracker ? 'Tickets' : 'Backlog',
                       ...looks('backlog', t) });
        }
    }
    return out;
}

/** The stores here, `{store, types, label}` — what a flow can be for. */
export function flowStoresHere() {
    const out = [];
    for (const { store, type, storeLabel } of typesHere()) {
        const have = out.find((x) => x.store === store);
        if (have) have.types.push(type);
        else out.push({ store, types: [type], label: storeLabel });
    }
    return out;
}

/**
 * FlexDesk's outline editor over one flow, mounted into `host` — the window
 * above, and Settings › Flows, which edits a flow on the page itself.
 * Checked as it is edited; `serverFindings` are the bridge's refusals of the
 * last save, drawn on their steps until the next edit. `moves` are the older
 * move-table rows that run this flow (workflow.js moveTargets), so a step that
 * sets a resolution one of their targets forbids is marked as the bridge
 * would refuse it.
 * @returns {{getGraph: () => object, check: () => object[], destroy: () => void}}
 */
export function mountFlowEditor(host, { store, types, graph = null, actions = false, moves = [], serverFindings = [], onChange = null }) {
    // A flow that already moves the record — a move runs it, or it has a
    // "Change the status" step — gets a Convert step that leaves the original
    // where the flow puts it, not one refused as soon as it is added. Read once,
    // as the catalogue is made once. A step left on that default stores nothing
    // (FlexDesk keeps only what is picked), so the checks, the runner and the
    // bridge read an unset "The original" by the same rule, from the flow as it
    // is then (convertOriginal): it does what the editor showed.
    const changesStatus = (graph?.nodes || []).some((n) => n?.type === 'set-status' && n?.config?.status);
    const catalogue = createStepCatalogue(stepTypes(store, types, { actions, changesStatus, moveFlow: moves.length > 0 }),
        { categories: CATEGORIES });

    // Insert a value: what earlier prompts answered, and the record's fields.
    const fieldGroup = {
        id: 'record', label: 'This record', sub: 'its value when the action runs',
        items: [...fieldChoices(store, types, { readable: true }), ['id', 'Id'], ['ref', 'Reference']]
            .map(([n, l]) => ({ label: l, type: 'field', ref: `\${record.${n}}` })),
    };
    let editor = null;
    // As checkFlow and runFlow read it: a move runs it, or a "Change the status" step names a status.
    const flowChangesStatus = () => moves.length > 0
        || (editor?.getGraph()?.nodes || graph?.nodes || []).some((n) => n?.type === 'set-status' && n?.config?.status);
    const stepsById = () => new Map((editor?.getGraph()?.nodes || []).map((n) => [n.id, n]));
    const values = async ({ before }) => {
        const byId = stepsById();
        const asked = (before || []).map((b) => (typeof b === 'string' ? byId.get(b) : b))
            .filter((n) => n && answers(n));
        return [
            { id: 'input', label: 'Answers', sub: 'from the questions asked before this step',
              empty: 'No question is asked before this step.',
              // A record question answers with a reference, and the record's title beside it.
              items: asked.flatMap((n) => [{ label: answerName(n), type: 'answer', ref: `\${input.${n.id}}` },
                  ...(n.type === 'prompt' && n.config?.kind === 'record'
                      ? [{ label: `${answerName(n)} — its title`, type: 'answer', ref: `\${input.${n.id}.title}` }] : [])]) },
            fieldGroup,
        ];
    };

    // A reference reads as what it stands for — "Answer: Why?", "Severity" —
    // not as the step id it is stored by, which the editor never shows.
    const fieldLabels = new Map([...fieldChoices(store, types, { readable: true }), ['id', 'Id'], ['ref', 'Reference']]);
    const references = createReferenceSyntax({
        name: TEMPLATE_REFERENCES.name, pattern: TEMPLATE_REFERENCES.pattern, format: TEMPLATE_REFERENCES.format,
        stepScope: 'input',
        describe: (match) => {
            const [scope, name, part] = String(match.path || '').split('.');
            if (scope === 'input') {
                const n = stepsById().get(name);
                // Before the editor has its graph, every step is still unknown.
                if (!editor) return { label: 'Answer', tone: 'amber' };
                if (part === 'title' && n?.type === 'prompt') return { label: `Title: ${answerName(n)}`, tone: 'amber' };
                // A field of what a waited automation returned (STORY-0078).
                if (part && n?.type === 'run-automation') return { label: `${answerName(n)}: ${part}`, tone: 'amber' };
                return n && answers(n) ? { label: `Answer: ${answerName(n)}`, tone: 'amber' }
                    : { label: `Answer: ${name}`, tone: 'amber', known: false };
            }
            if (scope === 'record') {
                return fieldLabels.has(name) ? { label: fieldLabels.get(name) } : { label: name, known: false };
            }
            return null;
        },
    });

    const check = () => {
        if (!editor) return [];
        const findings = [...checkFlow(editor.getGraph(), store, types, { actions, moves }),
            ...serverFindings.map((p) => ({ code: 'bridge', message: p.message, severity: 'error', node_id: p.node_id }))];
        editor.setFindings(findings);
        return findings;
    };

    editor = createOutlineEditor(host, {
        catalogue, widgets: createWidgetRegistry(), references: { template: references },
        blocks: BLOCKS, values,
        valuesNote: 'Only questions asked before this step, on every path, are listed.',
        // The outline's one line reads its references as the chips do.
        // A Convert step left on its default reads as what it will do, which
        // depends on whether the flow changes the status (convertOriginal).
        summarise: (node) => summariseStep(node, { changesStatus: node.type === 'convert' && flowChangesStatus() })
            .replace(references.pattern, (text, path) => {
            const d = references.describe({ text, path });
            return d ? `‹${d.label}›` : text;
        }),
        onChange: () => { serverFindings = []; check(); onChange?.(); },
    });
    editor.load({ graph: graph ? JSON.parse(JSON.stringify(graph)) : emptyFlow() });
    check();
    let gone = false;
    return {
        getGraph: () => editor.getGraph(),
        check,
        destroy: () => { if (gone) return; gone = true; try { editor.destroy(); } catch { /* gone */ } },
    };
}

/** What an answer is called in the { } list and on its chip. */
function answerName(n) {
    const c = n.config || {};
    if (n.type === 'require-message') return c.prompt || 'the comment';
    if (n.type === 'run-automation') return `What ${automationLabel(c.automation)} returned`;
    return c.question || n.label || n.id;
}

/** A step's one line in the outline. */
function summariseStep(node, { changesStatus = false } = {}) {
    const c = node.type === 'convert' ? { ...node.config, original: convertOriginal(node.config, changesStatus) } : (node.config || {});
    switch (node.type) {
        case 'condition': return `${c.field || '?'} ${String(c.op || 'is').replace(/_/g, ' ')}${c.value ? ` ${c.value}` : ''}`;
        case 'require-message': return `${c.prompt || 'Ask for a comment'} — saved as the move's comment`;
        case 'prompt': return c.question || 'Ask a question';
        case 'set-field': return `${c.field || '?'} = ${c.value || '(empty)'}`;
        case 'clear-field': return `clear ${c.field || '?'}`;
        case 'add-comment': return String(c.body || '').split('\n')[0] || 'Add a comment';
        case 'set-status': return `→ ${c.status || '?'}`;
        case 'add-link': return `${c.verb || '?'} ${c.target || '?'}${c.note ? ' — and a comment there' : ''}`;
        case 'convert': {
            const into = convertTargets().find(([v]) => v === c.into)?.[1] || c.into || '?';
            const how = c.original === 'delete' ? 'the original is deleted'
                : c.original === 'keep' ? 'the original stays as it is'
                    : String(c.original || '').startsWith('move:') ? `the original → ${c.original.slice(5)}` : 'the original is put down';
            return `into ${into} — ${how}${c.link && c.original !== 'delete' ? `, linked ${c.link}` : ''}`;
        }
        case 'run-automation': return `${automationLabel(c.automation)}${c.wait ? ' — waits for it' : ' — after the save'}`;
        default: return '';
    }
}
