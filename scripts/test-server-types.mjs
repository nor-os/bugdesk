/**
 * test-server-types.mjs — the record-type table (EPIC-0063, docs/record-types.md)
 * against the REAL server.
 *
 * WHY A SEPARATE SCRIPT. `npm test` never invokes dotnet (see
 * record-fixtures.mjs), so what the bridge reads, checks and sends about record
 * types is tested here, under `npm run test:server`, the way
 * test-server-config.mjs tests where a store finds its settings: the server is
 * built into a temporary folder and started on a free loopback port over a
 * throwaway layout, and spoken to over HTTP.
 *
 * THE LAYOUT. Two projects:
 *   plain       — no project.json at all. Everything must read exactly as it
 *                 did before there was a table: the same types, ladders,
 *                 prefixes and resolutions.
 *   configured  — a project.json that adds statuses to built-in types and
 *                 renames a prefix, and records that lean on both — plus the
 *                 hand-written files a table must still read: an unknown type,
 *                 a `type:` line that disagrees with its prefix, and none at all.
 *   wordlist,   — project.json files whose `resolutions` is malformed: a list of
 *   reslist       bare words where `{name, label}` objects belong, and a list
 *                 where an object of lists by store belongs. The table is read
 *                 by every page, so each must cost a warning, never a 500.
 *   roles       — STORY-0066: statuses that take a role (a story that starts in
 *                 `triage` and is put down as `scrapped`, a chore that starts in
 *                 `new`), and overrides that take one away from a built-in.
 *                 Creating, duplicating, converting and retyping must follow.
 *   badroles    — a hand-edited project.json that breaks the role rules. Read,
 *                 it costs warnings and every page still answers.
 *   ends        — STORY-0064: resolutions belong to finished statuses. The
 *                 backlog's catalogue gains `answered` and `obsolete`; a story
 *                 gains `answered` (answered, obsolete or duplicate, answered
 *                 first) and `superseded` (obsolete only), and its `dropped` is
 *                 narrowed to won't-fix or obsolete — so a duplicate story has
 *                 nowhere to go; a chore's `closed` allows fixed or not-a-bug.
 *   badends     — a hand-edited project.json naming a resolution the catalogue
 *                 lacks: a warning, and the status offers the whole catalogue.
 *   custom      — STORY-0067: types of the project's own. A bug type `incident`
 *                 with its own prefix INC (and a hand-written INC file with no
 *                 type line), a retired backlog type `idea` that still has a
 *                 record, and a story prefix renamed once (US stays read). The
 *                 tests then make Question (blank) and Decision (a copy of
 *                 story) through the schema save, the way Settings does.
 *   flows       — STORY-0070: workflows for types of the project's own. A
 *                 backlog Question (with its own field `asked_by`, answered or
 *                 dropped) and a bug type Incident, whose `dropped` allows only
 *                 a duplicate; a story with a field `origin` that Question
 *                 does not have.
 *   tree        — STORY-0069: types of the project's own in the hierarchy. A
 *                 Question (under an epic or a story) filed under a story
 *                 beside a task with a higher id, a Decision (under an epic or
 *                 a project) with a phase and a target date of its own and a
 *                 task under it that no type lists there, and a Question under
 *                 that task — a parent its type does not list either.
 *   everywhere  — STORY-0068: types of the project's own wherever a built-in
 *                 type shows. A Question that must say who asked it, an
 *                 Incident under its own prefix INC and a retired Idea with a
 *                 record: filed, searched, counted and opened like the rest.
 *   retype      — STORY-0071: retype and convert across types of the project's
 *                 own. A Question (Q, with its own field `asked_by`) whose
 *                 statuses play roles, wait, or play nothing (`pondering`), an
 *                 Incident (INC, with `asked_by` too) whose work is `triage`,
 *                 and built-in records beside them: a status lands where it
 *                 means the same, a client chooses where nothing matches, a
 *                 file follows its type's prefix, and no value is lost.
 *   builtin     — STORY-0073: the built-in types are editable. No project.json
 *                 to begin with, and chores, bugs and stories standing in the
 *                 statuses a save then tries to take away. The tests relabel
 *                 Chore as Maintenance and take testing off it (refused while a
 *                 chore stands there, naming how many), move its claim and
 *                 handback along its roles, retire a built-in type, and check
 *                 that a record left in a removed status still reads and saves.
 *   agents      — STORY-0072: agents work types of the project's own from the
 *                 skills alone. A Question (Q, a required field, every role),
 *                 a Decision (no prefix, no review, a `done` that asks for no
 *                 resolution), an Incident (INC) and a retired Idea. The files
 *                 are written the way skills/*\/SKILL.md say, and each must
 *                 read as meant and pass the UI's next ordinary save.
 *   converting  — STORY-0077: a flow's "Convert to another type" step, saved
 *                 with the record. A Question (Q) whose `answered` ends only as
 *                 answered or obsolete, a Decision (DEC) with no dropped status,
 *                 a bug with a comment thread, and a Question with an item under
 *                 it: the original kept and moved, left, or deleted to the trash,
 *                 the link, and a refused convert that writes nothing.
 *   the tracker — the server's [tracker], with a Decision of its own in its
 *                 own project.json: the schema read an agent makes there.
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TMP = mkdtempSync(join(tmpdir(), 'bugdesk-types-'));

let pass = 0, fail = 0;
const t = async (name, fn) => {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (err) { console.error(`  FAIL ${name}\n       ${err.message}`); fail++; }
};

function git(cwd, ...args) {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout;
}

const record = (front, body = 'body') => `---\n${Object.entries(front).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n\n## Description\n\n${body}\n`;

function checkout(name, { project, bugs = {}, backlog = {} }) {
    const dir = join(TMP, name);
    mkdirSync(join(dir, 'bugs'), { recursive: true });
    mkdirSync(join(dir, 'backlog'), { recursive: true });
    if (project) {
        mkdirSync(join(dir, '.bugdesk'), { recursive: true });
        writeFileSync(join(dir, '.bugdesk', 'project.json'), JSON.stringify(project, null, 2) + '\n');
    }
    for (const [file, text] of Object.entries(bugs)) writeFileSync(join(dir, 'bugs', file), text);
    for (const [file, text] of Object.entries(backlog)) writeFileSync(join(dir, 'backlog', file), text);
    git(dir, 'init', '-q');
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A');
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');
    return dir;
}

const plain = checkout('plain', {
    bugs: {
        'BUG-0001.md': record({ id: 1, title: '"A bug"', status: 'investigation', type: 'bug' }),
        // A bug type nobody configured: read as it is, walking the bug's ladder.
        'BUG-0002.md': record({ id: 2, title: '"A hand-typed type"', status: 'testing', type: 'gizmo' }),
    },
    backlog: {
        'EPIC-0001.md': record({ id: 1, type: 'epic', title: '"An epic"', status: 'refined' }),
        'STORY-0002.md': record({ id: 2, type: 'story', title: '"A story"', status: 'review', parent: 1 }),
        // A type line naming no known type under a known prefix: a hand typo,
        // read as the prefix says, as it always was.
        'STORY-0003.md': record({ id: 3, type: 'widget', title: '"A widget typo"', status: 'review' }),
        // A known type line wins over the prefix (docs/record-types.md, Parsing a record).
        'STORY-0004.md': record({ id: 4, type: 'task', title: '"Says task"', status: 'in-progress' }),
        // A backlog type nobody configured, under a prefix nobody claims: read
        // under its own name, and given the story's ladder.
        'WIDGET-0006.md': record({ id: 6, type: 'widget', title: '"A widget"', status: 'review' }),
        // No type line at all: the prefix decides, through the numbering.
        'EPIC-0005.md': record({ id: 5, title: '"No type line"', status: 'draft' }),
    },
});

const configured = checkout('configured', {
    project: {
        collaborators: [],
        schema: {
            bugs: { bug: { statuses: [{ name: 'blocked', label: 'Blocked', category: 'waiting', after: 'investigation' }] } },
            backlog: {
                story: { statuses: [
                    { name: 'parked', label: 'Parked', category: 'waiting', after: 'refined' },
                    { name: 'shelved', label: 'Shelved', category: 'finished' },
                ] },
            },
        },
        numbering: { backlog: { prefix: { story: 'US' } } },
        resolutions: { backlog: [{ name: 'answered', label: 'Answered' }] },
    },
    backlog: {
        'US-0001.md': record({ id: 1, type: 'story', title: '"Renamed prefix"', status: 'parked' }),
        // No type line, under the project's own prefix: the numbering names it.
        'US-0002.md': record({ id: 2, title: '"No type line, renamed prefix"', status: 'draft' }),
    },
});

// Hand-edit slips in `resolutions`: the table must still build.
const wordlist = checkout('wordlist', {
    project: { collaborators: [], resolutions: { backlog: ['answered', { name: 'parked-for-good' }] } },
    backlog: { 'STORY-0001.md': record({ id: 1, type: 'story', title: '"A story"', status: 'draft' }) },
});
const reslist = checkout('reslist', {
    project: { collaborators: [], resolutions: [] },
    backlog: { 'STORY-0001.md': record({ id: 1, type: 'story', title: '"A story"', status: 'draft' }) },
});

// A schema whose fields and statuses are bare words where objects belong: the
// slip a hand edit makes. The table sits on every record path, so it must cost
// a warning, never a 500 on the lists.
const wordschema = checkout('wordschema', {
    project: { collaborators: [], schema: { backlog: { story: { statuses: ['blocked'], fields: ['asked_by'] } } } },
    backlog: { 'STORY-0001.md': record({ id: 1, type: 'story', title: '"A story"', status: 'draft' }) },
});

// STORY-0066: statuses carry a role. The story's start and drop move to the
// project's own statuses; a chore starts in its own `new` and can be won't-do.
const ROLE_SCHEMA = {
    bugs: {
        task: {
            statuses: [
                { name: 'new', label: 'New', category: 'active', role: 'start' },
                { name: 'wontdo', label: 'Won\'t do', category: 'finished', role: 'dropped' },
            ],
            overrides: { open: { role: '' } },
        },
    },
    backlog: {
        story: {
            statuses: [
                { name: 'triage', label: 'Triage', category: 'active', role: 'start' },
                { name: 'scrapped', label: 'Scrapped', category: 'finished', role: 'dropped' },
            ],
            overrides: { draft: { role: '' }, dropped: { role: '' } },
        },
        task: { statuses: [{ name: 'binned', label: 'Binned', category: 'finished' }] },
    },
};
const roles = checkout('roles', {
    project: { collaborators: [], schema: ROLE_SCHEMA },
    bugs: { 'BUG-0001.md': record({ id: 1, title: '"A bug"', status: 'investigation', type: 'bug' }) },
    backlog: {
        'STORY-0001.md': record({ id: 1, type: 'story', title: '"A story"', status: 'refined' }),
        'TASK-0002.md': record({ id: 2, type: 'task', title: '"A binned task"', status: 'binned' }),
    },
});
// Broken by hand: two statuses claim `work`, a waiting status claims `done`, and
// the epic's start is taken away with nothing in its place.
const badroles = checkout('badroles', {
    project: { collaborators: [], schema: { backlog: {
        story: { statuses: [
            { name: 'doing', label: 'Doing', category: 'active', role: 'work' },
            { name: 'parked', label: 'Parked', category: 'waiting', role: 'done' },
        ] },
        epic: { overrides: { draft: { role: '' } } },
    } } },
    backlog: { 'STORY-0001.md': record({ id: 1, type: 'story', title: '"A story"', status: 'doing' }) },
});

// STORY-0064: resolutions belong to finished statuses.
const ENDS_SCHEMA = {
    bugs: { task: { overrides: { closed: { resolutions: ['fixed', 'not-a-bug'] } } } },
    backlog: {
        story: {
            statuses: [
                { name: 'answered', label: 'Answered', category: 'finished',
                  resolutions: ['answered', 'obsolete', 'duplicate'], resolution: 'answered' },
                { name: 'superseded', label: 'Superseded', category: 'finished', resolutions: ['obsolete'] },
            ],
            overrides: { dropped: { resolutions: ['wont-fix', 'obsolete'], resolution: 'obsolete' } },
        },
    },
};
const ENDS_CATALOGUE = { backlog: [{ name: 'answered', label: 'Answered' }, { name: 'obsolete', label: 'Obsolete' }] };
const ends = checkout('ends', {
    project: { collaborators: [], schema: ENDS_SCHEMA, resolutions: ENDS_CATALOGUE },
    bugs: {
        'BUG-0001.md': record({ id: 1, title: '"A chore"', status: 'testing', type: 'task' }),
        'BUG-0002.md': record({ id: 2, title: '"A bug"', status: 'testing', type: 'bug' }),
        'BUG-0003.md': record({ id: 3, title: '"Closed as a bug"', status: 'closed', type: 'bug', resolution: 'cannot-reproduce' }),
    },
    backlog: {
        'STORY-0001.md': record({ id: 1, type: 'story', title: '"A question"', status: 'in-progress' }),
        // Dropped as fixed by hand, which dropped no longer allows.
        'STORY-0002.md': record({ id: 2, type: 'story', title: '"Dropped long ago"', status: 'dropped', resolution: 'fixed' }),
        'TASK-0003.md': record({ id: 3, type: 'task', title: '"A task"', status: 'in-progress' }),
        'STORY-0004.md': record({ id: 4, type: 'story', title: '"Another question"', status: 'in-progress' }),
        // A leftover resolution on an open story, put there by hand.
        'STORY-0005.md': record({ id: 5, type: 'story', title: '"Left over"', status: 'in-progress', resolution: 'fixed' }),
    },
});
const badends = checkout('badends', {
    project: { collaborators: [], schema: { backlog: { story: { statuses: [
        { name: 'shelved', label: 'Shelved', category: 'finished', resolutions: ['shelvd'], resolution: 'shelvd' },
    ] } } } },
    backlog: { 'STORY-0001.md': record({ id: 1, type: 'story', title: '"A story"', status: 'draft' }) },
});

// STORY-0067: types of the project's own.
const INCIDENT = {
    custom: true, label: 'Incident', plural: 'Incidents', icon: 'emergency', parents: [], retired: false,
    fields: [], hidden: [],
    statuses: [
        { name: 'open', label: 'Open', category: 'active', role: 'start' },
        { name: 'mitigated', label: 'Mitigated', category: 'waiting' },
        { name: 'resolved', label: 'Resolved', category: 'finished', role: 'done' },
    ],
};
const IDEA = {
    custom: true, label: 'Idea', plural: 'Ideas', parents: ['epic'], retired: true, fields: [], hidden: [],
    statuses: [
        { name: 'open', label: 'Open', category: 'active', role: 'start' },
        { name: 'taken', label: 'Taken', category: 'finished', role: 'done' },
    ],
};
const CUSTOM_SCHEMA = { bugs: { incident: INCIDENT }, backlog: { idea: IDEA } };
const custom = checkout('custom', {
    project: {
        collaborators: [], schema: CUSTOM_SCHEMA,
        numbering: { bugs: { prefix: { '*': 'BUG', incident: 'INC' } }, backlog: { previous: { story: ['US'] } } },
    },
    bugs: {
        'BUG-0001.md': record({ id: 1, title: '"A bug"', status: 'open', type: 'bug' }),
        // Written by hand with no type line: its prefix says incident.
        'INC-0003.md': record({ id: 3, title: '"The lights went out"', status: 'mitigated' }),
    },
    backlog: {
        'EPIC-0001.md': record({ id: 1, type: 'epic', title: '"An epic"', status: 'refined' }),
        'STORY-0002.md': record({ id: 2, type: 'story', title: '"A story"', status: 'refined', parent: 1 }),
        // An idea from before the type was retired: it still reads and edits.
        'IDEA-0004.md': record({ id: 4, type: 'idea', title: '"An old idea"', status: 'open' }),
    },
});

// STORY-0070: workflows for types of the project's own.
const FLOW_QUESTION = {
    custom: true, label: 'Question', plural: 'Questions', icon: 'help', parents: ['epic'], retired: false,
    fields: [{ name: 'asked_by', label: 'Asked by', type: 'text', required: false, values: [] }], hidden: ['points'],
    statuses: [
        { name: 'open', label: 'Open', category: 'active', role: 'start' },
        { name: 'answering', label: 'Answering', category: 'active', role: 'work' },
        { name: 'answered', label: 'Answered', category: 'finished', role: 'done',
          resolutions: ['answered', 'obsolete', 'duplicate'], resolution: 'answered' },
        { name: 'dropped', label: 'Dropped', category: 'finished', role: 'dropped', resolutions: ['obsolete', 'duplicate'] },
    ],
};
const FLOW_INCIDENT = {
    custom: true, label: 'Incident', plural: 'Incidents', icon: 'emergency', parents: [], retired: false, fields: [], hidden: [],
    statuses: [
        { name: 'open', label: 'Open', category: 'active', role: 'start' },
        { name: 'mitigated', label: 'Mitigated', category: 'waiting' },
        { name: 'resolved', label: 'Resolved', category: 'finished', role: 'done' },
        { name: 'dropped', label: 'Dropped', category: 'finished', role: 'dropped', resolutions: ['duplicate'] },
    ],
};
const flows = checkout('flows', {
    project: {
        collaborators: [],
        schema: {
            bugs: { incident: FLOW_INCIDENT },
            backlog: {
                story: { fields: [{ name: 'origin', label: 'Origin', type: 'text', required: false, values: [] }], hidden: [], statuses: [] },
                question: FLOW_QUESTION,
            },
        },
        numbering: { backlog: { prefix: { question: 'Q' } } },
        resolutions: { backlog: [{ name: 'answered', label: 'Answered' }, { name: 'obsolete', label: 'Obsolete' }] },
    },
    bugs: { 'BUG-0001.md': record({ id: 1, title: '"A bug"', status: 'open', type: 'bug' }) },
    backlog: {
        'EPIC-0001.md': record({ id: 1, type: 'epic', title: '"An epic"', status: 'refined' }),
        'Q-0002.md': record({ id: 2, type: 'question', title: '"Why so slow?"', status: 'answering', parent: 1 }),
    },
});

// STORY-0069: types of the project's own in the hierarchy.
const TREE_QUESTION = { ...FLOW_QUESTION, parents: ['epic', 'story'], fields: [], hidden: [] };
const TREE_DECISION = {
    custom: true, label: 'Decision', plural: 'Decisions', icon: 'gavel', parents: ['epic', 'project'], retired: false, fields: [], hidden: [],
    statuses: [
        { name: 'proposed', label: 'Proposed', category: 'active', role: 'start' },
        { name: 'discussing', label: 'Discussing', category: 'active', role: 'work' },
        { name: 'decided', label: 'Decided', category: 'finished', role: 'done' },
        { name: 'superseded', label: 'Superseded', category: 'finished' },
    ],
};
const tree = checkout('tree', {
    project: {
        collaborators: [],
        schema: { backlog: { question: TREE_QUESTION, decision: TREE_DECISION } },
        numbering: { backlog: { prefix: { question: 'Q', decision: 'DEC' } } },
        resolutions: { backlog: [{ name: 'answered', label: 'Answered' }, { name: 'obsolete', label: 'Obsolete' }] },
    },
    backlog: {
        'EPIC-0001.md': record({ id: 1, type: 'epic', title: '"Auth rewrite"', status: 'in-progress', phase: 'p1', due: '2026-12-01' }),
        'STORY-0002.md': record({ id: 2, type: 'story', title: '"Log in with SSO"', status: 'in-progress', parent: 1 }),
        'Q-0003.md': record({ id: 3, type: 'question', title: '"Which IdP first?"', status: 'open', parent: 2 }),
        'TASK-0004.md': record({ id: 4, type: 'task', title: '"Wire the client"', status: 'draft', parent: 2 }),
        'DEC-0005.md': record({ id: 5, type: 'decision', title: '"Session store"', status: 'discussing', parent: 1, phase: 'p2', due: '2026-10-01' }),
        'TASK-0006.md': record({ id: 6, type: 'task', title: '"Benchmark Redis"', status: 'draft', parent: 5 }),
        'Q-0007.md': record({ id: 7, type: 'question', title: '"Is Redis allowed?"', status: 'open', parent: 6 }),
    },
});

// STORY-0068: types of the project's own wherever a built-in type shows. A
// Question that asks who asked it (required), an Incident under its own
// prefix, and a retired Idea that still has a record — all with "lights" in
// their titles, so one search finds each.
const EVERY_QUESTION = { ...FLOW_QUESTION, color: '#7b61ff', parents: ['epic', 'story'],
    fields: [{ name: 'asked_by', label: 'Asked by', type: 'text', required: true, values: [] }] };
const everywhere = checkout('everywhere', {
    project: {
        collaborators: [],
        schema: { bugs: { incident: INCIDENT }, backlog: { question: EVERY_QUESTION, idea: IDEA } },
        numbering: { bugs: { prefix: { '*': 'BUG', incident: 'INC' } }, backlog: { prefix: { question: 'Q' } } },
        resolutions: { backlog: [{ name: 'answered', label: 'Answered' }, { name: 'obsolete', label: 'Obsolete' }] },
    },
    bugs: {
        'BUG-0001.md': record({ id: 1, title: '"Flickering lights"', status: 'open', type: 'bug' }),
        'INC-0002.md': record({ id: 2, title: '"The lights went out"', status: 'mitigated', type: 'incident' }),
    },
    backlog: {
        'EPIC-0001.md': record({ id: 1, type: 'epic', title: '"Better lights"', status: 'in-progress' }),
        'Q-0002.md': record({ id: 2, type: 'question', title: '"Which lights first?"', status: 'answering', parent: 1, asked_by: 'Dana' }),
        'IDEA-0003.md': record({ id: 3, type: 'idea', title: '"Brighter lights"', status: 'open', parent: 1 }),
    },
});

// STORY-0071: retype and convert across types of the project's own.
const RT_QUESTION = {
    custom: true, label: 'Question', plural: 'Questions', icon: 'help', parents: ['epic', 'story'], retired: false,
    fields: [{ name: 'asked_by', label: 'Asked by', type: 'text', required: false, values: [] }], hidden: [],
    statuses: [
        { name: 'open', label: 'Open', category: 'active', role: 'start' },
        { name: 'pondering', label: 'Pondering', category: 'active' },
        { name: 'answering', label: 'Answering', category: 'active', role: 'work' },
        { name: 'waiting-on-them', label: 'Waiting on them', category: 'waiting' },
        { name: 'answered', label: 'Answered', category: 'finished', role: 'done' },
        { name: 'dropped', label: 'Dropped', category: 'finished', role: 'dropped' },
    ],
};
const RT_INCIDENT = {
    custom: true, label: 'Incident', plural: 'Incidents', icon: 'emergency', parents: [], retired: false,
    fields: [{ name: 'asked_by', label: 'Asked by', type: 'text', required: false, values: [] }], hidden: [],
    statuses: [
        { name: 'open', label: 'Open', category: 'active', role: 'start' },
        { name: 'triage', label: 'Triage', category: 'active', role: 'work' },
        { name: 'mitigated', label: 'Mitigated', category: 'waiting' },
        { name: 'resolved', label: 'Resolved', category: 'finished', role: 'done' },
    ],
};
const retyping = checkout('retype', {
    project: {
        collaborators: [],
        schema: { bugs: { incident: RT_INCIDENT }, backlog: { question: RT_QUESTION } },
        numbering: { bugs: { prefix: { '*': 'BUG', incident: 'INC' } }, backlog: { prefix: { question: 'Q' } } },
    },
    bugs: {
        'BUG-0001.md': record({ id: 1, title: '"Being looked at"', status: 'investigation', type: 'bug' }),
        'INC-0002.md': record({ id: 2, title: '"Lights out"', status: 'triage', type: 'incident', asked_by: 'Ops' }),
        'BUG-0003.md': record({ id: 3, title: '"In testing"', status: 'testing', type: 'bug' }),
        'BUG-0004.md': record({ id: 4, title: '"Just a regression"', status: 'investigation', type: 'bug' }),
    },
    backlog: {
        'Q-0001.md': record({ id: 1, type: 'question', title: '"Which IdP first?"', status: 'answering', asked_by: 'Dana' }),
        'Q-0002.md': record({ id: 2, type: 'question', title: '"Is it worth it?"', status: 'pondering' }),
        'Q-0003.md': record({ id: 3, type: 'question', title: '"Can they host it?"', status: 'waiting-on-them', asked_by: 'Eve' }),
        'STORY-0004.md': record({ id: 4, type: 'story', title: '"A story being built"', status: 'in-progress' }),
        'Q-0005.md': record({ id: 5, type: 'question', title: '"Why so slow?"', status: 'answering', asked_by: 'Sam' }),
        'Q-0006.md': record({ id: 6, type: 'question', title: '"Still pondering"', status: 'pondering' }),
    },
});

// STORY-0073: built-in types made the project's own. Nothing configured yet:
// the saves in the tests do it, the way Settings › Record types does.
const builtin = checkout('builtin', {
    bugs: {
        'BUG-0001.md': record({ id: 1, title: '"Rotate the logs"', status: 'testing', type: 'task', reporter: 'norman' }),
        'BUG-0002.md': record({ id: 2, title: '"Renew the certificate"', status: 'investigation', type: 'task', reporter: 'norman' }),
        'BUG-0003.md': record({ id: 3, title: '"A bug in testing"', status: 'testing', type: 'bug' }),
        'BUG-0004.md': record({ id: 4, title: '"An old regression"', status: 'open', type: 'regression' }),
    },
    backlog: {
        'STORY-0001.md': record({ id: 1, type: 'story', title: '"In review"', status: 'review' }),
        'STORY-0002.md': record({ id: 2, type: 'story', title: '"A draft"', status: 'draft' }),
    },
});

// STORY-0072: an agent works records of types it has never seen, from the
// skills alone. A Question (prefix Q, a required field, every role), a Decision
// (no prefix of its own, so DECISION; no review, and a `done` that asks for no
// resolution), an Incident in the bug store (INC, no review) and a retired Idea.
const AG_QUESTION = {
    custom: true, label: 'Question', plural: 'Questions', icon: 'help', parents: ['epic', 'story'], retired: false,
    fields: [{ name: 'asked_by', label: 'Asked by', type: 'text', required: true, values: [] }], hidden: [],
    statuses: [
        { name: 'open', label: 'Open', category: 'active', role: 'start' },
        { name: 'answering', label: 'Answering', category: 'active', role: 'work' },
        { name: 'checking', label: 'Checking', category: 'active', role: 'review' },
        { name: 'answered', label: 'Answered', category: 'finished', role: 'done',
          resolutions: ['answered', 'obsolete', 'duplicate'], resolution: 'answered' },
        { name: 'dropped', label: 'Dropped', category: 'finished', role: 'dropped' },
    ],
};
const AG_DECISION = {
    custom: true, label: 'Decision', plural: 'Decisions', icon: 'gavel', parents: [], retired: false,
    fields: [], hidden: ['points'],
    statuses: [
        { name: 'proposed', label: 'Proposed', category: 'active', role: 'start' },
        { name: 'debating', label: 'Debating', category: 'active', role: 'work' },
        { name: 'agreed', label: 'Agreed', category: 'finished', role: 'done', resolutions: [] },
        { name: 'rejected', label: 'Rejected', category: 'finished', role: 'dropped' },
    ],
};
const AG_INCIDENT = {
    custom: true, label: 'Incident', plural: 'Incidents', icon: 'emergency', parents: [], retired: false,
    fields: [{ name: 'impact', label: 'Impact', type: 'choice', required: true, values: ['low', 'high'] }], hidden: [],
    statuses: [
        { name: 'open', label: 'Open', category: 'active', role: 'start' },
        { name: 'triage', label: 'Triage', category: 'active', role: 'work' },
        { name: 'mitigated', label: 'Mitigated', category: 'waiting' },
        { name: 'resolved', label: 'Resolved', category: 'finished', role: 'done',
          resolutions: ['fixed', 'wont-fix', 'duplicate'], resolution: 'fixed' },
    ],
};
const AG_IDEA = {
    custom: true, label: 'Idea', plural: 'Ideas', parents: [], retired: true, fields: [], hidden: [],
    statuses: [{ name: 'open', label: 'Open', category: 'active', role: 'start' },
               { name: 'done', label: 'Done', category: 'finished', role: 'done' }],
};
const agents = checkout('agents', {
    project: {
        collaborators: [{ name: 'norman', agent: 'norman_agent', added: '2026-12-01' }, { name: 'dana', agent: 'dana_agent', added: '2026-12-01' }],
        // And three built-in finished statuses whose list an override changed
        // without a default: the skills settle those from the file too.
        schema: { bugs: { incident: AG_INCIDENT, bug: { overrides: { closed: { resolutions: ['not-a-bug', 'duplicate'] } } } },
                  // A name longer than a prefix may be: it files cut to twelve.
                  backlog: { question: AG_QUESTION, decision: AG_DECISION, idea: AG_IDEA,
                             architecture_decision: { ...AG_DECISION, label: 'Architecture decision', plural: 'Architecture decisions' },
                             story: { overrides: { dropped: { resolutions: ['duplicate', 'obsolete'] } } },
                             task: { overrides: { done: { resolutions: '*' } } } } },
        numbering: { bugs: { prefix: { '*': 'BUG', incident: 'INC' } }, backlog: { prefix: { question: 'Q' } } },
        resolutions: { backlog: [{ name: 'answered', label: 'Answered' }, { name: 'obsolete', label: 'Obsolete' }] },
    },
    bugs: {
        'BUG-0001.md': record({ id: 1, title: '"Flickering lights"', status: 'open', type: 'bug' }),
    },
    backlog: {
        'EPIC-0001.md': record({ id: 1, type: 'epic', title: '"Single sign-on"', status: 'in-progress' }),
        'STORY-0002.md': record({ id: 2, type: 'story', title: '"Log in with the IdP"', status: 'refined', parent: 1 }),
        'IDEA-0003.md': record({ id: 3, type: 'idea', title: '"Passkeys"', status: 'open' }),
    },
});

// A custom bug type's files with NO `type:` line, as an agent or a hand may
// write them: every bug endpoint must read them as the type their prefix says,
// the way Bug.Parse does, never as a built-in bug.
const UT_INCIDENT = {
    custom: true, label: 'Incident', plural: 'Incidents', icon: 'emergency', parents: [], retired: false,
    fields: [{ name: 'impact', label: 'Impact', type: 'text', required: false, values: [] }], hidden: [],
    statuses: [
        { name: 'open', label: 'Open', category: 'active', role: 'start' },
        { name: 'fixing', label: 'Fixing', category: 'active', role: 'work' },
        { name: 'resolved', label: 'Resolved', category: 'finished', role: 'done', resolutions: ['fixed', 'duplicate'] },
    ],
};
const untyped = checkout('untyped', {
    project: {
        collaborators: [], schema: { bugs: { incident: UT_INCIDENT } },
        numbering: { bugs: { prefix: { '*': 'BUG', incident: 'INC' } } },
    },
    bugs: {
        'BUG-0002.md': record({ id: 2, title: '"The original outage"', status: 'open', type: 'bug' }),
        'INC-0007.md': record({ id: 7, title: '"Resolved, no type line"', status: 'resolved', resolution: 'fixed' }),
        'INC-0008.md': record({ id: 8, title: '"Open, no type line"', status: 'open' }),
        'INC-0009.md': record({ id: 9, title: '"Same outage, no type line"', status: 'fixing' }),
    },
});

// Hand edits a read must never lose by: a bug `closed` whose only resolution
// is a typo, a catalogue entry that is no name, and a prefix map that still
// names a bug type somebody took out of the schema by hand (INC-0042 is its).
const handedits = checkout('handedits', {
    project: {
        collaborators: [],
        schema: { bugs: { bug: { overrides: { closed: { resolutions: ["Won't fix"] } } } } },
        resolutions: { bugs: [{ name: 'Won t', label: 'Won t' }] },
        numbering: { bugs: { prefix: { '*': 'BUG', incident: 'INC' } } },
    },
    bugs: {
        'BUG-0001.md': record({ id: 1, title: '"A bug"', status: 'open', type: 'bug' }),
        'INC-0042.md': record({ id: 42, title: '"An incident, before its type went"', status: 'closed', type: 'bug' }),
    },
    backlog: { 'STORY-0001.md': record({ id: 1, type: 'story', title: '"A story"', status: 'draft' }) },
});

// STORY-0073: a status both bug and chore took off, that a bug still stands in.
const gone = checkout('gone', {
    project: {
        collaborators: [],
        schema: { bugs: { bug: { overrides: { testing: { removed: true } } }, task: { overrides: { testing: { removed: true } } } } },
    },
    bugs: { 'BUG-0004.md': record({ id: 4, title: '"Arrived in testing by a pull"', status: 'testing', type: 'bug' }) },
});

// STORY-0074: an unconfigured project whose workflow Settings › Workflow saves
// after "Make a copy for this action only".
const wfpage = checkout('wfpage', {
    bugs: {
        'BUG-0001.md': record({ id: 1, title: '"A bug"', status: 'testing', type: 'bug' }),
        'BUG-0002.md': record({ id: 2, title: '"A chore"', status: 'testing', type: 'task' }),
    },
});

// STORY-0077: a flow converts a Question into a Decision, a bug into a story.
// The Question's `answered` ends only as answered or obsolete; a Decision has
// no dropped status and a `decided` that asks for no resolution.
const CV_QUESTION = {
    custom: true, label: 'Question', plural: 'Questions', icon: 'help', parents: ['epic', 'story'], retired: false, fields: [], hidden: [],
    statuses: [
        { name: 'open', label: 'Open', category: 'active', role: 'start' },
        { name: 'answering', label: 'Answering', category: 'active', role: 'work' },
        { name: 'answered', label: 'Answered', category: 'finished', role: 'done', resolutions: ['answered', 'obsolete'], resolution: 'answered' },
        { name: 'dropped', label: 'Dropped', category: 'finished', role: 'dropped' },
    ],
};
const CV_DECISION = {
    custom: true, label: 'Decision', plural: 'Decisions', icon: 'gavel', parents: ['epic'], retired: false, fields: [], hidden: [],
    statuses: [
        { name: 'proposed', label: 'Proposed', category: 'active', role: 'start' },
        { name: 'decided', label: 'Decided', category: 'finished', role: 'done', resolutions: [] },
    ],
};
const converting = checkout('converting', {
    project: {
        collaborators: [],
        schema: { backlog: { question: CV_QUESTION, decision: CV_DECISION } },
        resolutions: { backlog: [{ name: 'answered', label: 'Answered' }, { name: 'obsolete', label: 'Obsolete' }] },
        numbering: { backlog: { prefix: { question: 'Q', decision: 'DEC' } } },
    },
    bugs: {
        'BUG-0001.md': `${record({ id: 1, title: '"Export as PDF"', status: 'investigation', type: 'bug', severity: 'high', assignee: 'alice' },
            'It is a feature.')}\n## Comments\n\n### 2026-12-01T10:00Z · bob\n\nThis is feature work.\n`,
    },
    backlog: {
        'EPIC-0001.md': record({ id: 1, type: 'epic', title: '"Identity"', status: 'in-progress' }),
        'Q-0002.md': record({ id: 2, type: 'question', title: '"Which IdP first?"', status: 'answering', parent: 1, assignee: 'alice' }),
        'Q-0003.md': record({ id: 3, type: 'question', title: '"Do we need SAML?"', status: 'open', parent: 1 }),
        'Q-0004.md': record({ id: 4, type: 'question', title: '"Keep the old login?"', status: 'open' }),
        'Q-0005.md': record({ id: 5, type: 'question', title: '"Who owns the IdP?"', status: 'open' }),
        'Q-0006.md': record({ id: 6, type: 'question', title: '"A question with a child"', status: 'open' }),
        'STORY-0007.md': record({ id: 7, type: 'story', title: '"Under the question"', status: 'draft', parent: 6 }),
        'Q-0008.md': record({ id: 8, type: 'question', title: '"Okta or Entra?"', status: 'answering' }),
        'Q-0009.md': record({ id: 9, type: 'question', title: '"Left to the step"', status: 'open' }),
        'Q-0010.md': record({ id: 10, type: 'question', title: '"Cannot be written"', status: 'open' }),
        'Q-0011.md': record({ id: 11, type: 'question', title: '"Answered already"', status: 'answered', resolution: 'answered' }),
        'Q-0012.md': record({ id: 12, type: 'question', title: '"Retyped and converted"', status: 'open' }),
        'Q-0013.md': record({ id: 13, type: 'question', title: '"Converted twice"', status: 'open' }),
        'Q-0014.md': record({ id: 14, type: 'question', title: '"Reopened by Convert"', status: 'answered', resolution: 'obsolete' }),
        'Q-0015.md': record({ id: 15, type: 'question', title: '"Read-only"', status: 'open' }),
        'Q-0016.md': record({ id: 16, type: 'question', title: '"The old Convert"', status: 'open' }),
        'Q-0017.md': record({ id: 17, type: 'question', title: '"Retyped, read-only"', status: 'open' }),
        'Q-0018.md': record({ id: 18, type: 'question', title: '"Deleted, read-only"', status: 'open' }),
        'Q-0019.md': record({ id: 19, type: 'question', title: '"Converted at once, twice"', status: 'open' }),
    },
});

// The tracker of the same server: its own project.json, beside its tickets,
// with a Decision of its own (STORY-0072: the schema read in tracker mode).
const trackerBase = join(TMP, 'tracker');
mkdirSync(join(trackerBase, 'tickets'), { recursive: true });
mkdirSync(join(trackerBase, 'config'), { recursive: true });
writeFileSync(join(trackerBase, 'config', 'project.json'), JSON.stringify({
    collaborators: [{ name: 'priya', agent: '', added: '2026-12-01' }],
    schema: { backlog: { decision: { ...AG_DECISION, parents: ['project'] } } },
}, null, 2) + '\n');
writeFileSync(join(trackerBase, 'tickets', 'PROJ-0001.md'),
    record({ id: 1, type: 'project', title: '"Vendor migration"', status: 'in-progress' }));

const toml = join(TMP, 'projects.toml');
writeFileSync(toml, [
    '[user]', "name = 'alice'", '',
    '[tracker]', `path = '${trackerBase}'`, '',
    '[projects.plain]', `bugs = '${join(plain, 'bugs')}'`, `backlog = '${join(plain, 'backlog')}'`, '',
    '[projects.configured]', `bugs = '${join(configured, 'bugs')}'`, `backlog = '${join(configured, 'backlog')}'`, '',
    '[projects.wordlist]', `bugs = '${join(wordlist, 'bugs')}'`, `backlog = '${join(wordlist, 'backlog')}'`, '',
    '[projects.reslist]', `bugs = '${join(reslist, 'bugs')}'`, `backlog = '${join(reslist, 'backlog')}'`, '',
    '[projects.roles]', `bugs = '${join(roles, 'bugs')}'`, `backlog = '${join(roles, 'backlog')}'`, '',
    '[projects.badroles]', `bugs = '${join(badroles, 'bugs')}'`, `backlog = '${join(badroles, 'backlog')}'`, '',
    '[projects.ends]', `bugs = '${join(ends, 'bugs')}'`, `backlog = '${join(ends, 'backlog')}'`, '',
    '[projects.wordschema]', `bugs = '${join(wordschema, 'bugs')}'`, `backlog = '${join(wordschema, 'backlog')}'`, '',
    '[projects.badends]', `bugs = '${join(badends, 'bugs')}'`, `backlog = '${join(badends, 'backlog')}'`, '',
    '[projects.custom]', `bugs = '${join(custom, 'bugs')}'`, `backlog = '${join(custom, 'backlog')}'`, '',
    '[projects.flows]', `bugs = '${join(flows, 'bugs')}'`, `backlog = '${join(flows, 'backlog')}'`, '',
    '[projects.tree]', `bugs = '${join(tree, 'bugs')}'`, `backlog = '${join(tree, 'backlog')}'`, '',
    '[projects.everywhere]', `bugs = '${join(everywhere, 'bugs')}'`, `backlog = '${join(everywhere, 'backlog')}'`, '',
    '[projects.retype]', `bugs = '${join(retyping, 'bugs')}'`, `backlog = '${join(retyping, 'backlog')}'`, '',
    '[projects.builtin]', `bugs = '${join(builtin, 'bugs')}'`, `backlog = '${join(builtin, 'backlog')}'`, '',
    '[projects.agents]', `bugs = '${join(agents, 'bugs')}'`, `backlog = '${join(agents, 'backlog')}'`, '',
    '[projects.untyped]', `bugs = '${join(untyped, 'bugs')}'`, `backlog = '${join(untyped, 'backlog')}'`, '',
    '[projects.handedits]', `bugs = '${join(handedits, 'bugs')}'`, `backlog = '${join(handedits, 'backlog')}'`, '',
    '[projects.gone]', `bugs = '${join(gone, 'bugs')}'`, `backlog = '${join(gone, 'backlog')}'`, '',
    '[projects.wfpage]', `bugs = '${join(wfpage, 'bugs')}'`, `backlog = '${join(wfpage, 'backlog')}'`, '',
    '[projects.converting]', `bugs = '${join(converting, 'bugs')}'`, `backlog = '${join(converting, 'backlog')}'`, '',
].join('\n'));

const freePort = () => new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

console.log('building the server …');
const artifacts = join(TMP, 'artifacts');
const build = spawnSync('dotnet', ['build', join(ROOT, 'server'), '-c', 'Release', '--nologo', '-v', 'q', '--artifacts-path', artifacts],
    { encoding: 'utf8' });
if (build.status !== 0) { console.error(build.stdout, build.stderr); process.exit(1); }
const dll = join(artifacts, 'bin', 'BugDesk.Server', 'release', 'BugDesk.Server.dll');

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = spawn('dotnet', [dll], {
    cwd: TMP,
    env: { ...process.env, BUGDESK_PROJECTS: toml, BUGDESK_STATE: join(TMP, 'state'),
           ASPNETCORE_URLS: base, BUGDESK_TRACKER_HOME: join(TMP, 'trackers') },
    stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
server.stdout.on('data', (d) => { log += d; });
server.stderr.on('data', (d) => { log += d; });

async function up() {
    for (let i = 0; i < 150; i++) {
        try { if ((await fetch(`${base}/api/projects`)).ok) return; } catch { /* not yet */ }
        await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`the server did not answer:\n${log}`);
}

