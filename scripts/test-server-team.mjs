/**
 * test-server-team.mjs — Team adds whoever a record is assigned to
 * (STORY-0076, server/TeamGrowth.cs), against the REAL server.
 *
 * Run on purpose, like the other test-server scripts (`npm run test:server`):
 * the server is built into a temporary folder and started over a throwaway
 * project, and spoken to over HTTP and through the files.
 *
 * THE LAYOUT. One project, `demo`, whose roster is alice (agent alice_agent)
 * and carol, whose assistant is called `helper`. Two records are on disk before
 * the server starts, assigned to dave and erin, who are on no roster: the
 * opening scan must leave them off it. A third, BUG-0080 for tess, is in the
 * trash. The whole folder is one git repository, empty until the git tests at
 * the end commit it.
 *
 * Each test checks project.json itself, not only the API: the file is what is
 * committed and what every other checkout reads.
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TMP = mkdtempSync(join(tmpdir(), 'bugdesk-team-'));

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
const project = join(dir, 'demo');
const bugs = join(project, 'bugs');
const backlog = join(project, 'backlog');
const config = join(dir, 'config');
const rosterFile = join(config, 'project.json');
mkdirSync(bugs, { recursive: true });
mkdirSync(backlog, { recursive: true });
mkdirSync(config, { recursive: true });

const bugText = (id, assignee, title = `Bug ${id}`) =>
    `---\nid: ${id}\ntitle: "${title}"\nstatus: open\nseverity: medium\nassignee: ${assignee}\nreporter: alice\ncreated: 2026-12-01\nupdated: 2026-12-01T10:00Z\n---\n\n## Description\n\nbody\n`;
const bugFile = (id) => join(bugs, `BUG-${String(id).padStart(4, '0')}.md`);

writeFileSync(rosterFile, JSON.stringify({
    collaborators: [
        { name: 'alice', agent: 'alice_agent', added: '2026-09-01' },
        { name: 'carol', agent: 'helper', added: '2026-09-02' },
    ],
}, null, 2));
writeFileSync(bugFile(1), bugText(1, 'dave'));
// Deleted before this server started: in the trash, assigned to tess.
mkdirSync(join(config, 'trash'), { recursive: true });
writeFileSync(join(config, 'trash', '20261201-100000-BUG-0080.md'), bugText(80, 'tess'));
writeFileSync(join(backlog, 'STORY-0002.md'),
    '---\nid: 2\ntype: story\ntitle: "A story"\nstatus: ready\nassignee: erin\nreporter: alice\ncreated: 2026-12-01\nupdated: 2026-12-01T10:00Z\n---\n\n## Description\n\nbody\n');

// One repository over the store's folders and its settings, as in a real
// checkout, but with nothing committed until the git tests at the end: until
// then HEAD has no record, so no change looks as if git made it.
for (const args of [['init', '-q'], ['config', 'user.name', 'tester'], ['config', 'user.email', 'tester@example.invalid'],
                    ['config', 'core.autocrlf', 'false']]) {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
}

const toml = join(dir, 'projects.toml');
writeFileSync(toml, ['[user]', "name = 'alice'", '',
    '[projects.demo]', `bugs = '${bugs}'`, `backlog = '${backlog}'`, `config = '${config}'`, ''].join('\n'));

const port = await freePort();
const env = { ...process.env, BUGDESK_PROJECTS: toml, BUGDESK_STATE: join(dir, 'state'),
              ASPNETCORE_URLS: `http://127.0.0.1:${port}`, BUGDESK_TRACKER_HOME: join(dir, 'trackers') };
for (const k of Object.keys(env)) if (k.startsWith('BUGDESK_') && !['BUGDESK_PROJECTS', 'BUGDESK_STATE', 'BUGDESK_TRACKER_HOME'].includes(k)) delete env[k];
const proc = spawn('dotnet', [dll], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
proc.stdout.on('data', (d) => { log += d; });
proc.stderr.on('data', (d) => { log += d; });

const base = `http://127.0.0.1:${port}/p/demo`;
async function call(method, path, body) {
    const r = await fetch(base + path, {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
}
const post = (path, body) => call('POST', path, body);

/** The roster as committed: project.json on disk. */
const roster = () => JSON.parse(readFileSync(rosterFile, 'utf8')).collaborators;
const named = (name) => roster().filter((c) => String(c.name).toLowerCase() === name.toLowerCase());
/** The watcher waits for a quiet 250 ms before it reports a change. */
const until = async (check, ms = 5000) => {
    for (let waited = 0; waited < ms; waited += 100) {
        if (check()) return true;
        await sleep(100);
    }
    return check();
};

