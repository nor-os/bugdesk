/**
 * test-server-rules.mjs — status rules (Settings › Record types › Status
 * rules): what a move into a status asks for, against the REAL server. A
 * required field left empty refuses the move, whoever makes it; an edit that is
 * no move is not held to it.
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TMP = mkdtempSync(join(tmpdir(), 'bugdesk-rules-'));

let pass = 0, fail = 0;
const t = async (name, fn) => {
    try { await fn(); console.log(`  ok   ${name}`); pass++; }
    catch (err) { console.error(`  FAIL ${name}\n       ${err.message}`); fail++; }
};

const freePort = () => new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('building the server …');
const artifacts = join(TMP, 'artifacts');
const build = spawnSync('dotnet', ['build', join(ROOT, 'server'), '-c', 'Release', '--nologo', '-v', 'q', '--artifacts-path', artifacts],
    { encoding: 'utf8' });
if (build.status !== 0) { console.error(build.stdout, build.stderr); process.exit(1); }
const dll = join(artifacts, 'bin', 'BugDesk.Server', 'release', 'BugDesk.Server.dll');

const dir = join(TMP, 'run');
const item = (front, body = 'body') =>
    `---\n${Object.entries(front).map(([k, v]) => `${k}: ${v}`).join('\n')}\ncreated: 2026-12-01\nupdated: 2026-12-01T10:00Z\n---\n\n## Description\n\n${body}\n`;

function project(name, files, doc) {
    const root = join(dir, name);
    for (const d of ['bugs', 'backlog', 'config']) mkdirSync(join(root, d), { recursive: true });
    for (const [f, text] of Object.entries(files)) writeFileSync(join(root, 'backlog', f), text);
    if (doc) writeFileSync(join(root, 'config', 'project.json'), JSON.stringify(doc, null, 2));
    return root;
}


const bug = (front, body = 'body') => item(front, body);
const demo = project('demo', {
    'STORY-0001.md': item({ id: 1, type: 'story', title: '"Story"', status: 'draft' }),
    'STORY-0002.md': item({ id: 2, type: 'story', title: '"Second"', status: 'draft' }),
}, {
    collaborators: [{ name: 'alice', agent: 'alice_agent', added: '2026-09-01' }],
});
writeFileSync(join(demo, 'bugs', 'BUG-0003.md'), bug({ id: 3, title: '"A bug"', status: 'open', severity: 'medium', type: 'bug', subsystem: 'unsorted' }));
const projectFile = join(demo, 'config', 'project.json');
const doc = () => JSON.parse(readFileSync(projectFile, 'utf8'));

const toml = join(dir, 'projects.toml');
writeFileSync(toml, ['[user]', "name = 'alice'", '',
    '[projects.demo]', `bugs = '${join(demo, 'bugs')}'`, `backlog = '${join(demo, 'backlog')}'`, `config = '${join(demo, 'config')}'`, '',
].join('\n'));

const port = await freePort();
const env = { ...process.env, BUGDESK_PROJECTS: toml, BUGDESK_STATE: join(dir, 'state'),
              ASPNETCORE_URLS: `http://127.0.0.1:${port}`, BUGDESK_TRACKER_HOME: join(dir, 'trackers') };
for (const k of Object.keys(env)) if (k.startsWith('BUGDESK_') && !['BUGDESK_PROJECTS', 'BUGDESK_STATE', 'BUGDESK_TRACKER_HOME'].includes(k)) delete env[k];
const proc = spawn('dotnet', [dll], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
proc.stdout.on('data', (d) => { log += d; });
proc.stderr.on('data', (d) => { log += d; });

async function call(method, path, body) {
    const r = await fetch(`http://127.0.0.1:${port}/p/demo${path}`, {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, body: json, text };
}
const get = (p) => call('GET', p);
const post = (p, b) => call('POST', p, b);
const backlogFile = (f) => readFileSync(join(demo, 'backlog', f), 'utf8');

/** The story type and the bug type with these rules (and a field to ask for). */
const schemaWith = (storyEnter, bugEnter = null) => ({
    backlog: { story: {
        fields: [{ name: 'root_cause', label: 'Root cause', type: 'text', required: false, values: [] },
                 { name: 'size', label: 'Size', type: 'calculated', formula: '1', required: false, values: [] }],
        hidden: [], statuses: [], ...(storyEnter ? { enter: storyEnter } : {}),
    } },
    bugs: { bug: { fields: [], hidden: [], statuses: [], ...(bugEnter ? { enter: bugEnter } : {}) } },
});

