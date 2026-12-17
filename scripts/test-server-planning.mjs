/**
 * test-server-planning.mjs — allocations, calculated fields, team fields and
 * planning (EPIC-0080), against the REAL server.
 *
 * Run on purpose, like the other test-server scripts (`npm run test:server`):
 * the server is built into a temporary folder and started over a throwaway
 * project, and spoken to over HTTP and through the files.
 *
 * THE LAYOUT. One project, `demo`: an epic, a story under it and a task under
 * the story, and a second plain project, `plain`, that never turns planning on
 * and must read exactly as before. alice and bob are on the roster.
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TMP = mkdtempSync(join(tmpdir(), 'bugdesk-planning-'));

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

const demo = project('demo', {
    'EPIC-0001.md': item({ id: 1, type: 'epic', title: '"Epic"', status: 'refined' }),
    'STORY-0002.md': item({ id: 2, type: 'story', title: '"Story"', status: 'draft', parent: 1 }),
    'TASK-0003.md': item({ id: 3, type: 'task', title: '"Task"', status: 'draft', parent: 2 }),
}, {
    collaborators: [
        { name: 'alice', agent: 'alice_agent', added: '2026-09-01' },
        { name: 'bob', agent: 'bob_agent', added: '2026-09-02' },
    ],
});
const plain = project('plain', {
    'STORY-0001.md': item({ id: 1, type: 'story', title: '"Story"', status: 'draft' }),
}, null);
const projectFile = join(demo, 'config', 'project.json');
const doc = () => JSON.parse(readFileSync(projectFile, 'utf8'));

const toml = join(dir, 'projects.toml');
writeFileSync(toml, ['[user]', "name = 'alice'", '',
    '[projects.demo]', `bugs = '${join(demo, 'bugs')}'`, `backlog = '${join(demo, 'backlog')}'`, `config = '${join(demo, 'config')}'`, '',
    '[projects.plain]', `bugs = '${join(plain, 'bugs')}'`, `backlog = '${join(plain, 'backlog')}'`, `config = '${join(plain, 'config')}'`, '',
].join('\n'));

const port = await freePort();
const env = { ...process.env, BUGDESK_PROJECTS: toml, BUGDESK_STATE: join(dir, 'state'),
              ASPNETCORE_URLS: `http://127.0.0.1:${port}`, BUGDESK_TRACKER_HOME: join(dir, 'trackers') };
for (const k of Object.keys(env)) if (k.startsWith('BUGDESK_') && !['BUGDESK_PROJECTS', 'BUGDESK_STATE', 'BUGDESK_TRACKER_HOME'].includes(k)) delete env[k];
const proc = spawn('dotnet', [dll], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
proc.stdout.on('data', (d) => { log += d; });
proc.stderr.on('data', (d) => { log += d; });

async function call(method, path, body, proj = 'demo') {
    const r = await fetch(`http://127.0.0.1:${port}/p/${proj}${path}`, {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* csv */ }
    return { status: r.status, body: json, text };
}
const get = (p, proj) => call('GET', p, undefined, proj);
const post = (p, b, proj) => call('POST', p, b, proj);
const itemOf = async (id) => (await get(`/api/backlog/${id}`)).body.item;
const files = () => readdirSync(join(demo, 'backlog'));