/** Read the event stream until a `team` event arrives, or give up. */
async function nextTeamEvent(trigger, ms = 5000) {
    const ctl = new AbortController();
    const res = await fetch(`${base}/api/events`, { signal: ctl.signal });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
        await reader.read();            // ": connected" — subscribed from here on
        await trigger();
        for (;;) {
            const { value, done } = await reader.read();
            if (done) return null;
            buf += dec.decode(value, { stream: true });
            const m = /event: team\ndata: (.*)\n\n/.exec(buf);
            if (m) return JSON.parse(m[1]);
        }
    } catch { return null; } finally {
        clearTimeout(timer);
        ctl.abort();
    }
}

try {
    for (let i = 0; i < 150; i++) {
        try { if ((await fetch(`http://127.0.0.1:${port}/api/projects`)).ok) break; } catch { /* not yet */ }
        await sleep(200);
    }
    // Opening the store is the first request that names it.
    assert.equal((await call('GET', '/api/bugs')).status, 200, log);
    await sleep(400);

    await t('the opening scan adds nobody: records already on disk are history', async () => {
        assert.deepEqual(named('dave'), [], JSON.stringify(roster()));
        assert.deepEqual(named('erin'), []);
    });

    await t('API: assigning a bug to a new name adds them once, with today\'s date and no agent', async () => {
        const r = await post('/api/bugs/1', { assignee: 'Frank' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const frank = named('frank');
        assert.equal(frank.length, 1, JSON.stringify(roster()));
        assert.equal(frank[0].name, 'Frank');
        assert.match(frank[0].added, /^\d{4}-\d{2}-\d{2}$/);
        assert.ok(!frank[0].agent, `no agent was chosen: ${JSON.stringify(frank[0])}`);
        // And the pickers' list has them.
        assert.ok((await call('GET', '/api/project')).body.assignees.includes('Frank'));
    });

    await t('no duplicates: the same name in another case, on another record, adds nothing', async () => {
        const made = await post('/api/bugs', { title: 'second', assignee: 'frank' });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        assert.equal(named('frank').length, 1, JSON.stringify(roster()));
        const item = await post('/api/backlog/2', { assignee: '  FRANK ' });
        assert.equal(item.status, 200, JSON.stringify(item.body));
        assert.equal(named('frank').length, 1, JSON.stringify(roster()));
    });

    await t('API: a new record that arrives assigned adds its assignee (bug and backlog)', async () => {
        assert.equal((await post('/api/bugs', { title: 'for ivan', assignee: 'ivan' })).status, 200);
        assert.equal(named('ivan').length, 1);
        const item = await post('/api/backlog', { title: 'for judy', type: 'story', assignee: 'judy' });
        assert.equal(item.status, 200, JSON.stringify(item.body));
        assert.equal(named('judy').length, 1, JSON.stringify(roster()));
    });

    await t("a collaborator's agent is not added as a person, by any of its names", async () => {
        const before = roster().length;
        for (const agent of ['helper', 'HELPER', 'alice_agent', 'frank_agent', 'nobody_agent']) {
            assert.equal((await post('/api/bugs/1', { assignee: agent })).status, 200);
        }
        assert.equal(roster().length, before, JSON.stringify(roster()));
    });

    await t('empty, "-" and blank assignees are ignored', async () => {
        const before = roster().length;
        for (const a of ['', '-', '   ']) assert.equal((await post('/api/bugs/1', { assignee: a })).status, 200);
        assert.equal(roster().length, before, JSON.stringify(roster()));
        assert.ok(!roster().some((c) => ['', '-'].includes(String(c.name).trim())));
    });

    await t('an unchanged assignee adds nothing; a removed name comes back only on its next assignment', async () => {
        // Bug 1 was assigned to dave on disk at startup and is now "-"; give it to kim.
        assert.equal((await post('/api/bugs/1', { assignee: 'kim' })).status, 200);
        assert.equal(named('kim').length, 1);
        // Remove kim from Team; her record still names her.
        const without = roster().filter((c) => c.name !== 'kim');
        assert.equal((await post('/api/project/collaborators', { collaborators: without })).status, 200);
        assert.deepEqual(named('kim'), []);
        // Saving her record without touching the assignee must not bring her back.
        assert.equal((await post('/api/bugs/1', { title: 'retitled' })).status, 200);
        assert.equal((await post('/api/bugs/1', { assignee: 'kim' })).status, 200, 'the same assignee again');
        assert.deepEqual(named('kim'), [], JSON.stringify(roster()));
        // Assigned away and back: that IS an assignment.
        assert.equal((await post('/api/bugs/1', { assignee: 'alice' })).status, 200);
        assert.equal((await post('/api/bugs/1', { assignee: 'kim' })).status, 200);
        assert.equal(named('kim').length, 1, JSON.stringify(roster()));
        assert.match(readFileSync(bugFile(1), 'utf8'), /^assignee: kim$/m, 'the record itself was written');
    });

    // The new record is a new file under a new number, but its assignee is the
    // original's, carried over: nobody assigned it, so a person removed from
    // Team stays removed. Assigning it afterwards is an assignment.
    await t('convert: the new record carries the original\'s assignee, which brings back nobody removed', async () => {
        const made = await post('/api/bugs', { title: 'to convert', assignee: 'lena' });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        const id = made.body.bug?.id ?? made.body.id;
        assert.ok(id, `no id in ${JSON.stringify(made.body)}`);
        assert.equal(named('lena').length, 1, 'added when the bug was assigned to her');
        const without = roster().filter((c) => c.name !== 'lena');
        await post('/api/project/collaborators', { collaborators: without });
        assert.deepEqual(named('lena'), []);
        const r = await post('/api/convert', { from: `BUG-${String(id).padStart(4, '0')}`, type: 'story', original: 'keep' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const story = r.body.created?.id;
        assert.ok(story, `no new record in ${JSON.stringify(r.body)}`);
        assert.deepEqual(named('lena'), [], JSON.stringify(roster()));
        assert.equal((await post(`/api/backlog/${story}`, { assignee: 'alice' })).status, 200);
        assert.equal((await post(`/api/backlog/${story}`, { assignee: 'lena' })).status, 200);
        assert.equal(named('lena').length, 1, JSON.stringify(roster()));
    });

    // The new record is written, and adds its assignee, before the original;
    // when the original then cannot be written, the new record is taken back,
    // but the person stays on Team, so the answer must say so.
    await t('convert: a new record taken back says whom it added to Team', async () => {
        const made = await post('/api/bugs', { title: 'convert, then fail' });
        const id = made.body.bug?.id ?? made.body.id;
        const file = bugFile(id);
        chmodSync(file, 0o444);
        try {
            const r = await post(`/api/bugs/${id}`, { assignee: 'dana', convert: { store: 'backlog', type: 'story', original: 'keep' } });
            // Root (or a file system with no read-only bit) writes it anyway: nothing to test there.
            if (r.status === 200) { console.log('    (the read-only file was written; skipped)'); return; }
            assert.equal(r.status, 500, JSON.stringify(r.body));
            assert.match(r.body.error, /was taken back; dana was added to Team by it and is still there$/);
            assert.equal(named('dana').length, 1, JSON.stringify(roster()));
        } finally { chmodSync(file, 0o644); }
    });

    await t('file route: an agent editing a record file assigns it, and Team follows', async () => {
        writeFileSync(bugFile(1), bugText(1, 'grace'));
        assert.ok(await until(() => named('grace').length === 1), `grace was not added: ${JSON.stringify(roster())}\n${log}`);
        // The same file written again, assignee unchanged: nothing more.
        writeFileSync(bugFile(1), bugText(1, 'grace', 'retitled by hand'));
        await sleep(800);
        assert.equal(named('grace').length, 1);
    });

    await t('file route: a new record file arriving assigned adds its assignee; an agent name does not', async () => {
        writeFileSync(bugFile(90), bugText(90, 'heidi'));
        writeFileSync(bugFile(91), bugText(91, 'heidi_agent'));
        assert.ok(await until(() => named('heidi').length === 1), JSON.stringify(roster()));
        await sleep(500);
        assert.deepEqual(named('heidi_agent'), []);
    });

    await t('file route: a deleted record adds nobody, and its return is not a new assignment', async () => {
        const without = roster().filter((c) => c.name !== 'heidi');
        await post('/api/project/collaborators', { collaborators: without });
        unlinkSync(bugFile(90));
        await sleep(800);
        writeFileSync(bugFile(90), bugText(90, 'heidi'));
        await sleep(1000);
        assert.deepEqual(named('heidi'), [], JSON.stringify(roster()));
    });

    await t('file route: a record restored from a trash this server never saw filled is not a new assignment', async () => {
        writeFileSync(bugFile(80), bugText(80, 'tess'));
        await sleep(1000);
        assert.deepEqual(named('tess'), [], JSON.stringify(roster()));
    });

    await t('the change is announced on the event stream, with the new roster', async () => {
        const ev = await nextTeamEvent(() => post('/api/bugs/1', { assignee: 'mallory' }));
        assert.ok(ev, 'no team event');
        assert.equal(ev.added, 'mallory');
        assert.ok(ev.assignees.includes('mallory'), JSON.stringify(ev));
        assert.ok(ev.collaborators.some((c) => c.name === 'mallory'));
        // Saving Team in another window is announced too.
        const saved = await nextTeamEvent(() => post('/api/project/collaborators', { collaborators: roster() }));
        assert.ok(saved?.collaborators, 'no team event after a Team save');
    });

    await t('a roster that cannot be written never fails the record\'s own save', async () => {
        const good = readFileSync(rosterFile, 'utf8');
        chmodSync(rosterFile, 0o444);
        try {
            const r = await post('/api/bugs/1', { assignee: 'nina' });
            assert.equal(r.status, 200, JSON.stringify(r.body));
            assert.match(readFileSync(bugFile(1), 'utf8'), /^assignee: nina$/m);
            assert.equal(readFileSync(rosterFile, 'utf8'), good);
        } finally {
            chmodSync(rosterFile, 0o644);
        }
        // The assignment was remembered, so this save of a DIFFERENT record is
        // what tries nina again: she is not lost for good.
        assert.equal((await post('/api/backlog/2', { title: 'nudge' })).status, 200);
        assert.equal(named('nina').length, 1, JSON.stringify(roster()));
    });

    await t('flow and mass-action saves (a status, an assignee and a comment in one patch) add the assignee once', async () => {
        const flow = await post('/api/backlog/2', { status: 'in-progress', assignee: 'olga', comment: 'Taking it.', commentNote: 'Start' });
        assert.equal(flow.status, 200, JSON.stringify(flow.body));
        assert.equal(named('olga').length, 1, JSON.stringify(roster()));
        // A mass action is the same patch to several records.
        for (const id of [1, 90, 91]) {
            const r = await post(`/api/bugs/${id}`, { assignee: 'otto', comment: 'Reassigned in bulk.' });
            assert.equal(r.status, 200, JSON.stringify(r.body));
        }
        assert.equal(named('otto').length, 1, JSON.stringify(roster()));
    });

    await t("a single-quoted assignee in a file is the name without the quotes", async () => {
        writeFileSync(bugFile(92), bugText(92, "'vic'"));
        assert.ok(await until(() => named('vic').length === 1), JSON.stringify(roster()));
        assert.deepEqual(named("'vic'"), []);
    });

    await t('a project.json that does not parse survives record saves and a Team save, and nobody is lost', async () => {
        const good = readFileSync(rosterFile, 'utf8');
        const broken = good.replace(/\}\s*$/, ',,, }');
        writeFileSync(rosterFile, broken);
        await sleep(600);
        // Every request syncs the user's own name onto the roster: that must not
        // write over the broken file either.
        const r = await post('/api/bugs/1', { assignee: 'walt' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.match(readFileSync(bugFile(1), 'utf8'), /^assignee: walt$/m);
        assert.equal(readFileSync(rosterFile, 'utf8'), broken, 'the broken file was written over');
        const team = await post('/api/project/collaborators', { collaborators: [{ name: 'alice' }] });
        assert.equal(team.status, 409, JSON.stringify(team.body));
        const one = await post('/api/project/collaborator', { name: 'zed' });
        assert.equal(one.status, 409, JSON.stringify(one.body));
        assert.equal(readFileSync(rosterFile, 'utf8'), broken);
        // Fixed by hand: walt, assigned while it was broken, is added then.
        writeFileSync(rosterFile, good);
        assert.ok(await until(() => named('walt').length === 1), `walt was not added: ${readFileSync(rosterFile, 'utf8')}`);
        assert.ok(named('carol').length === 1 && named('alice').length === 1, 'the roster is whole');
    });

    await t('a Team save is announced once, not again as an outside change to project.json', async () => {
        const ctl = new AbortController();
        const res = await fetch(`${base}/api/events`, { signal: ctl.signal });
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        await reader.read();
        await post('/api/project/collaborators', { collaborators: roster() });
        const stop = Date.now() + 1500;
        try {
            while (Date.now() < stop) {
                const chunk = await Promise.race([reader.read(), sleep(stop - Date.now()).then(() => null)]);
                if (!chunk || chunk.done) break;
                buf += dec.decode(chunk.value, { stream: true });
            }
        } finally { ctl.abort(); }
        assert.match(buf, /event: team\n/);
        assert.doesNotMatch(buf, /event: store\ndata: [^\n]*"project/, buf);
    });

    await t('YAML null, "~" and "none" (the filters\' word for nobody) are not people', async () => {
        for (const a of ['none', 'None', 'null']) assert.equal((await post('/api/bugs/1', { assignee: a })).status, 200);
        writeFileSync(bugFile(93), bugText(93, 'null'));
        writeFileSync(bugFile(94), bugText(94, '~'));
        await sleep(900);
        for (const n of ['none', 'null', '~']) assert.deepEqual(named(n), [], JSON.stringify(roster()));
    });

    await t('parallel saves that each add somebody all answer 200, and so do reads meanwhile', async () => {
        const ids = [];
        for (let i = 0; i < 8; i++) {
            const made = await post('/api/bugs', { title: `parallel ${i}`, assignee: 'alice' });
            assert.equal(made.status, 200, JSON.stringify(made.body));
            ids.push(made.body.bug?.id ?? made.body.id);
        }
        const failures = [];
        let reading = true;
        const reader = (async () => {
            while (reading) {
                const r = await fetch(`${base}/api/project`);
                if (r.status !== 200) failures.push(`GET /api/project ${r.status}`);
                await r.arrayBuffer();
            }
        })();
        const names = [];
        for (let round = 0; round < 8; round++) {
            const rs = await Promise.all(ids.map((id, i) => {
                const name = `par${round}x${i}`;
                names.push(name);
                return post(`/api/bugs/${id}`, { assignee: name });
            }));
            rs.forEach((r, i) => { if (r.status !== 200) failures.push(`save ${ids[i]}: ${r.status} ${JSON.stringify(r.body)}`); });
        }
        reading = false;
        await reader;
        assert.deepEqual(failures, [], failures.slice(0, 5).join('\n'));
        const missing = names.filter((n) => named(n).length !== 1);
        assert.deepEqual(missing, [], `not added once: ${missing.join(', ')}`);
    });

    // ── git: the store's folders and its settings are one repository ──────────
    const git = (...args) => {
        const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
        return r.stdout;
    };
    const headFiles = () => git('show', '--name-only', '--format=', 'HEAD').trim().split('\n');

    await t('git: a record that comes in through a pull adds nobody', async () => {
        git('add', '-A', 'demo', 'config');
        git('commit', '-q', '-m', 'start');
        const other = join(TMP, 'other');
        spawnSync('git', ['clone', '-q', dir, other], { encoding: 'utf8' });
        const theirs = join(other, 'demo', 'bugs', 'BUG-0095.md');
        writeFileSync(theirs, bugText(95, 'quinn'));
        const g2 = (...a) => { const r = spawnSync('git', ['-C', other, ...a], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); };
        g2('add', '-A');
        g2('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'BUG-0095 for quinn');
        git('pull', '-q', '--no-rebase', other, 'HEAD');
        assert.ok(readFileSync(bugFile(95), 'utf8').includes('quinn'), 'the pull brought the record');
        await sleep(1200);
        assert.deepEqual(named('quinn'), [], JSON.stringify(roster()));
        assert.equal(git('status', '--porcelain', '--', 'config').trim(), '', 'project.json was left alone');
    });

    await t('git: with commit after save on, the roster change goes into the record\'s commit', async () => {
        const doc = JSON.parse(readFileSync(rosterFile, 'utf8'));
        doc.git = { commitAfterSave: true };
        writeFileSync(rosterFile, JSON.stringify(doc, null, 2));
        git('add', '-A', 'demo', 'config');
        git('commit', '-q', '-m', 'commit after save');
        await sleep(600);
        const r = await post('/api/bugs/1', { assignee: 'rosa' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(named('rosa').length, 1);
        const files = git('show', '--name-only', '--format=', 'HEAD').trim().split('\n');
        assert.ok(files.includes('config/project.json'), files.join(', '));
        assert.ok(files.includes('demo/bugs/BUG-0001.md'), files.join(', '));
        assert.equal(git('status', '--porcelain', '--', 'config', 'demo').trim(), '');
    });

    await t('git: an auto-saved assignment carries project.json into ITS commit only, and only unchanged', async () => {
        const head = git('rev-parse', 'HEAD').trim();
        assert.equal((await post('/api/bugs/1', { assignee: 'sven', autosave: true })).status, 200);
        assert.equal(named('sven').length, 1);
        assert.equal(git('rev-parse', 'HEAD').trim(), head, 'an auto-save does not commit');
        // Another record's commit does not take project.json.
        assert.equal((await post('/api/bugs/90', { title: 'another record' })).status, 200);
        assert.ok(!headFiles().includes('config/project.json'), headFiles().join(', '));
        // The auto-saved record's own commit does.
        assert.equal((await post('/api/git/settle', { ref: 'BUG-0001' })).status, 200);
        assert.deepEqual(headFiles().sort(), ['config/project.json', 'demo/bugs/BUG-0001.md']);
        // project.json changed by somebody else after the add: left out.
        assert.equal((await post('/api/bugs/1', { assignee: 'tara', autosave: true })).status, 200);
        const doc = JSON.parse(readFileSync(rosterFile, 'utf8'));
        doc.note = 'a hand edit';
        writeFileSync(rosterFile, JSON.stringify(doc, null, 2));
        await sleep(500);
        assert.equal((await post('/api/git/settle', { ref: 'BUG-0001' })).status, 200);
        assert.deepEqual(headFiles(), ['demo/bugs/BUG-0001.md']);
        assert.notEqual(git('status', '--porcelain', '--', 'config').trim(), '', 'the hand edit is still uncommitted');
        git('add', '-A', 'config');
        git('commit', '-q', '-m', 'hand edit');
    });

    await t('git: an agent that edits a record and commits it at once still adds the assignee', async () => {
        // HEAD holds records now, so "matches HEAD" alone would read this as a pull.
        writeFileSync(bugFile(91), bugText(91, 'zed'));
        git('add', '--', 'demo/bugs/BUG-0091.md');
        git('commit', '-q', '-m', 'BUG-0091: for zed', '--', 'demo/bugs/BUG-0091.md');
        assert.ok(await until(() => named('zed').length === 1), `zed was not added: ${JSON.stringify(roster())}`);
        // A new record file, committed at once.
        writeFileSync(bugFile(50), bugText(50, 'yan'));
        git('add', '--', 'demo/bugs/BUG-0050.md');
        git('commit', '-q', '-m', 'BUG-0050: for yan', '--', 'demo/bugs/BUG-0050.md');
        assert.ok(await until(() => named('yan').length === 1), `yan was not added: ${JSON.stringify(roster())}`);
    });

    await t('git: an index lock held while an agent edits delays the add, it does not lose it', async () => {
        const lock = join(dir, '.git', 'index.lock');
        writeFileSync(lock, '');
        try {
            writeFileSync(bugFile(92), bugText(92, 'uma'));
            await sleep(900);
            assert.deepEqual(named('uma'), [], 'judged while git held the lock');
        } finally { unlinkSync(lock); }
        assert.ok(await until(() => named('uma').length === 1), `uma was not added: ${JSON.stringify(roster())}`);
    });

    await t('git: putting back the committed copy of a record is not a new assignment', async () => {
        // BUG-0091 is committed for zed. Take zed off Team, then edit and discard.
        await sleep(1500);
        await post('/api/project/collaborators', { collaborators: roster().filter((c) => c.name !== 'zed') });
        assert.deepEqual(named('zed'), []);
        writeFileSync(bugFile(91), bugText(91, 'xavier'));
        assert.ok(await until(() => named('xavier').length === 1), JSON.stringify(roster()));
        git('checkout', '--', 'demo/bugs/BUG-0091.md');
        await sleep(1200);
        assert.deepEqual(named('zed'), [], JSON.stringify(roster()));
    });

    // ── an outside edit that a BugDesk save of the same record overtakes ───────
    // The watcher waits for a quiet moment before it reports a change, and once
    // BugDesk has written the file it takes the file for its own echo. A save
    // landing in that moment must not lose the agent's assignment.
    const bump = (id, title) => post(`/api/bugs/${id}`, { title });

    await t('an agent assigns a record and BugDesk saves it at once: the name is still added', async () => {
        await sleep(400);
        writeFileSync(bugFile(1), bugText(1, 'race1'));
        assert.equal((await bump(1, 'saved right after the agent')).status, 200);
        assert.ok(await until(() => named('race1').length === 1), `race1 was not added: ${JSON.stringify(roster())}`);
    });

    await t('an agent assigns a record and comments through the API at once: the name is still added', async () => {
        await sleep(400);
        writeFileSync(bugFile(90), bugText(90, 'race2'));
        const r = await post('/api/bugs/90/comments', { body: 'done', author: 'alice_agent' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.ok(await until(() => named('race2').length === 1), `race2 was not added: ${JSON.stringify(roster())}`);
    });

    await t('an agent assigns a record while git holds the index, and BugDesk saves it meanwhile: still added', async () => {
        await sleep(400);
        const lock = join(dir, '.git', 'index.lock');
        writeFileSync(lock, '');
        try {
            writeFileSync(bugFile(92), bugText(92, 'race4'));
            await sleep(600);
            assert.equal((await bump(92, 'saved while the index was locked')).status, 200);
            await sleep(600);
        } finally { unlinkSync(lock); }
        assert.ok(await until(() => named('race4').length === 1), `race4 was not added: ${JSON.stringify(roster())}`);
    });

    await t('an index lock held for longer than five seconds is taken as stale, and the name is added', async () => {
        const lock = join(dir, '.git', 'index.lock');
        writeFileSync(lock, '');
        try {
            writeFileSync(bugFile(93), bugText(93, 'longlock'));
            assert.ok(await until(() => named('longlock').length === 1, 9000), `longlock was not added: ${JSON.stringify(roster())}`);
        } finally { unlinkSync(lock); }
    });

    // ── HEAD moving back to a commit that names somebody removed ──────────────
    const removeFromTeam = (name) => post('/api/project/collaborators',
        { collaborators: roster().filter((c) => c.name.toLowerCase() !== name) });

    await t('git: switching away and back within a second of a commit does not bring back a removed name', async () => {
        writeFileSync(bugFile(94), bugText(94, 'olda'));
        git('add', '--', 'demo/bugs/BUG-0094.md');
        git('commit', '-q', '-m', 'BUG-0094: for olda', '--', 'demo/bugs/BUG-0094.md');
        assert.ok(await until(() => named('olda').length === 1), JSON.stringify(roster()));
        await sleep(400);
        writeFileSync(bugFile(94), bugText(94, 'cleo'));
        git('add', '--', 'demo/bugs/BUG-0094.md');
        git('commit', '-q', '-m', 'BUG-0094: for cleo', '--', 'demo/bugs/BUG-0094.md');
        assert.ok(await until(() => named('cleo').length === 1), JSON.stringify(roster()));
        assert.equal((await removeFromTeam('cleo')).status, 200);
        assert.deepEqual(named('cleo'), []);
        git('checkout', '-q', 'HEAD~1');
        await sleep(700);
        git('checkout', '-q', '-');
        await sleep(1500);
        assert.ok(readFileSync(bugFile(94), 'utf8').includes('cleo'), 'back on the branch');
        assert.deepEqual(named('cleo'), [], JSON.stringify(roster()));
    });

    await t('git: a reset back to a commit that names a removed person does not bring them back', async () => {
        assert.equal((await removeFromTeam('olda')).status, 200);
        assert.deepEqual(named('olda'), []);
        git('reset', '-q', '--keep', 'HEAD~1');
        await sleep(1500);
        assert.ok(readFileSync(bugFile(94), 'utf8').includes('olda'), 'the reset put olda back in the file');
        assert.deepEqual(named('olda'), [], JSON.stringify(roster()));
    });

    await t('git: an agent that commits and then rebases (pull --rebase) still adds the assignee', async () => {
        // Something to rebase onto: a commit on another branch that touches no record.
        git('add', '-A', 'demo', 'config');
        git('commit', '-q', '--allow-empty', '-m', 'tidy');
        git('checkout', '-q', '-b', 'upstream');
        writeFileSync(join(project, 'notes.txt'), 'upstream work\n');
        git('add', '--', 'demo/notes.txt');
        git('commit', '-q', '-m', 'upstream work');
        git('checkout', '-q', '-');
        writeFileSync(bugFile(96), bugText(96, 'rebby'));
        git('add', '--', 'demo/bugs/BUG-0096.md');
        git('commit', '-q', '-m', 'BUG-0096: for rebby', '--', 'demo/bugs/BUG-0096.md');
        git('rebase', '-q', '--autostash', 'upstream');
        assert.ok(await until(() => named('rebby').length === 1, 9000), `rebby was not added: ${JSON.stringify(roster())}`);
    });

    await t('git: a project.json git ignores never fails the record\'s commit', async () => {
        await sleep(400);
        git('add', '-A', 'demo', 'config');
        git('commit', '-q', '--allow-empty', '-m', 'before ignoring');
        writeFileSync(join(dir, '.gitignore'), 'config/\n');
        git('rm', '-q', '--cached', 'config/project.json');
        git('add', '--', '.gitignore');
        git('commit', '-q', '-m', 'project.json is ignored');
        assert.equal(git('ls-files', '--', 'config/project.json').trim(), '');
        await sleep(600);
        const r = await post('/api/bugs/1', { assignee: 'ignatz' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(named('ignatz').length, 1);
        assert.deepEqual(headFiles(), ['demo/bugs/BUG-0001.md']);
        assert.equal(git('status', '--porcelain', '--', 'demo').trim(), '', 'the record was committed');
    });
} finally {
    proc.kill('SIGTERM');
    await new Promise((r) => { proc.once('exit', r); setTimeout(r, 3000); });
    try { rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    catch (err) { console.warn(`(left ${TMP}: ${err.code || err.message})`); }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
