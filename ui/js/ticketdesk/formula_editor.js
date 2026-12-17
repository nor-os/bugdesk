/**
 * The formula box of a calculated field — Monaco, with highlighting, completion
 * of fields, links, collections and functions, parameter hints, a hover on a
 * function, and the problem underlined where the bridge says it is.
 *
 * Ported from ../Tables (web/js/dialogs/formula_editor.js), whose language this
 * one is a subset of (server/Formula.cs).
 *
 * THE INPUT STAYS, AND STAYS THE VALUE. Monaco upgrades an `<input>` the page
 * already drew and already listens to: every edit is written back into it and
 * an `input` event is fired on it, so the page's own handler (the draft, the
 * Save button, the check under the box) runs exactly as when it was typed in
 * the input. Monaco loads late or not at all (a 404 on the vendored copy hangs
 * FlexDesk's `monacoReady` rather than rejecting it), so the input is what you
 * have until it does — a plainer box, never a blank one.
 *
 * ONE LANGUAGE, REGISTERED ONCE. Monaco's registries are global and live for
 * the page, while formula boxes are drawn and redrawn with the page: providers
 * registered per box would offer every suggestion once per box ever drawn. The
 * per-box context is looked up by the model's URI instead.
 */

import { apiUrl } from './instance.js';

const LANGUAGE = 'bugdesk-formula';
const MARKER_OWNER = 'bugdesk-formula';
/** How long a box waits for Monaco before settling for the input. A race that
 *  cancels nothing: a late Monaco still upgrades it. */
const WAIT_MS = 8000;
/** Monaco, served beside FlexDesk: `ui/vendor/monaco/vs/`. */
const MONACO_BASE = new URL('../../vendor/monaco', import.meta.url).href.replace(/\/$/, '');

/** model URI → { catalogue, extraFields } for the providers below. */
const CONTEXT = new Map();
/** input → its live editor, so a redraw can dispose what it dropped. */
const LIVE = new Map();

let _monaco = null;
let _loading = null;
let _registered = false;

/** Load Monaco once, or resolve null when it does not come. */
function loadMonaco() {
    if (_loading) return _loading;
    _loading = (async () => {
        try {
            const ed = await import('@flexdesk/editor');
            ed.setMonacoBasePath(MONACO_BASE);
            const ready = ed.initMonaco(MONACO_BASE).catch((err) => {
                console.warn(`[bugdesk] the formula editor stays a plain box: ${err?.message || err}`);
                return null;
            });
            const monaco = await Promise.race([ready, new Promise((r) => setTimeout(() => r(null), WAIT_MS))]);
            if (!monaco) return null;
            return { monaco, factory: await ed.getEditorFactory() };
        } catch (err) {
            console.warn(`[bugdesk] the formula editor stays a plain box: ${err?.message || err}`);
            return null;
        }
    })();
    return _loading;
}

/* ── the catalogue ───────────────────────────────────────────────── */

const _catalogues = new Map();
/** What a formula of the store can name (`GET /api/formula/catalogue`),
 *  fetched again after a while: a save adds fields. */
export function formulaCatalogue(store = 'backlog') {
    const hit = _catalogues.get(store);
    if (hit && Date.now() - hit.at < 10_000) return hit.promise;
    const promise = fetch(apiUrl(`/formula/catalogue?store=${encodeURIComponent(store)}`), { headers: { accept: 'application/json' } })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => (j?.ok ? j : EMPTY))
        .catch(() => EMPTY);
    _catalogues.set(store, { at: Date.now(), promise });
    return promise;
}
const EMPTY = { functions: [], keywords: ['AND', 'OR', 'TRUE', 'FALSE'], fields: [], links: [], collections: [] };

/* ── reading the text before the caret ───────────────────────────── */

/**
 * Where the caret is, for completion: inside an unclosed `[`, and if so
 * whether it follows `[Head].` — a link's or a collection's field — and what
 * has been typed of the name so far.
 *
 * @returns {{ inRef: boolean, head: string|null, stem: string, afterDot: boolean }}
 */
