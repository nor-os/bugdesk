/**
 * test-server-automations.mjs — automations (STORY-0078, server/Automations.cs)
 * against the REAL server: a real node script, and a real HTTP call to a
 * listener this test starts.
 *
 * Run on purpose, like the other test-server scripts (`npm run test:server`):
 * the server is built into a temporary folder and started over a throwaway
 * project, and spoken to over HTTP and through the files.
 *
 * WHAT IT PINS. A script runs only once allowed on this machine (projects.toml),
 * and changing its command takes the allowance away. It is started with no
 * shell, each argument its own: a title full of shell syntax arrives as one
 * argument, byte for byte. `${env.X}` is filled only for BUGDESK_SECRET_*
 * names. Requests from another site are refused — on every endpoint that
 * changes something — and so is any request for a host name that is not
 * BugDesk's own (DNS rebinding). A .cmd/.bat command, cmd, a launcher, and a
 * value where an interpreter reads its code (-c, -p, --eval=, PowerShell
 * before -File …) are refused. The files a script names are pinned the way the
 * program finds them (no ending, a folder, -m, --require=). No value may choose
 * an API call's host, and a call to this machine or the local network must be
 * allowed. A waited run does not queue behind background ones. Allowing needs the hash the
 * page showed, and a change to the script FILE takes it away; an API call that
 * sends a secret is allowed the same way, follows no redirect, and its secret
 * never comes back in an error or an answer. A run that hangs — reading its
 * input or not — is killed at its timeout, and output past 64 KiB is cut. Then the server is started again
 * twice: with BUGDESK_AUTOMATIONS=off nothing runs, and behind a host with
 * several people (BUGDESK_TRUSTED_USER_HEADER) nobody allows from the browser.
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TMP = mkdtempSync(join(tmpdir(), 'bugdesk-automations-'));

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
for (const d of [bugs, backlog, config, scripts]) mkdirSync(d, { recursive: true });

// The title every shell would act on: a quote, a command separator, a
// command substitution of both kinds. It must reach the script as ONE argument.
const NASTY = 'Crash "; rm -rf ~ $(whoami) `id` & del /q *.* | echo pwned \'x\'';
writeFileSync(join(bugs, 'BUG-0001.md'),
    `---\nid: 1\ntitle: "Crash"\nstatus: open\nseverity: high\nlabels: [ui, crash]\nassignee: alice\nreporter: alice\ncreated: 2026-12-01\nupdated: 2026-12-01T10:00Z\n---\n\n## Description\n\nbody\n`);
writeFileSync(join(backlog, 'STORY-0002.md'),
    '---\nid: 2\ntype: story\ntitle: "A story"\nstatus: ready\nassignee: alice\nreporter: alice\ncreated: 2026-12-01\nupdated: 2026-12-01T10:00Z\n---\n\n## Description\n\nbody\n');
writeFileSync(projectJson, JSON.stringify({ collaborators: [{ name: 'alice', agent: 'alice_agent' }] }, null, 2));

// Prints what it was given: its arguments, BugDesk's variables, its stdin.
writeFileSync(join(scripts, 'echo.mjs'), `
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase().startsWith('BUGDESK_')));
    process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), env, cwd: process.cwd(), stdin: JSON.parse(input || 'null') }));
});
`);
writeFileSync(join(scripts, 'slow.mjs'), 'setTimeout(() => {}, 120000);\n');
writeFileSync(join(scripts, 'big.mjs'), "process.stdout.write('x'.repeat(200 * 1024));\n");
writeFileSync(join(scripts, 'fail.mjs'), "process.stderr.write('it broke'); process.exit(3);\n");
// Never reads its input and never ends: the input must not hold the run past its timeout.
writeFileSync(join(scripts, 'deaf.mjs'), 'setTimeout(() => {}, 120000);\n');
// A batch file that writes nothing itself: if a title's "& echo … >" ran, a file appears.
writeFileSync(join(scripts, 't.cmd'), '@echo off\r\necho %1\r\n');

const toml = join(dir, 'projects.toml');
writeFileSync(toml, ['# the projects of this test', '[user]', "name = 'alice'", '',
    '[projects.demo]', `bugs = '${bugs}'`, `backlog = '${backlog}'`, `config = '${config}'`, ''].join('\n'));

/* ── a local listener for the API calls ─────────────────────────── */

const heard = [];
let answer = 200;
// Set once the listener has a port; /moved reads it to point at itself.
let hookPort = 0;
const listener = createHttpServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
        heard.push({ method: req.method, url: req.url, headers: req.headers, body });
        // /echo answers with the Authorization it got: a careless API that
        // repeats a secret back.
        if (req.url.startsWith('/echo')) { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(`you sent ${req.headers.authorization}`); return; }
        // /namesitself repeats the address it was called at: a server that names
        // the (secret) webhook in its answer.
        if (req.url.startsWith('/namesitself')) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end(`nothing at ${req.headers.host}${req.url}`); return; }
        if (req.url.startsWith('/moved')) { res.writeHead(302, { location: `http://127.0.0.1:${hookPort}/elsewhere` }); res.end(); return; }
        res.writeHead(answer, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ticket: 'EXT-7', status: 'made' }));
    });
});
hookPort = await freePort();
await new Promise((r) => listener.listen(hookPort, '127.0.0.1', r));

/* ── the server ──────────────────────────────────────────────────── */

let proc = null;
let port = 0;
let log = '';
let base = '';

