/**
 * test-server-triggers.mjs — triggers (STORY-0079, server/Triggers.cs): an
 * automation that runs by itself when a record is created, changes status or
 * assignee, or gets a comment — against the REAL server, with a real node
 * script that writes down what it was given.
 *
 * Run on purpose, like the other test-server scripts (`npm run test:server`):
 * the server is built into a temporary folder and started over a throwaway
 * project, and spoken to over HTTP and through the files.
 *
 * WHAT IT PINS. Each of the four events fires its matching triggers once, after
 * the save, and hands the event to the script (argument templates, BUGDESK_EVENT*
 * variables, the JSON on its input). The store, type, from and to filters hold,
 * and a trigger switched off never fires. A record file edited outside BugDesk
 * fires only a trigger marked `external`, and opening the project fires
 * nothing. A write that names a real, recent run by its secret token in
 * X-BugDesk-Automation-Run fires nothing (a made-up one, or the run's public
 * id, does), and past 30 runs a minute the rest are
 * logged as skipped. A trigger whose script is not allowed here is logged as
 * not allowed, once in a while rather than for every change, and uses up none
 * of the 30. A mass action fires once per record; a convert fires created on
 * the new record and status-changed and commented on the original, once each.
 * A run that edits its own record's file does not start itself again. The save
 * checks the event, the statuses against the types, the automation, and
 * refuses taking away an automation a trigger runs; a record-type save that
 * would take away a status or a type a trigger names is refused too. A comment
 * that replaces another, in a file edit, is a new comment. Many quick saves of
 * one record while triggers fire all succeed, each fires exactly once, and
 * saves made at the same time report a from/to chain with no gaps. Comments
 * and moves of one record saved at the same time are all kept in the file, and
 * so are saves to several backlog records at once under a backlog trigger. A
 * run that edits another record's file does not start itself through it, and
 * the skip is listed. Retypes of a backlog record back and forth, while
 * backlog triggers read it, never hang a save. A trigger left pointing at a missing automation is
 * listed as failed once, not on every change.
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TMP = mkdtempSync(join(tmpdir(), 'bugdesk-triggers-'));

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

/* ── the project ─────────────────────────────────────────────────── */

const dir = join(TMP, 'run');
const project = join(dir, 'demo');
const bugs = join(project, 'bugs');
const backlog = join(project, 'backlog');
const config = join(dir, 'config');
const projectJson = join(config, 'project.json');
const scripts = join(project, 'scripts');
const firedDir = join(project, 'fired');
for (const d of [bugs, backlog, config, scripts, firedDir]) mkdirSync(d, { recursive: true });

const bugFile = (id, status = 'open', assignee = 'alice', type = 'bug') =>
    `---\nid: ${id}\ntype: ${type}\ntitle: "Bug ${id}"\nstatus: ${status}\nseverity: high\nassignee: ${assignee}\nreporter: alice\ncreated: 2026-12-01\nupdated: 2026-12-01T10:00Z\n---\n\n## Description\n\nbody\n`;
writeFileSync(join(bugs, 'BUG-0001.md'), bugFile(1));
writeFileSync(join(bugs, 'BUG-0003.md'), bugFile(3));
writeFileSync(join(backlog, 'STORY-0002.md'),
    '---\nid: 2\ntype: story\ntitle: "A story"\nstatus: draft\nassignee: alice\nreporter: alice\ncreated: 2026-12-01\nupdated: 2026-12-01T10:00Z\n---\n\n## Description\n\nbody\n');
writeFileSync(projectJson, JSON.stringify({ collaborators: [{ name: 'alice', agent: 'alice_agent' }, { name: 'bob' }] }, null, 2));

// Writes down what it was given, one file per run, named by its run id.
writeFileSync(join(scripts, 'rec.mjs'), `
import { writeFileSync } from 'node:fs';
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase().startsWith('BUGDESK_')));
    writeFileSync('fired/' + process.env.BUGDESK_RUN_ID + '.json', JSON.stringify({ argv: process.argv.slice(2), env, stdin: JSON.parse(input || 'null') }));
});
`);
// Comments on BUG-0001 through the API, as an automation that writes back
// would: with its own run token in the header (or, given "fake", its run id,
// which everybody can see and so must not count).
writeFileSync(join(scripts, 'writer.mjs'), `
import { readFileSync } from 'node:fs';
const { base } = JSON.parse(readFileSync('scripts/base.json', 'utf8'));
const run = process.argv[2] === 'fake' ? process.env.BUGDESK_RUN_ID : process.env.BUGDESK_RUN_TOKEN;
const r = await fetch(base + '/api/bugs/1/comments', { method: 'POST',
    headers: { 'content-type': 'application/json', 'X-BugDesk-Automation-Run': run },
    body: JSON.stringify({ author: 'writer_bot', body: 'written back by ' + run }) });
process.stdout.write(String(r.status));
process.exit(r.ok ? 0 : 1);
`);

const toml = join(dir, 'projects.toml');
writeFileSync(toml, ['# the projects of this test', '[user]', "name = 'alice'", '',
    '[projects.demo]', `bugs = '${bugs}'`, `backlog = '${backlog}'`, `config = '${config}'`, ''].join('\n'));

/* ── the server ──────────────────────────────────────────────────── */

let proc = null;
let port = 0;
let log = '';
let base = '';