const get = async (p) => (await fetch(base + p)).json();
const post = async (p, body) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
};
const names = (list) => list.map((x) => x.name);
const typeOf = (table, store, name) => table.recordTypes[store].find((x) => x.name === name);

try {
    await up();
    const P = '/p/plain/api';
    const C = '/p/configured/api';

    /* ── an unconfigured project: exactly the built-ins ──────────────── */

    const plainTable = await get(`${P}/project/schema`);

    await t('GET /api/project/schema answers the table, the catalogue, the schema and the warnings', () => {
        assert.equal(plainTable.ok, true);
        for (const k of ['recordTypes', 'resolutions', 'schema', 'warnings']) assert.ok(k in plainTable, `no ${k}`);
        assert.deepEqual(plainTable.warnings, []);
    });

    await t('the built-in types, in the order the tests pin, with their labels, prefixes and icons', () => {
        const pick = (x) => [x.name, x.label, x.plural, x.prefix, x.icon, x.custom, x.retired];
        assert.deepEqual(plainTable.recordTypes.bugs.map(pick), [
            ['bug', 'Bug', 'Bugs', 'BUG', 'bug_report', false, false],
            ['regression', 'Regression', 'Regressions', 'BUG', 'history', false, false],
            ['task', 'Chore', 'Chores', 'BUG', 'build', false, false],
        ]);
        assert.deepEqual(plainTable.recordTypes.backlog.map(pick), [
            ['project', 'Project', 'Projects', 'PROJ', 'folder_special', false, false],
            ['epic', 'Epic', 'Epics', 'EPIC', 'workspaces', false, false],
            ['story', 'Story', 'Stories', 'STORY', 'article', false, false],
            ['task', 'Task', 'Tasks', 'TASK', 'check_box_outline_blank', false, false],
        ]);
    });

    await t('each type has its ladder and allowed parents', () => {
        const backlog = Object.fromEntries(plainTable.recordTypes.backlog.map((x) => [x.name, [x.ladder, x.parents]]));
        assert.deepEqual(backlog, {
            project: [['draft', 'in-progress', 'done'], []],
            epic: [['draft', 'refined', 'in-progress', 'done'], ['project']],
            story: [['draft', 'refined', 'in-progress', 'review', 'done'], ['epic', 'project']],
            task: [['draft', 'in-progress', 'done'], ['story', 'epic', 'project']],
        });
        for (const x of plainTable.recordTypes.bugs) assert.deepEqual(x.ladder, ['open', 'investigation', 'testing', 'closed']);
    });

    await t('built-in statuses carry the roles and resolutions of the contract table', () => {
        const row = (s) => [s.name, s.category, s.role, s.resolutions === undefined ? 'all' : s.resolutions, s.resolution ?? ''];
        assert.deepEqual(typeOf(plainTable, 'bugs', 'bug').statuses.map(row), [
            ['open', 'active', 'start', 'all', ''],
            ['investigation', 'active', 'work', 'all', ''],
            ['testing', 'active', 'review', 'all', ''],
            ['closed', 'finished', 'done', 'all', 'fixed'],
        ]);
        assert.deepEqual(typeOf(plainTable, 'backlog', 'story').statuses.map(row), [
            ['draft', 'active', 'start', 'all', ''],
            ['refined', 'active', 'ready', 'all', ''],
            ['in-progress', 'active', 'work', 'all', ''],
            ['review', 'active', 'review', 'all', ''],
            ['done', 'finished', 'done', [], ''],
            ['dropped', 'finished', 'dropped', 'all', 'wont-fix'],
        ]);
        // A ladder without `refined` and `review` has neither status; dropped is always there.
        assert.deepEqual(names(typeOf(plainTable, 'backlog', 'task').statuses), ['draft', 'in-progress', 'done', 'dropped']);
    });

    await t('each store\'s catalogue is the six built-in resolutions', () => {
        const six = ['fixed', 'wont-fix', 'cannot-reproduce', 'not-a-bug', 'works-as-designed', 'duplicate'];
        assert.deepEqual(names(plainTable.resolutions.bugs), six);
        assert.deepEqual(names(plainTable.resolutions.backlog), six);
        assert.ok(plainTable.resolutions.bugs.every((r) => r.builtin === true));
        assert.equal(plainTable.resolutions.bugs.find((r) => r.name === 'wont-fix').label, 'Won\'t fix');
    });

    await t('the UI\'s seed is the server\'s table, field for field', async () => {
        // ui/js/ticketdesk/schema.js keeps the one UI copy of the seed, for a page
        // (or a test) with no table from a bridge. It must say what the bridge says.
        const schema = await import(pathToFileURL(join(ROOT, 'ui', 'js', 'ticketdesk', 'schema.js')).href);
        const statusKeys = (s) => JSON.stringify({ name: s.name, label: s.label, category: s.category, role: s.role,
            resolutions: s.resolutions, resolution: s.resolution || undefined });
        const shape = (x) => ({ name: x.name, label: x.label, plural: x.plural, icon: x.icon, prefix: x.prefix,
            parents: x.parents, ladder: x.ladder, statuses: x.statuses.map(statusKeys) });
        for (const store of ['bugs', 'backlog']) {
            assert.deepEqual(schema.recordTypes(store).map(shape), plainTable.recordTypes[store].map(shape), store);
            assert.deepEqual(schema.resolutionCatalogue(store).map((r) => [r.name, r.label]),
                plainTable.resolutions[store].map((r) => [r.name, r.label]), `${store} resolutions`);
        }
    });

    await t('/api/config sends the same table inside `schema`, beside every key it had', async () => {
        const cfg = await get(`${P}/config`);
        for (const k of ['types', 'warnings', 'hideable', 'builtinStatuses', 'fieldTypes', 'categories']) {
            assert.ok(k in cfg.schema, `schema.${k} is gone`);
        }
        assert.deepEqual(cfg.schema.recordTypes, plainTable.recordTypes);
        assert.deepEqual(cfg.schema.resolutions, plainTable.resolutions);
        assert.deepEqual(cfg.schema.builtinStatuses.backlog.map((s) => s.name),
            ['draft', 'refined', 'in-progress', 'review', 'done', 'dropped']);
    });

    await t('/api/backlog/meta still sends the built-in ladders, statuses, types and prefixes', async () => {
        const meta = await get(`${P}/backlog/meta`);
        assert.deepEqual(meta.types, ['project', 'epic', 'story', 'task']);
        assert.deepEqual(meta.prefixes, { project: 'PROJ', epic: 'EPIC', story: 'STORY', task: 'TASK' });
        assert.deepEqual(meta.statuses, ['draft', 'refined', 'in-progress', 'review', 'done', 'dropped']);
        assert.deepEqual(meta.ladders.epic, ['draft', 'refined', 'in-progress', 'done']);
    });

    /* ── records: what a file says it is ─────────────────────────────── */

    await t('a known type reads with its own ladder and stage', async () => {
        const { item } = await get(`${P}/backlog/2`);
        assert.equal(item.type, 'story');
        assert.deepEqual(item.ladder, ['draft', 'refined', 'in-progress', 'review', 'done']);
        assert.equal(item.stage, 3);
    });

    await t('an unknown type line under a known prefix reads as the prefix says, as before', async () => {
        const { item } = await get(`${P}/backlog/3`);
        assert.equal(item.type, 'story');
        assert.equal(item.stage, 3);
        const { items } = await get(`${P}/backlog`);
        assert.equal(items.find((i) => i.id === 3).typeOrder, 2, 'sorted with the stories');
    });

    await t('an unknown type in a file still reads, walking the story ladder', async () => {
        const { item } = await get(`${P}/backlog/6`);
        assert.equal(item.type, 'widget');
        assert.deepEqual(item.ladder, ['draft', 'refined', 'in-progress', 'review', 'done']);
        assert.equal(item.stage, 3);
        const { items } = await get(`${P}/backlog`);
        assert.ok(items.some((i) => i.id === 6 && i.type === 'widget'), 'listed');
        // ... and its statuses are the story's: review is legal, a made-up one is not.
        assert.equal((await post(`${P}/backlog/6`, { status: 'in-progress' })).status, 200);
        const bad = await post(`${P}/backlog/6`, { status: 'nowhere' });
        assert.equal(bad.status, 400);
        assert.match(bad.body.error, /draft → refined → in-progress → review → done/);
    });

    await t('an unknown bug type still reads, at its stage on the bug ladder', async () => {
        const { bugs } = await get(`${P}/bugs`);
        const b = bugs.find((x) => x.id === 2);
        assert.equal(b.type, 'gizmo');
        assert.equal(b.stage, 2);
        assert.equal(bugs.find((x) => x.id === 1).stage, 1);
    });

    await t('the `type:` line decides the type; the prefix only when there is none', async () => {
        assert.equal((await get(`${P}/backlog/4`)).item.type, 'task', 'STORY-0004 says type: task');
        assert.equal((await get(`${P}/backlog/5`)).item.type, 'epic', 'EPIC-0005 has no type line');
    });

    await t('the tree still sorts projects, epics, stories, tasks, then anything else with the last', async () => {
        const { items } = await get(`${P}/backlog`);
        const order = Object.fromEntries(items.map((i) => [i.id, i.typeOrder]));
        assert.equal(order[1], 1, 'epic');
        assert.equal(order[2], 2, 'story');
        assert.equal(order[4], 3, 'task');
        assert.equal(order[3], 2, 'a typo under STORY- sorts as a story');
        assert.equal(order[6], 3, 'an unknown type sorts with the last');
    });

    await t('retyping a file back to its own prefix\'s type keeps the file', async () => {
        // STORY-0004.md says `type: task`. Setting it to story must rewrite the
        // line in place, not "rename" the file onto itself and delete it.
        const file = join(plain, 'backlog', 'STORY-0004.md');
        const r = await post(`${P}/backlog/4`, { type: 'story' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.ok(existsSync(file), 'the record is still on disk');
        assert.match(readFileSync(file, 'utf8'), /^type: story$/m);
        assert.ok(!existsSync(join(plain, 'backlog', 'TASK-0004.md')));
        const { item } = await get(`${P}/backlog/4`);
        assert.equal(item.type, 'story');
        assert.equal(item.title, 'Says task');
    });

    await t('retyping a file to what it already reads as still moves it to its prefix', async () => {
        // STORY-0004.md now says story; hand-edit it to say task again, then
        // retype it to task: the file is renamed to TASK-, and kept.
        const file = join(plain, 'backlog', 'STORY-0004.md');
        writeFileSync(file, readFileSync(file, 'utf8').replace(/^type: story$/m, 'type: task'));
        assert.equal((await get(`${P}/backlog/4`)).item.type, 'task');
        const r = await post(`${P}/backlog/4`, { type: 'task' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.ok(!existsSync(file), 'the old name is gone');
        assert.ok(existsSync(join(plain, 'backlog', 'TASK-0004.md')), 'renamed to its prefix');
        assert.equal((await get(`${P}/backlog/4`)).item.type, 'task');
    });

    await t('creating takes any type of the table and refuses one it lacks, naming them', async () => {
        const ok = await post(`${P}/backlog`, { title: 'A project of its own', type: 'project' });
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
        const bad = await post(`${P}/backlog`, { title: 'Not a type here', type: 'widget' });
        assert.equal(bad.status, 400);
        assert.equal(bad.body.error, 'type must be one of project, epic, story, task');
    });

    await t('a retype still clamps down the new ladder and renames the file', async () => {
        const made = await post(`${P}/backlog`, { title: 'A story in review', type: 'story', status: 'review' });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        const id = made.body.item?.id ?? made.body.id;
        const r = await post(`${P}/backlog/${id}`, { type: 'task' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const { item } = await get(`${P}/backlog/${id}`);
        assert.equal(item.type, 'task');
        assert.equal(item.status, 'in-progress');
    });

    await t('a workflow is checked against the table: a type it lacks is refused, a chore is called one', async () => {
        const unknown = await post(`${P}/project/workflow`, { workflow: { types: { backlog: { widget: [] } } } });
        assert.equal(unknown.status, 400);
        assert.match(JSON.stringify(unknown.body), /unknown backlog type 'widget'/);
        const chore = await post(`${P}/project/workflow`, { workflow: { types: { bugs: { task: [{ id: 'x', label: '' }] } } } });
        assert.equal(chore.status, 400);
        assert.match(JSON.stringify(chore.body), /an action of a chore needs a name/);
    });

    /* ── a configured project: the seed, overlaid ────────────────────── */

    const confTable = await get(`${C}/project/schema`);

    await t('a project\'s custom statuses join its built-in types where `after` puts them, off the ladder', () => {
        const story = typeOf(confTable, 'backlog', 'story');
        assert.deepEqual(names(story.statuses),
            ['draft', 'refined', 'parked', 'in-progress', 'review', 'done', 'dropped', 'shelved']);
        assert.deepEqual(story.ladder, ['draft', 'refined', 'in-progress', 'review', 'done']);
        const parked = story.statuses.find((s) => s.name === 'parked');
        assert.deepEqual([parked.category, parked.role, parked.custom, parked.after], ['waiting', '', true, 'refined']);
        // A custom finished status asks from the whole catalogue, defaulting as its store does.
        const shelved = story.statuses.find((s) => s.name === 'shelved');
        assert.equal(shelved.resolutions, undefined);
        assert.equal(shelved.resolution, 'wont-fix');
        assert.deepEqual(names(typeOf(confTable, 'bugs', 'bug').statuses), ['open', 'investigation', 'blocked', 'testing', 'closed']);
        assert.deepEqual(names(typeOf(confTable, 'bugs', 'regression').statuses), ['open', 'investigation', 'testing', 'closed']);
    });

    await t('a type\'s prefix is the one the project\'s numbering gives it', () => {
        assert.equal(typeOf(confTable, 'backlog', 'story').prefix, 'US');
        assert.equal(typeOf(confTable, 'backlog', 'epic').prefix, 'EPIC');
    });

    await t('the project\'s own resolutions follow the six built-in ones', () => {
        assert.deepEqual(names(confTable.resolutions.backlog).slice(6), ['answered']);
        assert.equal(confTable.resolutions.backlog[6].builtin, false);
        assert.deepEqual(names(confTable.resolutions.bugs).length, 6);
    });

    await t('a record under the project\'s own prefix reads, with or without a type line', async () => {
        const one = (await get(`${C}/backlog/1`)).item;
        assert.deepEqual([one.type, one.status, one.stage], ['story', 'parked', -1]);
        assert.equal((await get(`${C}/backlog/2`)).item.type, 'story', 'US-0002 has no type line');
    });

    await t('a custom status is legal for its type only', async () => {
        assert.equal((await post(`${C}/backlog`, { title: 'Parked from the start', type: 'story', status: 'parked' })).status, 200);
        const bad = await post(`${C}/backlog`, { title: 'An epic cannot park', type: 'epic', status: 'parked' });
        assert.equal(bad.status, 400);
        assert.match(bad.body.error, /epic cannot be 'parked'/);
    });

    await t('the table follows a schema save at once', async () => {
        const saved = await post(`${C}/project/schema`, { schema: {
            bugs: {},
            backlog: { story: { statuses: [
                { name: 'parked', label: 'Parked', category: 'waiting', after: 'refined' },
                { name: 'shelved', label: 'Shelved', category: 'finished' },
                { name: 'blocked', label: 'Blocked', category: 'waiting', after: 'in-progress' },
            ] } },
        } });
        assert.equal(saved.status, 200, JSON.stringify(saved.body));
        // The save answers with the new table, and so does the next read.
        const answered = saved.body.schema.recordTypes.backlog.find((x) => x.name === 'story');
        assert.ok(names(answered.statuses).includes('blocked'), 'in the save\'s answer');
        const again = typeOf(await get(`${C}/project/schema`), 'backlog', 'story');
        assert.deepEqual(names(again.statuses),
            ['draft', 'refined', 'parked', 'in-progress', 'blocked', 'review', 'done', 'dropped', 'shelved']);
        assert.deepEqual(names(typeOf(await get(`${C}/project/schema`), 'bugs', 'bug').statuses),
            ['open', 'investigation', 'testing', 'closed']);
    });

    await t('the table follows a numbering save at once', async () => {
        const r = await post(`${C}/project/numbering`, { numbering: { backlog: { prefix: { story: 'UST' } } } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(typeOf(await get(`${C}/project/schema`), 'backlog', 'story').prefix, 'UST');
        assert.equal((await get(`${C}/backlog/meta`)).prefixes.story, 'UST');
        // Records filed under the earlier prefix still read as what they are.
        assert.equal((await get(`${C}/backlog/2`)).item.type, 'story');
    });

    /* ── a malformed `resolutions` costs a warning, never a page ─────── */

    await t('a resolutions list of bare words skips them with a warning, and every page still answers', async () => {
        const W = '/p/wordlist/api';
        const r = await fetch(`${base}${W}/project/schema`);
        assert.equal(r.status, 200, log.slice(-2000));
        const table = await r.json();
        assert.deepEqual(names(table.resolutions.backlog).slice(6), ['parked-for-good'], 'the good entry is kept');
        assert.ok(table.warnings.some((w) => /resolutions\.backlog: an entry is not/.test(w)), JSON.stringify(table.warnings));
        for (const p of ['/config', '/backlog', '/backlog/meta', '/backlog/1']) {
            assert.equal((await fetch(`${base}${W}${p}`)).status, 200, `${p} answers`);
        }
    });

    await t('a schema of bare words where objects belong skips them with a warning, and every page still answers', async () => {
        const W = '/p/wordschema/api';
        const r = await fetch(`${base}${W}/project/schema`);
        assert.equal(r.status, 200, log.slice(-2000));
        const table = await r.json();
        assert.ok(table.warnings.some((w) => /a status must be an object/.test(w)), JSON.stringify(table.warnings));
        assert.ok(table.warnings.some((w) => /a field must be an object/.test(w)), JSON.stringify(table.warnings));
        for (const p of ['/config', '/backlog', '/backlog/meta', '/backlog/1', '/bugs']) {
            assert.equal((await fetch(`${base}${W}${p}`)).status, 200, `${p} answers`);
        }
    });

    await t('a resolutions list where an object belongs falls back to the built-ins with a warning', async () => {
        const R = '/p/reslist/api';
        const r = await fetch(`${base}${R}/project/schema`);
        assert.equal(r.status, 200, log.slice(-2000));
        const table = await r.json();
        assert.equal(table.resolutions.backlog.length, 6);
        assert.equal(table.resolutions.bugs.length, 6);
        assert.ok(table.warnings.some((w) => /resolutions is not an object/.test(w)), JSON.stringify(table.warnings));
        for (const p of ['/config', '/backlog', '/bugs', '/backlog/1']) {
            assert.equal((await fetch(`${base}${R}${p}`)).status, 200, `${p} answers`);
        }
    });

    /* ── STORY-0066: statuses carry a role ───────────────────────────── */

    const roleOf = (type, name) => type.statuses.find((s) => s.name === name)?.role;

    await t('an unconfigured project starts new records where it always did: draft, open', async () => {
        const item = await post(`${P}/backlog`, { title: 'Where does a story start?', type: 'story' });
        assert.equal(item.status, 200, JSON.stringify(item.body));
        assert.equal(item.body.item.status, 'draft');
        const task = await post(`${P}/backlog`, { title: 'And a task?', type: 'task' });
        assert.equal(task.body.item.status, 'draft');
        const bug = await post(`${P}/bugs`, { title: 'Where does a chore start?', type: 'task' });
        assert.equal(bug.status, 200, JSON.stringify(bug.body));
        assert.equal(bug.body.bug.status, 'open');
    });

    await t('an unconfigured project still closes a duplicate bug and drops a duplicate item', async () => {
        const bug = (await post(`${P}/bugs`, { title: 'A duplicate bug' })).body.bug;
        const d = await post(`${P}/bugs/${bug.id}/duplicate-of`, { target: '1' });
        assert.equal(d.status, 200, JSON.stringify(d.body));
        const { bugs } = await get(`${P}/bugs`);
        assert.deepEqual(['status', 'resolution'].map((k) => bugs.find((b) => b.id === bug.id)[k]), ['closed', 'duplicate']);
        const item = (await post(`${P}/backlog`, { title: 'A duplicate story', type: 'story' })).body.item;
        assert.equal((await post(`${P}/backlog/${item.id}/duplicate-of`, { target: 'STORY-0002' })).status, 200);
        assert.equal((await get(`${P}/backlog/${item.id}`)).item.status, 'dropped');
    });

    const R = '/p/roles/api';
    const roleTable = await get(`${R}/project/schema`);

    await t('a status takes a role, and an override takes one from a built-in status', () => {
        assert.deepEqual(roleTable.warnings, []);
        const story = typeOf(roleTable, 'backlog', 'story');
        assert.deepEqual([roleOf(story, 'triage'), roleOf(story, 'draft'), roleOf(story, 'scrapped'), roleOf(story, 'dropped')],
            ['start', '', 'dropped', '']);
        assert.equal(roleOf(story, 'in-progress'), 'work', 'the other built-in roles stay');
        const chore = typeOf(roleTable, 'bugs', 'task');
        assert.deepEqual([roleOf(chore, 'new'), roleOf(chore, 'open')], ['start', '']);
        assert.equal(roleOf(typeOf(roleTable, 'bugs', 'bug'), 'open'), 'start', 'only the chore was changed');
        // The schema reads back as it was written: roles and overrides included.
        assert.deepEqual(roleTable.schema.backlog.story.overrides, { draft: { role: '' }, dropped: { role: '' } });
        assert.equal(roleTable.schema.backlog.story.statuses[0].role, 'start');
        assert.equal('role' in roleTable.schema.backlog.task.statuses[0], false, 'no role, no key');
    });

    await t('a new record starts in its type\'s start status', async () => {
        const story = await post(`${R}/backlog`, { title: 'Starts in triage', type: 'story' });
        assert.equal(story.status, 200, JSON.stringify(story.body));
        assert.equal(story.body.item.status, 'triage');
        assert.equal((await post(`${R}/backlog`, { title: 'An epic', type: 'epic' })).body.item.status, 'draft');
        const chore = await post(`${R}/bugs`, { title: 'Starts new', type: 'task' });
        assert.equal(chore.body.bug.status, 'new');
        assert.match(readFileSync(join(roles, 'bugs', `BUG-${String(chore.body.bug.id).padStart(4, '0')}.md`), 'utf8'), /^status: new$/m);
        assert.equal((await post(`${R}/bugs`, { title: 'Starts open', type: 'bug' })).body.bug.status, 'open');
        // Naming a status still wins.
        assert.equal((await post(`${R}/backlog`, { title: 'Straight to refined', type: 'story', status: 'refined' })).body.item.status, 'refined');
    });

    await t('a duplicate is put down in its type\'s dropped status, else its done one', async () => {
        const story = (await post(`${R}/backlog`, { title: 'A duplicate story', type: 'story' })).body.item;
        assert.equal((await post(`${R}/backlog/${story.id}/duplicate-of`, { target: 'STORY-0001' })).status, 200);
        const reread = (await get(`${R}/backlog/${story.id}`)).item;
        assert.deepEqual([reread.status, reread.resolution], ['scrapped', 'duplicate']);
        const chore = (await post(`${R}/bugs`, { title: 'A duplicate chore', type: 'task' })).body.bug;
        assert.equal((await post(`${R}/bugs/${chore.id}/duplicate-of`, { target: '1' })).status, 200);
        const bug = (await post(`${R}/bugs`, { title: 'A duplicate bug', type: 'bug' })).body.bug;
        assert.equal((await post(`${R}/bugs/${bug.id}/duplicate-of`, { target: '1' })).status, 200);
        const { bugs } = await get(`${R}/bugs`);
        assert.equal(bugs.find((b) => b.id === chore.id).status, 'wontdo');
        assert.equal(bugs.find((b) => b.id === bug.id).status, 'closed', 'a bug type with no dropped role is closed');
    });

    await t('a convert files the new record at its start and puts the original down', async () => {
        const story = (await post(`${R}/backlog`, { title: 'Really a chore', type: 'story' })).body.item;
        const c = await post(`${R}/convert`, { from: `STORY-${String(story.id).padStart(4, '0')}`, type: 'task' });
        assert.equal(c.status, 200, JSON.stringify(c.body));
        const { bugs } = await get(`${R}/bugs`);
        assert.equal(bugs.find((b) => b.id === c.body.created.id).status, 'new');
        assert.equal((await get(`${R}/backlog/${story.id}`)).item.status, 'scrapped');
        const back = await post(`${R}/convert`, { from: String(c.body.created.id), type: 'story' });
        assert.equal(back.status, 200, JSON.stringify(back.body));
        assert.equal((await get(`${R}/backlog/${back.body.created.id}`)).item.status, 'triage');
        assert.equal((await get(`${R}/bugs`)).bugs.find((b) => b.id === c.body.created.id).status, 'wontdo');
    });

    await t('a retype maps the status by its role, then by its category, then to the start', async () => {
        // A scrapped story (its dropped) becomes a dropped task.
        const s = (await post(`${R}/backlog`, { title: 'Scrapped, then a task', type: 'story', status: 'scrapped' })).body.item;
        assert.equal((await post(`${R}/backlog/${s.id}`, { type: 'task' })).status, 200);
        assert.equal((await get(`${R}/backlog/${s.id}`)).item.status, 'dropped');
        // A task in its own finished `binned` (no role): a story's first finished status.
        assert.equal((await post(`${R}/backlog/2`, { type: 'story' })).status, 200);
        assert.equal((await get(`${R}/backlog/2`)).item.status, 'done');
        // A built-in status the new ladder lacks still clamps down it, as before.
        const r = (await post(`${R}/backlog`, { title: 'In review, then an epic', type: 'story', status: 'review' })).body.item;
        assert.equal((await post(`${R}/backlog/${r.id}`, { type: 'epic' })).status, 200);
        assert.equal((await get(`${R}/backlog/${r.id}`)).item.status, 'in-progress');
        // A story in triage (its start) becomes a task in the task's start.
        const tr = (await post(`${R}/backlog`, { title: 'Triage, then a task', type: 'story' })).body.item;
        assert.equal((await post(`${R}/backlog/${tr.id}`, { type: 'task' })).status, 200);
        assert.equal((await get(`${R}/backlog/${tr.id}`)).item.status, 'draft');
    });

    const refused = async (schema, rx) => {
        const r = await post(`${R}/project/schema`, { schema });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.match(r.body.error, rx);
        // Nothing was written: the table is the one it was.
        assert.deepEqual(typeOf(await get(`${R}/project/schema`), 'backlog', 'story').statuses,
            typeOf(roleTable, 'backlog', 'story').statuses);
    };

    await t('a save that leaves a type without a start status is refused, naming the type', async () => {
        await refused({ ...ROLE_SCHEMA, backlog: { ...ROLE_SCHEMA.backlog, epic: { overrides: { draft: { role: '' } } } } },
            /^Epic has no start status/m);
        await refused({ bugs: { task: { overrides: { open: { role: '' } } } }, backlog: ROLE_SCHEMA.backlog },
            /^Chore has no start status/m);
    });

    await t('a save that gives one role to two statuses is refused, naming the type and both', async () => {
        await refused({ ...ROLE_SCHEMA, backlog: { story: { statuses: [{ name: 'doing', label: 'Doing', category: 'active', role: 'work' }] } } },
            /^Story: In progress and Doing both have the role work/m);
    });

    await t('a save that puts done or dropped on an open status, or start on a finished one, is refused', async () => {
        await refused({ ...ROLE_SCHEMA, backlog: { task: { statuses: [{ name: 'parked', label: 'Parked', category: 'waiting', role: 'done' }] } } },
            /^Task: Parked cannot have the role done/m);
        await refused({ ...ROLE_SCHEMA, backlog: { epic: { overrides: { done: { role: 'start' }, draft: { role: '' } } } } },
            /^Epic: Done is finished, so it cannot have the role start/m);
    });

    await t('a role that is not a role, or an override of a status the type lacks, is refused', async () => {
        await refused({ ...ROLE_SCHEMA, backlog: { story: { statuses: [{ name: 'x', label: 'X', category: 'active', role: 'boss' }] } } },
            /role 'boss' is not one of start, ready, work, review, done, dropped/);
        await refused({ ...ROLE_SCHEMA, backlog: { epic: { overrides: { review: { role: '' } } } } },
            /Epic has no built-in status 'review'/);
    });

    await t('a save that keeps the rules lands, and the table follows it at once', async () => {
        const next = { ...ROLE_SCHEMA, backlog: { ...ROLE_SCHEMA.backlog, epic: { statuses: [
            { name: 'reviewing', label: 'Reviewing', category: 'active', role: 'review', after: 'in-progress' }] } } };
        const r = await post(`${R}/project/schema`, { schema: next });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const epic = typeOf(await get(`${R}/project/schema`), 'backlog', 'epic');
        assert.equal(roleOf(epic, 'reviewing'), 'review', 'an epic may be given a review');
        const saved = JSON.parse(readFileSync(join(roles, '.bugdesk', 'project.json'), 'utf8'));
        assert.deepEqual(saved.schema.backlog.story.overrides, { draft: { role: '' }, dropped: { role: '' } });
    });

    await t('a project.json that breaks the rules by hand reads with warnings, and every page answers', async () => {
        const B = '/p/badroles/api';
        const r = await fetch(`${base}${B}/project/schema`);
        assert.equal(r.status, 200, log.slice(-2000));
        const table = await r.json();
        const w = table.warnings.join('\n');
        assert.match(w, /Story: In progress and Doing both have the role work/);
        assert.match(w, /Story: Parked cannot have the role done/);
        assert.match(w, /Epic has no start status/);
        const story = typeOf(table, 'backlog', 'story');
        assert.deepEqual([roleOf(story, 'in-progress'), roleOf(story, 'doing'), roleOf(story, 'parked')], ['work', '', '']);
        for (const p of ['/config', '/backlog', '/bugs', '/backlog/1', '/backlog/meta']) {
            assert.equal((await fetch(`${base}${B}${p}`)).status, 200, `${p} answers`);
        }
        // An epic with no start begins at its first status that is not finished.
        const epic = await post(`${B}/backlog`, { title: 'Where now?', type: 'epic' });
        assert.equal(epic.body.item.status, 'draft');
    });

    /* ── STORY-0064: resolutions belong to finished statuses ─────────── */

    const E = '/p/ends/api';
    const endsTable = await get(`${E}/project/schema`);
    const statusIn = (table, store, type, name) => typeOf(table, store, type).statuses.find((s) => s.name === name);
    const file = (store, name) => readFileSync(join(ends, store, name), 'utf8');

    await t('a finished status carries its own resolutions and default; the rest stay as they were', () => {
        assert.deepEqual(endsTable.warnings, []);
        const answered = statusIn(endsTable, 'backlog', 'story', 'answered');
        assert.deepEqual([answered.resolutions, answered.resolution], [['answered', 'obsolete', 'duplicate'], 'answered']);
        // No default of its own: the first it allows.
        const superseded = statusIn(endsTable, 'backlog', 'story', 'superseded');
        assert.deepEqual([superseded.resolutions, superseded.resolution], [['obsolete'], 'obsolete']);
        const dropped = statusIn(endsTable, 'backlog', 'story', 'dropped');
        assert.deepEqual([dropped.resolutions, dropped.resolution], [['wont-fix', 'obsolete'], 'obsolete']);
        // Only the story's dropped changed; a task's is the seed's.
        const taskDropped = statusIn(endsTable, 'backlog', 'task', 'dropped');
        assert.deepEqual([taskDropped.resolutions, taskDropped.resolution], [undefined, 'wont-fix']);
        // A chore's closed narrowed, keeping its seeded default; a bug's untouched.
        const choreClosed = statusIn(endsTable, 'bugs', 'task', 'closed');
        assert.deepEqual([choreClosed.resolutions, choreClosed.resolution], [['fixed', 'not-a-bug'], 'fixed']);
        const bugClosed = statusIn(endsTable, 'bugs', 'bug', 'closed');
        assert.deepEqual([bugClosed.resolutions, bugClosed.resolution], [undefined, 'fixed']);
        // The schema reads back as it was written.
        assert.deepEqual(endsTable.schema.backlog.story.overrides, ENDS_SCHEMA.backlog.story.overrides);
        assert.deepEqual(endsTable.schema.backlog.story.statuses[1].resolutions, ['obsolete']);
        assert.equal('resolution' in endsTable.schema.backlog.story.statuses[1], false, 'no default, no key');
        assert.deepEqual(names(endsTable.resolutions.backlog).slice(6), ['answered', 'obsolete']);
    });

    await t('moving into a finished status takes only a resolution it allows', async () => {
        const bad = await post(`${E}/backlog/1`, { status: 'answered', resolution: 'fixed' });
        assert.equal(bad.status, 400);
        assert.match(bad.body.error, /A story that is answered can only have ended as answered, obsolete, duplicate \(got 'fixed'\)/);
        assert.match(file('backlog', 'STORY-0001.md'), /^status: in-progress$/m, 'nothing was written');
        // Checked against where the patch LEAVES it, whichever key comes first.
        const ok = await post(`${E}/backlog/1`, { resolution: 'obsolete', status: 'answered' });
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
        assert.deepEqual([ok.body.item?.status ?? (await get(`${E}/backlog/1`)).item.status, (await get(`${E}/backlog/1`)).item.resolution],
            ['answered', 'obsolete']);
    });

    await t('a status that asks for none takes none, and a word outside the catalogue is refused', async () => {
        const done = await post(`${E}/backlog/3`, { status: 'done', resolution: 'fixed' });
        assert.equal(done.status, 400);
        assert.match(done.body.error, /A task that is done asks for no resolution/);
        const meh = await post(`${E}/backlog/3`, { status: 'dropped', resolution: 'meh' });
        assert.equal(meh.status, 400);
        assert.match(meh.body.error, /resolution must be one of fixed, wont-fix, cannot-reproduce, not-a-bug, works-as-designed, duplicate, answered, obsolete/);
        // The project's own words are resolutions of the store, for any status that allows the whole catalogue.
        assert.equal((await post(`${E}/backlog/3`, { status: 'dropped', resolution: 'answered' })).status, 200);
    });

    await t('a bug type that narrowed closed is held to it; another bug type is not', async () => {
        const chore = await post(`${E}/bugs/1`, { status: 'closed', resolution: 'cannot-reproduce' });
        assert.equal(chore.status, 400);
        assert.match(chore.body.error, /A chore that is closed can only have ended as fixed, not-a-bug/);
        assert.equal((await post(`${E}/bugs/1`, { status: 'closed', resolution: 'not-a-bug' })).status, 200);
        assert.equal((await post(`${E}/bugs/2`, { status: 'closed', resolution: 'cannot-reproduce' })).status, 200);
        // Reopening clears it, as the move dialog sends.
        assert.equal((await post(`${E}/bugs/2`, { status: 'open', resolution: '' })).status, 200);
        assert.doesNotMatch(file('bugs', 'BUG-0002.md'), /^resolution:/m);
    });

    await t('a resolution the status no longer allows is kept by an ordinary save', async () => {
        // The edit mask re-sends the value it shows; nothing rewrites a record.
        const r = await post(`${E}/backlog/2`, { title: 'Dropped long ago, renamed', resolution: 'fixed' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.match(file('backlog', 'STORY-0002.md'), /^resolution: fixed$/m);
        // Changing it is checked.
        assert.equal((await post(`${E}/backlog/2`, { resolution: 'not-a-bug' })).status, 400);
    });

    await t('a word the record already holds is checked when the same save moves it into a finished status', async () => {
        const bad = await post(`${E}/backlog/5`, { status: 'answered', resolution: 'fixed' });
        assert.equal(bad.status, 400, JSON.stringify(bad.body));
        assert.match(bad.body.error, /A story that is answered can only have ended as answered, obsolete, duplicate \(got 'fixed'\)/);
        assert.match(file('backlog', 'STORY-0005.md'), /^status: in-progress$/m, 'nothing was written');
        // Out to a status that is not finished, it is kept, as before.
        assert.equal((await post(`${E}/backlog/5`, { status: 'review', resolution: 'fixed' })).status, 200);
        assert.match(file('backlog', 'STORY-0005.md'), /^resolution: fixed$/m);
        // A retype that lands on a status narrowed for the new type is a change too.
        const retype = await post(`${E}/bugs/3`, { type: 'task', resolution: 'cannot-reproduce' });
        assert.equal(retype.status, 400, JSON.stringify(retype.body));
        assert.match(retype.body.error, /A chore that is closed can only have ended as fixed, not-a-bug/);
        assert.match(file('bugs', 'BUG-0003.md'), /^type: bug$/m, 'nothing was written');
        assert.equal((await post(`${E}/bugs/3`, { title: 'Closed as a bug, renamed', resolution: 'cannot-reproduce' })).status, 200);
    });

    await t('marking a duplicate needs `duplicate` on the status it ends in', async () => {
        const before = file('backlog', 'STORY-0004.md');
        const r = await post(`${E}/backlog/4/duplicate-of`, { target: 'TASK-0003' });
        assert.equal(r.status, 400);
        assert.match(r.body.error, /a story is marked a duplicate by moving it to Dropped, and Dropped does not allow the resolution duplicate/);
        assert.equal(file('backlog', 'STORY-0004.md'), before, 'nothing was written');
        assert.doesNotMatch(file('backlog', 'TASK-0003.md'), /duplicate of this/, 'the master was not told');
        // A chore closes as a duplicate only where closed allows it: it does not.
        const chore = await post(`${E}/bugs/1/duplicate-of`, { target: '2' });
        assert.equal(chore.status, 400);
        assert.match(chore.body.error, /a chore is marked a duplicate by moving it to Closed/);
        // A bug, untouched, still closes as one.
        const made = (await post(`${E}/bugs`, { title: 'Twice reported', type: 'bug' })).body.bug;
        assert.equal((await post(`${E}/bugs/${made.id}/duplicate-of`, { target: '2' })).status, 200);
        assert.match(file('bugs', `BUG-${String(made.id).padStart(4, '0')}.md`), /^resolution: duplicate$/m);
    });

    const endsRefused = async (body, rx) => {
        const before = readFileSync(join(ends, '.bugdesk', 'project.json'), 'utf8');
        const r = await post(`${E}/project/schema`, body);
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.match(r.body.error, rx);
        assert.equal(readFileSync(join(ends, '.bugdesk', 'project.json'), 'utf8'), before, 'nothing was written');
    };

    await t('a save naming a resolution the catalogue lacks is refused, naming the type and the status', async () => {
        await endsRefused({ schema: { ...ENDS_SCHEMA, backlog: { story: { statuses: [
            { name: 'answered', label: 'Answered', category: 'finished', resolutions: ['answered', 'nope'] }] } } } },
            /^Story: Answered allows the resolution 'nope', which is not in the resolution catalogue/m);
        await endsRefused({ schema: { ...ENDS_SCHEMA, bugs: { bug: { overrides: { closed: { resolutions: ['answered'] } } } } } },
            /^Bug: Closed allows the resolution 'answered'/m);
    });

    await t('a default the status does not allow, or resolutions on a status that is not finished, are refused', async () => {
        await endsRefused({ schema: { ...ENDS_SCHEMA, backlog: { story: { statuses: [
            { name: 'answered', label: 'Answered', category: 'finished', resolutions: ['answered'], resolution: 'obsolete' }] } } } },
            /Story: Answered preselects the resolution 'obsolete', which it does not allow/);
        await endsRefused({ schema: { ...ENDS_SCHEMA, backlog: { epic: { overrides: { done: { resolution: 'fixed' } } } } } },
            /Epic: Done asks for no resolution, so it cannot preselect 'fixed'/);
        await endsRefused({ schema: { ...ENDS_SCHEMA, backlog: { story: { statuses: [
            { name: 'waiting', label: 'Waiting', category: 'waiting', resolutions: ['fixed'] }] } } } },
            /only a finished status asks how a record ended/);
        await endsRefused({ schema: { ...ENDS_SCHEMA, backlog: { story: { overrides: { review: { resolutions: ['fixed'] } } } } } },
            /only a finished status asks how a record ended/);
    });

    await t('a catalogue that redefines a built-in word, or names an unknown store, is refused', async () => {
        await endsRefused({ schema: ENDS_SCHEMA, resolutions: { backlog: [{ name: 'fixed', label: 'Mended' }] } },
            /resolutions\.backlog: 'fixed' is already a resolution/);
        await endsRefused({ schema: ENDS_SCHEMA, resolutions: { tickets: [] } }, /unknown store 'tickets'/);
        // Taking an entry out while a status still allows it is refused, by name.
        await endsRefused({ schema: ENDS_SCHEMA, resolutions: { backlog: [{ name: 'answered', label: 'Answered' }] } },
            /Story: Superseded allows the resolution 'obsolete', which is not in the resolution catalogue/);
    });

    await t('the catalogue and a status that uses it are saved in one write', async () => {
        const next = { ...ENDS_SCHEMA, backlog: { story: { ...ENDS_SCHEMA.backlog.story, statuses: [
            ...ENDS_SCHEMA.backlog.story.statuses,
            { name: 'parked', label: 'Parked for good', category: 'finished', resolutions: ['parked-for-good'] }] } } };
        const r = await post(`${E}/project/schema`, { schema: next,
            resolutions: { backlog: [...ENDS_CATALOGUE.backlog, { name: 'parked-for-good', label: 'Parked for good', builtin: false }] } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const saved = JSON.parse(readFileSync(join(ends, '.bugdesk', 'project.json'), 'utf8'));
        assert.deepEqual(saved.resolutions, { backlog: [...ENDS_CATALOGUE.backlog, { name: 'parked-for-good', label: 'Parked for good' }] });
        assert.deepEqual(saved.schema.backlog.story.statuses[2].resolutions, ['parked-for-good']);
        const table = await get(`${E}/project/schema`);
        assert.deepEqual(names(table.resolutions.backlog).slice(6), ['answered', 'obsolete', 'parked-for-good']);
        assert.equal(statusIn(table, 'backlog', 'story', 'parked').resolution, 'parked-for-good');
        // A save without `resolutions` leaves the catalogue as it is.
        assert.equal((await post(`${E}/project/schema`, { schema: next })).status, 200);
        assert.deepEqual(JSON.parse(readFileSync(join(ends, '.bugdesk', 'project.json'), 'utf8')).resolutions, saved.resolutions);
    });

    await t('a catalogue save keeps the entries of a store it does not name', async () => {
        const schemaNow = JSON.parse(readFileSync(join(ends, '.bugdesk', 'project.json'), 'utf8')).schema;
        const backlogNow = JSON.parse(readFileSync(join(ends, '.bugdesk', 'project.json'), 'utf8')).resolutions.backlog;
        const mine = [{ name: 'wontrepro', label: 'Will not reproduce' }];
        assert.equal((await post(`${E}/project/schema`, { schema: schemaNow, resolutions: { bugs: mine, backlog: backlogNow } })).status, 200);
        // A page that shows the backlog alone sends its catalogue alone.
        const relabel = backlogNow.map((r) => (r.name === 'obsolete' ? { ...r, label: 'Out of date' } : r));
        const r = await post(`${E}/project/schema`, { schema: schemaNow, resolutions: { backlog: relabel } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const saved = JSON.parse(readFileSync(join(ends, '.bugdesk', 'project.json'), 'utf8')).resolutions;
        assert.deepEqual(saved, { bugs: mine, backlog: relabel });
        // Sent empty, a store's entries go.
        assert.equal((await post(`${E}/project/schema`, { schema: schemaNow, resolutions: { bugs: [] } })).status, 200);
        assert.deepEqual(JSON.parse(readFileSync(join(ends, '.bugdesk', 'project.json'), 'utf8')).resolutions, { backlog: relabel });
    });

    await t('a flow that sets a resolution is checked against the statuses it can reach', async () => {
        const flow = (...nodes) => ({ nodes: [{ id: 'start', type: 'start', config: {} }, ...nodes], connections: [] });
        const setRes = (value) => ({ id: 'r', type: 'set-field', config: { field: 'resolution', value } });
        const toStatus = (status) => ({ id: 's', type: 'set-status', config: { status } });
        const save = (wf) => post(`${E}/project/workflow`, { workflow: wf });
        // A flow that ends a story in done, which asks for none.
        const done = await save({ flows: [{ id: 'finish', label: 'Finish', store: 'backlog', types: ['story'], flow: flow(setRes('fixed'), toStatus('done')) }] });
        assert.equal(done.status, 400);
        assert.match(done.body.error, /step 'r' sets the resolution to 'fixed', but Done asks for no resolution for a story/);
        // One ending in answered may set what answered allows, and not what it does not.
        assert.equal((await save({ flows: [{ id: 'answer', label: 'Answer', store: 'backlog', types: ['story'],
            flow: flow(setRes('answered'), toStatus('answered')) }] })).status, 200);
        const wrong = await save({ flows: [{ id: 'answer', label: 'Answer', store: 'backlog', types: ['story'],
            flow: flow(setRes('wont-fix'), toStatus('answered')) }] });
        assert.equal(wrong.status, 400);
        assert.match(wrong.body.error, /which Answered does not allow \(it allows answered, obsolete, duplicate\) for a story/);
        // A move's own target counts as reached: its flow need not change the status itself.
        const move = await save({ backlog: { story: { moves: [{ from: 'in-progress', label: 'Supersede', to: 'superseded', flow: flow(setRes('answered')) }] } } });
        assert.equal(move.status, 400);
        assert.match(move.body.error, /Superseded does not allow/);
        // A flow that reaches no finished status is held to the catalogue alone.
        assert.equal((await save({ flows: [{ id: 'note', label: 'Note', store: 'backlog', flow: flow(setRes('obsolete')) }] })).status, 200);
        const meh = await save({ flows: [{ id: 'note', label: 'Note', store: 'backlog', flow: flow(setRes('meh')) }] });
        assert.match(meh.body.error, /'meh', which is not one of fixed, wont-fix, cannot-reproduce, not-a-bug, works-as-designed, duplicate, answered, obsolete/);
        // Unconfigured, dropping as won't-fix is fine, as it always was.
        assert.equal((await post(`${P}/project/workflow`, { workflow: { flows: [{ id: 'drop', label: 'Drop', store: 'backlog',
            flow: flow(setRes('wont-fix'), toStatus('dropped')) }] } })).status, 200);
        assert.equal((await post(`${P}/project/workflow`, { workflow: null })).status, 200);
    });

    await t('a project.json naming a resolution the catalogue lacks reads with a warning, and the status offers the catalogue', async () => {
        const r = await fetch(`${base}/p/badends/api/project/schema`);
        assert.equal(r.status, 200, log.slice(-2000));
        const table = await r.json();
        assert.match(table.warnings.join('\n'), /Story: Shelved allows the resolution 'shelvd', which is not in the resolution catalogue/);
        const shelved = statusIn(table, 'backlog', 'story', 'shelved');
        assert.deepEqual([shelved.resolutions, shelved.resolution], [undefined, 'wont-fix']);
        for (const p of ['/config', '/backlog', '/backlog/1']) {
            assert.equal((await fetch(`${base}/p/badends/api${p}`)).status, 200, `${p} answers`);
        }
    });

    await t('"*" on a built-in status seeded with a list of its own offers the whole catalogue, and follows it', async () => {
        const doc = JSON.parse(readFileSync(join(ends, '.bugdesk', 'project.json'), 'utf8'));
        const schemaNow = doc.schema;
        schemaNow.backlog.task = { ...(schemaNow.backlog.task || {}), overrides: { done: { resolutions: '*' } } };
        const r = await post(`${E}/project/schema`, { schema: schemaNow });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.deepEqual(JSON.parse(readFileSync(join(ends, '.bugdesk', 'project.json'), 'utf8')).schema.backlog.task.overrides,
            { done: { resolutions: '*' } }, 'written back as it was sent');
        let table = await get(`${E}/project/schema`);
        const done = statusIn(table, 'backlog', 'task', 'done');
        assert.deepEqual([done.resolutions, done.resolution], [undefined, 'wont-fix'], 'the whole catalogue, the store\'s default');
        assert.deepEqual(statusIn(table, 'backlog', 'story', 'done').resolutions, [], 'another type keeps the seed');
        // A word the project adds later is allowed there with no second save of the status.
        const more = [...doc.resolutions.backlog, { name: 'merged', label: 'Merged' }];
        assert.equal((await post(`${E}/project/schema`, { schema: schemaNow, resolutions: { backlog: more } })).status, 200);
        const task = (await post(`${E}/backlog`, { title: 'Merge me', type: 'task' })).body.item;
        assert.equal((await post(`${E}/backlog/${task.id}`, { status: 'done', resolution: 'merged' })).status, 200);
        table = await get(`${E}/project/schema`);
        assert.equal(statusIn(table, 'backlog', 'task', 'done').resolutions, undefined);
    });

    /* ── STORY-0067: types of the project's own ──────────────────────── */

    const X = '/p/custom/api';
    const projectFile = () => JSON.parse(readFileSync(join(custom, '.bugdesk', 'project.json'), 'utf8'));
    const customFile = (store, name) => readFileSync(join(custom, store, name), 'utf8');
    const schemaNow = () => projectFile().schema;
    const refusedX = async (body, status, rx) => {
        const before = readFileSync(join(custom, '.bugdesk', 'project.json'), 'utf8');
        const r = await post(`${X}/project/schema`, body);
        assert.equal(r.status, status, JSON.stringify(r.body));
        assert.match(r.body.error, rx);
        assert.equal(readFileSync(join(custom, '.bugdesk', 'project.json'), 'utf8'), before, 'nothing was written');
    };
    const pad = (n) => String(n).padStart(4, '0');

    await t('custom types read from project.json join their store, after the built-ins, retired ones marked', async () => {
        const table = await get(`${X}/project/schema`);
        assert.deepEqual(table.warnings, []);
        const pick = (x) => [x.name, x.label, x.plural, x.prefix, x.icon, x.custom, x.retired];
        assert.deepEqual(table.recordTypes.bugs.map(pick).slice(3), [['incident', 'Incident', 'Incidents', 'INC', 'emergency', true, false]]);
        assert.deepEqual(table.recordTypes.backlog.map(pick).slice(4), [['idea', 'Idea', 'Ideas', 'IDEA', 'label', true, true]]);
        const incident = typeOf(table, 'bugs', 'incident');
        assert.deepEqual(incident.ladder, ['open', 'mitigated', 'resolved']);
        assert.deepEqual(incident.statuses.map((s) => [s.name, s.category, s.role]),
            [['open', 'active', 'start'], ['mitigated', 'waiting', ''], ['resolved', 'finished', 'done']]);
        assert.deepEqual(typeOf(table, 'backlog', 'idea').parents, ['epic']);
        // The schema reads back as written: no `after` on a whole lifecycle.
        assert.equal('after' in table.schema.bugs.incident.statuses[0], false);
        assert.equal(table.schema.backlog.idea.retired, true);
    });

    await t('a custom bug type files under its own prefix, and a file under it reads as that type', async () => {
        const hand = (await get(`${X}/bugs/3`)).bug;
        assert.deepEqual([hand.type, hand.status], ['incident', 'mitigated']);
        const made = await post(`${X}/bugs`, { title: 'Out again', type: 'incident' });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        const id = made.body.bug.id;
        assert.ok(existsSync(join(custom, 'bugs', `INC-${pad(id)}.md`)), 'filed as INC');
        assert.match(customFile('bugs', `INC-${pad(id)}.md`), /^type: incident$/m);
        assert.equal(made.body.bug.status, 'open', 'begins at its start');
        // A bug is still a BUG, in the same number sequence.
        const bug = (await post(`${X}/bugs`, { title: 'A plain one', type: 'bug' })).body.bug;
        assert.ok(existsSync(join(custom, 'bugs', `BUG-${pad(bug.id)}.md`)));
        assert.equal(bug.id > id, true);
        // Its statuses are its own: a bug's are not.
        const bad = await post(`${X}/bugs/3`, { status: 'investigation' });
        assert.equal(bad.status, 400, JSON.stringify(bad.body));
        assert.match(bad.body.error, /An incident cannot be 'investigation' — its statuses are open, mitigated, resolved/);
        assert.equal((await post(`${X}/bugs/3`, { status: 'resolved' })).status, 200);
    });

    await t('Question, made blank with its own prefix, is saved with that prefix in one write and files as Q', async () => {
        const question = {
            custom: true, label: 'Question', plural: 'Questions', icon: 'help', parents: ['epic'], retired: false, fields: [], hidden: [],
            statuses: [
                { name: 'open', label: 'Open', category: 'active', role: 'start' },
                { name: 'answered', label: 'Answered', category: 'finished', role: 'done' },
            ],
        };
        const r = await post(`${X}/project/schema`, { schema: { ...schemaNow(), backlog: { ...schemaNow().backlog, question } },
            numbering: { backlog: { question: 'Q' } } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const doc = projectFile();
        assert.deepEqual(doc.schema.backlog.question.statuses.map((s) => s.name), ['open', 'answered']);
        assert.equal(doc.numbering.backlog.prefix.question, 'Q', 'the prefix went into the same file');
        assert.deepEqual(doc.numbering.backlog.previous, { story: ['US'] }, 'what the numbering had is kept');
        assert.deepEqual(doc.numbering.bugs.prefix, { '*': 'BUG', incident: 'INC' });
        assert.equal(r.body.numbering.backlog.prefix.question, 'Q');
        const q = typeOf(await get(`${X}/project/schema`), 'backlog', 'question');
        assert.deepEqual([q.label, q.prefix, q.icon, q.custom, q.ladder], ['Question', 'Q', 'help', true, ['open', 'answered']]);
        const made = await post(`${X}/backlog`, { title: 'Why so slow?', type: 'question', parent: 1 });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        const id = made.body.item.id;
        assert.ok(existsSync(join(custom, 'backlog', `Q-${pad(id)}.md`)), 'filed as Q');
        const read = (await get(`${X}/backlog/${id}`)).item;
        assert.deepEqual([read.type, read.status], ['question', 'open']);
        assert.equal((await post(`${X}/backlog/${id}`, { status: 'answered' })).status, 200);
    });

    await t('Decision, a copy of story, takes its statuses and roles, and files under its name in capitals', async () => {
        const table = await get(`${X}/project/schema`);
        const story = typeOf(table, 'backlog', 'story');
        const decision = {
            custom: true, label: 'Decision', plural: 'Decisions', from: 'story', parents: [...story.parents], retired: false,
            fields: [{ name: 'decided_by', label: 'Decided by', type: 'text', required: false, values: [] }], hidden: ['points'],
            statuses: story.statuses.map((s) => ({ name: s.name, label: s.label, category: s.category, role: s.role })),
        };
        const r = await post(`${X}/project/schema`, { schema: { ...schemaNow(), backlog: { ...schemaNow().backlog, decision } } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const d = typeOf(await get(`${X}/project/schema`), 'backlog', 'decision');
        assert.deepEqual([d.prefix, d.from, d.ladder], ['DECISION', 'story', ['draft', 'refined', 'in-progress', 'review', 'done']]);
        assert.deepEqual(d.statuses.map((s) => [s.name, s.role]), story.statuses.map((s) => [s.name, s.role]));
        const made = (await post(`${X}/backlog`, { title: 'Use Postgres', type: 'decision' })).body.item;
        assert.ok(existsSync(join(custom, 'backlog', `DECISION-${pad(made.id)}.md`)));
        assert.equal(made.status, 'draft');
    });

    await t('a prefix any store or type uses or used is refused, and a type name may not be a built-in one or a reserved word', async () => {
        const quiz = (extra = {}) => ({ custom: true, label: 'Quiz', plural: 'Quizzes', parents: [], retired: false, fields: [], hidden: [],
            statuses: [{ name: 'open', label: 'Open', category: 'active', role: 'start' }, { name: 'done', label: 'Done', category: 'finished', role: 'done' }], ...extra });
        const withBacklog = (name, spec) => ({ ...schemaNow(), backlog: { ...schemaNow().backlog, [name]: spec } });
        const withBugs = (name, spec) => ({ ...schemaNow(), bugs: { ...schemaNow().bugs, [name]: spec } });
        // Another type's current prefix, in this store and in the other.
        await refusedX({ schema: withBacklog('quiz', quiz()), numbering: { backlog: { quiz: 'Q' } } }, 400, /'Q' already names/);
        await refusedX({ schema: withBugs('quiz', quiz()), numbering: { bugs: { quiz: 'Q' } } }, 400, /'Q' already names/);
        await refusedX({ schema: withBacklog('quiz', quiz()), numbering: { backlog: { quiz: 'INC' } } }, 400, /'INC' already names/);
        // A previous one, and a built-in default.
        await refusedX({ schema: withBacklog('quiz', quiz()), numbering: { backlog: { quiz: 'US' } } }, 400, /'US' already names/);
        await refusedX({ schema: withBacklog('quiz', quiz()), numbering: { backlog: { quiz: 'story' } } }, 400, /'STORY' already names/i);
        await refusedX({ schema: withBugs('quiz', quiz()), numbering: { bugs: { quiz: 'TASK' } } }, 400, /'TASK' already names/);
        // A name whose DEFAULT prefix is taken: epic2 would file as EPIC.
        await refusedX({ schema: withBacklog('epic2', quiz({ label: 'Epic two', plural: 'Epic twos' })) }, 400, /'EPIC' already names/);
        // Names.
        for (const [name, rx] of [['story', /built-in/], ['bug', /built-in/], ['any', /reserved|cannot/], ['constructor', /reserved/], ['Bad Name', /a-z|lower/]]) {
            await refusedX({ schema: withBacklog(name, quiz()) }, 400, rx);
        }
        // A name a type of the other store has: one name, one type, in the whole project.
        await refusedX({ schema: withBugs('idea', quiz({ label: 'Idea' })) }, 400, /store already has a type called 'idea'/);
        // A label another type of the store has.
        await refusedX({ schema: withBacklog('quiz', quiz({ label: 'Story' })) }, 400, /Story/);
        // A built-in type's prefix is not this save's to set.
        await refusedX({ schema: schemaNow(), numbering: { backlog: { story: 'ST' } } }, 400, /not a backlog type of the project's own/);
        // The numbering's own save is held to the same rule.
        const n = await post(`${X}/project/numbering`, { numbering: { ...projectFile().numbering,
            backlog: { ...projectFile().numbering.backlog, prefix: { ...projectFile().numbering.backlog.prefix, task: 'Q' } } } });
        assert.equal(n.status, 400, JSON.stringify(n.body));
        assert.match(n.body.error, /'Q' (already names|is used for both)/);
    });

    await t('a retired type makes no new records, by any route; its records read, show and edit; Restore brings it back', async () => {
        const made = await post(`${X}/backlog`, { title: 'Another idea', type: 'idea' });
        assert.equal(made.status, 400);
        assert.match(made.body.error, /Idea is retired, so no new ideas can be made/);
        const idea = (await get(`${X}/backlog/4`)).item;
        assert.deepEqual([idea.type, idea.status], ['idea', 'open']);
        assert.equal((await post(`${X}/backlog/4`, { title: 'An old idea, renamed', status: 'taken' })).status, 200);
        assert.match(customFile('backlog', 'IDEA-0004.md'), /^title: "?An old idea, renamed"?$/m);
        // Retyping or converting into it is making one.
        const retype = await post(`${X}/backlog/2`, { type: 'idea' });
        assert.equal(retype.status, 400, JSON.stringify(retype.body));
        assert.match(retype.body.error, /retired/);
        const convert = await post(`${X}/convert`, { from: 'BUG-1', type: 'idea' });
        assert.equal(convert.status, 400, JSON.stringify(convert.body));
        assert.match(convert.body.error, /retired/);
        assert.ok(existsSync(join(custom, 'bugs', 'BUG-0001.md')), 'the bug is where it was');
        // Restore.
        const back = { ...schemaNow(), backlog: { ...schemaNow().backlog, idea: { ...schemaNow().backlog.idea, retired: false } } };
        assert.equal((await post(`${X}/project/schema`, { schema: back })).status, 200);
        assert.equal(typeOf(await get(`${X}/project/schema`), 'backlog', 'idea').retired, false);
        const again = await post(`${X}/backlog`, { title: 'Another idea', type: 'idea' });
        assert.equal(again.status, 200, JSON.stringify(again.body));
        assert.ok(existsSync(join(custom, 'backlog', `IDEA-${pad(again.body.item.id)}.md`)));
        // And a retired bug type refuses filing too.
        const off = { ...schemaNow(), bugs: { incident: { ...schemaNow().bugs.incident, retired: true } } };
        assert.equal((await post(`${X}/project/schema`, { schema: off })).status, 200);
        const bug = await post(`${X}/bugs`, { title: 'Out once more', type: 'incident' });
        assert.equal(bug.status, 400);
        assert.match(bug.body.error, /Incident is retired/);
        assert.equal((await post(`${X}/bugs/3`, { title: 'The lights went out, twice' })).status, 200, 'its records still edit');
        const on = { ...schemaNow(), bugs: { incident: { ...schemaNow().bugs.incident, retired: false } } };
        assert.equal((await post(`${X}/project/schema`, { schema: on })).status, 200);
    });

    await t('a type with records cannot be deleted, only retired; one without goes, prefix and all', async () => {
        const { idea: _idea, ...rest } = schemaNow().backlog;
        await refusedX({ schema: { ...schemaNow(), backlog: rest } }, 409, /Idea cannot be deleted: 2 ideas still have it as their type\. Retire it instead/);
        await refusedX({ schema: { ...schemaNow(), bugs: {} } }, 409, /Incident cannot be deleted/);
        // A type nobody filed: added with a prefix, then deleted.
        const scratch = { custom: true, label: 'Scratch', plural: 'Scratches', parents: [], retired: false, fields: [], hidden: [],
            statuses: [{ name: 'open', label: 'Open', category: 'active', role: 'start' }, { name: 'gone', label: 'Gone', category: 'finished', role: 'done' }] };
        assert.equal((await post(`${X}/project/schema`, { schema: { ...schemaNow(), backlog: { ...schemaNow().backlog, scratch } },
            numbering: { backlog: { scratch: 'SCR' } } })).status, 200);
        assert.equal(projectFile().numbering.backlog.prefix.scratch, 'SCR');
        const { scratch: _s, ...without } = schemaNow().backlog;
        const r = await post(`${X}/project/schema`, { schema: { ...schemaNow(), backlog: without } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal('scratch' in projectFile().schema.backlog, false);
        assert.equal('scratch' in (projectFile().numbering.backlog.prefix || {}), false, 'its prefix went with it');
        assert.equal(typeOf(await get(`${X}/project/schema`), 'backlog', 'scratch'), undefined);
    });

    await t('a deleted type keeps every prefix it filed under: its ids are never handed out again, nor its prefix', async () => {
        const scrap = { custom: true, label: 'Scrap', plural: 'Scraps', parents: [], retired: false, fields: [], hidden: [],
            statuses: [{ name: 'open', label: 'Open', category: 'active', role: 'start' }, { name: 'gone', label: 'Gone', category: 'finished', role: 'done' }] };
        assert.equal((await post(`${X}/project/schema`, { schema: { ...schemaNow(), backlog: { ...schemaNow().backlog, scrap } },
            numbering: { backlog: { scrap: 'SCP' } } })).status, 200);
        // The highest id the backlog has ever given, filed under SCP, then deleted
        // to the trash: the type has no records left, so it may be deleted.
        const made = (await post(`${X}/backlog`, { title: 'Throwaway', type: 'scrap' })).body.item;
        assert.ok(existsSync(join(custom, 'backlog', `SCP-${pad(made.id)}.md`)));
        const del = await fetch(`${base}${X}/backlog/${made.id}`, { method: 'DELETE' });
        assert.equal(del.status, 200);
        const { scrap: _gone, ...without } = schemaNow().backlog;
        const r = await post(`${X}/project/schema`, { schema: { ...schemaNow(), backlog: without } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal('scrap' in (projectFile().numbering.backlog.prefix || {}), false, 'no longer a prefix to file under');
        assert.deepEqual(projectFile().numbering.backlog.previous.scrap, ['SCP'], 'but still one that was used');
        // The next id is above the deleted one, in the trash.
        const next = (await post(`${X}/backlog`, { title: 'After the scrap', type: 'task' })).body.item;
        assert.equal(next.id > made.id, true, `${next.id} must be above ${made.id}`);
        // And no other type may take the prefix: SCP-00NN must keep meaning a scrap.
        const quiz = { ...scrap, label: 'Quiz', plural: 'Quizzes' };
        await refusedX({ schema: { ...schemaNow(), backlog: { ...schemaNow().backlog, quiz } }, numbering: { backlog: { quiz: 'SCP' } } },
            400, /'SCP' already names .*scrap records/);
    });

    await t('a bug type\'s prefix, once given up or deleted, is taken by no other bug type — the flat previous list keeps it', async () => {
        const glitch = { ...INCIDENT, label: 'Glitch', plural: 'Glitches' };
        assert.equal((await post(`${X}/project/schema`, { schema: { ...schemaNow(), bugs: { ...schemaNow().bugs, glitch } },
            numbering: { bugs: { glitch: 'GLT' } } })).status, 200);
        const made = (await post(`${X}/bugs`, { title: 'A flicker', type: 'glitch' })).body.bug;
        assert.ok(existsSync(join(custom, 'bugs', `GLT-${pad(made.id)}.md`)));
        assert.equal((await fetch(`${base}${X}/bugs/${made.id}`, { method: 'DELETE' })).status, 200);
        const { glitch: _gone, ...without } = schemaNow().bugs;
        const r = await post(`${X}/project/schema`, { schema: { ...schemaNow(), bugs: without } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.ok(projectFile().numbering.bugs.previous.includes('GLT'), 'the deleted type\'s prefix is kept');
        // A new bug type may not take it: GLT-00NN in the trash is a glitch.
        const flicker = { ...INCIDENT, label: 'Flicker', plural: 'Flickers' };
        await refusedX({ schema: { ...schemaNow(), bugs: { ...schemaNow().bugs, flicker } }, numbering: { bugs: { flicker: 'GLT' } } },
            400, /'GLT' already names bugs, so it cannot also name flicker records/);
        assert.ok(projectFile().numbering.bugs.previous.includes('GLT'), 'and the refused save left it where it was');
        // Nor a prefix another bug type gives up in the same save.
        const outage = { ...INCIDENT, label: 'Outage', plural: 'Outages' };
        await refusedX({ schema: { ...schemaNow(), bugs: { ...schemaNow().bugs, outage } }, numbering: { bugs: { incident: 'INX', outage: 'INC' } } },
            400, /'INC' already names bugs, so it cannot also name outage records/);
        assert.equal(projectFile().numbering.bugs.prefix.incident, 'INC');
        // The numbering's own save is held to the same rule.
        const n = projectFile().numbering;
        const moved = await post(`${X}/project/numbering`, { numbering: { ...n, bugs: { ...n.bugs, prefix: { ...n.bugs.prefix, incident: 'GLT' } } } });
        assert.equal(moved.status, 400, JSON.stringify(moved.body));
        assert.match(moved.body.error, /'GLT' already names bugs/);
    });

    await t('a type with a prefix of its own does not clash through its name; one with none does', async () => {
        const two = { custom: true, label: 'Epic 2', plural: 'Epic 2s', parents: [], retired: false, fields: [], hidden: [],
            statuses: [{ name: 'open', label: 'Open', category: 'active', role: 'start' }, { name: 'done', label: 'Done', category: 'finished', role: 'done' }] };
        await refusedX({ schema: { ...schemaNow(), backlog: { ...schemaNow().backlog, 'epic-2': two } } }, 400, /'EPIC' already names/);
        const r = await post(`${X}/project/schema`, { schema: { ...schemaNow(), backlog: { ...schemaNow().backlog, 'epic-2': two } },
            numbering: { backlog: { 'epic-2': 'EPT' } } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(typeOf(await get(`${X}/project/schema`), 'backlog', 'epic-2').prefix, 'EPT');
        const { 'epic-2': _two, ...without } = schemaNow().backlog;
        assert.equal((await post(`${X}/project/schema`, { schema: { ...schemaNow(), backlog: without } })).status, 200);
    });

    await t('a save that names one store keeps the other store\'s types, fields and prefixes as the file has them', async () => {
        const before = projectFile();
        assert.ok(before.schema.bugs.incident, 'the bug store has a type of its own');
        // What a backlog-only clone, or tracker mode, sends: the backlog alone.
        const r = await post(`${X}/project/schema`, { schema: { backlog: schemaNow().backlog } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const after = projectFile();
        assert.deepEqual(after.schema.bugs, before.schema.bugs);
        assert.deepEqual(after.numbering.bugs.prefix, { '*': 'BUG', incident: 'INC' });
        assert.ok(typeOf(await get(`${X}/project/schema`), 'bugs', 'incident'));
    });

    await t('`after` on a status of a type of the project\'s own is refused: its list is its order', async () => {
        const q = schemaNow().backlog.question;
        const placed = { ...q, statuses: [q.statuses[0], { name: 'answering', label: 'Answering', category: 'active', after: 'open' }, ...q.statuses.slice(1)] };
        await refusedX({ schema: { ...schemaNow(), backlog: { ...schemaNow().backlog, question: placed } } }, 400, /after/);
    });

    await t('a numbering problem the file already has does not stop a schema save, nor a numbering save that leaves it', async () => {
        const file = join(custom, '.bugdesk', 'project.json');
        const original = readFileSync(file, 'utf8');
        try {
            // A hand-typed pad, and a clash an older numbering save let through:
            // story once filed as S, and epic files as S now.
            const doc = JSON.parse(original);
            doc.numbering.backlog = { ...doc.numbering.backlog, pad: 20,
                prefix: { ...doc.numbering.backlog.prefix, epic: 'S' },
                previous: { ...doc.numbering.backlog.previous, story: ['US', 'S'] } };
            writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
            await new Promise((res) => setTimeout(res, 150));
            const story = { ...(schemaNow().backlog.story || {}), fields: [{ name: 'origin', label: 'Origin', type: 'text', required: false, values: [] }] };
            const r = await post(`${X}/project/schema`, { schema: { ...schemaNow(), backlog: { ...schemaNow().backlog, story } } });
            assert.equal(r.status, 200, JSON.stringify(r.body));
            assert.equal(projectFile().numbering.backlog.pad, 20, 'the numbering was not this save\'s to touch');
            // The Name and number section fixes the pad; the old clash stays as it was.
            const n = projectFile().numbering;
            const fixed = await post(`${X}/project/numbering`, { numbering: { ...n, backlog: { ...n.backlog, pad: 4 } } });
            assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
            assert.equal(projectFile().numbering.backlog.pad, 4);
            // A NEW clash is still refused.
            const worse = await post(`${X}/project/numbering`, { numbering: { ...n, backlog: { ...n.backlog, pad: 4, prefix: { ...n.backlog.prefix, task: 'INC' } } } });
            assert.equal(worse.status, 400, JSON.stringify(worse.body));
            assert.match(worse.body.error, /'INC' (already names|is used for both)/);
        } finally {
            writeFileSync(file, original);
            await new Promise((res) => setTimeout(res, 150));
        }
    });

    await t('a reference to a bug of a type with its own prefix is written with that prefix', async () => {
        const inc = (await post(`${X}/bugs`, { title: 'Power cut', type: 'incident' })).body.bug;
        const made = await post(`${X}/convert`, { from: `INC-${inc.id}`, type: 'task' });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        assert.match(customFile('backlog', `TASK-${pad(made.body.created.id)}.md`), new RegExp(`^converted_from: "?INC-${pad(inc.id)}"?$`, 'm'));
    });

    await t('a project.json changed by hand re-reads the files a type or prefix now names, with no save', async () => {
        const file = join(custom, '.bugdesk', 'project.json');
        const original = readFileSync(file, 'utf8');
        const hand = join(custom, 'bugs', 'OUT-0090.md');
        writeFileSync(hand, record({ id: 90, title: '"Lights out"', status: 'open' }));
        try {
            const typeOf90 = async () => (await get(`${X}/bugs`)).bugs.find((b) => b.id === 90)?.type;
            assert.equal(await typeOf90(), 'bug', 'an unknown prefix reads as a bug');
            const doc = JSON.parse(original);
            doc.schema.bugs.outage = { ...INCIDENT, label: 'Outage', plural: 'Outages' };
            doc.numbering.bugs.prefix = { ...doc.numbering.bugs.prefix, outage: 'OUT' };
            writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
            await new Promise((res) => setTimeout(res, 250));
            assert.equal(await typeOf90(), 'outage', 'a pull that adds the type is seen without a save');
        } finally {
            rmSync(hand, { force: true });
            writeFileSync(file, original);
            await new Promise((res) => setTimeout(res, 250));
        }
    });

    /* ── workflows for types of the project's own (STORY-0070) ─────────── */

    const F = '/p/flows/api';
    const graph = (...nodes) => ({ nodes: [{ id: 'start', type: 'start', config: {} }, ...nodes],
        connections: nodes.map((n, i) => ({ source: i ? nodes[i - 1].id : 'start', target: n.id, sourcePort: 'out', targetPort: 'in' })) });
    const setField = (id, field, value) => ({ id, type: 'set-field', config: { field, value } });
    const toStatus = (status) => ({ id: 's', type: 'set-status', config: { status } });
    const refusedF = async (workflow, ...patterns) => {
        const r = await post(`${F}/project/workflow`, { workflow });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        for (const rx of patterns) assert.match(r.body.error, rx);
        return r.body;
    };

    await t('Question\'s workflow saves — its own actions, a flow that sets asked_by and moves to answered, mass actions — and the move it makes is accepted', async () => {
        const answer = graph(
            { id: 'who', type: 'prompt', config: { question: 'Who asked?', kind: 'text' } },
            setField('a', 'asked_by', '${input.who}'),
            setField('r', 'resolution', 'answered'),
            toStatus('answered'),
        );
        const workflow = {
            flows: [{ id: 'answer', label: 'Answer', store: 'backlog', types: ['question'], flow: answer },
                    { id: 'mitigate', label: 'Mitigate', store: 'bugs', types: ['incident'], flow: graph(toStatus('mitigated')) }],
            types: {
                backlog: { question: [{ id: 'answer', label: 'Answer', when: ['open', 'answering'], flow: 'answer' }] },
                bugs: { incident: [{ id: 'mitigate', label: 'Mitigate', when: ['open'], flow: 'mitigate' }] },
            },
            // The older keys accept it too.
            backlog: { question: { moves: [{ from: 'open', label: 'Start', to: 'answering' }] } },
            actions: { backlog: { question: [{ id: 'nudge', label: 'Nudge', when: ['answering'] }] } },
            massActions: { backlog: { question: ['assignee', 'status', 'action:answer'] } },
            removedDefaults: { backlog: { question: ['duplicate'] }, bugs: { incident: ['duplicate'] } },
        };
        const r = await post(`${F}/project/workflow`, { workflow });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.deepEqual(r.body.workflow.types.backlog.question[0].flow, 'answer');
        // What the flow collects is one patch, and the bridge takes it.
        const moved = await post(`${F}/backlog/2`, { status: 'answered', resolution: 'answered', fields: { asked_by: 'Dana' }, actor: 'alice' });
        assert.equal(moved.status, 200, JSON.stringify(moved.body));
        const file = readFileSync(join(flows, 'backlog', 'Q-0002.md'), 'utf8');
        assert.match(file, /^status: answered$/m);
        assert.match(file, /^resolution: answered$/m);
        assert.match(file, /^asked_by: "?Dana"?$/m);
        const item = (await get(`${F}/backlog/2`)).item;
        assert.deepEqual([item.status, item.resolution, item.fields?.asked_by], ['answered', 'answered', 'Dana']);
    });

    await t('a flow for any record is checked against the types of the project\'s own as well', async () => {
        const drop = graph(setField('r', 'resolution', 'wont-fix'), toStatus('dropped'));
        await refusedF({ flows: [{ id: 'drop-it', label: 'Drop it', store: 'any', flow: drop }] },
            /'Drop it': step 'r' sets the resolution to 'wont-fix', which Dropped does not allow \(it allows duplicate\) for an incident\./,
            /'Drop it': step 'r' sets the resolution to 'wont-fix', which Dropped does not allow \(it allows obsolete, duplicate\) for a question\./);
        // A field only Question has is no field of every record.
        await refusedF({ flows: [{ id: 'who', label: 'Who', store: 'any', flow: graph(setField('a', 'asked_by', 'x')) }] },
            /names the field 'asked_by', which a flow cannot set here/);
        // What fits every type of both stores, the project's own included, saves.
        const ok = await post(`${F}/project/workflow`, { workflow: { flows: [{ id: 'dup', label: 'Dup', store: 'any',
            flow: graph(setField('r', 'resolution', 'duplicate'), toStatus('dropped')) }] } });
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
    });

    await t('a move or an action naming a status or a field the type does not have is refused, naming the type by its label', async () => {
        const ask = graph(setField('o', 'origin', 'support'), toStatus('review'));
        const body = await refusedF({
            flows: [{ id: 'ask', label: 'Ask who', store: 'backlog', flow: ask }],
            types: { backlog: { question: [{ id: 'ask', label: 'Ask', when: ['in-progress'], flow: 'ask' }] } },
        },
        /'Ask' is offered in 'in-progress', which is not a status of a question\./,
        /'Question › Ask' through 'Ask who': step 'o' names the field 'origin', which a flow cannot set on a question\./,
        /step 's' moves to 'review', which is not a status of a question\./);
        assert.ok(body.problems.some((p) => p.where === 'workflow.types.backlog.question[0]' && p.node_id === 'o'), JSON.stringify(body.problems));
        // The same flow on a story is fine: a story has both.
        const story = await post(`${F}/project/workflow`, { workflow: { flows: [{ id: 'ask', label: 'Ask who', store: 'backlog', flow: ask }],
            types: { backlog: { story: [{ id: 'ask', label: 'Ask', when: ['in-progress'], flow: 'ask' }] } } } });
        assert.equal(story.status, 200, JSON.stringify(story.body));
        await refusedF({ backlog: { question: { moves: [{ from: 'answering', label: 'Review', to: 'review' }] } } },
            /'Review' goes to 'review', which is not a status of a question \(open, answering, answered, dropped\)\./);
        await refusedF({ backlog: { question: { moves: [{ from: 'refined', label: 'Start', to: 'answering' }] } } },
            /'Start' starts from 'refined', which is not a status of a question\./);
        await refusedF({ types: { bugs: { incident: [{ id: 'dig', label: 'Dig in', when: ['investigation'] }] } } },
            /'Dig in' is offered in 'investigation', which is not a status of an incident\./);
        await refusedF({ actions: { bugs: { incident: [{ id: 'dig', label: 'Dig in', when: ['testing'] }] } } },
            /'Dig in' is offered in 'testing', which is not a status of an incident\./);
        await refusedF({ massActions: { backlog: { question: ['action:nope'] } } }, /'nope' is not a custom action of a question\./);
        await refusedF({ types: { bugs: { incident: [{ id: 'x', label: 'X', flow: graph(setField('p', 'phase', 'now')) }] } } },
            /names the field 'phase', which a flow cannot set on an incident\./);
        // A built-in field the type hides is off its form, not off the record:
        // a flow may still set it, as it always could (Question hides points).
        const hiddenEst = await post(`${F}/project/workflow`, { workflow: {
            types: { backlog: { question: [{ id: 'est', label: 'Estimate', flow: graph(setField('p', 'points', '3')) }] } } } });
        assert.equal(hiddenEst.status, 200, JSON.stringify(hiddenEst.body));
        // A story has it on its form too.
        const est = await post(`${F}/project/workflow`, { workflow: {
            types: { backlog: { story: [{ id: 'est', label: 'Estimate', flow: graph(setField('p', 'points', '3')) }] } } } });
        assert.equal(est.status, 200, JSON.stringify(est.body));
    });

    await t('a backlog status a type of the project\'s own lacks is refused naming the type by its label, with its statuses', async () => {
        const moved = await post(`${F}/backlog/2`, { status: 'review', actor: 'alice' });
        assert.equal(moved.status, 400, JSON.stringify(moved.body));
        assert.equal(moved.body.error, "A question cannot be 'review' — its statuses are open, answering, answered, dropped");
        const made = await post(`${F}/backlog`, { title: 'Who?', type: 'question', status: 'in-progress', parent: 1 });
        assert.equal(made.status, 400, JSON.stringify(made.body));
        assert.equal(made.body.error, "A question cannot be 'in-progress' — its statuses are open, answering, answered, dropped");
        // A built-in type says what it always said.
        const epic = await post(`${F}/backlog/1`, { status: 'answering', actor: 'alice' });
        assert.equal(epic.status, 400, JSON.stringify(epic.body));
        assert.match(epic.body.error, /^an epic cannot be 'answering' — its lifecycle is draft → /);
    });

    /* ── STORY-0069: types of the project's own in the hierarchy ───────── */

    const H = '/p/tree/api';

    await t('the tree orders siblings by the table, a type of the project\'s own after the built-in ones', async () => {
        const { items } = await get(`${H}/backlog`);
        // Epic › story › (task 4, then Question 3 — the table's order, not the id's) › Decision › task › Question.
        assert.deepEqual(items.map((i) => i.id), [1, 2, 4, 3, 5, 6, 7]);
        const order = Object.fromEntries(items.map((i) => [i.id, i.typeOrder]));
        assert.deepEqual([order[1], order[2], order[4], order[3], order[5]], [1, 2, 3, 4, 5]);
        assert.equal(items.find((i) => i.id === 2).children, 2, 'the story holds its task and its Question');
        const { item } = await get(`${H}/backlog/2`);
        assert.deepEqual(item.childItems.map((c) => [c.id, c.type]), [[4, 'task'], [3, 'question']]);
    });

    await t('a parent of a type the child does not list still reads, with its ancestors', async () => {
        const { item } = await get(`${H}/backlog/7`);
        assert.equal(item.type, 'question');
        assert.equal(item.parent, 6, 'a task, which a Question does not list');
        assert.deepEqual(item.ancestors.map((a) => [a.id, a.type]), [[1, 'epic'], [5, 'decision'], [6, 'task']]);
        const { item: dec } = await get(`${H}/backlog/5`);
        assert.deepEqual(dec.childItems.map((c) => [c.id, c.type]), [[6, 'task']], 'a Decision holds a task no type lists under it');
    });

    await t('what hangs under a Decision inherits its phase and target date, as under an epic', async () => {
        const { items } = await get(`${H}/backlog`);
        const at = (id) => items.find((i) => i.id === id);
        assert.deepEqual([at(6).effectivePhase, at(6).effectiveDue], ['p2', '2026-10-01'], 'the task under the Decision');
        assert.deepEqual([at(7).effectivePhase, at(7).effectiveDue], ['p2', '2026-10-01'], 'two levels down');
        assert.deepEqual([at(3).effectivePhase, at(3).effectiveDue], ['p1', '2026-12-01'], 'the Question under the story: the epic\'s');
        const meta = await get(`${H}/backlog/meta`);
        assert.ok(meta.phases.includes('p2'), JSON.stringify(meta.phases));
    });

    await t('parents are a guide: any existing record may hold any type; only a missing parent and a cycle are refused', async () => {
        const made = await post(`${H}/backlog`, { title: 'Who signs it off?', type: 'question', parent: 4, actor: 'alice' });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        assert.equal((await get(`${H}/backlog/${made.body.item.id}`)).item.parent, 4, 'a Question filed under a task');
        const moved = await post(`${H}/backlog/4`, { parent: 5, actor: 'alice' });
        assert.equal(moved.status, 200, JSON.stringify(moved.body));
        assert.equal((await get(`${H}/backlog/4`)).item.parent, 5, 'a task moved under a Decision');
        const missing = await post(`${H}/backlog`, { title: 'Nowhere to hang', type: 'decision', parent: 99 });
        assert.equal(missing.status, 400);
        assert.match(missing.body.error, /no backlog item #99/);
        const cycle = await post(`${H}/backlog/5`, { parent: 7, actor: 'alice' });
        assert.equal(cycle.status, 400, 'a Decision under its own grandchild Question');
    });

    /* ── STORY-0068: types of the project's own wherever a built-in type shows ── */

    const EV = '/p/everywhere/api';

    await t('a search hit says what its type is called, which icon it wears and its status by its label', async () => {
        const { results } = await get(`${EV}/search?q=lights`);
        const hit = (ref) => results.find((r) => r.ref === ref);
        const say = (r) => r && [r.store, r.type, r.typeLabel, r.typeIcon, r.custom, r.status, r.statusLabel, r.customStatus];
        assert.deepEqual(say(hit('Q-0002')), ['backlog', 'question', 'Question', 'help', true, 'answering', 'Answering', true],
            JSON.stringify(results));
        assert.deepEqual(say(hit('INC-0002')), ['bugs', 'incident', 'Incident', 'emergency', true, 'mitigated', 'Mitigated', true]);
        assert.deepEqual(say(hit('IDEA-0003')).slice(0, 5), ['backlog', 'idea', 'Idea', 'label', true], 'a retired type is still found');
        // A built-in status says it is one, so the UI shows its name as before.
        assert.deepEqual(say(hit('BUG-0001')), ['bugs', 'bug', 'Bug', 'bug_report', false, 'open', 'Open', false]);
        assert.deepEqual(say(hit('EPIC-0001')), ['backlog', 'epic', 'Epic', 'workspaces', false, 'in-progress', 'In progress', false]);
        // One record by its reference, under the type's own prefix.
        const one = await get(`${EV}/search?q=${encodeURIComponent('#Q-0002')}`);
        assert.deepEqual(one.results.map((r) => [r.ref, r.typeLabel]), [['Q-0002', 'Question']]);
        // An unconfigured project: a chore is called one, and a type nobody
        // configured keeps its own name and no icon.
        const plainHits = (await get(`${P}/search?q=hand-typed`)).results;
        assert.deepEqual(plainHits.map((r) => [r.type, r.typeLabel, r.typeIcon, r.custom]), [['gizmo', 'gizmo', '', false]]);
    });

    await t('a Question is filed with the fields its settings ask for, at its start status, under its own prefix', async () => {
        const without = await post(`${EV}/backlog`, { title: 'Who pays for the bulbs?', type: 'question', parent: 1, actor: 'alice' });
        assert.equal(without.status, 400, JSON.stringify(without.body));
        assert.equal(without.body.error, 'Asked by is required.');
        const made = await post(`${EV}/backlog`, { title: 'Who pays for the bulbs?', type: 'question', parent: 1,
            fields: { asked_by: 'Eve' }, actor: 'alice' });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        const { item } = await get(`${EV}/backlog/${made.body.item.id}`);
        assert.deepEqual([item.type, item.status, item.parent, item.fields?.asked_by], ['question', 'open', 1, 'Eve']);
        assert.ok(existsSync(join(everywhere, 'backlog', `Q-${String(item.id).padStart(4, '0')}.md`)), 'not filed as Q-');
        const bug = await post(`${EV}/bugs`, { title: 'Power cut', type: 'incident', severity: 'high', actor: 'alice' });
        assert.equal(bug.status, 200, JSON.stringify(bug.body));
        assert.equal(bug.body.bug.status, 'open');
        assert.ok(existsSync(join(everywhere, 'bugs', `INC-${String(bug.body.bug.id).padStart(4, '0')}.md`)), 'not filed as INC-');
    });

    await t('a record of a retired type still opens by the id a saved tab holds, and an ordinary save keeps its type', async () => {
        const { item } = await get(`${EV}/backlog/3`);
        assert.deepEqual([item.type, item.title, item.status], ['idea', 'Brighter lights', 'open']);
        const saved = await post(`${EV}/backlog/3`, { title: 'Brighter lights, please', type: 'idea', actor: 'alice' });
        assert.equal(saved.status, 200, JSON.stringify(saved.body));
        assert.equal((await get(`${EV}/backlog/3`)).item.type, 'idea');
        assert.match(readFileSync(join(everywhere, 'backlog', 'IDEA-0003.md'), 'utf8'), /^type: idea$/m);
    });

    await t('a dashboard reads the moves of a type of the project\'s own through its own statuses', async () => {
        const moved = await post(`${EV}/backlog/2`, { status: 'answered', resolution: 'answered', actor: 'alice' });
        assert.equal(moved.status, 200, JSON.stringify(moved.body));
        const { history } = await get(`${EV}/dashboards/status_history?store=backlog`);
        assert.ok(history['2'].some((h) => h.from === 'answering' && h.to === 'answered'), JSON.stringify(history['2']));
        const bugs = await post(`${EV}/bugs/2`, { status: 'resolved', actor: 'alice' });
        assert.equal(bugs.status, 200, JSON.stringify(bugs.body));
        const bugHistory = (await get(`${EV}/dashboards/status_history?store=bugs`)).history;
        assert.ok(bugHistory['2'].some((h) => h.from === 'mitigated' && h.to === 'resolved'), JSON.stringify(bugHistory['2']));
    });

    /* ── STORY-0071: retype and convert across types of the project's own ── */

    const RT = '/p/retype/api';
    const rtFile = (store, name) => join(retyping, store, name);
    const rtText = (store, name) => readFileSync(rtFile(store, name), 'utf8');

    await t('a Question being answered, retyped to a story, is in progress — and back, being answered again', async () => {
        const r = await post(`${RT}/backlog/1`, { type: 'story', actor: 'alice' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.deepEqual([r.body.item.type, r.body.item.status], ['story', 'in-progress'], 'work → work');
        // The file follows the type's prefix.
        assert.ok(existsSync(rtFile('backlog', 'STORY-0001.md')) && !existsSync(rtFile('backlog', 'Q-0001.md')), 'not renamed');
        // The move is in its history, though no `status` key was sent.
        assert.match(rtText('backlog', 'STORY-0001.md'), /· alice · status: answering -> in-progress$/m);
        // Nothing is lost: a story has no `asked_by`, and the value stays in the file.
        assert.match(rtText('backlog', 'STORY-0001.md'), /^asked_by: Dana$/m);
        assert.equal((await get(`${RT}/backlog/1`)).item.fields?.asked_by, 'Dana');
        const back = await post(`${RT}/backlog/1`, { type: 'question', actor: 'alice' });
        assert.equal(back.status, 200, JSON.stringify(back.body));
        assert.deepEqual([back.body.item.type, back.body.item.status, back.body.item.fields?.asked_by], ['question', 'answering', 'Dana']);
        assert.ok(existsSync(rtFile('backlog', 'Q-0001.md')) && !existsSync(rtFile('backlog', 'STORY-0001.md')));
    });

    await t('a status with no match goes to the start, unless the client chose where (statusMap)', async () => {
        // Pondering plays no part and is active: a story's start.
        const guess = await post(`${RT}/backlog/2`, { type: 'story', actor: 'alice' });
        assert.equal(guess.status, 200, JSON.stringify(guess.body));
        assert.equal(guess.body.item.status, 'draft');
        // The client asked the user, and sends the answer.
        const chosen = await post(`${RT}/backlog/6`, { type: 'story', statusMap: { pondering: 'refined', open: 'review' }, actor: 'alice' });
        assert.equal(chosen.status, 200, JSON.stringify(chosen.body));
        assert.deepEqual([chosen.body.item.type, chosen.body.item.status], ['story', 'refined'], 'an entry for another status is ignored');
        // A status the new type does not have is refused before anything is written.
        const before = rtText('backlog', 'Q-0003.md');
        const bad = await post(`${RT}/backlog/3`, { type: 'task', statusMap: { 'waiting-on-them': 'review' }, actor: 'alice' });
        assert.equal(bad.status, 400, JSON.stringify(bad.body));
        assert.equal(bad.body.error, "statusMap sends 'waiting-on-them' to 'review', but a task cannot be 'review' — its statuses are draft, in-progress, done, dropped");
        assert.equal(rtText('backlog', 'Q-0003.md'), before, 'the refused retype wrote something');
        // A status the new type HAS is kept, whatever the map says.
        const kept = await post(`${RT}/backlog/4`, { type: 'task', statusMap: { 'in-progress': 'draft' }, actor: 'alice' });
        assert.equal(kept.status, 200, JSON.stringify(kept.body));
        assert.equal(kept.body.item.status, 'in-progress');
        assert.equal((await post(`${RT}/backlog/4`, { type: 'story', actor: 'alice' })).status, 200);
    });

    await t('a bug retyped into a type of its own lands by role and moves to its prefix; back again too', async () => {
        // The bug mask re-sends the status on every save: it is the status the bug stood in.
        const r = await post(`${RT}/bugs/1`, { type: 'incident', status: 'investigation', actor: 'alice' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.deepEqual([r.body.bug.type, r.body.bug.status], ['incident', 'triage'], 'work → work');
        assert.ok(existsSync(rtFile('bugs', 'INC-0001.md')) && !existsSync(rtFile('bugs', 'BUG-0001.md')), 'not renamed to INC');
        assert.match(rtText('bugs', 'INC-0001.md'), /· alice · status: investigation -> triage$/m);
        const back = await post(`${RT}/bugs/1`, { type: 'bug', status: 'triage', actor: 'alice' });
        assert.equal(back.status, 200, JSON.stringify(back.body));
        assert.deepEqual([back.body.bug.type, back.body.bug.status], ['bug', 'investigation']);
        assert.ok(existsSync(rtFile('bugs', 'BUG-0001.md')) && !existsSync(rtFile('bugs', 'INC-0001.md')), 'not renamed back to BUG');
        // Out of an incident into a bug type, its own field's value stays in the file.
        const inc = await post(`${RT}/bugs/2`, { type: 'regression', status: 'triage', actor: 'alice' });
        assert.equal(inc.status, 200, JSON.stringify(inc.body));
        assert.deepEqual([inc.body.bug.type, inc.body.bug.status], ['regression', 'investigation']);
        assert.match(rtText('bugs', 'BUG-0002.md'), /^asked_by: Ops$/m);
        // Between the built-in types, which share the prefix, nothing moves.
        assert.equal((await post(`${RT}/bugs/4`, { type: 'regression', status: 'investigation', actor: 'alice' })).status, 200);
        assert.ok(existsSync(rtFile('bugs', 'BUG-0004.md')));
        assert.equal((await get(`${RT}/bugs/4`)).bug.status, 'investigation');
    });

    await t('a bug status with no match in the new type takes the statusMap, else the start; a moved one is still checked', async () => {
        // Testing is review, which an incident lacks, and active: its start …
        const guessed = await post(`${RT}/bugs/3`, { type: 'incident', status: 'testing', actor: 'alice' });
        assert.equal(guessed.status, 200, JSON.stringify(guessed.body));
        assert.equal(guessed.body.bug.status, 'open');
        assert.equal((await post(`${RT}/bugs/3`, { type: 'bug', status: 'open', actor: 'alice' })).status, 200);
        assert.equal((await post(`${RT}/bugs/3`, { status: 'testing', actor: 'alice' })).status, 200);
        // … or where the client chose.
        const chosen = await post(`${RT}/bugs/3`, { type: 'incident', status: 'testing', statusMap: { testing: 'mitigated' }, actor: 'alice' });
        assert.equal(chosen.status, 200, JSON.stringify(chosen.body));
        assert.equal(chosen.body.bug.status, 'mitigated');
        const bad = await post(`${RT}/bugs/4`, { type: 'incident', status: 'investigation', statusMap: { investigation: 'closed' }, actor: 'alice' });
        assert.equal(bad.status, 400, JSON.stringify(bad.body));
        assert.match(bad.body.error, /an incident cannot be 'closed' — its statuses are open, triage, mitigated, resolved/);
        // A status the patch MOVES the bug to is the client's own, and still refused when the type lacks it.
        const moved = await post(`${RT}/bugs/4`, { type: 'incident', status: 'testing', actor: 'alice' });
        assert.equal(moved.status, 400, JSON.stringify(moved.body));
        assert.match(moved.body.error, /An incident cannot be 'testing'/);
        assert.ok(existsSync(rtFile('bugs', 'BUG-0004.md')), 'a refused retype renamed the file');
    });

    await t('convert offers the other store\'s types of the project\'s own, and maps the status when one is involved', async () => {
        // A Question waiting on them becomes an Incident waiting too (by category), carrying its field.
        const c = await post(`${RT}/convert`, { from: 'Q-0003', type: 'incident', actor: 'alice' });
        assert.equal(c.status, 200, JSON.stringify(c.body));
        const inc = (await get(`${RT}/bugs/${c.body.created.id}`)).bug;
        assert.deepEqual([inc.type, inc.status, inc.fields?.asked_by], ['incident', 'mitigated', 'Eve']);
        assert.ok(existsSync(rtFile('bugs', `INC-${String(c.body.created.id).padStart(4, '0')}.md`)), 'not filed as INC');
        // The original keeps every value it had, and is put down.
        assert.match(rtText('backlog', 'Q-0003.md'), /^asked_by: Eve$/m);
        assert.equal((await get(`${RT}/backlog/3`)).item.status, 'dropped');
        // A Question being answered becomes a bug under investigation (work → work);
        // a bug has no `asked_by`, so its value is listed in the conversion comment.
        const w = await post(`${RT}/convert`, { from: 'Q-0005', type: 'bug', actor: 'alice' });
        assert.equal(w.status, 200, JSON.stringify(w.body));
        const bug = (await get(`${RT}/bugs/${w.body.created.id}`)).bug;
        assert.equal(bug.status, 'investigation');
        const bugText = rtText('bugs', `BUG-${String(w.body.created.id).padStart(4, '0')}.md`);
        assert.match(bugText, /Values with no field here:[\s\S]*- asked_by: Sam/);
        assert.match(rtText('backlog', 'Q-0005.md'), /^asked_by: Sam$/m);
        // An Incident in triage, back to the backlog as a Question: being answered.
        const q = await post(`${RT}/convert`, { from: `INC-${String(c.body.created.id).padStart(4, '0')}`, type: 'question', actor: 'alice' });
        assert.equal(q.status, 200, JSON.stringify(q.body));
        assert.deepEqual((({ type, status }) => [type, status])((await get(`${RT}/backlog/${q.body.created.id}`)).item),
            ['question', 'waiting-on-them'], 'mitigated waits, and so does the Question');
    });

    await t('convert takes the client\'s statusMap, refuses a status the type lacks, and leaves built-ins at the start', async () => {
        const made = (await post(`${RT}/backlog`, { title: 'Ponder this', type: 'question', status: 'pondering', actor: 'alice' })).body.item;
        const ref = `Q-${String(made.id).padStart(4, '0')}`;
        const before = rtText('backlog', `${ref}.md`);
        const bad = await post(`${RT}/convert`, { from: ref, type: 'bug', statusMap: { pondering: 'nope' }, actor: 'alice' });
        assert.equal(bad.status, 400, JSON.stringify(bad.body));
        assert.match(bad.body.error, /^statusMap sends 'pondering' to 'nope', but a bug cannot be 'nope' — its statuses are open, investigation, testing, closed$/);
        assert.equal(rtText('backlog', `${ref}.md`), before, 'the refused convert wrote something');
        const chosen = await post(`${RT}/convert`, { from: ref, type: 'bug', statusMap: { pondering: 'testing' }, actor: 'alice' });
        assert.equal(chosen.status, 200, JSON.stringify(chosen.body));
        assert.equal((await get(`${RT}/bugs/${chosen.body.created.id}`)).bug.status, 'testing');
        // Built-in to built-in: the start, as a convert always filed it.
        const story = await post(`${RT}/convert`, { from: 'STORY-0004', type: 'bug', actor: 'alice' });
        assert.equal(story.status, 200, JSON.stringify(story.body));
        assert.equal((await get(`${RT}/bugs/${story.body.created.id}`)).bug.status, 'open', 'a story in progress still files as an open bug');
        // The map is read only where there is something to map, as on a retype.
        // A status the new type has is kept: an open Question is an open Incident.
        const open = (await post(`${RT}/backlog`, { title: 'Open question', type: 'question', status: 'open', actor: 'alice' })).body.item;
        const kept = await post(`${RT}/convert`, { from: `Q-${String(open.id).padStart(4, '0')}`, type: 'incident',
            statusMap: { open: 'triage' }, actor: 'alice' });
        assert.equal(kept.status, 200, JSON.stringify(kept.body));
        assert.equal((await get(`${RT}/bugs/${kept.body.created.id}`)).bug.status, 'open', 'a status the incident has was mapped away');
        // Between built-ins the start stays the start, whatever the client sends.
        const plain = (await post(`${RT}/backlog`, { title: 'Built in', type: 'story', status: 'in-progress', actor: 'alice' })).body.item;
        const started = await post(`${RT}/convert`, { from: `STORY-${String(plain.id).padStart(4, '0')}`, type: 'bug',
            statusMap: { 'in-progress': 'testing' }, actor: 'alice' });
        assert.equal(started.status, 200, JSON.stringify(started.body));
        assert.equal((await get(`${RT}/bugs/${started.body.created.id}`)).bug.status, 'open', 'a built-in convert took the statusMap');
    });

    /* ── STORY-0073: the built-in types are editable ─────────────────── */

    const B = '/p/builtin/api';
    const bProject = () => JSON.parse(readFileSync(join(builtin, '.bugdesk', 'project.json'), 'utf8'));
    const MAINTENANCE = { label: 'Maintenance', plural: 'Maintenance jobs', icon: 'build_circle', color: '#336699',
        fields: [], hidden: [], statuses: [],
        overrides: { testing: { removed: true }, open: { label: 'New' }, investigation: { label: 'Doing' } } };

    await t('taking a built-in status off a type is refused while records hold it, naming how many', async () => {
        const r = await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE }, backlog: {} } });
        assert.equal(r.status, 409, JSON.stringify(r.body));
        assert.match(r.body.error, /^Chore: Testing cannot be removed — 1 chore still holds it\. Move it to another status first, or keep the status\.$/m);
        assert.doesNotMatch(r.body.error, /bug/i, 'a bug in testing was counted as a chore');
        const story = await post(`${B}/project/schema`, { schema: { bugs: {}, backlog: { story: { fields: [], hidden: [], statuses: [],
            overrides: { review: { removed: true }, draft: { removed: true }, refined: { role: 'start' } } } } } });
        assert.equal(story.status, 409, JSON.stringify(story.body));
        assert.match(story.body.error, /Story: Review cannot be removed — 1 story still holds it/);
        assert.match(story.body.error, /Story: Draft cannot be removed — 1 story still holds it/);
        assert.equal(existsSync(join(builtin, '.bugdesk', 'project.json')) && 'schema' in bProject(), false, 'a refused save wrote the schema');
    });

    await t('Chore is relabelled Maintenance and walks open → investigation → closed; the file says only what changed', async () => {
        // The chore in testing is closed first: nothing rewrites it.
        assert.equal((await post(`${B}/bugs/1`, { status: 'closed', resolution: 'fixed', actor: 'alice' })).status, 200);
        const r = await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE }, backlog: {} } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const saved = bProject().schema.bugs.task;
        assert.deepEqual([saved.label, saved.plural, saved.icon, saved.color, 'custom' in saved, 'retired' in saved],
            ['Maintenance', 'Maintenance jobs', 'build_circle', '#336699', false, false]);
        assert.deepEqual(saved.overrides, { testing: { removed: true }, open: { label: 'New' }, investigation: { label: 'Doing' } });
        const table = await get(`${B}/project/schema`);
        const task = typeOf(table, 'bugs', 'task');
        assert.deepEqual([task.label, task.plural, task.icon, task.color, task.custom, task.retired],
            ['Maintenance', 'Maintenance jobs', 'build_circle', '#336699', false, false]);
        assert.deepEqual(task.statuses.map((x) => [x.name, x.label, x.role]),
            [['open', 'New', 'start'], ['investigation', 'Doing', 'work'], ['closed', 'Closed', 'done']]);
        assert.deepEqual(task.ladder, ['open', 'investigation', 'closed']);
        assert.deepEqual(task.removed, ['testing']);
        assert.deepEqual(table.warnings, []);
        // Every other bug type keeps its own.
        assert.deepEqual(names(typeOf(table, 'bugs', 'bug').statuses), ['open', 'investigation', 'testing', 'closed']);
        assert.equal('removed' in typeOf(table, 'bugs', 'bug'), false);
        // A closed chore stands on its last chevron, the third.
        const list = (await get(`${B}/bugs`)).bugs;
        assert.equal(list.find((b) => b.id === 1).stage, 2);
        assert.equal(list.find((b) => b.id === 3).stage, 2, 'a bug in testing moved');
    });

    await t('the claim and the handback go through the roles: a new chore starts at New, is claimed into Doing, and no move goes to testing', async () => {
        const made = await post(`${B}/bugs`, { title: 'Clean the cache', type: 'task', actor: 'alice' });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        const id = made.body.bug.id;
        assert.equal((await get(`${B}/bugs/${id}`)).bug.status, 'open');
        // Claim: into the type's work status, as the skills say.
        const claim = await post(`${B}/bugs/${id}`, { status: 'investigation', assignee: 'alice_agent', actor: 'alice_agent' });
        assert.equal(claim.status, 200, JSON.stringify(claim.body));
        // Handback: a type with no review stays at work, reassigned.
        const hand = await post(`${B}/bugs/${id}`, { assignee: 'norman', comment: 'Done, have a look.', actor: 'alice_agent' });
        assert.equal(hand.status, 200, JSON.stringify(hand.body));
        assert.deepEqual([(await get(`${B}/bugs/${id}`)).bug.status, (await get(`${B}/bugs/${id}`)).bug.assignee], ['investigation', 'norman']);
        // Testing is no status of a Maintenance job any more.
        const testing = await post(`${B}/bugs/${id}`, { status: 'testing', actor: 'alice' });
        assert.equal(testing.status, 400, JSON.stringify(testing.body));
        assert.match(testing.body.error, /A maintenance cannot be 'testing' any more — it was taken off the type in Settings › Record types\. Its statuses are open, investigation, closed/);
        // A bug still can, as lenient as ever.
        assert.equal((await post(`${B}/bugs/3`, { status: 'investigation', actor: 'alice' })).status, 200);
        assert.equal((await post(`${B}/bugs/3`, { status: 'testing', actor: 'alice' })).status, 200);
    });

    await t('moving a role keeps the claim with it: work given to a status of the project\'s own, investigation taken off', async () => {
        const doing = { ...MAINTENANCE,
            statuses: [{ name: 'doing', label: 'Doing', category: 'active', after: 'open', role: 'work' }],
            overrides: { ...MAINTENANCE.overrides, investigation: { removed: true } } };
        // Two chores stand in investigation now: refused, counted.
        const held = await post(`${B}/project/schema`, { schema: { bugs: { task: doing }, backlog: {} } });
        assert.equal(held.status, 409, JSON.stringify(held.body));
        assert.match(held.body.error, /Maintenance: Doing cannot be removed — 2 maintenance jobs still hold it\. Move them to another status first/);
        // Closed, they hold it no longer: the save goes through, and the claim
        // follows the role to `doing`.
        for (const b of (await get(`${B}/bugs`)).bugs.filter((x) => x.type === 'task' && x.status === 'investigation')) {
            assert.equal((await post(`${B}/bugs/${b.id}`, { status: 'closed', resolution: 'fixed', actor: 'alice' })).status, 200);
        }
        const r = await post(`${B}/project/schema`, { schema: { bugs: { task: doing }, backlog: {} } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const task = typeOf(await get(`${B}/project/schema`), 'bugs', 'task');
        assert.deepEqual(task.statuses.map((x) => [x.name, x.role]), [['open', 'start'], ['doing', 'work'], ['closed', 'done']]);
        const made = (await post(`${B}/bugs`, { title: 'Prune the branches', type: 'task', actor: 'alice' })).body.bug;
        assert.equal((await post(`${B}/bugs/${made.id}`, { status: 'doing', assignee: 'alice_agent', actor: 'alice_agent' })).status, 200);
        const old = await post(`${B}/bugs/${made.id}`, { status: 'investigation', actor: 'alice' });
        assert.equal(old.status, 400, JSON.stringify(old.body));
        assert.equal((await post(`${B}/bugs/${made.id}`, { status: 'closed', resolution: 'fixed', actor: 'alice' })).status, 200);
        // Back as it was: using a status again is never refused.
        assert.equal((await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE }, backlog: {} } })).status, 200);
    });

    await t('a lifecycle left with no start, or a built-in status given another category, is refused', async () => {
        const noStart = await post(`${B}/project/schema`, { schema: { bugs: { task: { ...MAINTENANCE,
            overrides: { ...MAINTENANCE.overrides, open: { removed: true } } } }, backlog: {} } });
        assert.equal(noStart.status, 400, JSON.stringify(noStart.body));
        assert.match(noStart.body.error, /Maintenance has no start status/);
        const cat = await post(`${B}/project/schema`, { schema: { bugs: { task: { ...MAINTENANCE,
            overrides: { ...MAINTENANCE.overrides, investigation: { category: 'waiting' } } } }, backlog: {} } });
        assert.equal(cat.status, 400, JSON.stringify(cat.body));
        assert.match(cat.body.error, /a built-in status keeps what it counts as/);
        const clash = await post(`${B}/project/schema`, { schema: { bugs: { task: { ...MAINTENANCE, label: 'Bug' } }, backlog: {} } });
        assert.equal(clash.status, 400, JSON.stringify(clash.body));
        assert.match(clash.body.error, /the label 'Bug' is already the label of 'bug'/);
        assert.equal(bProject().schema.bugs.task.label, 'Maintenance', 'a refused save changed the file');
    });

    await t('a built-in type can be retired, never all of a store; its records still read and edit', async () => {
        const off = await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE,
            regression: { retired: true, fields: [], hidden: [], statuses: [] } }, backlog: {} } });
        assert.equal(off.status, 200, JSON.stringify(off.body));
        assert.equal(typeOf(await get(`${B}/project/schema`), 'bugs', 'regression').retired, true);
        const filed = await post(`${B}/bugs`, { title: 'Again', type: 'regression' });
        assert.equal(filed.status, 400);
        assert.match(filed.body.error, /^Regression is retired, so no new regressions can be made/);
        const retype = await post(`${B}/bugs/3`, { type: 'regression', actor: 'alice' });
        assert.equal(retype.status, 400, JSON.stringify(retype.body));
        assert.equal((await post(`${B}/bugs/4`, { title: 'An old regression, renamed', actor: 'alice' })).status, 200);
        assert.equal((await get(`${B}/bugs/4`)).bug.type, 'regression');
        const all = await post(`${B}/project/schema`, { schema: { bugs: {
            task: { ...MAINTENANCE, retired: true }, regression: { retired: true }, bug: { retired: true } }, backlog: {} } });
        assert.equal(all.status, 400, JSON.stringify(all.body));
        assert.match(all.body.error, /Every bug type is retired/);
        // Restored: an entry that says nothing is the seed again.
        assert.equal((await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE }, backlog: {} } })).status, 200);
        assert.equal(typeOf(await get(`${B}/project/schema`), 'bugs', 'regression').retired, false);
        assert.equal('regression' in bProject().schema.bugs, false);
    });

    await t('a story left standing in a status its type no longer walks still reads and saves; nothing moves into it', async () => {
        assert.equal((await post(`${B}/backlog/1`, { status: 'in-progress', actor: 'alice' })).status, 200);
        const r = await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE },
            backlog: { story: { fields: [], hidden: [], statuses: [], overrides: { review: { removed: true }, refined: { label: 'Ready' } } } } } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const story = typeOf(await get(`${B}/project/schema`), 'backlog', 'story');
        assert.deepEqual(story.ladder, ['draft', 'refined', 'in-progress', 'done']);
        assert.equal(story.statuses.find((x) => x.name === 'refined').label, 'Ready');
        // A pull brings a story in review.
        writeFileSync(join(builtin, 'backlog', 'STORY-0009.md'), record({ id: 9, type: 'story', title: '"Pulled in review"', status: 'review' }));
        await new Promise((res) => setTimeout(res, 300));
        const pulled = (await get(`${B}/backlog/9`)).item;
        assert.deepEqual([pulled.type, pulled.status], ['story', 'review']);
        const kept = await post(`${B}/backlog/9`, { title: 'Pulled in review, renamed', status: 'review', actor: 'alice' });
        assert.equal(kept.status, 200, JSON.stringify(kept.body));
        const into = await post(`${B}/backlog/2`, { status: 'review', actor: 'alice' });
        assert.equal(into.status, 400, JSON.stringify(into.body));
        assert.match(into.body.error, /a story cannot be 'review' — its lifecycle is draft → refined → in-progress → done/);
        // A new story still starts at draft, and a task is untouched.
        const made = await post(`${B}/backlog`, { title: 'Fresh', type: 'story', actor: 'alice' });
        assert.equal(made.body.item.status, 'draft');
        // The removal stays while a record holds it; a save of something else is not stopped.
        const other = await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE },
            backlog: { story: { fields: [], hidden: ['points'], statuses: [], overrides: { review: { removed: true }, refined: { label: 'Ready' } } } } } });
        assert.equal(other.status, 200, JSON.stringify(other.body));
        // Using it again is never refused.
        const back = await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE }, backlog: {} } });
        assert.equal(back.status, 200, JSON.stringify(back.body));
        assert.deepEqual(typeOf(await get(`${B}/project/schema`), 'backlog', 'story').ladder, ['draft', 'refined', 'in-progress', 'review', 'done']);
    });

    await t('a story already in a removed status keeps it whatever order the patch names its type and status in', async () => {
        assert.equal((await post(`${B}/backlog/9`, { status: 'in-progress', actor: 'alice' })).status, 200);
        const r = await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE },
            backlog: { story: { fields: [], hidden: [], statuses: [], overrides: { review: { removed: true } } } } } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        writeFileSync(join(builtin, 'backlog', 'STORY-0009.md'), record({ id: 9, type: 'story', title: '"Pulled in review"', status: 'review' }));
        await new Promise((res) => setTimeout(res, 300));
        // `type` first: the unchanged type is no retype.
        const typeFirst = await post(`${B}/backlog/9`, { type: 'story', status: 'review', title: 'Type first', actor: 'alice' });
        assert.equal(typeFirst.status, 200, JSON.stringify(typeFirst.body));
        const statusFirst = await post(`${B}/backlog/9`, { status: 'review', type: 'story', title: 'Status first', actor: 'alice' });
        assert.equal(statusFirst.status, 200, JSON.stringify(statusFirst.body));
        assert.equal((await get(`${B}/backlog/9`)).item.status, 'review');
        // Moving it in from elsewhere is still refused, whichever key comes first.
        const into = await post(`${B}/backlog/2`, { type: 'story', status: 'review', actor: 'alice' });
        assert.equal(into.status, 400, JSON.stringify(into.body));
        assert.equal((await post(`${B}/backlog/9`, { status: 'in-progress', actor: 'alice' })).status, 200);
        assert.equal((await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE }, backlog: {} } })).status, 200);
    });

    await t('a workflow naming a status a type took off still saves: its rows are kept as written, only hidden', async () => {
        // Story's moves and actions customised while it walks review …
        const workflow = {
            flows: [{ id: 'approve', label: 'Approve', store: 'backlog', types: ['story'], flow: graph(toStatus('review')) }],
            types: { backlog: { story: [
                { id: 'approve', label: 'Approve', when: ['review'], flow: 'approve' },
                { id: 'nudge', label: 'Nudge', when: ['in-progress'] },
            ] }, bugs: { task: [{ id: 'test', label: 'Test it', when: ['testing'] }] } },
            backlog: { story: { moves: [{ from: 'in-progress', label: 'Send to review', to: 'review' },
                                        { from: 'review', label: 'Accept', to: 'done' }] } },
            bugs: { moves: [{ from: 'investigation', label: 'Hand to testing', to: 'testing' }] },
        };
        const before = await post(`${B}/project/workflow`, { workflow });
        assert.equal(before.status, 200, JSON.stringify(before.body));
        // … then review taken off Story and testing off Chore, with no record in either.
        const removed = await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE },
            backlog: { story: { fields: [], hidden: [], statuses: [], overrides: { review: { removed: true } } } } } });
        assert.equal(removed.status, 200, JSON.stringify(removed.body));
        assert.deepEqual(typeOf(await get(`${B}/project/schema`), 'bugs', 'task').removed, ['testing']);
        // An unrelated edit of the workflow still saves, its rows naming the removed statuses with it.
        workflow.types.backlog.story[1].label = 'Nudge the owner';
        const after = await post(`${B}/project/workflow`, { workflow });
        assert.equal(after.status, 200, JSON.stringify(after.body));
        assert.deepEqual(after.body.workflow.backlog.story.moves.map((m) => m.to), ['review', 'done'], 'the rows stay as written');
        // A status no type ever walked is still refused.
        const typo = await post(`${B}/project/workflow`, { workflow: { types: { backlog: { story: [{ id: 'x', label: 'X', when: ['reveiw'] }] } } } });
        assert.equal(typo.status, 400, JSON.stringify(typo.body));
        assert.match(JSON.stringify(typo.body), /'X' is offered in 'reveiw', which is not a status of a story\./);
        assert.equal((await post(`${B}/project/workflow`, { workflow: {} })).status, 200);
        assert.equal((await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE }, backlog: {} } })).status, 200);
    });

    await t('a type that hides resolution keeps its Mark as duplicate, and a workflow saved before the field was hidden still saves', async () => {
        // The default duplicate action, as Settings › Workflow stores it for a task.
        const dup = { id: 'duplicate', label: 'Mark as duplicate and drop', when: ['draft', 'in-progress'],
            flow: graph(setField('r', 'resolution', 'duplicate'), toStatus('dropped')) };
        const sev = { id: 'sev', label: 'Raise severity', when: ['open'], flow: graph(setField('s', 'severity', 'high')) };
        const workflow = { types: { backlog: { task: [dup] } }, actions: { bugs: { task: [sev] } } };
        assert.equal((await post(`${B}/project/workflow`, { workflow })).status, 200);
        const hid = await post(`${B}/project/schema`, { schema: { bugs: { task: { ...MAINTENANCE, hidden: ['severity'] } },
            backlog: { task: { fields: [], hidden: ['resolution'], statuses: [] } } } });
        assert.equal(hid.status, 200, JSON.stringify(hid.body));
        // A save that changes only the bug store's list re-sends task's, and lands.
        const after = await post(`${B}/project/workflow`, { workflow: { ...workflow,
            types: { ...workflow.types, bugs: { bug: [{ id: 'nudge', label: 'Nudge', when: ['open'] }] } } } });
        assert.equal(after.status, 200, JSON.stringify(after.body));
        assert.equal((await post(`${B}/project/workflow`, { workflow: {} })).status, 200);
        assert.equal((await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE }, backlog: {} } })).status, 200);
    });

    await t('a status a type took off still counts as it did: a dropped task retyped lands finished, not at the start', async () => {
        const life = [{ name: 'asked', label: 'Asked', category: 'active', role: 'start' },
            { name: 'answered', label: 'Answered', category: 'finished', role: 'done' }];
        const r = await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE }, backlog: {
            task: { fields: [], hidden: [], statuses: [], overrides: { dropped: { removed: true } } },
            question: { custom: true, label: 'Question', plural: 'Questions', fields: [], hidden: [], statuses: life } } } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.deepEqual(typeOf(await get(`${B}/project/schema`), 'backlog', 'task').removed, ['dropped']);
        // A pull brings a dropped task.
        writeFileSync(join(builtin, 'backlog', 'TASK-0011.md'), record({ id: 11, type: 'task', title: '"Dropped by a pull"', status: 'dropped' }));
        await new Promise((res) => setTimeout(res, 300));
        assert.equal((await get(`${B}/backlog/11`)).item.status, 'dropped');
        const moved = await post(`${B}/backlog/11`, { type: 'question', actor: 'alice' });
        assert.equal(moved.status, 200, JSON.stringify(moved.body));
        assert.equal((await get(`${B}/backlog/11`)).item.status, 'answered', 'a dropped task was reopened by a retype');
        assert.equal((await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE }, backlog: {
            question: { custom: true, label: 'Question', plural: 'Questions', fields: [], hidden: [], statuses: life } } } })).status, 200);
    });

    await t('a finished record retyped to a type that lacks its status stays finished, never clamped to an active rung', async () => {
        const life = [{ name: 'asked', label: 'Asked', category: 'active', role: 'start' },
            { name: 'answered', label: 'Answered', category: 'finished', role: 'done' }];
        const question = { custom: true, label: 'Question', plural: 'Questions', fields: [], hidden: [], statuses: life };
        const decision = { custom: true, label: 'Decision', plural: 'Decisions', fields: [], hidden: [], statuses: [
            { name: 'draft', label: 'Draft', category: 'active', role: 'start' },
            { name: 'in-progress', label: 'In progress', category: 'active', role: 'work' },
            { name: 'decided', label: 'Decided', category: 'finished' }] };
        const r = await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE }, backlog: {
            task: { fields: [], hidden: [], statuses: [], overrides: { done: { removed: true } } }, question, decision } } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        writeFileSync(join(builtin, 'backlog', 'STORY-0012.md'), record({ id: 12, type: 'story', title: '"Shipped already"', status: 'done' }));
        writeFileSync(join(builtin, 'backlog', 'STORY-0013.md'), record({ id: 13, type: 'story', title: '"Settled already"', status: 'done' }));
        await new Promise((res) => setTimeout(res, 300));
        assert.equal((await get(`${B}/backlog/12`)).item.status, 'done');
        const toTask = await post(`${B}/backlog/12`, { type: 'task', actor: 'alice' });
        assert.equal(toTask.status, 200, JSON.stringify(toTask.body));
        assert.equal((await get(`${B}/backlog/12`)).item.status, 'dropped', 'a done story became an open task');
        const toDecision = await post(`${B}/backlog/13`, { type: 'decision', actor: 'alice' });
        assert.equal(toDecision.status, 200, JSON.stringify(toDecision.body));
        assert.equal((await get(`${B}/backlog/13`)).item.status, 'decided', 'a done story became an open decision');
        // Put task's done back; Decision now has a record, so it stays.
        assert.equal((await post(`${B}/project/schema`, { schema: { bugs: { task: MAINTENANCE }, backlog: { question, decision } } })).status, 200);
    });

    await t('a search hit says when a built-in type or status is relabelled; one left as seeded does not', async () => {
        const filed = await post(`${B}/bugs`, { title: 'Oil the hinges', type: 'task', actor: 'alice' });
        assert.equal(filed.status, 200, JSON.stringify(filed.body));
        const id = filed.body.bug?.id ?? filed.body.id;
        assert.equal((await post(`${B}/bugs/${id}`, { status: 'investigation', actor: 'alice' })).status, 200);
        const { results } = await get(`${B}/search?q=${encodeURIComponent('hinges')}`);
        const hit = results.find((x) => x.id === id && x.store === 'bugs');
        assert.ok(hit, JSON.stringify(results));
        assert.deepEqual([hit.type, hit.typeLabel, hit.typeRelabelled, hit.status, hit.statusLabel, hit.statusRelabelled, hit.custom],
            ['task', 'Maintenance', true, 'investigation', 'Doing', true, false]);
        const story = (await get(`${B}/search?q=${encodeURIComponent('draft')}`)).results.find((x) => x.store === 'backlog' && x.id === 2);
        assert.ok(story);
        assert.deepEqual([story.typeRelabelled, story.statusRelabelled], [false, false]);
    });

    /* ── STORY-0072: an agent works types it has never seen ──────────────
     *
     * No model runs here. `skill` below is the *Record types* section of
     * skills/bugs and skills/backlog written as code — what an agent with no
     * other instructions does with the table — and the bridge is then asked
     * what a person would see: that each file it wrote reads as the type and
     * status it meant, and that the UI's next ordinary save of it passes every
     * check. test-ui.mjs holds the skill text to the same rules. */

    const A = '/p/agents/api';
    const T = '/t/api';
    const agentsJson = join(agents, '.bugdesk', 'project.json');
    const trackerJson = join(trackerBase, 'config', 'project.json');
    const samePath = (a, b) => String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();

    const skill = {
        /** "Where the types are defined", read from project.json alone, as an
         *  agent does with no bridge running: a type of the project's own is its
         *  entry, and its prefix is in `numbering`, else its name in capitals. */
        fromFile(json, store) {
            const prefixes = json.numbering?.[store]?.prefix;
            return Object.entries(json.schema?.[store] || {}).filter(([, e]) => e.custom).map(([name, e]) => ({
                name, label: e.label, retired: !!e.retired,
                prefix: store === 'backlog'
                    ? prefixes?.[name] || name.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 12)
                    : (typeof prefixes === 'object' ? prefixes[name] || prefixes['*'] : prefixes) || 'BUG',
                statuses: e.statuses.map((s) => {
                    const r = s.category === 'finished' ? skill.settle(json, store, name, s.name) : {};
                    return { name: s.name, category: s.category, role: s.role || '',
                        ...(r.resolutions ? { resolutions: r.resolutions } : {}), ...(r.resolution ? { resolution: r.resolution } : {}) };
                }),
            }));
        },
        /** "Closing with a resolution the status allows", settled from
         *  project.json alone, for ANY finished status: the list is the
         *  status's own, or for a built-in one the seed's unless an override
         *  replaces it, `"*"` being the whole catalogue (undefined here); the
         *  default is the first the list allows of its own `resolution`, the
         *  seeded default, the store's word when it allows the whole
         *  catalogue, else the first word it lists. The seed is the skills'
         *  table, which test-ui.mjs holds to the UI's. */
        settle(json, store, type, status) {
            const SEED = { bugs: { closed: { list: undefined, def: 'fixed' } },
                           backlog: { done: { list: [], def: '' }, dropped: { list: undefined, def: 'wont-fix' } } };
            const entry = json.schema?.[store]?.[type] || {};
            const seed = !entry.custom ? SEED[store][status] : undefined;
            const own = seed ? entry.overrides?.[status] || {} : entry.statuses.find((s) => s.name === status);
            let list = seed && own.resolutions === undefined ? seed.list : own.resolutions;
            if (list === '*') list = undefined;
            const allows = (r) => !!r && (list === undefined || list.includes(r));
            const resolution = [own.resolution, seed?.def, list === undefined ? (store === 'bugs' ? 'fixed' : 'wont-fix') : list[0]]
                .find(allows) || '';
            return { resolutions: list, resolution };
        },
        /** "Find the type by what the user calls it"; a retired one is refused. */
        find(table, store, words) {
            const hits = table.recordTypes[store].filter((x) => [x.label, x.plural].some((l) => l.toLowerCase() === words.toLowerCase()));
            if (hits.length !== 1) return { problem: 'ask' };
            if (hits[0].retired) return { problem: `${hits[0].label} is retired` };
            return { type: hits[0] };
        },
        role: (type, role) => type.statuses.find((s) => s.role === role)?.name,
        /** "Walking it by role". */
        steps(type, store) {
            const role = (r) => skill.role(type, r);
            const firstFinished = type.statuses.find((s) => s.category === 'finished')?.name;
            const handback = role('review')
                ?? (type.custom ? role('work') : store === 'backlog' ? role('done') : role('work'));
            return { file: role('start'), claim: role('work'), handback, close: role('done') ?? firstFinished,
                     putDown: role('dropped') ?? role('done') };
        },
        /** "Closing with a resolution the status allows": the default, else
         *  none where the status asks none. */
        resolution(type, status, catalogue) {
            const s = type.statuses.find((x) => x.name === status);
            const allowed = s.resolutions ?? catalogue.map((r) => r.name);
            return allowed.length === 0 ? null : (s.resolution && allowed.includes(s.resolution) ? s.resolution : allowed[0]);
        },
        /** "Name the file by its type's prefix". */
        fileName: (type, id, pad) => `${type.prefix}-${String(id).padStart(pad, '0')}.md`,
        nextId(dir) {
            const ids = readdirSync(dir).map((f) => Number((f.match(/-(\d+)\.md$/) || [])[1] || 0));
            return Math.max(0, ...ids) + 1;
        },
    };

    /** The file, as the File format sections of the skills write it. */
    const itemFile = (front, sections) =>
        `---\n${Object.entries(front).map(([k, v]) => `${k}:${v === '' ? '' : ' ' + v}`).join('\n')}\n---\n\n${sections}`;
    const setLine = (text, key, value) => {
        const re = new RegExp(`^${key}:.*$`, 'm');
        const head = text.slice(0, text.indexOf('\n---', 4));
        return re.test(head) ? text.replace(re, `${key}: ${value}`) : text.replace(/^status:.*$/m, (m) => `${m}\n${key}: ${value}`);
    };
    /** A move, as the sequence makes one: frontmatter, two history lines, a comment. */
    const move = (text, me, { status, assignee, comment, note }) => {
        const was = { status: text.match(/^status: (.*)$/m)[1], assignee: (text.match(/^assignee:(.*)$/m)?.[1] || '').trim() };
        let out = text;
        const lines = [];
        if (status && status !== was.status) { out = setLine(out, 'status', status); lines.push(`- 2026-12-15 · ${me} · status: ${was.status} -> ${status}`); }
        if (assignee !== undefined && assignee !== was.assignee) { out = setLine(out, 'assignee', assignee); lines.push(`- 2026-12-15 · ${me} · assignee: ${was.assignee || '(unset)'} -> ${assignee}`); }
        out = setLine(out, 'updated', '2026-12-15T10:00Z');
        if (lines.length) {
            out = out.includes('## History\n')
                ? out.replace(/(## History\n\n(?:- .*\n)*)/, `$1${lines.join('\n')}\n`)
                : out.replace('## Comments', `## History\n\n${lines.join('\n')}\n\n## Comments`);
        }
        if (comment) out += `\n### 2026-12-15T10:00Z · ${me}${note ? ` (${note})` : ''}\n\n${comment}\n`;
        return out;
    };
    /** A custom value as its control shows it (custom_fields.js,
     *  normaliseForControl): a choice in the schema's own spelling, a yes/no as
     *  true or false. */
    const onForm = (f, raw) => {
        const v = String(raw ?? '').trim();
        if (!v) return '';
        if (f.type === 'bool') return /^(true|yes|1)$/i.test(v) ? 'true' : 'false';
        if (f.type === 'choice') return f.values.find((x) => x.toLowerCase() === v.toLowerCase()) || v;
        return v;
    };
    /** The `fields` a page posts. An ordinary Save sends what the section's
     *  collect() finds changed — which, for a value its control shows another
     *  way than the file holds it (`impact: High` against the choice `high`),
     *  is that value, so the agent's spelling reaches ApplyFields there too.
     *  `all` is the Save after somebody touched every field and put it back:
     *  each value goes to ApplyFields as the form holds it. */
    const formFields = (spec, values, { all = false } = {}) => Object.fromEntries(spec
        .map((f) => [f.name, onForm(f, values?.[f.name]), String(values?.[f.name] ?? '').trim()])
        .filter(([, shown, now]) => all ? shown !== '' : now !== shown)
        .map(([name, shown, now]) => [name, all ? shown : now]));
    const withFields = (patch, fields) => (Object.keys(fields).length ? { ...patch, fields } : patch);
    /** What the item page sends on a Save (backlog_pages.js): the form's keys,
     *  the custom fields as above, and no `resolution` — it goes only when it
     *  changed, and nothing on the form changed it. */
    const itemPageSave = (it, spec = [], opts) => withFields({ title: it.title, type: it.type, assignee: it.assignee, due: it.due || '',
        subsystem: it.subsystem || 'unsorted', labels: it.labels || [], parent: it.parent || 0,
        ...(it.type === 'decision' ? {} : { points: it.points || '' }) }, formFields(spec, it.fields, opts));
    /** What the bug page sends on a Save (pages.js), the same way. */
    const bugPageSave = (b, spec = [], opts) => withFields({ title: b.title, status: b.status, type: b.type, severity: b.severity,
        subsystem: b.subsystem || 'unsorted', assignee: b.assignee, labels: b.labels || [] }, formFields(spec, b.fields, opts));
    /** Every custom line of a file's frontmatter, as written. */
    const customLines = (text, spec) => spec.map((f) => text.match(new RegExp(`^${f.name}:.*$`, 'm'))?.[0] ?? null);

    const agentTable = await get(`${A}/project/schema`);
    const agentConfig = JSON.parse(readFileSync(agentsJson, 'utf8'));

    await t('GET /api/project/schema says which project.json it read, and the numbering a file name needs', async () => {
        assert.ok(samePath(agentTable.path, agentsJson), `${agentTable.path} is not ${agentsJson}`);
        assert.ok(samePath((await get(`${A}/project`)).path, agentTable.path), 'GET /api/project names another file');
        assert.equal(agentTable.numbering.backlog.pad, 4);
        assert.equal(agentTable.numbering.backlog.prefix.question, 'Q');
        assert.deepEqual(agentTable.numbering.bugs.prefix, { '*': 'BUG', incident: 'INC' });
        assert.deepEqual(agentTable.warnings, []);
        // Another project's answer names its own file, which is how the skill
        // tells a bridge serving somebody else from this one.
        assert.ok(!samePath((await get(`${P}/project/schema`)).path, agentsJson));
    });

    await t('the table read from project.json alone agrees with the bridge\'s, for every type of the project\'s own', () => {
        for (const store of ['bugs', 'backlog']) {
            const bridge = agentTable.recordTypes[store].filter((x) => x.custom).map((x) => ({
                name: x.name, label: x.label, retired: x.retired, prefix: x.prefix,
                statuses: x.statuses.map((s) => ({ name: s.name, category: s.category, role: s.role,
                    ...(s.resolutions ? { resolutions: s.resolutions } : {}), ...(s.resolution ? { resolution: s.resolution } : {}) })),
            }));
            assert.deepEqual(skill.fromFile(agentConfig, store), bridge, store);
        }
        assert.equal(typeOf(agentTable, 'backlog', 'decision').prefix, 'DECISION');
        assert.equal(typeOf(agentTable, 'backlog', 'architecture_decision').prefix, 'ARCHITECTURE');
    });

    await t('every finished status settles the same from project.json alone as from the bridge, built-in ones with overrides too', async () => {
        const check = (json, table) => {
            for (const store of ['bugs', 'backlog']) {
                for (const type of table.recordTypes[store]) {
                    for (const s of type.statuses.filter((x) => x.category === 'finished')) {
                        assert.deepEqual(skill.settle(json, store, type.name, s.name),
                            { resolutions: s.resolutions, resolution: s.resolution || '' }, `${store} ${type.name} ${s.name}`);
                    }
                }
            }
        };
        check(agentConfig, agentTable);
        // The cases the skills spell out: a narrowed list with no default takes
        // its first word, not the seed's; "*" turns "asks none" into any word.
        assert.equal(skill.settle(agentConfig, 'bugs', 'bug', 'closed').resolution, 'not-a-bug');
        assert.equal(skill.settle(agentConfig, 'backlog', 'story', 'dropped').resolution, 'duplicate');
        assert.deepEqual(skill.settle(agentConfig, 'backlog', 'task', 'done'), { resolutions: undefined, resolution: 'wont-fix' });
        assert.deepEqual(skill.settle(agentConfig, 'backlog', 'epic', 'done'), { resolutions: [], resolution: '' });
        // And the project the resolution stories were built on, as it stands now.
        check(JSON.parse(readFileSync(join(ends, '.bugdesk', 'project.json'), 'utf8')), await get('/p/ends/api/project/schema'));
    });
    await t('the tracker\'s table is served at /t/api/project/schema, from its own project.json', async () => {
        const r = await fetch(`${base}${T}/project/schema`);
        assert.equal(r.status, 200);
        const table = await r.json();
        assert.ok(samePath(table.path, trackerJson), `${table.path} is not ${trackerJson}`);
        assert.deepEqual(table.recordTypes.backlog.map((x) => x.name), ['project', 'epic', 'story', 'task', 'decision']);
        const decision = typeOf(table, 'backlog', 'decision');
        assert.deepEqual([decision.label, decision.prefix, decision.parents, decision.retired], ['Decision', 'DECISION', ['project'], false]);
        assert.deepEqual(skill.steps(decision, 'backlog'),
            { file: 'proposed', claim: 'debating', handback: 'debating', close: 'agreed', putDown: 'rejected' });
        assert.deepEqual(skill.fromFile(JSON.parse(readFileSync(trackerJson, 'utf8')), 'backlog').map((x) => x.prefix), ['DECISION']);
    });

    await t('a retired type is found and refused, and the bridge refuses it too', async () => {
        assert.deepEqual(skill.find(agentTable, 'backlog', 'idea'), { problem: 'Idea is retired' });
        assert.deepEqual(skill.find(agentTable, 'backlog', 'widget'), { problem: 'ask' });
        const r = await post(`${A}/backlog`, { title: 'More passkeys', type: 'idea', actor: 'norman_agent' });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        // Its existing record still reads and saves.
        const idea = (await get(`${A}/backlog/3`)).item;
        assert.equal(idea.type, 'idea');
        assert.equal((await post(`${A}/backlog/3`, itemPageSave(idea, agentTable.schema.backlog.idea.fields, { all: true }))).status, 200);
    });

    const workBacklog = async (words, extra, expect) => {
        const { type } = skill.find(agentTable, 'backlog', words);
        assert.ok(type, `no ${words}`);
        const steps = skill.steps(type, 'backlog');
        assert.deepEqual(steps, expect.steps);
        const dir = join(agents, 'backlog');
        const id = skill.nextId(dir);
        const file = skill.fileName(type, id, agentTable.numbering.backlog.pad);
        assert.equal(file, expect.file(id));
        const spec = agentTable.schema.backlog[type.name].fields;
        const required = spec.filter((f) => f.required);
        const path = join(dir, file);
        writeFileSync(path, itemFile({
            id, type: type.name, title: `"${extra.title}"`, status: steps.file, parent: extra.parent ?? '', phase: '',
            assignee: 'norman', reporter: 'dana', points: '', subsystem: 'auth', labels: '[]', links: '[]',
            ...Object.fromEntries(required.map((f) => [f.name, `"${extra.fields[f.name]}"`])),
            created: '2026-12-15', updated: '2026-12-15T09:00Z',
        }, `## Description\n\n${extra.title}.\n\n## Acceptance criteria\n\n_(not refined yet)_\n\n## Comments\n`));
        await new Promise((res) => setTimeout(res, 300));

        const read = async () => (await get(`${A}/backlog/${id}`)).item;
        const saves = async (label) => {
            const before = readFileSync(path, 'utf8');
            // The ordinary Save, then the one that sends every custom value back
            // through ApplyFields: both take the agent's file as it is.
            for (const all of [false, true]) {
                const it = await read();
                const sent = itemPageSave(it, spec, { all });
                if (all && spec.some((f) => it.fields?.[f.name])) assert.ok(sent.fields, `${label}: no fields sent`);
                const r = await post(`${A}/backlog/${id}`, sent);
                assert.equal(r.status, 200, `${label}: the UI's save was refused: ${JSON.stringify(r.body)}`);
            }
            const after = readFileSync(path, 'utf8');
            for (const k of ['type', 'status', 'assignee', 'reporter', 'resolution']) {
                assert.equal(after.match(new RegExp(`^${k}:(.*)$`, 'm'))?.[1], before.match(new RegExp(`^${k}:(.*)$`, 'm'))?.[1],
                    `${label}: the save changed ${k}`);
            }
            assert.deepEqual(customLines(after, spec), customLines(before, spec), `${label}: the save rewrote a field's line`);
            assert.equal((after.match(/^- 2026/gm) || []).length, (before.match(/^- 2026/gm) || []).length, `${label}: the save wrote history`);
        };

        let it = await read();
        assert.deepEqual([it.type, it.status, it.reporter], [type.name, steps.file, 'dana']);
        for (const f of required) assert.equal(it.fields[f.name], extra.fields[f.name]);
        await saves('filed');

        writeFileSync(path, move(readFileSync(path, 'utf8'), 'norman_agent', { status: steps.claim, assignee: 'norman_agent' }));
        it = await read();
        assert.deepEqual([it.status, it.assignee], [steps.claim, 'norman_agent']);
        assert.deepEqual(it.history.map((h) => [h.field, h.from, h.to]),
            [['status', steps.file, steps.claim], ['assignee', 'norman', 'norman_agent']]);
        await saves('claimed');

        writeFileSync(path, move(readFileSync(path, 'utf8'), 'norman_agent', { status: steps.handback, assignee: it.reporter,
            comment: 'Done what was asked.', note: steps.handback !== steps.claim ? `status: ${steps.claim} -> ${steps.handback}` : null }));
        it = await read();
        assert.deepEqual([it.status, it.assignee], [steps.handback, 'dana']);
        assert.equal(it.comments.at(-1).author, 'norman_agent');
        await saves('handed back');

        const resolution = skill.resolution(type, steps.close, agentTable.resolutions.backlog);
        assert.equal(resolution, expect.resolution);
        let closed = move(readFileSync(path, 'utf8'), 'dana', { status: steps.close, comment: 'Closing.', note: `status: ${steps.handback} -> ${steps.close}` });
        if (resolution) closed = setLine(closed, 'resolution', resolution);
        writeFileSync(path, closed);
        it = await read();
        assert.deepEqual([it.status, it.resolution || ''], [steps.close, resolution || '']);
        await saves('closed');
        return { id, type, steps };
    };

    await t('a Question is filed, claimed and handed back from the skill alone, and every step saves in the UI', async () => {
        const { id } = await workBacklog('question', { title: 'Which IdP do we start with', parent: 2, fields: { asked_by: 'Dana' } }, {
            steps: { file: 'open', claim: 'answering', handback: 'checking', close: 'answered', putDown: 'dropped' },
            file: (n) => `Q-${String(n).padStart(4, '0')}.md`, resolution: 'answered',
        });
        // A resolution the finished status does not allow is what the skill
        // forbids, and the bridge refuses it.
        const r = await post(`${A}/backlog/${id}`, { resolution: 'fixed', actor: 'dana' });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.equal((await get(`${A}/backlog/${id}`)).item.resolution, 'answered');
    });

    await t('a Decision files under its name, has no review, and is handed back at its work status', async () => {
        await workBacklog('decisions', { title: 'Keep the session cookie', fields: {} }, {
            steps: { file: 'proposed', claim: 'debating', handback: 'debating', close: 'agreed', putDown: 'rejected' },
            file: (n) => `DECISION-${String(n).padStart(4, '0')}.md`, resolution: null,
        });
    });

    await t('a duplicate of a Question goes to its dropped status, which allows `duplicate`', () => {
        const { type } = skill.find(agentTable, 'backlog', 'Question');
        const putDown = skill.steps(type, 'backlog').putDown;
        const allowed = type.statuses.find((s) => s.name === putDown).resolutions ?? agentTable.resolutions.backlog.map((x) => x.name);
        assert.equal(putDown, 'dropped');
        assert.ok(allowed.includes('duplicate'));
    });

    await t('an Incident is filed under INC, claimed into triage, handed back there, and resolved as fixed', async () => {
        const { type } = skill.find(agentTable, 'bugs', 'incident');
        const steps = skill.steps(type, 'bugs');
        assert.deepEqual(steps, { file: 'open', claim: 'triage', handback: 'triage', close: 'resolved', putDown: 'resolved' });
        const dir = join(agents, 'bugs');
        const id = skill.nextId(dir);
        const file = skill.fileName(type, id, agentTable.numbering.bugs.pad);
        assert.equal(file, `INC-${String(id).padStart(4, '0')}.md`);
        const path = join(dir, file);
        writeFileSync(path, itemFile({
            id, title: '"The lights went out"', status: steps.file, severity: 'high', type: 'incident', subsystem: 'power',
            assignee: 'norman', reporter: 'norman', labels: '[]', links: '[]', impact: 'high',
            created: '2026-12-15', updated: '2026-12-15T09:00Z',
        }, '## Description\n\nEverything is dark.\n\n## Comments\n'));
        await new Promise((res) => setTimeout(res, 300));
        const read = async () => (await get(`${A}/bugs/${id}`)).bug;
        const spec = agentTable.schema.bugs.incident.fields;
        assert.deepEqual(spec.map((f) => [f.name, f.type]), [['impact', 'choice']]);
        const saves = async (label) => {
            const before = readFileSync(path, 'utf8');
            for (const all of [false, true]) {
                const sent = bugPageSave(await read(), spec, { all });
                if (all) assert.deepEqual(sent.fields, { impact: 'high' }, label);
                const r = await post(`${A}/bugs/${id}`, sent);
                assert.equal(r.status, 200, `${label}: the UI's save was refused: ${JSON.stringify(r.body)}`);
            }
            const after = readFileSync(path, 'utf8');
            for (const k of ['type', 'status', 'assignee', 'resolution']) {
                assert.equal(after.match(new RegExp(`^${k}:(.*)$`, 'm'))?.[1], before.match(new RegExp(`^${k}:(.*)$`, 'm'))?.[1], `${label}: ${k}`);
            }
            assert.deepEqual(customLines(after, spec), customLines(before, spec), `${label}: the save rewrote impact`);
        };
        let b = await read();
        assert.deepEqual([b.type, b.status, b.fields.impact], ['incident', 'open', 'high']);
        await saves('filed');
        writeFileSync(path, move(readFileSync(path, 'utf8'), 'norman_agent', { status: steps.claim, assignee: 'norman_agent' }));
        await saves('claimed');
        writeFileSync(path, move(readFileSync(path, 'utf8'), 'norman_agent', { status: steps.handback, assignee: 'norman', comment: 'Mitigated by hand.' }));
        b = await read();
        assert.deepEqual([b.status, b.assignee], ['triage', 'norman']);
        await saves('handed back');
        const resolution = skill.resolution(type, steps.close, agentTable.resolutions.bugs);
        assert.equal(resolution, 'fixed');
        writeFileSync(path, setLine(move(readFileSync(path, 'utf8'), 'norman', { status: steps.close, comment: 'Back on.', note: 'status: triage -> resolved' }), 'resolution', resolution));
        b = await read();
        assert.deepEqual([b.status, b.resolution], ['resolved', 'fixed']);
        await saves('resolved');
        // The bridge refuses what the skill forbids: a word `resolved` does not allow.
        assert.equal((await post(`${A}/bugs/${id}`, { resolution: 'not-a-bug', actor: 'norman' })).status, 400);
    });

    await t('a Decision an agent files in the tracker reads there and saves from the tracker\'s page', async () => {
        const table = await get(`${T}/project/schema`);
        const { type } = skill.find(table, 'backlog', 'decision');
        const steps = skill.steps(type, 'backlog');
        const dir = join(trackerBase, 'tickets');
        const id = skill.nextId(dir);
        const path = join(dir, skill.fileName(type, id, table.numbering.backlog.pad));
        writeFileSync(path, itemFile({
            id, type: 'decision', title: '"Vendor signs the DPA"', status: steps.file, parent: 1, phase: '',
            assignee: 'priya', reporter: 'alice', due: '2026-12-20', points: '', subsystem: 'vendors', labels: '[]', links: '[]',
            created: '2026-12-15', updated: '2026-12-15T09:00Z',
        }, '## Description\n\nPriya owes a yes or a no.\n\n## Comments\n'));
        await new Promise((res) => setTimeout(res, 300));
        const it = (await get(`${T}/backlog/${id}`)).item;
        assert.deepEqual([it.type, it.status, it.parent, it.due], ['decision', 'proposed', 1, '2026-12-20']);
        const r = await post(`${T}/backlog/${id}`, itemPageSave(it, table.schema.backlog.decision.fields, { all: true }));
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await get(`${T}/backlog/${id}`)).item.status, 'proposed');
    });

    await t('a custom bug type\'s file with no type line is that type to every bug endpoint: fields, resolution, duplicate', async () => {
        const U = '/p/untyped/api';
        const file = (n) => readFileSync(join(untyped, 'bugs', n), 'utf8');
        assert.deepEqual(await Promise.all([7, 8, 9].map(async (n) => (await get(`${U}/bugs/${n}`)).bug.type)),
            ['incident', 'incident', 'incident']);
        // A field of the incident type is a field of this record.
        const field = await post(`${U}/bugs/8`, { fields: { impact: 'high' }, actor: 'alice' });
        assert.equal(field.status, 200, JSON.stringify(field.body));
        assert.match(file('INC-0008.md'), /^impact: "?high"?$/m);
        // A resolution is checked against the incident's resolved, which allows fixed or duplicate only.
        const res = await post(`${U}/bugs/7`, { resolution: 'wont-fix', actor: 'alice' });
        assert.equal(res.status, 400, JSON.stringify(res.body));
        assert.match(file('INC-0007.md'), /^resolution: fixed$/m, 'nothing was written');
        // A duplicate is put down in the incident's own done status, never a bug's `closed`.
        const dup = await post(`${U}/bugs/9/duplicate-of`, { target: '2', actor: 'alice' });
        assert.equal(dup.status, 200, JSON.stringify(dup.body));
        assert.deepEqual([dup.body.bug.type, dup.body.bug.status, dup.body.bug.resolution], ['incident', 'resolved', 'duplicate']);
        assert.doesNotMatch(file('INC-0009.md'), /^status: closed$/m);
    });

    await t('an unconfigured project still has exactly the built-in types', async () => {
        const table = await get(`${P}/project/schema`);
        assert.deepEqual(table.recordTypes.bugs.map((x) => x.name), ['bug', 'regression', 'task']);
        assert.deepEqual(table.recordTypes.backlog.map((x) => x.name), ['project', 'epic', 'story', 'task']);
        assert.equal(table.recordTypes.backlog.some((x) => x.custom), false);
        // STORY-0073: the built-ins as seeded, nothing taken off, nothing retired.
        const chore = typeOf(table, 'bugs', 'task');
        assert.deepEqual([chore.label, chore.plural, chore.icon, chore.color, chore.retired], ['Chore', 'Chores', 'build', '', false]);
        assert.equal(table.recordTypes.bugs.concat(table.recordTypes.backlog).some((x) => 'removed' in x || x.retired), false);
        assert.deepEqual(chore.statuses.map((x) => x.label), ['Open', 'Investigation', 'Testing', 'Closed']);
    });
    /* ── hand edits a read never loses by ─────────────────────────────── */

    const HE = '/p/handedits/api';
    const handFile = () => readFileSync(join(handedits, '.bugdesk', 'project.json'), 'utf8');

    await t('a resolution list left with nothing by its typos offers the whole catalogue, never none', async () => {
        const table = await get(`${HE}/project/schema`);
        assert.match(table.warnings.join('\n'), /won't fix/);
        const closed = statusIn(table, 'bugs', 'bug', 'closed');
        assert.equal(closed.resolutions, undefined, 'the whole catalogue');
        const r = await post(`${HE}/bugs/1`, { status: 'closed', resolution: 'fixed', actor: 'alice' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
    });

    await t('a prefix whose bug type left the schema by hand is still read, and its ids never handed out again', async () => {
        const inc = await fetch(`${base}${HE}/bugs/42`);
        assert.equal(inc.status, 200, 'INC-0042 still resolves');
        const made = await post(`${HE}/bugs`, { title: 'After the incident', type: 'bug' });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        assert.ok(made.body.bug.id > 42, `the next id is above INC-0042's, not ${made.body.bug.id}`);
    });

    await t('a schema save that names one store is not refused for what the other store already has, and leaves it as it is', async () => {
        const before = JSON.parse(handFile());
        const story = { fields: [{ name: 'origin', label: 'Origin', type: 'text', required: false, values: [] }] };
        const r = await post(`${HE}/project/schema`, { schema: { backlog: { story } }, resolutions: { backlog: [] } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const after = JSON.parse(handFile());
        assert.deepEqual(after.schema.bugs, before.schema.bugs, 'the bug store as the file had it');
        assert.deepEqual(after.resolutions.bugs, before.resolutions.bugs, 'the bug catalogue as the file had it');
        assert.equal(after.schema.backlog.story.fields[0].name, 'origin');
        // A save that names the bug store owns its problems, and is refused for them.
        const own = await post(`${HE}/project/schema`, { schema: after.schema });
        assert.equal(own.status, 400, JSON.stringify(own.body));
        assert.match(own.body.error, /won't fix/);
        const cat = await post(`${HE}/project/schema`, { schema: { backlog: after.schema.backlog }, resolutions: { bugs: before.resolutions.bugs } });
        assert.equal(cat.status, 400, JSON.stringify(cat.body));
    });

    await t('a retype maps a status both bug types took off, that the bug still stands in', async () => {
        const r = await post('/p/gone/api/bugs/4', { type: 'task', status: 'testing', actor: 'alice' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.bug.type, 'task');
        assert.notEqual(r.body.bug.status, 'testing');
    });

    /* ── Settings › Workflow's own flow for one action (STORY-0074) ──────── */

    await t('a flow copied for one action, as Settings › Workflow saves it, is taken by the bridge; the other bug types keep their moves', async () => {
        const W = '/p/wfpage/api';
        const ui = (f) => import(pathToFileURL(join(ROOT, 'ui', 'js', 'ticketdesk', f)).href);
        const model = await ui('workflow_model.js');
        const wfm = await ui('workflow.js');
        // The types the page lists on a project page (workflow_editor.js typesHere),
        // over the seed: nothing is configured here.
        const types = [['bugs', 'bug', 'Bugs'], ['bugs', 'regression', 'Bugs'], ['bugs', 'task', 'Bugs'],
            ['backlog', 'epic', 'Backlog'], ['backlog', 'story', 'Backlog'], ['backlog', 'task', 'Backlog']]
            .map(([store, type, storeLabel]) => ({ store, type, storeLabel }));
        const draft = model.withTypeActions({}, types);
        // "Make a copy for this action only" on Chore › Close.
        const i = draft.flows.findIndex((f) => f.id === 'close');
        const mine = { ...JSON.parse(JSON.stringify(draft.flows[i])), id: wfm.newFlowId('Close (Chore)', draft.flows), label: 'Close (Chore)', types: ['task'] };
        draft.flows.splice(i + 1, 0, mine);
        draft.types.bugs.task.find((a) => a.id === 'close').flow = mine.id;
        const workflow = model.withoutTypeActions(draft, {}, types);
        const r = await post(`${W}/project/workflow`, { workflow });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const file = JSON.parse(readFileSync(join(wfpage, '.bugdesk', 'project.json'), 'utf8')).workflow;
        assert.deepEqual(Object.keys(file.types.bugs), ['task'], 'a type nobody changed was written');
        assert.equal(file.types.bugs.task.find((a) => a.id === 'close').flow, mine.id);
        assert.deepEqual(file.flows.find((f) => f.id === mine.id).types, ['task']);
        // Its records close through it; a Bug still closes the built-in way.
        for (const id of [1, 2]) {
            const closed = await post(`${W}/bugs/${id}`, { status: 'closed', resolution: 'fixed', actor: 'alice' });
            assert.equal(closed.status, 200, JSON.stringify(closed.body));
        }
    });

    /* ── STORY-0077: a flow converts its record into another type ─────── */

    const CV = '/p/converting/api';
    const cvFile = (store, name) => join(converting, store, name);
    const cvText = (store, name) => readFileSync(cvFile(store, name), 'utf8');
    const cvFiles = (store) => readdirSync(join(converting, store)).sort();
    const convertFlow = (config) => ({ nodes: [{ id: 'start', type: 'start', config: {} }, { id: 'make', type: 'convert', config }],
        connections: [{ source: 'start', sourcePort: 'out', target: 'make', targetPort: 'in' }] });
    const decide = (config) => ({ types: { backlog: { question: [{ id: 'decide', label: 'Decide', when: ['*'], flow: convertFlow(config) }] } } });

    await t('a workflow with a Convert step saves, and one the step cannot run is refused at the step', async () => {
        const ok = await post(`${CV}/project/workflow`, { workflow: decide({ into: 'backlog:decision', original: 'move:answered',
            resolution: 'answered', link: 'relates-to', title: 'Decided: ${record.title}' }) });
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
        assert.equal((await post(`${CV}/project/workflow`, { workflow: decide({ into: 'bugs:bug', original: 'delete' }) })).status, 200);
        const refused = async (config, pattern) => {
            const r = await post(`${CV}/project/workflow`, { workflow: decide(config) });
            assert.equal(r.status, 400, JSON.stringify(r.body));
            assert.ok(r.body.problems.some((p) => p.node_id === 'make' && pattern.test(p.message)), JSON.stringify(r.body.problems));
        };
        await refused({}, /converts into nothing/);
        await refused({ into: 'backlog:nope' }, /'backlog:nope', which is not a type here/);
        await refused({ into: 'backlog:question' }, /converts a question into a question/);
        await refused({ into: 'backlog:decision', original: 'move:proposed' }, /moves the original to 'proposed', which is not a status of a question/);
        await refused({ into: 'backlog:decision', original: 'move:answered', resolution: 'wont-fix' }, /'wont-fix', which Answered does not allow/);
        await refused({ into: 'backlog:decision', link: 'loves' }, /'loves' link, which is not a link/);
        // A link picked before "Delete it" stays in the step, hidden; it is not
        // linked to when it runs, so it is not refused.
        assert.equal((await post(`${CV}/project/workflow`, { workflow: decide({ into: 'backlog:decision', original: 'delete', link: 'relates-to' }) })).status, 200);
        // A word left from another choice where the status asks for none is
        // ignored when the step runs, so it is not refused here either.
        const stale = await post(`${CV}/project/workflow`, { workflow: { types: { backlog: { decision: [{ id: 'redo', label: 'Redo', when: ['*'],
            flow: convertFlow({ into: 'backlog:story', original: 'move:decided', resolution: 'answered' }) }] } } } });
        assert.equal(stale.status, 200, JSON.stringify(stale.body));
        // A flow that changes the status itself only leaves the original there, or deletes it.
        const withStatus = (config) => ({ types: { backlog: { question: [{ id: 'decide', label: 'Decide', when: ['*'], flow: {
            nodes: [{ id: 'start', type: 'start', config: {} }, { id: 'st', type: 'set-status', config: { status: 'answered' } },
                { id: 'make', type: 'convert', config }],
            connections: [{ source: 'start', sourcePort: 'out', target: 'st' }, { source: 'st', sourcePort: 'out', target: 'make' }] } }] } } });
        const twice = await post(`${CV}/project/workflow`, { workflow: withStatus({ into: 'backlog:decision', original: 'move:dropped' }) });
        assert.equal(twice.status, 400, JSON.stringify(twice.body));
        assert.ok(twice.body.problems.some((p) => p.node_id === 'make' && /moves the original, but the flow changes its status too/.test(p.message)),
            JSON.stringify(twice.body.problems));
        assert.equal((await post(`${CV}/project/workflow`, { workflow: withStatus({ into: 'backlog:decision', original: 'keep' }) })).status, 200);
        // Left unset — a step just added, which the editor shows as "Leave it as
        // it is" and stores nothing for — it is that default, and saves.
        const unset = await post(`${CV}/project/workflow`, { workflow: withStatus({ into: 'backlog:decision' }) });
        assert.equal(unset.status, 200, JSON.stringify(unset.body));
        // So does a move's flow, whose move changes the status.
        const runByMove = (config) => ({
            flows: [{ id: 'mk', label: 'Make', store: 'backlog', types: ['question'], flow: convertFlow(config) }],
            backlog: { question: { moves: [{ from: 'open', to: 'answered', label: 'Answer', flow: 'mk' }] } } });
        const moveFlow = await post(`${CV}/project/workflow`, { workflow: runByMove({ into: 'backlog:decision' }) });
        assert.equal(moveFlow.status, 200, JSON.stringify(moveFlow.body));
        const moveDown = await post(`${CV}/project/workflow`, { workflow: runByMove({ into: 'backlog:decision', original: 'down' }) });
        assert.equal(moveDown.status, 400, JSON.stringify(moveDown.body));
        assert.ok(moveDown.body.problems.some((p) => /moves the original, but the flow changes its status too/.test(p.message)),
            JSON.stringify(moveDown.body.problems));
        // A flow for several types converts into none of them.
        const shared = await post(`${CV}/project/workflow`, { workflow: { flows: [{ id: 'mk', label: 'Make', store: 'backlog', types: ['question', 'story'],
            flow: convertFlow({ into: 'backlog:story' }) }] } });
        assert.equal(shared.status, 400, JSON.stringify(shared.body));
        assert.ok(shared.body.problems.some((p) => /converts a story into a story/.test(p.message)), JSON.stringify(shared.body.problems));
        assert.equal((await post(`${CV}/project/workflow`, { workflow: null })).status, 200);
    });

    await t('Question → Decision: the new record first, then the original moved, ended and marked, in one request', async () => {
        const r = await post(`${CV}/backlog/2`, { status: 'answered', resolution: 'answered', comment: 'Settled in the meeting.', actor: 'alice',
            convert: { store: 'backlog', type: 'decision', title: 'Decided: Which IdP first?', original: 'status', link: 'relates-to' } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const made = r.body.converted;
        assert.equal(made.type, 'decision');
        assert.equal(made.ref, `DEC-${pad(made.id)}`);
        assert.deepEqual([r.body.item.status, r.body.item.resolution, r.body.item.convertedTo], ['answered', 'answered', made.ref]);
        const dec = (await get(`${CV}/backlog/${made.id}`)).item;
        // At its type's start, in the same place in the plan, linked to the original.
        assert.deepEqual([dec.type, dec.status, dec.title, dec.parent, dec.assignee, dec.convertedFrom],
            ['decision', 'proposed', 'Decided: Which IdP first?', 1, 'alice', 'Q-0002']);
        assert.deepEqual(dec.links, ['relates-to 2']);
        const decText = cvText('backlog', `DEC-${pad(made.id)}.md`);
        assert.match(decText, /Converted from Q-0002, which is now answered\./);
        assert.match(decText, /- type: question/);
        const q = cvText('backlog', 'Q-0002.md');
        assert.match(q, /^converted_to: "?DEC-\d+"?$/m);
        assert.match(q, /Settled in the meeting\./);
        assert.match(q, new RegExp(`Converted to DEC-${pad(made.id)} — Decided: Which IdP first\\?`));
        assert.match(q, /· alice · status: answering -> answered$/m);
    });

    await t('the original left as it is, or deleted to the trash; never linked once deleted', async () => {
        const kept = await post(`${CV}/backlog/3`, { actor: 'alice', convert: { store: 'backlog', type: 'decision', original: 'keep', link: 'implements' } });
        assert.equal(kept.status, 200, JSON.stringify(kept.body));
        assert.deepEqual([kept.body.item.status, kept.body.item.resolution || '', kept.body.item.convertedTo], ['open', '', kept.body.converted.ref]);
        assert.deepEqual((await get(`${CV}/backlog/${kept.body.converted.id}`)).item.links, ['implements 3']);
        assert.match(cvText('backlog', `DEC-${pad(kept.body.converted.id)}.md`), /which is now open\./);

        const linked = await post(`${CV}/backlog/4`, { actor: 'alice', convert: { store: 'backlog', type: 'decision', original: 'delete', link: 'relates-to' } });
        assert.equal(linked.status, 400, JSON.stringify(linked.body));
        const gone = await post(`${CV}/backlog/4`, { actor: 'alice', convert: { store: 'backlog', type: 'decision', original: 'delete' } });
        assert.equal(gone.status, 200, JSON.stringify(gone.body));
        assert.equal(gone.body.deleted, true);
        assert.ok(!existsSync(cvFile('backlog', 'Q-0004.md')), 'the original is still in the store');
        const trash = join(converting, '.bugdesk', 'trash');
        const trashed = readdirSync(trash).find((f) => f.endsWith('-Q-0004.md'));
        assert.ok(trashed, `not in the trash: ${readdirSync(trash)}`);
        assert.match(readFileSync(join(trash, trashed), 'utf8'), new RegExp(`^converted_to: "?${gone.body.converted.ref}"?$`, 'm'));
        const dec = (await get(`${CV}/backlog/${gone.body.converted.id}`)).item;
        assert.deepEqual([dec.links, dec.convertedFrom], [[], 'Q-0004']);
        assert.match(cvText('backlog', `DEC-${pad(gone.body.converted.id)}.md`), /Converted from Q-0004, which was deleted\./);
    });

    await t('a convert that cannot be done changes nothing: no new record, the original as it was', async () => {
        const before = cvText('backlog', 'Q-0005.md');
        const files = cvFiles('backlog');
        for (const patch of [
            { convert: { store: 'backlog', type: 'nope' } },
            { convert: { store: 'backlog', type: 'question' } },
            { convert: { store: 'backlog', type: 'decision', original: 'shred' } },
            { convert: { store: 'backlog', type: 'decision', link: 'loves' } },
            // The rest of the action is refused before the new record is written.
            { status: 'answered', resolution: 'wont-fix', convert: { store: 'backlog', type: 'decision' } },
        ]) {
            const r = await post(`${CV}/backlog/5`, { ...patch, actor: 'alice' });
            assert.equal(r.status, 400, `${JSON.stringify(patch)} → ${JSON.stringify(r.body)}`);
        }
        // A question with an item under it is not deleted by a conversion.
        const child = await post(`${CV}/backlog/6`, { actor: 'alice', convert: { store: 'backlog', type: 'decision', original: 'delete' } });
        assert.equal(child.status, 400, JSON.stringify(child.body));
        assert.match(child.body.error, /Q-0006 has 1 item under it/);
        assert.equal(cvText('backlog', 'Q-0005.md'), before);
        assert.deepEqual(cvFiles('backlog'), files, 'a refused convert wrote a file');
    });

    await t('Bug → Story through a bug\'s save: the thread and the values with no field travel, the bug is closed', async () => {
        const r = await post(`${CV}/bugs/1`, { status: 'closed', resolution: 'duplicate', actor: 'alice',
            convert: { store: 'backlog', type: 'story', title: 'Export as PDF', original: 'status', link: 'implements' } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const made = r.body.converted;
        assert.equal(made.ref, `STORY-${pad(made.id)}`);
        assert.deepEqual([r.body.bug.status, r.body.bug.resolution, r.body.bug.convertedTo], ['closed', 'duplicate', made.ref]);
        const story = (await get(`${CV}/backlog/${made.id}`)).item;
        assert.deepEqual([story.type, story.status, story.assignee, story.convertedFrom, story.links],
            ['story', 'draft', 'alice', 'BUG-0001', ['implements BUG-0001']]);
        const text = cvText('backlog', `STORY-${pad(made.id)}.md`);
        assert.match(text, /This is feature work\./);
        assert.match(text, /- severity: high/);
        assert.match(text, /Converted from BUG-0001, which is now closed\./);
    });

    await t('deleted by the step: the rest of the action still happens, and what it wrote goes to the new record', async () => {
        const story7 = cvText('backlog', 'STORY-0007.md');
        const r = await post(`${CV}/backlog/8`, { actor: 'alice', comment: 'What was decided: Okta.',
            addLinks: [{ verb: 'relates-to', target: 'STORY-0007', note: 'Q-0008 was settled.' }],
            convert: { store: 'backlog', type: 'decision', title: 'Okta\r\nnot Entra', original: 'delete' } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.deleted, true);
        assert.equal(r.body.item, undefined, 'the answer carries a record that is in the trash');
        assert.ok(!existsSync(cvFile('backlog', 'Q-0008.md')));
        // The link's comment on the other record is written, as after any save.
        assert.notEqual(cvText('backlog', 'STORY-0007.md'), story7);
        assert.match(cvText('backlog', 'STORY-0007.md'), /Q-0008 was settled\./);
        // The message the user typed lives on in the new record, not only in the trash;
        // the title is one line.
        const made = r.body.converted;
        const text = cvText('backlog', `DEC-${pad(made.id)}.md`);
        assert.match(text, /What was decided: Okta\./);
        assert.match(text, /^title: "?Okta not Entra"?$/m);
        assert.equal((await get(`${CV}/backlog/${made.id}`)).item.title, 'Okta not Entra');
        // Its type and status left behind are the original's own.
        assert.match(text, /- status: answering/);
    });

    await t('"original: status" with a save that moves nothing: the original is put down, not left where it was', async () => {
        const r = await post(`${CV}/backlog/9`, { actor: 'alice', convert: { store: 'backlog', type: 'decision', original: 'status' } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        // Dropped takes the whole catalogue (no duplicate here): the first of it.
        assert.deepEqual([r.body.item.status, r.body.item.convertedTo], ['dropped', r.body.converted.ref]);
        assert.ok(r.body.item.resolution, 'no resolution on a dropped original');
        assert.match(cvText('backlog', 'Q-0009.md'), /status: open -> dropped/);
        assert.match(cvText('backlog', `DEC-${pad(r.body.converted.id)}.md`), /which is now dropped\./);
    });

    await t('the new record cannot be written: nothing changes, and the answer says so', async () => {
        // The bug ids the new record could take, made directories: the write fails.
        const blockers = [];
        for (let id = 1; id <= 40; id++) {
            const p = cvFile('bugs', `BUG-${pad(id)}.md`);
            if (!existsSync(p)) { mkdirSync(p); blockers.push(p); }
        }
        try {
            const before = cvText('backlog', 'Q-0010.md');
            const bugs = cvFiles('bugs').filter((f) => !blockers.some((b) => b.endsWith(f)));
            const r = await post(`${CV}/backlog/10`, { status: 'dropped', comment: 'Moving it.', actor: 'alice',
                convert: { store: 'bugs', type: 'bug', original: 'status' } });
            assert.equal(r.status, 400, JSON.stringify(r.body));
            assert.match(r.body.error, /^the new record could not be written \(.+\); nothing was changed$/);
            assert.equal(cvText('backlog', 'Q-0010.md'), before, 'the original changed');
            assert.deepEqual(cvFiles('bugs').filter((f) => !blockers.some((b) => b.endsWith(f))), bugs);
        } finally { for (const b of blockers) rmSync(b, { recursive: true, force: true }); }
    });

    await t('the page\'s Convert: any type in the same store, the original kept, its resolution defaulted, a link', async () => {
        const r = await post(`${CV}/convert`, { from: 'Q-0005', store: 'backlog', type: 'decision', original: 'status', status: 'answered',
            link: 'relates-to', actor: 'alice' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const q = (await get(`${CV}/backlog/5`)).item;
        // Answered allows answered or obsolete: no duplicate there, so its own default.
        assert.deepEqual([q.status, q.resolution, q.convertedTo, q.links], ['answered', 'answered', r.body.created.ref, []]);
        assert.deepEqual((await get(`${CV}/backlog/${r.body.created.id}`)).item.links, ['relates-to 5']);
        const bad = await post(`${CV}/convert`, { from: 'Q-0016', store: 'backlog', type: 'story', original: 'status', status: 'answered',
            resolution: 'wont-fix', actor: 'alice' });
        assert.equal(bad.status, 400, JSON.stringify(bad.body));
        assert.match(bad.body.error, /wont-fix/);
        // A caller that says nothing about the original still gets what a convert always did.
        const old = await post(`${CV}/convert`, { from: 'Q-0016', type: 'bug', actor: 'alice' });
        assert.equal(old.status, 200, JSON.stringify(old.body));
        const q16 = (await get(`${CV}/backlog/16`)).item;
        assert.equal(q16.status, 'dropped');
        assert.ok(q16.links.includes(`duplicates ${old.body.created.ref}`), JSON.stringify(q16.links));
        assert.equal(q16.resolution || '', '');
    });

    /* Review round 2 */

    await t('a step that keeps the original in the status it already has: it stays there, with the step\'s resolution', async () => {
        // planMove sends no `status` (nothing moves); the step names it in `convert.status`.
        const r = await post(`${CV}/backlog/11`, { resolution: 'obsolete', actor: 'alice',
            convert: { store: 'backlog', type: 'decision', original: 'status', status: 'answered' } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.deepEqual([r.body.item.status, r.body.item.resolution, r.body.item.convertedTo], ['answered', 'obsolete', r.body.converted.ref]);
        assert.doesNotMatch(cvText('backlog', 'Q-0011.md'), /-> dropped/);
        assert.match(cvText('backlog', `DEC-${pad(r.body.converted.id)}.md`), /which is now answered\./);
        // A status named that the save does not leave it in is refused, and writes nothing.
        const files = cvFiles('backlog');
        const before = cvText('backlog', 'Q-0012.md');
        const off = await post(`${CV}/backlog/12`, { actor: 'alice', convert: { store: 'backlog', type: 'decision', original: 'status', status: 'answered' } });
        assert.equal(off.status, 400, JSON.stringify(off.body));
        assert.match(off.body.error, /kept in 'answered', but this save leaves it in 'open'/);
        assert.equal(cvText('backlog', 'Q-0012.md'), before);
        assert.deepEqual(cvFiles('backlog'), files);
    });

    await t('a save that retypes a record cannot also convert it into its new type', async () => {
        const files = cvFiles('backlog');
        const before = cvText('backlog', 'Q-0012.md');
        const r = await post(`${CV}/backlog/12`, { type: 'decision', actor: 'alice', convert: { store: 'backlog', type: 'decision', original: 'keep' } });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.match(r.body.error, /this save makes Q-0012 a decision already/);
        assert.equal(cvText('backlog', 'Q-0012.md'), before);
        assert.deepEqual(cvFiles('backlog'), files, 'a refused convert wrote a file');
    });

    await t('a record converted once is not converted again, by a flow or by Convert…', async () => {
        const first = await post(`${CV}/backlog/13`, { actor: 'alice', convert: { store: 'backlog', type: 'decision', original: 'keep' } });
        assert.equal(first.status, 200, JSON.stringify(first.body));
        const files = cvFiles('backlog');
        const before = cvText('backlog', 'Q-0013.md');
        const again = await post(`${CV}/backlog/13`, { actor: 'alice', convert: { store: 'bugs', type: 'bug', original: 'keep' } });
        assert.equal(again.status, 400, JSON.stringify(again.body));
        assert.match(again.body.error, new RegExp(`Q-0013 was converted to ${first.body.converted.ref} already`));
        const page = await post(`${CV}/convert`, { from: 'Q-0013', store: 'bugs', type: 'bug', original: 'keep', actor: 'alice' });
        assert.equal(page.status, 400, JSON.stringify(page.body));
        assert.equal(cvText('backlog', 'Q-0013.md'), before);
        assert.deepEqual(cvFiles('backlog'), files);
    });

    await t('Convert… moving an ended original back to a status that is not finished clears its resolution', async () => {
        const r = await post(`${CV}/convert`, { from: 'Q-0014', store: 'backlog', type: 'decision', original: 'status', status: 'open', actor: 'alice' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const q = (await get(`${CV}/backlog/14`)).item;
        assert.deepEqual([q.status, q.resolution || ''], ['open', '']);
        assert.doesNotMatch(cvText('backlog', 'Q-0014.md'), /^resolution:/m);
    });

    await t('the original cannot be written after the new record was: the new record is taken back, nothing changes', async () => {
        const p = cvFile('backlog', 'Q-0015.md');
        const before = cvText('backlog', 'Q-0015.md');
        const files = cvFiles('backlog');
        chmodSync(p, 0o444);
        try {
            const r = await post(`${CV}/backlog/15`, { actor: 'alice', comment: 'Converting.',
                convert: { store: 'backlog', type: 'decision', original: 'keep' } });
            // Root (or a file system with no read-only bit) writes it anyway: nothing to test there.
            if (r.status === 200) { console.log('    (the read-only file was written; skipped)'); return; }
            assert.equal(r.status, 500, JSON.stringify(r.body));
            assert.match(r.body.error, /^the original could not be written \(.+\); DEC-\d+ was taken back, so nothing changed$/);
            assert.equal(cvText('backlog', 'Q-0015.md'), before);
            assert.deepEqual(cvFiles('backlog'), files, 'the new record is still there');
        } finally { chmodSync(p, 0o644); }
    });

    await t('a retype and a convert in one save, the old file not deletable: the renamed copy goes too, nothing changes', async () => {
        const p = cvFile('backlog', 'Q-0017.md');
        const before = cvText('backlog', 'Q-0017.md');
        const files = cvFiles('backlog');
        chmodSync(p, 0o444);
        try {
            const r = await post(`${CV}/backlog/17`, { type: 'story', actor: 'alice',
                convert: { store: 'backlog', type: 'decision', original: 'keep' } });
            // Where a read-only file can still be deleted (POSIX: the folder decides), the rename works.
            if (r.status === 200) { console.log('    (the read-only file was deleted; skipped)'); return; }
            assert.equal(r.status, 500, JSON.stringify(r.body));
            assert.match(r.body.error, /DEC-\d+ was taken back, so nothing changed$/);
            assert.equal(cvText('backlog', 'Q-0017.md'), before);
            assert.deepEqual(cvFiles('backlog'), files, 'a renamed copy or the new record was left');
        } finally { chmodSync(p, 0o644); }
    });

    await t('a convert that deletes an original that cannot be deleted leaves no copy in the trash', async () => {
        const p = cvFile('backlog', 'Q-0018.md');
        const before = cvText('backlog', 'Q-0018.md');
        const files = cvFiles('backlog');
        const trash = join(converting, '.bugdesk', 'trash');
        const inTrash = () => (existsSync(trash) ? readdirSync(trash).filter((f) => f.endsWith('-Q-0018.md')) : []);
        chmodSync(p, 0o444);
        try {
            for (const [how, send] of [
                ['a flow', () => post(`${CV}/backlog/18`, { actor: 'alice', convert: { store: 'backlog', type: 'decision', original: 'delete' } })],
                ['Convert…', () => post(`${CV}/convert`, { from: 'Q-0018', store: 'backlog', type: 'decision', original: 'delete', actor: 'alice' })],
            ]) {
                const r = await send();
                if (r.status === 200) { console.log('    (the read-only file was deleted; skipped)'); return; }
                assert.equal(r.status, 500, `${how}: ${JSON.stringify(r.body)}`);
                assert.match(r.body.error, /DEC-\d+ was taken back, so nothing changed$/, how);
                assert.deepEqual(inTrash(), [], `${how}: a trash copy names a record that was taken back`);
                assert.equal(cvText('backlog', 'Q-0018.md'), before);
                assert.deepEqual(cvFiles('backlog'), files);
            }
        } finally { chmodSync(p, 0o644); }
    });

    await t('two conversions of one record at the same moment: one is made, the other refused', async () => {
        const files = cvFiles('backlog');
        const send = (type) => post(`${CV}/backlog/19`, { actor: 'alice', convert: { store: 'backlog', type, original: 'keep' } });
        const both = await Promise.all([send('decision'), send('story'), post(`${CV}/convert`,
            { from: 'Q-0019', store: 'backlog', type: 'decision', original: 'keep', actor: 'alice' })]);
        const made = both.filter((r) => r.status === 200);
        assert.equal(made.length, 1, JSON.stringify(both.map((r) => [r.status, r.body.error])));
        for (const r of both.filter((x) => x.status !== 200)) {
            assert.equal(r.status, 400, JSON.stringify(r.body));
            assert.match(r.body.error, /Q-0019 was converted to .+ already/);
        }
        const ref = (made[0].body.converted || made[0].body.created).ref;
        assert.match(cvText('backlog', 'Q-0019.md'), new RegExp(`^converted_to: "?${ref}"?$`, 'm'));
        assert.equal(cvFiles('backlog').length, files.length + 1, 'an orphaned new record was written');
    });
} finally {
    server.kill('SIGTERM');
    await new Promise((r) => { server.once('exit', r); setTimeout(r, 3000); });
    rmSync(TMP, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