try {
    for (let i = 0; i < 150; i++) {
        try { if ((await fetch(`http://127.0.0.1:${port}/api/projects`)).ok) break; } catch { /* not yet */ }
        await sleep(200);
    }

    await t('a project that never turns planning on has no allocation type and no calculated fields', async () => {
        const r = await get('/api/project/schema', 'plain');
        assert.equal(r.status, 200, log);
        const names = r.body.recordTypes.backlog.map((x) => x.name);
        assert.deepEqual(names, ['project', 'epic', 'story', 'task']);
        assert.ok(r.body.recordTypes.backlog.every((x) => x.lifecycle === true && !('children' in x)));
        const list = (await get('/api/backlog', 'plain')).body.items;
        assert.deepEqual(Object.keys(list[0].fields), []);
        const p = (await get('/api/project/planning', 'plain')).body;
        assert.equal(p.enabled, false);
    });

    await t('the formula check reads a formula and points at what is wrong', async () => {
        assert.equal((await post('/api/formula/check', { formula: 'SUM([Children].[Effort]) * 2' })).body.ok, true);
        const bad = (await post('/api/formula/check', { formula: 'SUM([Children].[Effort]' })).body;
        assert.equal(bad.ok, false);
        assert.match(bad.error, /not closed/);
        const fn = (await post('/api/formula/check', { formula: '[A] + FOO(1)' })).body;
        assert.equal(fn.ok, false);
        assert.equal(fn.pos, 6);
    });

    await t('turning planning on sets the project up: types, roll-ups, team fields, prefixes', async () => {
        const r = await post('/api/project/planning', { planning: { currency: 'CHF', unit: 'day' }, install: true });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const d = doc();
        assert.equal(d.planning.currency, 'CHF');
        assert.equal(d.schema.backlog.allocation.lifecycle, false);
        assert.deepEqual(d.schema.backlog.allocation.children, []);
        assert.ok(d.schema.backlog.story.fields.some((f) => f.name === 'effort' && f.type === 'calculated'));
        // The default Snooze field stays on every type: the store is now written.
        assert.ok(d.schema.backlog.story.fields.some((f) => f.name === 'not_before'));
        assert.ok(d.schema.bugs.bug.fields.some((f) => f.name === 'not_before'));
        assert.equal(d.numbering.backlog.prefix.allocation, 'ALLOC');
        assert.ok(d.team.fields.some((f) => f.name === 'day_rate' && f.dated));
        const s = (await get('/api/project/schema')).body;
        assert.deepEqual(s.warnings, []);
        const alloc = s.recordTypes.backlog.find((x) => x.name === 'allocation');
        assert.equal(alloc.lifecycle, false);
        assert.equal(alloc.prefix, 'ALLOC');
        // Made where they belong, so New does not offer them.
        assert.equal(d.schema.backlog.allocation.offerNew, false);
        assert.equal(d.schema.backlog.booking.offerNew, false);
        assert.equal(alloc.offerNew, false);
        assert.equal(s.recordTypes.backlog.find((x) => x.name === 'story').offerNew, true);
    });

    await t('turning it on again changes nothing the project chose', async () => {
        const before = JSON.stringify(doc().schema);
        const r = await post('/api/project/planning', { planning: { currency: 'CHF', unit: 'day' }, install: true });
        assert.equal(r.status, 200);
        assert.equal(JSON.stringify(doc().schema), before);
    });

    await t('team fields take dated values; overlapping ranges are refused', async () => {
        const bad = await post('/api/project/collaborators', { collaborators: [
            { name: 'alice', agent: 'alice_agent', fields: { day_rate: [
                { value: '800', from: '2026-01-01', to: '2027-03-01' }, { value: '900', from: '2027-02-01' }] } },
            { name: 'bob', agent: 'bob_agent' },
        ] });
        assert.equal(bad.status, 400);
        assert.match(bad.body.error, /overlap/);
        const ok = await post('/api/project/collaborators', { collaborators: [
            { name: 'alice', agent: 'alice_agent', fields: { day_rate: [
                { value: '800', from: '2026-01-01', to: '2027-02-28' }, { value: '900', from: '2027-03-01' }] } },
            { name: 'bob', agent: 'bob_agent', roles: [] },
        ] });
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
        assert.equal(doc().collaborators[0].fields.day_rate.length, 2);
    });

    await t('roles carry their own rate', async () => {
        const team = doc().team;
        const r = await post('/api/project/team', { ...team, roles: [
            { name: 'senior-dev', label: 'Senior developer', fields: { day_rate: [{ value: '1000', from: '2026-01-01' }] } }] });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(doc().team.roles[0].name, 'senior-dev');
    });

    let allocA, allocRole;
    await t('an allocation is filed under a story, and nothing can be filed under an allocation', async () => {
        const r = await post('/api/backlog', { type: 'allocation', title: 'alice on Story', parent: 2, assignee: 'alice',
            fields: { grain: 'month', start: '2027-01', commitment: 'confirmed' } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        allocA = r.body.item;
        assert.equal(allocA.status, 'planned');
        assert.ok(files().includes(`ALLOC-${String(allocA.id).padStart(4, '0')}.md`), files().join(','));
        const under = await post('/api/backlog', { type: 'task', title: 'no', parent: allocA.id });
        assert.equal(under.status, 400);
        assert.match(under.body.error, /takes no records under it/);
    });

    await t('effort rows are saved in the record\'s grain, and its effort and cost follow the dated rate', async () => {
        const wrong = await post(`/api/backlog/${allocA.id}/effort`, { rows: [{ period: '2027-01-05', amount: 2 }] });
        assert.equal(wrong.status, 400);
        assert.match(wrong.body.error, /by month/);
        const r = await post(`/api/backlog/${allocA.id}/effort`, { rows: [
            { period: '2027-01', amount: 5 }, { period: '2027-02', amount: 8 }, { period: '2027-03', amount: 4 }] });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const text = readFileSync(join(demo, 'backlog', `ALLOC-${String(allocA.id).padStart(4, '0')}.md`), 'utf8');
        assert.match(text, /## Effort\n\n- 2027-01: 5\n- 2027-02: 8\n- 2027-03: 4\n/);
        const a = r.body.item;
        assert.equal(a.fields.effort, '17');
        // January and February at 800, March at 900.
        assert.equal(a.fields.cost, String(13 * 800 + 4 * 900));
        assert.equal(a.rows.length, 3);
    });

    await t('a role stands in for a person, at the role\'s rate, and is not added to the team', async () => {
        const r = await post('/api/backlog', { type: 'allocation', title: 'senior on Task', parent: 3, assignee: 'role:senior-dev',
            fields: { grain: 'year', start: '2027' } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        allocRole = r.body.item;
        const e = await post(`/api/backlog/${allocRole.id}/effort`, { rows: [{ period: '2027', amount: 2 }] });
        assert.equal(e.body.item.fields.cost, '2000');
        await sleep(600);
        assert.ok(!doc().collaborators.some((c) => c.name.startsWith('role:')));
    });

    await t('the story and the epic roll up everything below them, nested', async () => {
        const task = await itemOf(3);
        assert.equal(task.fields.effort, '2');
        const story = await itemOf(2);
        assert.equal(story.fields.effort, '19');
        assert.equal(story.fields.cost, String(13 * 800 + 4 * 900 + 2000));
        const epic = await itemOf(1);
        assert.equal(epic.fields.effort, '19');
        assert.equal(epic.fields.remaining, '19');
        const list = (await get('/api/backlog')).body.items;
        assert.equal(list.find((x) => x.id === 1).fields.effort, '19');
    });

    await t('switching the assignee switches the rate', async () => {
        await post('/api/project/collaborators', { collaborators: [
            { name: 'alice', agent: 'alice_agent' },
            { name: 'bob', agent: 'bob_agent', fields: { day_rate: [{ value: '500' }] } },
        ] });
        const r = await post(`/api/backlog/${allocA.id}`, { assignee: 'bob' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await itemOf(allocA.id)).fields.cost, String(17 * 500));
        // alice kept her rates: the editor that sent no fields for her kept them.
        assert.equal(doc().collaborators[0].fields.day_rate.length, 2);
    });

    await t('a calculated value cannot be typed over, and a page sending it back still saves', async () => {
        const r = await post('/api/backlog/2', { title: 'Story renamed', fields: { effort: '19' } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const text = readFileSync(join(demo, 'backlog', 'STORY-0002.md'), 'utf8');
        assert.doesNotMatch(text, /^effort:/m);
    });

    await t('Log effort books onto the parent without opening a child, adding to the period', async () => {
        const r = await post('/api/backlog/2/log-effort', { assignee: 'alice', period: '2027-01-05', amount: 1.5 });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const again = await post('/api/backlog/2/log-effort', { assignee: 'alice', period: '2027-01-05', amount: 1 });
        const story = again.body.item;
        const bookings = story.childItems.filter((c) => c.type === 'booking');
        assert.equal(bookings.length, 1);
        assert.deepEqual(bookings[0].rows, [{ period: '2027-01-05', amount: 2.5 }]);
        assert.equal(story.fields.actual, '2.5');
        assert.equal(story.fields.remaining, '16.5');
    });

    await t('a story whose children are only allocations and bookings is finished when it is done', async () => {
        const types = (await get('/api/project/schema')).body.recordTypes.backlog;
        const alloc = types.find((x) => x.name === 'allocation');
        assert.equal(alloc.statuses.length, 1);
        assert.equal(alloc.statuses[0].category, 'finished');
    });

    await t('the CSV export has one line per effort row, with planned and actual told apart', async () => {
        const r = await get('/api/backlog/effort.csv?root=1');
        assert.equal(r.status, 200);
        const lines = r.text.replace(/^﻿/, '').trim().split(/\r\n/);
        assert.equal(lines[0], 'record,type,kind,title,parent,parent_title,epic,assignee,commitment,period,start,effort,rate,cost,currency');
        assert.equal(lines.length, 1 + 3 + 1 + 1);
        assert.ok(lines.some((l) => l.includes(',actual,') && l.includes('2027-01-05')));
        assert.ok(lines.every((l, i) => i === 0 || l.endsWith(',CHF')));
    });

    await t('a formula that reads itself in a circle is refused on save', async () => {
        const schema = (await get('/api/project/schema')).body.schema;
        schema.backlog.story.fields.push(
            { name: 'a', label: 'A', type: 'calculated', formula: '[B] + 1' },
            { name: 'b', label: 'B', type: 'calculated', formula: '[A] + 1' });
        const r = await post('/api/project/schema', { schema });
        assert.equal(r.status, 400);
        assert.match(JSON.stringify(r.body), /circle: A → B → A|circle: B → A → B/);
    });

    await t('an allocation with a hand-written effort section reads its rows', async () => {
        const f = `ALLOC-${String(allocRole.id).padStart(4, '0')}.md`;
        const text = readFileSync(join(demo, 'backlog', f), 'utf8').replace('- 2027: 2', '- 2027: 3\n- 2028: 1');
        writeFileSync(join(demo, 'backlog', f), text);
        await sleep(300);
        const a = await itemOf(allocRole.id);
        assert.deepEqual(a.rows, [{ period: '2027', amount: 3 }, { period: '2028', amount: 1 }]);
        assert.equal(a.fields.effort, '4');
    });

    await t('the allocation table saves as one: new lines, changed lines, a new grain, a line taken off', async () => {
        const made = await post('/api/backlog', { type: 'task', title: 'Planned task', parent: 1 });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        const id = made.body.item.id;
        let r = await post(`/api/backlog/${id}/allocations`, { grain: 'month', start: '2027-01', lines: [
            { assignee: 'alice', commitment: 'tentative', rows: [{ period: '2027-01', amount: 2 }, { period: '2027-02', amount: 3 }] },
            { assignee: 'role:dev', commitment: 'confirmed', rows: [{ period: '2027-01', amount: 1 }] }] });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        let lines = r.body.item.childItems.filter((c) => c.type === 'allocation');
        assert.equal(lines.length, 2);
        assert.equal(r.body.item.fields.effort, '6');
        const [a, b] = lines;
        assert.equal(a.fields.grain, 'month');
        assert.equal(a.fields.start, '2027-01');
        assert.equal(b.fields.commitment, 'confirmed');
        // Coarser: the client adds up; the server takes the grain for every line.
        r = await post(`/api/backlog/${id}/allocations`, { grain: 'year', start: '2027', lines: [
            { id: a.id, assignee: 'bob', commitment: 'confirmed', expectUpdated: a.updated, rows: [{ period: '2027', amount: 5 }] }],
            remove: [b.id] });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        lines = r.body.item.childItems.filter((c) => c.type === 'allocation');
        assert.equal(lines.length, 1);
        assert.equal(lines[0].assignee, 'bob');
        assert.equal(lines[0].title, 'bob on Planned task');   // the title the table made follows
        assert.equal(lines[0].fields.grain, 'year');
        assert.deepEqual(lines[0].rows, [{ period: '2027', amount: 5 }]);
        assert.equal(r.body.item.fields.effort, '5');
        // A row in another grain refuses the whole save; nothing is written.
        const bad = await post(`/api/backlog/${id}/allocations`, { grain: 'year', start: '2027', lines: [
            { id: lines[0].id, assignee: 'bob', rows: [{ period: '2027-03', amount: 1 }] },
            { assignee: 'alice', rows: [{ period: '2027', amount: 1 }] }] });
        assert.equal(bad.status, 400);
        assert.equal((await itemOf(id)).childItems.filter((c) => c.type === 'allocation').length, 1);
        // An outdated `updated` is a conflict, not an overwrite.
        const stale = await post(`/api/backlog/${id}/allocations`, { grain: 'year', start: '2027', lines: [
            { id: lines[0].id, assignee: 'bob', expectUpdated: '2000-01-01T00:00Z', rows: [] }] });
        assert.equal(stale.status, 409);
    });

    await t('the booking assistant lists my records and sets amounts across them in one save', async () => {
        await post('/api/backlog/3', { assignee: 'alice', actor: 'alice' });
        let r = await post('/api/backlog/bookings', { assignee: 'alice', grain: 'day', cells: [
            { id: 3, period: '2027-02-01', amount: 1 }, { id: 3, period: '2027-02-02', amount: 0.5 }, { id: 1, period: '2027-02-01', amount: 0.25 }] });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        r = await get('/api/backlog/bookings?assignee=alice&grain=day&from=2027-02-01&to=2027-02-07');
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.ok(r.body.items.some((i) => i.id === 3 && i.assigned));
        assert.ok(r.body.items.some((i) => i.id === 1 && !i.assigned), 'a record booked on is listed though not assigned');
        assert.deepEqual(r.body.cells.filter((c) => c.id === 3).map((c) => [c.period, c.amount]), [['2027-02-01', 1], ['2027-02-02', 0.5]]);
        assert.equal((await itemOf(3)).fields.actual, '1.5');
        // Setting, not adding; nothing left takes the booking away.
        await post('/api/backlog/bookings', { assignee: 'alice', grain: 'day', cells: [{ id: 3, period: '2027-02-01', amount: 2 }] });
        assert.equal((await itemOf(3)).fields.actual, '2.5');
        await post('/api/backlog/bookings', { assignee: 'alice', grain: 'day', cells: [{ id: 1, period: '2027-02-01', amount: 0 }] });
        assert.equal((await itemOf(1)).childItems.filter((c) => c.type === 'booking' && c.assignee === 'alice' && c.fields.grain === 'day').length, 0);
        const bad = await post('/api/backlog/bookings', { assignee: 'alice', grain: 'day', cells: [{ id: 3, period: '2027-02', amount: 1 }] });
        assert.equal(bad.status, 400);
    });

    await t('a column added in the allocation table is a field on the type, saved per line', async () => {
        const add = await post('/api/project/schema/field', { store: 'backlog', type: 'allocation',
            field: { name: 'location', label: 'Location', type: 'choice', values: ['onsite', 'remote'] } });
        assert.equal(add.status, 200, JSON.stringify(add.body));
        const types = add.body.schema.backlog || add.body.schema;
        assert.ok(JSON.stringify(types).includes('"location"'), 'the new field is in the schema');
        const again = await post('/api/project/schema/field', { store: 'backlog', type: 'allocation',
            field: { name: 'location', label: 'Location', type: 'text' } });
        assert.equal(again.status, 400, 'a field name is taken once');
        const story = await itemOf(2);
        const alloc = story.childItems.find((c) => c.type === 'allocation');
        const line = (fields) => ({ id: Number(alloc.id), assignee: alloc.assignee, commitment: 'tentative',
            rows: [{ period: alloc.fields.start || '2027-01', amount: 1 }], fields });
        const grain = alloc.fields.grain || 'month';
        const start = alloc.fields.start || '2027-01';
        const bad = await post('/api/backlog/2/allocations', { grain, start, lines: [line({ location: 'mars' })] });
        assert.equal(bad.status, 400);
        assert.match(bad.body.error, /Location/);
        const ok = await post('/api/backlog/2/allocations', { grain, start, lines: [line({ location: 'remote' })] });
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
        assert.equal(ok.body.item.childItems.find((c) => c.id === alloc.id).fields.location, 'remote');
    });

    await t('the formula catalogue names every function, field, link and roll-up a formula can read', async () => {
        const c = (await get('/api/formula/catalogue?store=backlog')).body;
        assert.equal(c.ok, true);
        const fns = c.functions.map((f) => f.name);
        for (const name of ['SUM', 'COUNT', 'AVG', 'MIN', 'MAX', 'IF', 'COALESCE', 'ROUND', 'ABS', 'ISBLANK', 'NOT', 'DAYS', 'TODAY']) {
            assert.ok(fns.includes(name), `${name} is in the catalogue`);
        }
        assert.ok(c.functions.every((f) => f.signature && f.description && Array.isArray(f.params)));
        // Every function the catalogue names, the check reads.
        for (const f of c.functions) {
            const call = `${f.name}(${f.params.filter((p) => !/optional|…/.test(p)).map(() => '1').join(', ')})`;
            assert.equal((await post('/api/formula/check', { formula: call })).body.ok, true, call);
        }
        const names = (list) => list.map((x) => x.label);
        assert.ok(names(c.fields).includes('Title'));
        assert.ok(names(c.fields).includes('Effort'), 'a field of the store\'s types');
        const assignee = c.links.find((l) => l.name === 'Assignee');
        assert.ok(names(assignee.fields).includes('Day rate'), 'a team field behind the Assignee');
        assert.ok(names(c.collections).includes('Children'));
        assert.ok(names(c.collections.find((x) => x.name === 'Rows').fields).includes('Amount'));
        const allocations = c.collections.find((x) => x.name === 'Allocations');
        assert.ok(allocations && names(allocations.fields).includes('Cost'), 'a type, by its plural, with its fields');
    });

    await t('a view\'s formula columns are worked out on every record, with Tables\' functions', async () => {
        const r = await post('/api/backlog/formulas', { formulas: [
            { id: 'a', formula: 'UPPER(LEFT([Title], 3)) & "-" & LEN([Title])' },
            { id: 'b', formula: 'DATEDIFF("2026-12-01", DATEADD("2026-12-01", 1, "month"))' },
            { id: 'c', formula: 'SWITCH([Type], "epic", 1, "story", 2, 0)' },
            { id: 'd', formula: 'MAX(3, 7) + MIN(2, [ID])' },
            { id: 'e', formula: 'FORMATDATE("2026-03-05", "DD.MM.YYYY") & " " & QUARTER("2026-08-01") & " " & MOD(-7, 3)' },
            { id: 'f', formula: 'AND([ID] > 0, NOT(ISBLANK([Title]))) & "/" & TONUMBER("x") & "/" & SUBSTITUTE("a-b-c", "-", "+")' },
            { id: 'g', formula: 'SUM(' },
            { id: 'h', formula: '[Title] * 2' },
        ] });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const { values, kinds, errors, problems } = r.body;
        assert.equal(values['1'].a, 'EPI-4');
        assert.equal(values['1'].b, '31');
        assert.deepEqual([values['1'].c, values['2'].c, values['3'].c], ['1', '2', '0'], 'the default, and 0 is a value');
        assert.equal(values['1'].d, '8');
        assert.equal(values['1'].e, '05.03.2026 3 2');
        assert.equal(values['1'].f, 'true//a+b+c');
        assert.equal(kinds.a, 'text');
        assert.equal(kinds.b, 'number');
        assert.match(problems.g.error, /ends|closed/);
        assert.equal(values['1'].g, undefined);
        assert.match(errors.h['1'], /is text, where a number belongs/);
    });

    await t('a bug\'s calculated field is worked out when the bug is sent, with the team behind its assignee', async () => {
        const saved = await post('/api/project/schema', { schema: { bugs: { bug: { fields: [
            { name: 'tag', label: 'Tag', type: 'calculated', formula: 'UPPER([Severity]) & " " & [Assignee].[Name]', required: false, values: [] },
            { name: 'broken', label: 'Broken', type: 'calculated', formula: '[Severity] * 2', required: false, values: [] },
        ], hidden: [], statuses: [] } } } });
        assert.equal(saved.status, 200, JSON.stringify(saved.body));
        const made = await post('/api/bugs', { title: 'Crash on save', severity: 'high', assignee: 'alice' });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        assert.equal(made.body.bug.fields.tag, 'HIGH alice');
        const id = made.body.bug.id;
        const one = (await get(`/api/bugs/${id}`)).body.bug;
        assert.equal(one.fields.tag, 'HIGH alice');
        assert.match(one.calcErrors.broken, /is text/);
        const listed = (await get('/api/bugs')).body.bugs.find((b) => b.id === id);
        assert.equal(listed.fields.tag, 'HIGH alice');
        const file = readdirSync(join(demo, 'bugs')).find((f) => f.endsWith('.md'));
        assert.doesNotMatch(readFileSync(join(demo, 'bugs', file), 'utf8'), /^tag:/m, 'a calculated value is never written');
    });

    await t('the bug store\'s formula catalogue offers its own values and the team, and nothing to roll up', async () => {
        const c = (await get('/api/formula/catalogue?store=bugs')).body;
        assert.ok(c.fields.some((f) => f.label === 'Severity'));
        assert.ok(!c.fields.some((f) => f.label === 'Points'));
        assert.deepEqual(c.links.map((l) => l.name), ['Assignee', 'Reporter']);
        assert.deepEqual(c.collections, []);
    });

    await t('an allocation is in no workflow: it cannot be marked a duplicate', async () => {
        const story = await itemOf(2);
        const alloc = story.childItems.find((c) => c.type === 'allocation');
        const r = await post(`/api/backlog/${alloc.id}/duplicate-of`, { target: '3' });
        assert.equal(r.status, 400);
        assert.match(r.body.error, /no lifecycle/);
        assert.equal((await itemOf(alloc.id)).status, alloc.status);
    });
} finally {
    proc.kill();
    await sleep(300);
    try { rmSync(TMP, { recursive: true, force: true }); } catch { /* Windows holds a file a moment */ }
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log(log.slice(-3000)); process.exit(1); }