try {
    for (let i = 0; i < 150; i++) {
        try { if ((await fetch(`http://127.0.0.1:${port}/api/projects`)).ok) break; } catch { /* not yet */ }
        await sleep(200);
    }

    await t('a status rule is saved with the type, and read back', async () => {
        const r = await post('/api/project/schema', { schema: schemaWith(
            { done: [{ field: 'root_cause', required: true }, { field: 'assignee' }] },
            { closed: [{ field: 'assignee', required: true }] }) });
        assert.equal(r.status, 200, JSON.stringify(r.body) + log.slice(-2000));
        const story = doc().schema.backlog.story;
        assert.deepEqual(story.enter, { done: [{ field: 'root_cause', required: true }, { field: 'assignee' }] });
        const back = (await get('/api/project/schema')).body.schema;
        assert.deepEqual(back.backlog.story.enter.done[0], { field: 'root_cause', required: true });
        assert.ok(r.body.schema.ruleBuiltins.backlog.includes('due'), 'the built-in fields a rule may name ride along');
    });

    await t('a rule naming a status the type lacks, a calculated field or an unknown field is refused, each by name', async () => {
        const r = await post('/api/project/schema', { schema: schemaWith({
            nowhere: [{ field: 'root_cause' }], done: [{ field: 'size' }, { field: 'colour' }] }) });
        assert.equal(r.status, 400);
        const text = JSON.stringify(r.body);
        assert.match(text, /no status 'nowhere'/);
        assert.match(text, /size is calculated/);
        assert.match(text, /'colour' is not a field/);
        // What was saved before stands.
        assert.equal(doc().schema.backlog.story.enter.done[0].field, 'root_cause');
    });

    await t('a move into the status is refused while a required field is empty, and names it', async () => {
        const r = await post('/api/backlog/1', { status: 'done' });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.match(r.body.error, /Root cause is required to move to done/);
        assert.match(backlogFile('STORY-0001.md'), /^status: draft$/m, 'nothing was written');
    });

    await t('the same move with the field filled in saves both', async () => {
        const r = await post('/api/backlog/1', { status: 'done', fields: { root_cause: 'a typo' } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const text = backlogFile('STORY-0001.md');
        assert.match(text, /^status: done$/m);
        assert.match(text, /^root_cause: "a typo"$/m);
    });

    await t('an edit that is no move is not held to the rule (a record already there keeps saving)', async () => {
        const r = await post('/api/backlog/1', { fields: { root_cause: '' } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
    });

    await t('a field that is not required is asked for, never required', async () => {
        await post('/api/project/schema', { schema: schemaWith({ 'in-progress': [{ field: 'assignee' }] }) });
        const r = await post('/api/backlog/2', { status: 'in-progress' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
    });

    await t('a bug: a built-in field required to close', async () => {
        await post('/api/project/schema', { schema: schemaWith(null, { closed: [{ field: 'assignee', required: true }] }) });
        const no = await post('/api/bugs/3', { status: 'closed', comment: 'done', resolution: 'fixed' });
        assert.equal(no.status, 400, JSON.stringify(no.body));
        assert.match(no.body.error, /Assignee is required to move to closed/);
        const yes = await post('/api/bugs/3', { status: 'closed', comment: 'done', resolution: 'fixed', assignee: 'alice' });
        assert.equal(yes.status, 200, JSON.stringify(yes.body));
    });

    await t('a new record made in a status with a rule meets it too', async () => {
        await post('/api/project/schema', { schema: schemaWith({ draft: [{ field: 'root_cause', required: true }] }) });
        const no = await post('/api/backlog', { type: 'story', title: 'New' });
        assert.equal(no.status, 400, JSON.stringify(no.body));
        assert.match(no.body.error, /Root cause is required/);
        const yes = await post('/api/backlog', { type: 'story', title: 'New', fields: { root_cause: 'x' } });
        assert.equal(yes.status, 200, JSON.stringify(yes.body));
    });

    await t('a built-in type sits under types of the project\'s choosing, and is saved with them', async () => {
        const r = await post('/api/project/schema', { schema: { backlog: {
            task: { parents: ['epic'], fields: [], hidden: [], statuses: [] },
        } } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.deepEqual(doc().schema.backlog.task.parents, ['epic']);
        const table = (await get('/api/project/schema')).body.recordTypes.backlog;
        assert.deepEqual(table.find((x) => x.name === 'task').parents, ['epic']);
    });
} finally {
    proc.kill();
    await sleep(300);
    try { rmSync(TMP, { recursive: true, force: true }); } catch { /* Windows holds a file a moment */ }
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log(log.slice(-3000)); process.exit(1); }