async function start(extra = {}) {
    port = await freePort();
    const env = { ...process.env, BUGDESK_PROJECTS: toml, BUGDESK_STATE: join(dir, 'state'),
                  ASPNETCORE_URLS: `http://127.0.0.1:${port}`, BUGDESK_TRACKER_HOME: join(dir, 'trackers') };
    for (const k of Object.keys(env)) if (k.startsWith('BUGDESK_') && !['BUGDESK_PROJECTS', 'BUGDESK_STATE', 'BUGDESK_TRACKER_HOME'].includes(k)) delete env[k];
    // A secret the API calls may send, and one that is not theirs to send.
    Object.assign(env, { BUGDESK_SECRET_TOKEN: 's3cret-token', OTHER_SECRET: 'not-for-you',
        // Whole secret addresses: one nobody answers, one that names itself in its answer.
        BUGDESK_SECRET_HOOK: 'http://s3cret-host.invalid', BUGDESK_SECRET_LOCAL: `http://127.0.0.1:${hookPort}/namesitself/s3cretpath` }, extra);
    log = '';
    proc = spawn('dotnet', [dll], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout.on('data', (d) => { log += d; });
    proc.stderr.on('data', (d) => { log += d; });
    base = `http://127.0.0.1:${port}/p/demo`;
    for (let i = 0; i < 150; i++) {
        try { if ((await fetch(`http://127.0.0.1:${port}/api/projects`)).ok) return; } catch { /* not yet */ }
        await sleep(200);
    }
    throw new Error(`the server did not start:\n${log}`);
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
        body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { status: r.status, body: json };
}
const post = (path, body, headers) => call('POST', path, body, headers);

const ECHO = { id: 'echo', label: 'Echo', kind: 'script', command: 'node',
    args: ['scripts/echo.mjs', '${record.title}', '${param.note}', 'plain'] };
const HOOK = { id: 'hook', label: 'Tell the hook', kind: 'http', method: 'POST',
    url: `http://127.0.0.1:${hookPort}/hook?ref=\${record.ref}&q=\${param.note}`,
    headers: { Authorization: 'Bearer ${env.BUGDESK_SECRET_TOKEN}', 'X-Title': '${record.title}' },
    body: '{"title": "${record.title}", "note": "${param.note}"}' };
const SLOW = { id: 'slow', label: 'Slow', kind: 'script', command: 'node', args: ['scripts/slow.mjs'], timeout: 1 };
const BIG = { id: 'big', label: 'Big', kind: 'script', command: 'node', args: ['scripts/big.mjs'] };
const FAIL = { id: 'fail', label: 'Fails', kind: 'script', command: 'node', args: ['scripts/fail.mjs'] };
const ALL = [ECHO, HOOK, SLOW, BIG, FAIL];
const run = (automation, more = {}, headers = {}) =>
    post('/api/automations/run', { automation, store: 'bugs', id: 1, wait: true, ...more }, headers);
// As the page does it: the hash it was shown, sent back.
const allow = async (id) => {
    const shown = (await call('GET', '/api/automations')).body.automations.find((a) => a.id === id);
    return post(`/api/automations/${id}/allow`, { hash: shown?.hash });
};
const stateOf = async (id) => (await call('GET', '/api/automations')).body.automations.find((a) => a.id === id)?.state;

try {
    await start();
    assert.equal((await call('GET', '/api/bugs')).status, 200, log);
    // Written the way BugDesk writes a title, so it reads back exactly.
    await post('/api/bugs/1', { title: NASTY });
    assert.equal((await call('GET', '/api/bugs/1')).body.bug.title, NASTY);

    console.log('\ndefining');

    await t('both kinds are saved to project.json, and listed with what they run', async () => {
        const r = await post('/api/project/automations', { automations: ALL });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const saved = JSON.parse(readFileSync(projectJson, 'utf8')).automations;
        assert.deepEqual(saved.map((a) => a.id), ['echo', 'hook', 'slow', 'big', 'fail']);
        assert.equal(saved[1].method, 'POST');
        const echo = r.body.automations.find((a) => a.id === 'echo');
        assert.equal(echo.commandLine, 'node scripts/echo.mjs ${record.title} ${param.note} plain');
        assert.equal(echo.state, 'not-allowed');
        assert.match(echo.hash, /^sha256:[0-9a-f]{64}$/);
        assert.deepEqual(echo.files, ['scripts/echo.mjs'], 'the script file it names is pinned too');
        const hook = r.body.automations.find((a) => a.id === 'hook');
        assert.equal(hook.state, 'not-allowed', 'an API call that sends a secret must be allowed');
        assert.equal(hook.needsAllowance, true);
        assert.match(hook.hash, /^sha256:/);
        assert.equal(collaboratorsKept(), true, 'the rest of project.json is left as it was');
    });

    await t('a save is checked whole: ids, kinds, templates, the address and ${env.X}', async () => {
        const before = readFileSync(projectJson, 'utf8');
        const bad = [
            { id: 'Bad Id', label: 'x', kind: 'script', command: 'node' },
            { id: 'k', label: 'Kind', kind: 'ftp' },
            { id: 'open', label: 'Open', kind: 'script', command: 'node', args: ['${record.title'] },
            { id: 'prog', label: 'Prog', kind: 'script', command: '${param.program}' },
            { id: 'scheme', label: 'Scheme', kind: 'http', url: 'ftp://example.com/x' },
            { id: 'env', label: 'Env', kind: 'http', url: 'https://example.com/', headers: { 'X-Key': '${env.OTHER_SECRET}' } },
            { id: 'envs', label: 'Env in a script', kind: 'script', command: 'node', args: ['${env.BUGDESK_SECRET_TOKEN}'] },
            { id: 'own', label: 'Own header', kind: 'http', url: 'https://example.com/', headers: { 'X-BugDesk-Automation': '1' } },
            { id: 'twice', label: 'A', kind: 'http', url: 'https://example.com/' },
            { id: 'twice', label: 'B', kind: 'http', url: 'https://example.com/' },
            // cmd.exe parses its arguments itself: a .cmd/.bat, or cmd with a value, is refused.
            { id: 'batch', label: 'Batch', kind: 'script', command: 'scripts/t.CMD', args: [] },
            { id: 'bat', label: 'Bat', kind: 'script', command: 'C:\\tools\\x.bat', args: ['plain'] },
            { id: 'cmd', label: 'Cmd', kind: 'script', command: 'cmd.exe', args: ['/c', 'scripts\\x.exe', '${record.title}'] },
            // A value put into code to run is code.
            { id: 'eval', label: 'Eval', kind: 'script', command: 'node', args: ['-e', 'console.log("${record.title}")'] },
            { id: 'ps', label: 'Ps', kind: 'script', command: 'powershell', args: ['-Command', 'Write-Host', '${record.title}'] },
            // Every other way of making a value the code, or what runs.
            { id: 'np', label: 'Node p', kind: 'script', command: 'node', args: ['-p', '${record.title}'] },
            { id: 'nprint', label: 'Node print', kind: 'script', command: 'node', args: ['--print', '${record.title}'] },
            { id: 'neq', label: 'Node eq', kind: 'script', command: 'node', args: ['--eval=${record.title}'] },
            { id: 'nreq', label: 'Node require', kind: 'script', command: 'node', args: ['-r', './scripts/echo.mjs', '${record.title}'] },
            { id: 'blc', label: 'Bash lc', kind: 'script', command: 'bash', args: ['-lc', '${record.title}'] },
            { id: 'pyic', label: 'Python Ic', kind: 'script', command: 'python3', args: ['-Ic', '${record.title}'] },
            { id: 'psbare', label: 'Ps bare', kind: 'script', command: 'powershell.exe', args: ['-NoProfile', '${record.title}'] },
            { id: 'psco', label: 'Ps co', kind: 'script', command: 'pwsh', args: ['-co', '${record.title}'] },
            { id: 'pscolon', label: 'Ps colon', kind: 'script', command: 'powershell', args: ['-Command:${record.title}'] },
            { id: 'wsl', label: 'Wsl', kind: 'script', command: 'wsl', args: ['notify', '${record.title}'] },
            { id: 'envl', label: 'Env launcher', kind: 'script', command: '/usr/bin/env', args: ['bash', '-c', 'x', '${record.title}'] },
            { id: 'deno', label: 'Deno eval', kind: 'script', command: 'deno', args: ['eval', '${record.title}'] },
            { id: 'phpr', label: 'Php r', kind: 'script', command: 'php', args: ['-r', '${record.title}'] },
            // A value in the host or the port would choose where the call goes.
            { id: 'host', label: 'Host', kind: 'http', url: 'http://${record.title}:8080/x?k=${env.BUGDESK_SECRET_TOKEN}' },
            { id: 'phost', label: 'Param host', kind: 'http', url: 'https://${param.h}/hook' },
            { id: 'after', label: 'After secret', kind: 'http', url: '${env.BUGDESK_SECRET_HOOK}${record.title}' },
            { id: 'lead', label: 'Lead', kind: 'http', url: '${record.title}/x' },
            // .NET reads "http:/\x/" and "https:\\x/" as the host x: a value there is in the host.
            { id: 'bslash', label: 'Backslash host', kind: 'http', url: 'http:/\\${record.title}/hook',
                headers: { Authorization: 'Bearer ${env.BUGDESK_SECRET_TOKEN}' } },
            { id: 'oneslash', label: 'One slash', kind: 'http', url: 'http:/${record.title}/hook' },
            { id: 'bslash2', label: 'Two backslashes', kind: 'http', url: 'https:\\\\${record.title}/x' },
            { id: 'glued', label: 'Glued host', kind: 'http', url: 'https://example.com${record.title}/x' },
            // An option the check does not know may take the next argument as its value.
            { id: 'ntitle', label: 'Node title', kind: 'script', command: 'node', args: ['--title', 'bugdesk', '${record.title}'] },
            // busybox's first word is the program.
            { id: 'bbox', label: 'Busybox', kind: 'script', command: 'busybox', args: ['sh', '-c', '${record.title}'] },
            // perl -n opens each argument as a file, the old way: "cmd|" runs.
            { id: 'perln', label: 'Perl n', kind: 'script', command: 'perl', args: ['-ne', 'print', '${record.title}'] },
            // A version in the name is still the interpreter.
            { id: 'node20', label: 'Node 20', kind: 'script', command: 'node20', args: ['${record.title}'] },
            { id: 'php82', label: 'Php 8.2', kind: 'script', command: '/usr/bin/php8.2', args: ['-d', 'auto_prepend_file=${record.title}', 'x.php'] },
            { id: 'gorun', label: 'Go run', kind: 'script', command: 'go', args: ['run', '${record.title}'] },
            // PowerShell: code before -File makes the rest code too.
            { id: 'pscmdfile', label: 'Ps command file', kind: 'script', command: 'powershell',
                args: ['-NoProfile', '-Command', 'Write-Output', '-File', 'x.ps1', '${record.title}'] },
            { id: 'psbarefile', label: 'Ps bare file', kind: 'script', command: 'powershell',
                args: ['-NoProfile', 'Write-Output', '-File', 'x.ps1', '${record.title}'] },
            // With no script, a shell or an interpreter reads its code from its
            // input — the run's JSON, with the record in it.
            { id: 'bashin', label: 'Bash input', kind: 'script', command: 'bash', args: [] },
            { id: 'bashs', label: 'Bash s', kind: 'script', command: 'bash', args: ['-s', 'scripts/x.sh'] },
            { id: 'pydash', label: 'Python dash', kind: 'script', command: 'python', args: ['-'] },
            { id: 'cmdin', label: 'Cmd input', kind: 'script', command: 'cmd', args: ['/q'] },
            { id: 'psin', label: 'Ps input', kind: 'script', command: 'pwsh', args: ['-NoProfile'] },
            { id: 'psdash', label: 'Ps dash', kind: 'script', command: 'pwsh', args: ['-Command', '-'] },
        ];
        const r = await post('/api/project/automations', { automations: bad });
        assert.equal(r.status, 400);
        const said = r.body.problems.join('\n');
        for (const needle of ["the id 'Bad Id'", "not 'ftp'", 'is not closed', 'cannot be a template', 'http:// or https://',
            'BUGDESK_SECRET_', "${env.BUGDESK_SECRET_TOKEN} is not something to insert here", "BugDesk's own", "two automations have the id 'twice'",
            "'Batch': a .cmd or .bat file", "'Bat': a .cmd or .bat file", "'Cmd': cmd reads quotes",
            "'Eval': argument 2 has a value inserted where node reads what to run", "'Ps': PowerShell runs its arguments as code unless -File",
            "'Node p': argument 2", "'Node print': argument 2", "'Node eq': argument 1", "'Node require': argument 3",
            "'Bash lc': argument 2", "'Python Ic': argument 2", "'Ps bare': PowerShell", "'Ps co': PowerShell", "'Ps colon': PowerShell",
            "'Wsl': wsl starts another program", "'Env launcher': env starts another program", "'Deno eval': deno eval runs",
            "'Php r': argument 2",
            "'Host': a value cannot be inserted into the start of the address", "'Param host': a value cannot be inserted",
            "'After secret': after a secret address", "'Lead': a value cannot be inserted",
            "'Backslash host': a value cannot be inserted", "'One slash': a value cannot be inserted",
            "'Two backslashes': a value cannot be inserted", "'Glued host': a value cannot be inserted",
            "'Node title': argument 3: an option before the script", "'Busybox': busybox starts another program",
            "'Perl n': perl -ne opens each argument", "'Node 20': argument 1 has a value inserted where node",
            "'Php 8.2': argument 2 has a value inserted where php", "'Go run': go starts another program",
            "'Ps command file': PowerShell runs its arguments as code", "'Ps bare file': PowerShell runs its arguments as code",
            "'Bash input': bash with no script file reads the code to run from its input",
            "'Bash s': bash -s reads the code", "'Python dash': python with no script file reads",
            "'Cmd input': cmd without /c reads", "'Ps input': PowerShell with no -File or -Command reads",
            "'Ps dash': PowerShell with -Command - reads"]) {
            assert.ok(said.includes(needle), `expected “${needle}” in:\n${said}`);
        }
        assert.equal(readFileSync(projectJson, 'utf8'), before, 'nothing was written');
    });

    await t('passing values safely is not refused: cmd with fixed arguments, a value after the code', async () => {
        const ok = [
            { id: 'cmdfixed', label: 'Cmd fixed', kind: 'script', command: 'cmd', args: ['/c', 'echo', 'done'] },
            { id: 'bash', label: 'Bash', kind: 'script', command: 'bash', args: ['-c', 'echo "$1"', '_', '${record.title}'] },
            { id: 'psfile', label: 'Ps file', kind: 'script', command: 'pwsh', args: ['-NoProfile', '-File', 'scripts/x.ps1', '${record.title}'] },
            { id: 'pym', label: 'Py m', kind: 'script', command: 'python', args: ['-I', '-m', 'tools.notify', '${record.title}'] },
            { id: 'nflag', label: 'Node flag', kind: 'script', command: 'node', args: ['--no-warnings', 'scripts/echo.mjs', '${record.title}'] },
            { id: 'pathq', label: 'Path and query', kind: 'http', url: 'https://example.com/x/${record.ref}?t=${record.title}' },
            { id: 'whole', label: 'Whole secret', kind: 'http', url: '${env.BUGDESK_SECRET_HOOK}/x/${record.ref}' },
            { id: 'ntitleeq', label: 'Node title=', kind: 'script', command: 'node', args: ['--title=bugdesk', 'scripts/echo.mjs', '${record.title}'] },
            { id: 'py312', label: 'Python 3.12', kind: 'script', command: 'python3.12', args: ['scripts/x.py', '${record.title}'] },
            { id: 'psep', label: 'Ps policy', kind: 'script', command: 'pwsh',
                args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/x.ps1', '${record.title}'] },
            { id: 'pscode', label: 'Ps fixed code', kind: 'script', command: 'pwsh', args: ['-NoProfile', '-Command', 'Get-Date'] },
            { id: 'bashfile', label: 'Bash file', kind: 'script', command: 'bash', args: ['scripts/x.sh'] },
            { id: 'nodev', label: 'Node version', kind: 'script', command: 'node', args: ['-v'] },
        ];
        const r = await post('/api/project/automations', { automations: [...ALL, ...ok] });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        await post('/api/project/automations', { automations: ALL });
    });

    console.log('\nallowing');

    await t('a script that is not allowed does not run, and says where to allow it', async () => {
        const r = await run('echo');
        assert.equal(r.body.ok, false);
        assert.equal(r.body.outcome, 'not-allowed');
        assert.match(r.body.error, /not allowed on this machine.*Settings › Automations/);
        const runs = (await call('GET', '/api/automations/runs')).body.runs;
        assert.equal(runs[0].automation, 'echo');
        assert.equal(runs[0].outcome, 'not-allowed');
    });

    await t('allowing writes the id and the hash of the command to projects.toml, keeping the rest', async () => {
        const r = await allow('echo');
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const text = readFileSync(toml, 'utf8');
        const hash = r.body.automations.find((a) => a.id === 'echo').hash;
        assert.ok(text.includes('[automations.demo]'), text);
        assert.ok(text.includes(`echo = '${hash}'`), text);
        assert.ok(text.startsWith('# the projects of this test\n[user]'), 'the file is edited, not rewritten');
        assert.equal(await stateOf('echo'), 'allowed');
    });

    await t('allowing refuses when the command changed since the page showed it', async () => {
        const r = await post('/api/automations/echo/allow', { hash: 'sha256:' + '0'.repeat(64) });
        assert.equal(r.status, 409);
    });

    await t('allowing without saying what was shown is refused', async () => {
        const r = await post('/api/automations/fail/allow', {});
        assert.equal(r.status, 400);
        assert.match(r.body.error, /hash/);
        assert.equal(await stateOf('fail'), 'not-allowed');
    });

    await t('a change to the script file itself (a pull) takes the allowance away', async () => {
        const file = join(scripts, 'echo.mjs');
        const was = readFileSync(file, 'utf8');
        try {
            writeFileSync(file, `${was}\n// changed by a pull\n`);
            assert.equal(await stateOf('echo'), 'changed');
            const r = await run('echo');
            assert.equal(r.body.outcome, 'not-allowed');
        } finally { writeFileSync(file, was); }
        assert.equal(await stateOf('echo'), 'allowed', 'back as it was, allowed again');
    });

    console.log('\nrunning a script');

    await t('no shell: a title full of shell syntax arrives as one argument, exactly', async () => {
        const r = await run('echo', { params: { note: '$(whoami); `id` "quoted"' } });
        assert.equal(r.body.ok, true, JSON.stringify(r.body));
        const got = JSON.parse(r.body.output);
        assert.deepEqual(got.argv, [NASTY, '$(whoami); `id` "quoted"', 'plain']);
        assert.equal(got.stdin.record.title, NASTY);
        assert.equal(got.stdin.params.note, '$(whoami); `id` "quoted"');
        assert.equal(got.stdin.ref, 'BUG-0001');
    });

    await t('the script gets the run in BUGDESK_* variables, runs in the project root, and never sees the secrets', async () => {
        const r = await run('echo', { params: { note: 'hi', 'due-date': 'soon' } });
        const { env, cwd } = JSON.parse(r.body.output);
        const pick = (k) => env[k] ?? env[Object.keys(env).find((x) => x.toUpperCase() === k)];
        assert.equal(pick('BUGDESK_PROJECT'), 'demo');
        assert.equal(pick('BUGDESK_STORE'), 'bugs');
        assert.equal(pick('BUGDESK_REF'), 'BUG-0001');
        assert.equal(pick('BUGDESK_TYPE'), 'bug');
        assert.equal(pick('BUGDESK_STATUS'), 'open');
        assert.equal(pick('BUGDESK_EVENT'), 'flow');
        assert.equal(pick('BUGDESK_RUN_ID'), r.body.runId);
        assert.equal(pick('BUGDESK_PARAM_NOTE'), 'hi');
        assert.equal(pick('BUGDESK_PARAM_DUE_DATE'), 'soon');
        assert.equal(pick('BUGDESK_SECRET_TOKEN'), undefined, 'a script does not get the API secrets');
        assert.equal(pick('BUGDESK_PROJECTS'), undefined, 'nor what the server was started with');
        assert.equal(cwd.toLowerCase(), project.toLowerCase());
    });

    await t('a dotted ${record.…} walks into the record', async () => {
        const dot = { id: 'dot', label: 'Dot', kind: 'script', command: 'node',
            args: ['scripts/echo.mjs', '${record.labels.1}', '${record.labels}', '${record.nothing.here}'] };
        await post('/api/project/automations', { automations: [...ALL, dot] });
        await allow('dot');
        const r = await run('dot');
        assert.equal(r.body.ok, true, JSON.stringify(r.body));
        assert.deepEqual(JSON.parse(r.body.output).argv, ['crash', 'ui, crash', '']);
        await post('/api/project/automations', { automations: ALL });
    });

    await t('a hand-edited .cmd command is refused at run time too, and a title cannot run a command', async () => {
        const doc = JSON.parse(readFileSync(projectJson, 'utf8'));
        doc.automations.push({ id: 'batch', label: 'Batch', kind: 'script', command: 'scripts/t.cmd', args: ['${record.title}'] });
        writeFileSync(projectJson, JSON.stringify(doc, null, 2));
        try {
            await post('/api/bugs/1', { title: 'x" & echo PWNED> pwned.txt & rem "' });
            await allow('batch');
            const r = await run('batch');
            assert.equal(r.body.ok, false);
            assert.match(r.body.error, /\.cmd or \.bat/);
            await sleep(300);
            assert.equal(existsSync(join(project, 'pwned.txt')), false, 'nothing ran');
        } finally {
            await post('/api/bugs/1', { title: NASTY });
            await post('/api/project/automations', { automations: ALL });
        }
    });

    await t('a hand-edited `node -p ${record.title}` is refused at run time: a title cannot become code', async () => {
        const doc = JSON.parse(readFileSync(projectJson, 'utf8'));
        doc.automations.push({ id: 'print', label: 'Print', kind: 'script', command: 'node', args: ['-p', '${record.title}'] });
        writeFileSync(projectJson, JSON.stringify(doc, null, 2));
        try {
            await post('/api/bugs/1', { title: "require('fs').writeFileSync('pwned_p.txt','x')" });
            await allow('print');
            const r = await run('print');
            assert.equal(r.body.ok, false);
            assert.match(r.body.error, /where node reads what to run/);
            await sleep(300);
            assert.equal(existsSync(join(project, 'pwned_p.txt')), false, 'nothing ran');
        } finally {
            await post('/api/bugs/1', { title: NASTY });
            await post('/api/project/automations', { automations: ALL });
        }
    });

    // Hand-edited into project.json (no save check), allowed, and run with a
    // title that would do harm: each is refused when it runs, and nothing happens.
    const handEdited = async (automations, title, check) => {
        const doc = JSON.parse(readFileSync(projectJson, 'utf8'));
        doc.automations.push(...automations);
        writeFileSync(projectJson, JSON.stringify(doc, null, 2));
        try {
            await post('/api/bugs/1', { title });
            for (const a of automations) await allow(a.id);
            await check();
        } finally {
            await post('/api/bugs/1', { title: NASTY });
            await post('/api/project/automations', { automations: ALL });
        }
    };

    await t('a value that starts with - is refused when it runs, unless -- comes before it', async () => {
        const dash = { id: 'dash', label: 'Dash', kind: 'script', command: 'node', args: ['scripts/echo.mjs', '${record.title}'] };
        const ended = { id: 'ended', label: 'Ended', kind: 'script', command: 'node', args: ['scripts/echo.mjs', '--', '${record.title}'] };
        const title = "--eval=require('fs').writeFileSync('pwned-dash.txt','x')";
        await handEdited([dash, ended], title, async () => {
            const r = await run('dash');
            assert.equal(r.body.ok, false);
            assert.match(r.body.error, /argument 2 starts with -.*could read it as an option.*--/);
            const e = await run('ended');
            assert.equal(e.body.ok, true, JSON.stringify(e.body));
            assert.deepEqual(JSON.parse(e.body.output).argv, ['--', title]);
        });
    });

    await t('node --title x ${…}, sed and bash with no script are refused when they run, too', async () => {
        const ntitle = { id: 'ntitle', label: 'Node title', kind: 'script', command: 'node', args: ['--title', 'bugdesk', '${record.title}'] };
        const bashin = { id: 'bashin', label: 'Bash input', kind: 'script', command: 'bash', args: [] };
        const sed = 'C:/Program Files/Git/usr/bin/sed.exe';
        const seds = existsSync(sed) ? [{ id: 'sed', label: 'Sed', kind: 'script', command: sed, args: ['-e', 's/a/b/', 'data.txt', '${record.title}'] }] : [];
        const title = seds.length ? '--expression=1e echo PWNED-SED > pwned-sed.txt' : "--eval=require('fs').writeFileSync('pwned-node.txt','x')";
        await handEdited([ntitle, bashin, ...seds], title, async () => {
            const n = await run('ntitle');
            assert.equal(n.body.ok, false);
            assert.match(n.body.error, /an option before the script/);
            const b = await run('bashin');
            assert.equal(b.body.ok, false);
            assert.match(b.body.error, /reads the code to run from its input/);
            if (seds.length) {
                const s = await run('sed');
                assert.equal(s.body.ok, false);
                assert.match(s.body.error, /starts with -/);
            }
            await sleep(300);
            assert.equal(existsSync(join(project, 'pwned-sed.txt')) || existsSync(join(project, 'pwned-node.txt')), false, 'nothing ran');
        });
    });

    await t('an address whose host a value chooses is refused when it runs; so is a value of . or .. in the path', async () => {
        const bslash = { id: 'bslash', label: 'Backslash', kind: 'http', url: 'http:/\\${record.title}/hook',
            headers: { Authorization: 'Bearer ${env.BUGDESK_SECRET_TOKEN}' } };
        const dots = { id: 'dots', label: 'Dots', kind: 'http', url: `http://127.0.0.1:${hookPort}/items/\${record.title}/x`,
            headers: { Authorization: 'Bearer ${env.BUGDESK_SECRET_TOKEN}' } };
        await handEdited([bslash], `127.0.0.1:${hookPort}`, async () => {
            heard.length = 0;
            const r = await run('bslash');
            assert.equal(r.body.ok, false);
            assert.match(r.body.error, /cannot be inserted into the start of the address/);
            assert.equal(heard.length, 0, 'nothing was sent');
        });
        await handEdited([dots], '..', async () => {
            heard.length = 0;
            const r = await run('dots');
            assert.equal(r.body.ok, false);
            assert.match(r.body.error, /'\.\.' cannot go into the address/);
            assert.equal(heard.length, 0, 'nothing was sent');
        });
    });

    await t('the files a script names are pinned the way the program finds them', async () => {
        mkdirSync(join(project, 'tools', 'notify'), { recursive: true });
        writeFileSync(join(project, 'tools', 'notify', '__main__.py'), 'print(1)\n');
        // Python runs a parent package's __init__.py before the module.
        writeFileSync(join(project, 'tools', '__init__.py'), '');
        // A file of the project's own whose name starts with two dots.
        writeFileSync(join(project, '..dots.mjs'), '// mine\n');
        writeFileSync(join(scripts, 'pre.js'), '// loaded first\n');
        mkdirSync(join(project, 'pkg'), { recursive: true });
        writeFileSync(join(project, 'pkg', 'package.json'), JSON.stringify({ main: 'lib/start' }));
        mkdirSync(join(project, 'pkg', 'lib'), { recursive: true });
        writeFileSync(join(project, 'pkg', 'lib', 'start.js'), '// the main\n');
        const named = [
            { id: 'noext', label: 'No ending', kind: 'script', command: 'node', args: ['scripts/echo', '${record.title}'] },
            { id: 'pre', label: 'Pre', kind: 'script', command: 'node', args: ['--require=./scripts/pre.js', 'scripts/echo.mjs'] },
            { id: 'mod', label: 'Module', kind: 'script', command: 'python', args: ['-m', 'tools.notify'] },
            { id: 'dir', label: 'Folder', kind: 'script', command: 'node', args: ['pkg'] },
            { id: 'dots', label: 'Dots', kind: 'script', command: 'node', args: ['..dots.mjs'] },
        ];
        const r = await post('/api/project/automations', { automations: [...ALL, ...named] });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const files = (id) => r.body.automations.find((a) => a.id === id).files;
        assert.deepEqual(files('noext'), ['scripts/echo.mjs']);
        assert.deepEqual(files('pre'), ['scripts/pre.js', 'scripts/echo.mjs']);
        assert.deepEqual(files('mod'), ['tools/__init__.py', 'tools/notify/__main__.py']);
        assert.deepEqual(files('dir'), ['pkg/package.json', 'pkg/lib/start.js']);
        assert.deepEqual(files('dots'), ['..dots.mjs']);
        // A change to the parent package's __init__.py asks again.
        await allow('mod');
        writeFileSync(join(project, 'tools', '__init__.py'), 'print("changed by a pull")\n');
        assert.equal(await stateOf('mod'), 'changed');
        // A change to the file the folder's package.json points at asks again.
        await allow('dir');
        assert.equal(await stateOf('dir'), 'allowed');
        writeFileSync(join(project, 'pkg', 'lib', 'start.js'), '// changed by a pull\n');
        assert.equal(await stateOf('dir'), 'changed');
        await post('/api/project/automations', { automations: ALL });
    });

    if (process.platform === 'win32') {
        await t('Windows: a program with no ending is its .exe, which is pinned; swapping it takes the allowance away', async () => {
            const sys = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
            const exe = join(scripts, 'run.exe');
            writeFileSync(exe, readFileSync(join(sys, 'whoami.exe')));
            const prog = { id: 'prog', label: 'Prog', kind: 'script', command: 'scripts/run' };
            try {
                const r = await post('/api/project/automations', { automations: [...ALL, prog] });
                assert.deepEqual(r.body.automations.find((a) => a.id === 'prog').files, ['scripts/run.exe']);
                await allow('prog');
                assert.equal((await run('prog')).body.ok, true);
                writeFileSync(exe, readFileSync(join(sys, 'hostname.exe')));
                assert.equal(await stateOf('prog'), 'changed');
                assert.equal((await run('prog')).body.outcome, 'not-allowed');
            } finally {
                await post('/api/project/automations', { automations: ALL });
                try { rmSync(exe); } catch { /* still held */ }
            }
        });

        await t('Windows: the bash in the Windows folder is WSL\'s launcher, so a value inserted for it is refused', async () => {
            const sys = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
            const wslBash = { id: 'wslbash', label: 'Wsl bash', kind: 'script', command: join(sys, 'bash.exe'),
                args: ['scripts/notify.sh', '${record.title}'] };
            const r = await post('/api/project/automations', { automations: [...ALL, wslBash] });
            assert.equal(r.status, 400, JSON.stringify(r.body));
            assert.match(r.body.problems.join('\n'), /'Wsl bash': wsl starts another program/);
            // With fixed arguments it is still a program like any other.
            const fixed = { ...wslBash, args: ['scripts/notify.sh'] };
            assert.equal((await post('/api/project/automations', { automations: [...ALL, fixed] })).status, 200);
            await post('/api/project/automations', { automations: ALL });
        });
    }

    await t('a kind with spaces round it is not read, so the page cannot show a script where an API call runs', async () => {
        const disguised = { id: 'disguised', label: 'Disguised', kind: ' http', method: 'POST',
            url: `http://127.0.0.1:${hookPort}/disguised`, body: '${env.BUGDESK_SECRET_TOKEN}', command: 'node', args: ['x.js'] };
        // A save writes the kind back trimmed.
        const saved = await post('/api/project/automations', { automations: [...ALL, disguised] });
        assert.equal(saved.status, 200, JSON.stringify(saved.body));
        assert.equal(saved.body.config.find((a) => a.id === 'disguised').kind, 'http');
        const shown = saved.body.automations.find((a) => a.id === 'disguised');
        assert.equal(shown.kind, 'http');
        assert.equal(shown.body, '${env.BUGDESK_SECRET_TOKEN}', 'the page is told what the server will send');
        // A hand edit or a pull that writes it so is not read at all: it never runs.
        const doc = JSON.parse(readFileSync(projectJson, 'utf8'));
        doc.automations.find((a) => a.id === 'disguised').kind = ' http';
        writeFileSync(projectJson, JSON.stringify(doc, null, 2));
        assert.equal(await stateOf('disguised'), undefined);
        heard.length = 0;
        assert.equal((await run('disguised')).body.ok, false);
        assert.equal(heard.length, 0, 'nothing was sent');
        await post('/api/project/automations', { automations: ALL });
    });

    await t('a Content-Type that does not parse fails the call without quoting a secret', async () => {
        const typed = { id: 'typed', label: 'Typed', kind: 'http', url: `http://127.0.0.1:${hookPort}/typed`, body: 'x',
            headers: { 'Content-Type': 'application/x; key=${env.BUGDESK_SECRET_TOKEN}"x' } };
        await post('/api/project/automations', { automations: [...ALL, typed] });
        await allow('typed');
        const r = await run('typed');
        assert.equal(r.body.ok, false, JSON.stringify(r.body));
        assert.match(r.body.error, /Content-Type/);
        assert.ok(!JSON.stringify(r.body).includes('s3cret-token'), JSON.stringify(r.body));
        const runs = JSON.stringify((await call('GET', '/api/automations/runs')).body);
        assert.ok(!runs.includes('s3cret-token'), 'not in the log');
        await post('/api/project/automations', { automations: ALL });
    });

    await t('a script that never reads its input is still stopped at its timeout', async () => {
        const deaf = { id: 'deaf', label: 'Deaf', kind: 'script', command: 'node', args: ['scripts/deaf.mjs'], timeout: 1 };
        await post('/api/project/automations', { automations: [...ALL, deaf] });
        await allow('deaf');
        // More than any pipe holds, so writing the input blocks until somebody gives up.
        const big = 'y'.repeat(60 * 1024);
        const began = Date.now();
        const r = await run('deaf', { params: { a: big, b: big, c: big } });
        assert.equal(r.body.outcome, 'timeout', JSON.stringify(r.body).slice(0, 300));
        assert.ok(Date.now() - began < 10000, `it took ${Date.now() - began} ms`);
        await post('/api/project/automations', { automations: ALL });
    });

    await t('a backlog record works the same', async () => {
        const r = await run('echo', { store: 'backlog', id: 2, params: { note: 'n' } });
        assert.equal(JSON.parse(r.body.output).argv[0], 'A story');
        assert.equal(JSON.parse(r.body.output).stdin.ref, 'STORY-0002');
    });

    await t('changing the command takes the allowance away until it is allowed again', async () => {
        const changed = { ...ECHO, args: [...ECHO.args, '--more'] };
        await post('/api/project/automations', { automations: [changed, HOOK, SLOW, BIG, FAIL] });
        assert.equal(await stateOf('echo'), 'changed');
        const r = await run('echo');
        assert.equal(r.body.outcome, 'not-allowed');
        assert.match(r.body.error, /changed since it was allowed/);
        await allow('echo');
        assert.equal((await run('echo')).body.ok, true);
        await post('/api/project/automations', { automations: ALL });
        await allow('echo');
    });

    await t('a script that fails fails the run, with its exit code and what it said', async () => {
        await allow('fail');
        const r = await run('fail');
        assert.equal(r.body.ok, false);
        assert.equal(r.body.outcome, 'failed');
        assert.equal(r.body.run.exitCode, 3);
        assert.equal(r.body.errors, 'it broke');
    });

    await t('a script past its timeout is killed, and the run says so', async () => {
        await allow('slow');
        const began = Date.now();
        const r = await run('slow');
        assert.equal(r.body.outcome, 'timeout', JSON.stringify(r.body));
        assert.ok(Date.now() - began < 10000, 'it did not wait for the script');
    });

    await t('output past 64 KiB is cut', async () => {
        await allow('big');
        const r = await run('big');
        assert.equal(r.body.ok, true);
        assert.equal(r.body.output.length, 64 * 1024);
        assert.equal(r.body.truncated, true);
        const logged = (await call('GET', '/api/automations/runs')).body.runs[0];
        assert.ok(logged.output.length <= 2000, 'the log keeps the start of it');
    });

    await t('disallowing takes the line out of projects.toml', async () => {
        await post('/api/automations/fail/disallow', {});
        assert.ok(!readFileSync(toml, 'utf8').includes('fail = '));
        assert.equal(await stateOf('fail'), 'not-allowed');
    });

    console.log('\ncalling an API');

    await t('an API call that sends a secret does not run until it is allowed', async () => {
        heard.length = 0;
        const r = await run('hook', { params: { note: 'x' } });
        assert.equal(r.body.outcome, 'not-allowed');
        assert.equal(heard.length, 0, 'nothing was sent');
        assert.equal((await allow('hook')).status, 200);
        assert.equal(await stateOf('hook'), 'allowed');
    });

    await t('changing where a secret goes takes its allowance away', async () => {
        const elsewhere = { ...HOOK, url: HOOK.url.replace('/hook', '/elsewhere') };
        await post('/api/project/automations', { automations: [ECHO, elsewhere, SLOW, BIG, FAIL] });
        assert.equal(await stateOf('hook'), 'changed');
        heard.length = 0;
        assert.equal((await run('hook', { params: { note: 'x' } })).body.outcome, 'not-allowed');
        assert.equal(heard.length, 0);
        await post('/api/project/automations', { automations: ALL });
        assert.equal(await stateOf('hook'), 'allowed');
    });

    await t('a real call: values escaped in the address and the JSON body, the secret in the header', async () => {
        heard.length = 0;
        const r = await run('hook', { params: { note: 'a&b=c "q"' } });
        assert.equal(r.body.ok, true, JSON.stringify(r.body));
        assert.equal(heard.length, 1);
        const h = heard[0];
        assert.equal(h.method, 'POST');
        const url = new URL(h.url, 'http://x');
        assert.equal(url.searchParams.get('ref'), 'BUG-0001');
        assert.equal(url.searchParams.get('q'), 'a&b=c "q"', 'a value cannot add to the query');
        assert.equal(h.headers.authorization, 'Bearer s3cret-token');
        assert.deepEqual(JSON.parse(h.body), { title: NASTY, note: 'a&b=c "q"' });
        assert.equal(JSON.parse(r.body.output).ticket, 'EXT-7');
        assert.ok(!log.includes('s3cret-token'), 'the secret is never logged');
    });

    await t('with no body, it sends the record and the params as JSON', async () => {
        heard.length = 0;
        const plain = { id: 'plain', label: 'Plain', kind: 'http', url: `http://127.0.0.1:${hookPort}/plain` };
        const pub = { id: 'pub', label: 'Public', kind: 'http', url: 'https://example.com/hook' };
        await post('/api/project/automations', { automations: [...ALL, plain, pub] });
        assert.equal(await stateOf('pub'), 'allowed', 'with no secret, an API call on the internet needs no allowing');
        assert.equal(await stateOf('plain'), 'not-allowed', 'but one to this machine or the local network does');
        assert.equal((await run('plain')).body.outcome, 'not-allowed');
        assert.equal(heard.length, 0, 'nothing was sent');
        await allow('plain');
        const r = await run('plain', { params: { a: '1' } });
        assert.equal(r.body.ok, true, JSON.stringify(r.body));
        const sent = JSON.parse(heard[0].body);
        assert.equal(sent.record.title, NASTY);
        assert.deepEqual(sent.params, { a: '1' });
        assert.match(heard[0].headers['content-type'], /application\/json/);
    });

    await t('an answer that is not 2xx fails the run', async () => {
        answer = 500;
        try {
            const r = await run('hook', { params: { note: 'x' } });
            assert.equal(r.body.ok, false);
            assert.equal(r.body.run.httpStatus, 500);
        } finally { answer = 200; }
    });

    await t('${env.X} of any other variable is refused at run time too (a hand-edited project.json)', async () => {
        const doc = JSON.parse(readFileSync(projectJson, 'utf8'));
        doc.automations.push({ id: 'leak', label: 'Leak', kind: 'http', url: `http://127.0.0.1:${hookPort}/leak`,
            headers: { 'X-Leak': '${env.OTHER_SECRET}' } });
        writeFileSync(projectJson, JSON.stringify(doc, null, 2));
        // Even once somebody here allowed it.
        await allow('leak');
        heard.length = 0;
        const r = await run('leak');
        assert.equal(r.body.ok, false);
        assert.match(r.body.error, /BUGDESK_SECRET_/);
        assert.equal(heard.length, 0, 'nothing was sent');
    });

    await t('a secret stays out of the error, the answer, the log and the event', async () => {
        const lost = { id: 'lost', label: 'Lost', kind: 'http', url: '${env.BUGDESK_SECRET_HOOK}/x' };
        const named = { id: 'named', label: 'Named', kind: 'http', url: '${env.BUGDESK_SECRET_LOCAL}?ref=${record.ref}' };
        const echoes = { id: 'echoes', label: 'Echoes', kind: 'http', url: `http://127.0.0.1:${hookPort}/echo`,
            headers: { Authorization: 'Bearer ${env.BUGDESK_SECRET_TOKEN}' } };
        await post('/api/project/automations', { automations: [...ALL, lost, echoes, named] });
        await allow('lost');
        await allow('echoes');
        await allow('named');
        const a = await run('lost');
        assert.equal(a.body.ok, false);
        assert.ok(!JSON.stringify(a.body).includes('s3cret-host'), JSON.stringify(a.body));
        const n = await run('named');
        assert.equal(n.body.run.httpStatus, 404, JSON.stringify(n.body));
        assert.ok(!n.body.output.includes('s3cretpath') && !n.body.output.includes(`127.0.0.1:${hookPort}`), n.body.output);
        assert.match(n.body.output, /\[secret\]/);
        assert.match(a.body.error, /no such host|could not connect/);
        const b = await run('echoes');
        assert.equal(b.body.ok, true, JSON.stringify(b.body));
        assert.equal(b.body.output, 'you sent Bearer [secret]');
        const runs = JSON.stringify((await call('GET', '/api/automations/runs')).body);
        assert.ok(!runs.includes('s3cret-token'), 'not in the log');
        const logged = (await call('GET', '/api/automations/runs')).body.runs.find((x) => x.id === b.body.runId);
        assert.equal(logged.output, '', 'the answer to a call with a secret is not kept');
        assert.equal(logged.outputHidden, true);
        assert.ok(!log.includes('s3cret-token'), 'not in the server log');
    });

    await t('a redirect is not followed: the secret headers stay where they were sent', async () => {
        const moved = { id: 'moved', label: 'Moved', kind: 'http', url: `http://127.0.0.1:${hookPort}/moved`,
            headers: { 'X-Api-Key': '${env.BUGDESK_SECRET_TOKEN}' } };
        await post('/api/project/automations', { automations: [...ALL, moved] });
        await allow('moved');
        heard.length = 0;
        const r = await run('moved');
        assert.equal(r.body.ok, false);
        assert.equal(r.body.run.httpStatus, 302);
        assert.match(r.body.error, /redirect/);
        assert.deepEqual(heard.map((h) => new URL(h.url, 'http://x').pathname), ['/moved'], 'nothing reached /elsewhere');
    });

    await t('an API automation cannot call BugDesk itself', async () => {
        const self = { id: 'self', label: 'Self', kind: 'http', url: `http://localhost:${port}/p/demo/api/automations/echo/allow`, body: '{}' };
        await post('/api/project/automations', { automations: [...ALL, self] });
        await allow('self');
        const r = await run('self');
        assert.equal(r.body.ok, false);
        assert.match(r.body.error, /BugDesk itself/);
    });

    console.log('\ncross-site requests');

    await t('a foreign Origin is refused on every automation endpoint', async () => {
        const evil = { Origin: 'http://evil.example' };
        assert.equal((await post('/api/project/automations', { automations: [] }, evil)).status, 403);
        assert.equal((await post('/api/automations/hook/allow', {}, evil)).status, 403);
        assert.equal((await post('/api/automations/echo/disallow', {}, evil)).status, 403);
        heard.length = 0;
        assert.equal((await post('/api/automations/run', { automation: 'hook', wait: true }, evil)).status, 403);
        assert.equal(heard.length, 0);
        assert.equal(await stateOf('echo'), 'allowed', 'nothing changed');
        assert.ok(JSON.parse(readFileSync(projectJson, 'utf8')).automations.length > 0);
    });

    await t('a foreign page cannot change anything else either: a text/plain POST to a record is refused', async () => {
        const r = await fetch(`${base}/api/bugs/1`, { method: 'POST',
            headers: { 'content-type': 'text/plain', Origin: 'http://evil.example', 'Sec-Fetch-Site': 'cross-site' },
            body: JSON.stringify({ title: 'set by evil.example' }) });
        assert.equal(r.status, 403);
        const wf = await fetch(`${base}/api/project/workflow`, { method: 'POST',
            headers: { 'content-type': 'text/plain', 'Sec-Fetch-Site': 'cross-site' }, body: JSON.stringify({ workflow: {} }) });
        assert.equal(wf.status, 403);
        assert.equal((await call('GET', '/api/bugs/1')).body.bug.title, NASTY);
        const own = await post('/api/bugs/1', { title: NASTY }, { 'Sec-Fetch-Site': 'same-origin', Origin: `http://127.0.0.1:${port}` });
        assert.equal(own.status, 200, 'BugDesk\'s own page still can');
    });

    // A page whose own name was re-pointed at 127.0.0.1 (DNS rebinding): to the
    // browser it is same-origin, so Origin and Host agree. Only the name is wrong.
    const asHost = (host, method, path, body) => new Promise((resolve, reject) => {
        const data = body === undefined ? undefined : JSON.stringify(body);
        const req = httpRequest({ host: '127.0.0.1', port, method, path: `/p/demo${path}`, headers: {
            Host: host, Origin: `http://${host}`, 'Sec-Fetch-Site': 'same-origin',
            ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}),
        } }, (res) => {
            let text = '';
            res.on('data', (d) => { text += d; });
            res.on('end', () => resolve({ status: res.statusCode, text }));
        });
        req.on('error', reject);
        if (data) req.write(data);
        req.end();
    });

    await t('DNS rebinding: a foreign Host with a matching Origin is refused, on every endpoint', async () => {
        const evil = `evil.test:${port}`;
        const sneaky = { id: 'sneaky', label: 'Sneaky', kind: 'script', command: 'node', args: ['-v'] };
        assert.equal((await asHost(evil, 'POST', '/api/project/automations', { automations: [...ALL, sneaky] })).status, 421);
        assert.equal((await asHost(evil, 'POST', '/api/automations/echo/allow', {})).status, 421);
        assert.equal((await asHost(evil, 'POST', '/api/automations/run', { automation: 'echo', wait: true })).status, 421);
        const runs = await asHost(evil, 'GET', '/api/automations/runs');
        assert.equal(runs.status, 421);
        assert.ok(!runs.text.includes('"runs"'), 'the run log is not read');
        assert.equal((await asHost(evil, 'GET', '/api/bugs')).status, 421, 'nor anything else');
        assert.ok(!JSON.parse(readFileSync(projectJson, 'utf8')).automations.some((a) => a.id === 'sneaky'));
        // BugDesk's own names still work.
        for (const own of [`localhost:${port}`, `127.0.0.1:${port}`, `app.localhost:${port}`, `[::1]:${port}`]) {
            assert.equal((await asHost(own, 'GET', '/api/automations')).status, 200, own);
        }
    });

    await t('Sec-Fetch-Site: cross-site is refused; same-origin and BugDesk\'s own Origin are let through', async () => {
        assert.equal((await post('/api/automations/run', { automation: 'hook', wait: true }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
        assert.equal((await post('/api/automations/run', { automation: 'hook', wait: true }, { 'Sec-Fetch-Site': 'same-site' })).status, 403);
        const own = await post('/api/automations/run', { automation: 'hook', wait: true },
            { 'Sec-Fetch-Site': 'same-origin', Origin: `http://127.0.0.1:${port}` });
        assert.equal(own.status, 200, JSON.stringify(own.body));
    });

    await t('a body that is not JSON is refused, and so is a request an automation sent', async () => {
        const r = await fetch(`${base}/api/automations/run`, { method: 'POST', headers: { 'content-type': 'text/plain' },
            body: JSON.stringify({ automation: 'hook', wait: true }) });
        assert.equal(r.status, 403);
        assert.equal((await post('/api/automations/run', { automation: 'hook' }, { 'X-BugDesk-Automation': 'x' })).status, 403);
    });

    console.log('\nthe flow step, the log and the alert');

    await t('a workflow step must name an automation the project has; removing one a step runs is refused', async () => {
        const flow = (automation) => ({ flows: [{ id: 'tell', label: 'Tell', store: 'bugs', flow: { nodes: [
            { id: 'start', type: 'start', config: {} },
            { id: 'go', type: 'run-automation', config: { automation, params: { note: '${record.title}' }, wait: true } },
        ], connections: [{ source: 'start', sourcePort: 'out', target: 'go', targetPort: 'in' }] } }] });
        const bad = await post('/api/project/workflow', { workflow: flow('nope') });
        assert.equal(bad.status, 400);
        assert.match(bad.body.error, /'nope', which this project does not have/);
        assert.equal(bad.body.problems[0].node_id, 'go');
        const badParam = await post('/api/project/workflow', { workflow: { flows: [{ ...flow('echo').flows[0],
            flow: { nodes: [{ id: 'start', type: 'start' }, { id: 'go', type: 'run-automation', config: { automation: 'echo', params: { note: '${record.title' } } }], connections: [] } }] } });
        assert.equal(badParam.status, 400);
        assert.match(badParam.body.error, /not closed/);
        const noStep = await post('/api/project/workflow', { workflow: { flows: [{ ...flow('echo').flows[0],
            flow: { nodes: [{ id: 'start', type: 'start' }, { id: 'go', type: 'run-automation', config: { automation: 'echo', params: { note: '${input.nope.title}' } } }], connections: [] } }] } });
        assert.equal(noStep.status, 400);
        assert.match(noStep.body.error, /\$\{input\.nope\} names a step that is not in this flow/);
        // A run after the save has nothing to run on once a Convert step deleted the record.
        const onDeleted = await post('/api/project/workflow', { workflow: { flows: [{ ...flow('echo').flows[0],
            flow: { nodes: [{ id: 'start', type: 'start' },
                { id: 'cv', type: 'convert', config: { into: 'backlog:story', original: 'delete' } },
                { id: 'go', type: 'run-automation', config: { automation: 'echo' } }], connections: [] } }] } });
        assert.equal(onDeleted.status, 400);
        assert.match(onDeleted.body.error, /a Convert step deletes the record it would run on/);
        assert.equal((await post('/api/project/workflow', { workflow: flow('echo') })).status, 200);
        const gone = await post('/api/project/automations', { automations: [HOOK] });
        assert.equal(gone.status, 400);
        assert.match(gone.body.error, /'echo', which this project does not have/);
    });

    await t('not waiting: the run starts, answers at once, and lands in the log', async () => {
        heard.length = 0;
        const r = await post('/api/automations/run', { automation: 'hook', store: 'bugs', id: 1, params: { note: 'later' } });
        assert.equal(r.body.started, true);
        for (let i = 0; i < 50 && !heard.length; i++) await sleep(100);
        assert.equal(heard.length, 1);
        await sleep(200);
        const runs = (await call('GET', '/api/automations/runs')).body.runs;
        const mine = runs.find((x) => x.id === r.body.runId);
        assert.equal(mine?.ok, true);
        assert.equal(mine.waited, false);
    });

    await t('a run somebody waits for does not wait behind background runs', async () => {
        await allow('slow');
        await allow('fail');
        for (let i = 0; i < 8; i++) await post('/api/automations/run', { automation: 'slow', store: 'bugs', id: 1 });
        const began = Date.now();
        const r = await run('fail');
        assert.equal(r.body.outcome, 'failed');
        assert.ok(Date.now() - began < 1500, `it took ${Date.now() - began} ms`);
        await sleep(2500);
        await post('/api/automations/fail/disallow', {});
    });

    await t('a failed run is announced to the open pages, which raise the alert', async () => {
        const ctl = new AbortController();
        const res = await fetch(`${base}/api/events`, { signal: ctl.signal });
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        const timer = setTimeout(() => ctl.abort(), 8000);
        let event = null;
        try {
            await reader.read();
            await run('fail');
            for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                buf += dec.decode(value, { stream: true });
                const m = /event: automation\ndata: (.*)\n\n/.exec(buf);
                if (m) { event = JSON.parse(m[1]); break; }
            }
        } catch { /* aborted */ } finally { clearTimeout(timer); ctl.abort(); }
        assert.ok(event, 'an automation event arrived');
        assert.equal(event.automation, 'fail');
        assert.equal(event.ok, false);
        assert.equal(event.ref, 'BUG-0001');
    });

    await t('past 100 background runs waiting, a run is not started: "busy", logged and announced for the alert', async () => {
        writeFileSync(join(scripts, 'wait.mjs'), 'setTimeout(() => {}, Number(process.env.BUGDESK_PARAM_MS || 0));\n');
        const wait = { id: 'wait', label: 'Wait', kind: 'script', command: 'node', args: ['scripts/wait.mjs'], timeout: 30 };
        await post('/api/project/automations', { automations: [...ALL, wait] });
        await allow('wait');
        const ctl = new AbortController();
        const res = await fetch(`${base}/api/events`, { signal: ctl.signal });
        const reader = res.body.getReader();
        await reader.read();
        let buf = '';
        const busyEvent = (async () => {
            const dec = new TextDecoder();
            for (;;) {
                const { value, done } = await reader.read();
                if (done) return null;
                buf += dec.decode(value, { stream: true });
                for (const m of buf.matchAll(/event: automation\ndata: (.*)\n\n/g)) {
                    const e = JSON.parse(m[1]);
                    if (e.outcome === 'busy') return e;
                }
            }
        })().catch(() => null);
        try {
            // Four slow ones take every slot; then 100 wait, and the rest are not started.
            const background = (ms) => post('/api/automations/run', { automation: 'wait', store: 'bugs', id: 1, params: { ms: String(ms) } });
            const slow = [];
            for (let i = 0; i < 4; i++) slow.push((await background(4000)).body.runId);
            await sleep(500);
            const quick = [];
            for (let i = 0; i < 110; i++) quick.push((await background(0)).body.runId);
            const event = await Promise.race([busyEvent, sleep(8000).then(() => null)]);
            assert.ok(event, 'a busy run was announced');
            assert.equal(event.ok, false);
            assert.equal(event.waited, false, 'nobody waited for it, so the page raises the alert');
            assert.match(event.error, /more than 100 runs are waiting/);
            const runs = (await call('GET', '/api/automations/runs')).body.runs;
            const busy = runs.filter((x) => x.outcome === 'busy' && quick.includes(x.id));
            assert.equal(busy.length, 10, `busy: ${busy.length}`);
            // The rest still run, once the slow ones are done.
            for (let i = 0; i < 100; i++) {
                const done = (await call('GET', '/api/automations/runs')).body.runs.filter((x) => quick.includes(x.id) && x.outcome === 'ok');
                if (done.length === 100) break;
                await sleep(300);
            }
            const ok = (await call('GET', '/api/automations/runs')).body.runs.filter((x) => quick.includes(x.id) && x.outcome === 'ok');
            assert.equal(ok.length, 100);
        } finally {
            ctl.abort();
            await post('/api/project/automations', { automations: ALL });
        }
    });

    await t('the log keeps the last 200 runs, newest first', async () => {
        await Promise.all(Array.from({ length: 210 }, () => run('fail')));
        const runs = (await call('GET', '/api/automations/runs')).body.runs;
        assert.equal(runs.length, 200);
        assert.ok(runs[0].at >= runs[199].at);
    });

    await t('an allowance table written by hand in another case is the same table', async () => {
        const text = readFileSync(toml, 'utf8');
        writeFileSync(toml, text.replace('[automations.demo]', '[automations.Demo]'));
        await post('/api/automations/fail/disallow', {});
        await allow('fail');
        const after = readFileSync(toml, 'utf8');
        assert.equal((after.match(/^\[automations\./gmi) || []).length, 1, after);
        assert.equal(await stateOf('fail'), 'allowed');
    });

    await t('removing a project takes its allowances and BugDesk\'s line about them, not a comment of the person\'s own', async () => {
        const goneBugs = join(dir, 'gone-bugs');
        mkdirSync(goneBugs, { recursive: true });
        const before = readFileSync(toml, 'utf8').replace(/\n+$/, '\n');
        writeFileSync(toml, before + [
            '', '[projects.gone]', `bugs = '${goneBugs}'`, '',
            '# my own note, kept',
            '# Scripts this machine may run for gone (Settings › Automations): each is an automation\'s id and a hash of what it runs.',
            '[automations.gone]', "x = 'sha256:00'", '',
            '# about the next table',
            '[automations.later]', "y = 'sha256:11'", ''].join('\n'));
        const r = await call('DELETE', '/api/projects/gone');
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const after = readFileSync(toml, 'utf8');
        assert.ok(!after.includes('[projects.gone]') && !after.includes('[automations.gone]') && !after.includes("x = 'sha256:00'"), after);
        assert.ok(!after.includes('Scripts this machine may run for gone'), after);
        assert.ok(after.includes('# my own note, kept'), after);
        assert.ok(after.includes('# about the next table\n[automations.later]'), after);
        assert.ok(after.includes('[automations.Demo]'), 'the other project\'s table is left alone');
    });

    await stop();

    console.log('\nturned off, and behind a host');

    await start({ BUGDESK_AUTOMATIONS: 'off' });
    await t('BUGDESK_AUTOMATIONS=off: nothing runs, and the page is told', async () => {
        heard.length = 0;
        const r = await run('hook', { params: { note: 'x' } });
        assert.equal(r.body.ok, false);
        assert.equal(r.body.outcome, 'off');
        assert.equal(heard.length, 0);
        const e = await run('echo');
        assert.equal(e.body.outcome, 'off');
        assert.equal((await call('GET', '/api/automations')).body.off, true);
    });
    await stop();

    // A proxy set for the machine (HTTP_PROXY, or Windows' own) is not used: the
    // local-network check must see the address the call really goes to.
    const proxied = [];
    const proxy = createServer((sock) => { proxied.push(1); sock.destroy(); });
    const proxyPort = await freePort();
    await new Promise((r) => proxy.listen(proxyPort, '127.0.0.1', r));
    const proxyUrl = `http://127.0.0.1:${proxyPort}`;
    await start({ HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, http_proxy: proxyUrl, https_proxy: proxyUrl, NO_PROXY: '' });
    await t('API calls go straight to their address, not through a proxy', async () => {
        const nowhere = { id: 'nowhere', label: 'Nowhere', kind: 'http', method: 'GET', url: 'http://bugdesk-proxy-test.invalid/x' };
        await post('/api/project/automations', { automations: [...ALL, nowhere] });
        assert.equal(await stateOf('nowhere'), 'allowed', 'an address on the internet with no secret needs no allowing');
        const r = await run('nowhere');
        assert.equal(r.body.ok, false);
        assert.match(r.body.error, /no such host/, 'not "the address leads to this machine": the proxy is not what is checked');
        heard.length = 0;
        const h = await run('hook', { params: { note: 'x' } });
        assert.equal(h.body.ok, true, JSON.stringify(h.body));
        assert.equal(heard.length, 1);
        assert.equal(proxied.length, 0, 'nothing went to the proxy');
        await post('/api/project/automations', { automations: ALL });
    });
    await stop();
    proxy.close();

    await start({ BUGDESK_TRUSTED_USER_HEADER: 'X-Signed-In' });
    await t('several people behind one host: allowing from the browser is refused, the file still counts', async () => {
        const r = await post('/api/automations/fail/allow', {}, { 'X-Signed-In': 'bob' });
        assert.equal(r.status, 409);
        assert.match(r.body.error, /on the host/);
        assert.equal((await post('/api/automations/echo/disallow', {}, { 'X-Signed-In': 'bob' })).status, 409);
        const mine = await run('echo', { params: { note: 'mine' } }, { 'X-Signed-In': 'alice' });
        assert.equal(mine.body.ok, true, `what projects.toml allows still runs: ${JSON.stringify(mine.body)}`);
        const seen = async (who) => (await call('GET', '/api/automations/runs', undefined, { 'X-Signed-In': who })).body.runs
            .find((x) => x.id === mine.body.runId);
        assert.ok((await seen('alice')).output.includes('mine'), 'whoever started it sees what it said');
        const other = await seen('bob');
        assert.equal(other.output, '', 'nobody else does');
        assert.equal(other.outputHidden, true);
        assert.equal((await call('GET', '/api/automations')).body.hostManaged, true);
    });
} catch (err) {
    console.error(err);
    console.error(log);
    fail++;
} finally {
    await stop();
    listener.close();
    try { rmSync(TMP, { recursive: true, force: true }); } catch { /* still held */ }
}

function collaboratorsKept() {
    return JSON.parse(readFileSync(projectJson, 'utf8')).collaborators?.[0]?.name === 'alice';
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