async function start() {
    port = await freePort();
    const env = { ...process.env, BUGDESK_PROJECTS: toml, BUGDESK_STATE: join(dir, 'state'),
                  ASPNETCORE_URLS: `http://127.0.0.1:${port}`, BUGDESK_TRACKER_HOME: join(dir, 'trackers') };
    for (const k of Object.keys(env)) if (k.startsWith('BUGDESK_') && !['BUGDESK_PROJECTS', 'BUGDESK_STATE', 'BUGDESK_TRACKER_HOME'].includes(k)) delete env[k];
    log = '';
    proc = spawn('dotnet', [dll], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout.on('data', (d) => { log += d; });
    proc.stderr.on('data', (d) => { log += d; });
    base = `http://127.0.0.1:${port}/p/demo`;
    writeFileSync(join(scripts, 'base.json'), JSON.stringify({ base }));
    for (let i = 0; i < 150; i++) {
        try { if ((await fetch(`http://127.0.0.1:${port}/api/projects`)).ok) break; } catch { /* not yet */ }
        await sleep(200);
        if (i === 149) throw new Error(`the server did not start:\n${log}`);
    }
    // The project opens (and its records are scanned) on its first request.
    await call('GET', '/api/bugs');
}
async function stop() {
    if (!proc) return;
    const gone = new Promise((r) => proc.once('exit', r));
    proc.kill();
    await Promise.race([gone, sleep(5000)]);
    proc = null;
}

async function call(method, path, body, headers = {}) {
    const r = await fetch(base + path, {
        method,
        headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { status: r.status, body: json };
}
const post = (path, body, headers) => call('POST', path, body, headers);

// Writes itself down, then adds a comment to its record's FILE, as an agent
// would that edits files rather than calling the API.
writeFileSync(join(scripts, 'filer.mjs'), `
import { appendFileSync, writeFileSync } from 'node:fs';
writeFileSync('fired/' + process.env.BUGDESK_RUN_ID + '.json', JSON.stringify({ argv: ['filer'], env: { BUGDESK_TRIGGER: process.env.BUGDESK_TRIGGER, BUGDESK_REF: process.env.BUGDESK_REF }, stdin: null }));
appendFileSync('bugs/' + process.env.BUGDESK_REF + '.md', '\\n### 2026-12-15T10:00Z · filer_bot\\n\\nfiled by hand ' + process.env.BUGDESK_RUN_ID + '\\n');
`);

// Writes itself down, then adds a comment to ANOTHER record's file (BUG-0001),
// as a script that rolls something up to a parent or a linked record would.
writeFileSync(join(scripts, 'toucher.mjs'), `
import { appendFileSync, writeFileSync } from 'node:fs';
writeFileSync('fired/' + process.env.BUGDESK_RUN_ID + '.json', JSON.stringify({ argv: ['toucher'], env: { BUGDESK_TRIGGER: process.env.BUGDESK_TRIGGER, BUGDESK_REF: process.env.BUGDESK_REF }, stdin: null }));
appendFileSync('bugs/BUG-0001.md', '\\n### 2026-12-15T23:00Z · toucher_bot\\n\\ntouched from ' + process.env.BUGDESK_REF + '\\n');
`);

const REC = { id: 'rec', label: 'Write it down', kind: 'script', command: 'node',
    args: ['scripts/rec.mjs', '${event.name}', '${event.from}', '${event.to}', '${record.ref}'] };
const WRITER = { id: 'writer', label: 'Write back', kind: 'script', command: 'node', args: ['scripts/writer.mjs'] };
const FAKE = { id: 'fake', label: 'Write back, made-up run', kind: 'script', command: 'node', args: ['scripts/writer.mjs', 'fake'] };
const NOPE = { id: 'nope', label: 'Never allowed', kind: 'script', command: 'node', args: ['scripts/rec.mjs', 'nope'] };
const FILER = { id: 'filer', label: 'Edit the file', kind: 'script', command: 'node', args: ['scripts/filer.mjs'] };
const TOUCHER = { id: 'toucher', label: 'Edit another file', kind: 'script', command: 'node', args: ['scripts/toucher.mjs'] };
const ALL = [REC, WRITER, FAKE, NOPE, FILER, TOUCHER];

const allow = async (id) => {
    const shown = (await call('GET', '/api/automations')).body.automations.find((a) => a.id === id);
    const r = await post(`/api/automations/${id}/allow`, { hash: shown?.hash });
    assert.equal(r.status, 200, JSON.stringify(r.body));
};
const setTriggers = async (triggers) => {
    const r = await post('/api/project/automations', { automations: ALL, triggers });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r;
};

/** What the rec script wrote down, oldest first. */
const fired = () => readdirSync(firedDir).filter((f) => f.endsWith('.json'))
    .map((f) => { try { return JSON.parse(readFileSync(join(firedDir, f), 'utf8')); } catch { return null; } })
    .filter(Boolean);
const clearFired = () => { for (const f of readdirSync(firedDir)) rmSync(join(firedDir, f), { force: true }); };
/** Wait until `n` runs were written down, then a moment more, to see no more come. */
async function settle(n, quiet = 1500) {
    for (let i = 0; i < 100 && fired().length < n; i++) await sleep(100);
    await sleep(quiet);
    return fired();
}
const runs = async () => (await call('GET', '/api/automations/runs')).body.runs;

try {
    await start();
    await post('/api/project/automations', { automations: ALL });
    for (const id of ['rec', 'writer', 'fake', 'filer', 'toucher']) await allow(id);

    console.log('\nsaving triggers');

    await t('the save checks the event, the store, the types, the statuses and the automation', async () => {
        const r = await post('/api/project/automations', { automations: ALL, triggers: [
            { id: 'a', event: 'renamed', automation: 'rec' },
            { id: 'b', event: 'status-changed', store: 'bugs', types: ['story'], automation: 'rec' },
            { id: 'c', event: 'status-changed', store: 'bugs', types: ['bug'], to: 'refined', automation: 'rec' },
            { id: 'd', event: 'created', from: 'open', automation: 'rec' },
            { id: 'e', event: 'created', automation: 'missing' },
            { id: 'f', event: 'created', automation: 'rec', params: { why: '${env.HOME}' } },
            { id: 'f', event: 'created', automation: 'rec' },
        ] });
        assert.equal(r.status, 400);
        const all = r.body.problems.join('\n');
        assert.match(all, /'a'.*the event is one of/);
        assert.match(all, /'b'.*no type 'story' in the bugs/);
        assert.match(all, /'c'.*no bug has the status 'refined'/);
        assert.match(all, /'d'.*'from' is only for a status change/);
        assert.match(all, /'e' runs the automation 'missing'/);
        assert.match(all, /'f'.*\$\{env\.HOME\} is not something to insert here/);
        assert.match(all, /two triggers have the id 'f'/);
        assert.equal(JSON.parse(readFileSync(projectJson, 'utf8')).triggers, undefined, 'nothing was saved');
    });

    await t('a good save is kept, and taking away the automation a trigger runs is refused', async () => {
        await setTriggers([{ id: 'made', event: 'created', store: 'any', types: 'any', automation: 'rec' }]);
        const saved = JSON.parse(readFileSync(projectJson, 'utf8')).triggers;
        assert.deepEqual(saved, [{ id: 'made', event: 'created', automation: 'rec' }], '"any" is written as nothing');
        assert.deepEqual((await call('GET', '/api/automations')).body.triggers, saved);
        const r = await post('/api/project/automations', { automations: [WRITER, FAKE, NOPE, FILER] });
        assert.equal(r.status, 400);
        assert.match(r.body.error, /the trigger 'made' runs the automation 'rec'/);
        assert.equal(JSON.parse(readFileSync(projectJson, 'utf8')).automations.length, ALL.length);
    });

    console.log('\nthe four events');

    await t('created: fires once, after the save, with the event and the record', async () => {
        clearFired();
        await setTriggers([{ id: 'made', event: 'created', automation: 'rec', params: { why: 'new: ${record.title} (${event.name})' } }]);
        const r = await post('/api/bugs', { title: 'Brand new' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const got = await settle(1);
        assert.equal(got.length, 1, 'once');
        const [one] = got;
        assert.equal(one.argv[0], 'created');
        assert.equal(one.argv[1], '');
        assert.equal(one.argv[2], 'open', 'event.to is the new record\'s status');
        assert.match(one.argv[3], /^BUG-\d+$/);
        assert.equal(one.env.BUGDESK_EVENT, 'created');
        assert.equal(one.env.BUGDESK_EVENT_TO, 'open');
        assert.equal(one.env.BUGDESK_TRIGGER, 'made');
        assert.equal(one.env.BUGDESK_PARAM_WHY, 'new: Brand new (created)');
        assert.equal(one.stdin.event, 'created');
        assert.equal(one.stdin.eventTo, 'open');
        assert.equal(one.stdin.trigger, 'made');
        assert.equal(one.stdin.record.title, 'Brand new');
        assert.equal(one.stdin.params.why, 'new: Brand new (created)');
        const run = (await runs()).find((x) => x.id === one.env.BUGDESK_RUN_ID);
        assert.equal(run.trigger, 'made');
        assert.equal(run.event, 'created');
        assert.equal(run.outcome, 'ok');
    });

    await t('status-changed: from and to are passed on, and filter', async () => {
        clearFired();
        await setTriggers([{ id: 'opened', event: 'status-changed', store: 'bugs', types: ['bug'], from: 'open', to: 'investigation', automation: 'rec' }]);
        assert.equal((await post('/api/bugs/1', { status: 'investigation' })).status, 200);
        let got = await settle(1);
        assert.equal(got.length, 1);
        assert.deepEqual(got[0].argv.slice(0, 4), ['status-changed', 'open', 'investigation', 'BUG-0001']);
        assert.equal(got[0].env.BUGDESK_EVENT_FROM, 'open');
        assert.equal(got[0].env.BUGDESK_EVENT_TO, 'investigation');
        assert.equal(got[0].stdin.eventFrom, 'open');
        assert.equal(got[0].stdin.record.status, 'investigation', 'the record as it is after the save');
        clearFired();
        assert.equal((await post('/api/bugs/1', { status: 'testing' })).status, 200);
        got = await settle(0);
        assert.equal(got.length, 0, 'to testing: not what the trigger asks for');
    });

    await t('the store and type filters: a story, and a bug of another type, fire nothing', async () => {
        clearFired();
        await setTriggers([
            { id: 'bugs-only', event: 'status-changed', store: 'bugs', automation: 'rec' },
            { id: 'regressions', event: 'assignee-changed', types: ['regression'], automation: 'rec' },
        ]);
        assert.equal((await post('/api/backlog/2', { status: 'refined' })).status, 200);
        assert.equal((await post('/api/bugs/3', { assignee: 'bob' })).status, 200);
        assert.equal((await settle(0)).length, 0);
        assert.equal((await post('/api/bugs/3', { status: 'investigation' })).status, 200);
        const got = await settle(1);
        assert.equal(got.length, 1);
        assert.equal(got[0].env.BUGDESK_TRIGGER, 'bugs-only');
    });

    await t('assignee-changed: from and to are the old and new assignee', async () => {
        clearFired();
        await setTriggers([{ id: 'handed', event: 'assignee-changed', automation: 'rec' }]);
        assert.equal((await post('/api/bugs/1', { assignee: 'bob' })).status, 200);
        const got = await settle(1);
        assert.equal(got.length, 1);
        assert.deepEqual(got[0].argv.slice(0, 3), ['assignee-changed', 'alice', 'bob']);
    });

    await t('commented: fires once per comment, with who wrote it', async () => {
        clearFired();
        await setTriggers([{ id: 'said', event: 'commented', automation: 'rec' }]);
        assert.equal((await post('/api/bugs/1/comments', { author: 'carol', body: 'looked at it' })).status, 200);
        assert.equal((await post('/api/backlog/2/comments', { author: 'dave', body: 'me too' })).status, 200);
        const got = await settle(2);
        assert.equal(got.length, 2);
        const by = got.map((x) => `${x.argv[3]}:${x.argv[2]}`).sort();
        assert.deepEqual(by, ['BUG-0001:carol', 'STORY-0002:dave']);
    });

    await t('one save that changes several things fires each matching trigger once', async () => {
        clearFired();
        await setTriggers([
            { id: 'moved', event: 'status-changed', automation: 'rec' },
            { id: 'handed', event: 'assignee-changed', automation: 'rec' },
            { id: 'made', event: 'created', automation: 'rec' },
        ]);
        assert.equal((await post('/api/bugs/1', { status: 'investigation', assignee: 'alice' })).status, 200);
        const got = await settle(2);
        assert.deepEqual(got.map((x) => x.env.BUGDESK_TRIGGER).sort(), ['handed', 'moved']);
    });

    await t('a mass action (the same patch to several records) fires each matching trigger once per record', async () => {
        const ids = [];
        for (let i = 0; i < 3; i++) {
            const made = await post('/api/bugs', { title: `Mass ${i}` });
            assert.equal(made.status, 200, JSON.stringify(made.body));
            ids.push(made.body.bug?.id ?? made.body.id);
        }
        await sleep(500);
        clearFired();
        await setTriggers([
            { id: 'moved', event: 'status-changed', store: 'bugs', to: 'investigation', automation: 'rec' },
            { id: 'said', event: 'commented', automation: 'rec' },
        ]);
        for (const id of ids) assert.equal((await post(`/api/bugs/${id}`, { status: 'investigation', comment: 'Moved in bulk.' })).status, 200);
        const got = await settle(6);
        assert.equal(got.length, 6, JSON.stringify(got.map((x) => `${x.env.BUGDESK_TRIGGER}:${x.argv[3]}`)));
        for (const trigger of ['moved', 'said']) {
            assert.deepEqual(got.filter((x) => x.env.BUGDESK_TRIGGER === trigger).map((x) => x.argv[3]).sort(),
                ids.map((id) => `BUG-${String(id).padStart(4, '0')}`).sort(), `${trigger}: once per record`);
        }
    });

    await t('a convert fires created on the new record, and status-changed and commented on the original, each once', async () => {
        const made = await post('/api/bugs', { title: 'To be a story' });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        const id = made.body.bug?.id ?? made.body.id;
        const ref = `BUG-${String(id).padStart(4, '0')}`;
        await sleep(500);
        clearFired();
        await setTriggers([
            { id: 'made', event: 'created', automation: 'rec' },
            { id: 'moved', event: 'status-changed', automation: 'rec' },
            { id: 'said', event: 'commented', automation: 'rec' },
        ]);
        const r = await post('/api/convert', { from: ref, store: 'backlog', type: 'story', original: 'status' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const got = await settle(3, 2000);
        const seen = got.map((x) => `${x.env.BUGDESK_TRIGGER}:${x.argv[3]}`).sort();
        assert.equal(got.length, 3, JSON.stringify(seen));
        assert.equal(got.filter((x) => x.env.BUGDESK_TRIGGER === 'made').length, 1);
        assert.match(got.find((x) => x.env.BUGDESK_TRIGGER === 'made').argv[3], /^STORY-\d+$/);
        assert.equal(got.find((x) => x.env.BUGDESK_TRIGGER === 'moved').argv[3], ref);
        // The "Converted to …" note BugDesk writes on the original is a comment.
        assert.equal(got.find((x) => x.env.BUGDESK_TRIGGER === 'said').argv[3], ref);
    });

    await t('a trigger switched off never fires', async () => {
        clearFired();
        await setTriggers([{ id: 'moved', event: 'status-changed', automation: 'rec', enabled: false }]);
        assert.equal((await post('/api/bugs/1', { status: 'testing' })).status, 200);
        assert.equal((await settle(0)).length, 0);
    });

    await t('a trigger whose script is not allowed here is logged as not allowed, once in a while, not for every change', async () => {
        await setTriggers([{ id: 'blocked', event: 'commented', automation: 'nope' }]);
        assert.equal((await post('/api/bugs/1/comments', { author: 'carol', body: 'again' })).status, 200);
        let run = null;
        for (let i = 0; i < 50 && !run; i++) { run = (await runs()).find((x) => x.trigger === 'blocked'); if (!run) await sleep(100); }
        assert.ok(run, 'logged');
        assert.equal(run.outcome, 'not-allowed');
        assert.equal(run.ref, 'BUG-0001');
        assert.match(run.error, /not allowed on this machine, so it did not run here/);
        assert.equal((await post('/api/bugs/1/comments', { author: 'carol', body: 'and again' })).status, 200);
        await sleep(1000);
        assert.equal((await runs()).filter((x) => x.trigger === 'blocked').length, 1, 'the second miss is not listed');
    });

    console.log('\nchanges from disk');

    await t('a file edited outside BugDesk fires only the triggers marked external', async () => {
        clearFired();
        await setTriggers([
            { id: 'inside', event: 'status-changed', automation: 'rec' },
            { id: 'outside', event: 'status-changed', automation: 'rec', external: true },
        ]);
        const path = join(bugs, 'BUG-0003.md');
        writeFileSync(path, readFileSync(path, 'utf8').replace(/^status: .*$/m, 'status: testing'));
        const got = await settle(1, 2000);
        assert.equal(got.length, 1, JSON.stringify(got.map((x) => x.env.BUGDESK_TRIGGER)));
        assert.equal(got[0].env.BUGDESK_TRIGGER, 'outside');
        assert.deepEqual(got[0].argv.slice(0, 4), ['status-changed', 'investigation', 'testing', 'BUG-0003']);
    });

    await t('a record file added outside BugDesk is created, for an external trigger', async () => {
        clearFired();
        await setTriggers([{ id: 'made', event: 'created', automation: 'rec', external: true }]);
        writeFileSync(join(bugs, 'BUG-0040.md'), bugFile(40));
        const got = await settle(1, 2000);
        assert.equal(got.length, 1);
        assert.equal(got[0].argv[3], 'BUG-0040');
    });

    await t('a file edit that replaces the last comment with another one is a new comment', async () => {
        clearFired();
        await setTriggers([{ id: 'said', event: 'commented', automation: 'rec', external: true }]);
        const path = join(bugs, 'BUG-0040.md');
        const plain = readFileSync(path, 'utf8');
        // Each edit waits until the run before it, on this same record, is a
        // few seconds past: an outside edit just after one is taken for the
        // run's own (the loop guard), and fires nothing.
        await sleep(2000);
        writeFileSync(path, plain + '\n## Comments\n\n### 2026-12-15T10:00Z · bob\n\nfirst\n');
        let got = await settle(1, 3500);
        assert.deepEqual(got.map((x) => x.argv[2]), ['bob']);
        clearFired();
        writeFileSync(path, plain + '\n## Comments\n\n### 2026-12-15T10:05Z · carol\n\nnot bob\'s\n');
        got = await settle(1, 3500);
        assert.deepEqual(got.map((x) => x.argv[2]), ['carol'], 'one comment before, one after, but another one');
        clearFired();
        writeFileSync(path, plain + '\n## Comments\n\n### 2026-12-15T10:05Z · carol\n\nnot bob\'s, said better\n');
        assert.equal((await settle(0, 2000)).length, 0, 'changing its text is no new comment');
    });

    console.log('\nthe loop guard');

    await t('a write that names its own run by its token fires no triggers; the run\'s public id does not count', async () => {
        clearFired();
        await setTriggers([
            { id: 'write-back', event: 'status-changed', store: 'bugs', to: 'closed', automation: 'writer' },
            { id: 'fake-back', event: 'status-changed', store: 'bugs', to: 'open', automation: 'fake' },
            { id: 'said', event: 'commented', automation: 'rec' },
        ]);
        assert.equal((await post('/api/bugs/1', { status: 'closed', resolution: 'fixed' })).status, 200);
        let back = null;
        for (let i = 0; i < 80 && !back; i++) { back = (await runs()).find((x) => x.trigger === 'write-back'); if (!back) await sleep(100); }
        assert.equal(back?.outcome, 'ok', JSON.stringify(back));
        const bug = (await call('GET', '/api/bugs/1')).body.bug;
        assert.ok(bug.comments.some((c) => c.author === 'writer_bot'), 'the script did write back');
        assert.equal((await settle(0, 2000)).length, 0, 'its comment fired nothing');

        assert.equal((await post('/api/bugs/1', { status: 'open' })).status, 200);
        const got = await settle(1, 2000);
        assert.equal(got.length, 1, 'a comment made under the run\'s id, not its token, fires as any other');
        assert.equal(got[0].argv[2], 'writer_bot');
    });

    await t('a run that edits its own record\'s file does not set its external trigger off again', async () => {
        clearFired();
        await setTriggers([{ id: 'filed', event: 'commented', store: 'bugs', automation: 'filer', external: true }]);
        assert.equal((await post('/api/bugs/3/comments', { author: 'carol', body: 'start' })).status, 200);
        const got = await settle(1, 4000);
        assert.equal(got.length, 1, `ran ${got.length} times`);
        assert.match(readFileSync(join(bugs, 'BUG-0003.md'), 'utf8'), /filed by hand/, 'the script did edit the file');
        assert.match(log, /BUG-0003 changed on disk while an automation ran on it/, 'the edit was seen, and held back on purpose');
    });

    await t('a run that edits ANOTHER record\'s file does not start itself through it, and the skip is listed', async () => {
        clearFired();
        await sleep(3500);      // clear of the filer's run on BUG-0003
        await setTriggers([{ id: 'touched', event: 'commented', store: 'bugs', automation: 'toucher', external: true }]);
        assert.equal((await post('/api/bugs/3/comments', { author: 'carol', body: 'touch the other one' })).status, 200);
        const got = await settle(1, 4000);
        assert.equal(got.length, 1, `ran ${got.length} times: ${JSON.stringify(got.map((x) => x.env.BUGDESK_REF))}`);
        assert.equal(got[0].env.BUGDESK_REF, 'BUG-0003');
        assert.match(readFileSync(join(bugs, 'BUG-0001.md'), 'utf8'), /touched from BUG-0003/, 'the script did edit the other file');
        let skip = null;
        for (let i = 0; i < 30 && !skip; i++) {
            skip = (await runs()).find((x) => x.trigger === 'touched' && x.outcome === 'skipped');
            if (!skip) await sleep(100);
        }
        assert.ok(skip, 'the held-back run is listed in Recent runs');
        assert.equal(skip.ref, 'BUG-0001');
        assert.match(skip.error, /skipped \(loop guard\)/);
    });

    console.log('\nrecord types');

    await t('a record-type save that takes away a status or a type a trigger names is refused, with the trigger named', async () => {
        const INCIDENT = {
            custom: true, label: 'Incident', plural: 'Incidents', icon: 'emergency', parents: [], retired: false, fields: [], hidden: [],
            statuses: [
                { name: 'open', label: 'Open', category: 'active', role: 'start' },
                { name: 'mitigated', label: 'Mitigated', category: 'waiting' },
                { name: 'resolved', label: 'Resolved', category: 'finished', role: 'done' },
            ],
        };
        let r = await post('/api/project/schema', { schema: { bugs: { incident: INCIDENT } } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        await setTriggers([{ id: 'calmed', event: 'status-changed', store: 'bugs', types: ['incident'], to: 'mitigated', automation: 'rec' }]);
        const without = { ...INCIDENT, statuses: INCIDENT.statuses.filter((x) => x.name !== 'mitigated') };
        r = await post('/api/project/schema', { schema: { bugs: { incident: without } } });
        assert.equal(r.status, 409, JSON.stringify(r.body));
        assert.match(r.body.error, /the trigger 'calmed'.*'mitigated'/);
        r = await post('/api/project/schema', { schema: { bugs: {} } });
        assert.equal(r.status, 409, JSON.stringify(r.body));
        assert.match(r.body.error, /the trigger 'calmed'.*no type 'incident'/);
        // Once the trigger no longer names them, the same saves go through.
        await setTriggers([]);
        r = await post('/api/project/schema', { schema: { bugs: {} } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
    });

    await stop();

    console.log('\nopening the project, and the rate limit');

    // Changed while the server was down: the opening scan takes it as it is.
    writeFileSync(join(bugs, 'BUG-0041.md'), bugFile(41, 'investigation'));
    writeFileSync(join(bugs, 'BUG-0003.md'), bugFile(3, 'closed', 'carol'));

    clearFired();
    await t('opening the project fires nothing', async () => {
        const saved = JSON.parse(readFileSync(projectJson, 'utf8'));
        saved.triggers = ['created', 'status-changed', 'assignee-changed', 'commented']
            .map((event) => ({ id: event, event, automation: 'rec', external: true }));
        // Written by hand, so that saving them is not what opens the project.
        writeFileSync(projectJson, JSON.stringify(saved, null, 2));
        await start();
        await call('GET', '/api/backlog');
        assert.equal((await settle(0, 2500)).length, 0);
    });

    await t('past 30 trigger runs a minute, the rest are logged as skipped; one not allowed here uses up none', async () => {
        clearFired();
        const blockedBefore = (await runs()).filter((x) => x.trigger === 'blocked').length;
        // The not-allowed one first, so that if it counted it would take the turns.
        await setTriggers([
            { id: 'blocked', event: 'commented', automation: 'nope' },
            { id: 'said', event: 'commented', automation: 'rec' },
        ]);
        for (let i = 0; i < 35; i++) assert.equal((await post('/api/bugs/1/comments', { author: 'carol', body: `note ${i}` })).status, 200);
        const got = await settle(30, 2000);
        assert.equal(got.length, 30);
        const all = await runs();
        const skipped = all.filter((x) => x.trigger === 'said' && x.outcome === 'skipped');
        assert.equal(skipped.length, 5);
        assert.match(skipped[0].error, /skipped \(rate limit\)/);
        assert.equal(all.filter((x) => x.trigger === 'blocked').length, blockedBefore + 1, 'listed once, not 35 times');
    });

    console.log('\nmany saves at once');

    // The rate limit above is used up for a minute, so these are logged as
    // skipped rather than run: what is checked is that every save succeeds
    // while the triggers read the record just saved, and that each save is
    // reported exactly once.
    await t('a hundred quick saves of one record while a trigger fires on each: every one succeeds, each is reported once', async () => {
        await setTriggers([{ id: 'stress', event: 'commented', store: 'bugs', automation: 'rec' }]);
        const failed = [];
        for (let i = 0; i < 100; i++) {
            const r = await post('/api/bugs/1/comments', { author: 'carol', body: `quick ${i}` });
            if (r.status !== 200) failed.push(`${i}: ${r.status} ${JSON.stringify(r.body)}`);
        }
        assert.deepEqual(failed, [], 'every save succeeded');
        let seen = [];
        for (let i = 0; i < 100; i++) {
            seen = (await runs()).filter((x) => x.trigger === 'stress');
            if (seen.length >= 100) break;
            await sleep(100);
        }
        await sleep(1000);
        seen = (await runs()).filter((x) => x.trigger === 'stress');
        assert.equal(seen.length, 100, 'one event per save, no more, no fewer');
    });

    await t('saves of one record at the same time report a from/to chain with no gaps', async () => {
        await setTriggers([{ id: 'chain', event: 'assignee-changed', store: 'bugs', automation: 'rec' }]);
        const first = (await call('GET', '/api/bugs/3')).body.bug.assignee;
        const names = Array.from({ length: 20 }, (_, i) => `p${i}`);
        const answers = await Promise.all(names.map((n) => post('/api/bugs/3', { assignee: n })));
        assert.deepEqual(answers.filter((a) => a.status !== 200).map((a) => `${a.status} ${JSON.stringify(a.body)}`), [], 'every save succeeded');
        const last = (await call('GET', '/api/bugs/3')).body.bug.assignee;
        let seen = [];
        for (let i = 0; i < 100; i++) {
            seen = (await runs()).filter((x) => x.trigger === 'chain');
            if (seen.length >= 20) break;
            await sleep(100);
        }
        assert.equal(seen.length, 20, 'one event per save');
        // Each from is where the one before ended: walk it from the start.
        const next = new Map(seen.map((x) => [x.eventFrom, x.eventTo]));
        assert.equal(next.size, 20, 'no two saves started from the same assignee');
        let at = first;
        for (let i = 0; i < 20; i++) {
            assert.ok(next.has(at), `the chain breaks at ${at}`);
            at = next.get(at);
        }
        assert.equal(at, last, 'and it ends where the record is');
    });

    // A save reads the record, changes it and writes it back. Two at the same
    // moment must not both read the same text, or the later write drops what
    // the earlier one added: every comment, and every move, must be in the file.
    await t('comments and moves of one record saved at the same time are all kept', async () => {
        await setTriggers([
            { id: 'mixed-said', event: 'commented', store: 'bugs', automation: 'rec' },
            { id: 'mixed-moved', event: 'status-changed', store: 'bugs', automation: 'rec' },
        ]);
        const saves = [];
        for (let i = 0; i < 30; i++) saves.push(post('/api/bugs/1/comments', { author: 'carol', body: `together c${i}` }));
        for (let i = 0; i < 15; i++) {
            saves.push(post('/api/bugs/1', { status: i % 2 ? 'investigation' : 'testing', comment: `together m${i}` }));
        }
        const answers = await Promise.all(saves);
        assert.deepEqual(answers.filter((a) => a.status !== 200).map((a) => `${a.status} ${JSON.stringify(a.body)}`), [], 'every save succeeded');
        const file = readFileSync(join(bugs, 'BUG-0001.md'), 'utf8');
        const missing = [...Array.from({ length: 30 }, (_, i) => `together c${i}`), ...Array.from({ length: 15 }, (_, i) => `together m${i}`)]
            .filter((body) => !new RegExp(`^${body}$`, 'm').test(file));
        assert.deepEqual(missing, [], 'every comment is in the file');
        // The status is the one the last move in the history went to.
        const moves = [...file.matchAll(/^- \S+ · [^·\n]+ · status: (\S+) -> (\S+)$/gm)];
        const status = file.match(/^status: (.*)$/m)[1].trim();
        assert.equal(moves.at(-1)[2], status, 'the file stands where its last move went');
        // Each move starts where the one before it ended: none was written over.
        const tail = moves.slice(-15);
        for (let i = 1; i < tail.length; i++) assert.equal(tail[i][1], tail[i - 1][2], `move ${i} starts where move ${i - 1} ended`);
    });

    // A delete waits for a save of the record that is under way: moved to the
    // trash in the middle of it, the save would write the file back, and the
    // record would be both deleted and in the store.
    await t('a delete at the same moment as saves of the record never leaves it back in the store', async () => {
        for (let round = 0; round < 8; round++) {
            const made = await post('/api/bugs', { title: `Doomed ${round}` });
            assert.equal(made.status, 200, JSON.stringify(made.body));
            const id = made.body.bug?.id ?? made.body.id;
            const file = join(bugs, `BUG-${String(id).padStart(4, '0')}.md`);
            const answers = await Promise.all([
                post(`/api/bugs/${id}`, { status: 'investigation', comment: `last words ${round}` }),
                post(`/api/bugs/${id}/comments`, { author: 'carol', body: `still here ${round}?` }),
                call('DELETE', `/api/bugs/${id}`),
            ]);
            const gone = answers[2];
            assert.ok([200, 404].includes(gone.status), JSON.stringify(gone.body));
            if (gone.status === 200) assert.ok(!existsSync(file), `round ${round}: deleted, yet BUG-${id} is back in the store`);
        }
    });

    await t('saves to several backlog records at once, with a backlog trigger reading them, all succeed and all are kept', async () => {
        const ids = [2];
        for (let i = 0; i < 3; i++) {
            const made = await post('/api/backlog', { title: `Together ${i}`, type: 'story' });
            assert.equal(made.status, 200, JSON.stringify(made.body));
            ids.push(made.body.item?.id ?? made.body.id);
        }
        await setTriggers([
            { id: 'plan-said', event: 'commented', store: 'backlog', automation: 'rec' },
            { id: 'plan-moved', event: 'status-changed', store: 'backlog', automation: 'rec' },
        ]);
        const saves = [];
        for (const id of ids) {
            for (let i = 0; i < 8; i++) saves.push(post(`/api/backlog/${id}/comments`, { author: 'dave', body: `plan ${id}.${i}` }));
            for (let i = 0; i < 4; i++) saves.push(post(`/api/backlog/${id}`, { status: i % 2 ? 'draft' : 'refined' }));
        }
        const answers = await Promise.all(saves);
        assert.deepEqual(answers.filter((a) => a.status !== 200).map((a) => `${a.status} ${JSON.stringify(a.body)}`), [], 'every save succeeded');
        const files = readdirSync(backlog).map((f) => readFileSync(join(backlog, f), 'utf8'));
        for (const id of ids) {
            for (let i = 0; i < 8; i++) {
                assert.ok(files.some((f) => new RegExp(`^plan ${id}\\.${i}$`, 'm').test(f)), `plan ${id}.${i} is kept`);
            }
        }
    });

    // The triggers read the backlog under the write gates of every record in
    // their batch, in name order. A retype holds the old file's gate and then
    // takes the new one's, which is not always that order: with both names in
    // one batch, a reader that waited while holding one gate and a retype going
    // the other way each waited for the other for ever, and no backlog save of
    // that record (and no trigger in the store) ever finished again.
    await t('retypes back and forth while backlog triggers read the record never hang a save', async () => {
        const made = await post('/api/backlog', { title: 'Back and forth', type: 'story' });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        const id = made.body.item?.id ?? made.body.id;
        await setTriggers([
            { id: 'swap-moved', event: 'status-changed', store: 'backlog', automation: 'rec' },
            { id: 'swap-made', event: 'created', store: 'backlog', automation: 'rec' },
            { id: 'swap-said', event: 'commented', store: 'backlog', automation: 'rec' },
        ]);
        const timed = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body), signal: AbortSignal.timeout(20000) })
            .then((r) => r.status, (err) => `no answer (${err.name})`);
        for (let round = 0; round < 15; round++) {
            const answers = await Promise.all([
                timed(`/api/backlog/${id}`, { status: round % 2 ? 'draft' : 'refined' }),
                timed(`/api/backlog/${id}`, { type: round % 2 ? 'story' : 'task' }),
                timed(`/api/backlog/${id}/comments`, { author: 'dave', body: `swap ${round}` }),
                timed(`/api/backlog/${id}`, { type: round % 2 ? 'task' : 'story' }),
            ]);
            assert.ok(answers.every((a) => typeof a === 'number'), `round ${round}: ${answers.join(', ')}`);
        }
        // And the triggers still go afterwards: the store's queue is not stuck.
        // Listed, run or skipped: the swaps may have used up the minute's runs.
        await setTriggers([{ id: 'swap-after', event: 'commented', store: 'backlog', automation: 'rec' }]);
        const after = await timed(`/api/backlog/${id}/comments`, { author: 'dave', body: 'after the swaps' });
        assert.equal(after, 200);
        let seen = null;
        for (let i = 0; i < 100 && !seen; i++) {
            seen = (await runs()).find((x) => x.trigger === 'swap-after');
            if (!seen) await sleep(100);
        }
        assert.ok(seen, 'a trigger goes after the swaps');
    });

    await t('a trigger left pointing at a missing automation is listed as failed once, not on every change', async () => {
        // As a merge could leave it: written by hand, past the save's checks.
        const saved = JSON.parse(readFileSync(projectJson, 'utf8'));
        saved.triggers = [{ id: 'lost', event: 'commented', store: 'bugs', automation: 'gone' }];
        writeFileSync(projectJson, JSON.stringify(saved, null, 2));
        await sleep(500);
        assert.equal((await post('/api/bugs/3/comments', { author: 'carol', body: 'one' })).status, 200);
        assert.equal((await post('/api/bugs/3/comments', { author: 'carol', body: 'two' })).status, 200);
        let lost = [];
        for (let i = 0; i < 30 && lost.length === 0; i++) {
            lost = (await runs()).filter((x) => x.trigger === 'lost');
            if (lost.length === 0) await sleep(100);
        }
        await sleep(1500);
        lost = (await runs()).filter((x) => x.trigger === 'lost');
        assert.equal(lost.length, 1, 'listed once');
        assert.equal(lost[0].outcome, 'failed');
        assert.match(lost[0].error, /the automation 'gone', which this project does not have/);
    });
} catch (err) {
    console.error(err);
    console.error(log);
    fail++;
} finally {
    await stop();
    try { rmSync(TMP, { recursive: true, force: true }); } catch { /* still held */ }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