export function refContext(before) {
    const open = before.lastIndexOf('[');
    const inRef = open !== -1 && before.indexOf(']', open) === -1;
    if (inRef) {
        const head = /\[([^[\]]*)\]\s*\.\s*$/.exec(before.slice(0, open))?.[1] ?? null;
        return { inRef: true, head, stem: before.slice(open + 1), afterDot: false };
    }
    // `[Parent].` with nothing typed yet: offer the bracketed fields.
    const dot = /\[([^[\]]*)\]\s*\.\s*$/.exec(before);
    if (dot) return { inRef: false, head: dot[1], stem: '', afterDot: true };
    return { inRef: false, head: null, stem: /([A-Za-z_][A-Za-z0-9_]*)$/.exec(before)?.[1] ?? '', afterDot: false };
}

/** The function a caret sits in the arguments of, and which argument; or null.
 *  Brackets and quotes are skipped over, so `SUM([A], IF(` names IF. */
export function enclosingCall(before) {
    let depth = 0;
    let arg = 0;
    let quoted = false;
    for (let i = before.length - 1; i >= 0; i--) {
        const ch = before[i];
        if (ch === '"') { quoted = !quoted; continue; }
        if (quoted) continue;
        if (ch === ')' || ch === ']') depth++;
        else if (ch === '[') { if (depth) depth--; }
        else if (ch === ',') { if (depth === 0) arg++; }
        else if (ch === '(') {
            if (depth) { depth--; continue; }
            const name = /([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(before.slice(0, i))?.[1];
            return name ? { name: name.toUpperCase(), arg } : null;
        }
    }
    return null;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** The fields behind `[Head].`: a link's or a collection's, by name or label. */
function fieldsBehind(cat, head) {
    const h = norm(head);
    const hit = [...cat.links, ...cat.collections].find((x) => norm(x.name) === h || norm(x.label) === h);
    return hit ? hit.fields || [] : null;
}

/** The record's own names: built-ins, the store's fields, and the unsaved
 *  fields of the type being edited, each once. */
function ownFields(ctx) {
    const seen = new Set();
    const out = [];
    for (const f of [...(ctx.extraFields?.() || []), ...ctx.catalogue.fields]) {
        const key = norm(f.label || f.name);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(f);
    }
    return out;
}

/* ── the language ────────────────────────────────────────────────── */

function register(monaco) {
    if (_registered) return;
    _registered = true;
    monaco.languages.register({ id: LANGUAGE });
    monaco.languages.setLanguageConfiguration(LANGUAGE, {
        brackets: [['(', ')'], ['[', ']']],
        autoClosingPairs: [{ open: '(', close: ')' }, { open: '[', close: ']' }, { open: '"', close: '"' }],
        surroundingPairs: [{ open: '(', close: ')' }, { open: '[', close: ']' }, { open: '"', close: '"' }],
    });
    // Functions are matched as any word before `(`; an unknown one is the
    // bridge's to underline. Case-insensitive, as the bridge reads them.
    monaco.languages.setMonarchTokensProvider(LANGUAGE, {
        ignoreCase: true,
        keywords: ['AND', 'OR'],
        constants: ['TRUE', 'FALSE'],
        tokenizer: {
            root: [
                [/\s+/, 'white'],
                [/\[[^\]]*\]/, 'type.identifier'],
                [/[A-Za-z_][A-Za-z0-9_]*(?=\s*\()/, 'support.function'],
                [/[A-Za-z_][A-Za-z0-9_]*/, { cases: { '@keywords': 'keyword', '@constants': 'constant', '@default': 'identifier' } }],
                [/\d+(\.\d+)?/, 'number'],
                [/"[^"]*"/, 'string'],
                [/<>|!=|[<>]=?|=|[-+*/&]/, 'operator'],
                [/[()[\],.]/, 'delimiter'],
            ],
        },
    });

    const K = monaco.languages.CompletionItemKind;
    monaco.languages.registerCompletionItemProvider(LANGUAGE, {
        triggerCharacters: ['[', '.'],
        provideCompletionItems(model, position) {
            const ctx = CONTEXT.get(model.uri.toString());
            if (!ctx) return { suggestions: [] };
            const before = model.getValueInRange({
                startLineNumber: position.lineNumber, startColumn: 1,
                endLineNumber: position.lineNumber, endColumn: position.column,
            });
            const at = refContext(before);
            const range = {
                startLineNumber: position.lineNumber, endLineNumber: position.lineNumber,
                startColumn: position.column - at.stem.length, endColumn: position.column,
            };
            // The closing `]` auto-inserted after the caret is left alone.
            const field = (f, bracket) => ({
                label: f.label || f.name,
                kind: K.Field,
                detail: [f.kind, f.detail].filter(Boolean).join(' · '),
                insertText: bracket ? `[${f.label || f.name}]` : (f.label || f.name),
                filterText: bracket ? `[${f.label || f.name}` : (f.label || f.name),
                range,
            });
            if (at.inRef || at.afterDot) {
                const behind = at.head != null ? fieldsBehind(ctx.catalogue, at.head) : null;
                if (behind) return { suggestions: behind.map((f) => field(f, at.afterDot)) };
                if (at.afterDot) return { suggestions: [] };
                return {
                    suggestions: [
                        ...ownFields(ctx).map((f) => field(f, false)),
                        ...ctx.catalogue.links.map((l) => ({ label: l.name, kind: K.Reference, detail: `link · ${l.detail}`, insertText: l.name, range, sortText: `~1${l.name}` })),
                        ...ctx.catalogue.collections.map((c) => ({ label: c.name, kind: K.Folder, detail: `roll-up · ${c.detail}`, insertText: c.name, range, sortText: `~2${c.name}` })),
                    ],
                };
            }
            return {
                suggestions: [
                    ...ctx.catalogue.functions.map((f) => ({
                        label: f.name, kind: K.Function, detail: f.signature,
                        documentation: f.description,
                        insertText: f.params?.length ? `${f.name}($0)` : `${f.name}()`,
                        insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                        range,
                    })),
                    ...ctx.catalogue.keywords.map((k) => ({ label: k, kind: K.Keyword, insertText: k, range })),
                    ...(at.stem ? ownFields(ctx).map((f) => ({ ...field(f, true), filterText: f.label || f.name })) : []),
                ],
            };
        },
    });

    monaco.languages.registerSignatureHelpProvider(LANGUAGE, {
        signatureHelpTriggerCharacters: ['(', ','],
        signatureHelpRetriggerCharacters: [','],
        provideSignatureHelp(model, position) {
            const ctx = CONTEXT.get(model.uri.toString());
            const call = ctx && enclosingCall(model.getValueInRange({
                startLineNumber: 1, startColumn: 1, endLineNumber: position.lineNumber, endColumn: position.column,
            }));
            const fn = call && ctx.catalogue.functions.find((f) => f.name === call.name);
            if (!fn) return null;
            const params = fn.params || [];
            return {
                value: {
                    signatures: [{
                        label: fn.signature, documentation: fn.description,
                        parameters: params.map((p) => ({ label: p.replace(/ \(optional\)$/, '') })),
                    }],
                    activeSignature: 0,
                    // COALESCE takes any number: the last parameter stays lit.
                    activeParameter: Math.min(call.arg, Math.max(0, params.length - 1)),
                },
                dispose() {},
            };
        },
    });

    monaco.languages.registerHoverProvider(LANGUAGE, {
        provideHover(model, position) {
            const ctx = CONTEXT.get(model.uri.toString());
            const word = model.getWordAtPosition(position);
            const fn = ctx && word && ctx.catalogue.functions.find((f) => f.name === word.word.toUpperCase());
            if (!fn) return null;
            return {
                range: { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn },
                contents: [{ value: `**${fn.signature}**` }, { value: fn.description }],
            };
        },
    });
}

/* ── the boxes ───────────────────────────────────────────────────── */

/**
 * Upgrade every formula input under `root` (`input[data-formula]`) to Monaco,
 * and dispose the editors of inputs a redraw took off the page.
 *
 * @param {HTMLElement} root
 * @param {object} [o]
 * @param {string} [o.store]  the store whose names a formula reads
 * @param {Function} [o.extraFields]  `() => [{name, label, kind}]` — fields not
 *        saved yet (the type being edited), offered with the saved ones
 */
export async function upgradeFormulaInputs(root, { store = 'backlog', extraFields = null } = {}) {
    for (const [input, live] of LIVE) {
        if (!input.isConnected) { live.dispose(); LIVE.delete(input); }
    }
    const inputs = [...root.querySelectorAll('input[data-formula], textarea[data-formula]')].filter((i) => !LIVE.has(i));
    if (!inputs.length) return;
    const [loaded, catalogue] = await Promise.all([loadMonaco(), formulaCatalogue(store)]);
    if (!loaded) return;
    _monaco = loaded.monaco;
    register(_monaco);
    for (const input of inputs) {
        if (!input.isConnected || LIVE.has(input)) continue;
        mountOne(input, loaded.factory, { catalogue, extraFields });
    }
}

function mountOne(input, factory, ctx) {
    const host = document.createElement('div');
    host.className = 'bd-formula';
    input.after(host);
    let handle;
    try {
        handle = factory.createEditor(host, input.value, {
            language: LANGUAGE,
            maxHeight: 160,
            lineNumbers: 'off',
            glyphMargin: false,
            folding: false,
            minimap: { enabled: false },
            wordWrap: 'on',
            scrollBeyondLastLine: false,
            scrollbar: { alwaysConsumeMouseWheel: false, vertical: 'auto' },
            lineDecorationsWidth: 6,
            overviewRulerLanes: 0,
            renderLineHighlight: 'none',
            fixedOverflowWidgets: true,
            padding: { top: 4, bottom: 4 },
            ariaLabel: input.getAttribute('aria-label') || 'Formula',
        });
    } catch (err) {
        host.remove();
        console.warn(`[bugdesk] the formula editor stays a plain box: ${err?.message || err}`);
        return;
    }
    const model = handle.editor.getModel();
    CONTEXT.set(model.uri.toString(), ctx);
    input.hidden = true;
    input.dataset.monaco = '1';
    handle.onDidChange(() => {
        input.value = handle.getValue();
        _monaco?.editor.setModelMarkers(model, MARKER_OWNER, []);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    LIVE.set(input, {
        handle, model,
        dispose() {
            CONTEXT.delete(model.uri.toString());
            try { handle.dispose(); } catch { /* gone */ }
            try { model.dispose(); } catch { /* gone */ }
            host.remove();
        },
    });
}

/**
 * Underline a formula's problem in its box: `pos` and `len` count characters
 * from the start, as `/api/formula/check` answers. No problem clears it. Does
 * nothing for a box that is still a plain input.
 */
export function markFormula(input, problem) {
    const live = LIVE.get(input);
    if (!live || !_monaco) return false;
    const { model } = live;
    if (!problem) { _monaco.editor.setModelMarkers(model, MARKER_OWNER, []); return true; }
    // A problem at the very end ("ends where a value was expected") would be
    // an underline of no width, which Monaco does not draw: the last character
    // is marked instead.
    const size = model.getValueLength();
    const from = Math.max(0, Math.min(Number(problem.pos) || 0, size - 1));
    const start = model.getPositionAt(from);
    const end = model.getPositionAt(Math.min(size, from + Math.max(1, Number(problem.len) || 1)));
    _monaco.editor.setModelMarkers(model, MARKER_OWNER, [{
        severity: _monaco.MarkerSeverity.Error, message: String(problem.error || 'This does not read.'),
        startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column,
    }]);
    return true;
}

/** Dispose the formula editors under `root` (the page closing), and any
 *  whose input has left the page. */
export function disposeFormulaEditors(root) {
    for (const [input, live] of LIVE) {
        if (input.isConnected && root && !root.contains(input)) continue;
        live.dispose();
        LIVE.delete(input);
    }
}
